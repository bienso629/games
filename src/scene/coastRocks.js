import { getCachedAssetFile } from './assetCache.js';
import {
    ADDRESS_REPEAT,
    Asset,
    BoundingBox,
    CULLFACE_NONE,
    Color,
    Entity,
    FILTER_LINEAR,
    FILTER_LINEAR_MIPMAP_LINEAR,
    Mesh,
    MeshInstance,
    PRIMITIVE_TRIANGLES,
    StandardMaterial,
    Vec3,
    calculateNormals
} from 'playcanvas';
import { sampleCoastHeight } from './terrain.js';

/**
 * Curated sprawling DEEP underwater rocky reef canyon & emergent sea-stack archipelago
 * centered around (398, -78) and spanning ~274m x 267m (x: 266..540, z: -212..+55),
 * strictly isolated >= 400m from the sandbar cay at (-110, 108).
 *
 * Towering monoliths & spires descend all the way to the abyssal floor (-14m..-27m) while
 * breaking dramatically above sea level (+1.5m..+8.5m). Six paired twin-monolith gates carve
 * razor-tight 1-person swim-through rock crevices amidst wide winding canyon ravines.
 */
export const CREVICE_GATES = [
    { name: 'West Twin Needles', x: 324, z: -78, dirX: 0, dirZ: 1 },
    { name: 'Central Gorge Slot', x: 360, z: -98, dirX: 1, dirZ: 0 },
    { name: 'Cathedral Crack', x: 394, z: -60, dirX: 0, dirZ: 1 },
    { name: 'Abyssal Chimney', x: 432, z: -92, dirX: 1, dirZ: 0 },
    { name: 'East Sea Gate', x: 482, z: -68, dirX: 0, dirZ: 1 },
    { name: 'North Pinnacle Pass', x: 408, z: -152, dirX: 1, dirZ: 0 }
];

