import test from 'node:test';
import assert from 'node:assert/strict';
import { stepCharacterPhysics } from '../src/scene/character.js';

function makeState(x = 0, z = 0) {
    return {
        x, z, y: 0,
        vx: 0, vz: 0, vy: 0,
        jumpHeight: 0, grounded: true,
        yaw: 0, speed: 0, walkCycle: 0, idleTime: 0
    };
}

test('stepCharacterPhysics moves camera-relative forward and turns toward travel direction', () => {
    const state = makeState(0, 0);
    const flatSand = () => 3.0;
    for (let i = 0; i < 20; i++) {
        stepCharacterPhysics(state, { forward: 1, right: 0, sprint: false, jump: false, cameraYawDeg: 0 }, 0.05, flatSand);
    }
    assert.ok(state.z < -2.0, `expected forward (-Z) displacement, got z=${state.z}`);
    assert.ok(Math.abs(state.x) < 1e-4);
    assert.ok(Math.abs(state.y - 3.0) < 1e-4);
    assert.ok(state.walkCycle > 1.0);
});

test('stepCharacterPhysics blocks stepping into deep water below wading depth', () => {
    const state = makeState(0, 0);
    const dropOff = (_x, z) => (z < -1.0 ? -5.0 : 0.5);
    for (let i = 0; i < 30; i++) {
        stepCharacterPhysics(state, { forward: 1, right: 0, sprint: true, jump: false, cameraYawDeg: 0 }, 0.05, dropOff);
    }
    assert.ok(state.z >= -1.0, `character walked into deep water: z=${state.z}`);
});

test('stepCharacterPhysics performs jump arc and lands cleanly back on ground', () => {
    const state = makeState(0, 0);
    const flatSand = () => 2.5;
    stepCharacterPhysics(state, { forward: 0, right: 0, sprint: false, jump: true, cameraYawDeg: 0 }, 0.05, flatSand);
    assert.equal(state.grounded, false);
    assert.ok(state.y > 2.5);

    for (let i = 0; i < 40; i++) {
        stepCharacterPhysics(state, { forward: 0, right: 0, sprint: false, jump: false, cameraYawDeg: 0 }, 0.05, flatSand);
    }
    assert.equal(state.grounded, true);
    assert.ok(Math.abs(state.y - 2.5) < 1e-4);
});
