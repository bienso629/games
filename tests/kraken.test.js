import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
    ARM_SPECS,
    BONES_PER_ARM,
    DEFAULT_KRAKEN_POS,
    KRAKEN_SCALE,
    SLAM_DURATION,
    evalIdleArmJoint,
    evalKrakenArmLocal,
    evalKrakenSwimState,
    evalSlamJointDeg
} from '../src/scene/kraken.js';

const root = path.resolve(import.meta.dirname, '..');

test('octopus.glb exists and ARM_SPECS mirrors rigged rigging/octopus_meta.json 1:1', () => {
    const glbPath = path.join(root, 'public/assets/models/octopus.glb');
    assert.ok(fs.existsSync(glbPath), 'octopus.glb missing in public/assets/models/');
    assert.ok(fs.statSync(glbPath).size > 500_000, 'octopus.glb unexpectedly tiny');

    const meta = JSON.parse(fs.readFileSync(path.join(root, 'rigging/octopus_meta.json'), 'utf8'));
    assert.equal(ARM_SPECS.length, 8);
    assert.equal(meta.arms.length, 8);
    assert.equal(BONES_PER_ARM, 14);

    for (let i = 0; i < 8; i++) {
        assert.equal(ARM_SPECS[i].name, meta.arms[i].name);
        assert.deepEqual(ARM_SPECS[i].dir, meta.arms[i].dir);
        const [rx, ry, rz, rr] = evalKrakenArmLocal(ARM_SPECS[i], 0.0, KRAKEN_SCALE);
        const [tx, ty, tz, tr] = evalKrakenArmLocal(ARM_SPECS[i], 1.0, KRAKEN_SCALE);
        assert.ok(Math.hypot(rx, rz) < 3.5, `arm ${ARM_SPECS[i].name} root must start inside oral hub`);
        // Naturally S-curved/coiled arms may sweep back inward or curl upward at the very tip,
        // so check total arc length, peak radial sweep, and lowest draping point instead of rigid straight-tip axes.
        let arcLen = 0;
        let maxReach = 0;
        let minY = ry;
        let prev = [rx, ry, rz];
        for (let k = 1; k <= 20; k++) {
            const p = evalKrakenArmLocal(ARM_SPECS[i], k / 20, KRAKEN_SCALE);
            arcLen += Math.hypot(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2]);
            maxReach = Math.max(maxReach, Math.hypot(p[0], p[2]));
            minY = Math.min(minY, p[1]);
            prev = p;
        }
        assert.ok(arcLen >= 17.0, `arm ${ARM_SPECS[i].name} must have full sinuous length (>= 17m), got ${arcLen.toFixed(2)}`);
        assert.ok(maxReach > Math.hypot(rx, rz) + 4.5, `arm ${ARM_SPECS[i].name} must sweep well outward from oral hub`);
        assert.ok(minY < ry - 0.4, `arm ${ARM_SPECS[i].name} must drape below oral hub`);
        assert.ok(tr < rr * 0.15, `arm ${ARM_SPECS[i].name} must taper cleanly to whip tip`);
    }
});

