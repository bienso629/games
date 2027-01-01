import {
    Entity,
    MeshInstance,
    ShaderMaterial,
    RenderTarget,
    Texture,
    ShaderUtils,
    drawQuadWithShader,
    EnvLighting,
    createSphere,
    SEMANTIC_POSITION,
    PIXELFORMAT_RGBA16F,
    FILTER_LINEAR,
    FILTER_LINEAR_MIPMAP_LINEAR,
    ADDRESS_CLAMP_TO_EDGE,
    ADDRESS_REPEAT,
    CULLFACE_FRONT,
    Vec3,
    Quat,
    Color
} from 'playcanvas';
import {
    ATMO_FULLSCREEN_VS,
    TRANSMITTANCE_LUT_FS,
    SKY_VIEW_LUT_FS,
    EQUIRECT_SKY_FS,
    SKY_DOME_VS,
    SKY_DOME_FS
} from './atmosphereGpu.js';
import { sunDirectionFromAngles, computeSunLighting } from './atmosphereMath.js';

/**
 * Dynamic atmospheric scattering sky renderer (Bruneton/Hillaire style LUTs).
 * Synchronizes directional sun light and PlayCanvas PBR environment atlas.
 */
export class SkySystem {
    constructor(app, options = {}) {
        this.app = app;
        this.device = app.graphicsDevice;

        this.params = {
            sunElevationDeg: options.sunElevationDeg ?? 22.0,
            sunAzimuthDeg: options.sunAzimuthDeg ?? 30.0,
            haze: options.haze ?? 0.42,
            sunRadiance: options.sunRadiance ?? 3.8
        };

        this.sunDirectionArray = [0, 1, 0];
        this.sunColorArray = [1, 1, 1];
        this.sunIntensity = this.params.sunRadiance;
        this._envAtlas = null;
        this._lightSource = null;

        this.transmittanceTex = new Texture(this.device, {
            name: 'AtmoTransmittanceLUT',
            width: 256,
            height: 64,
            format: PIXELFORMAT_RGBA16F,
            mipmaps: false,
            minFilter: FILTER_LINEAR,
            magFilter: FILTER_LINEAR,
            addressU: ADDRESS_CLAMP_TO_EDGE,
            addressV: ADDRESS_CLAMP_TO_EDGE
        });
        this.transmittanceRt = new RenderTarget({ colorBuffer: this.transmittanceTex, depth: false });

        this.skyViewTexture = new Texture(this.device, {
            name: 'AtmoSkyViewLUT',
            width: 256,
            height: 128,
            format: PIXELFORMAT_RGBA16F,
            mipmaps: false,
            minFilter: FILTER_LINEAR,
            magFilter: FILTER_LINEAR,
            addressU: ADDRESS_REPEAT,
            addressV: ADDRESS_CLAMP_TO_EDGE
        });
        this.skyViewRt = new RenderTarget({ colorBuffer: this.skyViewTexture, depth: false });

        this.equirectTex = new Texture(this.device, {
            name: 'AtmoEquirect',
            width: 128,
            height: 64,
            format: PIXELFORMAT_RGBA16F,
            mipmaps: true,
            minFilter: FILTER_LINEAR_MIPMAP_LINEAR,
            magFilter: FILTER_LINEAR,
            addressU: ADDRESS_REPEAT,
            addressV: ADDRESS_CLAMP_TO_EDGE
        });
        this.equirectRt = new RenderTarget({ colorBuffer: this.equirectTex, depth: false });

        const attrs = { aPosition: SEMANTIC_POSITION };
        this.shaderTrans = ShaderUtils.createShader(this.device, {
            uniqueName: 'CleanSkyTransmittance_v1',
            attributes: attrs,
            vertexGLSL: ATMO_FULLSCREEN_VS,
            fragmentGLSL: TRANSMITTANCE_LUT_FS
        });
        this.shaderSkyView = ShaderUtils.createShader(this.device, {
            uniqueName: 'CleanSkyView_v1',
            attributes: attrs,
            vertexGLSL: ATMO_FULLSCREEN_VS,
            fragmentGLSL: SKY_VIEW_LUT_FS
        });
        this.shaderEquirect = ShaderUtils.createShader(this.device, {
            uniqueName: 'CleanSkyEquirect_v1',
            attributes: attrs,
            vertexGLSL: ATMO_FULLSCREEN_VS,
            fragmentGLSL: EQUIRECT_SKY_FS
        });

        // Directional sunlight entity
        this.sunLight = new Entity('DirectionalSun');
        this.sunLight.addComponent('light', {
            type: 'directional',
            color: new Color(1, 0.96, 0.9),
            intensity: 2.6,
            castShadows: true,
            shadowResolution: options.shadowResolution ?? 4096,
            shadowDistance: 170,
            shadowBias: 0.08,
            normalOffsetBias: 0.04
        });
        app.root.addChild(this.sunLight);

        // Sky dome rendered behind opaque geometry on the Skybox layer
        this.domeMesh = createSphere(this.device, { radius: 1.0, latitudeBands: 32, longitudeBands: 48 });
        this.domeMaterial = new ShaderMaterial({
            uniqueName: 'CleanSkyDome_v1',
            attributes: { vertex_position: SEMANTIC_POSITION },
            vertexGLSL: SKY_DOME_VS,
            fragmentGLSL: SKY_DOME_FS
        });
        this.domeMaterial.cull = CULLFACE_FRONT; // Inside of unit sphere
        this.domeMaterial.depthWrite = false;
        this.domeMaterial.depthTest = true;

        this.domeInstance = new MeshInstance(this.domeMesh, this.domeMaterial);
        this.domeInstance.cull = false;
        this.domeInstance.castShadow = false;
        this.domeInstance.receiveShadow = false;

        this.domeEntity = new Entity('CleanSkyDome');
        this.domeEntity.addComponent('render', {
            meshInstances: [this.domeInstance],
            castShadows: false,
            receiveShadows: false
        });
        const skyboxLayer = app.scene.layers.getLayerByName('Skybox');
        if (skyboxLayer) {
            this.domeEntity.render.layers = [skyboxLayer.id];
        }
        app.root.addChild(this.domeEntity);

        this.onUpdate = null;
        this.rebuild();
    }

