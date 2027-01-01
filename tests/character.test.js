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

test('stepCharacterPhysics sprints only while holding Shift, walks or stops on release, and rests tired for 5s after 60s running', () => {
    const state = makeState(0, 0);
    const flatSand = () => 3.0;

    // Holding movement for 3.0s without Shift stays walking (never auto-runs)
    for (let i = 0; i < 60; i++) {
        stepCharacterPhysics(state, { forward: 1, right: 0, sprint: false, jump: false, cameraYawDeg: 0 }, 0.05, flatSand);
    }
    assert.equal(state.isRunning, false);
    assert.ok(state.speed < 6.0, `expected walking speed without Shift, got ${state.speed}`);

    // Holding Shift sprints immediately and accelerates toward 11.5 m/s
    for (let i = 0; i < 20; i++) {
        stepCharacterPhysics(state, { forward: 1, right: 0, sprint: true, jump: false, cameraYawDeg: 0 }, 0.05, flatSand);
    }
    assert.equal(state.isRunning, true);
    assert.ok(state.speed > 9.5, `expected sprint speed > 9.5, got ${state.speed}`);

    // Releasing Shift while still moving returns smoothly to walking
    for (let i = 0; i < 20; i++) {
        stepCharacterPhysics(state, { forward: 1, right: 0, sprint: false, jump: false, cameraYawDeg: 0 }, 0.05, flatSand);
    }
    assert.equal(state.isRunning, false);
    assert.ok(state.speed < 6.0 && state.speed > 5.0, `expected walk speed (~5.6) after Shift release, got ${state.speed}`);

    // Releasing movement resets hold timer and stops running completely
    for (let i = 0; i < 25; i++) {
        stepCharacterPhysics(state, { forward: 0, right: 0, sprint: false, jump: false, cameraYawDeg: 0 }, 0.05, flatSand);
    }
    assert.equal(state.moveHoldTime, 0);
    assert.equal(state.isRunning, false);
    assert.ok(state.speed < 0.1, `expected character to stop when movement released, got ${state.speed}`);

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

test('stepCharacterPhysics toggles dive mode with Shift and steers 3D depth via camera pitch', () => {
    const state = makeState(0, -10);
    const seabed = () => -12.0;
    const waveY = () => 0.0;
    state.isSwimming = true;

    // Tapping Shift once enters dive mode and stays submerged after release
    stepCharacterPhysics(state, { forward: 0, right: 0, sprint: false, toggleDive: true, jump: false, cameraYawDeg: 0, cameraPitchDeg: 10 }, 0.05, seabed, waveY);
    for (let i = 0; i < 20; i++) {
        stepCharacterPhysics(state, { forward: 0, right: 0, sprint: false, toggleDive: false, jump: false, cameraYawDeg: 0, cameraPitchDeg: 10 }, 0.05, seabed, waveY);
    }
    assert.equal(state.isDiving, true, 'expected pressing Shift once to enter and hold dive mode');
    const initialDive = state.diveDepth;
    assert.ok(initialDive > 1.4, `expected diver to stay submerged after Shift release, got ${initialDive}`);

    // Looking down (cameraPitchDeg = +38) + forward dives diagonally forward & downward with nose-down pitch (> 0)
    const z0 = state.z;
    for (let i = 0; i < 24; i++) {
        stepCharacterPhysics(state, { forward: 1, right: 0, sprint: false, jump: false, cameraYawDeg: 0, cameraPitchDeg: 38 }, 0.05, seabed, waveY);
    }
    assert.ok(state.diveDepth > initialDive + 1.8, `expected camera look-down + forward to dive deeper: ${initialDive} -> ${state.diveDepth}`);
    assert.ok(state.z < z0 - 2.0, `expected forward displacement while diving diagonally: ${z0} -> ${state.z}`);
    assert.ok(state.divePitchDeg > 8.0, `expected nose-down pitch (> 0) when diving down, got ${state.divePitchDeg}`);
    assert.ok(state.y >= -12.0, `expected diver to stay clamped above seabed, got y=${state.y}`);

    // Looking up (cameraPitchDeg = -35) + forward swims diagonally forward & upward with nose-up pitch (< 0)
    const deepest = state.diveDepth;
    for (let i = 0; i < 20; i++) {
        stepCharacterPhysics(state, { forward: 1, right: 0, sprint: false, jump: false, cameraYawDeg: 0, cameraPitchDeg: -35 }, 0.05, seabed, waveY);
    }
    assert.ok(state.diveDepth < deepest - 1.2 && state.isDiving, `expected camera look-up + forward to climb while diving: ${deepest} -> ${state.diveDepth}`);
    assert.ok(state.divePitchDeg < -8.0, `expected nose-up pitch (< 0) when swimming up, got ${state.divePitchDeg}`);

    // Diagonal steering (forward + right while looking down) moves in X, Z, and depth simultaneously
    const xDiag = state.x, zDiag = state.z, dDiag = state.diveDepth;
    for (let i = 0; i < 20; i++) {
        stepCharacterPhysics(state, { forward: 1, right: 1, sprint: false, jump: false, cameraYawDeg: 0, cameraPitchDeg: 28 }, 0.05, seabed, waveY);
    }
    assert.ok(state.x > xDiag + 0.8 && state.z < zDiag - 0.8 && state.diveDepth > dDiag + 0.6,
        `expected oblique 3D motion: dx=${(state.x - xDiag).toFixed(2)}, dz=${(state.z - zDiag).toFixed(2)}, dd=${(state.diveDepth - dDiag).toFixed(2)}`);

    // Releasing movement hovers at current depth instead of bouncing back
    const hoverDepth = state.diveDepth;
    for (let i = 0; i < 15; i++) {
        stepCharacterPhysics(state, { forward: 0, right: 0, sprint: false, jump: false, cameraYawDeg: 0, cameraPitchDeg: 28 }, 0.05, seabed, waveY);
    }
    assert.ok(Math.abs(state.diveDepth - hoverDepth) < 0.25 && state.isDiving, `expected neutral hover, drifted ${hoverDepth} -> ${state.diveDepth}`);

    // Pressing Shift a second time exits dive mode and buoys smoothly back to surface
    stepCharacterPhysics(state, { forward: 0, right: 0, sprint: false, toggleDive: true, jump: false, cameraYawDeg: 0, cameraPitchDeg: 0 }, 0.05, seabed, waveY);
    for (let i = 0; i < 75; i++) {
        stepCharacterPhysics(state, { forward: 0, right: 0, sprint: false, toggleDive: false, jump: false, cameraYawDeg: 0, cameraPitchDeg: 0 }, 0.05, seabed, waveY);
    }
    assert.equal(state.isDiving, false, 'expected second Shift press to surface cleanly');
    assert.equal(state.diveDepth, 0, 'expected diveDepth to reset to 0 on surface');
});

test('stepCharacterPhysics boosts swim and dive speed when holding Shift (sprint)', () => {
    const seabed = () => -35.0;
    const waveY = () => 0.0;
    const cruise = makeState(0, 0);
    cruise.isSwimming = true;
    cruise.y = -0.94;
    const boost = makeState(0, 0);
    boost.isSwimming = true;
    boost.y = -0.94;

    for (let i = 0; i < 40; i++) {
        stepCharacterPhysics(cruise, { forward: 1, right: 0, sprint: false, jump: false, cameraYawDeg: 0 }, 0.05, seabed, waveY);
        stepCharacterPhysics(boost, { forward: 1, right: 0, sprint: true, jump: false, cameraYawDeg: 0 }, 0.05, seabed, waveY);
    }
    assert.ok(boost.speed > 8.8 && cruise.speed > 3.9 && cruise.speed < 4.5,
        `expected Shift swim boost (>8.8 vs ~4.2 m/s), got boost=${boost.speed.toFixed(2)}, cruise=${cruise.speed.toFixed(2)}`);
    assert.ok(Math.abs(boost.z) > Math.abs(cruise.z) * 1.9,
        `expected Shift swim distance ~2x farther: boostZ=${boost.z.toFixed(2)}, cruiseZ=${cruise.z.toFixed(2)}`);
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
        stepCharacterPhysics(diver, { forward: 1, right: 0, sprint: false, jump: false, cameraYawDeg: 0 }, 0.05, seabed, waveY, seaStack);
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

test('stepCharacterPhysics blocks walking, running, and jumping through coconut palm trunks', async () => {
    const { sampleCoastHeight, sampleCoastNormal } = await import('../src/scene/terrain.js');
    const { buildVegetationLayout, buildPalmColliders, samplePalmTrunkPoint } = await import('../src/scene/vegetationPlan.js');
    const layout = buildVegetationLayout(sampleCoastHeight, sampleCoastNormal, 202612);
    const palmColliders = buildPalmColliders(layout.palms);
    assert.equal(palmColliders.length, layout.palms.length * 4);
    assert.ok(palmColliders.every((c) => c.noTopStand === true));

    const waterLow = () => -20;
    for (const p of layout.palms) {
        const chest = samplePalmTrunkPoint(p, 0.14);
        const startAngles = [0, Math.PI * 0.5, Math.PI, Math.PI * 1.5];
        for (const ang of startAngles) {
            const state = {
                x: p.x + Math.cos(ang) * 3.0,
                y: sampleCoastHeight(p.x + Math.cos(ang) * 3.0, p.z + Math.sin(ang) * 3.0),
                z: p.z + Math.sin(ang) * 3.0,
                vx: 0, vy: 0, vz: 0, yaw: 0, grounded: true, jumpHeight: 0, moveHoldTime: 2.5
            };
            // Aim camera directly toward palm trunk center
            const camYawDeg = (Math.atan2(Math.cos(ang), Math.sin(ang)) * 180) / Math.PI;
            for (let i = 0; i < 80; i++) {
                stepCharacterPhysics(
                    state,
                    { forward: 1, right: 0, sprint: true, jump: i === 25, cameraYawDeg: camYawDeg },
                    0.05,
                    sampleCoastHeight,
                    waterLow,
                    palmColliders
                );
                const dBase = Math.hypot(state.x - p.x, state.z - p.z);
                const dChest = Math.hypot(state.x - chest.x, state.z - chest.z);
                assert.ok(dBase > p.radius * 1.85 || dChest > chest.radius * 0.9, `penetrated palm at (${p.x},${p.z}): dBase=${dBase.toFixed(3)}, dChest=${dChest.toFixed(3)}`);
            }
        }
    }
});
