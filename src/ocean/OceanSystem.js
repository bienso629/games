import {
    Entity,
    MeshInstance,
    ShaderMaterial,
    ShaderUtils,
    Texture,
    RenderTarget,
    drawQuadWithShader,
    SEMANTIC_POSITION,
    PIXELFORMAT_RGBA8,
    FILTER_NEAREST,
    ADDRESS_CLAMP_TO_EDGE,
    CULLFACE_NONE,
    BLEND_NORMAL
} from 'playcanvas';
import { OceanFftBand } from './fftGpu.js';
import { createAdaptiveOceanMesh } from './waterMesh.js';
import { createFoamTexture } from './foam.js';
import { buildCpuWaveComponents, evaluateCpuWaveHeight } from './spectrum.js';
import {
    FULLSCREEN_QUAD_VS,
    OCEAN_SURFACE_VS,
    OCEAN_SURFACE_FS,
    OCEAN_WAVE_PROBE_FS
} from './shaders.js';

export const OCEAN_PATCH_0 = 180.0;
export const OCEAN_PATCH_1 = 37.0;

function bandAmplitudeForWind(base, windSpeed) {
    // Keep calm/moderate winds intact while softly taming Phillips L^2 low-frequency blowup
    // so gale/storm presets produce fierce ~2-3m swells without folding or plunging toward seabed.
    const excess = Math.max(0.0, windSpeed - 10.0);
    return base / (1.0 + excess * 0.36);
}

/**
 * Coordinates the two-cascade Tessendorf FFT ocean simulation, adaptive horizon mesh,
 * procedural bubble foam texture, CPU elevation probes, and surface ShaderMaterial.
 */
export class OceanSystem {
    constructor(app, options = {}) {
        this.app = app;
        this.device = app.graphicsDevice;

        this.params = {
            seaLevel: 0.0,
            windSpeed: options.windSpeed ?? 9.5,
            windDirectionDeg: options.windDirectionDeg ?? 32.0,
            swellStrength: options.swellStrength ?? 0.65,
            swellDirectionDeg: options.swellDirectionDeg ?? -18.0,
            amplitude: options.amplitude ?? 1.0,
            choppiness: options.choppiness ?? 1.25,
            clarity: options.clarity ?? 14.0,
            foamStrength: options.foamStrength ?? 0.9,
            roughness: options.roughness ?? 0.055,
            fftSize: options.fftSize ?? 256,
            seed: options.seed ?? 1337,
            deepColor: options.deepColor ?? [0.004, 0.052, 0.125],
            shallowColor: options.shallowColor ?? [0.015, 0.325, 0.345]
        };

        this.time = 0.0;
        this.foamTex = createFoamTexture(this.device, 256);
        this.mesh = createAdaptiveOceanMesh(this.device, {
            radialSegments: options.radialSegments ?? 180,
            rings: options.rings ?? 150,
            innerRadius: 0.4,
            outerRadius: 2200.0
        });

        this._buildBands();
        this._rebuildCpuWaves();
        this._initWaveProbe();

        this.material = new ShaderMaterial({
            uniqueName: 'CleanOceanSurface_v1',
            attributes: { vertex_position: SEMANTIC_POSITION },
            vertexGLSL: OCEAN_SURFACE_VS,
            fragmentGLSL: OCEAN_SURFACE_FS
        });
        this.material.cull = CULLFACE_NONE; // Render both sides for underwater Snell's window
        this.material.blendType = BLEND_NORMAL;
        this.material.depthWrite = true;
        this.material.depthTest = true;

        this._syncStaticUniforms();

        this.meshInstance = new MeshInstance(this.mesh, this.material);
        this.meshInstance.castShadow = false;
        this.meshInstance.receiveShadow = false;
        this.meshInstance.cull = false;

        this.entity = new Entity('CleanOceanSurface');
        this.entity.addComponent('render', {
            meshInstances: [this.meshInstance],
            castShadows: false,
            receiveShadows: false
        });

        // Render ocean in the World layer after opaque geometry (transparent draw order).
        const worldLayer = app.scene.layers.getLayerByName('World');
        if (worldLayer) {
            this.entity.render.layers = [worldLayer.id];
        }
        app.root.addChild(this.entity);
    }

