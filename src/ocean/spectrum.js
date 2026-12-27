/**
 * Clean-room ocean wave spectrum math based on Jerry Tessendorf,
 * "Simulating Ocean Water" (SIGGRAPH 2001 / 2004 course notes).
 */

export const GRAVITY = 9.81;
export const TWO_PI = Math.PI * 2;

/** Deterministic Mulberry32 PRNG returning [0, 1). */
export function createPrng(seed = 1337) {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** Box-Muller transform producing a pair of independent standard normal variates. */
export function gaussianPair(rng) {
    const u1 = Math.max(rng(), 1e-7);
    const u2 = rng();
    const r = Math.sqrt(-2.0 * Math.log(u1));
    const theta = TWO_PI * u2;
    return [r * Math.cos(theta), r * Math.sin(theta)];
}

/**
 * Deep-water dispersion relation with subtle capillary term for short wavelengths.
 * Tessendorf Eq. (17) / standard gravity-capillary relation.
 */
export function dispersionOmega(kMag, surfaceTensionOverRho = 0.0) {
    if (kMag <= 0) return 0;
    return Math.sqrt(GRAVITY * kMag + surfaceTensionOverRho * kMag * kMag * kMag);
}

/**
 * Phillips wave energy spectrum P_h(k), Tessendorf Eq. (23)-(24),
 * augmented with an optional directional swell lobe.
 */
export function phillipsSpectrum(kx, kz, params) {
    const kSq = kx * kx + kz * kz;
    if (kSq < 1e-8) return 0;

    const kMag = Math.sqrt(kSq);
    const windSpeed = Math.max(params.windSpeed ?? 10.0, 0.2);
    const windAngle = ((params.windDirectionDeg ?? 35.0) * Math.PI) / 180.0;
    const wx = Math.cos(windAngle);
    const wz = Math.sin(windAngle);

    const kHatX = kx / kMag;
    const kHatZ = kz / kMag;

    // Largest possible wave arising from continuous wind of speed V.
    const L = (windSpeed * windSpeed) / GRAVITY;
    const l = L * (params.smallWaveCutoff ?? 0.0015);
    const amplitude = params.amplitude ?? 0.004;

    const kDotW = kHatX * wx + kHatZ * wz;
    const directionalPower = kDotW < 0 ? (params.opposingSuppression ?? 0.2) : 1.0;
    const alignment = kDotW * kDotW * directionalPower;

    const expTerm = Math.exp(-1.0 / (kSq * L * L));
    const damping = Math.exp(-kSq * l * l);
    let spectrum = amplitude * (expTerm / (kSq * kSq)) * alignment * damping;

    // Independent long-period swell component traveling along swellDirectionDeg.
    const swellStrength = params.swellStrength ?? 0.0;
    if (swellStrength > 0) {
        const swellAngle = ((params.swellDirectionDeg ?? -15.0) * Math.PI) / 180.0;
        const sx = Math.cos(swellAngle);
        const sz = Math.sin(swellAngle);
        const kDotS = Math.max(kHatX * sx + kHatZ * sz, 0.0);
        const swellK0 = TWO_PI / (params.swellWavelength ?? 85.0);
        const bw = swellK0 * 0.35;
        const diff = (kMag - swellK0) / bw;
        const band = Math.exp(-0.5 * diff * diff);
        spectrum += amplitude * swellStrength * 3.2 * band * Math.pow(kDotS, 8) / (kSq * kSq + 1e-6);
    }

    return spectrum;
}

/**
 * Wraps an FFT bin index [0..N-1] into signed wavenumber index [-N/2..N/2-1]
 * matching unshifted Stockham/Cooley-Tukey inverse DFT conventions.
 */
export function wrappedFrequencyIndex(idx, n) {
    return idx < n / 2 ? idx : idx - n;
}

/**
 * Generates packed initial spectrum texture data (Float32Array RGBA):
 *   .xy = h0(k)  complex amplitude
 *   .zw = conj(h0(-k))  complex amplitude (precomputed to avoid extra fetch at runtime)
 */
export function buildInitialSpectrumData(n, patchSize, params) {
    const rng = createPrng(params.seed ?? 1337);
    const half = n >> 1;
    const h0Real = new Float32Array(n * n);
    const h0Imag = new Float32Array(n * n);
    const dk = TWO_PI / patchSize;
    const invSqrt2 = 1.0 / Math.SQRT2;
    // Scale by wavenumber bin width dk = 2*PI/L so the unnormalized inverse DFT sum
    // directly approximates the continuous Fourier integral in metres.
    const scale = dk;

    for (let z = 0; z < n; z++) {
        const mz = wrappedFrequencyIndex(z, n);
        const kz = mz * dk;
        for (let x = 0; x < n; x++) {
            const mx = wrappedFrequencyIndex(x, n);
            const kx = mx * dk;
            const i = z * n + x;
            if (mx === 0 && mz === 0) {
                h0Real[i] = 0;
                h0Imag[i] = 0;
                continue;
            }
            const p = phillipsSpectrum(kx, kz, params);
            const mag = Math.sqrt(Math.max(p, 0)) * invSqrt2 * scale;
            const [gr, gi] = gaussianPair(rng);
            h0Real[i] = gr * mag;
            h0Imag[i] = gi * mag;
        }
    }

    // Also zero Nyquist lines to guarantee strict real spatial outputs under Hermitian pairing.
    const packed = new Float32Array(n * n * 4);
    for (let z = 0; z < n; z++) {
        const negZ = (n - z) % n;
        for (let x = 0; x < n; x++) {
            const negX = (n - x) % n;
            const i = z * n + x;
            const j = negZ * n + negX;
            const o = i * 4;
            if (x === half || z === half) {
                packed[o] = 0;
                packed[o + 1] = 0;
                packed[o + 2] = 0;
                packed[o + 3] = 0;
            } else {
                packed[o] = h0Real[i];
                packed[o + 1] = h0Imag[i];
                packed[o + 2] = h0Real[j];
                packed[o + 3] = -h0Imag[j];
            }
        }
    }

    return packed;
}

/**
 * Pure JS reference 1D Stockham autosort radix-2 DFT (forward=-1, inverse=+1).
 * Matches the exact indexing equations used inside our GPU butterfly fragment shader.
 */
export function stockhamFft1D(inputRe, inputIm, inverse = true) {
    const n = inputRe.length;
    if ((n & (n - 1)) !== 0) {
        throw new Error(`FFT size must be power of two, got ${n}`);
    }
    const stages = Math.round(Math.log2(n));
    const sign = inverse ? 1.0 : -1.0;

    let srcRe = Float64Array.from(inputRe);
    let srcIm = Float64Array.from(inputIm);
    let dstRe = new Float64Array(n);
    let dstIm = new Float64Array(n);

    for (let s = 0; s < stages; s++) {
        const halfSpan = 1 << s;
        const span = halfSpan << 1;
        for (let i = 0; i < n; i++) {
            const group = Math.floor(i / span);
            const offset = i - group * span;
            const j = offset % halfSpan;
            const inA = group * halfSpan + j;
            const inB = inA + (n >> 1);
            const angle = (sign * TWO_PI * offset) / span;
            const wr = Math.cos(angle);
            const wi = Math.sin(angle);
            const ar = srcRe[inA];
            const ai = srcIm[inA];
            const br = srcRe[inB];
            const bi = srcIm[inB];
            dstRe[i] = ar + (wr * br - wi * bi);
            dstIm[i] = ai + (wr * bi + wi * br);
        }
        const tmpRe = srcRe; srcRe = dstRe; dstRe = tmpRe;
        const tmpIm = srcIm; srcIm = dstIm; dstIm = tmpIm;
    }

    return { real: srcRe, imag: srcIm };
}

/**
 * Builds a small CPU-side dominant wave list matching the spectral parameters so
 * buoyancy probes and underwater camera checks can query approximate sea elevation
 * without stalling the GPU pipeline with readbacks.
 */
export function buildCpuWaveComponents(params, count = 16) {
    const rng = createPrng((params.seed ?? 1337) ^ 0x51a7);
    const windAngle = ((params.windDirectionDeg ?? 35.0) * Math.PI) / 180.0;
    const swellAngle = ((params.swellDirectionDeg ?? -15.0) * Math.PI) / 180.0;
    const waves = [];

    const windSpeed = Math.max(params.windSpeed ?? 10.0, 0.5);
    const baseAmp = 0.015 * Math.pow(windSpeed, 1.35) * (params.waveHeightScale ?? 1.0);
    const swellAmp = 0.55 * (params.swellStrength ?? 0.5) * (params.waveHeightScale ?? 1.0);

    // Primary swell waves
    if (swellAmp > 0.005) {
        for (let i = 0; i < 3; i++) {
            const angle = swellAngle + (i - 1) * 0.14;
            const wavelength = 72 + i * 24;
            const k = TWO_PI / wavelength;
            waves.push({
                dx: Math.cos(angle),
                dz: Math.sin(angle),
                k,
                omega: dispersionOmega(k),
                amp: (swellAmp * (i === 1 ? 0.52 : 0.24)),
                phase: rng() * TWO_PI
            });
        }
    }

    // Wind waves
    const windCount = count - waves.length;
    for (let i = 0; i < windCount; i++) {
        const spread = (rng() - 0.5) * 1.35;
        const angle = windAngle + spread;
        const wavelength = 6.0 + Math.pow(rng(), 1.6) * 42.0;
        const k = TWO_PI / wavelength;
        const amp = (baseAmp / windCount) * Math.sqrt(wavelength / 14.0);
        waves.push({
            dx: Math.cos(angle),
            dz: Math.sin(angle),
            k,
            omega: dispersionOmega(k),
            amp,
            phase: rng() * TWO_PI
        });
    }

    return waves;
}

export function evaluateCpuWaveHeight(waves, x, z, time, seaLevel = 0.0) {
    let h = seaLevel;
    for (let i = 0; i < waves.length; i++) {
        const w = waves[i];
        h += w.amp * Math.sin(w.k * (w.dx * x + w.dz * z) - w.omega * time + w.phase);
    }
    return h;
}