export const ROCK_PLACEMENTS = [
    // --- Outer Colossal Bastions (coast_rocks_01.glb: broad wave-worn rocky headland shelves breaking waves cleanly) ---
    { model: 'coast_rocks_01.glb', x: 294, z: -136, y: -0.25, scale: [0.88, 1.38, 0.82], yaw: 18 },
    { model: 'coast_rocks_01.glb', x: 304, z: -16, y: -0.50, scale: [0.84, 1.32, 0.78], yaw: 152 },
    { model: 'coast_rocks_01.glb', x: 454, z: -178, y: -0.15, scale: [0.92, 1.46, 0.84], yaw: 244 },
    { model: 'coast_rocks_01.glb', x: 468, z: 18, y: -0.30, scale: [0.90, 1.40, 0.82], yaw: 84 },
    { model: 'coast_rocks_01.glb', x: 522, z: -92, y: -0.10, scale: [0.90, 1.48, 0.84], yaw: 312 },

    // --- Engineered Twin-Monolith Tight 1-Person Swim-Through Crevices (coast_rocks_05.glb: stout natural sea pillars) ---
    // Widest boulder belly sits at/below sea level while fused fractured cliffs plunge sheer to -18m..-27m!
    // Gate 1: West Twin Needles centered at (324, -78), passage runs N-S
    { model: 'coast_rocks_05.glb', x: 306.8, z: -78, y: -1.80, scale: [4.3, 4.0, 4.0], yaw: 0 },
    { model: 'coast_rocks_05.glb', x: 342.2, z: -78, y: -1.40, scale: [4.3, 4.4, 4.0], yaw: 0 },

    // Gate 2: Central Gorge Slot centered at (360, -98), passage runs E-W
    { model: 'coast_rocks_05.glb', x: 360, z: -118.2, y: -1.30, scale: [4.3, 4.5, 4.0], yaw: 90 },
    { model: 'coast_rocks_05.glb', x: 360, z: -77.4, y: -1.90, scale: [4.3, 3.9, 4.0], yaw: 90 },

    // Gate 3: Cathedral Crack centered at (394, -60), passage runs N-S
    { model: 'coast_rocks_05.glb', x: 376.4, z: -60, y: -1.10, scale: [4.4, 4.6, 4.1], yaw: 0 },
    { model: 'coast_rocks_05.glb', x: 411.6, z: -60, y: -1.60, scale: [4.4, 4.2, 4.1], yaw: 0 },

    // Gate 4: Abyssal Chimney centered at (432, -92), passage runs E-W inside deep -64m gorge!
    { model: 'coast_rocks_05.glb', x: 432, z: -110.2, y: -1.20, scale: [4.4, 4.6, 4.1], yaw: 90 },
    { model: 'coast_rocks_05.glb', x: 432, z: -73.4, y: -1.70, scale: [4.4, 4.1, 4.1], yaw: 90 },

    // Gate 5: East Sea Gate centered at (482, -68), passage runs N-S
    { model: 'coast_rocks_05.glb', x: 459.4, z: -68, y: -1.40, scale: [4.3, 4.3, 4.0], yaw: 0 },
    { model: 'coast_rocks_05.glb', x: 504.6, z: -68, y: -1.05, scale: [4.3, 4.6, 4.0], yaw: 0 },

    // Gate 6: North Pinnacle Pass centered at (408, -152), passage runs E-W
    { model: 'coast_rocks_05.glb', x: 408, z: -173.4, y: -1.50, scale: [4.2, 4.3, 3.9], yaw: 90 },
    { model: 'coast_rocks_05.glb', x: 408, z: -130.6, y: -1.85, scale: [4.2, 3.9, 3.9], yaw: 90 },

    // --- Broad Smooth Emergent & Awash Sea Stacks (coast_rocks_03.glb: natural rounded coastal proportions) ---
    // Northwest sector
    { model: 'coast_rocks_03.glb', x: 278, z: -104, y: -0.45, scale: [1.38, 1.78, 1.28], yaw: 148 },
    { model: 'coast_rocks_03.glb', x: 326, z: -178, y: -0.65, scale: [1.46, 1.88, 1.36], yaw: 44 },
    { model: 'coast_rocks_03.glb', x: 368, z: -186, y: -0.25, scale: [1.42, 1.92, 1.32], yaw: 196 },
    { model: 'coast_rocks_03.glb', x: 344, z: -138, y: -0.95, scale: [1.30, 1.68, 1.22], yaw: 282 },

    // Southwest sector
    { model: 'coast_rocks_03.glb', x: 282, z: -52, y: -0.85, scale: [1.34, 1.72, 1.24], yaw: 176 },
    { model: 'coast_rocks_03.glb', x: 336, z: -32, y: -0.45, scale: [1.40, 1.82, 1.28], yaw: 88 },
    { model: 'coast_rocks_03.glb', x: 358, z: 18, y: -0.15, scale: [1.48, 1.95, 1.36], yaw: 232 },
    { model: 'coast_rocks_03.glb', x: 398, z: 34, y: -0.60, scale: [1.38, 1.76, 1.28], yaw: 18 },

    // Central hero peaks (smooth broad rock islands rising +2.5m..+3.5m above the swell)
    { model: 'coast_rocks_03.glb', x: 382, z: -122, y: 0.05, scale: [1.52, 1.98, 1.40], yaw: 96 },
    { model: 'coast_rocks_03.glb', x: 404, z: -126, y: -0.35, scale: [1.40, 1.84, 1.30], yaw: 244 },
    { model: 'coast_rocks_03.glb', x: 362, z: -42, y: -0.75, scale: [1.34, 1.72, 1.24], yaw: 212 },
    { model: 'coast_rocks_03.glb', x: 416, z: -18, y: -0.05, scale: [1.50, 1.94, 1.38], yaw: 302 },

    // Far-east outer archipelago
    { model: 'coast_rocks_03.glb', x: 468, z: -124, y: -0.05, scale: [1.52, 1.95, 1.40], yaw: 66 },
    { model: 'coast_rocks_03.glb', x: 506, z: -158, y: -0.45, scale: [1.40, 1.84, 1.28], yaw: 142 },
    { model: 'coast_rocks_03.glb', x: 508, z: -26, y: -0.20, scale: [1.46, 1.90, 1.34], yaw: 268 },
    { model: 'coast_rocks_03.glb', x: 452, z: -28, y: -2.85, scale: [1.32, 1.68, 1.22], yaw: 122 },

    // --- Secondary Towering Monolith Spires (coast_rocks_05.glb: stout emergent & awash outcrops) ---
    { model: 'coast_rocks_05.glb', x: 278, z: -80, y: -2.15, scale: [4.5, 3.8, 4.1], yaw: 34 },
    { model: 'coast_rocks_05.glb', x: 298, z: -98, y: -1.55, scale: [4.4, 4.2, 4.0], yaw: 128 },
    { model: 'coast_rocks_05.glb', x: 304, z: -56, y: -2.55, scale: [4.3, 3.7, 3.9], yaw: 256 },
    { model: 'coast_rocks_05.glb', x: 342, z: -196, y: -1.30, scale: [4.8, 4.4, 4.3], yaw: 72 },
    { model: 'coast_rocks_05.glb', x: 382, z: -162, y: -1.15, scale: [4.6, 4.6, 4.2], yaw: 164 },
    { model: 'coast_rocks_05.glb', x: 432, z: -134, y: -1.80, scale: [4.5, 4.0, 4.1], yaw: 204 },
    { model: 'coast_rocks_05.glb', x: 486, z: -196, y: -1.40, scale: [4.7, 4.3, 4.3], yaw: 58 },
    { model: 'coast_rocks_05.glb', x: 528, z: -134, y: -1.25, scale: [4.6, 4.5, 4.2], yaw: 184 },
    { model: 'coast_rocks_05.glb', x: 534, z: -52, y: -1.55, scale: [4.5, 4.2, 4.1], yaw: 44 },
    { model: 'coast_rocks_05.glb', x: 492, z: 4, y: -1.80, scale: [4.6, 4.1, 4.2], yaw: 266 },
    { model: 'coast_rocks_05.glb', x: 436, z: 38, y: -2.05, scale: [4.4, 3.9, 4.0], yaw: 118 },
    { model: 'coast_rocks_05.glb', x: 344, z: -12, y: -2.25, scale: [4.4, 3.8, 4.0], yaw: 294 },
    { model: 'coast_rocks_05.glb', x: 384, z: -18, y: -4.20, scale: [4.6, 3.6, 4.2], yaw: 22 },
    { model: 'coast_rocks_05.glb', x: 462, z: -98, y: -3.60, scale: [4.5, 3.8, 4.1], yaw: 152 },

    // --- Scattered deep-seated reef boulders (zero skirts, buried flush into the abyssal sand!) ---
    { model: 'boulder_01.glb', x: 266, z: -118, yOffset: -1.25, seatOnSeabed: true, scale: [5.2, 4.2, 4.8], yaw: 62 },
    { model: 'boulder_01.glb', x: 270, z: -38, yOffset: -1.20, seatOnSeabed: true, scale: [4.9, 3.9, 4.5], yaw: 194 },
    { model: 'boulder_01.glb', x: 312, z: -162, yOffset: -1.25, seatOnSeabed: true, scale: [5.4, 4.4, 5.0], yaw: 286 },
    { model: 'boulder_01.glb', x: 356, z: -206, yOffset: -1.30, seatOnSeabed: true, scale: [5.2, 4.2, 4.8], yaw: 18 },
    { model: 'boulder_01.glb', x: 396, z: -196, yOffset: -1.25, seatOnSeabed: true, scale: [5.0, 4.0, 4.6], yaw: 112 },
    { model: 'boulder_01.glb', x: 438, z: -208, yOffset: -1.25, seatOnSeabed: true, scale: [5.2, 4.2, 4.8], yaw: 238 },
    { model: 'boulder_01.glb', x: 492, z: -182, yOffset: -1.28, seatOnSeabed: true, scale: [5.1, 4.1, 4.7], yaw: 318 },
    { model: 'boulder_01.glb', x: 538, z: -162, yOffset: -1.25, seatOnSeabed: true, scale: [4.9, 3.9, 4.5], yaw: 142 },
    { model: 'boulder_01.glb', x: 540, z: -112, yOffset: -1.28, seatOnSeabed: true, scale: [5.3, 4.3, 4.9], yaw: 274 },
    { model: 'boulder_01.glb', x: 536, z: -16, yOffset: -1.25, seatOnSeabed: true, scale: [5.0, 4.0, 4.6], yaw: 28 },
    { model: 'boulder_01.glb', x: 504, z: 32, yOffset: -1.28, seatOnSeabed: true, scale: [5.2, 4.2, 4.8], yaw: 158 },
    { model: 'boulder_01.glb', x: 454, z: 50, yOffset: -1.25, seatOnSeabed: true, scale: [5.0, 4.0, 4.6], yaw: 86 },
    { model: 'boulder_01.glb', x: 374, z: 48, yOffset: -1.25, seatOnSeabed: true, scale: [5.2, 4.2, 4.8], yaw: 226 },
    { model: 'boulder_01.glb', x: 328, z: 22, yOffset: -1.25, seatOnSeabed: true, scale: [4.8, 3.9, 4.4], yaw: 132 },
    { model: 'boulder_01.glb', x: 288, z: 4, yOffset: -1.20, seatOnSeabed: true, scale: [4.7, 3.8, 4.3], yaw: 312 },
    { model: 'boulder_01.glb', x: 344, z: -64, yOffset: -1.30, seatOnSeabed: true, scale: [4.4, 3.6, 4.0], yaw: 64 },
    { model: 'boulder_01.glb', x: 382, z: -84, yOffset: -1.32, seatOnSeabed: true, scale: [4.3, 3.5, 4.0], yaw: 48 },
    { model: 'boulder_01.glb', x: 416, z: -76, yOffset: -1.30, seatOnSeabed: true, scale: [4.5, 3.7, 4.1], yaw: 196 },
    { model: 'boulder_01.glb', x: 452, z: -62, yOffset: -1.30, seatOnSeabed: true, scale: [4.4, 3.6, 4.0], yaw: 92 },
    { model: 'boulder_01.glb', x: 496, z: -112, yOffset: -1.28, seatOnSeabed: true, scale: [4.8, 3.9, 4.4], yaw: 274 },
    { model: 'boulder_01.glb', x: 494, z: -34, yOffset: -1.28, seatOnSeabed: true, scale: [4.6, 3.7, 4.2], yaw: 15 },
    { model: 'boulder_01.glb', x: 368, z: -134, yOffset: -1.30, seatOnSeabed: true, scale: [4.5, 3.6, 4.1], yaw: 146 },

    // Deeply buried pebble patches (no skirt foundation so zero floating pancake rim!)
    { model: 'sand_rocks_small_01.glb', x: 308, z: -82, yOffset: -0.60, seatOnSeabed: true, scale: [2.4, 3.0, 2.2], yaw: 14 },
    { model: 'sand_rocks_small_01.glb', x: 348, z: -92, yOffset: -0.60, seatOnSeabed: true, scale: [2.3, 2.9, 2.1], yaw: 194 },
    { model: 'sand_rocks_small_01.glb', x: 392, z: -80, yOffset: -0.60, seatOnSeabed: true, scale: [2.4, 3.0, 2.2], yaw: 72 },
    { model: 'sand_rocks_small_01.glb', x: 448, z: -88, yOffset: -0.60, seatOnSeabed: true, scale: [2.3, 2.9, 2.1], yaw: 282 },
    { model: 'sand_rocks_small_01.glb', x: 486, z: -94, yOffset: -0.60, seatOnSeabed: true, scale: [2.4, 3.0, 2.2], yaw: 136 },
    { model: 'sand_rocks_small_01.glb', x: 424, z: -146, yOffset: -0.60, seatOnSeabed: true, scale: [2.2, 2.8, 2.0], yaw: 318 },

    // Natural scattered seabed stones carpeting the deep ravines & sprawling reef apron
    { model: 'rock_09.glb', x: 268, z: -64, yOffset: -0.36, seatOnSeabed: true, scale: [30, 42, 28], yaw: 15 },
    { model: 'rock_09.glb', x: 286, z: -120, yOffset: -0.36, seatOnSeabed: true, scale: [28, 38, 26], yaw: 132 },
    { model: 'rock_09.glb', x: 302, z: -72, yOffset: -0.38, seatOnSeabed: true, scale: [32, 44, 30], yaw: 44 },
    { model: 'rock_09.glb', x: 324, z: -96, yOffset: -0.36, seatOnSeabed: true, scale: [26, 36, 24], yaw: 196 },
    { model: 'rock_09.glb', x: 324, z: -58, yOffset: -0.36, seatOnSeabed: true, scale: [28, 38, 26], yaw: 282 },
    { model: 'rock_09.glb', x: 342, z: -116, yOffset: -0.36, seatOnSeabed: true, scale: [26, 36, 24], yaw: 68 },
    { model: 'rock_09.glb', x: 346, z: -48, yOffset: -0.38, seatOnSeabed: true, scale: [34, 46, 31], yaw: 154 },
    { model: 'rock_09.glb', x: 364, z: -72, yOffset: -0.36, seatOnSeabed: true, scale: [28, 40, 26], yaw: 238 },
    { model: 'rock_09.glb', x: 376, z: -96, yOffset: -0.38, seatOnSeabed: true, scale: [32, 44, 29], yaw: 312 },
    { model: 'rock_09.glb', x: 394, z: -40, yOffset: -0.36, seatOnSeabed: true, scale: [29, 40, 27], yaw: 26 },
    { model: 'rock_09.glb', x: 396, z: -96, yOffset: -0.34, seatOnSeabed: true, scale: [26, 36, 24], yaw: 118 },
    { model: 'rock_09.glb', x: 416, z: -118, yOffset: -0.38, seatOnSeabed: true, scale: [33, 44, 30], yaw: 204 },
    { model: 'rock_09.glb', x: 418, z: -42, yOffset: -0.36, seatOnSeabed: true, scale: [28, 38, 26], yaw: 294 },
    { model: 'rock_09.glb', x: 444, z: -108, yOffset: -0.38, seatOnSeabed: true, scale: [32, 44, 29], yaw: 82 },
    { model: 'rock_09.glb', x: 448, z: -48, yOffset: -0.36, seatOnSeabed: true, scale: [30, 42, 28], yaw: 168 },
    { model: 'rock_09.glb', x: 468, z: -148, yOffset: -0.36, seatOnSeabed: true, scale: [28, 38, 26], yaw: 256 },
    { model: 'rock_09.glb', x: 468, z: -40, yOffset: -0.38, seatOnSeabed: true, scale: [31, 42, 28], yaw: 36 },
    { model: 'rock_09.glb', x: 482, z: -46, yOffset: -0.34, seatOnSeabed: true, scale: [26, 36, 24], yaw: 146 },
    { model: 'rock_09.glb', x: 498, z: -92, yOffset: -0.36, seatOnSeabed: true, scale: [28, 38, 26], yaw: 226 },
    { model: 'rock_09.glb', x: 512, z: -128, yOffset: -0.36, seatOnSeabed: true, scale: [27, 36, 25], yaw: 92 },
    { model: 'rock_09.glb', x: 514, z: -56, yOffset: -0.36, seatOnSeabed: true, scale: [28, 38, 26], yaw: 274 },
    { model: 'rock_09.glb', x: 536, z: -80, yOffset: -0.38, seatOnSeabed: true, scale: [32, 42, 29], yaw: 184 },
    { model: 'rock_09.glb', x: 356, z: -166, yOffset: -0.36, seatOnSeabed: true, scale: [29, 38, 26], yaw: 58 },
    { model: 'rock_09.glb', x: 392, z: -176, yOffset: -0.36, seatOnSeabed: true, scale: [26, 36, 24], yaw: 174 },
    { model: 'rock_09.glb', x: 438, z: -162, yOffset: -0.36, seatOnSeabed: true, scale: [30, 40, 28], yaw: 302 },
    { model: 'rock_09.glb', x: 484, z: -148, yOffset: -0.36, seatOnSeabed: true, scale: [28, 38, 26], yaw: 74 },
    { model: 'rock_09.glb', x: 344, z: 36, yOffset: -0.36, seatOnSeabed: true, scale: [28, 38, 26], yaw: 212 },
    { model: 'rock_09.glb', x: 406, z: 12, yOffset: -0.36, seatOnSeabed: true, scale: [27, 36, 25], yaw: 128 },
    { model: 'rock_09.glb', x: 454, z: 4, yOffset: -0.36, seatOnSeabed: true, scale: [30, 40, 28], yaw: 344 },
    { model: 'rock_09.glb', x: 492, z: 22, yOffset: -0.36, seatOnSeabed: true, scale: [29, 38, 26], yaw: 98 },
    { model: 'rock_09.glb', x: 312, z: -148, yOffset: -0.36, seatOnSeabed: true, scale: [28, 38, 26], yaw: 186 },
    { model: 'rock_09.glb', x: 314, z: -4, yOffset: -0.36, seatOnSeabed: true, scale: [26, 36, 24], yaw: 264 },
    { model: 'rock_09.glb', x: 274, z: -144, yOffset: -0.38, seatOnSeabed: true, scale: [32, 42, 29], yaw: 42 },
    { model: 'rock_09.glb', x: 526, z: -178, yOffset: -0.36, seatOnSeabed: true, scale: [28, 38, 26], yaw: 162 }
];

