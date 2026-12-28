import {
    Application,
    CameraFrame,
    Entity,
    FILLMODE_FILL_WINDOW,
    RESOLUTION_AUTO,
    TONEMAP_ACES2,
    Color,
    createGraphicsDevice
} from 'playcanvas';
import { OceanSystem } from './ocean/OceanSystem.js';
import { SkySystem } from './sky/SkySystem.js';
import { createCoastalTerrain, sampleCoastHeight } from './scene/terrain.js';
import { createIslandVegetation } from './scene/vegetation.js';
import { createPlayerCharacter } from './scene/character.js';
import { JETSKI_ANCHORS, createJetski } from './scene/jetski.js';
import { createStormSystem } from './scene/storm.js';
import { loadCoastRocks } from './scene/coastRocks.js';
import { CameraController } from './scene/cameraController.js';
import { PRESETS, mountControls } from './scene/controls.js';

async function bootstrap() {
    const canvas = document.getElementById('viewport');
    const errorBox = document.getElementById('error-overlay');
    const loader = document.getElementById('loader');
    const statusBackend = document.getElementById('hud-backend');
    const statusFps = document.getElementById('hud-fps');

    const fail = (err) => {
        console.error(err);
        if (loader) loader.hidden = true;
        if (errorBox) {
            errorBox.hidden = false;
            errorBox.textContent = String(err?.stack || err);
        }
    };

    try {
        const device = await createGraphicsDevice(canvas, {
            deviceTypes: ['webgl2'],
            antialias: true,
            alpha: false,
            depth: true,
            stencil: true,
            preserveDrawingBuffer: true
        });

        const app = new Application(canvas, { graphicsDevice: device });
        app.setCanvasFillMode(FILLMODE_FILL_WINDOW);
        app.setCanvasResolution(RESOLUTION_AUTO);
        app.graphicsDevice.maxPixelRatio = Math.min(window.devicePixelRatio || 1, 3);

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
        cameraFrame.rendering.samples = Math.min(4, device.maxSamples || 1);
        cameraFrame.bloom.enabled = true;
        cameraFrame.bloom.intensity = 0.008;
        cameraFrame.bloom.blurLevel = 8;
        cameraFrame.update();

        const initial = PRESETS[0];
        const params = new URLSearchParams(window.location.search);
        const startPresetId = params.get('preset');
        const startPreset = PRESETS.find((p) => p.id === startPresetId) ?? initial;
        const startFft = Number(params.get('fft')) || 512;

        const sky = new SkySystem(app, startPreset.sky);
        const ocean = new OceanSystem(app, { ...startPreset.ocean, fftSize: startFft });
        ocean.setSky(sky);

        const terrain = await createCoastalTerrain(app);
        terrain.syncSky(sky);
        const vegetation = createIslandVegetation(app);
        vegetation.syncSky(sky);
        terrain.setPalmShadows(vegetation.palms);
        const [coastRocks, player, jetski] = await Promise.all([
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
        jetski.setObstacles(coastRocks.rockColliders);
        player.setObstacles(coastRocks.rockColliders);
        const storm = createStormSystem(app, cameraEntity, {
            ocean,
            getGroundHeight: sampleCoastHeight,
            player,
            jetski,
            rockColliders: coastRocks.rockColliders
        });
        storm.setIntensity(startPreset.storm ?? 0.0);
        player.syncSky(sky);
        jetski.syncSky(sky);

        sky.onUpdate = (s) => {
            ocean.setSky(s);
            terrain.syncSky(s);
            vegetation.syncSky(s);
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
        const skyboxLayer = app.scene.layers.getLayerByName('Skybox');
        const aboveClearColor = new Color(0.03, 0.06, 0.11);
        const uwClearColor = new Color(0.022, 0.215, 0.295);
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
            if (controller.mode !== 'follow') {
                controller.setPresetView(p.view);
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
            // If player clicks Dive while still on shore/shallow sand, jump right to the clear offshore dive spot.
            if (!player.setDiving(true)) {
                player.teleport(-114.0, -65.0, Math.PI);
                player.setDiving(true);
            }
            controller.followYaw = (player.state.yaw * 180.0) / Math.PI + 180.0;
            return player.state.isDiving;
        };

        const ui = mountControls({
            onPreset: applyPreset,
            onOceanChange: (patch) => ocean.setParameters(patch),
            onSkyChange: (patch) => sky.setParameters(patch),
            onToggleDive: toggleDive,
            onToggleMode: () => {
                const mode = controller.toggleMode();
                player.setEnabled(mode === 'follow');
                return mode;
            },
            onTogglePause: () => {
                controller.paused = !controller.paused;
                return controller.paused;
            }
        });
        ui.setActivePreset(startPreset.id);
        ui.syncOutputs(startPreset);

        if (statusBackend) {
            statusBackend.textContent = device.isWebGL2 ? 'WebGL2 FFT' : 'WebGL';
        }

        let simPaused = false;
        let frames = 0;
        let fpsTimer = 0;

        app.on('update', (dt) => {
            const clampedDt = Math.min(dt, 0.05);
            const simDt = simPaused ? 0 : clampedDt;
            ocean.update(simDt, cameraEntity);
            player.update(clampedDt, controller.followYaw);
            jetski.setAudioMuted(simPaused);
            jetski.update(clampedDt, cameraEntity);
            if (player.isRiding && controller.mode === 'follow' && Math.abs(jetski.state.speed) > 0.6) {
                const desiredYaw = (jetski.state.yaw * 180.0) / Math.PI + 180.0;
                let diff = desiredYaw - controller.followYaw;
                while (diff > 180) diff -= 360;
                while (diff < -180) diff += 360;
                controller.followYaw += diff * (1.0 - Math.exp(-3.4 * clampedDt));
            }
            if (ridePrompt) {
                if (controller.mode === 'follow' && player.isRiding) {
                    ridePrompt.hidden = false;
                    ridePrompt.textContent = 'Riding Water Bike · WASD drive/reverse · Shift boost · E/F dismount';
                } else if (controller.mode === 'follow' && player.state.isDiving) {
                    ridePrompt.hidden = false;
                    ridePrompt.textContent = 'Diving · Hold Shift deeper · Release Shift surface · WASD swim';
                } else if (controller.mode === 'follow' && player.state.isSwimming) {
                    ridePrompt.hidden = false;
                    ridePrompt.textContent = 'Swimming · Hold Shift to dive · Release to surface';
                } else if (controller.mode === 'follow' && jetski.distanceTo(player.state.x, player.state.z) <= 4.4) {
                    ridePrompt.hidden = false;
                    ridePrompt.textContent = 'Press E / F to ride Water Bike';
                } else {
                    ridePrompt.hidden = true;
                }
            }
            ui.setDiveActive(player.state.isDiving);
            controller.update(clampedDt);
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

            sky.setUnderwaterBlend(uwBlend);
            ocean.setUnderwaterBlend(uwBlend);
            terrain.setUnderwaterBlend(uwBlend);
            if (underwaterTint) {
                underwaterTint.style.opacity = uwBlend.toFixed(3);
                if (stormFrame.intensity > 0.01) {
                    const si = stormFrame.intensity;
                    const fl = Math.min(1.0, stormFrame.flash);
                    const c1r = Math.round(44 * (1 - si) + (12 + fl * 42) * si);
                    const c1g = Math.round(196 * (1 - si) + (24 + fl * 62) * si);
                    const c1b = Math.round(214 * (1 - si) + (34 + fl * 86) * si);
                    const c2r = Math.round(8 * (1 - si) + (4 + fl * 16) * si);
                    const c2g = Math.round(72 * (1 - si) + (14 + fl * 26) * si);
                    const c2b = Math.round(98 * (1 - si) + (22 + fl * 38) * si);
                    underwaterTint.style.background = `radial-gradient(circle at 50% 15%, rgba(${c1r}, ${c1g}, ${c1b}, ${(0.08 + 0.22 * si).toFixed(2)}), rgba(${c2r}, ${c2g}, ${c2b}, ${(0.24 + 0.26 * si).toFixed(2)}) 72%, rgba(${Math.round(4 * (1 - si) + 2 * si)}, ${Math.round(38 * (1 - si) + 8 * si)}, ${Math.round(58 * (1 - si) + 14 * si)}, ${(0.42 + 0.28 * si).toFixed(2)}))`;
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
                const tSun = Math.max(0.0, Math.min(1.0, (sunY + 0.14) / 0.38));
                const uwSun = 0.14 + 0.86 * (tSun * tSun * (3.0 - 2.0 * tSun));
                const sc = sky.sunColorArray;
                const sI = stormFrame.intensity;
                const fl = stormFrame.flash;
                const sunR = 0.022 * uwSun * (0.45 + 0.55 * sc[0]);
                const sunG = 0.215 * uwSun * (0.45 + 0.55 * sc[1]);
                const sunB = 0.295 * uwSun * (0.45 + 0.55 * sc[2]);
                const stR = 0.009 + 0.036 * fl;
                const stG = 0.026 + 0.068 * fl;
                const stB = 0.036 + 0.098 * fl;
                uwClearColor.set(
                    sunR * (1 - sI) + stR * sI,
                    sunG * (1 - sI) + stG * sI,
                    sunB * (1 - sI) + stB * sI
                );
                blendedClearColor.set(
                    aboveClearColor.r + (uwClearColor.r - aboveClearColor.r) * uwBlend,
                    aboveClearColor.g + (uwClearColor.g - aboveClearColor.g) * uwBlend,
                    aboveClearColor.b + (uwClearColor.b - aboveClearColor.b) * uwBlend
                );
                cameraEntity.camera.clearColor = blendedClearColor;
            } else {
                cameraEntity.camera.clearColor = aboveClearColor;
            }
            vegetation.update(simDt);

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
            }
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
            vegetation,
            player,
            jetski,
            controller,
            toggleMountJetski,
            toggleDive,
            presets: PRESETS,
            setPreset(id) {
                const p = PRESETS.find((item) => item.id === id);
                if (p) {
                    ui.setActivePreset(p.id);
                    ui.syncOutputs(p);
                    applyPreset(p);
                }
            },
            setSimPaused(v) { simPaused = Boolean(v); }
        };
    } catch (err) {
        fail(err);
    }
}

bootstrap();
