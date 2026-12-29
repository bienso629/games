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
 * Curated coastal placements using exclusively the six verbatim CC0 Poly Haven GLB scans.
 * Sea stacks keep their iconic surface silhouettes while receiving sculpted, textured
 * seabed-embedded foundation walls; low stones seat directly onto the reef ocean floor.
 */
export const ROCK_PLACEMENTS = [
    // Completely separate wide rocky reef & sea-stack shoal around (340, -78),
    // across a wide deep ocean channel from the massive sandbar cay at (-110, 108).

    // --- Tier 1: Core sea stacks & broad reef ridge (x: 294..394, z: -108..-50) ---
    { model: 'coast_rocks_01.glb', x: 330, z: -76, y: -1.75, scale: [0.80, 1.55, 0.72], yaw: 24 },
    { model: 'coast_rocks_01.glb', x: 364, z: -88, y: -1.60, scale: [0.70, 1.45, 0.64], yaw: 148 },
    { model: 'coast_rocks_01.glb', x: 302, z: -68, y: -1.90, scale: [0.66, 1.38, 0.60], yaw: 212 },
    { model: 'coast_rocks_01.glb', x: 386, z: -64, y: -1.95, scale: [0.64, 1.32, 0.58], yaw: 86 },

    // Rugged sea stacks curving across the expanded plateau
    { model: 'coast_rocks_03.glb', x: 320, z: -88, y: -1.15, scale: [1.38, 2.30, 1.26], yaw: 32 },
    { model: 'coast_rocks_03.glb', x: 356, z: -66, y: -1.20, scale: [1.32, 2.10, 1.20], yaw: -54 },
    { model: 'coast_rocks_03.glb', x: 344, z: -102, y: -1.35, scale: [1.35, 2.15, 1.22], yaw: 118 },
    { model: 'coast_rocks_03.glb', x: 298, z: -86, y: -1.45, scale: [1.22, 1.92, 1.12], yaw: 176 },
    { model: 'coast_rocks_03.glb', x: 378, z: -96, y: -1.50, scale: [1.28, 2.02, 1.18], yaw: 244 },
    { model: 'coast_rocks_03.glb', x: 340, z: -52, y: -1.45, scale: [1.18, 1.85, 1.10], yaw: 68 },

    // --- Tier 2: Reef outcrops & surf/apron boulders (mix emergent & submerged) ---
    { model: 'coast_rocks_05.glb', x: 314, z: -60, y: -0.85, scale: [3.8, 4.1, 3.5], yaw: 20 },
    { model: 'coast_rocks_05.glb', x: 350, z: -84, y: -0.90, scale: [3.6, 3.8, 3.3], yaw: 128 },
    { model: 'coast_rocks_05.glb', x: 374, z: -74, y: -1.05, scale: [3.9, 3.9, 3.5], yaw: 215 },
    { model: 'coast_rocks_05.glb', x: 288, z: -76, y: -1.30, scale: [3.5, 3.4, 3.2], yaw: 302 },
    { model: 'coast_rocks_05.glb', x: 396, z: -82, y: -1.35, scale: [3.6, 3.3, 3.3], yaw: 74 },
    { model: 'coast_rocks_05.glb', x: 328, z: -112, yOffset: -0.40, seatOnSeabed: true, scale: [3.7, 3.2, 3.4], yaw: 158 },
    { model: 'coast_rocks_05.glb', x: 364, z: -48, yOffset: -0.42, seatOnSeabed: true, scale: [3.4, 2.9, 3.2], yaw: 266 },
    { model: 'coast_rocks_05.glb', x: 304, z: -104, yOffset: -0.45, seatOnSeabed: true, scale: [3.5, 3.0, 3.3], yaw: 44 },

    // Surf boulders & submerged base-apron boulders softening steep rock-to-sand edges
    { model: 'boulder_01.glb', x: 308, z: -80, y: -1.00, scale: [4.8, 4.1, 4.4], yaw: 42 },
    { model: 'boulder_01.glb', x: 334, z: -60, y: -0.95, scale: [4.1, 3.5, 3.8], yaw: 158 },
    { model: 'boulder_01.glb', x: 354, z: -54, y: -1.05, scale: [4.3, 3.6, 4.0], yaw: 274 },
    { model: 'boulder_01.glb', x: 382, z: -88, y: -1.15, scale: [4.6, 3.9, 4.3], yaw: 92 },
    { model: 'boulder_01.glb', x: 286, z: -96, yOffset: -0.52, seatOnSeabed: true, scale: [4.2, 3.4, 3.9], yaw: 122 },
    { model: 'boulder_01.glb', x: 294, z: -52, yOffset: -0.50, seatOnSeabed: true, scale: [3.9, 3.2, 3.7], yaw: 318 },
    { model: 'boulder_01.glb', x: 320, z: -44, yOffset: -0.56, seatOnSeabed: true, scale: [3.8, 3.0, 3.5], yaw: 64 },
    { model: 'boulder_01.glb', x: 360, z: -112, yOffset: -0.54, seatOnSeabed: true, scale: [4.4, 3.5, 4.1], yaw: 204 },
    { model: 'boulder_01.glb', x: 392, z: -54, yOffset: -0.52, seatOnSeabed: true, scale: [4.1, 3.3, 3.8], yaw: 18 },
    { model: 'boulder_01.glb', x: 404, z: -72, yOffset: -0.54, seatOnSeabed: true, scale: [4.3, 3.4, 4.0], yaw: 142 },
    { model: 'boulder_01.glb', x: 400, z: -102, yOffset: -0.56, seatOnSeabed: true, scale: [3.8, 3.1, 3.6], yaw: 286 },
    { model: 'boulder_01.glb', x: 278, z: -68, yOffset: -0.54, seatOnSeabed: true, scale: [3.6, 2.8, 3.4], yaw: 88 },
    { model: 'boulder_01.glb', x: 344, z: -72, yOffset: -0.48, seatOnSeabed: true, scale: [3.2, 2.6, 3.0], yaw: 232 },
    { model: 'boulder_01.glb', x: 316, z: -118, yOffset: -0.54, seatOnSeabed: true, scale: [3.7, 3.0, 3.5], yaw: 52 },

    // --- Tier 3: Small/medium submerged reef clusters (sand_rocks_small_01.glb x 18) ---
    // Keep near-isotropic Y ratios so scanned sand pebbles never stretch into vertical spikes.
    { model: 'sand_rocks_small_01.glb', x: 324, z: -56, yOffset: -0.20, seatOnSeabed: true, scale: [1.8, 2.0, 1.7], yaw: 14 },
    { model: 'sand_rocks_small_01.glb', x: 348, z: -64, yOffset: -0.19, seatOnSeabed: true, scale: [1.7, 1.9, 1.6], yaw: 194 },
    { model: 'sand_rocks_small_01.glb', x: 282, z: -58, yOffset: -0.21, seatOnSeabed: true, scale: [2.0, 2.2, 1.8], yaw: 72 },
    { model: 'sand_rocks_small_01.glb', x: 278, z: -82, yOffset: -0.19, seatOnSeabed: true, scale: [1.6, 1.8, 1.5], yaw: 142 },
    { model: 'sand_rocks_small_01.glb', x: 294, z: -110, yOffset: -0.22, seatOnSeabed: true, scale: [2.1, 2.3, 1.9], yaw: 256 },
    { model: 'sand_rocks_small_01.glb', x: 306, z: -44, yOffset: -0.20, seatOnSeabed: true, scale: [1.9, 2.1, 1.7], yaw: 318 },
    { model: 'sand_rocks_small_01.glb', x: 330, z: -42, yOffset: -0.18, seatOnSeabed: true, scale: [1.5, 1.7, 1.4], yaw: 48 },
    { model: 'sand_rocks_small_01.glb', x: 356, z: -36, yOffset: -0.20, seatOnSeabed: true, scale: [1.8, 2.0, 1.7], yaw: 164 },
    { model: 'sand_rocks_small_01.glb', x: 376, z: -44, yOffset: -0.19, seatOnSeabed: true, scale: [1.7, 1.9, 1.6], yaw: 232 },
    { model: 'sand_rocks_small_01.glb', x: 398, z: -48, yOffset: -0.19, seatOnSeabed: true, scale: [1.6, 1.8, 1.5], yaw: 96 },
    { model: 'sand_rocks_small_01.glb', x: 410, z: -68, yOffset: -0.22, seatOnSeabed: true, scale: [2.2, 2.4, 2.0], yaw: 12 },
    { model: 'sand_rocks_small_01.glb', x: 408, z: -96, yOffset: -0.21, seatOnSeabed: true, scale: [1.9, 2.1, 1.8], yaw: 184 },
    { model: 'sand_rocks_small_01.glb', x: 388, z: -114, yOffset: -0.20, seatOnSeabed: true, scale: [2.0, 2.2, 1.8], yaw: 292 },
    { model: 'sand_rocks_small_01.glb', x: 368, z: -120, yOffset: -0.19, seatOnSeabed: true, scale: [1.7, 1.9, 1.6], yaw: 64 },
    { model: 'sand_rocks_small_01.glb', x: 338, z: -122, yOffset: -0.21, seatOnSeabed: true, scale: [2.0, 2.2, 1.8], yaw: 128 },
    { model: 'sand_rocks_small_01.glb', x: 300, z: -96, yOffset: -0.18, seatOnSeabed: true, scale: [1.4, 1.6, 1.3], yaw: 218 },
    { model: 'sand_rocks_small_01.glb', x: 368, z: -62, yOffset: -0.18, seatOnSeabed: true, scale: [1.5, 1.7, 1.4], yaw: 344 },
    { model: 'sand_rocks_small_01.glb', x: 334, z: -92, yOffset: -0.19, seatOnSeabed: true, scale: [1.6, 1.8, 1.5], yaw: 82 },

    // --- Tier 4: Surrounding seabed stones & rubble (rock_09.glb x 28) ---
    // Raw scan is 0.074x0.033x0.145m, so taller Y ratios & deeper embedding eliminate flat-bottom slits.
    { model: 'rock_09.glb', x: 330, z: -62, yOffset: -0.24, seatOnSeabed: true, scale: [24, 34, 22], yaw: 15 },
    { model: 'rock_09.glb', x: 342, z: -70, yOffset: -0.22, seatOnSeabed: true, scale: [22, 30, 20], yaw: 132 },
    { model: 'rock_09.glb', x: 277, z: -53, yOffset: -0.28, seatOnSeabed: true, scale: [28, 38, 26], yaw: 44 },
    { model: 'rock_09.glb', x: 272, z: -72, yOffset: -0.26, seatOnSeabed: true, scale: [24, 34, 22], yaw: 196 },
    { model: 'rock_09.glb', x: 276, z: -96, yOffset: -0.30, seatOnSeabed: true, scale: [32, 42, 29], yaw: 282 },
    { model: 'rock_09.glb', x: 286, z: -116, yOffset: -0.24, seatOnSeabed: true, scale: [20, 28, 19], yaw: 68 },
    { model: 'rock_09.glb', x: 302, z: -124, yOffset: -0.28, seatOnSeabed: true, scale: [30, 40, 27], yaw: 154 },
    { model: 'rock_09.glb', x: 288, z: -42, yOffset: -0.26, seatOnSeabed: true, scale: [26, 36, 24], yaw: 238 },
    { model: 'rock_09.glb', x: 304, z: -32, yOffset: -0.22, seatOnSeabed: true, scale: [19, 26, 18], yaw: 312 },
    { model: 'rock_09.glb', x: 322, z: -30, yOffset: -0.26, seatOnSeabed: true, scale: [27, 36, 25], yaw: 26 },
    { model: 'rock_09.glb', x: 344, z: -28, yOffset: -0.24, seatOnSeabed: true, scale: [22, 30, 20], yaw: 118 },
    { model: 'rock_09.glb', x: 368, z: -31, yOffset: -0.28, seatOnSeabed: true, scale: [31, 40, 28], yaw: 204 },
    { model: 'rock_09.glb', x: 390, z: -38, yOffset: -0.22, seatOnSeabed: true, scale: [21, 29, 19], yaw: 294 },
    { model: 'rock_09.glb', x: 410, z: -58, yOffset: -0.26, seatOnSeabed: true, scale: [26, 34, 24], yaw: 82 },
    { model: 'rock_09.glb', x: 416, z: -80, yOffset: -0.30, seatOnSeabed: true, scale: [33, 42, 30], yaw: 168 },
    { model: 'rock_09.glb', x: 412, z: -106, yOffset: -0.24, seatOnSeabed: true, scale: [22, 30, 20], yaw: 256 },
    { model: 'rock_09.glb', x: 382, z: -124, yOffset: -0.28, seatOnSeabed: true, scale: [29, 38, 26], yaw: 36 },
    { model: 'rock_09.glb', x: 352, z: -130, yOffset: -0.22, seatOnSeabed: true, scale: [20, 28, 19], yaw: 146 },
    { model: 'rock_09.glb', x: 320, z: -130, yOffset: -0.26, seatOnSeabed: true, scale: [26, 36, 24], yaw: 226 },
    { model: 'rock_09.glb', x: 312, z: -72, yOffset: -0.22, seatOnSeabed: true, scale: [18, 26, 17], yaw: 92 },
    { model: 'rock_09.glb', x: 290, z: -66, yOffset: -0.24, seatOnSeabed: true, scale: [24, 34, 22], yaw: 274 },
    { model: 'rock_09.glb', x: 386, z: -76, yOffset: -0.22, seatOnSeabed: true, scale: [19, 28, 18], yaw: 184 },
    { model: 'rock_09.glb', x: 334, z: -34, yOffset: -0.24, seatOnSeabed: true, scale: [25, 34, 23], yaw: 58 },
    { model: 'rock_09.glb', x: 328, z: -37, yOffset: -0.22, seatOnSeabed: true, scale: [17, 24, 16], yaw: 174 },
    { model: 'rock_09.glb', x: 338, z: -39, yOffset: -0.24, seatOnSeabed: true, scale: [21, 28, 19], yaw: 302 },
    { model: 'rock_09.glb', x: 326, z: -48, yOffset: -0.22, seatOnSeabed: true, scale: [19, 26, 18], yaw: 114 },
    { model: 'rock_09.glb', x: 344, z: -44, yOffset: -0.24, seatOnSeabed: true, scale: [23, 30, 21], yaw: 238 },
    { model: 'rock_09.glb', x: 336, z: -45, yOffset: -0.20, seatOnSeabed: true, scale: [15, 22, 14], yaw: 28 }
];

