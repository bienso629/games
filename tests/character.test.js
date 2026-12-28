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

test('stepCharacterPhysics auto-runs after holding move for 2s and rests tired for 5s after 60s running', () => {
    const state = makeState(0, 0);
    const flatSand = () => 3.0;

    // 1.5s holding move stays walking
    for (let i = 0; i < 30; i++) {
        stepCharacterPhysics(state, { forward: 1, right: 0, sprint: false, jump: false, cameraYawDeg: 0 }, 0.05, flatSand);
    }
    assert.equal(state.isRunning, false);
    assert.ok(state.speed < 6.0);

    // Crossing 2.0s triggers running immediately and accelerates toward 11.5 m/s
    for (let i = 0; i < 20; i++) {
        stepCharacterPhysics(state, { forward: 1, right: 0, sprint: false, jump: false, cameraYawDeg: 0 }, 0.05, flatSand);
    }
    assert.equal(state.isRunning, true);
    assert.ok(state.speed > 9.5, `expected sprint speed > 9.5, got ${state.speed}`);

    // Releasing movement resets hold timer and stops running
    stepCharacterPhysics(state, { forward: 0, right: 0, sprint: false, jump: false, cameraYawDeg: 0 }, 0.05, flatSand);
    assert.equal(state.moveHoldTime, 0);
    assert.equal(state.isRunning, false);

    // Running continuously for 60s triggers a 5s exhausted rest where movement and jump are locked
    state.runTimer = 0;
    // Use 1201 steps of 0.05s to clear IEEE-754 float accumulation (1200 * 0.05 = 59.99999999999873).
    for (let i = 0; i < 1201; i++) {
        stepCharacterPhysics(state, { forward: 1, right: 0, sprint: true, jump: false, cameraYawDeg: 0 }, 0.05, flatSand);
    }
    assert.ok(state.exhaustTimer > 4.9 && state.exhaustTimer <= 5.0, `expected ~5s rest, got ${state.exhaustTimer}`);
    assert.equal(state.isRunning, false);

    const posAtExhaust = state.z;
    for (let i = 0; i < 40; i++) {
        stepCharacterPhysics(state, { forward: 1, right: 0, sprint: true, jump: true, cameraYawDeg: 0 }, 0.05, flatSand);
    }
    assert.equal(state.grounded, true);
    assert.ok(Math.abs(state.z - posAtExhaust) < 0.8, `expected tired character to stop moving, drifted ${state.z - posAtExhaust}`);

    // Finishing the remaining 3s exits rest cleanly and resumes movement
    for (let i = 0; i < 65; i++) {
        stepCharacterPhysics(state, { forward: 1, right: 0, sprint: false, jump: false, cameraYawDeg: 0 }, 0.05, flatSand);
    }
    assert.equal(state.exhaustTimer, 0);
    assert.ok(state.speed > 2.0, `expected movement to resume after 5s rest, got speed=${state.speed}`);
});

test('stepCharacterPhysics enters swimming in deep water, floats on waves, and returns to walking on shore', () => {
    const state = makeState(0, 0);
    const beachToDeep = (_x, z) => (z < -2.0 ? -4.0 : 0.4 + z * 0.2);
    const waveY = () => 0.35;

    // Move straight out into deep water past chest depth
    for (let i = 0; i < 40; i++) {
        stepCharacterPhysics(state, { forward: 1, right: 0, sprint: false, jump: false, cameraYawDeg: 0 }, 0.05, beachToDeep, waveY);
    }
    assert.equal(state.isSwimming, true, 'expected character to enter swimming in deep water');
    assert.ok(state.z < -2.5, `expected character to swim past wading depth, got z=${state.z}`);
    assert.ok(state.y > waveY() - 1.25 && state.y < waveY(), `expected buoyant horizontal swim height near water surface, got y=${state.y}`);

    // Swim back onto shallow beach and exit swimming cleanly
    for (let i = 0; i < 80; i++) {
        stepCharacterPhysics(state, { forward: -1, right: 0, sprint: true, jump: false, cameraYawDeg: 0 }, 0.05, beachToDeep, waveY);
    }
    assert.equal(state.isSwimming, false, 'expected character to resume walking on shallow sand');
});

test('stepCharacterPhysics dives underwater, respects depth controls and seabed clamp, and surfaces in shallows', () => {
    const state = makeState(0, -10);
    const seabed = (_x, z) => (z < -4.0 ? -4.0 : 0.4 + (z + 4.0) * 0.4);
    const waveY = () => 0.0;

    state.isSwimming = true;
    state.isDiving = true;
    state.diveTargetDepth = 1.65;
    for (let i = 0; i < 40; i++) {
        stepCharacterPhysics(state, { forward: 1, right: 0, sprint: false, jump: false, descend: true, cameraYawDeg: 0 }, 0.05, seabed, waveY);
    }
    assert.equal(state.isDiving, true);
    assert.ok(state.diveDepth > 1.7, `expected deeper dive when holding descend, got ${state.diveDepth}`);
    assert.ok(state.y >= -4.0, `expected diver to stay above seabed, got y=${state.y}`);

    // Holding ascend moves smoothly toward shallower depth
    const deepY = state.y;
    for (let i = 0; i < 20; i++) {
        stepCharacterPhysics(state, { forward: 0, right: 0, sprint: false, jump: false, ascend: true, cameraYawDeg: 0 }, 0.05, seabed, waveY);
    }
    assert.ok(state.y > deepY + 0.5, `expected ascending to raise y, deepY=${deepY}, y=${state.y}`);

    // Moving onto shallow shelf automatically exits diving
    state.z = -3.0;
    stepCharacterPhysics(state, { forward: 0, right: 0, sprint: false, jump: false, cameraYawDeg: 0 }, 0.05, seabed, waveY);
    assert.equal(state.isDiving, false, 'expected auto-surface on shallow sandbar');
});