    setUnderwaterBlend(blend, uwDepth = 0.0) {
        this._uwBlend = Math.max(0.0, Math.min(1.0, blend));
        this._uwDepth = Math.max(0.0, uwDepth);
        this.domeMaterial.setParameter('uUnderwaterBlend', this._uwBlend);
        this.domeMaterial.setParameter('uUwDepth', this._uwDepth);
    }

    setParameters(patch) {
        this.params = { ...this.params, ...patch };
        this.rebuild();
    }

    rebuild() {
        const { sunElevationDeg, sunAzimuthDeg, haze, sunRadiance } = this.params;
        const sunDir = sunDirectionFromAngles(sunElevationDeg, sunAzimuthDeg);
        const lightInfo = computeSunLighting(sunElevationDeg, haze);

        this.sunDirectionArray = sunDir;
        this.sunColorArray = lightInfo.color;
        this.sunIntensity = sunRadiance;

        const scope = this.device.scope;
        scope.resolve('uHaze').setValue(haze);
        drawQuadWithShader(this.device, this.transmittanceRt, this.shaderTrans, null, null, 'SkyTransLUT');

        scope.resolve('uTransmittanceLut').setValue(this.transmittanceTex);
        scope.resolve('uSunDir').setValue(sunDir);
        scope.resolve('uSunIntensity').setValue(sunRadiance);
        drawQuadWithShader(this.device, this.skyViewRt, this.shaderSkyView, null, null, 'SkyViewLUT');

        scope.resolve('uSkyViewLut').setValue(this.skyViewTexture);
        scope.resolve('uSunColor').setValue(lightInfo.color);
        drawQuadWithShader(this.device, this.equirectRt, this.shaderEquirect, null, null, 'SkyEquirect');
        if (typeof this.device.generateMipmaps === 'function') {
            this.device.generateMipmaps(this.equirectTex);
        }

        // Feed PlayCanvas PBR environment lighting from our dynamic atmospheric sky.
        if (this._lightSource) this._lightSource.destroy();
        if (this._envAtlas) this._envAtlas.destroy();
        try {
            this._lightSource = EnvLighting.generateLightingSource(this.equirectTex, { size: 128 });
            this._envAtlas = EnvLighting.generateAtlas(this._lightSource, { size: 256 });
            this.app.scene.envAtlas = this._envAtlas;
            this.app.scene.skyboxIntensity = 1.0;
        } catch (err) {
            console.warn('Could not rebuild envAtlas from sky texture:', err);
        }

        // Directional lights in PlayCanvas shine along local -Y, so align local +Y (up) toward the sun.
        const sunVec = new Vec3(sunDir[0], sunDir[1], sunDir[2]).normalize();
        const sunRot = new Quat();
        if (sunVec.y < -0.9999) {
            sunRot.setFromEulerAngles(180, 0, 0);
        } else {
            sunRot.setFromDirections(Vec3.UP, sunVec);
        }
        const toSrgb = (c) => Math.pow(Math.max(0, Math.min(1, c)), 1 / 2.2);
        this.sunLight.setPosition(sunVec.clone().mulScalar(100));
        this.sunLight.setRotation(sunRot);
        this._baseSunColor = new Color(
            toSrgb(lightInfo.color[0]),
            toSrgb(lightInfo.color[1]),
            toSrgb(lightInfo.color[2])
        );
        this._baseSunIntensity = lightInfo.intensity;
        this.sunLight.light.color = this._baseSunColor;
        this.sunLight.light.intensity = this._baseSunIntensity;

        this.domeMaterial.setParameter('uSkyViewLut', this.skyViewTexture);
        this.domeMaterial.setParameter('uSunDir', sunDir);
        this.domeMaterial.setParameter('uSunColor', lightInfo.color);
        this.domeMaterial.setParameter('uSunIntensity', sunRadiance);
        if (this._uwBlend === undefined) this._uwBlend = 0.0;
        if (this._uwDepth === undefined) this._uwDepth = 0.0;
        this.domeMaterial.setParameter('uUnderwaterBlend', this._uwBlend);
        this.domeMaterial.setParameter('uUwDepth', this._uwDepth);
        this.domeMaterial.setParameter('uStorm', 0.0);
        this.domeMaterial.setParameter('uTime', 0.0);
        this.domeMaterial.setParameter('uLightningFlash', 0.0);
        this.domeMaterial.setParameter('uLightningDir', [0.35, 0.42, -0.84]);
        this._baseSunColor = new Color(1, 1, 1);
        this._baseSunIntensity = 1.0;

        if (typeof this.onUpdate === 'function') {
            this.onUpdate(this);
        }
    }