test('swimming cruise and 6-beat arch-coil-slam curve match reference motion', () => {
    const [kx0, kz0] = DEFAULT_KRAKEN_POS;
    const s0 = evalKrakenSwimState(kx0, kz0, 0.5, 0.0);
    const s1 = evalKrakenSwimState(kx0, kz0, 0.5, 14.0);
    const sDive = evalKrakenSwimState(kx0, kz0, 0.5, 24.0);
    const sBack = evalKrakenSwimState(kx0, kz0, 0.5, 35.0);
    assert.ok(Math.hypot(s1.x - s0.x, s1.z - s0.z) > 65.0, 'kraken must patrol far offshore across open sea');
    let minFromJetski = Infinity;
    let minFromBeach = Infinity;
    for (let t = 0; t <= 120; t += 2.0) {
        const sp = evalKrakenSwimState(kx0, kz0, 0.5, t);
        minFromJetski = Math.min(minFromJetski, Math.hypot(sp.x - (-114.0), sp.z - 29.0));
        minFromBeach = Math.min(minFromBeach, Math.hypot(sp.x - (-118.0), sp.z - 86.0));
    }
    assert.ok(minFromJetski >= 650.0, `kraken must stay far offshore from jetski (>= 650m), got ${minFromJetski.toFixed(1)}m`);
    assert.ok(minFromBeach >= 700.0, `kraken must stay far offshore from beach (>= 700m), got ${minFromBeach.toFixed(1)}m`);
    assert.equal(s0.diveT, 0.0, 'kraken starts cruising at storm surface');
    assert.ok(sDive.diveT > 0.98 && sDive.yOffset < -27.5, `kraken must submerge fully underwater during dive phase, got diveT=${sDive.diveT}, yOffset=${sDive.yOffset}`);
    assert.ok(sBack.diveT < 0.02 && Math.abs(sBack.yOffset) < 0.5, 'kraken must resurface smoothly after diving');

    const sumRange = (t, a, b) => {
        let s = 0;
        for (let j = a; j <= b; j++) s += evalSlamJointDeg(t, j, BONES_PER_ARM);
        return s;
    };

    assert.equal(evalSlamJointDeg(-0.5, 0, BONES_PER_ARM), 0.0);
    // 0.70s: muscular stem surges upward out of sea
    assert.ok(sumRange(0.70, 0, 4) > 55.0, 'emerging base must surge upward');
    // 1.15s..1.85s: towering high-air S-wave actively curls and whips overhead (never frozen!)
    const baseApex = sumRange(1.45, 0, 4);
    assert.ok(baseApex > 105.0, `apex base must soar high above head, got ${baseApex}`);
    const outerA = sumRange(0.85, 5, 13);
    const outerB = sumRange(1.55, 5, 13);
    const outerC = sumRange(2.30, 5, 13);
    assert.ok(outerB - outerA > 55.0, `airborne tentacle must whip upward/uncurl overhead, got delta ${(outerB - outerA).toFixed(1)}`);
    assert.ok(outerB - outerC > 85.0, `airborne tentacle must lash back down to slam, got delta ${(outerB - outerC).toFixed(1)}`);
    // 2.85s: whipping downward hard into ocean waves
    assert.ok(sumRange(2.85, 0, 13) < -90.0, 'tentacle must crash violently downward into waves');
    assert.equal(evalSlamJointDeg(SLAM_DURATION + 0.1, 0, BONES_PER_ARM), 0.0);

    // Velocity continuity check: smooth unbroken lift (0.35..0.95s) and accelerating whip crash (2.15..2.80s)
    const baseVel = (t) => (sumRange(t + 0.01, 0, 4) - sumRange(t - 0.01, 0, 4)) / 0.02;
    for (let t = 0.35; t <= 0.95; t += 0.10) {
        assert.ok(baseVel(t) > 55.0, `rising stem must flow smoothly at t=${t.toFixed(2)} (got ${baseVel(t).toFixed(1)})`);
    }
    for (let t = 2.15; t <= 2.80; t += 0.10) {
        assert.ok(baseVel(t) < -60.0, `falling whip must crash continuously at t=${t.toFixed(2)} (got ${baseVel(t).toFixed(1)})`);
    }

    // C2 acceleration continuity check across every knot on the slam curve (no sudden snaps/jerks!)
    const accel = (t, j) => (evalSlamJointDeg(t + 0.01, j, BONES_PER_ARM) - 2 * evalSlamJointDeg(t, j, BONES_PER_ARM) + evalSlamJointDeg(t - 0.01, j, BONES_PER_ARM)) / 0.0001;
    let maxJerkJump = 0;
    for (let j = 0; j < BONES_PER_ARM; j += 3) {
        let prevA = accel(0.35, j);
        for (let t = 0.37; t <= 3.60; t += 0.02) {
            const curA = accel(t, j);
            maxJerkJump = Math.max(maxJerkJump, Math.abs(curA - prevA));
            prevA = curA;
        }
    }
    assert.ok(maxJerkJump < 85.0, `expected smooth C2 acceleration transitions (< 85 deg/s^2 per 20ms step), got ${maxJerkJump.toFixed(1)}`);
});

test('idle 8-arm motion is desynchronized with curl/uncurl breathing and calm root', () => {
    const yawAtMid = new Set();
    for (let ai = 0; ai < 8; ai++) {
        const root = evalIdleArmJoint(ai, 0, BONES_PER_ARM, 1.5);
        const mid = evalIdleArmJoint(ai, 6, BONES_PER_ARM, 1.5);
        assert.ok(Math.abs(root.yawDeg) < 6.0 && Math.abs(root.pitchDeg) < 6.0, `arm ${ai} root must stay calm`);
        yawAtMid.add(Math.round(mid.yawDeg * 10));

        let minSum = Infinity, maxSum = -Infinity;
        for (let t = 0; t <= 16; t += 0.5) {
            let tipCurl = 0;
            for (let j = 7; j < BONES_PER_ARM; j++) {
                tipCurl += evalIdleArmJoint(ai, j, BONES_PER_ARM, t).pitchDeg;
            }
            minSum = Math.min(minSum, tipCurl);
            maxSum = Math.max(maxSum, tipCurl);
        }
        assert.ok(maxSum - minSum > 95.0, `arm ${ai} tip must actively curl & uncurl, got span ${maxSum - minSum}`);
    }
    assert.ok(yawAtMid.size >= 6, 'all 8 arms must undulate out of phase');
});
