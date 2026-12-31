import test from 'node:test';
import assert from 'node:assert/strict';
import { sampleCoastHeight, sampleCoastNormal } from '../src/scene/terrain.js';
import { ROCK_PLACEMENTS } from '../src/scene/coastRocks.js';

test('massive gently sloping sandbar cay is isolated by a deep channel from the rocky reef shoal', () => {
    const center = sampleCoastHeight(-110, 108);
    const channelMid = sampleCoastHeight(200, -25);
    const reefShelf = sampleCoastHeight(340, -78);
    const backSea = sampleCoastHeight(-110, 380);
    const westSea = sampleCoastHeight(-460, 108);

    assert.ok(center >= 3.5 && center <= 8.0, `expected gentle broad sandbar crest, got ${center}`);
    assert.ok(channelMid < -12.0, `expected wide deep channel separating cay and reef, got ${channelMid}`);
    assert.ok(reefShelf > -26.0 && reefShelf < -14.0, `expected deep sprawling rocky reef floor, got ${reefShelf}`);
    assert.ok(backSea < -12.0 && westSea < -12.0, 'expected deep water around standalone sandbar');

    // Measure dry sandbar length along X
    let xMin = Infinity, xMax = -Infinity;
    for (let z = -30; z <= 250; z += 6) {
        for (let x = -400; x <= 240; x += 6) {
            if (sampleCoastHeight(x, z) > 0) {
                if (x < xMin) xMin = x;
                if (x > xMax) xMax = x;
            }
        }
    }
    const spanX = xMax - xMin;
    assert.ok(spanX >= 360, `expected massive sandbar length >= 360m, got ${spanX}m`);

    // Every single rock must sit far away from the sandbar cay center (-110, 108)
    for (const p of ROCK_PLACEMENTS) {
        const dist = Math.hypot(p.x + 110.0, p.z - 108.0);
        assert.ok(dist >= 400.0, `rock ${p.model} too close to sandbar cay: ${dist.toFixed(1)}m`);
    }
});

test('sampleCoastNormal returns normalized upward-facing vectors', () => {
    for (const [x, z] of [[-110, 108], [-40, 90], [200, -25], [340, -78]]) {
        const n = sampleCoastNormal(x, z);
        const len = Math.hypot(n[0], n[1], n[2]);
        assert.ok(Math.abs(len - 1.0) < 1e-6);
        assert.ok(n[1] > 0.3, `expected upward normal at (${x},${z}), got ${n[1]}`);
    }
});

test('rock placements use only valid CC0 model names and finite coordinates', () => {
    const allowed = new Set([
        'boulder_01.glb',
        'coast_rocks_01.glb',
        'coast_rocks_03.glb',
        'coast_rocks_05.glb',
        'rock_09.glb',
        'sand_rocks_small_01.glb'
    ]);
    assert.ok(ROCK_PLACEMENTS.length >= 12);
    for (const p of ROCK_PLACEMENTS) {
        assert.ok(allowed.has(p.model), `Disallowed model: ${p.model}`);
        assert.ok(Number.isFinite(p.x) && Number.isFinite(p.z));
        assert.ok(typeof p.y === 'number' ? Number.isFinite(p.y) : Number.isFinite(p.yOffset));
        assert.equal(p.scale.length, 3);
    }
});
