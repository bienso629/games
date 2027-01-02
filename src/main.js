import {
    Application,
    CameraFrame,
    Entity,
    FILLMODE_FILL_WINDOW,
    FOG_EXP,
    FOG_NONE,
    RESOLUTION_AUTO,
    TONEMAP_ACES2,
    Color,
    createGraphicsDevice
} from 'playcanvas';
import { OceanSystem } from './ocean/OceanSystem.js';
import { SkySystem } from './sky/SkySystem.js';
import { createCoastalTerrain, sampleCoastHeight } from './scene/terrain.js';
import { createIslandVegetation } from './scene/vegetation.js';
import { createMinimap, resolveMinimapFocus } from './scene/minimap.js';
import { computeUnderwaterFogColor, computeUnderwaterFogDensity, createUnderwaterReef } from './scene/underwaterReef.js';
import { createPlayerCharacter } from './scene/character.js';
import { createCharacterViewer } from './scene/characterViewer.js';
import { JETSKI_ANCHORS, createJetski } from './scene/jetski.js';
import { createStormSystem } from './scene/storm.js';
import { DEFAULT_KRAKEN_POS, createKraken } from './scene/kraken.js';
import { DEFAULT_SHARK_HOME, createShark } from './scene/shark.js';
import {
    MANA_IDLE_RECOVER_PER_SEC,
    MAX_HEALTH,
    MAX_MANA,
    MAX_OXYGEN,
    applySharkBite,
    formatOxygenSeconds,
    resetVitals,
    stepVitals
} from './scene/survival.js';
import { ROCK_PLACEMENTS, loadCoastRocks } from './scene/coastRocks.js';
import { CameraController } from './scene/cameraController.js';
import { PRESETS, mountControls } from './scene/controls.js';
import { createGamepadManager } from './scene/gamepad.js';
import { createPerformanceProfile, getGpuRendererString, isTouchTabletOrMobile } from './scene/deviceProfile.js';
import {
    formatBytes,
    formatSpeed,
    preloadStartupAssets,
    registerServiceWorker,
    revokePreloadedBlobUrls
} from './scene/assetCache.js';

