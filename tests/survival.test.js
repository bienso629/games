import test from 'node:test';
import assert from 'node:assert/strict';
import {
    MAX_HEALTH,
    MAX_MANA,
    MAX_OXYGEN,
    OXYGEN_DIVE_SECONDS,
    applySharkBite,
    createVitalsState,
    formatOxygenSeconds,
    resetVitals,
    stepVitals
} from '../src/scene/survival.js';
import { stepCharacterPhysics } from '../src/scene/character.js';
import { evalSharkThreatMode } from '../src/scene/shark.js';

test('oxygen supports 3 full minutes (180s) of diving and triggers respawn when depleted', () => {
    const state = createVitalsState();
    assert.equal(OXYGEN_DIVE_SECONDS, 180);
    assert.equal(formatOxygenSeconds(100), '3:00');

    // After 179s underwater, player is still alive with ~1s of oxygen remaining
    for (let i = 0; i < 179; i++) {
        const res = stepVitals(state, { dt: 1.0, isDiving: true, isSwimming: true });
        assert.equal(res.respawnReason, null);
    }
    assert.ok(state.oxygen > 0 && state.oxygen < 1.0, `expected <1% O2 at 179s, got ${state.oxygen}`);
    assert.equal(formatOxygenSeconds(state.oxygen), '0:01');

    // Reaching 180s underwater depletes oxygen to 0 and signals respawn to island
    const finalRes = stepVitals(state, { dt: 1.5, isDiving: true, isSwimming: true });
    assert.equal(state.oxygen, 0);
    assert.equal(finalRes.respawnReason, 'oxygen');

    // Surfacing/resetting refills oxygen cleanly
    resetVitals(state);
    assert.equal(state.oxygen, MAX_OXYGEN);
    assert.equal(state.health, MAX_HEALTH);
    assert.equal(state.mana, MAX_MANA);
});

test('shark bites reduce health and trigger island respawn at 0 HP', () => {
    const swimmer = createVitalsState();
    const b1 = applySharkBite(swimmer, false);
    const b2 = applySharkBite(swimmer, false);
    assert.equal(b1.lethal, false);
    assert.equal(b2.lethal, false);
    assert.ok(swimmer.health > 0 && swimmer.health < 40);
    const b3 = applySharkBite(swimmer, false);
    assert.equal(b3.lethal, true);
    assert.equal(b3.reason, 'shark');
    assert.equal(swimmer.health, 0);

    // Jetski rider takes zero HP damage from shark bites (hull blocks bite)
    const rider = createVitalsState();
    for (let i = 0; i < 5; i++) {
        const res = applySharkBite(rider, true);
        assert.equal(res.damage, 0);
        assert.equal(res.lethal, false);
        assert.equal(res.blocked, true);
    }
    assert.equal(rider.health, MAX_HEALTH);
    assert.equal(rider.hitFlash, 0);
});

test('swimming until mana hits 0 locks player to tread water and refills mana', () => {
    const seabed = () => -20.0;
    const waveY = () => 0.0;
    const state = {
        x: 0, z: 0, y: -0.94,
        vx: 0, vz: 0, vy: 0,
        jumpHeight: 0, grounded: true,
        yaw: 0, speed: 0, walkCycle: 0, idleTime: 0,
        isSwimming: true, mana: 100
    };

    // Fast sprint swim drains mana cleanly to 0 within ~22s
    let exhausted = false;
    for (let i = 0; i < 500; i++) {
        stepCharacterPhysics(state, { forward: 1, right: 0, sprint: true, jump: false, cameraYawDeg: 0 }, 0.05, seabed, waveY);
        if (state.exhaustTimer > 0) {
            exhausted = true;
            break;
        }
    }
    assert.ok(exhausted, 'expected swimming sprint to exhaust mana and pause for breath');
    assert.ok(state.exhaustTimer > 4.9);

    // Trying to keep swimming while exhausted stops horizontal drive and refills mana to 100 at 5.0s
    const zAtExhaust = state.z;
    for (let i = 0; i < 101; i++) {
        stepCharacterPhysics(state, { forward: 1, right: 0, sprint: true, jump: false, cameraYawDeg: 0 }, 0.05, seabed, waveY);
        if (state.exhaustTimer === 0) break;
    }
    assert.equal(state.exhaustTimer, 0);
    assert.equal(state.mana, MAX_MANA);
    assert.ok(Math.abs(state.z - zAtExhaust) < 1.2, `expected swimmer to tread water while breathing, drifted ${(state.z - zAtExhaust).toFixed(2)}m`);
});

test('evalSharkThreatMode hunts player from afar whenever swimming, diving, or riding jetski', () => {
    const onIsland = evalSharkThreatMode({ isRiding: false, isSwimming: false, isDiving: false, distToPlayer: 80 });
    assert.equal(onIsland.hunting, false);
    assert.equal(onIsland.mode, 'patrol');

    const distantSwim = evalSharkThreatMode({ isSwimming: true, distToPlayer: 260 });
    assert.equal(distantSwim.hunting, true);
    assert.equal(distantSwim.mode, 'hunt');
    assert.ok(distantSwim.speed > 14, `expected fast long-range intercept speed, got ${distantSwim.speed}`);

    const distantJetski = evalSharkThreatMode({ isRiding: true, distToPlayer: 320 });
    assert.equal(distantJetski.hunting, true);
    assert.equal(distantJetski.mode, 'hunt');

    const attack = evalSharkThreatMode({ isDiving: true, distToPlayer: 10 });
    assert.equal(attack.attacking, true);
    assert.equal(attack.mode, 'attack');

    const recoil = evalSharkThreatMode({ isSwimming: true, distToPlayer: 4, recoilTimer: 1.0 });
    assert.equal(recoil.hunting, true);
    assert.equal(recoil.attacking, false);
    assert.equal(recoil.mode, 'recoil');
});