function loadContainer(app, url) {
    return new Promise((resolve, reject) => {
        const asset = new Asset(url, 'container', getCachedAssetFile(url));
        asset.once('load', () => resolve(asset.resource));
        asset.once('error', (err) => reject(new Error(`Failed to load ${url}: ${err}`)));
        app.assets.add(asset);
        app.assets.load(asset);
    });
}

function loadTexture(app, url) {
    return new Promise((resolve, reject) => {
        const existing = app.assets.find(url, 'texture');
        if (existing) {
            if (existing.resource) {
                resolve(existing.resource);
                return;
            }
            existing.once('load', () => resolve(existing.resource));
            existing.once('error', (err) => reject(new Error(`Failed to load ${url}: ${err}`)));
            return;
        }
        const asset = new Asset(url, 'texture', getCachedAssetFile(url));
        asset.once('load', () => {
            const tex = asset.resource;
            tex.addressU = ADDRESS_REPEAT;
            tex.addressV = ADDRESS_REPEAT;
            tex.minFilter = FILTER_LINEAR_MIPMAP_LINEAR;
            tex.magFilter = FILTER_LINEAR;
            tex.anisotropy = Math.min(16, app.graphicsDevice.maxAnisotropy || 8);
            resolve(tex);
        });
        asset.once('error', (err) => reject(new Error(`Failed to load ${url}: ${err}`)));
        app.assets.add(asset);
        app.assets.load(asset);
    });
}

