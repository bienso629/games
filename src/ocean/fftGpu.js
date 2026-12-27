import {
    Texture,
    RenderTarget,
    ShaderUtils,
    drawQuadWithShader,
    SEMANTIC_POSITION,
    PIXELFORMAT_RGBA32F,
    PIXELFORMAT_RGBA16F,
    FILTER_NEAREST,
    FILTER_LINEAR,
    FILTER_LINEAR_MIPMAP_LINEAR,
    ADDRESS_CLAMP_TO_EDGE,
    ADDRESS_REPEAT
} from 'playcanvas';
import { buildInitialSpectrumData } from './spectrum.js';
import {
    FULLSCREEN_QUAD_VS,
    FFT_TIME_EVOLVE_FS,
    FFT_BUTTERFLY_FS,
    FFT_PACK_DISPLACEMENT_FS,
    FFT_PACK_DERIVATIVES_FS
} from './shaders.js';

function makeRenderTarget(device, name, size, format, filter, address, mipmaps = false) {
    const colorBuffer = new Texture(device, {
        name,
        width: size,
        height: size,
        format,
        mipmaps,
        minFilter: mipmaps ? FILTER_LINEAR_MIPMAP_LINEAR : filter,
        magFilter: filter,
        addressU: address,
        addressV: address
    });
    const rt = new RenderTarget({
        name: `${name}_RT`,
        colorBuffer,
        depth: false
    });
    return { texture: colorBuffer, target: rt };
}

/**
 * WebGL2 GPU inverse-FFT cascade for one Tessendorf ocean patch.
 * Executes radix-2 Stockham butterfly ping-pong passes in fragment shaders
 * so it runs cleanly on WebGL2 without compute shaders.
 */
export class OceanFftBand {
    constructor(device, options) {
        this.device = device;
        this.size = options.size;
        this.patchSize = options.patchSize;
        this.id = options.id ?? 'band0';
        this.stages = Math.round(Math.log2(this.size));

        const scope = device.scope;
        this._uH0Tex = scope.resolve('uH0Tex');
        this._uSizeF = scope.resolve('uSize');
        this._uSizeI = scope.resolve('uSize');
        this._uPatchSize = scope.resolve('uPatchSize');
        this._uTime = scope.resolve('uTime');
        this._uFieldSet = scope.resolve('uFieldSet');
        this._uSource = scope.resolve('uSource');
        this._uSpan = scope.resolve('uSpan');
        this._uHalfSpan = scope.resolve('uHalfSpan');
        this._uHorizontal = scope.resolve('uHorizontal');
        this._uField0 = scope.resolve('uField0');
        this._uField1 = scope.resolve('uField1');
        this._uInvSize = scope.resolve('uInvSize');
        this._uChoppiness = scope.resolve('uChoppiness');

        const fftFormat = device.textureFloatRenderable ? PIXELFORMAT_RGBA32F : PIXELFORMAT_RGBA16F;
        this._fftFormat = fftFormat;

        // Initial packed Hermitian spectrum texture (RGBA32F upload).
        this.h0Tex = new Texture(device, {
            name: `${this.id}_h0`,
            width: this.size,
            height: this.size,
            format: fftFormat,
            mipmaps: false,
            minFilter: FILTER_NEAREST,
            magFilter: FILTER_NEAREST,
            addressU: ADDRESS_CLAMP_TO_EDGE,
            addressV: ADDRESS_CLAMP_TO_EDGE
        });

        // Two ping-pong buffers per butterfly transform plus two final spatial field buffers.
        this.ping = makeRenderTarget(device, `${this.id}_ping`, this.size, fftFormat, FILTER_NEAREST, ADDRESS_CLAMP_TO_EDGE);
        this.pong = makeRenderTarget(device, `${this.id}_pong`, this.size, fftFormat, FILTER_NEAREST, ADDRESS_CLAMP_TO_EDGE);
        this.spatial0 = makeRenderTarget(device, `${this.id}_spatial0`, this.size, fftFormat, FILTER_NEAREST, ADDRESS_CLAMP_TO_EDGE);
        this.spatial1 = makeRenderTarget(device, `${this.id}_spatial1`, this.size, fftFormat, FILTER_NEAREST, ADDRESS_CLAMP_TO_EDGE);

        // Linear-filterable mipmapped outputs consumed by the ocean surface shader.
        this.displacement = makeRenderTarget(device, `${this.id}_disp`, this.size, PIXELFORMAT_RGBA16F, FILTER_LINEAR, ADDRESS_REPEAT, false);
        this.derivatives = makeRenderTarget(device, `${this.id}_deriv`, this.size, PIXELFORMAT_RGBA16F, FILTER_LINEAR, ADDRESS_REPEAT, true);

        const quadAttrs = { aPosition: SEMANTIC_POSITION };
        this.shaderEvolve = ShaderUtils.createShader(device, {
            uniqueName: 'CleanOceanFftTimeEvolve_v1',
            attributes: quadAttrs,
            vertexGLSL: FULLSCREEN_QUAD_VS,
            fragmentGLSL: FFT_TIME_EVOLVE_FS
        });
        this.shaderButterfly = ShaderUtils.createShader(device, {
            uniqueName: 'CleanOceanFftButterfly_v1',
            attributes: quadAttrs,
            vertexGLSL: FULLSCREEN_QUAD_VS,
            fragmentGLSL: FFT_BUTTERFLY_FS
        });
        this.shaderPackDisp = ShaderUtils.createShader(device, {
            uniqueName: 'CleanOceanFftPackDisp_v1',
            attributes: quadAttrs,
            vertexGLSL: FULLSCREEN_QUAD_VS,
            fragmentGLSL: FFT_PACK_DISPLACEMENT_FS
        });
        this.shaderPackDeriv = ShaderUtils.createShader(device, {
            uniqueName: 'CleanOceanFftPackDeriv_v1',
            attributes: quadAttrs,
            vertexGLSL: FULLSCREEN_QUAD_VS,
            fragmentGLSL: FFT_PACK_DERIVATIVES_FS
        });

        this.updateSpectrum(options.spectrumParams);
    }

