import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
    DEFAULT_SHARK_HOME,
    SHARK_ANIMATIONS,
    SHARK_BONES,
    evalSharkPatrolPose,
    evalSharkBoneAngles
} from '../src/scene/shark.js';
import { sampleCoastHeight } from '../src/scene/terrain.js';

const root = path.resolve(import.meta.dirname, '..');

test('shark.glb exists and SHARK_BONES/animations mirror rigging/shark_meta.json 1:1', () => {
    const glbPath = path.join(root, 'public/assets/models/shark.glb');
    const metaPath = path.join(root, 'rigging/shark_meta.json');
    assert.ok(fs.existsSync(glbPath), 'shark.glb missing');
    assert.ok(fs.statSync(glbPath).size > 500_000, 'shark.glb unexpectedly tiny');
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    assert.deepEqual(SHARK_BONES, meta.bones);
    assert.deepEqual(SHARK_ANIMATIONS, meta.animations);

    const buf = fs.readFileSync(glbPath);
    const jsonLen = buf.readUInt32LE(12);
    const gltf = JSON.parse(buf.slice(20, 20 + jsonLen).toString('utf8'));
    assert.deepEqual(gltf.animations.map((a) => a.name), meta.animations);
    assert.equal(gltf.skins[0].joints.length, meta.bones.length);
});

test('evalSharkPatrolPose orbits deep rocky reef canyon and stays safely above seabed', () => {
    let sawSurface = false;
    let sawDeep = false;
    for (let t = 0; t <= 90; t += 1.5) {
        const p = evalSharkPatrolPose(t);
        const dist = Math.hypot(p.x - DEFAULT_SHARK_HOME[0], p.z - DEFAULT_SHARK_HOME[1]);
        assert.ok(dist < 145, `shark wandered too far from reef canyon: dist=${dist.toFixed(1)}`);
        const bedY = sampleCoastHeight(p.x, p.z);
        assert.ok(p.y >= bedY + 3.0, `shark too close to seabed at t=${t}: y=${p.y.toFixed(2)}, bed=${bedY.toFixed(2)}`);
        if (p.isSurfacePass) sawSurface = true;
        if (p.y < -10.0) sawDeep = true;
    }
    assert.ok(sawSurface, 'expected shark to perform surface dorsal-fin cruises');
    assert.ok(sawDeep, 'expected shark to dive deep through the reef canyon');
});

test('evalSharkBoneAngles produces growing carangiform S-wave and dramatic bite jaw opening', () => {
    let maxHead = 0;
    let maxSpine1 = 0;
    let maxTail = 0;
    let maxBiteJaw = 0;
    let maxHeadPitch = 0;
    let maxUpperDrop = 0;
    let maxUpperProtrude = 0;
    let maxSwimJaw = 0;
    for (let t = 0; t < 4.0; t += 0.05) {
        const swim = evalSharkBoneAngles(t, 'swim');
        maxHead = Math.max(maxHead, Math.abs(swim.Head));
        maxSpine1 = Math.max(maxSpine1, Math.abs(swim.Spine_1));
        maxTail = Math.max(maxTail, Math.abs(swim.Tail));
        maxSwimJaw = Math.max(maxSwimJaw, swim.jawOpenDeg);

        const bite = evalSharkBoneAngles(t, 'bite');
        maxBiteJaw = Math.max(maxBiteJaw, bite.jawOpenDeg);
        maxHeadPitch = Math.max(maxHeadPitch, bite.headPitchDeg);
        maxUpperDrop = Math.max(maxUpperDrop, bite.upperJawDropDeg);
        maxUpperProtrude = Math.max(maxUpperProtrude, bite.upperJawProtrude);
    }
    assert.ok(maxHead < maxSpine1 && maxSpine1 < maxTail, `expected growing S-wave: head=${maxHead}, spine1=${maxSpine1}, tail=${maxTail}`);
    assert.ok(maxTail > 22, `expected strong tail sweep, got ${maxTail}`);
    assert.ok(maxSwimJaw <= 2.0, `expected tight closed cruise mouth, got ${maxSwimJaw}`);
    assert.ok(maxBiteJaw > 30, `expected wide jaw opening in bite mode, got ${maxBiteJaw}`);
    assert.ok(maxHeadPitch > 10, `expected predatory upward head lift in bite mode, got ${maxHeadPitch}`);
    assert.ok(maxUpperDrop >= 2.5 && maxUpperDrop <= 4.5, `expected cartilaginous upper-jaw protrusion tilt in bite mode, got ${maxUpperDrop}`);
    assert.ok(maxUpperProtrude >= 0.99, `expected upper-jaw protrusion in bite mode, got ${maxUpperProtrude}`);

    const rest = evalSharkBoneAngles(1.2, 'rest');
    assert.equal(rest.Tail, 0);
    assert.equal(rest.jawOpenDeg, 0);
    assert.equal(rest.headPitchDeg, 0);
    assert.equal(rest.upperJawDropDeg, 0);
    assert.equal(rest.upperJawProtrude, 0);
});