async function createFoundationMaterial(app) {
    const base = './assets/textures/rock_face_03';
    const [diffuseMap, normalMap] = await Promise.all([
        loadTexture(app, `${base}/rock_face_03_diffuse_2k.jpg`),
        loadTexture(app, `${base}/rock_face_03_nor_gl_2k.jpg`)
    ]);
    const mat = new StandardMaterial();
    mat.diffuseMap = diffuseMap;
    mat.normalMap = normalMap;
    mat.bumpiness = 0.96;
    mat.diffuse = new Color(0.84, 0.82, 0.76);
    mat.gloss = 0.16;
    mat.metalness = 0.0;
    mat.useVertexColor = true;
    mat.cull = CULLFACE_NONE;
    mat.update();
    return mat;
}

function collectWorldVertices(inst) {
    inst.syncHierarchy();
    const verts = [];
    const tmp = new Vec3();
    let minY = Infinity;
    let maxY = -Infinity;
    let sumX = 0;
    let sumZ = 0;

    for (const r of inst.findComponents('render')) {
        for (const mi of r.meshInstances) {
            if (mi.material && mi.material.cull !== CULLFACE_NONE) {
                mi.material.cull = CULLFACE_NONE;
                mi.material.update();
            }
            const mesh = mi.mesh;
            const wt = mi.node.getWorldTransform();
            const positions = [];
            let count = 0;
            try {
                count = mesh?.getPositions ? mesh.getPositions(positions) : 0;
            } catch {
                count = 0;
            }
            if (count <= 0 || positions.length < 3) continue;
            const step = Math.max(1, Math.floor(count / 10000));
            for (let i = 0; i < count; i += step) {
                tmp.set(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]);
                wt.transformPoint(tmp, tmp);
                verts.push(tmp.x, tmp.y, tmp.z);
                sumX += tmp.x;
                sumZ += tmp.z;
                if (tmp.y < minY) minY = tmp.y;
                if (tmp.y > maxY) maxY = tmp.y;
            }
        }
    }

    const n = verts.length / 3;
    return {
        verts,
        count: n,
        cx: n > 0 ? sumX / n : 0,
        cz: n > 0 ? sumZ / n : 0,
        minY,
        maxY
    };
}

