import test from 'node:test';
import assert from 'node:assert/strict';
import { stepJetskiPhysics } from '../src/scene/jetski.js';

function makeJetskiState(x = 0, z = 0, yaw = Math.PI) {
    return {
        x, z, y: 0.04,
        yaw,
        speed: 0,
        steer: 0,
        roll: 0,
        pitch: 0,
        mounted: true,
        time: 0
    };
}

test('stepJetskiPhysics accelerates forward, boosts with shift, and reverses smoothly', () => {
    const deepWater = () => -6.0;
    const calm = () => 0.0;
    const st = makeJetskiState(0, 0, 0); // Facing +Z

    for (let i = 0; i < 40; i++) {
        stepJetskiPhysics(st, { forward: 1, right: 0, sprint: false }, 0.05, deepWater, calm);
    }
    assert.ok(st.speed > 11.0, `expected cruising speed > 11, got ${st.speed}`);
    assert.ok(st.z > 10.0, `expected +Z travel, got z=${st.z}`);
    assert.ok(st.pitch < -1.0, `expected bow-up trim on acceleration, got pitch=${st.pitch}`);

    for (let i = 0; i < 40; i++) {
        stepJetskiPhysics(st, { forward: 1, right: 0, sprint: true }, 0.05, deepWater, calm);
    }
    assert.ok(st.speed > 19.0, `expected turbo speed > 19, got ${st.speed}`);

    for (let i = 0; i < 60; i++) {
        stepJetskiPhysics(st, { forward: -1, right: 0, sprint: false }, 0.05, deepWater, calm);
    }
    assert.ok(st.speed < -5.0, `expected reverse speed < -5, got ${st.speed}`);
});

test('stepJetskiPhysics turns left and right with banking roll and inverts steering when reversing', () => {
    const deepWater = () => -6.0;
    const calm = () => 0.0;

    // Forward left turn: right=-1 -> +yaw (+X), inward negative roll
    const leftSt = makeJetskiState(0, 0, 0);
    for (let i = 0; i < 24; i++) {
        stepJetskiPhysics(leftSt, { forward: 1, right: -1, sprint: false }, 0.05, deepWater, calm);
    }
    assert.ok(leftSt.yaw > 0.6, `expected +yaw for left turn, got ${leftSt.yaw}`);
    assert.ok(leftSt.roll < -4.0, `expected inward left bank roll < -4 deg, got ${leftSt.roll}`);

    // Forward right turn: right=+1 -> -yaw (-X), inward positive roll
    const rightSt = makeJetskiState(0, 0, 0);
    for (let i = 0; i < 24; i++) {
        stepJetskiPhysics(rightSt, { forward: 1, right: 1, sprint: false }, 0.05, deepWater, calm);
    }
    assert.ok(rightSt.yaw < -0.6, `expected -yaw for right turn, got ${rightSt.yaw}`);
    assert.ok(rightSt.roll > 4.0, `expected inward right bank roll > 4 deg, got ${rightSt.roll}`);

    // Reverse left turn: steering reverses yaw direction naturally
    const revSt = makeJetskiState(0, 0, 0);
    revSt.speed = -5.0;
    stepJetskiPhysics(revSt, { forward: -1, right: -1, sprint: false }, 0.1, deepWater, calm);
    assert.ok(revSt.yaw < 0.0, `expected inverted yaw while reversing, got ${revSt.yaw}`);
});

test('stepJetskiPhysics prevents beaching high onto dry sand dunes', () => {
    const dune = (_x, z) => (z > 2.0 ? 2.5 : -1.5);
    const st = makeJetskiState(0, 0, 0);
    for (let i = 0; i < 40; i++) {
        stepJetskiPhysics(st, { forward: 1, right: 0, sprint: true }, 0.05, dune, () => 0.0);
    }
    assert.ok(st.z <= 2.2, `jetski climbed onto dry sand dune: z=${st.z}`);
});

test('stepJetskiPhysics blocks and pushes jetski outside rock colliders even at max boost', () => {
    const deepWater = () => -6.0;
    const calm = () => 0.0;
    const rocks = [{ x: 0, z: 8, r: 2.2, maxY: 3.0 }];
    const st = makeJetskiState(0, 0, 0);
    for (let i = 0; i < 60; i++) {
        stepJetskiPhysics(st, { forward: 1, right: 0, sprint: true }, 0.05, deepWater, calm, null, rocks);
        const dist = Math.hypot(st.x - rocks[0].x, st.z - rocks[0].z);
        assert.ok(dist >= 2.2 + 0.62 - 0.02, `jetski tunneled into rock at dist=${dist}`);
    }
    assert.ok(st.z < 6.0, `expected jetski stopped outside rock z=8 r=2.2, got z=${st.z}`);
});