    setStorm(intensity, time = 0.0, lightningFlash = 0.0, lightningDir = null) {
        const s = Math.max(0.0, Math.min(1.0, intensity));
        const flash = Math.max(0.0, lightningFlash);
        this.domeMaterial.setParameter('uStorm', s);
        this.domeMaterial.setParameter('uTime', time);
        this.domeMaterial.setParameter('uLightningFlash', flash);
        if (lightningDir) this.domeMaterial.setParameter('uLightningDir', lightningDir);

        // Dim directional sunlight into brooding steel overcast between lightning strikes;
        // spike cool electric blue-white during bolts to illuminate wave crests, rocks & rider.
        const b = this._baseSunColor;
        const baseI = this._baseSunIntensity;
        if (b) {
            const overcastR = b.r * (1 - s) + 0.56 * s;
            const overcastG = b.g * (1 - s) + 0.64 * s;
            const overcastB = b.b * (1 - s) + 0.74 * s;
            const fMix = Math.min(1.0, flash * 1.15);
            this.sunLight.light.color = new Color(
                overcastR + (0.80 - overcastR) * fMix,
                overcastG + (0.90 - overcastG) * fMix,
                overcastB + (1.00 - overcastB) * fMix
            );
            this.sunLight.light.intensity = baseI * (1.0 - s * 0.72) + flash * 3.4;
        }
    }

    destroy() {
        if (this._lightSource) this._lightSource.destroy();
        if (this._envAtlas) this._envAtlas.destroy();
        this.transmittanceRt.destroy();
        this.transmittanceTex.destroy();
        this.skyViewRt.destroy();
        this.skyViewTexture.destroy();
        this.equirectRt.destroy();
        this.equirectTex.destroy();
        this.domeInstance.destroy();
        this.domeMesh.destroy();
        this.domeMaterial.destroy();
        this.domeEntity.destroy();
        this.sunLight.destroy();
    }
}