function smoothCircular(arr, passes = 2) {
    const n = arr.length;
    const tmp = new Float32Array(n);
    for (let p = 0; p < passes; p++) {
        for (let i = 0; i < n; i++) {
            const prev = arr[(i - 1 + n) % n];
            const next = arr[(i + 1) % n];
            tmp[i] = prev * 0.25 + arr[i] * 0.5 + next * 0.25;
        }
        arr.set(tmp);
    }
}

/**
 * Sculpts an elongated, broad, low-slung stratified rocky reef ridge (whale-back submerged shoal
 * with terraced flanks flaring gently into the sandy seabed). Most ridges stay submerged -1m..-6m
 * glowing turquoise under the swell, with only a small handful of low wet rock backs barely
 * breaching +0.35m..+1.65m — unmistakably a sprawling rocky reef rather than pointy mini-mountains!
 */
function buildRockMountain(app, p, mat, seed, wallAnchors) {
    const SECTORS = 48;
    const RINGS = 18;
    const cols = SECTORS + 1;

    const hashA = Math.abs(Math.sin(seed * 12.9898) * 43758.5453) % 1;
    const hashB = Math.abs(Math.sin(seed * 78.233 + 1.7) * 43758.5453) % 1;
    const isEmergentOutcrop = (
        seed === 1 || seed === 3 || seed === 5 ||            // 3 broad outer awash reef backs
        seed === 21 || seed === 26 || seed === 30 ||         // 3 central/east low wet reef crests
        seed === 6 || seed === 10 || seed === 15             // 3 twin-gate shoulder rocks barely peeking out
    );

    let baseR, aspect, peakY;
    if (p.model === 'coast_rocks_01.glb') {
        baseR = 50.0 + (p.scale[0] - 0.84) * 38.0 + hashA * 6.0;
        aspect = 0.44 + hashB * 0.14; // Colossal 110m-135m+ sweeping reef walls!
        peakY = isEmergentOutcrop
            ? 0.55 + hashA * 0.95
            : -2.6 - hashB * 2.6;
    } else if (p.model === 'coast_rocks_03.glb') {
        baseR = 34.0 + (p.scale[0] - 1.30) * 20.0 + hashA * 4.5;
        aspect = 0.50 + hashB * 0.16; // Giant 75m-96m tiered reef ridges!
        peakY = isEmergentOutcrop
            ? 0.45 + hashB * 1.00
            : -2.0 - hashA * 3.6;
    } else {
        // coast_rocks_05.glb: enormous 36m-45m rounded canyon boulder spurs plunging into -48m..-68m trenches
        baseR = 16.5 + (p.scale[0] - 4.2) * 2.2 + hashA * 1.4;
        aspect = 0.62 + hashB * 0.16;
        peakY = isEmergentOutcrop
            ? 0.40 + hashA * 0.82
            : -2.8 - hashB * 4.5;
    }

    const yawRad = ((p.yaw || 0) * Math.PI) / 180.0;
    const cosY = Math.cos(yawRad);
    const sinY = Math.sin(yawRad);
    const peakOffAng = hashA * Math.PI * 2;
    const peakOffR = baseR * (0.08 + hashB * 0.08);
    const peakOffX = Math.cos(peakOffAng) * peakOffR;
    const peakOffZ = Math.sin(peakOffAng) * peakOffR;

    const buryDepth = 2.2;
    const pos = [];
    const uvs = [];
    const colors = [];
    let minY = Infinity;
    let maxY = -Infinity;

    for (let k = 0; k < RINGS; k++) {
        const t = k / (RINGS - 1); // 0 = broad flat-humped reef crest, 1 = wide flared sandy apron
        // Broad whale-back reef profile: wide gently undulating top shelf dropping along terraced flanks
        const taper = k === 0 ? 0.0 : Math.pow(t, 0.56);
        const footFlare = 0.18 * Math.pow(Math.max(0.0, (t - 0.60) / 0.40), 1.65);
        const profile = taper + footFlare;
        // Stepped limestone/basalt reef terraces sloping smoothly into the sand
        const bench = Math.sin(t * Math.PI * 4.0 + seed * 1.1) * 0.042 * Math.sin(t * Math.PI);
        const midEnv = Math.sin(t * Math.PI * 0.94);

        for (let s = 0; s <= SECTORS; s++) {
            const idx = s % SECTORS;
            const ang = (idx / SECTORS) * Math.PI * 2 - Math.PI;
            const cosA = Math.cos(ang);
            const sinA = Math.sin(ang);

            const l1 = Math.sin(ang * 2.0 + seed * 1.4 + t * 0.7);
            const l2 = Math.cos(ang * 3.0 - seed * 2.3 + t * 1.4);
            const l3 = Math.sin(ang * 5.0 + seed * 0.7 - t * 2.0);
            const lobe = 1.0 + (l1 * 0.18 + l2 * 0.13 + l3 * 0.06) * (0.35 + 0.65 * midEnv);

            const rBase = baseR * Math.max(0.0, profile + bench) * lobe;
            const lx = cosA * rBase;
            const lz = sinA * rBase * aspect;
            const rx = lx * cosY - lz * sinY + peakOffX * Math.pow(1.0 - t, 1.35);
            const rz = lx * sinY + lz * cosY + peakOffZ * Math.pow(1.0 - t, 1.35);
            const wx = p.x + rx;
            const wz = p.z + rz;

            const bedY = sampleCoastHeight(wx, wz) - buryDepth;
            // Broad flat-rounded whale-back reef crown (t^2.15) with multi-hump stony crest — ZERO pointy cones!
            const hCurve = Math.pow(t, 2.15);
            const ridgeH = (l1 * 0.78 + l2 * 0.44 + l3 * 0.18) * (1.0 - t * 0.72) * 0.95 * Math.sin(Math.min(1.0, t * 2.4) * Math.PI * 0.5);
            const wy = k === 0
                ? peakY
                : peakY + (bedY - peakY) * hCurve + ridgeH;

            pos.push(wx, wy, wz);
            if (wy < minY) minY = wy;
            if (wy > maxY) maxY = wy;

            uvs.push((wx + wy * 0.25) / 5.8, (wz - wy * 0.25) / 5.8);

            // Darker wet wave-washed slate/basalt near waterline, mossy olive-green algae underwater
            const shade = Math.max(0.56, Math.min(1.0, 0.80 + l2 * 0.12 + l3 * 0.07));
            const wetZone = Math.max(0.0, Math.min(1.0, (1.1 - wy) / 1.5));
            const subMask = Math.max(0.0, Math.min(1.0, (-wy - 0.1) / 3.2));
            const mossMask = Math.max(0.0, Math.min(1.0, (0.55 + 0.45 * Math.sin(ang * 3.0 + seed * 2.1 + t * 2.2)) * (0.4 + 0.6 * t))) * Math.max(subMask, wetZone * 0.65);
            const rCol = shade * (0.82 - wetZone * 0.20 - subMask * 0.10 - mossMask * 0.14);
            const gCol = shade * (0.81 - wetZone * 0.16 - subMask * 0.06 + mossMask * 0.08);
            const bCol = shade * (0.76 - wetZone * 0.14 - subMask * 0.04 - mossMask * 0.12);
            colors.push(rCol, gCol, bCol, 1.0);
        }
    }

    // Two Laplacian smoothing passes over lower/mid rings so reef shelves blend seamlessly
    const tmpPos = new Float32Array(pos.length);
    for (let pass = 0; pass < 2; pass++) {
        tmpPos.set(pos);
        for (let k = 1; k < RINGS - 1; k++) {
            for (let s = 0; s < SECTORS; s++) {
                const sL = (s - 1 + SECTORS) % SECTORS;
                const sR = (s + 1) % SECTORS;
                const iC = (k * cols + s) * 3;
                const iL = (k * cols + sL) * 3;
                const iR = (k * cols + sR) * 3;
                const iU = ((k - 1) * cols + s) * 3;
                const iD = ((k + 1) * cols + s) * 3;
                for (let ch = 0; ch < 3; ch++) {
                    tmpPos[iC + ch] = pos[iC + ch] * 0.44 + (pos[iL + ch] + pos[iR + ch] + pos[iU + ch] + pos[iD + ch]) * 0.14;
                }
            }
            const iFirst = (k * cols) * 3;
            const iLast = (k * cols + SECTORS) * 3;
            tmpPos[iLast] = tmpPos[iFirst];
            tmpPos[iLast + 1] = tmpPos[iFirst + 1];
            tmpPos[iLast + 2] = tmpPos[iFirst + 2];
        }
        for (let i = 0; i < pos.length; i++) pos[i] = tmpPos[i];
    }

    const indices = [];
    for (let k = 0; k < RINGS - 1; k++) {
        for (let s = 0; s < SECTORS; s++) {
            const a = k * cols + s;
            const b = a + 1;
            const c = a + cols;
            const d = c + 1;
            indices.push(a, b, c, b, d, c);
        }
    }

    const normals = calculateNormals(pos, indices);
    for (let k = 0; k < RINGS; k++) {
        const iA = (k * cols) * 3;
        const iB = (k * cols + SECTORS) * 3;
        const nx = normals[iA] + normals[iB];
        const ny = normals[iA + 1] + normals[iB + 1];
        const nz = normals[iA + 2] + normals[iB + 2];
        const nLen = Math.hypot(nx, ny, nz) || 1.0;
        normals[iA] = normals[iB] = nx / nLen;
        normals[iA + 1] = normals[iB + 1] = ny / nLen;
        normals[iA + 2] = normals[iB + 2] = nz / nLen;
    }
    for (let s = 0; s <= SECTORS; s++) {
        const i0 = s * 3;
        normals[i0] = 0;
        normals[i0 + 1] = 1;
        normals[i0 + 2] = 0;
    }

    // Lush coral, sponge, sea fan & kelp encrustation right across broad submerged reef tops and flanks!
    if (wallAnchors) {
        for (let k = 1; k < RINGS - 3; k += 2) {
            for (let s = 0; s < SECTORS; s += 3) {
                const hash = Math.abs(Math.sin((k * 127.1 + s * 311.7 + seed * 74.7)) * 43758.5453) % 1;
                if (hash > 0.60) continue;
                const vIdx = (k * cols + s) * 3;
                const wy = pos[vIdx + 1];
                if (wy > -1.25 || wy < sampleCoastHeight(pos[vIdx], pos[vIdx + 2]) + 0.35) continue;
                const nx = normals[vIdx], ny = normals[vIdx + 1], nz = normals[vIdx + 2];
                const nLen = Math.hypot(nx, ny, nz) || 1.0;
                const uny = ny / nLen;
                if (uny < 0.28) continue;
                wallAnchors.push({
                    x: pos[vIdx],
                    y: wy,
                    z: pos[vIdx + 2],
                    nx: nx / nLen,
                    ny: uny,
                    nz: nz / nLen,
                    seed: hash
                });
            }
        }
    }

    const mesh = new Mesh(app.graphicsDevice);
    mesh.setPositions(pos);
    mesh.setNormals(normals);
    mesh.setUvs(0, uvs);
    mesh.setColors(colors);
    mesh.setIndices(indices);
    mesh.update(PRIMITIVE_TRIANGLES);

    const mi = new MeshInstance(mesh, mat);
    const entity = new Entity(`RockMountain_${p.model}`);
    entity.addComponent('render', {
        meshInstances: [mi],
        castShadows: true,
        receiveShadows: true
    });

    const sampled = {
        verts: pos,
        count: pos.length / 3,
        cx: p.x + peakOffX * 0.15,
        cz: p.z + peakOffZ * 0.15,
        minY,
        maxY
    };
    return { entity, positions: pos, sectors: SECTORS, rings: RINGS, sampled };
}

