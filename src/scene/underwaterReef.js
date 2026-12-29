import {
    ADDRESS_REPEAT,
    Asset,
    BLEND_ADDITIVE,
    BLEND_NORMAL,
    BUFFER_DYNAMIC,
    BoundingBox,
    CULLFACE_BACK,
    CULLFACE_NONE,
    Entity,
    FILTER_LINEAR,
    FILTER_LINEAR_MIPMAP_LINEAR,
    Mesh,
    MeshInstance,
    PRIMITIVE_TRIANGLES,
    SEMANTIC_ATTR8,
    SEMANTIC_ATTR9,
    SEMANTIC_ATTR10,
    SEMANTIC_COLOR,
    SEMANTIC_NORMAL,
    SEMANTIC_POSITION,
    SEMANTIC_TEXCOORD0,
    ShaderMaterial,
    TYPE_FLOAT32,
    Vec3,
    VertexBuffer,
    VertexFormat,
    calculateNormals
} from 'playcanvas';
import { sampleCoastHeight } from './terrain.js';

function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
        a |= 0;
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function hash2i(ix, iz, salt) {
    let h = Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(salt, 1442695041);
    h = (h ^ (h >>> 13)) | 0;
    h = Math.imul(h, 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function clamp01(v) {
    return Math.max(0.0, Math.min(1.0, v));
}

function smoothstep(e0, e1, x) {
    const t = clamp01((x - e0) / (e1 - e0));
    return t * t * (3.0 - 2.0 * t);
}

/**
 * Computes unified underwater abyss/fog color matching terrain.js, shaders.js,
 * atmosphereGpu.js, and PlayCanvas app.scene.fog so every object dissolves seamlessly.
 */
export function computeUnderwaterFogColor(uwDepth, storm, lightningFlash, sunY, sunColor) {
    const tSun = clamp01((sunY + 0.14) / 0.38);
    const uwSun = 0.14 + 0.86 * (tSun * tSun * (3.0 - 2.0 * tSun));
    const deepT = clamp01((uwDepth - 8.0) / 24.0);
    const depthLight = Math.exp(-Math.max(0.0, uwDepth - 8.0) * 0.042);
    const hR = 0.026 + (0.004 - 0.026) * deepT;
    const hG = 0.275 + (0.056 - 0.275) * deepT;
    const hB = 0.390 + (0.155 - 0.390) * deepT;
    const sR = hR * uwSun * depthLight * (0.45 + 0.55 * sunColor[0]);
    const sG = hG * uwSun * depthLight * (0.45 + 0.55 * sunColor[1]);
    const sB = hB * uwSun * depthLight * (0.45 + 0.55 * sunColor[2]);
    const stR = 0.006 + 0.028 * lightningFlash;
    const stG = 0.018 + 0.056 * lightningFlash;
    const stB = 0.028 + 0.084 * lightningFlash;
    return [
        sR * (1.0 - storm) + stR * storm,
        sG * (1.0 - storm) + stG * storm,
        sB * (1.0 - storm) + stB * storm
    ];
}

export function computeUnderwaterFogDensity(uwDepth, storm) {
    const deepT = clamp01((uwDepth - 8.0) / 24.0);
    const sunnyDens = 0.036 + 0.089 * deepT;
    const stormDens = 0.195;
    return sunnyDens * (1.0 - storm) + stormDens * storm;
}

export function sampleReefWallHeight(x, z) {
    return sampleCoastHeight(x, z);
}

// Push coral reefs far offshore into deeper ocean so sandy shallows & lagoon stay pristine and clean.
const DEEP_REEF_START = -9.8;
const DEEP_REEF_FULL = -11.8;
const WORLD_LIMIT = 1200.0;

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

class MeshBuilder {
    constructor() {
        this.pos = [];
        this.uv = [];
        this.col = [];
        this.idx = [];
        this.tint = null;
        this.xform = null;
        this.skipSubBase = false;
    }

    pushVert(x, y, z, u, v, r, g, b, growthRim = 0.0) {
        const i = this.pos.length / 3;
        if (this.xform) {
            const p = this.xform(x, y, z);
            this.pos.push(p[0], p[1], p[2]);
        } else {
            this.pos.push(x, y, z);
        }
        this.uv.push(u, v);
        // color.a carries coral growth-rim / bright tip factor (or boulder moss factor when uv.x < 0.08).
        if (this.tint) {
            this.col.push(r * this.tint[0], g * this.tint[1], b * this.tint[2], growthRim);
        } else {
            this.col.push(r, g, b, growthRim);
        }
        return i;
    }

    pushTri(a, b, c) {
        this.idx.push(a, b, c);
    }

    toMesh(device) {
        const positions = new Float32Array(this.pos);
        const uvs = new Float32Array(this.uv);
        const colors = new Float32Array(this.col);
        const indices = new Uint32Array(this.idx);
        const normals = new Float32Array(calculateNormals(positions, indices));

        const mesh = new Mesh(device);
        mesh.setPositions(positions);
        mesh.setNormals(normals);
        mesh.setUvs(0, uvs);
        mesh.setColors(colors);
        mesh.setIndices(indices);
        mesh.update();
        mesh.aabb = new BoundingBox(new Vec3(0, -10, 0), new Vec3(700, 40, 700));
        return mesh;
    }
}

/**
 * Low coralline-encrusted limestone substrate cushion sitting underneath coral beds & sand.
 */
function appendSubBaseMound(mb, rx, ry, rz, rng) {
    if (mb.skipSubBase) return;
    const segU = 14;
    const segV = 7;
    const p1 = rng() * Math.PI * 2;
    const p2 = rng() * Math.PI * 2;
    const p3 = rng() * Math.PI * 2;
    const rings = [];

    for (let v = 0; v <= segV; v++) {
        const phi = (v / segV) * Math.PI * 0.66;
        const sinP = Math.sin(phi);
        const cosP = Math.cos(phi);
        const ring = [];
        for (let u = 0; u <= segU; u++) {
            const theta = (u / segU) * Math.PI * 2;
            const n = 1.0
                + 0.16 * Math.sin(theta * 3.0 + p1) * Math.sin(phi * 2.2 + p2)
                + 0.11 * Math.cos(theta * 5.0 - p3) * sinP;
            const lx = Math.cos(theta) * sinP * rx * n;
            const lz = Math.sin(theta) * sinP * rz * n;
            // Broad flattened cushion buried well beneath y=0 so rock serves strictly as reef base substrate.
            const ly = (cosP * 0.72 - 0.34) * ry * (0.94 + 0.10 * Math.sin(theta * 2.0 + p2));
            const ao = 0.56 + 0.44 * smoothstep(-0.25, 0.72, cosP);
            ring.push(mb.pushVert(lx, ly, lz, 0.0, 0.0, ao, ao, ao, 0.0));
        }
        rings.push(ring);
    }
    for (let v = 0; v < segV; v++) {
        for (let u = 0; u < segU; u++) {
            const a = rings[v][u], b = rings[v][u + 1], c = rings[v + 1][u], d = rings[v + 1][u + 1];
            mb.pushTri(a, b, d);
            mb.pushTri(a, d, c);
        }
    }
}

/**
 * Photorealistic scalloped Acropora table plate with ruffled porous growth margin (rimMask in vertex_color.a)
 * and sturdy outward-facing stalk plunging deep into the seabed/substrate below.
 */
function appendScallopedPlate(mb, cx, cy, cz, radius, thickness, tiltX, tiltZ, rng, stalkDepth = 1.15) {
    const segU = 22;
    const ringsN = 4;
    const p1 = rng() * Math.PI * 2;
    const p2 = rng() * Math.PI * 2;
    const cosX = Math.cos(tiltX), sinX = Math.sin(tiltX);
    const cosZ = Math.cos(tiltZ), sinZ = Math.sin(tiltZ);
    const xform = (lx, ly, lz) => {
        const y1 = ly * cosX - lz * sinX;
        const z1 = ly * sinX + lz * cosX;
        return [cx + lx * cosZ - y1 * sinZ, cy + lx * sinZ + y1 * cosZ, cz + z1];
    };

    const topRings = [], botRings = [];
    for (let rIdx = 0; rIdx <= ringsN; rIdx++) {
        const tr = rIdx / ringsN;
        const tR = [], bR = [];
        for (let u = 0; u <= segU; u++) {
            const theta = (u / segU) * Math.PI * 2;
            // Irregular organic scalloped perimeter (matches screenshot_1798520798664.png & 1798520863511.png!)
            const macroLobe = 0.14 * Math.sin(theta * 3.0 + p1) + 0.11 * Math.cos(theta * 6.0 + p2);
            const microScallop = 0.065 * Math.sin(theta * 11.0 - p1 * 0.7) + 0.03 * Math.cos(theta * 17.0 + p2);
            const wave = macroLobe + microScallop;
            const rad = radius * tr * (1.0 + wave * Math.pow(tr, 0.85));
            const cup = tr * tr * radius * 0.15 + macroLobe * radius * 0.14 * tr;
            const th = thickness * (1.0 - tr * 0.42);
            const [tx, ty, tz] = xform(Math.cos(theta) * rad, cup + th * 0.5, Math.sin(theta) * rad);
            const [bx, by, bz] = xform(Math.cos(theta) * rad, cup - th * 0.5, Math.sin(theta) * rad);
            // Dark rich center transitioning sharply into a thin crisp ivory-cream outer growth lip.
            const rimMask = smoothstep(0.82, 1.0, tr);
            const centerAO = 0.62 + 0.38 * smoothstep(0.0, 0.78, tr);
            tR.push(mb.pushVert(tx, ty, tz, 0.28, 0.0, centerAO, centerAO * 0.98, centerAO * 0.95, rimMask));
            bR.push(mb.pushVert(bx, by, bz, 0.28, 0.0, centerAO * 0.34, centerAO * 0.36, centerAO * 0.38, rimMask * 0.82));
        }
        topRings.push(tR);
        botRings.push(bR);
    }

    for (let rIdx = 0; rIdx < ringsN; rIdx++) {
        for (let u = 0; u < segU; u++) {
            mb.pushTri(topRings[rIdx][u], topRings[rIdx][u + 1], topRings[rIdx + 1][u + 1]);
            mb.pushTri(topRings[rIdx][u], topRings[rIdx + 1][u + 1], topRings[rIdx + 1][u]);
            mb.pushTri(botRings[rIdx][u], botRings[rIdx + 1][u + 1], botRings[rIdx][u + 1]);
            mb.pushTri(botRings[rIdx][u], botRings[rIdx + 1][u], botRings[rIdx + 1][u + 1]);
        }
    }
    for (let u = 0; u < segU; u++) {
        const a = topRings[ringsN][u], b = topRings[ringsN][u + 1], c = botRings[ringsN][u], d = botRings[ringsN][u + 1];
        mb.pushTri(a, b, d);
        mb.pushTri(a, d, c);
    }

    if (stalkDepth > 0.01) {
        const stalkR = radius * 0.42;
        const sTop = [], sBot = [];
        for (let u = 0; u <= 7; u++) {
            const th = (u / 7) * Math.PI * 2;
            const [x0, y0, z0] = xform(Math.cos(th) * stalkR, -thickness * 0.25, Math.sin(th) * stalkR);
            sTop.push(mb.pushVert(x0, y0, z0, 0.28, 0.0, 0.42, 0.42, 0.40, 0.0));
            sBot.push(mb.pushVert(x0, y0 - stalkDepth, z0, 0.28, 0.0, 0.28, 0.28, 0.28, 0.0));
        }
        for (let u = 0; u < 7; u++) {
            mb.pushTri(sTop[u], sBot[u + 1], sTop[u + 1]);
            mb.pushTri(sTop[u], sBot[u], sBot[u + 1]);
        }
    }
}

/**
 * Multi-tier overlapping Acropora table terrace colony (matches screenshot_1798520798664.png!).
 * Four cascading scalloped plates rise over a subtle calcareous holdfast pedestal.
 */
function appendTableStackColony(mb, rng) {
    appendSubBaseMound(mb, 0.82, 0.56, 0.78, rng);
    appendScallopedPlate(mb, 0.0, 0.34, 0.0, 1.42, 0.14, 0.05, -0.04, rng, 0.88);
    appendScallopedPlate(mb, 0.58, 0.56, 0.34, 1.08, 0.13, -0.05, 0.06, rng, 0.88);
    appendScallopedPlate(mb, -0.54, 0.72, -0.24, 0.96, 0.12, 0.06, -0.06, rng, 0.96);
    appendScallopedPlate(mb, 0.10, 0.92, -0.12, 0.76, 0.11, -0.04, -0.05, rng, 0.72);
}

function appendTubeSegment(mb, points, radii, sides, baseLum, tipLum, rimTip, swayScale, uvTag = 0.28) {
    const tmpT = new Vec3();
    const tmpN = new Vec3();
    const tmpB = new Vec3();
    const refUp = new Vec3(0, 1, 0);
    const refAlt = new Vec3(1, 0, 0);
    const rings = [];

    for (let k = 0; k < points.length; k++) {
        const tk = k / Math.max(1, points.length - 1);
        const p = points[k];
        const prev = points[Math.max(0, k - 1)];
        const next = points[Math.min(points.length - 1, k + 1)];
        tmpT.set(next[0] - prev[0], next[1] - prev[1], next[2] - prev[2]).normalize();
        const ref = Math.abs(tmpT.y) > 0.92 ? refAlt : refUp;
        tmpN.cross(tmpT, ref).normalize();
        tmpB.cross(tmpT, tmpN).normalize();
        const rad = radii[k];
        const lum = baseLum + (tipLum - baseLum) * smoothstep(0.05, 0.92, tk);
        const growth = rimTip * smoothstep(0.76, 1.0, tk);
        const sway = swayScale * tk * tk;
        const ring = [];
        for (let s = 0; s <= sides; s++) {
            const ang = (s / sides) * Math.PI * 2;
            const ca = Math.cos(ang), sa = Math.sin(ang);
            ring.push(mb.pushVert(
                p[0] + (tmpN.x * ca + tmpB.x * sa) * rad,
                p[1] + (tmpN.y * ca + tmpB.y * sa) * rad,
                p[2] + (tmpN.z * ca + tmpB.z * sa) * rad,
                uvTag, sway, lum, lum * 0.98, lum * 0.96, growth
            ));
        }
        rings.push(ring);
    }
    for (let k = 0; k < rings.length - 1; k++) {
        for (let s = 0; s < sides; s++) {
            const a = rings[k][s], b = rings[k][s + 1], c = rings[k + 1][s], d = rings[k + 1][s + 1];
            mb.pushTri(a, c, d);
            mb.pushTri(a, d, b);
        }
    }
    const lastP = points[points.length - 1];
    const prevP = points[Math.max(0, points.length - 2)];
    tmpT.set(lastP[0] - prevP[0], lastP[1] - prevP[1], lastP[2] - prevP[2]).normalize();
    const tipR = Math.max(0.010, radii[radii.length - 1]);
    const tipV = mb.pushVert(
        lastP[0] + tmpT.x * tipR * 0.95,
        lastP[1] + tmpT.y * tipR * 0.95,
        lastP[2] + tmpT.z * tipR * 0.95,
        uvTag, swayScale, tipLum * 1.05, tipLum * 1.03, tipLum * 1.00, rimTip
    );
    const lastRing = rings[rings.length - 1];
    for (let s = 0; s < sides; s++) {
        mb.pushTri(lastRing[s], tipV, lastRing[s + 1]);
    }
}

/**
 * Dense digitate Acropora humilis / Pocillopora cluster with bright cream-white growth tips
 * matching screenshot_1798520863511.png.
 */
function appendDigitCluster(mb, scale, rng) {
    appendSubBaseMound(mb, 0.56 * scale, 0.34 * scale, 0.52 * scale, rng);
    const digits = 22;
    for (let i = 0; i < digits; i++) {
        const ringT = i < 6 ? 0.25 : (i < 14 ? 0.58 : 0.88);
        const theta = (i * 2.39996) + (rng() - 0.5) * 0.32;
        const radOff = ringT * 0.44 * scale;
        const phi = ringT * 0.62 + (rng() - 0.5) * 0.14;
        const sinP = Math.sin(phi), cosP = Math.cos(phi);
        const len = (0.44 + (1.0 - ringT * 0.35) * 0.26 + rng() * 0.14) * scale;
        const dx = Math.cos(theta) * sinP;
        const dy = cosP;
        const dz = Math.sin(theta) * sinP;
        const bx = Math.cos(theta) * radOff;
        const bz = Math.sin(theta) * radOff;
        const pts = [
            [bx, -0.10 * scale, bz],
            [bx + dx * len * 0.48, dy * len * 0.54, bz + dz * len * 0.48],
            [bx + dx * len * 0.84, dy * len * 0.96, bz + dz * len * 0.84]
        ];
        const r0 = (0.072 + rng() * 0.020) * scale;
        appendTubeSegment(mb, pts, [r0 * 0.95, r0 * 1.05, r0 * 0.78], 5, 0.36, 0.95, 1.0, 0.0, 0.28);
    }
}

/**
 * Dense interlocking branching staghorn thicket with delicate crooked forked antlers & pale tips
 * matching screenshot_1798520798664.png.
 */
function appendStaghornThicket(mb, scale, rng) {
    const stems = 9;
    for (let i = 0; i < stems; i++) {
        const ang = (i / stems) * Math.PI * 2 + (rng() - 0.5) * 0.55;
        const radOff = (0.08 + rng() * 0.42) * scale;
        const sx = Math.cos(ang) * radOff;
        const sz = Math.sin(ang) * radOff;
        const tilt = 0.28 + rng() * 0.46;
        const len = (0.68 + rng() * 0.46) * scale;
        const dx = Math.cos(ang) * Math.sin(tilt);
        const dy = Math.cos(tilt);
        const dz = Math.sin(ang) * Math.sin(tilt);
        const crookX = (rng() - 0.5) * 0.16 * scale;
        const crookZ = (rng() - 0.5) * 0.16 * scale;
        const pts = [
            [sx, -0.14 * scale, sz],
            [sx + dx * len * 0.46 + crookX, dy * len * 0.48, sz + dz * len * 0.46 + crookZ],
            [sx + dx * len, dy * len * 0.96, sz + dz * len]
        ];
        const r0 = (0.044 + rng() * 0.012) * scale;
        appendTubeSegment(mb, pts, [r0, r0 * 0.72, r0 * 0.36], 4, 0.42, 0.92, 0.92, 0.0, 0.28);

        for (let f = 0; f < 2; f++) {
            const fp = f === 0 ? pts[1] : [
                (pts[1][0] + pts[2][0]) * 0.5,
                (pts[1][1] + pts[2][1]) * 0.5,
                (pts[1][2] + pts[2][2]) * 0.5
            ];
            const fang = ang + (f === 0 ? 1 : -1) * (0.52 + rng() * 0.45);
            const flen = len * (0.42 + rng() * 0.22);
            const fpts = [
                [fp[0], fp[1], fp[2]],
                [fp[0] + Math.cos(fang) * flen * 0.50, fp[1] + flen * 0.78, fp[2] + Math.sin(fang) * flen * 0.50]
            ];
            appendTubeSegment(mb, fpts, [r0 * 0.56, r0 * 0.24], 4, 0.52, 0.96, 1.0, 0.0, 0.28);
        }
    }
}

function appendBrainDome(mb, rx, ry, rz, rng) {
    const segU = 16;
    const segV = 8;
    const p1 = rng() * Math.PI * 2;
    const p2 = rng() * Math.PI * 2;
    const rings = [];

    for (let v = 0; v <= segV; v++) {
        const phi = (v / segV) * Math.PI * 0.64;
        const sinP = Math.sin(phi);
        const cosP = Math.cos(phi);
        const ring = [];
        for (let u = 0; u <= segU; u++) {
            const theta = (u / segU) * Math.PI * 2;
            const warp = Math.sin(theta * 3.0 + p1) * 1.65 + Math.cos(phi * 5.0 + p2) * 1.35;
            const groove = Math.abs(Math.sin(theta * 7.0 + warp + phi * 11.0));
            const ridge = Math.pow(groove, 0.48);
            const lobe = 1.0 + 0.10 * Math.sin(theta * 4.0 + p2) * sinP;
            const disp = (0.88 + 0.15 * ridge) * lobe;
            const ao = (0.42 + 0.58 * ridge) * (0.60 + 0.40 * smoothstep(-0.15, 0.82, cosP));
            ring.push(mb.pushVert(
                Math.cos(theta) * sinP * rx * disp,
                (cosP * 0.92 - 0.24) * ry * disp,
                Math.sin(theta) * sinP * rz * disp,
                0.28, 0.0, ao, ao * 0.98, ao * 0.94, ridge * 0.28
            ));
        }
        rings.push(ring);
    }
    for (let v = 0; v < segV; v++) {
        for (let u = 0; u < segU; u++) {
            const a = rings[v][u], b = rings[v][u + 1], c = rings[v + 1][u], d = rings[v + 1][u + 1];
            mb.pushTri(a, b, d);
            mb.pushTri(a, d, c);
        }
    }
}

function appendSoftFingerCoral(mb, scale, rng) {
    appendSubBaseMound(mb, 0.40 * scale, 0.22 * scale, 0.38 * scale, rng);
    const count = 11;
    for (let i = 0; i < count; i++) {
        const ang = (i / count) * Math.PI * 2 + (rng() - 0.5) * 0.4;
        const radOff = (0.06 + rng() * 0.22) * scale;
        const sx = Math.cos(ang) * radOff;
        const sz = Math.sin(ang) * radOff;
        const spread = 0.28 + rng() * 0.50;
        const height = (0.50 + rng() * 0.42) * scale;
        const baseR = (0.052 + rng() * 0.018) * scale;
        const dirX = Math.cos(ang) * spread;
        const dirZ = Math.sin(ang) * spread;
        const pts = [];
        const rads = [];
        for (let k = 0; k <= 3; k++) {
            const t = k / 3;
            const sCurve = Math.sin(t * Math.PI * 1.1) * 0.08 * scale;
            pts.push([
                sx + dirX * height * t * 0.72 + sCurve,
                -0.06 * scale + height * (t - 0.12 * t * t * t),
                sz + dirZ * height * t * 0.72 - sCurve * 0.6
            ]);
            rads.push(baseR * (0.94 + 0.16 * Math.sin(t * Math.PI * 0.9) - 0.12 * t * t));
        }
        appendTubeSegment(mb, pts, rads, 5, 0.48, 0.96, 0.38, 0.065 * scale, 1.0);
    }
}

function appendSeaFan(mb, scale, rng) {
    const stems = 6;
    for (let i = 0; i < stems; i++) {
        const spread = ((i / (stems - 1)) - 0.5) * 1.54;
        const h = (0.76 + rng() * 0.42) * scale;
        const pts = [
            [0, -0.14 * scale, 0],
            [spread * h * 0.46, h * 0.50, (rng() - 0.5) * 0.08 * scale],
            [spread * h * 0.90, h * 0.96, (rng() - 0.5) * 0.12 * scale]
        ];
        appendTubeSegment(mb, pts, [0.022 * scale, 0.013 * scale, 0.007 * scale], 4, 0.44, 0.95, 0.25, 0.085 * scale, 1.0);
        for (let b = 0; b < 2; b++) {
            const side = b === 0 ? -1 : 1;
            const sPts = [
                pts[1],
                [spread * h * 0.46 + side * 0.28 * scale, h * 0.80, (rng() - 0.5) * 0.08 * scale]
            ];
            appendTubeSegment(mb, sPts, [0.012 * scale, 0.006 * scale], 4, 0.52, 0.96, 0.25, 0.095 * scale, 1.0);
        }
    }
}

/**
 * Ruffled, sinuous flowing kelp / Sargassum seaweed clump (replaces stiff straight grass triangles!).
 * Curved blades twist naturally with wavy margins and translucent olive-emerald tips.
 */
function appendRuffledSeaweed(mb, scale, rng) {
    const blades = 10;
    for (let i = 0; i < blades; i++) {
        const ang = (i / blades) * Math.PI * 2 + (rng() - 0.5) * 0.48;
        const h = (0.95 + rng() * 0.88) * scale;
        const baseW = (0.068 + rng() * 0.036) * scale;
        const sx = Math.cos(ang), sz = Math.sin(ang);
        const px = -sz, pz = sx;
        const lean = (0.36 + rng() * 0.44) * scale;
        const ph = rng() * Math.PI * 2;
        const rows = [];
        for (let k = 0; k <= 5; k++) {
            const t = k / 5;
            const twist = Math.sin(t * 4.5 + ph) * 0.42;
            const rx = px * Math.cos(twist) + sx * Math.sin(twist);
            const rz = pz * Math.cos(twist) + sz * Math.sin(twist);
            const ruffle = Math.sin(t * 10.0 + ph) * 0.042 * scale * t;
            const bw = baseW * Math.sin(Math.min(1.0, t * 1.12) * Math.PI * 0.86 + 0.14) * (0.85 + 0.30 * Math.abs(Math.sin(t * 7.5 + ph)));
            const cxk = sx * (0.08 + lean * t * t) + px * Math.sin(t * 4.2 + ph) * 0.14 * scale;
            const cyk = -0.14 + h * (t - 0.22 * t * t * t);
            const czk = sz * (0.08 + lean * t * t) + pz * Math.sin(t * 4.2 + ph) * 0.14 * scale;
            const shade = 0.40 + 0.60 * t;
            const sw = 0.19 * scale * t * t;
            rows.push([
                mb.pushVert(cxk - rx * bw, cyk + ruffle, czk - rz * bw, 1.0, sw, shade * 0.82, shade, shade * 0.72, t * 0.18),
                mb.pushVert(cxk + rx * bw, cyk - ruffle, czk + rz * bw, 1.0, sw, shade * 0.82, shade, shade * 0.72, t * 0.18)
            ]);
        }
        for (let k = 0; k < 5; k++) {
            mb.pushTri(rows[k][0], rows[k][1], rows[k + 1][1]);
            mb.pushTri(rows[k][0], rows[k + 1][1], rows[k + 1][0]);
        }
    }
}

/**
 * Low dense carpet of feathery reef turf / macroalgae filling gaps over sand & substrate.
 */
function appendReefTurf(mb, scale, rng) {
    const blades = 12;
    for (let i = 0; i < blades; i++) {
        const ang = (i / blades) * Math.PI * 2 + (rng() - 0.5) * 0.5;
        const radOff = (0.06 + rng() * 0.34) * scale;
        const bx = Math.cos(ang) * radOff;
        const bz = Math.sin(ang) * radOff;
        const h = (0.34 + rng() * 0.38) * scale;
        const w = (0.056 + rng() * 0.026) * scale;
        const sx = Math.cos(ang), sz = Math.sin(ang);
        const px = -sz, pz = sx;
        const lean = (0.28 + rng() * 0.36) * scale;
        const rows = [];
        for (let k = 0; k <= 3; k++) {
            const t = k / 3;
            const bw = w * (1.0 - t * 0.62) * (0.8 + 0.35 * Math.sin(t * 5.0));
            const cxk = bx + sx * lean * t * t;
            const cyk = -0.10 + h * (t - 0.16 * t * t);
            const czk = bz + sz * lean * t * t;
            const shade = 0.44 + 0.56 * t;
            const sw = 0.12 * scale * t * t;
            rows.push([
                mb.pushVert(cxk - px * bw, cyk, czk - pz * bw, 1.0, sw, shade * 0.84, shade, shade * 0.68, t * 0.14),
                mb.pushVert(cxk + px * bw, cyk, czk + pz * bw, 1.0, sw, shade * 0.84, shade, shade * 0.68, t * 0.14)
            ]);
        }
        for (let k = 0; k < 3; k++) {
            mb.pushTri(rows[k][0], rows[k][1], rows[k + 1][1]);
            mb.pushTri(rows[k][0], rows[k + 1][1], rows[k + 1][0]);
        }
    }
}

/**
 * Giant fluted hollow barrel/vase sponge (Xestospongia) with ribbed walls and recessed rim.
 */
function appendBarrelSponge(mb, scale, rng) {
    const segU = 18;
    const ringsN = 7;
    const h = 1.38 * scale;
    const p1 = rng() * Math.PI * 2;
    const outerRings = [];
    for (let v = 0; v <= ringsN; v++) {
        const tv = v / ringsN;
        const barrelProfile = 0.42 + 0.24 * Math.sin(tv * Math.PI * 0.88) - 0.10 * Math.pow(tv, 2.2);
        const y = -0.18 * scale + (tv <= 0.84 ? (tv / 0.84) * h : h - ((tv - 0.84) / 0.16) * h * 0.56);
        const radMul = tv <= 0.84 ? barrelProfile : (0.46 - ((tv - 0.84) / 0.16) * 0.16);
        const ring = [];
        for (let u = 0; u <= segU; u++) {
            const th = (u / segU) * Math.PI * 2;
            const flute = tv <= 0.88 ? (1.0 + 0.14 * Math.sin(th * 9.0 + p1 + tv * 1.4) + 0.06 * Math.cos(th * 5.0)) : 0.96;
            const r = radMul * scale * flute;
            const lum = tv > 0.86 ? (0.34 + 0.18 * (1.0 - (tv - 0.86) / 0.14)) : (0.42 + 0.54 * smoothstep(0.0, 0.82, tv));
            const rim = tv > 0.72 && tv < 0.88 ? smoothstep(0.72, 0.84, tv) * 0.55 : 0.0;
            ring.push(mb.pushVert(Math.cos(th) * r, y, Math.sin(th) * r, 0.28, 0.0, lum, lum * 0.97, lum * 0.94, rim));
        }
        outerRings.push(ring);
    }
    for (let v = 0; v < ringsN; v++) {
        for (let u = 0; u < segU; u++) {
            const a = outerRings[v][u], b = outerRings[v][u + 1], c = outerRings[v + 1][u], d = outerRings[v + 1][u + 1];
            mb.pushTri(a, d, b);
            mb.pushTri(a, c, d);
        }
    }
}

/**
 * Organ-pipe chimney tube sponge cluster (tall slender slightly bowed hollow tubes).
 */
function appendTubeSpongeCluster(mb, scale, rng) {
    const count = 6;
    for (let i = 0; i < count; i++) {
        const ang = (i / count) * Math.PI * 2 + (rng() - 0.5) * 0.4;
        const offR = (i === 0 ? 0.0 : (0.18 + rng() * 0.20)) * scale;
        const bx = Math.cos(ang) * offR;
        const bz = Math.sin(ang) * offR;
        const h = (0.78 + rng() * 0.96) * scale;
        const rBase = (0.095 + rng() * 0.036) * scale;
        const tilt = i === 0 ? 0.08 : (0.18 + rng() * 0.26);
        const dx = Math.cos(ang) * tilt;
        const dz = Math.sin(ang) * tilt;
        const pts = [
            [bx, -0.14 * scale, bz],
            [bx + dx * h * 0.42, h * 0.46, bz + dz * h * 0.42],
            [bx + dx * h * 0.82, h * 0.94, bz + dz * h * 0.82]
        ];
        appendTubeSegment(mb, pts, [rBase * 0.88, rBase * 1.12, rBase * 0.96], 7, 0.44, 0.96, 0.62, 0.0, 0.28);
    }
}

/**
 * Broad sweeping palmate elkhorn coral (Acropora palmata) with angled antler-blade fronds.
 */
function appendElkhornCoral(mb, scale, rng) {
    appendSubBaseMound(mb, 0.48 * scale, 0.30 * scale, 0.44 * scale, rng);
    const arms = 5;
    for (let i = 0; i < arms; i++) {
        const ang = (i / arms) * Math.PI * 2 + (rng() - 0.5) * 0.45;
        const h = (0.72 + rng() * 0.52) * scale;
        const rLen = (0.68 + rng() * 0.48) * scale;
        const sx = Math.cos(ang), sz = Math.sin(ang);
        const px = -sz, pz = sx;
        const rows = [];
        for (let k = 0; k <= 4; k++) {
            const t = k / 4;
            const w = (0.14 + 0.19 * Math.sin(t * Math.PI * 0.85)) * scale;
            const cxk = sx * rLen * (t * 0.88 + 0.10);
            const cyk = -0.06 * scale + h * (t * 0.82 + 0.14 * Math.sin(t * Math.PI));
            const czk = sz * rLen * (t * 0.88 + 0.10);
            const lum = 0.44 + 0.52 * t;
            const rim = smoothstep(0.66, 1.0, t) * 0.82;
            rows.push([
                mb.pushVert(cxk - px * w, cyk + 0.03 * scale, czk - pz * w, 0.28, 0.0, lum, lum * 0.98, lum * 0.94, rim),
                mb.pushVert(cxk + px * w, cyk + 0.03 * scale, czk + pz * w, 0.28, 0.0, lum, lum * 0.98, lum * 0.94, rim)
            ]);
        }
        for (let k = 0; k < 4; k++) {
            mb.pushTri(rows[k][0], rows[k][1], rows[k + 1][1]);
            mb.pushTri(rows[k][0], rows[k + 1][1], rows[k + 1][0]);
        }
    }
}

/**
 * Soft swaying sea anemone rosette with undulating curved tentacles around a cushion disc.
 */
function appendSeaAnemone(mb, scale, rng) {
    appendSubBaseMound(mb, 0.34 * scale, 0.18 * scale, 0.34 * scale, rng);
    const tentacles = 18;
    for (let i = 0; i < tentacles; i++) {
        const ringT = i < 7 ? 0.36 : 0.78;
        const ang = (i * 2.39996) + (rng() - 0.5) * 0.25;
        const radOff = ringT * 0.30 * scale;
        const sx = Math.cos(ang) * radOff;
        const sz = Math.sin(ang) * radOff;
        const len = (0.38 + (1.0 - ringT * 0.25) * 0.24 + rng() * 0.14) * scale;
        const spread = 0.38 + ringT * 0.48;
        const dx = Math.cos(ang) * spread;
        const dz = Math.sin(ang) * spread;
        const pts = [
            [sx, -0.02 * scale, sz],
            [sx + dx * len * 0.45, len * 0.52, sz + dz * len * 0.45],
            [sx + dx * len * 0.88, len * 0.90, sz + dz * len * 0.88]
        ];
        appendTubeSegment(mb, pts, [0.036 * scale, 0.028 * scale, 0.018 * scale], 4, 0.54, 1.0, 0.65, 0.095 * scale, 1.0);
    }
}

/**
 * Deterministic sculpted underwater limestone boulder evaluator shared between the rock/hard-coral
 * mesh and the flora/moss/sponge mesh so every coral, fan, sponge, and seaweed tuft anchors exactly
 * onto the boulder rock face with zero floating gaps.
 */
function makeBoulderSpec(rx, ry, rz, rng) {
    const p1 = rng() * Math.PI * 2;
    const p2 = rng() * Math.PI * 2;
    const p3 = rng() * Math.PI * 2;
    const p4 = rng() * Math.PI * 2;
    const evalPoint = (theta, phi) => {
        const sinP = Math.sin(phi);
        const cosP = Math.cos(phi);
        // Multi-harmonic angular strata & ledges give natural fractured reef boulders.
        const crag = 1.0
            + 0.16 * Math.sin(theta * 3.0 + p1) * Math.sin(phi * 2.2 + p2)
            + 0.11 * Math.cos(theta * 5.0 - p3) * Math.sin(phi * 3.6 + p1)
            + 0.06 * Math.sin(theta * 7.0 + p4) * sinP
            + 0.06 * Math.cos(phi * 4.5 + p2);
        const terrace = 1.0 + 0.05 * Math.sin(cosP * 6.0 + p3);
        const skirtFlare = 1.0 + Math.pow(Math.max(0.0, (phi - 1.25) / 0.95), 1.5) * 0.42;
        const rMul = crag * terrace * skirtFlare;
        const px = Math.cos(theta) * sinP * rx * rMul;
        const pz = Math.sin(theta) * sinP * rz * rMul;
        // Lift boulder crown prominently above sand while extending flared base deep below undulating slopes.
        const py = (cosP * 0.94 + 0.24) * ry * crag - Math.max(0.0, (phi - 1.50) / 0.70) * ry * 0.58;
        return [px, py, pz];
    };
    const evalNormal = (theta, phi) => {
        const eps = 0.04;
        const p0 = evalPoint(theta, phi);
        const pT = evalPoint(theta + eps, phi);
        const pP = evalPoint(theta, Math.min(2.15, phi + eps));
        const dTx = pT[0] - p0[0], dTy = pT[1] - p0[1], dTz = pT[2] - p0[2];
        const dPx = pP[0] - p0[0], dPy = pP[1] - p0[1], dPz = pP[2] - p0[2];
        // Outward normal: dP x dT matches outward CCW winding on (theta, phi).
        let nx = dPy * dTz - dPz * dTy;
        let ny = dPz * dTx - dPx * dTz;
        let nz = dPx * dTy - dPy * dTx;
        const len = Math.hypot(nx, ny, nz) || 1.0;
        nx /= len; ny /= len; nz /= len;
        if (nx * p0[0] + ny * p0[1] + nz * p0[2] < 0) { nx = -nx; ny = -ny; nz = -nz; }
        return [nx, ny, nz];
    };
    return { rx, ry, rz, p1, p2, p3, p4, evalPoint, evalNormal };
}

function appendBoulderStoneMesh(mb, spec, segU = 22, segV = 12) {
    const prevTint = mb.tint;
    const prevXform = mb.xform;
    mb.tint = null;
    mb.xform = null;
    const rings = [];
    for (let v = 0; v <= segV; v++) {
        // Extend well past equator so skirt buries deep into undulating seabed slopes.
        const phi = 0.02 + (v / segV) * 2.18;
        const ring = [];
        for (let u = 0; u <= segU; u++) {
            const theta = (u / segU) * Math.PI * 2;
            const [lx, ly, lz] = spec.evalPoint(theta, phi);
            const [, ny] = spec.evalNormal(theta, phi);
            const hNorm = clamp01((ly + spec.ry * 0.30) / (spec.ry * 1.48));
            const ao = 0.52 + 0.48 * smoothstep(0.0, 0.76, hNorm);
            // Organic moss/coralline mask leaving vertical stone fissures & rock faces clearly legible.
            const mossPatch = 0.50 + 0.50 * Math.sin(theta * 5.0 + spec.p2 + phi * 4.0);
            const mossMask = clamp01((smoothstep(0.06, 0.82, ny) * 0.82 + hNorm * 0.28) * smoothstep(0.14, 0.42, hNorm) * (0.55 + 0.55 * mossPatch));
            ring.push(mb.pushVert(lx, ly, lz, 0.0, 0.0, ao, ao * 0.99, ao * 0.97, mossMask));
        }
        rings.push(ring);
    }
    for (let v = 0; v < segV; v++) {
        for (let u = 0; u < segU; u++) {
            const a = rings[v][u], b = rings[v][u + 1], c = rings[v + 1][u], d = rings[v + 1][u + 1];
            mb.pushTri(a, b, d);
            mb.pushTri(a, d, c);
        }
    }
    mb.tint = prevTint;
    mb.xform = prevXform;
}

/**
 * Right-handed local basis anchored right onto a boulder surface point, tilted between outward normal
 * and world +Y so light-seeking corals/plates/seaweed look organically rooted into stone ledges.
 */
function makeSurfaceAnchorXform(spec, theta, phi, upBias, yaw, sinkDepth = 0.14) {
    const pt = spec.evalPoint(theta, phi);
    const nrm = spec.evalNormal(theta, phi);
    let ux = nrm[0] * (1.0 - upBias);
    let uy = nrm[1] * (1.0 - upBias) + upBias;
    let uz = nrm[2] * (1.0 - upBias);
    const uLen = Math.hypot(ux, uy, uz) || 1.0;
    ux /= uLen; uy /= uLen; uz /= uLen;

    const refX = Math.abs(uy) > 0.92 ? 1.0 : 0.0;
    const refY = Math.abs(uy) > 0.92 ? 0.0 : 1.0;
    const refZ = 0.0;
    // right0 = normalize(cross(ref, up)), fwd0 = cross(right0, up) -> det([right0, up, fwd0]) = +1 (right-handed).
    let r0x = refY * uz - refZ * uy;
    let r0y = refZ * ux - refX * uz;
    let r0z = refX * uy - refY * ux;
    const rLen = Math.hypot(r0x, r0y, r0z) || 1.0;
    r0x /= rLen; r0y /= rLen; r0z /= rLen;
    const f0x = r0y * uz - r0z * uy;
    const f0y = r0z * ux - r0x * uz;
    const f0z = r0x * uy - r0y * ux;

    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const rx = r0x * cy + f0x * sy, ry = r0y * cy + f0y * sy, rz = r0z * cy + f0z * sy;
    const fx = -r0x * sy + f0x * cy, fy = -r0y * sy + f0y * cy, fz = -r0z * sy + f0z * cy;
    const ax = pt[0] - nrm[0] * sinkDepth;
    const ay = pt[1] - nrm[1] * sinkDepth;
    const az = pt[2] - nrm[2] * sinkDepth;
    return (lx, ly, lz) => [
        ax + rx * lx + ux * ly + fx * lz,
        ay + ry * lx + uy * ly + fy * lz,
        az + rz * lx + uz * ly + fz * lz
    ];
}

function attachOnBoulder(mb, spec, theta, phi, upBias, yaw, sinkDepth, tint, drawFn) {
    mb.xform = makeSurfaceAnchorXform(spec, theta, phi, upBias, yaw, sinkDepth);
    mb.tint = tint;
    mb.skipSubBase = true;
    drawFn(mb);
    mb.xform = null;
    mb.tint = null;
    mb.skipSubBase = false;
}

function buildEncrustedBoulderPair(device, rng, rx, ry, rz, segU, segV, cfg, palettes) {
    const spec = makeBoulderSpec(rx, ry, rz, rng);
    const stoneMb = new MeshBuilder();
    const floraMb = new MeshBuilder();
    appendBoulderStoneMesh(stoneMb, spec, segU, segV);

    const pick = (arr) => arr[Math.floor(rng() * arr.length)];
    const spot = (minPhi, maxPhi, i, total) => {
        const theta = ((i + rng() * 0.72) / Math.max(1, total)) * Math.PI * 2 + rng() * 0.4;
        const phi = minPhi + rng() * (maxPhi - minPhi);
        return [theta, phi];
    };

    // Hard corals mounted tightly onto the boulder stone mesh (CULLFACE_BACK, porous corallite shader).
    for (let i = 0; i < cfg.plates; i++) {
        const [th, ph] = spot(0.42, 1.24, i, cfg.plates);
        const rad = cfg.plateR * (0.68 + rng() * 0.46);
        attachOnBoulder(stoneMb, spec, th, ph, 0.72, rng() * Math.PI * 2, 0.32, pick(palettes.table),
            (mb) => appendScallopedPlate(mb, 0, 0.08, 0, rad, 0.10, 0.06, -0.05, rng, 0.24));
    }
    for (let i = 0; i < cfg.digits; i++) {
        const [th, ph] = spot(0.10, 1.05, i, cfg.digits);
        const sc = cfg.coralS * (0.68 + rng() * 0.58);
        attachOnBoulder(stoneMb, spec, th, ph, 0.58, rng() * Math.PI * 2, 0.10, pick(palettes.digit),
            (mb) => appendDigitCluster(mb, sc, rng));
    }
    for (let i = 0; i < cfg.stags; i++) {
        const [th, ph] = spot(0.28, 1.18, i, cfg.stags);
        const sc = cfg.coralS * (0.74 + rng() * 0.56);
        attachOnBoulder(stoneMb, spec, th, ph, 0.65, rng() * Math.PI * 2, 0.12, pick(palettes.stag),
            (mb) => appendStaghornThicket(mb, sc, rng));
    }
    for (let i = 0; i < cfg.brains; i++) {
        const [th, ph] = spot(0.18, 1.24, i, cfg.brains);
        const sc = cfg.coralS * (0.58 + rng() * 0.52);
        attachOnBoulder(stoneMb, spec, th, ph, 0.30, rng() * Math.PI * 2, 0.18 * sc, pick(palettes.brain),
            (mb) => appendBrainDome(mb, 0.68 * sc, 0.44 * sc, 0.64 * sc, rng));
    }
    for (let i = 0; i < cfg.elkhorns; i++) {
        const [th, ph] = spot(0.32, 1.08, i, cfg.elkhorns);
        const sc = cfg.coralS * (0.76 + rng() * 0.48);
        attachOnBoulder(stoneMb, spec, th, ph, 0.72, rng() * Math.PI * 2, 0.12, pick(palettes.elkhorn),
            (mb) => appendElkhornCoral(mb, sc, rng));
    }

    // Sponges, sea fans, anemones, soft corals, flowing seaweed & thick moss/turf carpets (CULLFACE_NONE).
    for (let i = 0; i < cfg.barrels; i++) {
        const [th, ph] = spot(0.22, 1.08, i, cfg.barrels);
        const sc = cfg.spongeS * (0.68 + rng() * 0.56);
        attachOnBoulder(floraMb, spec, th, ph, 0.68, rng() * Math.PI * 2, 0.12, pick(palettes.barrel),
            (mb) => appendBarrelSponge(mb, sc, rng));
    }
    for (let i = 0; i < cfg.tubes; i++) {
        const [th, ph] = spot(0.26, 1.25, i, cfg.tubes);
        const sc = cfg.spongeS * (0.65 + rng() * 0.58);
        attachOnBoulder(floraMb, spec, th, ph, 0.62, rng() * Math.PI * 2, 0.12, pick(palettes.tube),
            (mb) => appendTubeSpongeCluster(mb, sc, rng));
    }
    for (let i = 0; i < cfg.anemones; i++) {
        const [th, ph] = spot(0.20, 1.16, i, cfg.anemones);
        const sc = cfg.coralS * (0.70 + rng() * 0.50);
        attachOnBoulder(floraMb, spec, th, ph, 0.42, rng() * Math.PI * 2, 0.08, pick(palettes.anemone),
            (mb) => appendSeaAnemone(mb, sc, rng));
    }
    for (let i = 0; i < cfg.fans; i++) {
        const [th, ph] = spot(0.55, 1.38, i, cfg.fans);
        const sc = cfg.coralS * (0.78 + rng() * 0.56);
        attachOnBoulder(floraMb, spec, th, ph, 0.25, rng() * Math.PI * 2, 0.06, pick(palettes.fan),
            (mb) => appendSeaFan(mb, sc, rng));
    }
    for (let i = 0; i < cfg.softs; i++) {
        const [th, ph] = spot(0.24, 1.18, i, cfg.softs);
        const sc = cfg.coralS * (0.72 + rng() * 0.52);
        attachOnBoulder(floraMb, spec, th, ph, 0.55, rng() * Math.PI * 2, 0.10, pick(palettes.soft),
            (mb) => appendSoftFingerCoral(mb, sc, rng));
    }
    for (let i = 0; i < cfg.seaweed; i++) {
        const [th, ph] = spot(0.16, 1.36, i, cfg.seaweed);
        const sc = cfg.floraS * (0.72 + rng() * 0.62);
        attachOnBoulder(floraMb, spec, th, ph, 0.85, rng() * Math.PI * 2, 0.10, pick(palettes.seaweed),
            (mb) => appendRuffledSeaweed(mb, sc, rng));
    }
    for (let i = 0; i < cfg.moss; i++) {
        const [th, ph] = spot(0.06, 1.36, i, cfg.moss);
        const sc = cfg.mossS * (0.75 + rng() * 0.65);
        attachOnBoulder(floraMb, spec, th, ph, 0.35, rng() * Math.PI * 2, 0.08, pick(palettes.turf),
            (mb) => appendReefTurf(mb, sc, rng));
    }

    return {
        stoneMesh: stoneMb.toMesh(device),
        floraMesh: floraMb.toMesh(device)
    };
}

const REEF_INST_VS = /* glsl */ `
attribute vec3 vertex_position;
attribute vec3 vertex_normal;
attribute vec2 vertex_texCoord0;
attribute vec4 vertex_color;
attribute vec4 instance_posScale;
attribute vec4 instance_rotMeta;
attribute vec4 instance_tint;

uniform mat4 matrix_view;
uniform mat4 matrix_viewProjection;
uniform float uTime;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec2 vMeta;
varying vec4 vColor;
varying vec3 vTint;
#ifdef PREPASS_PASS
varying float vLinearDepth;
#endif

void main() {
    float sc = instance_posScale.w;
    float scY = instance_rotMeta.w;
    vec3 p = vec3(vertex_position.x * sc, vertex_position.y * sc * scY, vertex_position.z * sc);
    vec3 n = vertex_normal;

    float tx = instance_rotMeta.y;
    float tz = instance_rotMeta.z;
    float yaw = instance_rotMeta.x;

    float cx = cos(tx), sx = sin(tx);
    p = vec3(p.x, p.y * cx - p.z * sx, p.y * sx + p.z * cx);
    n = vec3(n.x, n.y * cx - n.z * sx, n.y * sx + n.z * cx);

    float cz = cos(tz), sz = sin(tz);
    p = vec3(p.x * cz - p.y * sz, p.x * sz + p.y * cz, p.z);
    n = vec3(n.x * cz - n.y * sz, n.x * sz + n.y * cz, n.z);

    float cy = cos(yaw), sy = sin(yaw);
    p = vec3(p.x * cy + p.z * sy, p.y, -p.x * sy + p.z * cy);
    n = vec3(n.x * cy + n.z * sy, n.y, -n.x * sy + n.z * cy);

    vec3 wp = p + instance_posScale.xyz;
    float sway = vertex_texCoord0.y * sc;
    if (sway > 0.001) {
        float w1 = sin(uTime * 1.28 + wp.x * 0.56 + wp.z * 0.42);
        float w2 = cos(uTime * 0.88 - wp.z * 0.50 + wp.x * 0.36);
        wp.x += (w1 * 0.88 + w2 * 0.24) * sway;
        wp.z += (w2 * 0.76 - w1 * 0.22) * sway;
    }

    vWorldPos = wp;
    vWorldNormal = normalize(n);
    vMeta = vertex_texCoord0;
    vColor = vertex_color;
    vTint = instance_tint.rgb;
    #ifdef PREPASS_PASS
    vLinearDepth = -(matrix_view * vec4(wp, 1.0)).z;
    #endif
    gl_Position = matrix_viewProjection * vec4(wp, 1.0);
}
`;

const REEF_INST_FS = /* glsl */ `
precision highp float;

#ifdef PREPASS_PASS
#include "floatAsUintPS"
varying float vLinearDepth;
#endif

uniform sampler2D uRockDiff;
uniform sampler2D uRockNorm;
uniform vec3 view_position;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunIntensity;
uniform float uTime;
uniform float uUnderwaterBlend;
uniform float uUwDepth;
uniform float uStorm;
uniform float uLightningFlash;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec2 vMeta;
varying vec4 vColor;
varying vec3 vTint;

float hash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
}

float vnoise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
        mix(mix(hash31(i), hash31(i + vec3(1, 0, 0)), f.x), mix(hash31(i + vec3(0, 1, 0)), hash31(i + vec3(1, 1, 0)), f.x), f.y),
        mix(mix(hash31(i + vec3(0, 0, 1)), hash31(i + vec3(1, 0, 1)), f.x), mix(hash31(i + vec3(0, 1, 1)), hash31(i + vec3(1, 1, 1)), f.x), f.y),
        f.z
    );
}

float reefFbm(vec3 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 3; i++) {
        v += a * vnoise3(p);
        p = p * 2.13 + vec3(1.7, 3.1, -2.3);
        a *= 0.5;
    }
    return v;
}

// Fast 3D cellular coral-polyp dimple texture (gives authentic porous Acropora detail up close!).
float polypPattern(vec3 p) {
    vec3 g = floor(p);
    vec3 f = fract(p) - 0.5;
    float h = hash31(g);
    vec3 j = (vec3(h, fract(h * 17.3), fract(h * 41.7)) - 0.5) * 0.58;
    float d = length(f - j);
    return smoothstep(0.14, 0.44, d);
}

vec3 toLinear(vec3 c) {
    return pow(max(c, vec3(0.0)), vec3(2.2));
}

vec3 sampleRockTriplanar(sampler2D tex, vec3 p, vec3 blend, float scale) {
    return texture2D(tex, p.zy * scale).rgb * blend.x
         + texture2D(tex, p.xz * scale).rgb * blend.y
         + texture2D(tex, p.xy * scale).rgb * blend.z;
}

vec3 unpackRockNormTriplanar(vec3 p, vec3 geomN, vec3 blend, float scale, float strength) {
    vec3 nx = texture2D(uRockNorm, p.zy * scale).rgb * 2.0 - 1.0;
    vec3 ny = texture2D(uRockNorm, p.xz * scale).rgb * 2.0 - 1.0;
    vec3 nz = texture2D(uRockNorm, p.xy * scale).rgb * 2.0 - 1.0;
    vec3 rx = vec3(0.0, nx.y, nx.x) * blend.x;
    vec3 ry = vec3(ny.x, 0.0, ny.y) * blend.y;
    vec3 rz = vec3(nz.x, nz.y, 0.0) * blend.z;
    return normalize(geomN + (rx + ry + rz) * strength);
}

float reefCaustic(vec2 p, float t) {
    vec2 warp = vec2(
        sin(p.y * 0.85 + t * 1.1) + cos(p.x * 0.68 - t * 0.82),
        cos(p.x * 0.92 + t * 0.95) - sin(p.y * 0.74 - t * 0.76)
    ) * 0.48;
    vec2 qA = p * 1.55 + warp + vec2(t * 0.42, -t * 0.28);
    vec2 qB = mat2(0.80, -0.60, 0.60, 0.80) * (p * 1.92 - warp * 0.65) - vec2(t * 0.34, t * 0.38);
    float wA = sin(qA.x + sin(qA.y * 0.95 + t * 0.65)) * cos(qA.y + cos(qA.x * 0.88 - t * 0.55));
    float wB = sin(qB.x - cos(qB.y * 0.92 - t * 0.72)) * cos(qB.y + sin(qB.x * 0.82 + t * 0.58));
    return pow(clamp(1.0 - abs(wA + wB) * 0.76, 0.0, 1.0), 3.4);
}

void main() {
    #ifdef PREPASS_PASS
    gl_FragColor = float2vec4(vLinearDepth);
    return;
    #endif

    vec3 geomN = normalize(vWorldNormal);
    vec3 toCam = view_position - vWorldPos;
    float dist = length(toCam);
    vec3 V = toCam / max(dist, 1e-4);
    vec3 L = normalize(vec3(uSunDir.x * 0.42, max(uSunDir.y, 0.62), uSunDir.z * 0.42));

    float isCoral = smoothstep(0.08, 0.22, vMeta.x);
    float softFlag = smoothstep(0.65, 1.0, vMeta.x);
    float growthRim = clamp(vColor.a, 0.0, 1.0);

    vec3 N = geomN;
    vec3 albedo;
    if (isCoral < 0.5) {
        // Coralline-algae & lush mossy limestone substrate (extra velvet moss encrustation on reef boulders via vColor.a).
        vec3 blend = pow(abs(geomN), vec3(4.0));
        blend /= max(blend.x + blend.y + blend.z, 1e-4);
        vec3 rockA = toLinear(sampleRockTriplanar(uRockDiff, vWorldPos, blend, 0.24));
        vec3 rockB = toLinear(sampleRockTriplanar(uRockDiff, vWorldPos + vec3(3.1, 1.7, -2.4), blend, 0.09));
        vec3 rockCol = mix(rockA, rockB, 0.36) * vTint;
        float coralline = reefFbm(vWorldPos * 0.55 + vec3(1.2, 0.0, -2.1));
        vec3 purpleAlgae = vec3(0.18, 0.10, 0.19);
        vec3 oliveTurf = vec3(0.08, 0.13, 0.05);
        albedo = mix(rockCol, mix(oliveTurf, purpleAlgae, coralline), smoothstep(0.25, 0.85, geomN.y) * 0.58);
        float mossMask = clamp(vColor.a, 0.0, 1.0);
        if (mossMask > 0.02) {
            float mPatch = reefFbm(vWorldPos * 0.95 + vec3(4.1, 1.3, -2.8));
            float mFine = reefFbm(vWorldPos * 4.2 + vec3(-1.7, 2.5, 3.1));
            vec3 warmRock = mix(rockA, rockB, 0.42) * vec3(1.18, 1.12, 1.04) * vTint;
            albedo = mix(warmRock, mix(oliveTurf, purpleAlgae, coralline), smoothstep(0.32, 0.88, geomN.y) * 0.34);
            vec3 oliveMoss = mix(vec3(0.11, 0.16, 0.05), vec3(0.24, 0.27, 0.07), mFine);
            vec3 mutedAlgae = vec3(0.08, 0.17, 0.08);
            vec3 corallineCrust = vec3(0.30, 0.14, 0.24);
            vec3 encrustCol = mix(mix(oliveMoss, mutedAlgae, smoothstep(0.46, 0.82, mPatch)), corallineCrust, smoothstep(0.58, 0.86, coralline) * 0.48);
            // Patchy mossy velvet cloak (max 0.68) so real 2K fractured stone textures always read underneath!
            float coat = smoothstep(0.28, 0.72, mossMask * (0.58 + 0.64 * mPatch)) * 0.68;
            albedo = mix(albedo, encrustCol, coat);
        }
        albedo *= vColor.rgb;
        N = unpackRockNormTriplanar(vWorldPos, geomN, blend, 0.30, mossMask > 0.02 ? 1.28 : 0.90);
    } else if (softFlag < 0.5) {
        // Photorealistic velvety porous Acropora / staghorn / digitate / brain coral shading:
        // tight micro-corallite grain + crisp thin ivory-cream growth margin (no oversized polka dots!).
        float fbmLow = reefFbm(vWorldPos * 4.8);
        float polyp = polypPattern(vWorldPos * 38.0);
        float polypFine = polypPattern(vWorldPos * 68.0 + vec3(2.3, 1.1, -3.7));
        float calyx = mix(polyp, polypFine, 0.45);

        float eps = 0.018;
        float bX = polypPattern((vWorldPos + vec3(eps, 0.0, 0.0)) * 38.0) - polyp;
        float bZ = polypPattern((vWorldPos + vec3(0.0, 0.0, eps)) * 38.0) - polyp;
        float mX = reefFbm(vWorldPos * 6.0 + vec3(eps, 0.0, 0.0)) - fbmLow;
        float mZ = reefFbm(vWorldPos * 6.0 + vec3(0.0, 0.0, eps)) - fbmLow;
        N = normalize(geomN - vec3(bX * 0.95 + mX * 0.90, 0.0, bZ * 0.95 + mZ * 0.90));

        vec3 baseCol = pow(max(vColor.rgb * vTint, vec3(0.0)), vec3(1.38));
        vec3 creamRim = vec3(0.84, 0.78, 0.64);
        float rimBlend = pow(growthRim, 1.85);
        float poreAO = mix(0.80, 1.12, calyx) * (0.80 + 0.36 * fbmLow);
        albedo = mix(baseCol, creamRim, rimBlend * 0.85) * poreAO;
    } else {
        // Flowing ruffled seaweed, reef turf & soft fleshy corals with delicate organic rib micro-texture.
        float fbm = reefFbm(vWorldPos * 5.0);
        float vein = 0.5 + 0.5 * sin(vWorldPos.x * 26.0 + vWorldPos.z * 22.0 + fbm * 4.0);
        float texMod = 0.78 + 0.30 * fbm + 0.14 * vein;
        vec3 baseCol = pow(max(vColor.rgb * vTint, vec3(0.0)), vec3(1.86));
        albedo = mix(baseCol, baseCol * vec3(1.22, 1.24, 1.05), growthRim * 0.65) * texMod;
        float eps = 0.03;
        float mX = reefFbm(vWorldPos * 6.5 + vec3(eps, 0.0, 0.0)) - fbm;
        float mZ = reefFbm(vWorldPos * 6.5 + vec3(0.0, 0.0, eps)) - fbm;
        N = normalize(geomN - vec3(mX, 0.0, mZ) * 0.42);
    }

    float depth = max(0.0, -vWorldPos.y);
    float uwDepth = max(uUwDepth, max(0.0, -view_position.y));
    float uwSun = mix(0.14, 1.0, smoothstep(-0.14, 0.24, uSunDir.y));
    float stormDim = 1.0 - uStorm * 0.88;
    float depthLight = exp(-max(0.0, depth - 8.0) * 0.045);

    float ndl = max(dot(N, L), 0.0);
    float wrapDiff = clamp((dot(N, L) + 0.42) / 1.42, 0.0, 1.0);
    vec3 sunCol = mix(vec3(0.90, 0.97, 1.0), uSunColor, 0.42);
    vec3 depthTint = exp(-vec3(0.068, 0.024, 0.010) * max(0.0, depth - 4.0));
    vec3 ambBlue = mix(vec3(0.024, 0.145, 0.245), vec3(0.068, 0.315, 0.445), N.y * 0.5 + 0.5) * (0.35 + 0.85 * uwSun) * depthLight;
    vec3 sandBounce = vec3(0.08, 0.20, 0.24) * max(0.0, -N.y) * uwSun * depthLight * stormDim;
    vec3 direct = sunCol * uSunIntensity * 0.62 * wrapDiff * depthTint * depthLight * stormDim;

    float upMask = smoothstep(-0.15, 0.65, N.y);
    float caust = reefCaustic(vWorldPos.xz + vWorldPos.y * 0.35, uTime) * upMask * exp(-depth * 0.052) * uwSun * stormDim;
    direct += vec3(0.54, 0.88, 1.0) * caust * 0.58;

    float rim = pow(1.0 - max(dot(N, V), 0.0), 2.6);
    vec3 sssTint = mix(vec3(1.18, 0.92, 0.62), vec3(0.68, 1.15, 0.52), softFlag);
    vec3 sss = albedo * sssTint * rim * (0.28 + 0.46 * softFlag) * uwSun * depthLight * stormDim;
    vec3 H = normalize(L + V);
    float spec = pow(max(dot(N, H), 0.0), mix(24.0, 38.0, softFlag)) * (0.04 + 0.09 * softFlag) * ndl * stormDim;
    vec3 lit = albedo * (ambBlue + sandBounce + direct) + sss + sunCol * spec;

    if (uStorm > 0.001) {
        vec3 flashAmb = vec3(0.035, 0.072, 0.11) * uLightningFlash;
        lit = mix(lit, albedo * (vec3(0.018, 0.042, 0.058) + flashAmb), uStorm * 0.82);
    }

    float deepT = clamp((uwDepth - 8.0) / 24.0, 0.0, 1.0);
    vec3 absorb = exp(-vec3(0.24, 0.080, 0.030) * min(dist, 46.0) * mix(0.26 + 0.36 * deepT, 0.72, uStorm));
    float viewY = -V.y;
    float camDL = exp(-max(0.0, uwDepth - 8.0) * 0.042);
    vec3 abyssCol = mix(vec3(0.012, 0.165, 0.268), vec3(0.001, 0.018, 0.072), deepT) * camDL;
    vec3 horizonCol = mix(vec3(0.026, 0.275, 0.390), vec3(0.004, 0.056, 0.155), deepT) * camDL;
    vec3 zenithCol = mix(vec3(0.088, 0.515, 0.640), vec3(0.018, 0.215, 0.365), deepT) * camDL;
    vec3 sunnyFog = mix(
        mix(abyssCol, horizonCol, smoothstep(-0.48, 0.08, viewY)),
        zenithCol,
        smoothstep(0.08, 0.78, viewY)
    ) * uwSun * (0.45 + 0.55 * uSunColor);
    vec3 stormFog = vec3(0.006, 0.018, 0.028) + vec3(0.028, 0.056, 0.084) * uLightningFlash;
    vec3 uwFog = mix(sunnyFog, stormFog, uStorm);

    float fogDens = mix(mix(0.036, 0.125, deepT), 0.195, uStorm);
    float fogFac = 1.0 - exp(-dist * fogDens);
    vec3 uwFinal = mix(lit * absorb, uwFog, clamp(fogFac, 0.0, 1.0));
    float aboveFade = exp(-max(0.0, depth - 2.0) * 0.17);
    vec3 aboveWaterCol = mix(vec3(0.008, 0.112, 0.185), vec3(0.002, 0.036, 0.088), smoothstep(4.5, 14.0, depth)) * uwSun;
    vec3 aboveCol = mix(aboveWaterCol, lit * vec3(0.46, 0.76, 0.84) * 0.68, aboveFade);
    vec3 color = mix(aboveCol, uwFinal, clamp(uUnderwaterBlend, 0.0, 1.0));
    gl_FragColor = vec4(color, 1.0);
}
`;

const VFX_VS = /* glsl */ `
attribute vec3 vertex_position;
attribute vec2 vertex_texCoord0;
attribute vec4 vertex_color;
uniform mat4 matrix_viewProjection;
varying vec2 vUv;
varying vec4 vColor;
varying float vDist;
uniform vec3 view_position;
void main() {
    vUv = vertex_texCoord0;
    vColor = vertex_color;
    vDist = length(view_position - vertex_position);
    gl_Position = matrix_viewProjection * vec4(vertex_position, 1.0);
}
`;

const BUBBLE_FS = /* glsl */ `
precision highp float;
uniform float uOpacity;
varying vec2 vUv;
varying vec4 vColor;
varying float vDist;
void main() {
    vec2 d = vUv * 2.0 - 1.0;
    float r = length(d);
    if (r > 1.0) discard;
    float rim = exp(-pow((r - 0.78) / 0.18, 2.0)) * 0.76;
    float fill = (1.0 - smoothstep(0.0, 1.0, r)) * 0.16;
    float glint = exp(-dot(d - vec2(-0.32, 0.34), d - vec2(-0.32, 0.34)) * 18.0) * 0.96;
    float distFade = exp(-vDist * 0.085);
    float alpha = clamp((rim + fill + glint) * vColor.a * uOpacity * distFade, 0.0, 0.88);
    vec3 col = mix(vec3(0.42, 0.82, 0.98), vec3(0.96, 0.99, 1.0), clamp(glint + rim * 0.45, 0.0, 1.0));
    gl_FragColor = vec4(col, alpha);
}
`;

const SNOW_FS = /* glsl */ `
precision highp float;
uniform float uOpacity;
varying vec2 vUv;
varying vec4 vColor;
varying float vDist;
void main() {
    vec2 d = vUv * 2.0 - 1.0;
    float r2 = dot(d, d);
    if (r2 > 1.0) discard;
    float a = exp(-r2 * 4.5) * vColor.a * uOpacity * exp(-vDist * 0.10);
    if (a < 0.008) discard;
    gl_FragColor = vec4(vColor.rgb, a);
}
`;

const RAY_FS = /* glsl */ `
precision highp float;
uniform float uOpacity;
uniform float uTime;
varying vec2 vUv;
varying vec4 vColor;
varying float vDist;
void main() {
    float across = abs(vUv.x * 2.0 - 1.0);
    float edge = pow(max(0.0, 1.0 - across), 3.1);
    float threads = 0.52 + 0.48 * sin(vUv.x * 15.0 + uTime * 0.85 + vColor.b * 5.0)
                               * cos(vUv.x * 6.5 - uTime * 0.58 + vUv.y * 2.2);
    float topFade = pow(smoothstep(1.0, 0.42, vUv.y), 1.65);
    float botFade = pow(smoothstep(0.0, 0.52, vUv.y), 1.65);
    float nearFade = smoothstep(2.0, 6.2, vDist);
    float distFade = exp(-vDist * 0.068);
    float a = edge * threads * topFade * botFade * nearFade * distFade * vColor.a * uOpacity;
    if (a < 0.002) discard;
    gl_FragColor = vec4(vColor.rgb * a, 1.0);
}
`;

const FISH_FS = /* glsl */ `
precision highp float;
uniform float uOpacity;
uniform float uStorm;
uniform float uLightningFlash;
varying vec2 vUv;
varying vec4 vColor;
varying float vDist;
void main() {
    float x = vUv.x;
    float y = vUv.y * 2.0 - 1.0;
    float body = smoothstep(0.16, 0.30, x) * sin(clamp((x - 0.16) / 0.84, 0.0, 1.0) * 3.14159) * 0.56;
    float tail = (1.0 - smoothstep(0.0, 0.28, x)) * (0.14 + (0.26 - min(0.26, x)) * 1.9);
    float profile = max(body, tail);
    float mask = smoothstep(profile + 0.05, profile - 0.05, abs(y));
    if (x < 0.09 && abs(y) < (0.09 - x) * 1.8) mask = 0.0;
    if (mask < 0.05) discard;

    float back = smoothstep(-0.35, 0.50, y);
    float eye = exp(-dot(vec2(x - 0.78, y - 0.10), vec2(x - 0.78, y - 0.10)) * 300.0);
    vec3 dayCol = mix(vec3(0.12, 0.30, 0.44), vColor.rgb * 0.72, back);
    dayCol *= (1.0 - eye * 0.85);
    vec3 absorb = exp(-vec3(0.32, 0.11, 0.04) * min(vDist, 32.0) * 0.42);
    vec3 stormCol = vec3(0.012, 0.028, 0.042) + vec3(0.025, 0.05, 0.08) * uLightningFlash;
    vec3 col = mix(dayCol * absorb, stormCol, uStorm * 0.90);
    float fogFade = exp(-vDist * mix(0.105, 0.20, uStorm));
    float edge = smoothstep(0.0, 0.22, mask);
    gl_FragColor = vec4(col, edge * vColor.a * uOpacity * fogFade * mix(0.86, 0.35, uStorm));
}
`;

function makeDynamicMesh(app, name, maxVerts, mat, drawOrder) {
    const device = app.graphicsDevice;
    const format = new VertexFormat(device, [
        { semantic: SEMANTIC_POSITION, components: 3, type: TYPE_FLOAT32 },
        { semantic: SEMANTIC_TEXCOORD0, components: 2, type: TYPE_FLOAT32 },
        { semantic: SEMANTIC_COLOR, components: 4, type: TYPE_FLOAT32 }
    ]);
    const data = new Float32Array(maxVerts * 9);
    const vb = new VertexBuffer(device, format, maxVerts, { usage: BUFFER_DYNAMIC, data });
    const mesh = new Mesh(device);
    mesh.vertexBuffer = vb;
    mesh.primitive[0].type = PRIMITIVE_TRIANGLES;
    mesh.primitive[0].base = 0;
    mesh.primitive[0].count = 0;
    mesh.primitive[0].indexed = false;
    mesh.aabb = new BoundingBox(new Vec3(0, -10, 0), new Vec3(700, 40, 700));

    const mi = new MeshInstance(mesh, mat);
    mi.cull = false;
    mi.castShadow = false;
    mi.receiveShadow = false;
    mi.drawOrder = drawOrder;

    const entity = new Entity(name);
    entity.addComponent('render', { meshInstances: [mi], castShadows: false, receiveShadows: false });
    const vfxLayer = app.scene.layers.getLayerByName('Immediate') || app.scene.layers.getLayerByName('World');
    if (vfxLayer) entity.render.layers = [vfxLayer.id];
    app.root.addChild(entity);
    return { entity, mesh, vb, data, mi };
}

function writeV(arr, off, x, y, z, u, v, r, g, b, a) {
    arr[off] = x; arr[off + 1] = y; arr[off + 2] = z;
    arr[off + 3] = u; arr[off + 4] = v;
    arr[off + 5] = r; arr[off + 6] = g; arr[off + 7] = b; arr[off + 8] = a;
    return off + 9;
}

function createInstancedMaterial(name, cullMode) {
    const mat = new ShaderMaterial({
        uniqueName: name,
        attributes: {
            vertex_position: SEMANTIC_POSITION,
            vertex_normal: SEMANTIC_NORMAL,
            vertex_texCoord0: SEMANTIC_TEXCOORD0,
            vertex_color: SEMANTIC_COLOR,
            instance_posScale: SEMANTIC_ATTR8,
            instance_rotMeta: SEMANTIC_ATTR9,
            instance_tint: SEMANTIC_ATTR10
        },
        vertexGLSL: REEF_INST_VS,
        fragmentGLSL: REEF_INST_FS
    });
    mat.cull = cullMode;
    mat.setParameter('uSunDir', [0.4, 0.8, 0.3]);
    mat.setParameter('uSunColor', [1, 0.95, 0.88]);
    mat.setParameter('uSunIntensity', 4.0);
    mat.setParameter('uTime', 0.0);
    mat.setParameter('uUnderwaterBlend', 0.0);
    mat.setParameter('uUwDepth', 0.0);
    mat.setParameter('uStorm', 0.0);
    mat.setParameter('uLightningFlash', 0.0);
    return mat;
}

function makeInstancedLayer(app, name, mesh, mat, cellSize, halfGrid, perCell, fillFn) {
    const device = app.graphicsDevice;
    const gridN = halfGrid * 2 + 1;
    const maxInstances = gridN * gridN * perCell;
    const format = new VertexFormat(device, [
        { semantic: SEMANTIC_ATTR8, components: 4, type: TYPE_FLOAT32 },
        { semantic: SEMANTIC_ATTR9, components: 4, type: TYPE_FLOAT32 },
        { semantic: SEMANTIC_ATTR10, components: 4, type: TYPE_FLOAT32 }
    ]);
    const data = new Float32Array(maxInstances * 12);
    const vb = new VertexBuffer(device, format, maxInstances, { usage: BUFFER_DYNAMIC, data });
    const mi = new MeshInstance(mesh, mat);
    mi.setInstancing(vb, false);
    mi.instancingData.count = 0;
    mi.cull = false;
    mi.castShadow = false;
    mi.receiveShadow = false;

    const entity = new Entity(name);
    entity.addComponent('render', { meshInstances: [mi], castShadows: false, receiveShadows: false });
    app.root.addChild(entity);

    const halfSpan = (halfGrid + 0.5) * cellSize;
    return {
        entity,
        mi,
        vb,
        data,
        cellSize,
        halfGrid,
        perCell,
        maxInstances,
        halfSpan,
        lastCx: Infinity,
        lastCz: Infinity,
        activeCount: 0,
        rebuildAround(camX, camZ) {
            const cx = Math.floor(camX / cellSize);
            const cz = Math.floor(camZ / cellSize);
            if (cx === this.lastCx && cz === this.lastCz) return false;
            this.lastCx = cx;
            this.lastCz = cz;

            let off = 0;
            let count = 0;
            for (let dz = -halfGrid; dz <= halfGrid; dz++) {
                const iz = cz + dz;
                for (let dx = -halfGrid; dx <= halfGrid; dx++) {
                    const ix = cx + dx;
                    for (let k = 0; k < perCell; k++) {
                        if (count >= maxInstances) break;
                        const nextOff = fillFn(ix, iz, k, cellSize, camX, camZ, halfSpan, data, off);
                        if (nextOff > off) {
                            off = nextOff;
                            count++;
                        }
                    }
                }
            }
            vb.setData(data);
            mi.instancingData.count = count;
            entity.enabled = count > 0;
            this.activeCount = count;
            return true;
        }
    };
}

function writeInst(arr, off, x, y, z, scale, yaw, tiltX, tiltZ, scaleY, r, g, b) {
    arr[off] = x; arr[off + 1] = y; arr[off + 2] = z; arr[off + 3] = scale;
    arr[off + 4] = yaw; arr[off + 5] = tiltX; arr[off + 6] = tiltZ; arr[off + 7] = scaleY;
    arr[off + 8] = r; arr[off + 9] = g; arr[off + 10] = b; arr[off + 11] = 1.0;
    return off + 12;
}

function macroReefPatch(wx, wz) {
    // Domain-warped organic coral-garden islands separated by broad sunlit winding sandy corridors.
    const warpX = Math.sin(wz * 0.034 + 0.7) * 14.0 + Math.cos(wx * 0.021) * 9.0;
    const warpZ = Math.cos(wx * 0.037 - 1.1) * 14.0 + Math.sin(wz * 0.023) * 9.0;
    const px = wx + warpX;
    const pz = wz + warpZ;
    const a = 0.5 + 0.5 * Math.sin(px * 0.048) * Math.cos(pz * 0.045);
    const b = 0.5 + 0.5 * Math.cos(px * 0.026 - pz * 0.031 + 1.4);
    return smoothstep(0.24, 0.72, a * 0.58 + b * 0.42);
}

// Power-law size variance: plenty of small/medium colonies mixed with dramatic giant hero specimens.
function variedScale(r, minS, maxS, exp = 1.45) {
    return minS + Math.pow(r, exp) * (maxS - minS);
}

function edgeAndDepthScale(wx, wz, camX, camZ, halfSpan) {
    if (Math.abs(wx) > WORLD_LIMIT || Math.abs(wz) > WORLD_LIMIT) return 0.0;
    const h = sampleCoastHeight(wx, wz);
    if (h > DEEP_REEF_START) return 0.0;
    const depthFade = smoothstep(DEEP_REEF_START, DEEP_REEF_FULL, h);
    const edgeDist = Math.max(Math.abs(wx - camX), Math.abs(wz - camZ));
    const ringFade = 1.0 - smoothstep(halfSpan * 0.78, halfSpan * 0.99, edgeDist);
    return depthFade * ringFade;
}

function slopeTilt(wx, wz, sampleR = 0.8) {
    const hL = sampleCoastHeight(wx - sampleR, wz);
    const hR = sampleCoastHeight(wx + sampleR, wz);
    const hD = sampleCoastHeight(wx, wz - sampleR);
    const hU = sampleCoastHeight(wx, wz + sampleR);
    const centerY = sampleCoastHeight(wx, wz);
    const gradScale = 0.8 / sampleR;
    return {
        y: Math.min(hL, hR, hD, hU, centerY),
        centerY,
        tiltX: Math.max(-0.38, Math.min(0.38, (hU - hD) * 0.26 * gradScale)),
        tiltZ: Math.max(-0.38, Math.min(0.38, (hL - hR) * 0.26 * gradScale))
    };
}

export function createUnderwaterReef(app, cameraEntity) {
    const device = app.graphicsDevice;
    const rng = mulberry32(20261229);

    const mk = (fn) => {
        const mb = new MeshBuilder();
        fn(mb);
        return mb.toMesh(device);
    };

    // 14 diverse hardware-instanced organic layers: low buried limestone substrate underneath everything,
    // surrounded by broad winding sandy corridors and varied coral gardens (sponges, elkhorns, anemones,
    // brain domes, digit rosettes, staghorn antlers, occasional hero table stacks, sea fans, seaweed & turf).
    const subBaseMesh = mk((mb) => appendSubBaseMound(mb, 2.9, 0.85, 2.6, rng));
    const tableStackMesh = mk((mb) => appendTableStackColony(mb, rng));
    const plateSingleMesh = mk((mb) => appendScallopedPlate(mb, 0, 0.34, 0, 1.25, 0.13, 0.04, -0.04, rng, 1.05));
    const barrelMesh = mk((mb) => appendBarrelSponge(mb, 1.0, rng));
    const tubeMesh = mk((mb) => appendTubeSpongeCluster(mb, 1.0, rng));
    const elkhornMesh = mk((mb) => appendElkhornCoral(mb, 1.0, rng));
    const digitMesh = mk((mb) => appendDigitCluster(mb, 1.0, rng));
    const stagMesh = mk((mb) => appendStaghornThicket(mb, 1.0, rng));
    const brainMesh = mk((mb) => appendBrainDome(mb, 0.96, 0.62, 0.92, rng));
    const anemoneMesh = mk((mb) => appendSeaAnemone(mb, 1.0, rng));
    const fingerMesh = mk((mb) => appendSoftFingerCoral(mb, 1.0, rng));
    const fanMesh = mk((mb) => appendSeaFan(mb, 1.0, rng));
    const seaweedMesh = mk((mb) => appendRuffledSeaweed(mb, 1.0, rng));
    const turfMesh = mk((mb) => appendReefTurf(mb, 1.0, rng));

    const solidMat = createInstancedMaterial('UnderwaterLivingCoral_v4', CULLFACE_BACK);
    const softMat = createInstancedMaterial('UnderwaterLivingFlora_v4', CULLFACE_NONE);

    let texturesReady = false;
    Promise.all([
        loadTexture(app, './assets/textures/rock_face_03/rock_face_03_diffuse_2k.jpg'),
        loadTexture(app, './assets/textures/rock_face_03/rock_face_03_nor_gl_2k.jpg')
    ]).then(([rockDiff, rockNorm]) => {
        solidMat.setParameter('uRockDiff', rockDiff);
        solidMat.setParameter('uRockNorm', rockNorm);
        softMat.setParameter('uRockDiff', rockDiff);
        softMat.setParameter('uRockNorm', rockNorm);
        texturesReady = true;
    }).catch((err) => {
        console.warn('Deep reef texture load warning:', err);
    });

    // Natural photo-referenced tropical reef palettes (screenshot_1798520798664.png & 1798520863511.png).
    const tablePalettes = [
        [0.62, 0.44, 0.22], // warm golden-bronze Acropora
        [0.72, 0.28, 0.20], // terracotta rust table coral
        [0.54, 0.42, 0.22], // rich umber-gold plate
        [0.74, 0.34, 0.34], // copper-rose plate
        [0.52, 0.46, 0.28]  // warm olive-khaki reef plate
    ];
    const digitPalettes = [
        [0.68, 0.32, 0.18], // warm amber-rust w/ cream tips
        [0.70, 0.22, 0.26], // crimson-rose w/ cream tips
        [0.56, 0.38, 0.20], // chocolate-gold w/ cream tips
        [0.62, 0.40, 0.28]  // bronze-tan w/ cream tips
    ];
    const stagPalettes = [
        [0.64, 0.50, 0.36], // sandy bronze-tan staghorn
        [0.58, 0.44, 0.40], // muted lilac-umber staghorn
        [0.48, 0.48, 0.28], // olive-gold branching coral
        [0.68, 0.42, 0.28]  // warm terracotta-peach staghorn
    ];
    const brainPalettes = [
        [0.46, 0.48, 0.30],
        [0.40, 0.46, 0.38],
        [0.56, 0.44, 0.30],
        [0.52, 0.36, 0.34]
    ];
    const softPalettes = [
        [0.72, 0.46, 0.28],
        [0.68, 0.52, 0.32],
        [0.70, 0.38, 0.42]
    ];
    const fanPalettes = [
        [0.82, 0.26, 0.36],
        [0.88, 0.50, 0.18],
        [0.64, 0.28, 0.58]
    ];
    const barrelPalettes = [
        [0.52, 0.22, 0.48], // deep violet barrel sponge
        [0.74, 0.32, 0.16], // burnt orange sponge
        [0.58, 0.42, 0.22], // warm ochre sponge
        [0.46, 0.26, 0.28]  // dusty plum sponge
    ];
    const tubePalettes = [
        [0.86, 0.66, 0.18], // golden chimney sponge
        [0.76, 0.28, 0.56], // magenta-violet tube sponge
        [0.24, 0.66, 0.58], // tropical teal organ-pipe sponge
        [0.84, 0.42, 0.22]  // bright coral-amber sponge
    ];
    const elkhornPalettes = [
        [0.68, 0.48, 0.24],
        [0.58, 0.42, 0.20],
        [0.50, 0.48, 0.28]
    ];
    const anemonePalettes = [
        [0.92, 0.52, 0.54], // glowing peach-pink anemone
        [0.68, 0.86, 0.72], // pale mint-ivory anemone
        [0.82, 0.48, 0.74]  // rose-violet anemone
    ];
    const seaweedPalettes = [
        [0.24, 0.46, 0.16], // rich Sargassum olive-emerald
        [0.34, 0.44, 0.14], // warm golden kelp green
        [0.18, 0.38, 0.16]  // deep shaded jade algae
    ];
    const turfPalettes = [
        [0.26, 0.44, 0.16],
        [0.36, 0.46, 0.18],
        [0.20, 0.36, 0.18]
    ];
    const boulderAllPalettes = {
        table: [
            [0.86, 0.42, 0.18],
            [0.84, 0.24, 0.20],
            [0.78, 0.56, 0.20],
            [0.82, 0.32, 0.36]
        ],
        digit: [
            [0.88, 0.36, 0.18],
            [0.86, 0.24, 0.30],
            [0.78, 0.52, 0.22]
        ],
        stag: [
            [0.80, 0.58, 0.34],
            [0.76, 0.46, 0.40],
            [0.82, 0.44, 0.26]
        ],
        brain: [
            [0.64, 0.60, 0.30],
            [0.54, 0.56, 0.38],
            [0.74, 0.52, 0.28]
        ],
        elkhorn: [
            [0.86, 0.56, 0.22],
            [0.76, 0.46, 0.20]
        ],
        barrel: [
            [0.68, 0.24, 0.58],
            [0.88, 0.36, 0.16],
            [0.74, 0.52, 0.22]
        ],
        tube: [
            [0.95, 0.72, 0.20],
            [0.88, 0.30, 0.62],
            [0.92, 0.46, 0.22]
        ],
        anemone: anemonePalettes,
        fan: [
            [0.92, 0.26, 0.36],
            [0.96, 0.54, 0.18],
            [0.76, 0.28, 0.68]
        ],
        soft: softPalettes,
        seaweed: [
            [0.24, 0.38, 0.12],
            [0.34, 0.38, 0.10],
            [0.18, 0.32, 0.14]
        ],
        turf: [
            [0.22, 0.34, 0.11],
            [0.32, 0.38, 0.12],
            [0.18, 0.28, 0.12]
        ]
    };

    // 3 distinct mossy coral-encrusted reef boulder tiers (prominent large bommies, mid boulders, small cobbles).
    // Each tier emits a perfectly aligned Stone+HardCoral mesh (solidMat) & Flora+Moss+Sponge mesh (softMat).
    const boulderLarge = buildEncrustedBoulderPair(device, rng, 3.6, 3.2, 3.1, 30, 16, {
        plates: 5, plateR: 0.66, digits: 6, stags: 5, brains: 5, elkhorns: 3,
        barrels: 3, tubes: 4, anemones: 4, fans: 4, softs: 3, seaweed: 8, moss: 22,
        coralS: 0.86, spongeS: 0.78, floraS: 0.70, mossS: 1.25
    }, boulderAllPalettes);
    const boulderMed = buildEncrustedBoulderPair(device, rng, 2.0, 1.72, 1.82, 24, 12, {
        plates: 3, plateR: 0.50, digits: 4, stags: 3, brains: 3, elkhorns: 1,
        barrels: 1, tubes: 3, anemones: 3, fans: 3, softs: 2, seaweed: 6, moss: 15,
        coralS: 0.66, spongeS: 0.60, floraS: 0.56, mossS: 0.96
    }, boulderAllPalettes);
    const boulderSmall = buildEncrustedBoulderPair(device, rng, 1.02, 0.80, 0.92, 18, 10, {
        plates: 0, plateR: 0.0, digits: 2, stags: 2, brains: 2, elkhorns: 0,
        barrels: 0, tubes: 1, anemones: 2, fans: 1, softs: 0, seaweed: 3, moss: 11,
        coralS: 0.44, spongeS: 0.42, floraS: 0.40, mossS: 0.70
    }, boulderAllPalettes);

    const makeBoulderFill = (s, probBase, probPatch, minS, maxS, exp, sampleR, buryScale, yMinScale, yMaxScale) =>
        (ix, iz, k, cell, cx, cz, halfSpan, out, off) => {
            const wx = (ix + 0.08 + hash2i(ix, iz, s + 1) * 0.84) * cell;
            const wz = (iz + 0.08 + hash2i(ix, iz, s + 2) * 0.84) * cell;
            const patch = macroReefPatch(wx, wz);
            if (hash2i(ix, iz, s) > probBase + probPatch * patch) return off;
            const m = edgeAndDepthScale(wx, wz, cx, cz, halfSpan);
            if (m <= 0.04) return off;
            const sl = slopeTilt(wx, wz, sampleR);
            const sc = variedScale(hash2i(ix, iz, s + 3), minS, maxS, exp) * m;
            const yaw = hash2i(ix, iz, s + 4) * Math.PI * 2;
            const sh = 0.88 + hash2i(ix, iz, s + 5) * 0.18;
            const scY = yMinScale + hash2i(ix, iz, s + 6) * (yMaxScale - yMinScale);
            return writeInst(out, off, wx, sl.y - buryScale * sc, wz, sc, yaw, sl.tiltX * 0.25, sl.tiltZ * 0.25, scY, sh, sh * 0.99, sh * 0.98);
        };

    const layers = [
        // 1) Low coralline-encrusted limestone reef base strictly underneath coral garden islands
        makeInstancedLayer(app, 'DeepReefSubBase', subBaseMesh, solidMat, 13.5, 5, 1,
            (ix, iz, k, cell, cx, cz, halfSpan, out, off) => {
                const s = 101;
                const wx = (ix + 0.08 + hash2i(ix, iz, s + 1) * 0.84) * cell;
                const wz = (iz + 0.08 + hash2i(ix, iz, s + 2) * 0.84) * cell;
                const patch = macroReefPatch(wx, wz);
                if (hash2i(ix, iz, s) > 0.16 + 0.62 * patch) return off;
                const m = edgeAndDepthScale(wx, wz, cx, cz, halfSpan);
                if (m <= 0.04) return off;
                const sl = slopeTilt(wx, wz);
                const sc = variedScale(hash2i(ix, iz, s + 3), 0.55, 1.85, 1.4) * m;
                const yaw = hash2i(ix, iz, s + 4) * Math.PI * 2;
                const sh = 0.76 + hash2i(ix, iz, s + 5) * 0.28;
                return writeInst(out, off, wx, sl.centerY - 0.18 * sc, wz, sc, yaw, sl.tiltX * 0.4, sl.tiltZ * 0.4, 0.55 + hash2i(ix, iz, s + 6) * 0.40, sh, sh * 0.96, sh * 0.98);
            }),

        // 2) Occasional hero stacked Acropora table centerpieces (drastically thinned & wildly varied in size!)
        makeInstancedLayer(app, 'DeepReefTableStacks', tableStackMesh, solidMat, 11.0, 5, 1,
            (ix, iz, k, cell, cx, cz, halfSpan, out, off) => {
                const s = 211;
                const wx = (ix + 0.06 + hash2i(ix, iz, s + 1) * 0.88) * cell;
                const wz = (iz + 0.06 + hash2i(ix, iz, s + 2) * 0.88) * cell;
                const patch = macroReefPatch(wx, wz);
                if (hash2i(ix, iz, s) > 0.10 + 0.58 * patch) return off;
                const m = edgeAndDepthScale(wx, wz, cx, cz, halfSpan);
                if (m <= 0.04) return off;
                const sl = slopeTilt(wx, wz);
                const sc = variedScale(hash2i(ix, iz, s + 3), 0.42, 1.65, 1.45) * m;
                const yaw = hash2i(ix, iz, s + 4) * Math.PI * 2;
                const pal = tablePalettes[Math.floor(hash2i(ix, iz, s + 5) * tablePalettes.length)];
                return writeInst(out, off, wx, sl.y - 0.06, wz, sc, yaw, sl.tiltX * 0.35, sl.tiltZ * 0.35, 0.68 + hash2i(ix, iz, s + 6) * 0.52, pal[0], pal[1], pal[2]);
            }),

        // 3) Single scalloped Acropora plate brackets scattered organically across slopes
        makeInstancedLayer(app, 'DeepReefPlateSingles', plateSingleMesh, solidMat, 8.8, 6, 1,
            (ix, iz, k, cell, cx, cz, halfSpan, out, off) => {
                const s = 307;
                const wx = (ix + 0.06 + hash2i(ix, iz, s + 1) * 0.88) * cell;
                const wz = (iz + 0.06 + hash2i(ix, iz, s + 2) * 0.88) * cell;
                const patch = macroReefPatch(wx, wz);
                if (hash2i(ix, iz, s) > 0.10 + 0.58 * patch) return off;
                const m = edgeAndDepthScale(wx, wz, cx, cz, halfSpan);
                if (m <= 0.04) return off;
                const sl = slopeTilt(wx, wz);
                const sc = variedScale(hash2i(ix, iz, s + 3), 0.38, 1.56, 1.45) * m;
                const yaw = hash2i(ix, iz, s + 4) * Math.PI * 2;
                const pal = tablePalettes[Math.floor(hash2i(ix, iz, s + 5) * tablePalettes.length)];
                return writeInst(out, off, wx, sl.centerY - 0.05 + hash2i(ix, iz, s + 6) * 0.42, wz, sc, yaw, sl.tiltX * 0.4 + (hash2i(ix, iz, s + 7) - 0.5) * 0.20, sl.tiltZ * 0.4, 0.85 + hash2i(ix, iz, s + 8) * 0.35, pal[0], pal[1], pal[2]);
            }),

        // 4) Giant hollow fluted barrel/vase sponges (unmistakable vertical reef landmarks!)
        makeInstancedLayer(app, 'DeepReefBarrelSponges', barrelMesh, softMat, 9.6, 5, 1,
            (ix, iz, k, cell, cx, cz, halfSpan, out, off) => {
                const s = 1217;
                const wx = (ix + 0.06 + hash2i(ix, iz, s + 1) * 0.88) * cell;
                const wz = (iz + 0.06 + hash2i(ix, iz, s + 2) * 0.88) * cell;
                const patch = macroReefPatch(wx, wz);
                if (hash2i(ix, iz, s) > 0.12 + 0.60 * patch) return off;
                const m = edgeAndDepthScale(wx, wz, cx, cz, halfSpan);
                if (m <= 0.04) return off;
                const sl = slopeTilt(wx, wz);
                const sc = variedScale(hash2i(ix, iz, s + 3), 0.48, 1.78, 1.4) * m;
                const yaw = hash2i(ix, iz, s + 4) * Math.PI * 2;
                const pal = barrelPalettes[Math.floor(hash2i(ix, iz, s + 5) * barrelPalettes.length)];
                return writeInst(out, off, wx, sl.y - 0.05, wz, sc, yaw, (hash2i(ix, iz, s + 7) - 0.5) * 0.16, (hash2i(ix, iz, s + 8) - 0.5) * 0.16, 0.72 + hash2i(ix, iz, s + 6) * 0.62, pal[0], pal[1], pal[2]);
            }),

        // 5) Colorful chimney organ-pipe tube sponge clusters
        makeInstancedLayer(app, 'DeepReefTubeSponges', tubeMesh, softMat, 8.8, 6, 1,
            (ix, iz, k, cell, cx, cz, halfSpan, out, off) => {
                const s = 1327;
                const wx = (ix + 0.06 + hash2i(ix, iz, s + 1) * 0.88) * cell;
                const wz = (iz + 0.06 + hash2i(ix, iz, s + 2) * 0.88) * cell;
                const patch = macroReefPatch(wx, wz);
                if (hash2i(ix, iz, s) > 0.14 + 0.58 * patch) return off;
                const m = edgeAndDepthScale(wx, wz, cx, cz, halfSpan);
                if (m <= 0.04) return off;
                const sl = slopeTilt(wx, wz);
                const sc = variedScale(hash2i(ix, iz, s + 3), 0.44, 1.68, 1.4) * m;
                const yaw = hash2i(ix, iz, s + 4) * Math.PI * 2;
                const pal = tubePalettes[Math.floor(hash2i(ix, iz, s + 5) * tubePalettes.length)];
                return writeInst(out, off, wx, sl.y - 0.04, wz, sc, yaw, sl.tiltX * 0.35, sl.tiltZ * 0.35, 0.75 + hash2i(ix, iz, s + 6) * 0.65, pal[0], pal[1], pal[2]);
            }),

        // 6) Sweeping palmate elkhorn coral fronds
        makeInstancedLayer(app, 'DeepReefElkhornCorals', elkhornMesh, softMat, 9.6, 5, 1,
            (ix, iz, k, cell, cx, cz, halfSpan, out, off) => {
                const s = 1439;
                const wx = (ix + 0.06 + hash2i(ix, iz, s + 1) * 0.88) * cell;
                const wz = (iz + 0.06 + hash2i(ix, iz, s + 2) * 0.88) * cell;
                const patch = macroReefPatch(wx, wz);
                if (hash2i(ix, iz, s) > 0.12 + 0.58 * patch) return off;
                const m = edgeAndDepthScale(wx, wz, cx, cz, halfSpan);
                if (m <= 0.04) return off;
                const sl = slopeTilt(wx, wz);
                const sc = variedScale(hash2i(ix, iz, s + 3), 0.48, 1.65, 1.4) * m;
                const yaw = hash2i(ix, iz, s + 4) * Math.PI * 2;
                const pal = elkhornPalettes[Math.floor(hash2i(ix, iz, s + 5) * elkhornPalettes.length)];
                return writeInst(out, off, wx, sl.y - 0.05, wz, sc, yaw, sl.tiltX * 0.3, sl.tiltZ * 0.3, 0.72 + hash2i(ix, iz, s + 6) * 0.52, pal[0], pal[1], pal[2]);
            }),

        // 7) Stubby cream-tipped digitate rosettes (Acropora humilis / Pocillopora)
        makeInstancedLayer(app, 'DeepReefDigitClusters', digitMesh, solidMat, 7.0, 6, 1,
            (ix, iz, k, cell, cx, cz, halfSpan, out, off) => {
                const s = 419;
                const wx = (ix + 0.06 + hash2i(ix, iz, s + 1) * 0.88) * cell;
                const wz = (iz + 0.06 + hash2i(ix, iz, s + 2) * 0.88) * cell;
                const patch = macroReefPatch(wx, wz);
                if (hash2i(ix, iz, s) > 0.14 + 0.60 * patch) return off;
                const m = edgeAndDepthScale(wx, wz, cx, cz, halfSpan);
                if (m <= 0.04) return off;
                const sl = slopeTilt(wx, wz);
                const sc = variedScale(hash2i(ix, iz, s + 3), 0.42, 1.54, 1.45) * m;
                const yaw = hash2i(ix, iz, s + 4) * Math.PI * 2;
                const pal = digitPalettes[Math.floor(hash2i(ix, iz, s + 5) * digitPalettes.length)];
                return writeInst(out, off, wx, sl.y - 0.04 + hash2i(ix, iz, s + 6) * 0.16, wz, sc, yaw, sl.tiltX * 0.45, sl.tiltZ * 0.45, 0.76 + hash2i(ix, iz, s + 7) * 0.48, pal[0], pal[1], pal[2]);
            }),

        // 8) Delicate crooked staghorn antler clumps
        makeInstancedLayer(app, 'DeepReefStaghornBeds', stagMesh, solidMat, 7.4, 6, 1,
            (ix, iz, k, cell, cx, cz, halfSpan, out, off) => {
                const s = 523;
                const wx = (ix + 0.06 + hash2i(ix, iz, s + 1) * 0.88) * cell;
                const wz = (iz + 0.06 + hash2i(ix, iz, s + 2) * 0.88) * cell;
                const patch = macroReefPatch(wx, wz);
                if (hash2i(ix, iz, s) > 0.14 + 0.58 * patch) return off;
                const m = edgeAndDepthScale(wx, wz, cx, cz, halfSpan);
                if (m <= 0.04) return off;
                const sl = slopeTilt(wx, wz);
                const sc = variedScale(hash2i(ix, iz, s + 3), 0.44, 1.52, 1.45) * m;
                const yaw = hash2i(ix, iz, s + 4) * Math.PI * 2;
                const pal = stagPalettes[Math.floor(hash2i(ix, iz, s + 5) * stagPalettes.length)];
                return writeInst(out, off, wx, sl.y - 0.04, wz, sc, yaw, sl.tiltX * 0.35, sl.tiltZ * 0.35, 0.74 + hash2i(ix, iz, s + 6) * 0.54, pal[0], pal[1], pal[2]);
            }),

        // 9) Massive grooved brain coral domes (ranging from tiny pebbles to giant 1.6m domes)
        makeInstancedLayer(app, 'DeepReefBrainDomes', brainMesh, solidMat, 8.2, 6, 1,
            (ix, iz, k, cell, cx, cz, halfSpan, out, off) => {
                const s = 631;
                const wx = (ix + 0.06 + hash2i(ix, iz, s + 1) * 0.88) * cell;
                const wz = (iz + 0.06 + hash2i(ix, iz, s + 2) * 0.88) * cell;
                const patch = macroReefPatch(wx, wz);
                if (hash2i(ix, iz, s) > 0.14 + 0.58 * patch) return off;
                const m = edgeAndDepthScale(wx, wz, cx, cz, halfSpan);
                if (m <= 0.04) return off;
                const sl = slopeTilt(wx, wz);
                const sc = variedScale(hash2i(ix, iz, s + 3), 0.40, 1.72, 1.45) * m;
                const yaw = hash2i(ix, iz, s + 4) * Math.PI * 2;
                const pal = brainPalettes[Math.floor(hash2i(ix, iz, s + 5) * brainPalettes.length)];
                return writeInst(out, off, wx, sl.y - 0.06 * sc, wz, sc, yaw, sl.tiltX * 0.5, sl.tiltZ * 0.5, 0.68 + hash2i(ix, iz, s + 6) * 0.48, pal[0], pal[1], pal[2]);
            }),

        // 10) Swaying glowing sea anemone rosettes
        makeInstancedLayer(app, 'DeepReefAnemones', anemoneMesh, softMat, 8.2, 6, 1,
            (ix, iz, k, cell, cx, cz, halfSpan, out, off) => {
                const s = 1553;
                const wx = (ix + 0.06 + hash2i(ix, iz, s + 1) * 0.88) * cell;
                const wz = (iz + 0.06 + hash2i(ix, iz, s + 2) * 0.88) * cell;
                const patch = macroReefPatch(wx, wz);
                if (hash2i(ix, iz, s) > 0.14 + 0.56 * patch) return off;
                const m = edgeAndDepthScale(wx, wz, cx, cz, halfSpan);
                if (m <= 0.04) return off;
                const sl = slopeTilt(wx, wz);
                const sc = variedScale(hash2i(ix, iz, s + 3), 0.48, 1.50, 1.4) * m;
                const yaw = hash2i(ix, iz, s + 4) * Math.PI * 2;
                const pal = anemonePalettes[Math.floor(hash2i(ix, iz, s + 5) * anemonePalettes.length)];
                return writeInst(out, off, wx, sl.y - 0.03 * sc, wz, sc, yaw, sl.tiltX * 0.4, sl.tiltZ * 0.4, 0.78 + hash2i(ix, iz, s + 6) * 0.42, pal[0], pal[1], pal[2]);
            }),

        // 11) Soft fleshy finger/leather corals
        makeInstancedLayer(app, 'DeepReefSoftCorals', fingerMesh, softMat, 8.8, 5, 1,
            (ix, iz, k, cell, cx, cz, halfSpan, out, off) => {
                const s = 743;
                const wx = (ix + 0.06 + hash2i(ix, iz, s + 1) * 0.88) * cell;
                const wz = (iz + 0.06 + hash2i(ix, iz, s + 2) * 0.88) * cell;
                const patch = macroReefPatch(wx, wz);
                if (hash2i(ix, iz, s) > 0.14 + 0.56 * patch) return off;
                const m = edgeAndDepthScale(wx, wz, cx, cz, halfSpan);
                if (m <= 0.04) return off;
                const sl = slopeTilt(wx, wz);
                const sc = variedScale(hash2i(ix, iz, s + 3), 0.44, 1.56, 1.4) * m;
                const yaw = hash2i(ix, iz, s + 4) * Math.PI * 2;
                const pal = softPalettes[Math.floor(hash2i(ix, iz, s + 5) * softPalettes.length)];
                return writeInst(out, off, wx, sl.y - 0.06 * sc, wz, sc, yaw, sl.tiltX * 0.4, sl.tiltZ * 0.4, 0.76 + hash2i(ix, iz, s + 6) * 0.46, pal[0], pal[1], pal[2]);
            }),

        // 12) Delicate lacy gorgonian sea fans
        makeInstancedLayer(app, 'DeepReefSeaFans', fanMesh, softMat, 9.2, 5, 1,
            (ix, iz, k, cell, cx, cz, halfSpan, out, off) => {
                const s = 857;
                const wx = (ix + 0.06 + hash2i(ix, iz, s + 1) * 0.88) * cell;
                const wz = (iz + 0.06 + hash2i(ix, iz, s + 2) * 0.88) * cell;
                const patch = macroReefPatch(wx, wz);
                if (hash2i(ix, iz, s) > 0.12 + 0.58 * patch) return off;
                const m = edgeAndDepthScale(wx, wz, cx, cz, halfSpan);
                if (m <= 0.04) return off;
                const sl = slopeTilt(wx, wz);
                const sc = variedScale(hash2i(ix, iz, s + 3), 0.48, 1.62, 1.4) * m;
                const yaw = hash2i(ix, iz, s + 4) * Math.PI * 2;
                const pal = fanPalettes[Math.floor(hash2i(ix, iz, s + 5) * fanPalettes.length)];
                return writeInst(out, off, wx, sl.y - 0.04 * sc, wz, sc, yaw, sl.tiltX * 0.35, sl.tiltZ * 0.35, 0.78 + hash2i(ix, iz, s + 6) * 0.44, pal[0], pal[1], pal[2]);
            }),

        // 13) Flowing ruffled kelp / Sargassum seaweed clumps swaying gracefully over crevices
        makeInstancedLayer(app, 'DeepReefSeaweed', seaweedMesh, softMat, 6.2, 7, 1,
            (ix, iz, k, cell, cx, cz, halfSpan, out, off) => {
                const s = 967;
                const wx = (ix + 0.06 + hash2i(ix, iz, s + 1) * 0.88) * cell;
                const wz = (iz + 0.06 + hash2i(ix, iz, s + 2) * 0.88) * cell;
                const patch = macroReefPatch(wx, wz);
                if (hash2i(ix, iz, s) > 0.20 + 0.62 * patch) return off;
                const m = edgeAndDepthScale(wx, wz, cx, cz, halfSpan);
                if (m <= 0.04) return off;
                const sl = slopeTilt(wx, wz);
                const sc = variedScale(hash2i(ix, iz, s + 3), 0.46, 1.66, 1.4) * m;
                const yaw = hash2i(ix, iz, s + 4) * Math.PI * 2;
                const pal = seaweedPalettes[Math.floor(hash2i(ix, iz, s + 5) * seaweedPalettes.length)];
                return writeInst(out, off, wx, sl.centerY - 0.04, wz, sc, yaw, 0, 0, 0.72 + hash2i(ix, iz, s + 6) * 0.62, pal[0], pal[1], pal[2]);
            }),

        // 14) Sparse feathery reef turf tufts tucked along reef-garden edges & sandy hollows
        makeInstancedLayer(app, 'DeepReefTurf', turfMesh, softMat, 5.0, 8, 1,
            (ix, iz, k, cell, cx, cz, halfSpan, out, off) => {
                const s = 1093;
                const wx = (ix + 0.06 + hash2i(ix, iz, s + 1) * 0.88) * cell;
                const wz = (iz + 0.06 + hash2i(ix, iz, s + 2) * 0.88) * cell;
                const patch = macroReefPatch(wx, wz);
                if (hash2i(ix, iz, s) > 0.24 + 0.60 * patch) return off;
                const m = edgeAndDepthScale(wx, wz, cx, cz, halfSpan);
                if (m <= 0.04) return off;
                const sl = slopeTilt(wx, wz);
                const sc = variedScale(hash2i(ix, iz, s + 3), 0.48, 1.48, 1.4) * m;
                const yaw = hash2i(ix, iz, s + 4) * Math.PI * 2;
                const pal = turfPalettes[Math.floor(hash2i(ix, iz, s + 5) * turfPalettes.length)];
                return writeInst(out, off, wx, sl.centerY - 0.04, wz, sc, yaw, 0, 0, 0.75 + hash2i(ix, iz, s + 6) * 0.50, pal[0], pal[1], pal[2]);
            }),

        // 15-20) Occasional large hero bommies, medium boulders & small mossy cobbles heavily encrusted in corals & moss
        makeInstancedLayer(app, 'DeepReefBoulderStoneLarge', boulderLarge.stoneMesh, solidMat, 28.0, 2, 1,
            makeBoulderFill(1609, 0.22, 0.34, 0.70, 1.48, 1.3, 2.2, 0.22, 0.82, 1.24)),
        makeInstancedLayer(app, 'DeepReefBoulderFloraLarge', boulderLarge.floraMesh, softMat, 28.0, 2, 1,
            makeBoulderFill(1609, 0.22, 0.34, 0.70, 1.48, 1.3, 2.2, 0.22, 0.82, 1.24)),
        makeInstancedLayer(app, 'DeepReefBoulderStoneMed', boulderMed.stoneMesh, solidMat, 17.5, 3, 1,
            makeBoulderFill(1721, 0.20, 0.36, 0.62, 1.42, 1.3, 1.4, 0.18, 0.78, 1.22)),
        makeInstancedLayer(app, 'DeepReefBoulderFloraMed', boulderMed.floraMesh, softMat, 17.5, 3, 1,
            makeBoulderFill(1721, 0.20, 0.36, 0.62, 1.42, 1.3, 1.4, 0.18, 0.78, 1.22)),
        makeInstancedLayer(app, 'DeepReefBoulderStoneSmall', boulderSmall.stoneMesh, solidMat, 11.5, 4, 1,
            makeBoulderFill(1831, 0.22, 0.38, 0.58, 1.54, 1.35, 0.9, 0.10, 0.74, 1.22)),
        makeInstancedLayer(app, 'DeepReefBoulderFloraSmall', boulderSmall.floraMesh, softMat, 11.5, 4, 1,
            makeBoulderFill(1831, 0.22, 0.38, 0.58, 1.54, 1.35, 0.9, 0.10, 0.74, 1.22))
    ];

    // --- Atmospheric underwater VFX: drifting sunbeams, rising bubbles, marine snow & roaming reef fish ---
    const bubbleMat = new ShaderMaterial({
        uniqueName: 'UnderwaterBubbles_v4',
        attributes: { vertex_position: SEMANTIC_POSITION, vertex_texCoord0: SEMANTIC_TEXCOORD0, vertex_color: SEMANTIC_COLOR },
        vertexGLSL: VFX_VS,
        fragmentGLSL: BUBBLE_FS
    });
    bubbleMat.blendType = BLEND_NORMAL;
    bubbleMat.depthWrite = false;
    bubbleMat.cull = CULLFACE_NONE;
    bubbleMat.setParameter('uOpacity', 0.0);

    const snowMat = new ShaderMaterial({
        uniqueName: 'UnderwaterMarineSnow_v4',
        attributes: { vertex_position: SEMANTIC_POSITION, vertex_texCoord0: SEMANTIC_TEXCOORD0, vertex_color: SEMANTIC_COLOR },
        vertexGLSL: VFX_VS,
        fragmentGLSL: SNOW_FS
    });
    snowMat.blendType = BLEND_NORMAL;
    snowMat.depthWrite = false;
    snowMat.cull = CULLFACE_NONE;
    snowMat.setParameter('uOpacity', 0.0);

    const rayMat = new ShaderMaterial({
        uniqueName: 'UnderwaterGodRays_v4',
        attributes: { vertex_position: SEMANTIC_POSITION, vertex_texCoord0: SEMANTIC_TEXCOORD0, vertex_color: SEMANTIC_COLOR },
        vertexGLSL: VFX_VS,
        fragmentGLSL: RAY_FS
    });
    rayMat.blendType = BLEND_ADDITIVE;
    rayMat.depthWrite = false;
    rayMat.cull = CULLFACE_NONE;
    rayMat.setParameter('uOpacity', 0.0);
    rayMat.setParameter('uTime', 0.0);

    const fishMat = new ShaderMaterial({
        uniqueName: 'UnderwaterFishSchool_v4',
        attributes: { vertex_position: SEMANTIC_POSITION, vertex_texCoord0: SEMANTIC_TEXCOORD0, vertex_color: SEMANTIC_COLOR },
        vertexGLSL: VFX_VS,
        fragmentGLSL: FISH_FS
    });
    fishMat.blendType = BLEND_NORMAL;
    fishMat.depthWrite = false;
    fishMat.cull = CULLFACE_NONE;
    fishMat.setParameter('uOpacity', 0.0);
    fishMat.setParameter('uStorm', 0.0);
    fishMat.setParameter('uLightningFlash', 0.0);

    const MAX_BUBBLES = 140;
    const SNOW_COUNT = 280;
    const RAY_COUNT = 8;
    const FISH_COUNT = 78;

    const bubblesMesh = makeDynamicMesh(app, 'UnderwaterBubbles', MAX_BUBBLES * 6, bubbleMat, 14);
    const snowMesh = makeDynamicMesh(app, 'UnderwaterMarineSnow', SNOW_COUNT * 6, snowMat, 12);
    const rayMesh = makeDynamicMesh(app, 'UnderwaterGodRays', RAY_COUNT * 6, rayMat, 11);
    const fishMesh = makeDynamicMesh(app, 'UnderwaterFishSchool', FISH_COUNT * 6, fishMat, 13);

    const bubbles = [];
    let bubbleAccum = 0;
    let ventAccum = 0;
    let vfxAnchorX = -114.0;
    let vfxAnchorZ = -158.0;
    let vents = [];
    let rays = [];
    let fish = [];

    const fishPalettes = [
        [1.00, 0.48, 0.10],
        [0.98, 0.84, 0.18],
        [0.18, 0.68, 0.96],
        [0.08, 0.12, 0.16]
    ];

    const rebuildVfxAround = (ax, az) => {
        vfxAnchorX = ax;
        vfxAnchorZ = az;
        vents = [
            [ax - 4.2, sampleCoastHeight(ax - 4.2, az - 2.0) + 0.4, az - 2.0],
            [ax + 5.6, sampleCoastHeight(ax + 5.6, az - 6.0) + 0.4, az - 6.0],
            [ax - 6.8, sampleCoastHeight(ax - 6.8, az - 10.0) + 0.4, az - 10.0],
            [ax + 3.4, sampleCoastHeight(ax + 3.4, az - 13.5) + 0.4, az - 13.5]
        ];
        rays = [
            { x: ax - 6.5, z: az - 2.0, slantX: 2.2, slantZ: -1.4, wTop: 0.30, wBot: 1.35, len: 10.5, ph: 0.4, a: 0.044 },
            { x: ax + 1.0, z: az - 4.5, slantX: 2.5, slantZ: -1.2, wTop: 0.26, wBot: 1.25, len: 11.2, ph: 1.7, a: 0.050 },
            { x: ax - 3.2, z: az - 9.8, slantX: 2.8, slantZ: -1.6, wTop: 0.38, wBot: 1.65, len: 12.0, ph: 2.9, a: 0.042 },
            { x: ax + 6.8, z: az - 7.2, slantX: 2.4, slantZ: -1.0, wTop: 0.28, wBot: 1.30, len: 11.6, ph: 4.1, a: 0.038 },
            { x: ax - 8.8, z: az - 12.5, slantX: 2.6, slantZ: -1.5, wTop: 0.34, wBot: 1.50, len: 12.0, ph: 5.0, a: 0.040 },
            { x: ax + 2.5, z: az - 15.5, slantX: 3.0, slantZ: -1.8, wTop: 0.40, wBot: 1.75, len: 12.8, ph: 0.9, a: 0.034 },
            { x: ax + 8.5, z: az - 1.0, slantX: 2.1, slantZ: -1.1, wTop: 0.24, wBot: 1.15, len: 10.2, ph: 3.3, a: 0.036 },
            { x: ax - 4.5, z: az - 19.5, slantX: 2.9, slantZ: -1.4, wTop: 0.36, wBot: 1.60, len: 13.0, ph: 2.2, a: 0.030 }
        ];
        const schoolCenters = [
            [ax - 2.4, az - 4.0, 3.6],
            [ax - 6.8, az - 10.5, 4.0],
            [ax + 5.2, az - 5.5, 3.4],
            [ax + 1.0, az - 14.5, 4.2]
        ];
        fish = Array.from({ length: FISH_COUNT }, (_, i) => {
            const sc = schoolCenters[i % schoolCenters.length];
            const bed = sampleCoastHeight(sc[0], sc[1]);
            const col = fishPalettes[(i + Math.floor(i / 4)) % fishPalettes.length];
            return {
                cx: sc[0],
                cy: Math.min(-2.2, bed + 2.2 + rng() * 2.2),
                cz: sc[1],
                rad: sc[2] * (0.45 + rng() * 0.95),
                ang: rng() * Math.PI * 2,
                spd: (0.28 + rng() * 0.36) * (rng() < 0.5 ? 1 : -1),
                yOff: (rng() - 0.5) * 1.4,
                sz: 0.14 + rng() * 0.20,
                col,
                ph: rng() * Math.PI * 2
            };
        });
    };
    rebuildVfxAround(vfxAnchorX, vfxAnchorZ);

    const snowMotes = Array.from({ length: SNOW_COUNT }, () => ({
        rx: (rng() - 0.5) * 24.0,
        ry: (rng() - 0.5) * 10.0,
        rz: (rng() - 0.5) * 24.0,
        sz: 0.015 + rng() * 0.022,
        ph: rng() * Math.PI * 2,
        spd: 0.14 + rng() * 0.22,
        a: 0.18 + rng() * 0.24
    }));

    const tmpPos = new Vec3();
    const coralHits = [];
    let curTime = 0;

    // Exact deterministic mirror of solid coral/sponge/boulder layer hashes (fixes NaN multiply bug & matches 20-layer layout!)
    const pushLayerColliders = (px, pz, cell, s, probFn, minS, maxS, exp, radMul, topFn, minYOffFn, maxDist = 4.2, jitterLo = 0.06, jitterSpan = 0.88, sampleR = 0.8) => {
        const cx = Math.floor(px / cell);
        const cz = Math.floor(pz / cell);
        for (let dz = -1; dz <= 1; dz++) {
            const iz = cz + dz;
            for (let dx = -1; dx <= 1; dx++) {
                const ix = cx + dx;
                const wx = (ix + jitterLo + hash2i(ix, iz, s + 1) * jitterSpan) * cell;
                const wz = (iz + jitterLo + hash2i(ix, iz, s + 2) * jitterSpan) * cell;
                if (Math.abs(wx - px) > maxDist || Math.abs(wz - pz) > maxDist) continue;
                const patch = macroReefPatch(wx, wz);
                if (hash2i(ix, iz, s) > probFn(patch)) continue;
                if (Math.abs(wx) > WORLD_LIMIT || Math.abs(wz) > WORLD_LIMIT) continue;
                const h = sampleCoastHeight(wx, wz);
                if (h > DEEP_REEF_START) continue;
                const m = smoothstep(DEEP_REEF_START, DEEP_REEF_FULL, h);
                if (m <= 0.04) continue;
                const sl = slopeTilt(wx, wz, sampleR);
                const raw = variedScale(hash2i(ix, iz, s + 3), minS, maxS, exp) * m;
                const r6 = hash2i(ix, iz, s + 6);
                const baseY = minYOffFn(sl, raw, r6);
                coralHits.push({
                    x: wx,
                    z: wz,
                    r: raw * radMul,
                    minY: baseY - 0.35,
                    maxY: topFn(baseY, raw, r6)
                });
            }
        }
    };

    const getCoralObstaclesNear = (px, pz) => {
        coralHits.length = 0;
        if (Math.abs(px) > WORLD_LIMIT || Math.abs(pz) > WORLD_LIMIT) return coralHits;
        if (sampleCoastHeight(px, pz) > DEEP_REEF_START + 2.5) return coralHits;
        pushLayerColliders(px, pz, 11.0, 211, (p) => 0.10 + 0.58 * p, 0.42, 1.65, 1.45, 1.48,
            (by, raw, r6) => by + (0.68 + r6 * 0.52) * raw * 0.96, (sl) => sl.y - 0.06);
        pushLayerColliders(px, pz, 8.8, 307, (p) => 0.10 + 0.58 * p, 0.38, 1.56, 1.45, 1.18,
            (by, raw) => by + raw * 0.44, (sl, _r, r6) => sl.centerY - 0.05 + r6 * 0.42);
        pushLayerColliders(px, pz, 9.6, 1217, (p) => 0.12 + 0.60 * p, 0.48, 1.78, 1.4, 0.64,
            (by, raw, r6) => by + (0.72 + r6 * 0.62) * raw * 1.25, (sl) => sl.y - 0.05);
        pushLayerColliders(px, pz, 8.8, 1327, (p) => 0.14 + 0.58 * p, 0.44, 1.68, 1.4, 0.45,
            (by, raw, r6) => by + (0.75 + r6 * 0.65) * raw * 1.30, (sl) => sl.y - 0.04);
        pushLayerColliders(px, pz, 9.6, 1439, (p) => 0.12 + 0.58 * p, 0.48, 1.65, 1.4, 0.95,
            (by, raw, r6) => by + (0.72 + r6 * 0.52) * raw * 0.92, (sl) => sl.y - 0.05);
        pushLayerColliders(px, pz, 7.0, 419, (p) => 0.14 + 0.60 * p, 0.42, 1.54, 1.45, 0.72,
            (by, raw, r6) => by + (0.76 + r6 * 0.48) * raw * 0.72, (sl, _r, r6) => sl.y - 0.04 + r6 * 0.16);
        pushLayerColliders(px, pz, 7.4, 523, (p) => 0.14 + 0.58 * p, 0.44, 1.52, 1.45, 0.78,
            (by, raw, r6) => by + (0.74 + r6 * 0.54) * raw * 0.90, (sl) => sl.y - 0.04);
        pushLayerColliders(px, pz, 8.2, 631, (p) => 0.14 + 0.58 * p, 0.40, 1.72, 1.45, 0.92,
            (by, raw, r6) => by + (0.68 + r6 * 0.48) * raw * 0.54, (sl, raw) => sl.y - 0.06 * raw);
        // Solid boulder bommies (large, medium, small) matched verbatim to makeBoulderFill & enlarged sculpted cores.
        pushLayerColliders(px, pz, 28.0, 1609, (p) => 0.22 + 0.34 * p, 0.70, 1.48, 1.3, 3.25,
            (by, raw, r6) => by + (0.82 + r6 * 0.42) * raw * 3.45, (sl, raw) => sl.y - 0.22 * raw, 9.5, 0.08, 0.84, 2.2);
        pushLayerColliders(px, pz, 17.5, 1721, (p) => 0.20 + 0.36 * p, 0.62, 1.42, 1.3, 1.85,
            (by, raw, r6) => by + (0.78 + r6 * 0.44) * raw * 1.85, (sl, raw) => sl.y - 0.18 * raw, 6.5, 0.08, 0.84, 1.4);
        pushLayerColliders(px, pz, 11.5, 1831, (p) => 0.22 + 0.38 * p, 0.58, 1.54, 1.35, 0.94,
            (by, raw, r6) => by + (0.74 + r6 * 0.48) * raw * 0.90, (sl, raw) => sl.y - 0.10 * raw, 4.5, 0.08, 0.84, 0.9);
        return coralHits;
    };

    return {
        getCoralObstaclesNear,
        get counts() {
            const out = { totalInstances: 0 };
            for (const l of layers) {
                out[l.entity.name] = l.activeCount;
                out.totalInstances += l.activeCount;
            }
            return out;
        },
        get texturesReady() {
            return texturesReady;
        },
        syncSky(skySystem) {
            const sync = (m) => {
                m.setParameter('uSunDir', skySystem.sunDirectionArray);
                m.setParameter('uSunColor', skySystem.sunColorArray);
                m.setParameter('uSunIntensity', skySystem.sunIntensity);
            };
            sync(solidMat);
            sync(softMat);
        },
        update(dt, time, uwBlend, stormIntensity, lightningFlash, player, uwDepth = 0.0) {
            curTime = time;
            solidMat.setParameter('uTime', curTime);
            softMat.setParameter('uTime', curTime);
            solidMat.setParameter('uUnderwaterBlend', uwBlend);
            solidMat.setParameter('uUwDepth', uwDepth);
            solidMat.setParameter('uStorm', stormIntensity);
            solidMat.setParameter('uLightningFlash', lightningFlash);
            softMat.setParameter('uUnderwaterBlend', uwBlend);
            softMat.setParameter('uUwDepth', uwDepth);
            softMat.setParameter('uStorm', stormIntensity);
            softMat.setParameter('uLightningFlash', lightningFlash);

            const camPos = cameraEntity.getPosition();
            for (let i = 0; i < layers.length; i++) {
                layers[i].rebuildAround(camPos.x, camPos.z);
            }

            const active = uwBlend > 0.02;
            bubblesMesh.entity.enabled = active;
            snowMesh.entity.enabled = active;
            rayMesh.entity.enabled = active && stormIntensity < 0.85;
            fishMesh.entity.enabled = active;
            if (!active) {
                bubbles.length = 0;
                return;
            }

            if (Math.hypot(camPos.x - vfxAnchorX, camPos.z - vfxAnchorZ) > 26.0) {
                rebuildVfxAround(camPos.x, camPos.z);
            }

            const camRight = cameraEntity.right;
            const camUp = cameraEntity.up;
            const depthDim = Math.exp(-Math.max(0.0, Math.max(uwDepth, -camPos.y) - 8.0) * 0.042);
            const stormFade = (1.0 - stormIntensity * 0.88) * depthDim;

            if (dt > 0) {
                if (player?.state?.isDiving) {
                    player.entity.getPosition(tmpPos);
                    bubbleAccum += dt * 42.0;
                    while (bubbleAccum >= 1.0 && bubbles.length < MAX_BUBBLES) {
                        bubbleAccum -= 1.0;
                        const yaw = player.state.yaw || 0;
                        bubbles.push({
                            x: tmpPos.x + Math.sin(yaw) * 0.30 + (rng() - 0.5) * 0.22,
                            y: tmpPos.y + 0.88 + (rng() - 0.5) * 0.12,
                            z: tmpPos.z + Math.cos(yaw) * 0.30 + (rng() - 0.5) * 0.22,
                            vy: 0.72 + rng() * 0.60,
                            r: 0.020 + rng() * 0.042,
                            ph: rng() * Math.PI * 2,
                            a: 0.55 + rng() * 0.35
                        });
                    }
                }
                if (sampleCoastHeight(vfxAnchorX, vfxAnchorZ) <= DEEP_REEF_START) {
                    ventAccum += dt * 24.0;
                    while (ventAccum >= 1.0 && bubbles.length < MAX_BUBBLES) {
                        ventAccum -= 1.0;
                        const v = vents[Math.floor(rng() * vents.length)];
                        bubbles.push({
                            x: v[0] + (rng() - 0.5) * 0.9,
                            y: v[1],
                            z: v[2] + (rng() - 0.5) * 0.9,
                            vy: 0.55 + rng() * 0.55,
                            r: 0.016 + rng() * 0.036,
                            ph: rng() * Math.PI * 2,
                            a: 0.42 + rng() * 0.34
                        });
                    }
                }
            }

            const bArr = bubblesMesh.data;
            let bOff = 0;
            for (let i = bubbles.length - 1; i >= 0; i--) {
                const b = bubbles[i];
                b.y += b.vy * dt;
                b.x += Math.sin(curTime * 4.2 + b.ph) * 0.24 * dt;
                b.z += Math.cos(curTime * 3.7 + b.ph) * 0.24 * dt;
                b.r += 0.011 * dt;
                if (b.y >= -0.05) {
                    bubbles.splice(i, 1);
                    continue;
                }
                const rx = camRight.x * b.r, ry = camRight.y * b.r, rz = camRight.z * b.r;
                const ux = camUp.x * b.r, uy = camUp.y * b.r, uz = camUp.z * b.r;
                bOff = writeV(bArr, bOff, b.x - rx - ux, b.y - ry - uy, b.z - rz - uz, 0, 0, 1, 1, 1, b.a);
                bOff = writeV(bArr, bOff, b.x + rx - ux, b.y + ry - uy, b.z + rz - uz, 1, 0, 1, 1, 1, b.a);
                bOff = writeV(bArr, bOff, b.x + rx + ux, b.y + ry + uy, b.z + rz + uz, 1, 1, 1, 1, 1, b.a);
                bOff = writeV(bArr, bOff, b.x - rx - ux, b.y - ry - uy, b.z - rz - uz, 0, 0, 1, 1, 1, b.a);
                bOff = writeV(bArr, bOff, b.x + rx + ux, b.y + ry + uy, b.z + rz + uz, 1, 1, 1, 1, 1, b.a);
                bOff = writeV(bArr, bOff, b.x - rx + ux, b.y - ry + uy, b.z - rz + uz, 0, 1, 1, 1, 1, b.a);
            }
            bubblesMesh.vb.setData(bArr);
            bubblesMesh.mesh.primitive[0].count = bOff / 9;
            bubbleMat.setParameter('uOpacity', uwBlend * (0.40 + 0.60 * depthDim));

            const sArr = snowMesh.data;
            let sOff = 0;
            for (let i = 0; i < SNOW_COUNT; i++) {
                const m = snowMotes[i];
                m.ry -= m.spd * 0.25 * dt;
                m.rx += Math.sin(curTime * 0.55 + m.ph) * 0.22 * dt;
                if (m.ry < -5.0) m.ry = 5.0;
                const px = camPos.x + m.rx;
                const py = Math.min(-0.18, camPos.y + m.ry);
                const pz = camPos.z + m.rz;
                const rx = camRight.x * m.sz, ry = camRight.y * m.sz, rz = camRight.z * m.sz;
                const ux = camUp.x * m.sz, uy = camUp.y * m.sz, uz = camUp.z * m.sz;
                sOff = writeV(sArr, sOff, px - rx - ux, py - ry - uy, pz - rz - uz, 0, 0, 0.72, 0.90, 0.98, m.a);
                sOff = writeV(sArr, sOff, px + rx - ux, py + ry - uy, pz + rz - uz, 1, 0, 0.72, 0.90, 0.98, m.a);
                sOff = writeV(sArr, sOff, px + rx + ux, py + ry + uy, pz + rz + uz, 1, 1, 0.72, 0.90, 0.98, m.a);
                sOff = writeV(sArr, sOff, px - rx - ux, py - ry - uy, pz - rz - uz, 0, 0, 0.72, 0.90, 0.98, m.a);
                sOff = writeV(sArr, sOff, px + rx + ux, py + ry + uy, pz + rz + uz, 1, 1, 0.72, 0.90, 0.98, m.a);
                sOff = writeV(sArr, sOff, px - rx + ux, py - ry + uy, pz - rz + uz, 0, 1, 0.72, 0.90, 0.98, m.a);
            }
            snowMesh.vb.setData(sArr);
            snowMesh.mesh.primitive[0].count = sOff / 9;
            snowMat.setParameter('uOpacity', uwBlend * (0.35 + 0.65 * stormFade));

            if (rayMesh.entity.enabled) {
                const rArr = rayMesh.data;
                let rOff = 0;
                for (let i = 0; i < RAY_COUNT; i++) {
                    const ryObj = rays[i];
                    const pulse = 0.68 + 0.32 * Math.sin(curTime * 0.62 + ryObj.ph);
                    const sway = Math.sin(curTime * 0.38 + ryObj.ph) * 0.65;
                    const topX = ryObj.x + sway;
                    const topY = -0.15;
                    const topZ = ryObj.z + Math.cos(curTime * 0.31 + ryObj.ph) * 0.45;
                    const botX = topX + ryObj.slantX;
                    const botY = -ryObj.len;
                    const botZ = topZ + ryObj.slantZ;
                    const rxT = camRight.x * ryObj.wTop, rzT = camRight.z * ryObj.wTop;
                    const rxB = camRight.x * ryObj.wBot, rzB = camRight.z * ryObj.wBot;
                    const a = ryObj.a * pulse;
                    rOff = writeV(rArr, rOff, botX - rxB, botY, botZ - rzB, 0, 0, 0.28, 0.80, 0.98, a);
                    rOff = writeV(rArr, rOff, botX + rxB, botY, botZ + rzB, 1, 0, 0.28, 0.80, 0.98, a);
                    rOff = writeV(rArr, rOff, topX + rxT, topY, topZ + rzT, 1, 1, 0.28, 0.80, 0.98, a);
                    rOff = writeV(rArr, rOff, botX - rxB, botY, botZ - rzB, 0, 0, 0.28, 0.80, 0.98, a);
                    rOff = writeV(rArr, rOff, topX + rxT, topY, topZ + rzT, 1, 1, 0.28, 0.80, 0.98, a);
                    rOff = writeV(rArr, rOff, topX - rxT, topY, topZ - rzT, 0, 1, 0.28, 0.80, 0.98, a);
                }
                rayMesh.vb.setData(rArr);
                rayMesh.mesh.primitive[0].count = rOff / 9;
                rayMat.setParameter('uOpacity', uwBlend * stormFade);
                rayMat.setParameter('uTime', curTime);
            }

            const fArr = fishMesh.data;
            let fOff = 0;
            for (let i = 0; i < FISH_COUNT; i++) {
                const f = fish[i];
                f.ang += f.spd * dt;
                const fx = f.cx + Math.cos(f.ang) * f.rad;
                const fz = f.cz + Math.sin(f.ang) * f.rad * 1.35;
                const fy = Math.min(-1.25, f.cy + f.yOff + Math.sin(curTime * 1.4 + f.ph) * 0.16);
                const dirX = -Math.sin(f.ang);
                const dirZ = Math.cos(f.ang) * 1.35;
                const dl = Math.hypot(dirX, dirZ) || 1.0;
                const hx = (dirX / dl) * f.sz;
                const hz = (dirZ / dl) * f.sz;
                const hh = f.sz * 0.54;
                const [fr, fg, fb] = f.col;
                const nx = -dirZ / dl, nz = dirX / dl;
                const wiggle = Math.sin(curTime * 9.5 + f.ph) * f.sz * 0.16;
                fOff = writeV(fArr, fOff, fx - hx + nx * wiggle, fy - hh, fz - hz + nz * wiggle, 0, 0, fr, fg, fb, 0.94);
                fOff = writeV(fArr, fOff, fx + hx, fy - hh, fz + hz, 1, 0, fr, fg, fb, 0.94);
                fOff = writeV(fArr, fOff, fx + hx, fy + hh, fz + hz, 1, 1, fr, fg, fb, 0.94);
                fOff = writeV(fArr, fOff, fx - hx + nx * wiggle, fy - hh, fz - hz + nz * wiggle, 0, 0, fr, fg, fb, 0.94);
                fOff = writeV(fArr, fOff, fx + hx, fy + hh, fz + hz, 1, 1, fr, fg, fb, 0.94);
                fOff = writeV(fArr, fOff, fx - hx + nx * wiggle, fy + hh, fz - hz + nz * wiggle, 0, 1, fr, fg, fb, 0.94);
            }
            fishMesh.vb.setData(fArr);
            fishMesh.mesh.primitive[0].count = fOff / 9;
            fishMat.setParameter('uOpacity', uwBlend * (0.35 + 0.65 * depthDim));
            fishMat.setParameter('uStorm', stormIntensity);
            fishMat.setParameter('uLightningFlash', lightningFlash);
        },
        destroy() {
            for (const l of layers) l.entity.destroy();
            bubblesMesh.entity.destroy();
            snowMesh.entity.destroy();
            rayMesh.entity.destroy();
            fishMesh.entity.destroy();
        }
    };
}
