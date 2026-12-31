import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
    CHARACTER_CATALOG,
    buildBoneEdges,
    classifyBoneSide,
    collectModelStats
} from '../src/scene/characterViewer.js';

const root = path.resolve(import.meta.dirname, '..');

test('CHARACTER_CATALOG points to existing GLB assets with complete metadata', () => {
    assert.ok(CHARACTER_CATALOG.length >= 2, 'expected both player and kraken character GLBs');
    const ids = new Set();
    for (const c of CHARACTER_CATALOG) {
        assert.ok(!ids.has(c.id), `duplicate character id ${c.id}`);
        ids.add(c.id);
        const rel = c.url.replace(/^\.\//, '');
        const full = path.join(root, 'public', rel);
        assert.ok(fs.existsSync(full), `missing GLB file ${full}`);
        assert.ok(fs.statSync(full).size > 500_000, `GLB unexpectedly tiny: ${full}`);
        assert.ok(Array.isArray(c.stats) && c.stats.length >= 3, `missing stats for ${c.id}`);
        if (c.animMode === 'procedural') {
            assert.ok(c.proceduralActions.length >= 2, `missing procedural actions for ${c.id}`);
        }
    }
});

test('classifyBoneSide separates core, left, and right bones cleanly', () => {
    assert.equal(classifyBoneSide('Hips'), 'core');
    assert.equal(classifyBoneSide('Spine2'), 'core');
    assert.equal(classifyBoneSide('Root'), 'core');
    assert.equal(classifyBoneSide('UpperArm_L'), 'left');
    assert.equal(classifyBoneSide('Arm_1_4'), 'left');
    assert.equal(classifyBoneSide('Hand_R'), 'right');
    assert.equal(classifyBoneSide('Arm_2_10'), 'right');
});

test('buildBoneEdges and collectModelStats extract unique joints, edges, and mesh counts', () => {
    const rootBone = { name: 'Root', parent: null };
    const spine = { name: 'Spine', parent: rootBone };
    const armL = { name: 'UpperArm_L', parent: spine };
    const armR = { name: 'UpperArm_R', parent: spine };
    const rig = buildBoneEdges([rootBone, spine, armL, armR, armL]);
    assert.equal(rig.joints.length, 4);
    assert.equal(rig.edges.length, 3);
    assert.equal(rig.edges[0].side, 'core');
    assert.equal(rig.edges[1].side, 'left');
    assert.equal(rig.edges[2].side, 'right');

    const sharedMesh = { vertexBuffer: { numVertices: 120 }, primitive: [{ count: 360 }] };
    const sharedSkin = { id: 'skin-0' };
    const matA = { name: 'Skin', diffuseMap: {}, normalMap: null };
    const stats = collectModelStats([
        { mesh: sharedMesh, material: matA, skinInstance: { skin: sharedSkin, bones: [rootBone, spine] } },
        { mesh: sharedMesh, material: matA, skinInstance: { skin: sharedSkin, bones: [spine, armL, armR] } }
    ]);
    assert.equal(stats.meshes, 1);
    assert.equal(stats.vertices, 120);
    assert.equal(stats.triangles, 120);
    assert.equal(stats.skins, 1);
    assert.equal(stats.joints, 4);
    assert.equal(stats.materials.length, 1);
    assert.equal(stats.materials[0].hasDiffuseMap, true);
});