/**
 * Builds a single watertight solid polar-column rock collision volume directly from the exact
 * GLB vertices and smoothed foundation ring segments. Zero hollow interiors, zero seam leaks.
 */
function buildRockVolume(sampled, foundation) {
    const { verts, count, cx, cz } = sampled;
    if (count < 6) return null;
    const S = 48;
    const isFoundation = Boolean(foundation?.positions);
    const B = isFoundation ? 12 : 1;

    let minY = sampled.minY;
    let maxY = sampled.maxY;
    const fPos = foundation?.positions || null;
    if (fPos) {
        for (let i = 1; i < fPos.length; i += 3) {
            if (fPos[i] < minY) minY = fPos[i];
            if (fPos[i] > maxY) maxY = fPos[i];
        }
    }
    const seabedAtCenter = sampleCoastHeight(cx, cz);
    minY = Math.min(minY, seabedAtCenter - 2.0);
    const span = Math.max(1e-3, maxY - minY);

    const bandRadii = new Float32Array(B * S);
    const sectorTopY = new Float32Array(S).fill(-Infinity);
    let maxR = 0;

    const record = (wx, wy, wz) => {
        const dx = wx - cx;
        const dz = wz - cz;
        const r = Math.hypot(dx, dz);
        if (r > maxR) maxR = r;
        const s = ((Math.floor(((Math.atan2(dz, dx) + Math.PI) / (Math.PI * 2)) * S) % S) + S) % S;
        if (wy > sectorTopY[s]) sectorTopY[s] = wy;
        const b = Math.max(0, Math.min(B - 1, Math.floor(((wy - minY) / span) * B)));
        const idx = b * S + s;
        if (r > bandRadii[idx]) bandRadii[idx] = r;
    };

    for (let i = 0; i < count; i++) {
        record(verts[i * 3], verts[i * 3 + 1], verts[i * 3 + 2]);
    }
    if (fPos) {
        const fCols = foundation.sectors + 1;
        const fRings = foundation.rings;
        for (let k = 0; k < fRings; k++) {
            for (let s = 0; s < foundation.sectors; s++) {
                const i0 = (k * fCols + s) * 3;
                const x0 = fPos[i0], y0 = fPos[i0 + 1], z0 = fPos[i0 + 2];
                record(x0, y0, z0);
                // Interpolate along vertical & horizontal quad edges so large stacks never leave thin slivers
                if (k < fRings - 1) {
                    const iD = ((k + 1) * fCols + s) * 3;
                    const xD = fPos[iD], yD = fPos[iD + 1], zD = fPos[iD + 2];
                    for (const u of [0.25, 0.5, 0.75]) {
                        record(x0 + (xD - x0) * u, y0 + (yD - y0) * u, z0 + (zD - z0) * u);
                    }
                }
                const iR = (k * fCols + s + 1) * 3;
                const xR = fPos[iR], yR = fPos[iR + 1], zR = fPos[iR + 2];
                for (const u of [0.33, 0.67]) {
                    record(x0 + (xR - x0) * u, y0 + (yR - y0) * u, z0 + (zR - z0) * u);
                }
            }
        }
    }

    // Fill any empty angular bins from neighbors so every 360-degree ray hits solid rock wall
    for (let s = 0; s < S; s++) {
        if (Number.isFinite(sectorTopY[s])) continue;
        let l = 1;
        while (l < S && !Number.isFinite(sectorTopY[(s - l + S) % S])) l++;
        let r = 1;
        while (r < S && !Number.isFinite(sectorTopY[(s + r) % S])) r++;
        if (l >= S) { sectorTopY[s] = maxY; continue; }
        const iL = (s - l + S) % S;
        const iR = (s + r) % S;
        const w = l / (l + r);
        sectorTopY[s] = sectorTopY[iL] * (1 - w) + sectorTopY[iR] * w;
    }
    for (let b = 0; b < B; b++) {
        const off = b * S;
        for (let s = 0; s < S; s++) {
            if (bandRadii[off + s] > 0.01) continue;
            let l = 1;
            while (l < S && bandRadii[off + ((s - l + S) % S)] <= 0.01) l++;
            let r = 1;
            while (r < S && bandRadii[off + ((s + r) % S)] <= 0.01) r++;
            if (l >= S) continue;
            const iL = (s - l + S) % S;
            const iR = (s + r) % S;
            const w = l / (l + r);
            bandRadii[off + s] = bandRadii[off + iL] * (1 - w) + bandRadii[off + iR] * w;
        }
    }

    return {
        isRockVolume: true,
        x: cx,
        z: cz,
        minY,
        maxY,
        maxR,
        sectors: S,
        sliceCount: B,
        bandRadii,
        sectorTopY
    };
}

