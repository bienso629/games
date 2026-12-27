import test from 'node:test';
import assert from 'node:assert/strict';
import { sampleCoastHeight, sampleCoastNormal } from '../src/scene/terrain.js';
import { buildVegetationLayout } from '../src/scene/vegetationPlan.js';

test('sandbar island vegetation contains zero grass/shrubs/jungle and only sparse palms', () => {
    const layout = buildVegetationLayout(sampleCoastHeight, sampleCoastNormal, 202612);

    assert.equal(layout.grass.length, 0, 'sandbar island must have zero grass');
    assert.equal(layout.shrubs.length, 0, 'sandbar island must have zero shrubs');
    assert.equal(layout.trees.length, 0, 'sandbar island must have zero jungle canopy trees');
    assert.ok(layout.palms.length > 0 && layout.palms.length <= 6, `expected 1..6 sparse palms, got ${layout.palms.length}`);

    for (const p of layout.palms) {
        const ground = sampleCoastHeight(p.x, p.z);
        assert.ok(ground > 2.0, `palm must sit cleanly above dry sand: ${ground.toFixed(2)}`);
    }
});

test('vegetation layout is deterministic per seed', () => {
    const a = buildVegetationLayout(sampleCoastHeight, sampleCoastNormal, 777);
    const b = buildVegetationLayout(sampleCoastHeight, sampleCoastNormal, 777);
    assert.deepEqual(a.palms, b.palms);
});
