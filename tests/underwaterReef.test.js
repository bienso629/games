import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateReefHabitat } from '../src/scene/underwaterReef.js';

test('underwater reef habitat transitions gradually from clean surf to sparse deep oases', () => {
    // Shallow & mid-shallow sandy shelf (h > -4.2m) stays pure clean sand across all tiers
    for (const z of [10, -10, -35, -60]) {
        assert.equal(evaluateReefHabitat(-114, z, -5.5, -12.0), 0.0, `turf must be 0 in shallow sand z=${z}`);
        assert.equal(evaluateReefHabitat(-114, z, -12.2, -16.8), 0.0, `large boulder must be 0 in shallow sand z=${z}`);
    }

    // Average over an X strip so the meandering depth warp averages out cleanly
    const avgStrip = (z, startH, fullH) => {
        let sum = 0;
        const n = 25;
        for (let i = 0; i < n; i++) sum += evaluateReefHabitat(-160 + i * 4.5, z, startH, fullH);
        return sum / n;
    };

    const turfMid = avgStrip(-135, -5.5, -12.0);
    const coralMid = avgStrip(-135, -8.8, -14.6);
    const heroMid = avgStrip(-135, -12.2, -16.8);
    assert.ok(turfMid > coralMid, `pioneer turf (${turfMid.toFixed(2)}) must lead mid corals (${coralMid.toFixed(2)})`);
    assert.ok(coralMid > heroMid, `mid corals (${coralMid.toFixed(2)}) must lead hero bommies (${heroMid.toFixed(2)})`);

    // Smooth monotonic buildup outward into deep water (no sudden 0->1 cliff!)
    const zs = [-90, -110, -130, -155, -180, -210];
    const prof = zs.map((z) => avgStrip(z, -8.0, -14.2));
    for (let i = 1; i < prof.length; i++) {
        assert.ok(prof[i] >= prof[i - 1] - 0.02, `expected smooth offshore ramp: ${prof.map((v) => v.toFixed(2)).join(', ')}`);
        assert.ok(prof[i] - prof[i - 1] < 0.55, `transition jump too abrupt between z=${zs[i - 1]} and ${zs[i]}: ${(prof[i] - prof[i - 1]).toFixed(2)}`);
    }
    assert.ok(prof[prof.length - 1] > 0.72, `deep reef oases must reach maturity, got ${prof[prof.length - 1].toFixed(2)}`);
});
