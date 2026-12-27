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
import { createCoastalTerrain } from './scene/terrain.js';
import { createIslandVegetation } from './scene/vegetation.js';
import { createPlayerCharacter } from './scene/character.js';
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
            antialias: false,
            alpha: false,
            depth: true,
            stencil: true,
            preserveDrawingBuffer: true
        });

        const app = new Application(canvas, { graphicsDevice: device });
        app.setCanvasFillMode(FILLMODE_FILL_WINDOW);
        app.setCanvasResolution(RESOLUTION_AUTO);
        app.graphicsDevice.maxPixelRatio = Math.min(window.devicePixelRatio || 1, 2);

        window.addEventListener('resize', () => app.resizeCanvas());

        const cameraEntity = new Entity('MainCamera');
        cameraEntity.addComponent('camera', {
            nearClip: 0.25,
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
        cameraFrame.rendering.samples = 1;
        cameraFrame.bloom.enabled = true;
        cameraFrame.bloom.intensity = 0.008;
        cameraFrame.bloom.blurLevel = 8;
        cameraFrame.update();

        const initial = PRESETS[0];
        const params = new URLSearchParams(window.location.search);
        const startPresetId = params.get('preset');
        const startPreset = PRESETS.find((p) => p.id === startPresetId) ?? initial;
        const startFft = Number(params.get('fft')) || 256;

        const sky = new SkySystem(app, startPreset.sky);
        const ocean = new OceanSystem(app, { ...startPreset.ocean, fftSize: startFft });
        ocean.setSky(sky);

        const terrain = await createCoastalTerrain(app);
        terrain.syncSky(sky);
        const vegetation = createIslandVegetation(app);
        vegetation.syncSky(sky);
        terrain.setPalmShadows(vegetation.palms);
        const [, player] = await Promise.all([
            loadCoastRocks(app),
            createPlayerCharacter(app, { x: -118.0, z: 86.0, height: 1.88 })
        ]);
        player.syncSky(sky);

        sky.onUpdate = (s) => {
            ocean.setSky(s);
            terrain.syncSky(s);
            vegetation.syncSky(s);
            player.syncSky(s);
        };

        const controller = new CameraController(cameraEntity, canvas);
        controller.setFollowTarget(player);
        player.setEnabled(true);

        const applyPreset = (p) => {
            sky.setParameters(p.sky);
            ocean.setParameters(p.ocean);
            if (controller.mode !== 'follow') {
                controller.setPresetView(p.view);
            }
        };

        const ui = mountControls({
            onPreset: applyPreset,
            onOceanChange: (patch) => ocean.setParameters(patch),
            onSkyChange: (patch) => sky.setParameters(patch),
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
            player.update(clampedDt, controller.followYaw);
            controller.update(clampedDt);
            ocean.update(simDt, cameraEntity);
            vegetation.update(simDt);

            frames += 1;
            fpsTimer += dt;
            if (fpsTimer >= 0.5 && statusFps) {
                statusFps.textContent = String(Math.round(frames / fpsTimer));
                frames = 0;
                fpsTimer = 0;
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
            vegetation,
            player,
            controller,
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