    _buildBands() {
        if (this.band0) this.band0.destroy();
        if (this.band1) this.band1.destroy();

        const n = this.params.fftSize;
        this.band0 = new OceanFftBand(this.device, {
            id: 'oceanBand0',
            size: n,
            patchSize: OCEAN_PATCH_0,
            spectrumParams: {
                windSpeed: this.params.windSpeed,
                windDirectionDeg: this.params.windDirectionDeg,
                swellStrength: this.params.swellStrength,
                swellDirectionDeg: this.params.swellDirectionDeg,
                swellWavelength: 88.0,
                amplitude: bandAmplitudeForWind(0.0042, this.params.windSpeed),
                seed: this.params.seed
            }
        });

        this.band1 = new OceanFftBand(this.device, {
            id: 'oceanBand1',
            size: n,
            patchSize: OCEAN_PATCH_1,
            spectrumParams: {
                windSpeed: Math.max(this.params.windSpeed * 0.72, 2.5),
                windDirectionDeg: this.params.windDirectionDeg + 21.0,
                swellStrength: 0.0,
                amplitude: bandAmplitudeForWind(0.0028, this.params.windSpeed * 0.72),
                smallWaveCutoff: 0.0022,
                seed: this.params.seed + 7919
            }
        });
    }

    _rebuildCpuWaves() {
        this.cpuWaves = buildCpuWaveComponents({
            windSpeed: this.params.windSpeed,
            windDirectionDeg: this.params.windDirectionDeg,
            swellStrength: this.params.swellStrength,
            swellDirectionDeg: this.params.swellDirectionDeg,
            waveHeightScale: this.params.amplitude,
            seed: this.params.seed
        }, 16);
    }

    _syncStaticUniforms() {
        const m = this.material;
        m.setParameter('uDisp0', this.band0.displacement.texture);
        m.setParameter('uDisp1', this.band1.displacement.texture);
        m.setParameter('uDeriv0', this.band0.derivatives.texture);
        m.setParameter('uDeriv1', this.band1.derivatives.texture);
        m.setParameter('uFoamTex', this.foamTex);
        m.setParameter('uPatchSize0', OCEAN_PATCH_0);
        m.setParameter('uPatchSize1', OCEAN_PATCH_1);
        m.setParameter('uSeaLevel', this.params.seaLevel);
        m.setParameter('uAmplitude', this.params.amplitude);
        m.setParameter('uChoppiness', this.params.choppiness);
        m.setParameter('uClarity', this.params.clarity);
        m.setParameter('uFoamStrength', this.params.foamStrength);
        m.setParameter('uRoughness', this.params.roughness);
        m.setParameter('uWindSpeed', this.params.windSpeed);
        m.setParameter('uDeepColor', this.params.deepColor);
        m.setParameter('uShallowColor', this.params.shallowColor);
        m.setParameter('uJetskiPos', [0.0, 0.0]);
        m.setParameter('uJetskiFwd', [0.0, 1.0]);
        m.setParameter('uJetskiSpeed', 0.0);
        m.setParameter('uJetskiSteer', 0.0);
        m.setParameter('uJetskiY', 0.0);
        m.setParameter('uJetskiPitch', 0.0);
        m.setParameter('uJetskiPos3', [0.0, 0.0, 0.0]);
        m.setParameter('uJetskiRight', [1.0, 0.0, 0.0]);
        m.setParameter('uJetskiUp', [0.0, 1.0, 0.0]);
        m.setParameter('uJetskiFwd3', [0.0, 0.0, 1.0]);
        m.setParameter('uUnderwaterBlend', 0.0);
        m.setParameter('uUwDepth', 0.0);
        m.setParameter('uStorm', 0.0);
        m.setParameter('uLightningFlash', 0.0);
        m.setParameter('uLightningDir', [0.35, 0.42, -0.84]);
    }

    setUnderwaterBlend(blend, uwDepth = 0.0) {
        const clamped = Math.max(0.0, Math.min(1.0, blend));
        this.material.setParameter('uUnderwaterBlend', clamped);
        this.material.setParameter('uUwDepth', Math.max(0.0, uwDepth));
        // Disable ocean depth writes while submerged so distant wave troughs never slice
        // translucent god-rays, fish, or rising bubbles along a flat horizontal seam.
        this.material.depthWrite = clamped < 0.05;
    }