test('stepCharacterPhysics dives deeper while Shift is held and surfaces upon release', () => {
    const state = makeState(0, -10);
    const seabed = () => -6.0;
    const waveY = () => 0.0;
    state.isSwimming = true;

    // Brief Shift hold dives smoothly below the surface
    for (let i = 0; i < 12; i++) {
        stepCharacterPhysics(state, { forward: 0, right: 0, sprint: false, dive: true, jump: false, cameraYawDeg: 0 }, 0.05, seabed, waveY);
    }
    assert.equal(state.isDiving, true, 'expected holding Shift in deep water to start diving');
    const shallowDive = state.diveDepth;
    assert.ok(shallowDive > 0.6, `expected initial dive depth > 0.6, got ${shallowDive}`);

    // Holding Shift longer dives deeper continuously
    for (let i = 0; i < 24; i++) {
        stepCharacterPhysics(state, { forward: 0, right: 0, sprint: false, dive: true, jump: false, cameraYawDeg: 0 }, 0.05, seabed, waveY);
    }
    assert.ok(state.diveDepth > shallowDive + 1.2, `expected continued Shift hold to dive deeper: ${shallowDive} -> ${state.diveDepth}`);
    assert.ok(state.y >= -6.0, `expected diver to stay clamped above seabed, got y=${state.y}`);

    // Releasing Shift buoys the character smoothly all the way back to the ocean surface
    for (let i = 0; i < 60; i++) {
        stepCharacterPhysics(state, { forward: 0, right: 0, sprint: false, dive: false, jump: false, cameraYawDeg: 0 }, 0.05, seabed, waveY);
    }
    assert.equal(state.isDiving, false, 'expected releasing Shift to surface cleanly');
    assert.equal(state.diveDepth, 0, 'expected diveDepth to reset to 0 on surface');
});

test('stepCharacterPhysics blocks walking, swimming, and diving through solid reef rocks', () => {
    const seaStack = [{ x: 0, z: -6, r: 2.0, minY: -8.0, maxY: 3.0 }];
    const flatSand = () => 0.5;
    const seabed = () => -6.0;
    const waveY = () => 0.0;

    // 1) Walking / running into a coastal rock on dry land stops outside the rock wall
    const walker = makeState(0, 0);
    for (let i = 0; i < 60; i++) {
        stepCharacterPhysics(walker, { forward: 1, right: 0, sprint: true, jump: false, cameraYawDeg: 0 }, 0.05, flatSand, null, seaStack);
    }
    assert.ok(walker.z > -4.0 + 0.4, `expected walker blocked outside rock, got z=${walker.z}`);

    // 2) Swimming on surface stops outside the rock waterline
    const swimmer = makeState(0, 0);
    swimmer.isSwimming = true;
    swimmer.y = -0.94;
    for (let i = 0; i < 60; i++) {
        stepCharacterPhysics(swimmer, { forward: 1, right: 0, sprint: true, jump: false, cameraYawDeg: 0 }, 0.05, seabed, waveY, seaStack);
    }
    assert.ok(swimmer.z > -4.0 + 0.5, `expected swimmer blocked outside sea stack, got z=${swimmer.z}`);

    // 3) Diving deep underwater stops outside the rock's submerged foundation wall
    const diver = makeState(0, 0);
    diver.isSwimming = true;
    diver.isDiving = true;
    diver.diveDepth = 3.2;
    diver.diveTargetDepth = 3.2;
    diver.y = -4.1;
    for (let i = 0; i < 60; i++) {
        stepCharacterPhysics(diver, { forward: 1, right: 0, sprint: false, dive: true, jump: false, cameraYawDeg: 0 }, 0.05, seabed, waveY, seaStack);
    }
    assert.ok(diver.z > -4.0 + 0.5, `expected diver blocked outside submerged rock base, got z=${diver.z}`);

    // 4) Swimming at the surface passes freely over a deeply submerged seafloor stone
    const deepStone = [{ x: 0, z: -6, r: 2.0, minY: -7.5, maxY: -4.2 }];
    const passer = makeState(0, 0);
    passer.isSwimming = true;
    passer.y = -0.94;
    for (let i = 0; i < 50; i++) {
        stepCharacterPhysics(passer, { forward: 1, right: 0, sprint: true, jump: false, cameraYawDeg: 0 }, 0.05, seabed, waveY, deepStone);
    }
    assert.ok(passer.z < -8.0, `expected swimmer to glide freely over deep submerged stone, got z=${passer.z}`);
});