function extractRockColliders(sampled, skirtPositions) {
    const cell = 1.8;
    const seen = new Map();
    const recordPoint = (wx, wy, wz) => {
        const gx = Math.round(wx / cell);
        const gz = Math.round(wz / cell);
        const key = `${gx},${gz}`;
        const prev = seen.get(key);
        if (!prev) {
            seen.set(key, { gx, gz, x: gx * cell, z: gz * cell, maxY: wy });
        } else if (wy > prev.maxY) {
            prev.maxY = wy;
        }
    };

    const { verts, count } = sampled;
    for (let i = 0; i < count; i++) {
        recordPoint(verts[i * 3], verts[i * 3 + 1], verts[i * 3 + 2]);
    }
    if (skirtPositions) {
        const sCount = skirtPositions.length / 3;
        for (let i = 0; i < sCount; i++) {
            recordPoint(skirtPositions[i * 3], skirtPositions[i * 3 + 1], skirtPositions[i * 3 + 2]);
        }
    }

    const rows = new Map();
    for (const c of seen.values()) {
        if (!rows.has(c.gz)) rows.set(c.gz, []);
        rows.get(c.gz).push(c);
    }
    for (const [gz, list] of rows.entries()) {
        list.sort((a, b) => a.gx - b.gx);
        for (let i = 0; i < list.length - 1; i++) {
            const gap = list[i + 1].gx - list[i].gx;
            if (gap > 1 && gap <= 2) {
                const fillMaxY = Math.max(list[i].maxY, list[i + 1].maxY);
                for (let gx = list[i].gx + 1; gx < list[i + 1].gx; gx++) {
                    const key = `${gx},${gz}`;
                    if (!seen.has(key)) {
                        seen.set(key, { gx, gz, x: gx * cell, z: gz * cell, maxY: fillMaxY });
                    }
                }
            }
        }
    }

    const out = [];
    for (const c of seen.values()) {
        const seabed = sampleCoastHeight(c.x, c.z);
        out.push({
            x: c.x,
            z: c.z,
            // Tightened from 0.72 to 0.60 (1.08m): still completely solid on axes (1.8 < 2.16) & diagonals
            // (2.546 - 2.16 = 0.39m < 1.24m swimmer diameter), while keeping 1-person crevices crisp and navigable.
            r: cell * 0.60,
            minY: Math.min(c.maxY - 0.5, seabed - 1.5),
            maxY: c.maxY
        });
    }
    return out;
}