    setStorm(intensity, lightningFlash = 0.0, lightningDir = null) {
        const m = this.material;
        m.setParameter('uStorm', Math.max(0.0, Math.min(1.0, intensity)));
        m.setParameter('uLightningFlash', Math.max(0.0, lightningFlash));
        if (lightningDir) m.setParameter('uLightningDir', lightningDir);
    }

    setJetskiWake(x, z, fwdX, fwdZ, speed, steer, y = 0.0, pitchDeg = 0.0, basis = null) {
        const m = this.material;
        m.setParameter('uJetskiPos', [x, z]);
        m.setParameter('uJetskiFwd', [fwdX, fwdZ]);
        m.setParameter('uJetskiSpeed', speed);
        m.setParameter('uJetskiSteer', steer);
        m.setParameter('uJetskiY', y);
        m.setParameter('uJetskiPitch', (pitchDeg * Math.PI) / 180.0);
        if (basis) {
            m.setParameter('uJetskiPos3', basis.pos);
            m.setParameter('uJetskiRight', basis.right);
            m.setParameter('uJetskiUp', basis.up);
            m.setParameter('uJetskiFwd3', basis.fwd);
        } else {
            m.setParameter('uJetskiPos3', [x, y, z]);
            m.setParameter('uJetskiRight', [fwdZ, 0.0, -fwdX]);
            m.setParameter('uJetskiUp', [0.0, 1.0, 0.0]);
            m.setParameter('uJetskiFwd3', [fwdX, 0.0, fwdZ]);
        }
    }

    setParameters(patch) {
        const prev = this.params;
        const next = { ...prev, ...patch };
        const rebuildFft = next.fftSize !== prev.fftSize;
        const updateSpec = rebuildFft ||
            next.windSpeed !== prev.windSpeed ||
            next.windDirectionDeg !== prev.windDirectionDeg ||
            next.swellStrength !== prev.swellStrength ||
            next.swellDirectionDeg !== prev.swellDirectionDeg ||
            next.seed !== prev.seed;

        this.params = next;

        if (rebuildFft) {
            this._buildBands();
            this._syncStaticUniforms();
        } else if (updateSpec) {
            this.band0.updateSpectrum({
                windSpeed: next.windSpeed,
                windDirectionDeg: next.windDirectionDeg,
                swellStrength: next.swellStrength,
                swellDirectionDeg: next.swellDirectionDeg,
                swellWavelength: 88.0,
                amplitude: bandAmplitudeForWind(0.0042, next.windSpeed),
                seed: next.seed
            });
            this.band1.updateSpectrum({
                windSpeed: Math.max(next.windSpeed * 0.72, 2.5),
                windDirectionDeg: next.windDirectionDeg + 21.0,
                swellStrength: 0.0,
                amplitude: bandAmplitudeForWind(0.0028, next.windSpeed * 0.72),
                smallWaveCutoff: 0.0022,
                seed: next.seed + 7919
            });
        }

        if (updateSpec || next.amplitude !== prev.amplitude) {
            this._rebuildCpuWaves();
        }

        const m = this.material;
        m.setParameter('uAmplitude', next.amplitude);
        m.setParameter('uChoppiness', next.choppiness);
        m.setParameter('uClarity', next.clarity);
        m.setParameter('uFoamStrength', next.foamStrength);
        m.setParameter('uRoughness', next.roughness);
        m.setParameter('uWindSpeed', next.windSpeed);
        m.setParameter('uDeepColor', next.deepColor);
        m.setParameter('uShallowColor', next.shallowColor);
    }

    setSky(skySystem) {
        const m = this.material;
        m.setParameter('uSkyViewLut', skySystem.skyViewTexture);
        m.setParameter('uSunDir', skySystem.sunDirectionArray);
        m.setParameter('uSunColor', skySystem.sunColorArray);
        m.setParameter('uSunIntensity', skySystem.sunIntensity);
        m.setParameter('uHaze', skySystem.params.haze);
    }