async function bootstrap() {
    const canvas = document.getElementById('viewport');
    const errorBox = document.getElementById('error-overlay');
    const loader = document.getElementById('loader');
    const loaderPct = document.getElementById('loader-pct');
    const loaderCacheBadge = document.getElementById('loader-cache-badge');
    const loaderText = document.getElementById('loader-text');
    const loaderTrack = document.getElementById('loader-track');
    const loaderFill = document.getElementById('loader-fill');
    const loaderDetail = document.getElementById('loader-detail');
    const loaderRetry = document.getElementById('loader-retry');
    const loaderChips = new Map(
        Array.from(document.querySelectorAll('[data-loader-group]')).map((el) => [el.dataset.loaderGroup, el])
    );
    const statusBackend = document.getElementById('hud-backend');
    const statusFps = document.getElementById('hud-fps');
    const statusGamepad = document.getElementById('hud-gamepad');
    const statusGamepadName = document.getElementById('hud-gamepad-name');

    loaderRetry?.addEventListener('click', () => window.location.reload());

    const updateLoaderUI = (prog) => {
        const pct = Math.max(0, Math.min(100, Math.round(prog.pct || 0)));
        if (loaderFill) loaderFill.style.width = `${pct}%`;
        if (loaderPct) loaderPct.textContent = `${pct}%`;
        loaderTrack?.setAttribute('aria-valuenow', String(pct));
        if (loaderCacheBadge) {
            if (prog.allFromCache) {
                loaderCacheBadge.textContent = 'Từ bộ nhớ đệm';
                loaderCacheBadge.classList.add('cached');
            } else if (prog.cacheHits > 0 && prog.networkDone === 0 && prog.doneCount < prog.totalCount) {
                loaderCacheBadge.textContent = `Cache ${prog.cacheHits}/${prog.totalCount}`;
                loaderCacheBadge.classList.add('cached');
            } else if (prog.cacheHits > 0) {
                loaderCacheBadge.textContent = `Cache ${prog.cacheHits} · Tải mới ${prog.totalCount - prog.cacheHits}`;
                loaderCacheBadge.classList.remove('cached');
            } else {
                loaderCacheBadge.textContent = 'Đang tải & lưu cache';
                loaderCacheBadge.classList.remove('cached');
            }
        }
        if (loaderText) {
            loaderText.textContent = prog.allFromCache
                ? 'Đã lấy từ bộ nhớ đệm, đang dựng cảnh...'
                : (prog.doneCount >= prog.totalCount ? 'Đang dựng đại dương & nhân vật...' : 'Đang tải tài nguyên đại dương...');
        }
        if (loaderDetail) {
            const parts = [`${prog.doneCount}/${prog.totalCount} tệp`];
            if (prog.totalBytes > 0) {
                parts.push(`${formatBytes(prog.loadedBytes)} / ${formatBytes(prog.totalBytes)}`);
            }
            const spd = formatSpeed(prog.speedBps);
            if (spd && !prog.allFromCache) parts.push(spd);
            loaderDetail.textContent = parts.join(' · ');
        }
        if (Array.isArray(prog.groups)) {
            for (const g of prog.groups) {
                const chip = loaderChips.get(g.name);
                if (chip) chip.classList.toggle('done', g.done);
            }
        }
    };

    const fail = (err) => {
        console.error(err);
        if (loaderText) loaderText.textContent = 'Tải tài nguyên thất bại';
        if (loaderDetail) loaderDetail.textContent = String(err?.message || err);
        if (loaderRetry) loaderRetry.hidden = false;
        if (errorBox && loader?.hidden) {
            errorBox.hidden = false;
            errorBox.textContent = String(err?.stack || err);
        }
    };

    try {
        registerServiceWorker();

        // Start downloading/reading cached assets immediately alongside WebGL2 + shader setup.
        let preloadMaxPct = 0;
        const preloadPromise = preloadStartupAssets((prog) => {
            preloadMaxPct = Math.max(preloadMaxPct, Math.min(99, prog.pct));
            updateLoaderUI({ ...prog, pct: preloadMaxPct });
        });

        const isMobileDevice = isTouchTabletOrMobile();
        const device = await createGraphicsDevice(canvas, {
            deviceTypes: ['webgl2'],
            antialias: true,
            alpha: false,
            depth: true,
            stencil: true,
            preserveDrawingBuffer: !isMobileDevice
        });
        const perf = createPerformanceProfile({ gpuRenderer: getGpuRendererString(device) });

        const app = new Application(canvas, { graphicsDevice: device });
        app.setCanvasFillMode(FILLMODE_FILL_WINDOW);
        app.setCanvasResolution(RESOLUTION_AUTO);
        app.graphicsDevice.maxPixelRatio = perf.maxPixelRatio;

        window.addEventListener('resize', () => app.resizeCanvas());

        const cameraEntity = new Entity('MainCamera');
        cameraEntity.addComponent('camera', {
            nearClip: 0.14,
            farClip: 4200,
            fov: 52,
            clearColor: new Color(0.03, 0.06, 0.11),
            clearColorBuffer: true,
            clearDepthBuffer: true,
            clearStencilBuffer: true
        });
        app.root.addChild(cameraEntity);

        // Single HDR linear pipeline with ACES2 tonemapping and scene color/depth maps
        const cameraFrame = new CameraFrame(app, cameraEntity.camera);
        cameraFrame.rendering.toneMapping = TONEMAP_ACES2;
        cameraFrame.rendering.sceneColorMap = true;
        cameraFrame.rendering.sceneDepthMap = true;
        cameraFrame.rendering.stencil = true;
        cameraFrame.rendering.samples = Math.min(perf.msaaSamples, device.maxSamples || 1);
        cameraFrame.bloom.enabled = perf.bloomEnabled;
        cameraFrame.bloom.intensity = 0.008;
        cameraFrame.bloom.blurLevel = 8;
        cameraFrame.update();

        const startPreset = PRESETS[0];
        const startFft = perf.fftSize;

        const sky = new SkySystem(app, { ...startPreset.sky, shadowResolution: perf.shadowResolution });
        const ocean = new OceanSystem(app, {
            ...startPreset.ocean,
            fftSize: startFft,
            radialSegments: perf.oceanRadialSegments,
            rings: perf.oceanRings
        });
        ocean.setSky(sky);

        const preloadStats = await preloadPromise;
        if (loaderText) {
            loaderText.textContent = preloadStats.cacheHits === preloadStats.totalCount
                ? 'Đã lấy từ bộ nhớ đệm, đang khởi tạo cảnh 3D...'
                : 'Đã lưu cache, đang khởi tạo cảnh 3D...';
        }
        if (loaderCacheBadge) {
            loaderCacheBadge.textContent = preloadStats.cacheHits === preloadStats.totalCount
                ? `Cache sẵn sàng · ${preloadStats.totalCount} tệp`
                : `Đã lưu cache · ${preloadStats.totalCount} tệp`;
            loaderCacheBadge.classList.add('cached');
        }
        if (loaderFill) loaderFill.style.width = '99%';
        if (loaderPct) loaderPct.textContent = '99%';

        const vegetation = createIslandVegetation(app);
        vegetation.syncSky(sky);
        const underwaterReef = createUnderwaterReef(app, cameraEntity);
        underwaterReef.syncSky(sky);

        const [terrain, coastRocks, player, jetski] = await Promise.all([
            createCoastalTerrain(app),
            loadCoastRocks(app),
            createPlayerCharacter(app, {
                x: -118.0,
                z: 86.0,
                height: 1.88,
                getWaterHeight: (x, z) => {
                    ocean.setPlayerProbePoint(x, z);
                    const cpu = ocean.getHeightAt(x, z);
                    const exact = ocean.getPlayerSurfaceHeight(x, z);
                    return (exact !== null && Math.abs(exact - cpu) <= 3.5) ? exact : cpu;
                }
            }),
            createJetski(app, ocean, { x: -114.0, z: 29.0, yaw: Math.PI })
        ]);
        revokePreloadedBlobUrls();
        if (loaderFill) loaderFill.style.width = '100%';
        if (loaderPct) loaderPct.textContent = '100%';
        loaderTrack?.setAttribute('aria-valuenow', '100');
        if (loaderText) loaderText.textContent = 'Sẵn sàng ra khơi';

        terrain.syncSky(sky);
        terrain.setPalmShadows(vegetation.palms);
        jetski.setObstacles(coastRocks.rockVolumes);
        player.setObstacles([...coastRocks.rockVolumes, ...vegetation.palmColliders]);
        if (coastRocks.wallAnchors?.length) {
            underwaterReef.populateRockLife(coastRocks.wallAnchors);
        }
        const minimap = createMinimap(document.getElementById('minimap'), {
            rockPlacements: ROCK_PLACEMENTS,
            emergentPeaks: coastRocks.emergentPeaks,
            krakenCenter: DEFAULT_KRAKEN_POS,
            readoutEl: document.getElementById('minimap-readout')
        });
        const storm = createStormSystem(app, cameraEntity, {
            ocean,
            getGroundHeight: sampleCoastHeight,
            player,
            jetski,
            rockColliders: coastRocks.rockColliders
        });
        const kraken = createKraken(app, { x: DEFAULT_KRAKEN_POS[0], z: DEFAULT_KRAKEN_POS[1] });
        const shark = createShark(app, {
            x: DEFAULT_SHARK_HOME[0],
            z: DEFAULT_SHARK_HOME[1],
            rockVolumes: coastRocks.rockVolumes
        });
        player.setDynamicObstacles((px, pz) => {
            const corals = underwaterReef.getCoralObstaclesNear(px, pz);
            const kHits = kraken.getObstaclesNear(px, pz);
            const sHits = shark.getObstaclesNear(px, pz);
            if (kHits.length === 0 && sHits.length === 0) return corals;
            return corals.concat(kHits, sHits);
        });
        storm.setIntensity(startPreset.storm ?? 0.0);
        player.syncSky(sky);
        jetski.syncSky(sky);

        sky.onUpdate = (s) => {
            ocean.setSky(s);
            terrain.syncSky(s);
            vegetation.syncSky(s);
            underwaterReef.syncSky(s);
            player.syncSky(s);
            jetski.syncSky(s);
        };

        const controller = new CameraController(cameraEntity, canvas);
        controller.setFollowTarget(player);
        controller.setWaterHeightSampler((x, z) => {
            const cpu = ocean.getHeightAt(x, z);
            const camGpu = ocean.getCameraSurfaceHeight(x, z);
            if (camGpu !== null && Math.abs(camGpu - cpu) <= 3.5) return camGpu;
            const pGpu = ocean.getPlayerSurfaceHeight(x, z);
            if (pGpu !== null && Math.abs(pGpu - cpu) <= 3.5) return pGpu;
            return cpu;
        });
        player.setEnabled(true);
        const ridePrompt = document.getElementById('ride-prompt');
        const underwaterTint = document.getElementById('underwater-tint');
        const damageFlash = document.getElementById('damage-flash');
        const statusToast = document.getElementById('status-toast');
        const vitalHpRow = document.getElementById('vital-hp-row');
        const vitalHpFill = document.getElementById('vital-hp-fill');
        const vitalHpVal = document.getElementById('vital-hp-val');
        const vitalO2Row = document.getElementById('vital-o2-row');
        const vitalO2Fill = document.getElementById('vital-o2-fill');
        const vitalO2Val = document.getElementById('vital-o2-val');
        const vitalMpRow = document.getElementById('vital-mp-row');
        const vitalMpFill = document.getElementById('vital-mp-fill');
        const vitalMpVal = document.getElementById('vital-mp-val');
        let toastTimer = 0;
        const showToast = (msg, durationSec = 3.2) => {
            if (!statusToast) return;
            statusToast.textContent = msg;
            statusToast.hidden = false;
            toastTimer = durationSec;
        };
        const ISLAND_SPAWN = [-118.0, 86.0, Math.PI];
        const JETSKI_SPAWN = [-114.0, 29.0, Math.PI];
        const respawnToIsland = (reason) => {
            const wasRiding = player.isRiding;
            if (wasRiding) {
                jetski.setMounted(false);
                player.dismountVehicle(ISLAND_SPAWN[0], ISLAND_SPAWN[1], ISLAND_SPAWN[2]);
                jetski.teleport(JETSKI_SPAWN[0], JETSKI_SPAWN[1], JETSKI_SPAWN[2]);
            }
            player.teleport(ISLAND_SPAWN[0], ISLAND_SPAWN[1], ISLAND_SPAWN[2]);
            resetVitals(player.state);
            shark.resetToHome();
            controller.setFollowTarget(player);
            controller.followDistance = 6.2;
            controller.followPitch = 14.0;
            controller.followYaw = (ISLAND_SPAWN[2] * 180.0) / Math.PI + 180.0;
            ui.setDiveActive(false);
            if (reason === 'oxygen') {
                showToast('Hết oxy khi lặn. Đã đưa bạn về đảo.', 4.2);
            } else {
                showToast('Cá mập đã cắn hết máu. Đã đưa bạn về đảo.', 4.2);
            }
        };
        const onSharkBite = ({ isRiding }) => {
            const res = applySharkBite(player.state, isRiding);
            if (res.blocked) {
                showToast('Cá mập đớp trúng vỏ xe jetski (không mất máu)', 1.7);
            } else if (res.lethal) {
                respawnToIsland('shark');
            } else {
                showToast(`Cá mập vừa cắn (-${res.damage} máu)`, 1.9);
            }
        };
        const skyboxLayer = app.scene.layers.getLayerByName('Skybox');
        const aboveClearColor = new Color(0.03, 0.06, 0.11);
        const uwClearColor = new Color(0.011, 0.168, 0.312);
        const uwFogLinear = new Color(0.011, 0.168, 0.312);
        const blendedClearColor = new Color(0.03, 0.06, 0.11);
        let uwBlend = 0.0;

        const toggleMountJetski = () => {
            if (player.isRiding) {
                const exit = jetski.getDismountPoint();
                jetski.setMounted(false);
                player.dismountVehicle(exit.x, exit.z, jetski.state.yaw);
                controller.setFollowTarget(player);
                controller.followDistance = 6.2;
                controller.followPitch = 14.0;
                return false;
            }
            if (jetski.distanceTo(player.state.x, player.state.z) <= 4.4) {
                jetski.setMounted(true);
                player.mountVehicle(jetski.entity, JETSKI_ANCHORS.riderRootOffset);
                controller.setFollowTarget(jetski);
                controller.followDistance = 8.4;
                controller.followPitch = 15.0;
                controller.followYaw = (jetski.state.yaw * 180.0) / Math.PI + 180.0;
                return true;
            }
            return false;
        };

        window.addEventListener('keydown', (e) => {
            if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
            if ((e.code === 'KeyE' || e.code === 'KeyF') && controller.mode === 'follow') {
                toggleMountJetski();
            }
        });

        const DEFAULT_DEEP_COLOR = [0.004, 0.052, 0.125];
        const DEFAULT_SHALLOW_COLOR = [0.015, 0.325, 0.345];

        const applyPreset = (p) => {
            sky.setParameters(p.sky);
            ocean.setParameters({
                deepColor: DEFAULT_DEEP_COLOR,
                shallowColor: DEFAULT_SHALLOW_COLOR,
                ...p.ocean
            });
            storm.setIntensity(p.storm ?? 0.0);
            if (p.storm) {
                storm.state.intensity = p.storm;
                storm.state.strikeTimer = 0.85;
            }
        };

        const toggleDive = () => {
            if (player.isRiding) return false;
            if (player.state.isDiving) {
                player.setDiving(false);
                return false;
            }
            controller.setFollowTarget(player);
            player.setEnabled(true);
            // If player clicks Dive while still on shore/shallow sand, jump far offshore into the deep coral reef.
            if (!player.setDiving(true)) {
                player.teleport(-114.0, -158.0, Math.PI);
                player.setDiving(true);
            }
            controller.followYaw = (player.state.yaw * 180.0) / Math.PI + 180.0;
            return player.state.isDiving;
        };

        let simPaused = false;
        let viewerPrevPaused = false;
        let viewerOpen = false;
        const characterViewer = createCharacterViewer({
            mainApp: app,
            onVisibilityChange: (open) => {
                viewerOpen = Boolean(open);
                if (open) {
                    viewerPrevPaused = simPaused;
                    simPaused = true;
                } else {
                    simPaused = viewerPrevPaused;
                }
            }
        });

        const gamepad = createGamepadManager({
            onConnectionChange: (connected, label) => {
                if (statusGamepad) statusGamepad.hidden = !connected;
                if (statusGamepadName) statusGamepadName.textContent = label || 'PS Pad';
            }
        });

        const ui = mountControls({
            onPreset: applyPreset,
            onOceanChange: (patch) => ocean.setParameters(patch),
            onSkyChange: (patch) => sky.setParameters(patch),
            onToggleDive: toggleDive,
            onOpenCharacters: () => characterViewer.open(),
            initialFft: startFft
        });
        ui.setActivePreset(startPreset.id);
        ui.syncOutputs(startPreset);

        if (statusBackend) {
            statusBackend.textContent = device.isWebGL2 ? 'WebGL2 FFT' : 'WebGL';
        }

        let frames = 0;
        let fpsTimer = 0;
        let swimAnimClock = 0;

        app.on('update', (dt) => {
            const clampedDt = Math.min(dt, 0.05);
            const simDt = simPaused ? 0 : clampedDt;
            const gp = gamepad.poll(viewerOpen);
            const menuWasOpen = ui.isMenuOpen();
            let menuOpen = menuWasOpen;
            if (!viewerOpen) {
                if (gp.toggleMenu) {
                    menuOpen = ui.toggleMenu();
                } else if (menuOpen) {
                    if (gp.menuCancel) {
                        ui.closeMenu();
                        menuOpen = false;
                    } else if (gp.menuStep !== 0) {
                        ui.moveMenuSelection(gp.menuStep);
                    } else if (gp.menuConfirm) {
                        ui.activateMenuSelection();
                        menuOpen = ui.isMenuOpen();
                    }
                } else {
                    if (gp.toggleStudio) ui.toggleStudio();
                    if (gp.presetStep !== 0) ui.cyclePreset(gp.presetStep);
                    if (gp.mount) toggleMountJetski();
                    if (gp.toggleDive) ui.setDiveActive(toggleDive());
                }
            }
            const gameplayGp = gp.connected && !menuOpen && !menuWasOpen;
            const playerGp = gameplayGp
                ? { forward: gp.forward, right: gp.right, sprint: gp.sprint, jump: gp.jump }
                : null;
            const jetskiGp = gameplayGp
                ? { forward: gp.jetskiForward, right: gp.right, sprint: gp.sprint }
                : null;
            const camGp = gameplayGp
                ? {
                    lookX: gp.lookX,
                    lookY: gp.lookY,
                    zoom: gp.zoom
                }
                : null;
            swimAnimClock += simDt;
            ocean.update(simDt, cameraEntity);
            player.update(clampedDt, controller.followYaw, controller.followPitch, playerGp);
            jetski.setAudioMuted(simPaused);
            jetski.update(clampedDt, cameraEntity, jetskiGp);
            if (player.isRiding && controller.mode === 'follow' && Math.abs(jetski.state.speed) > 0.6) {
                const desiredYaw = (jetski.state.yaw * 180.0) / Math.PI + 180.0;
                let diff = desiredYaw - controller.followYaw;
                while (diff > 180) diff -= 360;
                while (diff < -180) diff += 360;
                controller.followYaw += diff * (1.0 - Math.exp(-3.4 * clampedDt));
            }
            if (ridePrompt) {
                if (controller.mode === 'follow' && player.state.exhaustTimer > 0) {
                    ridePrompt.hidden = false;
                    ridePrompt.textContent = player.state.isSwimming
                        ? `Hết mana · Đang bơi tại chỗ để thở (${Math.ceil(player.state.exhaustTimer)}s)`
                        : `Hết mana · Đang đứng thở hồi thể lực (${Math.ceil(player.state.exhaustTimer)}s)`;
                } else if (controller.mode === 'follow' && player.isRiding) {
                    ridePrompt.hidden = false;
                    ridePrompt.textContent = shark.isHunting
                        ? 'Cá mập đang lao tới! · WASD lái · Shift tăng tốc · E/F xuống xe'
                        : 'Riding Water Bike · WASD drive/reverse · Shift boost · E/F dismount';
                } else if (controller.mode === 'follow' && player.state.isDiving) {
                    ridePrompt.hidden = false;
                    ridePrompt.textContent = 'Diving · Left-drag tilt view to dive/rise · WASD / Arrows swim · Shift surface';
                } else if (controller.mode === 'follow' && player.state.isSwimming) {
                    ridePrompt.hidden = false;
                    ridePrompt.textContent = shark.isHunting
                        ? 'Cá mập đang bơi lại gần! · Bơi nhanh về đảo hoặc lặn né'
                        : 'Swimming · Press Shift to dive · WASD / Arrows swim';
                } else if (controller.mode === 'follow' && jetski.distanceTo(player.state.x, player.state.z) <= 4.4) {
                    ridePrompt.hidden = false;
                    ridePrompt.textContent = 'Press E / F to ride Water Bike';
                } else {
                    ridePrompt.hidden = true;
                }
            }
            ui.setDiveActive(player.state.isDiving);
            controller.update(clampedDt, camGp);
            const camP = controller.pos;
            const camFwd = cameraEntity.forward;
            const nearX = camP.x + camFwd.x * 0.35;
            const nearZ = camP.z + camFwd.z * 0.35;
            const cpuOrigin = ocean.getHeightAt(camP.x, camP.z);
            const cpuNear = ocean.getHeightAt(nearX, nearZ);
            const gpuOrigin = ocean.getCameraSurfaceHeight(camP.x, camP.z);
            const gpuNear = ocean.getCameraNearSurfaceHeight(nearX, nearZ);
            const wOrigin = (gpuOrigin !== null && Math.abs(gpuOrigin - cpuOrigin) <= 3.5) ? gpuOrigin : cpuOrigin;
            const wNear = (gpuNear !== null && Math.abs(gpuNear - cpuNear) <= 3.5) ? gpuNear : cpuNear;
            const camWaveMax = Math.max(wOrigin, wNear);
            const camWaveMin = Math.min(wOrigin, wNear);
            let targetUw = 0.0;
            if (player.state.isDiving && (player.state.diveDepth || 0.0) >= 0.42) {
                const tRaw = (camWaveMax + 0.50 - camP.y) / 0.34;
                const tClamped = Math.max(0.0, Math.min(1.0, tRaw));
                targetUw = tClamped * tClamped * (3.0 - 2.0 * tClamped);
            } else if (camP.y < camWaveMin - 0.10) {
                targetUw = 1.0;
            }
            const uwRate = targetUw > uwBlend ? 30.0 : 24.0;
            uwBlend += (targetUw - uwBlend) * (1.0 - Math.exp(-uwRate * clampedDt));
            if (uwBlend < 0.002 && targetUw === 0.0) uwBlend = 0.0;
            if (uwBlend > 0.998 && targetUw === 1.0) uwBlend = 1.0;

            storm.setAudioMuted(simPaused);
            const stormFrame = storm.update(simDt, cameraEntity.getPosition(), cameraEntity.forward, uwBlend);
            sky.setStorm(stormFrame.intensity, stormFrame.time, stormFrame.flash, stormFrame.strikeDir);
            ocean.setStorm(stormFrame.intensity, stormFrame.flash, stormFrame.strikeDir);
            terrain.setStorm(stormFrame.intensity, stormFrame.flash, stormFrame.time);
            kraken.update(stormFrame.intensity, stormFrame.time, stormFrame.flash, stormFrame.strikeDir, sky.sunDirectionArray, uwBlend, cameraEntity);
            shark.update(simDt, stormFrame.time, player, jetski, onSharkBite);

            if (player.isRiding && simDt > 0) {
                player.state.mana = Math.min(MAX_MANA, (player.state.mana ?? MAX_MANA) + MANA_IDLE_RECOVER_PER_SEC * simDt);
            }
            const vitalsRes = stepVitals(player.state, {
                dt: simDt,
                isDiving: player.state.isDiving,
                isUnderwater: !player.isRiding && player.state.isSwimming && (player.state.diveDepth || 0) >= 0.35,
                isRiding: player.isRiding,
                isSwimming: player.state.isSwimming
            });
            if (vitalsRes.respawnReason) {
                respawnToIsland(vitalsRes.respawnReason);
            }
            if (vitalHpFill && vitalHpVal) {
                const hp = Math.max(0, Math.min(MAX_HEALTH, player.state.health ?? MAX_HEALTH));
                vitalHpFill.style.width = `${(hp / MAX_HEALTH) * 100}%`;
                vitalHpVal.textContent = String(Math.ceil(hp));
                vitalHpRow?.classList.toggle('low', hp <= 34);
            }
            if (vitalO2Fill && vitalO2Val) {
                const o2 = Math.max(0, Math.min(MAX_OXYGEN, player.state.oxygen ?? MAX_OXYGEN));
                vitalO2Fill.style.width = `${(o2 / MAX_OXYGEN) * 100}%`;
                vitalO2Val.textContent = formatOxygenSeconds(o2);
                vitalO2Row?.classList.toggle('low', o2 <= 18);
            }
            if (vitalMpFill && vitalMpVal) {
                const mp = Math.max(0, Math.min(MAX_MANA, player.state.mana ?? MAX_MANA));
                vitalMpFill.style.width = `${(mp / MAX_MANA) * 100}%`;
                vitalMpVal.textContent = String(Math.round(mp));
                vitalMpRow?.classList.toggle('low', mp <= 15 || (player.state.exhaustTimer ?? 0) > 0);
            }
            if (damageFlash) {
                damageFlash.style.opacity = ((player.state.hitFlash ?? 0) * 0.85).toFixed(3);
            }
            if (toastTimer > 0 && statusToast) {
                toastTimer = Math.max(0, toastTimer - clampedDt);
                if (toastTimer <= 0) statusToast.hidden = true;
            }

            const camDepth = Math.max(0.0, -camP.y);
            const bedDepthHere = Math.max(0.0, -sampleCoastHeight(camP.x, camP.z));
            // Drive underwater darkness primarily by actual diver depth (only gentle hint from deep trench below),
            // so shallow dives stay bright & sunny and only truly deep dives fade toward dark abyssal indigo.
            const uwDepth = camDepth + Math.max(0.0, bedDepthHere - 10.0) * 0.14;
            const uwDeepT = Math.max(0.0, Math.min(1.0, (uwDepth - 8.0) / 24.0));

            sky.setUnderwaterBlend(uwBlend, uwDepth);
            ocean.setUnderwaterBlend(uwBlend, uwDepth);
            terrain.setUnderwaterBlend(uwBlend, uwDepth);
            underwaterReef.update(simDt, stormFrame.time, uwBlend, stormFrame.intensity, stormFrame.flash, player, uwDepth);
            if (underwaterTint) {
                underwaterTint.style.opacity = uwBlend.toFixed(3);
                const si = stormFrame.intensity;
                const fl = Math.min(1.0, stormFrame.flash);
                const depthOrStorm = Math.max(uwDeepT, si);
                if (depthOrStorm > 0.01) {
                    const c1r = Math.round(36 * (1 - si) + (12 + fl * 42) * si);
                    const c1g = Math.round((196 - 18 * uwDeepT) * (1 - si) + (24 + fl * 62) * si);
                    const c1b = Math.round((232 - 8 * uwDeepT) * (1 - si) + (34 + fl * 86) * si);
                    const c2r = Math.round((10 - 4 * uwDeepT) * (1 - si) + (4 + fl * 16) * si);
                    const c2g = Math.round((108 - 46 * uwDeepT) * (1 - si) + (14 + fl * 26) * si);
                    const c2b = Math.round((152 - 34 * uwDeepT) * (1 - si) + (22 + fl * 38) * si);
                    const c3r = Math.round((4 - 2 * uwDeepT) * (1 - si) + 2 * si);
                    const c3g = Math.round((58 - 32 * uwDeepT) * (1 - si) + 8 * si);
                    const c3b = Math.round((104 - 38 * uwDeepT) * (1 - si) + 14 * si);
                    const a1 = (0.04 + 0.04 * uwDeepT + 0.22 * si).toFixed(2);
                    const a2 = (0.08 + 0.14 * uwDeepT + 0.26 * si).toFixed(2);
                    const a3 = (0.14 + 0.28 * uwDeepT + 0.28 * si).toFixed(2);
                    underwaterTint.style.background = `radial-gradient(circle at 50% 15%, rgba(${c1r}, ${c1g}, ${c1b}, ${a1}), rgba(${c2r}, ${c2g}, ${c2b}, ${a2}) 72%, rgba(${c3r}, ${c3g}, ${c3b}, ${a3}))`;
                } else {
                    underwaterTint.style.background = '';
                }
            }
            const showSky = uwBlend < 0.995;
            if (skyboxLayer) {
                skyboxLayer.enabled = showSky;
                // Hide PlayCanvas's auto-generated envAtlas SkyMeshNode during underwater fades and storms
                // so CleanSkyDome's teal transition and brooding storm cloud deck render unobstructed.
                const hideEnvSky = uwBlend > 0.001 || stormFrame.intensity > 0.001;
                const mis = skyboxLayer.meshInstances;
                if (mis) {
                    for (let i = 0; i < mis.length; i++) {
                        if (mis[i].node?.name === 'SkyMeshNode') mis[i].visible = !hideEnvSky;
                    }
                }
            }
            if (sky.domeEntity) sky.domeEntity.enabled = showSky;

            if (uwBlend > 0.001) {
                const sunY = sky.sunDirectionArray[1];
                const [fR, fG, fB] = computeUnderwaterFogColor(uwDepth, stormFrame.intensity, stormFrame.flash, sunY, sky.sunColorArray);
                uwClearColor.set(fR, fG, fB);
                blendedClearColor.set(
                    aboveClearColor.r + (uwClearColor.r - aboveClearColor.r) * uwBlend,
                    aboveClearColor.g + (uwClearColor.g - aboveClearColor.g) * uwBlend,
                    aboveClearColor.b + (uwClearColor.b - aboveClearColor.b) * uwBlend
                );
                cameraEntity.camera.clearColor = blendedClearColor;
                // Exponential underwater visibility fog matching TERRAIN_FS (exp(-dist * density));
                // PlayCanvas linearizes scene.fog.color internally, so encode linear fog RGB to sRGB first.
                app.scene.fog.type = FOG_EXP;
                uwFogLinear.set(fR, fG, fB);
                app.scene.fog.color.gamma(uwFogLinear);
                app.scene.fog.density = computeUnderwaterFogDensity(uwDepth, stormFrame.intensity) * uwBlend;
                // Hard-cull distant shoal rocks beyond ~460m underwater so the colossal abyssal reef stays visible in fog.
                const shoalDist = Math.hypot(camP.x - 395.0, camP.z + 78.0);
                coastRocks.enabled = !(uwBlend > 0.65 && shoalDist > 460.0);
            } else {
                cameraEntity.camera.clearColor = aboveClearColor;
                app.scene.fog.type = FOG_NONE;
                coastRocks.enabled = true;
            }
            vegetation.update(simDt);
            const focus = resolveMinimapFocus(controller.mode, player, jetski, camP);
            const [kX, kZ] = kraken.currentPosition;
            const [sX, , sZ] = shark.currentPosition;
            minimap.update({
                x: focus.x,
                y: focus.y,
                z: focus.z,
                fwdX: camFwd.x,
                fwdZ: camFwd.z,
                jetskiX: player.isRiding ? null : jetski.state.x,
                jetskiZ: player.isRiding ? null : jetski.state.z,
                krakenX: kX,
                krakenZ: kZ,
                krakenDiveT: kraken.diveBlend,
                sharkX: sX,
                sharkZ: sZ,
                sharkYaw: shark.currentYaw,
                sharkSurface: shark.isSurfacePass,
                sharkHunting: shark.isHunting,
                storm: stormFrame.intensity,
                time: stormFrame.time
            });

            frames += 1;
            fpsTimer += dt;
            if (fpsTimer >= 0.5 && statusFps) {
                statusFps.textContent = String(Math.round(frames / fpsTimer));
                frames = 0;
                fpsTimer = 0;
            }
        });

        app.on('prerender', () => {
            if (player.isRiding && jetski.steeringNode) {
                player.syncSteeringHands(jetski.steeringNode, jetski.state.steer * 14.0);
            } else {
                player.applySwimCoreMotion(swimAnimClock);
            }
        });

        app.on('postrender', () => {
            player.restoreSwimCoreMotion();
        });

        app.start();

        // Warm one frame so LUTs and FFT buffers are populated before dismissing loader.
        requestAnimationFrame(() => {
            if (loader) loader.classList.add('gone');
            setTimeout(() => { if (loader) loader.hidden = true; }, 450);
        });

        window.__oceanApp = {
            app,
            ocean,
            sky,
            storm,
            kraken,
            shark,
            vegetation,
            underwaterReef,
            player,
            characterViewer,
            jetski,
            controller,
            gamepad,
            perf,
            toggleMountJetski,
            toggleDive,
            respawnToIsland,
            presets: PRESETS,
            setPreset(id) {
                const p = PRESETS.find((item) => item.id === id);
                if (p) {
                    ui.setActivePreset(p.id);
                    ui.syncOutputs(p);
                    applyPreset(p);
                }
            }
        };
    } catch (err) {
        fail(err);
    }
}

bootstrap();
