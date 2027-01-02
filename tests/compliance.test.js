import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');

test('package declares MIT license and ships legal notices', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    assert.equal(pkg.license, 'MIT');
    assert.ok(fs.existsSync(path.join(root, 'LICENSE')));
    assert.ok(fs.existsSync(path.join(root, 'THIRD_PARTY_NOTICES.md')));

    const notices = fs.readFileSync(path.join(root, 'THIRD_PARTY_NOTICES.md'), 'utf8');
    assert.match(notices, /Poly Haven/i);
    assert.match(notices, /CC0 1\.0/);
    assert.match(notices, /PlayCanvas/);
});

test('only approved CC0 Poly Haven models and textures exist in public/assets', () => {
    const expectedModels = [
        'boulder_01.glb',
        'coast_rocks_01.glb',
        'coast_rocks_03.glb',
        'coast_rocks_05.glb',
        'ezgif.com-gif-maker-3.gif', // User-supplied jetski reference animation
        'jetski.glb', // User-requested jetski model built from ezgif.com-gif-maker-3.gif
        'kwhzavib.jpg', // User-supplied Water Bike reference image
        'octopus.glb', // User-requested sculpted octopus model built via rigging/build_octopus.py
        'rock_09.glb',
        'sand_rocks_small_01.glb',
        'shark.glb', // BabylonJS/MeshesLibrary Great White Shark (CC BY 4.0, documented in THIRD_PARTY_NOTICES.md)
        'yenai.glb' // User-supplied main character asset
    ].sort();
    const actualModels = fs.readdirSync(path.join(root, 'public/assets/models')).sort();
    assert.deepEqual(actualModels, expectedModels);

    const expectedTexDirs = [
        'coast_land_rocks_01',
        'coast_sand_01',
        'rock_face_03'
    ].sort();
    const actualTexDirs = fs.readdirSync(path.join(root, 'public/assets/textures')).sort();
    assert.deepEqual(actualTexDirs, expectedTexDirs);
});

test('source files never import or reference parent repo proprietary/unlicensed modules', () => {
    const forbidden = [
        'water-lib.mjs',
        'sky-lib.mjs',
        'adrift-',
        'saltreach',
        'coast.glb',
        'coast.blend',
        'bathymetry.u16',
        'marklundin',
        '../src/',
        '../../src/'
    ];
    const walk = (dir) => {
        const out = [];
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) out.push(...walk(full));
            else if (/\.(js|mjs|html)$/.test(entry.name)) out.push(full);
        }
        return out;
    };
    const files = [path.join(root, 'index.html'), ...walk(path.join(root, 'src'))];
    for (const file of files) {
        const content = fs.readFileSync(file, 'utf8');
        for (const token of forbidden) {
            assert.ok(!content.includes(token), `Forbidden token "${token}" found in ${file}`);
        }
    }
});
