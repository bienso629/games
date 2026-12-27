import {
    Entity,
    MeshInstance,
    ShaderMaterial,
    SEMANTIC_POSITION,
    CULLFACE_NONE,
    BLEND_NORMAL
} from 'playcanvas';
import { OceanFftBand } from './fftGpu.js';
import { createAdaptiveOceanMesh } from './waterMesh.js';
import { createFoamTexture } from './foam.js';
import { buildCpuWaveComponents, evaluateCpuWaveHeight } from './spectrum.js';
import { OCEAN_SURFACE_VS, OCEAN_SURFACE_FS } from './shaders.js';

export const OCEAN_PATCH_0 = 180.0;
export const OCEAN_PATCH_1 = 37.0;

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
            radialSegments: 180,
            rings: 150,
            innerRadius: 0.4,
            outerRadius: 2200.0
        });

        this._buildBands();
        this._rebuildCpuWaves();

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
                amplitude: 0.0042,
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
                amplitude: 0.0028,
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
                amplitude: 0.0042,
                seed: next.seed
            });
            this.band1.updateSpectrum({
                windSpeed: Math.max(next.windSpeed * 0.72, 2.5),
                windDirectionDeg: next.windDirectionDeg + 21.0,
                swellStrength: 0.0,
                amplitude: 0.0028,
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

    getHeightAt(x, z) {
        return evaluateCpuWaveHeight(this.cpuWaves, x, z, this.time, this.params.seaLevel);
    }

    update(dt, cameraEntity) {
        this.time += dt;
        this.band0.update(this.time, this.params.choppiness);
        this.band1.update(this.time * 1.12, this.params.choppiness * 0.75);

        const pos = cameraEntity.getPosition();
        const snap = 2.0;
        const snappedX = Math.floor(pos.x / snap) * snap;
        const snappedZ = Math.floor(pos.z / snap) * snap;

        this.material.setParameter('uCameraSnapped', [snappedX, 0.0, snappedZ]);
        this.material.setParameter('uTime', this.time);
    }

    destroy() {
        this.band0.destroy();
        this.band1.destroy();
        this.foamTex.destroy();
        this.meshInstance.destroy();
        this.mesh.destroy();
        this.material.destroy();
        this.entity.destroy();
    }
}