export async function loadCoastRocks(app) {
    // Only load real CC0 seabed boulder/stone models; tall reef mountains use seamless closed-apex tapering geometry
    const uniqueModels = [...new Set(ROCK_PLACEMENTS.filter((p) => p.seatOnSeabed).map((p) => p.model))];
    const resources = new Map();

    const [, foundationMat] = await Promise.all([
        Promise.all(uniqueModels.map(async (name) => {
            const container = await loadContainer(app, `./assets/models/${name}`);
            resources.set(name, container);
        })),
        createFoundationMaterial(app)
    ]);

    const root = new Entity('CoastRocks');
    app.root.addChild(root);
    const colliderMap = new Map();
    const cell = 1.8;
    const foundations = [];
    const wallAnchors = [];
    const emergentPeaks = [];
    const rockVolumes = [];
    const box = new BoundingBox();

    for (let i = 0; i < ROCK_PLACEMENTS.length; i++) {
        const p = ROCK_PLACEMENTS[i];
        let sampled;
        let foundation = null;

        if (p.seatOnSeabed) {
            const container = resources.get(p.model);
            const inst = container.instantiateRenderEntity({
                castShadows: false,
                receiveShadows: true
            });
            const groundY = sampleCoastHeight(p.x, p.z);
            let posY = typeof p.y === 'number' ? p.y : groundY + (p.yOffset ?? 0);
            inst.setPosition(p.x, posY, p.z);
            inst.setEulerAngles(0, p.yaw, 0);
            inst.setLocalScale(p.scale[0], p.scale[1], p.scale[2]);
            root.addChild(inst);

            inst.syncHierarchy();
            let meshMinY = Infinity;
            for (const r of inst.findComponents('render')) {
                for (const mi of r.meshInstances) {
                    if (mi.mesh?.aabb) {
                        box.setFromTransformedAabb(mi.mesh.aabb, mi.node.getWorldTransform());
                        meshMinY = Math.min(meshMinY, box.center.y - box.halfExtents.y);
                    }
                }
            }
            if (Number.isFinite(meshMinY)) {
                posY += (groundY + (p.yOffset ?? 0)) - meshMinY;
                inst.setPosition(p.x, posY, p.z);
            }
            sampled = collectWorldVertices(inst);
            if (p.model === 'boulder_01.glb' && i % 2 === 0 && sampled.maxY < -1.8) {
                wallAnchors.push({ x: sampled.cx, y: sampled.maxY - 0.15, z: sampled.cz, nx: 0, ny: 1, nz: 0, seed: ((i * 0.618) % 1) });
            }
        } else {
            foundation = buildRockMountain(app, p, foundationMat, i + 1, wallAnchors);
            root.addChild(foundation.entity);
            foundations.push(foundation.entity);
            sampled = foundation.sampled;
        }

        if (sampled.maxY > 0.1) {
            emergentPeaks.push({ x: sampled.cx, z: sampled.cz, maxY: sampled.maxY, model: p.model });
        }
        const vol = buildRockVolume(sampled, foundation);
        if (vol) rockVolumes.push(vol);

        for (const c of extractRockColliders(sampled, foundation?.positions)) {
            const key = `${Math.round(c.x / cell)},${Math.round(c.z / cell)}`;
            const prev = colliderMap.get(key);
            if (!prev) {
                colliderMap.set(key, c);
            } else {
                prev.minY = Math.min(prev.minY, c.minY);
                prev.maxY = Math.max(prev.maxY, c.maxY);
            }
        }
    }

    root.rockColliders = [...colliderMap.values()];
    root.rockVolumes = rockVolumes;
    root.foundations = foundations;
    root.wallAnchors = wallAnchors;
    root.emergentPeaks = emergentPeaks;
    root.creviceGates = CREVICE_GATES;
    return root;
}