    _initWaveProbe() {
        const dev = this.device;
        const gl = dev.gl;
        this._probePoints = [
            [0, 0], [0, 1.35], [0, -1.25], [0.55, 0], [-0.55, 0], [0, 0], [0, 0], [0, 0]
        ];
        this._probeHeights = null;
        this._playerHeight = null;
        this._camHeight = null;
        this._camNearHeight = null;
        this._playerProbeSentXZ = [0, 0];
        this._playerProbeReadyXZ = null;
        this._camProbeSentXZ = [0, 0];
        this._camProbeReadyXZ = null;
        this._camNearProbeSentXZ = [0, 0];
        this._camNearProbeReadyXZ = null;
        this._probeBytes = new Uint8Array(8 * 4);
        this._probeSync = null;
        this._probePbo = null;
        this._probeRt = null;
        this._probeShader = null;

        if (!gl || typeof gl.createBuffer !== 'function' || typeof gl.fenceSync !== 'function') {
            return;
        }
        const tex = new Texture(dev, {
            name: 'oceanWaveProbe_tex',
            width: 8,
            height: 1,
            format: PIXELFORMAT_RGBA8,
            mipmaps: false,
            minFilter: FILTER_NEAREST,
            magFilter: FILTER_NEAREST,
            addressU: ADDRESS_CLAMP_TO_EDGE,
            addressV: ADDRESS_CLAMP_TO_EDGE
        });
        this._probeRt = {
            texture: tex,
            target: new RenderTarget({ name: 'oceanWaveProbe_rt', colorBuffer: tex, depth: false })
        };
        this._probeShader = ShaderUtils.createShader(dev, {
            uniqueName: 'CleanOceanWaveProbe_v1',
            attributes: { aPosition: SEMANTIC_POSITION },
            vertexGLSL: FULLSCREEN_QUAD_VS,
            fragmentGLSL: OCEAN_WAVE_PROBE_FS
        });
        this._probePbo = gl.createBuffer();
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this._probePbo);
        gl.bufferData(gl.PIXEL_PACK_BUFFER, this._probeBytes.byteLength, gl.STREAM_READ);
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    }

    setJetskiProbePoints(center, bow, stern, port, stbd) {
        this._probePoints[0][0] = center[0]; this._probePoints[0][1] = center[1];
        this._probePoints[1][0] = bow[0];    this._probePoints[1][1] = bow[1];
        this._probePoints[2][0] = stern[0];  this._probePoints[2][1] = stern[1];
        this._probePoints[3][0] = port[0];   this._probePoints[3][1] = port[1];
        this._probePoints[4][0] = stbd[0];   this._probePoints[4][1] = stbd[1];
    }

    getJetskiSurfaceHeights() {
        return this._probeHeights;
    }

    setPlayerProbePoint(x, z) {
        this._probePoints[5][0] = x;
        this._probePoints[5][1] = z;
    }

    getPlayerSurfaceHeight(x, z) {
        if (this._playerHeight === null || !this._playerProbeReadyXZ) return null;
        if (Math.hypot(x - this._playerProbeReadyXZ[0], z - this._playerProbeReadyXZ[1]) > 2.5) return null;
        return this._playerHeight;
    }

    getCameraSurfaceHeight(x, z) {
        if (this._camHeight === null || !this._camProbeReadyXZ) return null;
        if (Math.hypot(x - this._camProbeReadyXZ[0], z - this._camProbeReadyXZ[1]) > 3.5) return null;
        return this._camHeight;
    }

    getCameraNearSurfaceHeight(x, z) {
        if (this._camNearHeight === null || !this._camNearProbeReadyXZ) return null;
        if (Math.hypot(x - this._camNearProbeReadyXZ[0], z - this._camNearProbeReadyXZ[1]) > 3.5) return null;
        return this._camNearHeight;
    }

    _updateWaveProbe() {
        const gl = this.device.gl;
        if (!gl || !this._probeRt || !this._probeShader || !this._probePbo) return;

        // Poll previous async PBO readback without stalling the GPU pipeline.
        if (this._probeSync) {
            const status = gl.clientWaitSync(this._probeSync, 0, 0);
            if (status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED) {
                gl.deleteSync(this._probeSync);
                this._probeSync = null;
                gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this._probePbo);
                gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this._probeBytes);
                gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
                const d = this._probeBytes;
                const dec = (i) => ((d[i * 4] * 256 + d[i * 4 + 1]) / 65535.0) * 24.0 - 12.0;
                this._probeHeights = {
                    center: dec(0),
                    bow: dec(1),
                    stern: dec(2),
                    port: dec(3),
                    stbd: dec(4)
                };
                this._playerHeight = dec(5);
                this._playerProbeReadyXZ = [this._playerProbeSentXZ[0], this._playerProbeSentXZ[1]];
                this._camHeight = dec(6);
                this._camProbeReadyXZ = [this._camProbeSentXZ[0], this._camProbeSentXZ[1]];
                this._camNearHeight = dec(7);
                this._camNearProbeReadyXZ = [this._camNearProbeSentXZ[0], this._camNearProbeSentXZ[1]];
            } else if (status === gl.WAIT_FAILED) {
                gl.deleteSync(this._probeSync);
                this._probeSync = null;
            }
        }

        // Queue a new 8x1 height evaluation pass when PBO slot is free.
        if (!this._probeSync) {
            const scope = this.device.scope;
            scope.resolve('uProbe0').setValue(this._probePoints[0]);
            scope.resolve('uProbe1').setValue(this._probePoints[1]);
            scope.resolve('uProbe2').setValue(this._probePoints[2]);
            scope.resolve('uProbe3').setValue(this._probePoints[3]);
            scope.resolve('uProbe4').setValue(this._probePoints[4]);
            scope.resolve('uProbe5').setValue(this._probePoints[5]);
            scope.resolve('uProbe6').setValue(this._probePoints[6]);
            scope.resolve('uProbe7').setValue(this._probePoints[7]);
            this._playerProbeSentXZ[0] = this._probePoints[5][0];
            this._playerProbeSentXZ[1] = this._probePoints[5][1];
            this._camProbeSentXZ[0] = this._probePoints[6][0];
            this._camProbeSentXZ[1] = this._probePoints[6][1];
            this._camNearProbeSentXZ[0] = this._probePoints[7][0];
            this._camNearProbeSentXZ[1] = this._probePoints[7][1];
            scope.resolve('uSeaLevel').setValue(this.params.seaLevel);
            scope.resolve('uDisp0').setValue(this.band0.displacement.texture);
            scope.resolve('uDisp1').setValue(this.band1.displacement.texture);
            scope.resolve('uPatchSize0').setValue(OCEAN_PATCH_0);
            scope.resolve('uPatchSize1').setValue(OCEAN_PATCH_1);
            scope.resolve('uAmplitude').setValue(this.params.amplitude);
            scope.resolve('uWindSpeed').setValue(this.params.windSpeed);
            scope.resolve('uTime').setValue(this.time);
            drawQuadWithShader(this.device, this._probeRt.target, this._probeShader, null, null, 'oceanWaveProbe');

            const prevFb = gl.getParameter(gl.FRAMEBUFFER_BINDING);
            gl.bindFramebuffer(gl.FRAMEBUFFER, this._probeRt.target.impl._glFrameBuffer);
            gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this._probePbo);
            gl.readPixels(0, 0, 8, 1, gl.RGBA, gl.UNSIGNED_BYTE, 0);
            gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
            gl.bindFramebuffer(gl.FRAMEBUFFER, prevFb);
            this._probeSync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
            gl.flush();
        }
    }

    getHeightAt(x, z) {
        return evaluateCpuWaveHeight(this.cpuWaves, x, z, this.time, this.params.seaLevel);
    }

    update(dt, cameraEntity) {
        this.time += dt;
        this.band0.update(this.time, this.params.choppiness);
        this.band1.update(this.time * 1.12, this.params.choppiness * 0.75);

        const pos = cameraEntity.getPosition();
        const fwd = cameraEntity.forward;
        this._probePoints[6][0] = pos.x;
        this._probePoints[6][1] = pos.z;
        this._probePoints[7][0] = pos.x + fwd.x * 0.35;
        this._probePoints[7][1] = pos.z + fwd.z * 0.35;
        this._updateWaveProbe();

        const snap = 2.0;
        const snappedX = Math.floor(pos.x / snap) * snap;
        const snappedZ = Math.floor(pos.z / snap) * snap;

        this.material.setParameter('uCameraSnapped', [snappedX, 0.0, snappedZ]);
        this.material.setParameter('uTime', this.time);
    }

    destroy() {
        const gl = this.device.gl;
        if (gl) {
            if (this._probeSync) gl.deleteSync(this._probeSync);
            if (this._probePbo) gl.deleteBuffer(this._probePbo);
        }
        if (this._probeRt) {
            this._probeRt.target.destroy();
            this._probeRt.texture.destroy();
        }
        this.band0.destroy();
        this.band1.destroy();
        this.foamTex.destroy();
        this.meshInstance.destroy();
        this.mesh.destroy();
        this.material.destroy();
        this.entity.destroy();
    }
}
