import test from 'node:test';
import assert from 'node:assert/strict';
import {
    TWO_PI,
    createPrng,
    gaussianPair,
    dispersionOmega,
    phillipsSpectrum,
    wrappedFrequencyIndex,
    buildInitialSpectrumData,
    stockhamFft1D,
    buildCpuWaveComponents,
    evaluateCpuWaveHeight
} from '../src/ocean/spectrum.js';

function bruteForceIdft1D(re, im) {
    const n = re.length;
    const outRe = new Float64Array(n);
    const outIm = new Float64Array(n);
    for (let x = 0; x < n; x++) {
        let sr = 0;
        let si = 0;
        for (let k = 0; k < n; k++) {
            const ang = (TWO_PI * k * x) / n;
            const c = Math.cos(ang);
            const s = Math.sin(ang);
            sr += re[k] * c - im[k] * s;
            si += re[k] * s + im[k] * c;
        }
        outRe[x] = sr;
        outIm[x] = si;
    }
    return { real: outRe, imag: outIm };
}

test('dispersionOmega is monotonic and satisfies sqrt(g*k)', () => {
    assert.equal(dispersionOmega(0), 0);
    const w1 = dispersionOmega(0.1);
    const w2 = dispersionOmega(0.5);
    assert.ok(w2 > w1);
    assert.ok(Math.abs(w1 - Math.sqrt(9.81 * 0.1)) < 1e-12);
});

test('phillipsSpectrum vanishes at DC and prefers wind direction', () => {
    const params = { windSpeed: 12, windDirectionDeg: 0, swellStrength: 0 };
    assert.equal(phillipsSpectrum(0, 0, params), 0);
    const aligned = phillipsSpectrum(0.15, 0, params);
    const perpendicular = phillipsSpectrum(0, 0.15, params);
    const opposing = phillipsSpectrum(-0.15, 0, params);
    assert.ok(aligned > opposing);
    assert.ok(opposing > perpendicular);
    assert.ok(perpendicular >= 0);
});

test('box-muller gaussianPair is deterministic per seed', () => {
    const a = gaussianPair(createPrng(42));
    const b = gaussianPair(createPrng(42));
    assert.deepEqual(a, b);
    assert.ok(Number.isFinite(a[0]) && Number.isFinite(a[1]));
});

test('stockhamFft1D matches brute-force inverse DFT for N=8, 16, 64', () => {
    const rng = createPrng(999);
    for (const n of [8, 16, 64]) {
        const re = Array.from({ length: n }, () => rng() * 2 - 1);
        const im = Array.from({ length: n }, () => rng() * 2 - 1);
        const fast = stockhamFft1D(re, im, true);
        const slow = bruteForceIdft1D(re, im);
        for (let i = 0; i < n; i++) {
            assert.ok(Math.abs(fast.real[i] - slow.real[i]) < 1e-9, `real mismatch at N=${n}, i=${i}`);
            assert.ok(Math.abs(fast.imag[i] - slow.imag[i]) < 1e-9, `imag mismatch at N=${n}, i=${i}`);
        }
    }
});

test('packed initial spectrum preserves Hermitian conjugate pair and zeroed Nyquist lines', () => {
    const n = 32;
    const data = buildInitialSpectrumData(n, 180, { windSpeed: 10, swellStrength: 0.6, seed: 1337 });
    assert.equal(data.length, n * n * 4);
    assert.equal(wrappedFrequencyIndex(0, n), 0);
    assert.equal(wrappedFrequencyIndex(n - 1, n), -1);

    // DC is zero
    assert.equal(data[0], 0);
    assert.equal(data[1], 0);

    // Verify stored h0*(-k) matches conjugate of h0(-k) and Nyquist is zeroed
    const half = n >> 1;
    let energy = 0;
    for (let z = 0; z < n; z++) {
        const nz = (n - z) % n;
        for (let x = 0; x < n; x++) {
            const nx = (n - x) % n;
            const o = (z * n + x) * 4;
            const no = (nz * n + nx) * 4;
            if (x === half || z === half) {
                assert.equal(data[o], 0);
                assert.equal(data[o + 1], 0);
            } else {
                assert.ok(Math.abs(data[o + 2] - data[no]) < 1e-6);
                assert.ok(Math.abs(data[o + 3] + data[no + 1]) < 1e-6);
            }
            energy += data[o] * data[o] + data[o + 1] * data[o + 1];
        }
    }
    assert.ok(energy > 0.01 && energy < 50.0, `Unexpected spectral energy: ${energy}`);
});

test('CPU wave probe returns finite bounded time-varying elevations', () => {
    const waves = buildCpuWaveComponents({ windSpeed: 10, swellStrength: 0.6, seed: 7 }, 12);
    const h0 = evaluateCpuWaveHeight(waves, 0, 0, 0);
    const h1 = evaluateCpuWaveHeight(waves, 0, 0, 1.5);
    assert.ok(Number.isFinite(h0) && Number.isFinite(h1));
    assert.notEqual(h0, h1);
    assert.ok(Math.abs(h0) < 10.0);
});
