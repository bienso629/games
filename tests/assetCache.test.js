import test from 'node:test';
import assert from 'node:assert/strict';
import {
    normalizeAssetKey,
    computeStaleAssetKeys,
    formatBytes,
    formatSpeed,
    getCachedAssetFile
} from '../src/scene/assetCache.js';

test('normalizeAssetKey strips relative prefixes and query strings consistently', () => {
    assert.equal(normalizeAssetKey('./assets/models/jetski.glb?v=2'), 'assets/models/jetski.glb');
    assert.equal(normalizeAssetKey('/assets/models/yenai.glb#top'), 'assets/models/yenai.glb');
    assert.equal(normalizeAssetKey('assets/textures/coast_sand_01/coast_sand_01_diffuse_2k.jpg'), 'assets/textures/coast_sand_01/coast_sand_01_diffuse_2k.jpg');
});

test('computeStaleAssetKeys flags only changed or removed asset hashes', () => {
    const prev = {
        'assets/models/yenai.glb': 'aaa111',
        'assets/models/jetski.glb': 'bbb222',
        'assets/models/old.glb': 'ccc333'
    };
    const next = {
        'assets/models/yenai.glb': { size: 100, hash: 'aaa111' },
        'assets/models/jetski.glb': { size: 200, hash: 'ddd444' },
        'assets/models/new.glb': { size: 300, hash: 'eee555' }
    };
    assert.deepEqual(
        computeStaleAssetKeys(prev, next).sort(),
        ['assets/models/jetski.glb', 'assets/models/old.glb']
    );
});

test('formatBytes and formatSpeed format human-readable loading telemetry', () => {
    assert.equal(formatBytes(512 * 1024), '0.50 MB');
    assert.equal(formatBytes(29259312), '27.9 MB');
    assert.equal(formatBytes(4096), '4 KB');
    assert.equal(formatSpeed(0), '');
    assert.equal(formatSpeed(554574), '542 KB/s');
    assert.equal(formatSpeed(3.4 * 1048576), '3.4 MB/s');
});

test('getCachedAssetFile falls back safely to original url when not preloaded', () => {
    assert.deepEqual(
        getCachedAssetFile('./assets/models/octopus.glb'),
        { url: './assets/models/octopus.glb' }
    );
});