function loadContainer(app, url) {
    return new Promise((resolve, reject) => {
        const asset = new Asset(url, 'container', { url });
        asset.once('load', () => resolve(asset.resource));
        asset.once('error', (err) => reject(new Error(`Failed to load ${url}: ${err}`)));
        app.assets.add(asset);
        app.assets.load(asset);
    });
}

function loadTexture(app, url) {
    return new Promise((resolve, reject) => {
        const asset = new Asset(url, 'texture', { url });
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
    mat.bumpiness = 1.05;
    mat.diffuse = new Color(0.68, 0.72, 0.69);
    mat.gloss = 0.22;
    mat.metalness = 0.0;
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

function buildRockFoundation(app, sampled, placement, mat, seed) {
    const { verts, count, cx, cz, minY, maxY } = sampled;
    if (count < 12) return null;

    const isLow = Boolean(placement.seatOnSeabed);
    const SECTORS = isLow ? 24 : 64;
    const RINGS = isLow ? 3 : 5;
    const maxR = new Float32Array(SECTORS);
    const outerTopY = new Float32Array(SECTORS).fill(-Infinity);
    const rimY = new Float32Array(SECTORS).fill(Infinity);
    const populated = new Uint8Array(SECTORS);

    for (let i = 0; i < count; i++) {
        const dx = verts[i * 3] - cx;
        const dz = verts[i * 3 + 2] - cz;
        const r = Math.hypot(dx, dz);
        const s = Math.floor(((Math.atan2(dz, dx) + Math.PI) / (Math.PI * 2)) * SECTORS) % SECTORS;
        populated[s] = 1;
        if (r > maxR[s]) maxR[s] = r;
    }

    for (let i = 0; i < count; i++) {
        const dx = verts[i * 3] - cx;
        const vy = verts[i * 3 + 1];
        const dz = verts[i * 3 + 2] - cz;
        const r = Math.hypot(dx, dz);
        const s = Math.floor(((Math.atan2(dz, dx) + Math.PI) / (Math.PI * 2)) * SECTORS) % SECTORS;
        if (r >= maxR[s] * 0.86) {
            if (vy < rimY[s]) rimY[s] = vy;
            if (vy > outerTopY[s]) outerTopY[s] = vy;
        }
    }

    // Fill any empty angular sectors (e.g. crescent-shaped scans) by circular interpolation.
    for (let s = 0; s < SECTORS; s++) {
        if (populated[s] && Number.isFinite(rimY[s])) continue;
        let l = 1;
        while (l < SECTORS && (!populated[(s - l + SECTORS) % SECTORS] || !Number.isFinite(rimY[(s - l + SECTORS) % SECTORS]))) l++;
        let r = 1;
        while (r < SECTORS && (!populated[(s + r) % SECTORS] || !Number.isFinite(rimY[(s + r) % SECTORS]))) r++;
        if (l >= SECTORS) {
            maxR[s] = 1.0;
            rimY[s] = minY;
            outerTopY[s] = maxY;
            continue;
        }
        const iL = (s - l + SECTORS) % SECTORS;
        const iR = (s + r) % SECTORS;
        const w = l / (l + r);
        maxR[s] = maxR[iL] * (1 - w) + maxR[iR] * w;
        rimY[s] = rimY[iL] * (1 - w) + rimY[iR] * w;
        outerTopY[s] = outerTopY[iL] * (1 - w) + outerTopY[iR] * w;
    }

    smoothCircular(maxR, 2);
    smoothCircular(rimY, 2);
    smoothCircular(outerTopY, 2);

    const cols = SECTORS + 1; // Duplicate wrap seam column for seamless UV tiling.
    const pos = [];
    const uvs = [];
    const arcLen = new Float32Array(cols);
    let totalArc = 0;
    for (let s = 0; s < SECTORS; s++) {
        const a0 = (s / SECTORS) * Math.PI * 2 - Math.PI;
        const a1 = ((s + 1) / SECTORS) * Math.PI * 2 - Math.PI;
        const sNext = (s + 1) % SECTORS;
        const x0 = cx + Math.cos(a0) * maxR[s];
        const z0 = cz + Math.sin(a0) * maxR[s];
        const x1 = cx + Math.cos(a1) * maxR[sNext];
        const z1 = cz + Math.sin(a1) * maxR[sNext];
        arcLen[s] = totalArc;
        totalArc += Math.hypot(x1 - x0, z1 - z0);
    }
    arcLen[SECTORS] = totalArc;
    const uTiles = Math.max(2, Math.round(totalArc / 5.5));
    const buryDepth = isLow ? 0.95 : 1.85;

    for (let k = 0; k < RINGS; k++) {
        const t = k / (RINGS - 1);
        // Low seabed stones tuck their skirt inward so no pancake pedestal rim protrudes;
        // tall sea stacks hug the outer lip and flare gently into the sandy seabed.
        const flare = isLow
            ? (0.89 + 0.08 * t)
            : (0.988 + 0.08 * t + 0.24 * t * t);

        for (let s = 0; s <= SECTORS; s++) {
            const idx = s % SECTORS;
            const ang = (idx / SECTORS) * Math.PI * 2 - Math.PI;
            const cosA = Math.cos(ang);
            const sinA = Math.sin(ang);

            const baseR = maxR[idx];
            // Organic strata ridges on submerged rock faces so walls read as rugged natural cliffs.
            const midEnv = Math.sin(t * Math.PI);
            const ridge = midEnv * Math.min(0.45, baseR * 0.055) * (
                Math.sin(ang * 7.0 + seed * 1.7 + t * 2.4) * 0.55
                + Math.sin(ang * 13.0 - seed * 2.3 + t * 5.2) * 0.30
                + Math.sin(ang * 23.0 + seed * 0.9 - t * 8.1) * 0.15
            );
            const rWorld = Math.max(0.15, baseR * flare + ridge);
            const wx = cx + cosA * rWorld;
            const wz = cz + sinA * rWorld;

            const topAnchor = Math.min(outerTopY[idx] - 0.02, rimY[idx] + (isLow ? Math.min(0.28, (maxY - minY) * 0.45) : 0.05));
            const footX = cx + cosA * Math.max(0.15, baseR * (isLow ? 0.97 : 1.31));
            const footZ = cz + sinA * Math.max(0.15, baseR * (isLow ? 0.97 : 1.31));
            const botAnchor = Math.min(topAnchor - 0.25, sampleCoastHeight(footX, footZ) - buryDepth);
            const wy = topAnchor + (botAnchor - topAnchor) * t;

            pos.push(wx, wy, wz);
            uvs.push((arcLen[s] / Math.max(totalArc, 1e-3)) * uTiles, -wy / 5.2);
        }
    }

    const indices = [];
    for (let k = 0; k < RINGS - 1; k++) {
        for (let s = 0; s < SECTORS; s++) {
            const a = k * cols + s;
            const b = a + 1;
            const c = a + cols;
            const d = c + 1;
            indices.push(a, c, b, b, c, d);
        }
    }

    const normals = calculateNormals(pos, indices);
    const mesh = new Mesh(app.graphicsDevice);
    mesh.setPositions(pos);
    mesh.setNormals(normals);
    mesh.setUvs(0, uvs);
    mesh.setIndices(indices);
    mesh.update(PRIMITIVE_TRIANGLES);

    const mi = new MeshInstance(mesh, mat);
    const entity = new Entity(`RockFoundation_${placement.model}`);
    entity.addComponent('render', {
        meshInstances: [mi],
        castShadows: !isLow,
        receiveShadows: true
    });
    return { entity, positions: pos };
}

function extractRockColliders(sampled, skirtPositions) {
    const cell = 1.6;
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

    // Close tiny 1-2 cell seams in steep undersides so swimmers cannot slip between wall samples.
    const rows = new Map();
    for (const c of seen.values()) {
        if (!rows.has(c.gz)) rows.set(c.gz, []);
        rows.get(c.gz).push(c);
    }
    for (const [gz, list] of rows.entries()) {
        list.sort((a, b) => a.gx - b.gx);
        for (let i = 0; i < list.length - 1; i++) {
            const gap = list[i + 1].gx - list[i].gx;
            if (gap > 1 && gap <= 3) {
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
            // Overlapping cell radius (sqrt(2)*cell = 2.26m < 2*1.248m = 2.496m) guarantees zero corner gaps.
            r: cell * 0.78,
            minY: Math.min(c.maxY - 0.5, seabed - 1.5),
            maxY: c.maxY
        });
    }
    return out;
}

export async function loadCoastRocks(app) {
    const uniqueModels = [...new Set(ROCK_PLACEMENTS.map((p) => p.model))];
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
    const cell = 1.6;
    const foundations = [];
    const box = new BoundingBox();

    for (let i = 0; i < ROCK_PLACEMENTS.length; i++) {
        const p = ROCK_PLACEMENTS[i];
        const container = resources.get(p.model);
        const inst = container.instantiateRenderEntity({
            castShadows: !p.seatOnSeabed,
            receiveShadows: true
        });
        const groundY = sampleCoastHeight(p.x, p.z);
        let posY = typeof p.y === 'number' ? p.y : groundY + (p.yOffset ?? 0);

        inst.setPosition(p.x, posY, p.z);
        inst.setEulerAngles(0, p.yaw, 0);
        inst.setLocalScale(p.scale[0], p.scale[1], p.scale[2]);
        root.addChild(inst);

        // Seat low seabed stones flush into the sandy reef floor using actual transformed mesh bounds.
        if (p.seatOnSeabed) {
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
        }

        const sampled = collectWorldVertices(inst);
        const foundation = buildRockFoundation(app, sampled, p, foundationMat, i + 1);
        if (foundation) {
            root.addChild(foundation.entity);
            foundations.push(foundation.entity);
        }
        // Deduplicate overlapping rock/foundation grid cells globally with identical solid coverage.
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
    root.foundations = foundations;
    return root;
}