    updateSpectrum(params) {
        const raw = buildInitialSpectrumData(this.size, this.patchSize, params);
        const dst = this.h0Tex.lock();
        if (this._fftFormat === PIXELFORMAT_RGBA32F) {
            dst.set(raw);
        } else {
            // Pack float32 into uint16 half-floats if device lacks RGBA32F render targets.
            const dv = dst instanceof Uint16Array ? dst : new Uint16Array(dst.buffer);
            for (let i = 0; i < raw.length; i++) {
                dv[i] = float32ToFloat16(raw[i]);
            }
        }
        this.h0Tex.unlock();
    }

    _runIfft2D(fieldSet, time, destRt) {
        const dev = this.device;

        // Step 1: Time evolution into ping buffer.
        this._uH0Tex.setValue(this.h0Tex);
        this._uSizeF.setValue(this.size);
        this._uPatchSize.setValue(this.patchSize);
        this._uTime.setValue(time);
        this._uFieldSet.setValue(fieldSet);
        drawQuadWithShader(dev, this.ping.target, this.shaderEvolve, null, null, `${this.id}_evolve_${fieldSet}`);

        // Step 2: Horizontal and vertical Stockham radix-2 butterfly passes.
        let src = this.ping;
        let dst = this.pong;
        this._uSizeI.setValue(this.size);

        for (let dir = 1; dir >= 0; dir--) {
            this._uHorizontal.setValue(dir);
            for (let s = 0; s < this.stages; s++) {
                const halfSpan = 1 << s;
                const span = halfSpan << 1;
                const isFinal = dir === 0 && s === this.stages - 1;
                const out = isFinal ? destRt : dst;

                this._uSource.setValue(src.texture);
                this._uSpan.setValue(span);
                this._uHalfSpan.setValue(halfSpan);
                drawQuadWithShader(dev, out.target, this.shaderButterfly, null, null, `${this.id}_fft_${dir}_${s}`);

                if (!isFinal) {
                    const tmp = src;
                    src = dst;
                    dst = tmp;
                }
            }
        }
    }

    update(time, choppiness) {
        const dev = this.device;
        this._runIfft2D(0, time, this.spatial0);
        this._runIfft2D(1, time, this.spatial1);

        // Unnormalized inverse DFT already equals the continuous Fourier integral because
        // h0(k) is scaled by dk = 2*PI/L in buildInitialSpectrumData.
        this._uField0.setValue(this.spatial0.texture);
        this._uField1.setValue(this.spatial1.texture);
        this._uInvSize.setValue(1.0);
        this._uChoppiness.setValue(choppiness);

        drawQuadWithShader(dev, this.displacement.target, this.shaderPackDisp, null, null, `${this.id}_pack_disp`);
        drawQuadWithShader(dev, this.derivatives.target, this.shaderPackDeriv, null, null, `${this.id}_pack_deriv`);
        // Regenerate mipmaps for derivative filtering against horizon shimmering.
        if (typeof dev.generateMipmaps === 'function') {
            dev.generateMipmaps(this.derivatives.texture);
        }
    }

    destroy() {
        this.h0Tex.destroy();
        this.ping.target.destroy();
        this.ping.texture.destroy();
        this.pong.target.destroy();
        this.pong.texture.destroy();
        this.spatial0.target.destroy();
        this.spatial0.texture.destroy();
        this.spatial1.target.destroy();
        this.spatial1.texture.destroy();
        this.displacement.target.destroy();
        this.displacement.texture.destroy();
        this.derivatives.target.destroy();
        this.derivatives.texture.destroy();
    }
}

function float32ToFloat16(val) {
    const f32 = new Float32Array(1);
    const u32 = new Uint32Array(f32.buffer);
    f32[0] = val;
    const x = u32[0];
    const sign = (x >>> 16) & 0x8000;
    let exp = ((x >>> 23) & 0xff) - 127 + 15;
    let mant = x & 0x007fffff;
    if (exp <= 0) return sign;
    if (exp >= 31) return sign | 0x7bff;
    return sign | (exp << 10) | (mant >>> 13);
}
