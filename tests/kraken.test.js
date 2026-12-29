import test from 'node:test';
import assert from 'node:assert/strict';
import { ARM_SPECS, evalKrakenArmLocal } from '../src/scene/kraken.js';

test('v1 ARM_SPECS defines 8 distinct colossal tentacles with soaring arcs', () => {
    assert.equal(ARM_SPECS.length, 8);
    for (const sp of ARM_SPECS) {
        const [rx, ry, rz] = evalKrakenArmLocal(sp, 0.0, 1.2, 1.0);
        const rad = Math.hypot(rx, rz);
        assert.ok(rad >= 8.0 && rad <= 16.0, `unexpected v1 arm root radius ${rad}`);
        assert.ok(Number.isFinite(ry));
        const [, midY] = evalKrakenArmLocal(sp, 0.5, 1.2, 1.0);
        assert.ok(midY > 2.0, `v1 tentacle should arch boldly above waves, got ${midY}`);
        const [tx, ty, tz] = evalKrakenArmLocal(sp, 1.0, 1.2, 1.0);
        assert.ok(Number.isFinite(tx) && Number.isFinite(ty) && Number.isFinite(tz));
    }
});
