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
    // Completely separate rocky reef & sea-stack shoal around (340, -78),
    // across a wide deep ocean channel from the massive sandbar cay at (-110, 108).
    { model: 'coast_rocks_01.glb', x: 332, z: -74, y: -1.75, scale: [0.76, 1.45, 0.68], yaw: 24 },
    { model: 'coast_rocks_01.glb', x: 362, z: -88, y: -1.55, scale: [0.64, 1.35, 0.58], yaw: 148 },

    // Rugged sea stacks rising out of the separate reef shoal
    { model: 'coast_rocks_03.glb', x: 326, z: -80, y: -1.1, scale: [1.35, 2.25, 1.25], yaw: 32 },
    { model: 'coast_rocks_03.glb', x: 358, z: -68, y: -1.2, scale: [1.25, 2.0, 1.15], yaw: -54 },
    { model: 'coast_rocks_03.glb', x: 344, z: -96, y: -1.3, scale: [1.3, 2.1, 1.2], yaw: 118 },

    // Reef outcrops clustered strictly on the rocky shoal
    { model: 'coast_rocks_05.glb', x: 318, z: -64, y: -0.8, scale: [3.6, 4.0, 3.3], yaw: 20 },
    { model: 'coast_rocks_05.glb', x: 350, z: -82, y: -0.9, scale: [3.4, 3.7, 3.2], yaw: 128 },
    { model: 'coast_rocks_05.glb', x: 368, z: -74, y: -1.0, scale: [3.5, 3.8, 3.2], yaw: 215 },

    // Surf boulders around the rocky shoal perimeter
    { model: 'boulder_01.glb', x: 314, z: -84, y: -0.95, scale: [4.6, 4.0, 4.3], yaw: 42 },
    { model: 'boulder_01.glb', x: 338, z: -60, y: -0.9, scale: [3.9, 3.4, 3.7], yaw: 158 },
    { model: 'boulder_01.glb', x: 354, z: -58, y: -1.0, scale: [4.1, 3.5, 3.8], yaw: 274 },
    { model: 'boulder_01.glb', x: 372, z: -86, y: -1.05, scale: [4.4, 3.8, 4.2], yaw: 92 },

    // Low reef rock clusters seated directly onto the sandy seabed
    { model: 'sand_rocks_small_01.glb', x: 324, z: -58, yOffset: -0.14, seatOnSeabed: true, scale: [2.5, 2.4, 2.3], yaw: 14 },
    { model: 'sand_rocks_small_01.glb', x: 348, z: -66, yOffset: -0.14, seatOnSeabed: true, scale: [2.4, 2.3, 2.2], yaw: 194 },

    // Scattered stones seated directly on the reef ocean floor
    { model: 'rock_09.glb', x: 330, z: -62, yOffset: -0.06, seatOnSeabed: true, scale: [16, 14, 15], yaw: 15 },
    { model: 'rock_09.glb', x: 342, z: -70, yOffset: -0.06, seatOnSeabed: true, scale: [15, 13, 14], yaw: 132 }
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

    const SECTORS = 64;
    const RINGS = 5;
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
    const isLow = Boolean(placement.seatOnSeabed);
    const buryDepth = isLow ? 0.95 : 1.85;

    for (let k = 0; k < RINGS; k++) {
        const t = k / (RINGS - 1);
        // Hug right along the outer rim lip at t=0 (eliminating overhanging thin eaves),
        // then flare outward naturally as the foundation plunges into the sandy seabed.
        const flare = isLow
            ? (0.985 + 0.19 * t)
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

            const topAnchor = Math.min(outerTopY[idx] - 0.04, rimY[idx] + 0.05);
            const footX = cx + cosA * Math.max(0.15, baseR * (isLow ? 1.18 : 1.31));
            const footZ = cz + sinA * Math.max(0.15, baseR * (isLow ? 1.18 : 1.31));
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
        castShadows: true,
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
    const colliders = [];
    const foundations = [];
    const box = new BoundingBox();

    for (let i = 0; i < ROCK_PLACEMENTS.length; i++) {
        const p = ROCK_PLACEMENTS[i];
        const container = resources.get(p.model);
        const inst = container.instantiateRenderEntity({
            castShadows: true,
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
        for (const c of extractRockColliders(sampled, foundation?.positions)) {
            colliders.push(c);
        }
    }

    root.rockColliders = colliders;
    root.foundations = foundations;
    return root;
}
