import { getCachedAssetFile } from './assetCache.js';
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
// Staggered deep ecological zones (mostly wide clean sand across shallow/mid ocean; sparse coral & rock
// bands gather organically in deeper basins):
const DEEP_REEF_OUTER_START = -5.5;
const DEEP_REEF_START = DEEP_REEF_OUTER_START;
const DEEP_REEF_FULL = -15.4;
const WORLD_LIMIT = 1200.0;

const REEF_ZONES = {
    turf:         [-4.9, -9.8],
    seaweed:      [-5.4, -10.8],
    cobbleSmall:  [-6.6, -12.6],
    brain:        [-7.6, -13.2],
    anemone:      [-8.0, -13.4],
    digit:        [-8.2, -13.6],
    soft:         [-8.6, -13.8],
    staghorn:     [-9.2, -14.2],
    seaFan:       [-9.4, -14.4],
    plate:        [-9.6, -14.6],
    tube:         [-9.8, -14.8],
    boulderMed:   [-9.8, -14.8],
    subBase:      [-10.0, -14.8],
    elkhorn:      [-10.6, -15.0],
    barrel:       [-10.8, -15.2],
    tableStack:   [-11.0, -15.2],
    boulderLarge: [-11.2, -15.4]
};

function reefDepthWarp(wx, wz) {
    // Organic winding tongues of reef & sand pockets (+/- 1.65m effective depth) instead of a straight contour edge.
    return Math.sin(wx * 0.031 + wz * 0.022 + 0.5) * 0.95
         + Math.cos(wx * 0.019 - wz * 0.037 + 1.8) * 0.70;
}

/**
 * Computes ecological habitat suitability in [0, 1] for a given seabed depth band.
 * Drives both spawn probability (via density ramp) AND specimen scale so life emerges organically.
 */
export function evaluateReefHabitat(wx, wz, startH, fullH) {
    if (Math.abs(wx) > WORLD_LIMIT || Math.abs(wz) > WORLD_LIMIT) return 0.0;
    const h = sampleCoastHeight(wx, wz);
    // Keep wide shallow turquoise shelf (< 4.2m deep) pure sunlit sand even on inward warps.
    if (h > -4.2) return 0.0;
    const effH = h + reefDepthWarp(wx, wz);
    if (effH >= startH) return 0.0;
    return smoothstep(startH, fullH, effH);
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
 * Smooth rounded coralline limestone cushion blending softly underneath coral colonies & sand.
 */
function appendSubBaseMound(mb, rx, ry, rz, rng) {
    if (mb.skipSubBase) return;
    const segU = 28;
    const segV = 10;
    const p1 = rng() * Math.PI * 2;
    const p2 = rng() * Math.PI * 2;
    const rings = [];

    for (let v = 0; v <= segV; v++) {
        const phi = (v / segV) * Math.PI * 0.62;
        const sinP = Math.sin(phi);
        const cosP = Math.cos(phi);
        const ring = [];
        for (let u = 0; u <= segU; u++) {
            const theta = (u / segU) * Math.PI * 2;
            const n = 1.0
                + 0.10 * Math.sin(theta * 3.0 + p1) * Math.sin(phi * 2.0 + p2)
                + 0.06 * Math.cos(theta * 4.0 - p2) * sinP;
            const lx = Math.cos(theta) * sinP * rx * n;
            const lz = Math.sin(theta) * sinP * rz * n;
            const ly = (Math.pow(Math.max(0.0, cosP), 0.78) * 0.76 - 0.30) * ry;
            const ao = 0.56 + 0.44 * smoothstep(-0.22, 0.72, cosP);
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
 * Smoothly sculpted organic Acropora table plate with silky rounded multi-lobe perimeter
 * (zero low-poly Nyquist sawtooth corners!), rounded beveled outer lip, and flared pedestal base.
 */
function appendScallopedPlate(mb, cx, cy, cz, radius, thickness, tiltX, tiltZ, rng, stalkDepth = 1.15) {
    const segU = 56;
    const ringsN = 7;
    const p1 = rng() * Math.PI * 2;
    const p2 = rng() * Math.PI * 2;
    const p3 = rng() * Math.PI * 2;
    const cosX = Math.cos(tiltX), sinX = Math.sin(tiltX);
    const cosZ = Math.cos(tiltZ), sinZ = Math.sin(tiltZ);
    const xform = (lx, ly, lz) => {
        const y1 = ly * cosX - lz * sinX;
        const z1 = ly * sinX + lz * cosX;
        return [cx + lx * cosZ - y1 * sinZ, cy + lx * sinZ + y1 * cosZ, cz + z1];
    };

    const samplePerim = (theta) => {
        // Low-frequency smooth organic waves well below Nyquist limit of segU=56!
        const macro = 0.14 * Math.sin(theta * 3.0 + p1) + 0.08 * Math.cos(theta * 5.0 + p2);
        const ripple = 0.042 * Math.sin(theta * 7.0 - p3);
        return macro + ripple;
    };

    // Single continuous closed loop profile from top center -> rounded outer lip -> bottom center
    // Profile angles: 0..ringsN = top face, rim1/rim2/rim3 = smooth semicircular edge bevel, ringsN..0 = bottom face
    const profilePts = [];
    for (let i = 0; i <= ringsN; i++) {
        const tr = i / ringsN;
        profilePts.push({ tr, ySign: 1.0, rimOff: 0.0, thMul: 1.0 - tr * 0.28, isTop: true, rimMask: smoothstep(0.76, 1.0, tr) });
    }
    for (let k = 1; k <= 3; k++) {
        const a = (k / 4) * Math.PI; // 45, 90, 135 deg around rounded lip edge
        profilePts.push({
            tr: 1.0,
            ySign: Math.cos(a),
            rimOff: Math.sin(a) * thickness * 0.62,
            thMul: 0.72,
            isTop: k <= 2,
            rimMask: 1.0
        });
    }
    for (let i = ringsN; i >= 0; i--) {
        const tr = i / ringsN;
        profilePts.push({ tr, ySign: -1.0, rimOff: 0.0, thMul: 1.0 - tr * 0.28, isTop: false, rimMask: smoothstep(0.78, 1.0, tr) * 0.85 });
    }

    const pRings = [];
    for (let pIdx = 0; pIdx < profilePts.length; pIdx++) {
        const pf = profilePts[pIdx];
        const tr = pf.tr;
        const row = [];
        for (let u = 0; u <= segU; u++) {
            const theta = (u / segU) * Math.PI * 2;
            const wave = samplePerim(theta);
            const rad = radius * tr * (1.0 + wave * Math.pow(tr, 0.8)) + pf.rimOff;
            const cup = tr * tr * radius * 0.16 + wave * radius * 0.14 * tr;
            const halfTh = thickness * 0.52 * pf.thMul;
            const ly = cup + pf.ySign * halfTh;
            const [vx, vy, vz] = xform(Math.cos(theta) * rad, ly, Math.sin(theta) * rad);
            const centerAO = 0.60 + 0.40 * smoothstep(0.0, 0.80, tr);
            const flute = pf.isTop ? (Math.sin(theta * 18.0 + p1) * 0.016 + Math.cos(theta * 29.0 - p2) * 0.008) * Math.sin(tr * Math.PI) * radius : 0.0;
            const lum = (pf.isTop ? centerAO : centerAO * 0.44) * (1.0 + flute * 3.8);
            const lyFluted = ly + flute;
            const [vxF, vyF, vzF] = xform(Math.cos(theta) * rad, lyFluted, Math.sin(theta) * rad);
            row.push(mb.pushVert(vxF, vyF, vzF, 0.34, 0.0, lum, lum * 0.98, lum * 0.95, pf.rimMask));
        }
        pRings.push(row);
    }

    for (let pIdx = 0; pIdx < pRings.length - 1; pIdx++) {
        for (let u = 0; u < segU; u++) {
            const a = pRings[pIdx][u], b = pRings[pIdx][u + 1], c = pRings[pIdx + 1][u], d = pRings[pIdx + 1][u + 1];
            mb.pushTri(a, b, d);
            mb.pushTri(a, d, c);
        }
    }

    if (stalkDepth > 0.01) {
        // Broad smooth flared calcareous holdfast trunk curving softly into the plate underside
        const stalkSegU = 18;
        const stalkRings = [];
        for (let k = 0; k <= 4; k++) {
            const tk = k / 4;
            const flare = 1.0 + 0.45 * Math.pow(1.0 - tk, 2.2) + 0.24 * Math.pow(tk, 2.0);
            const r = radius * 0.30 * flare;
            const yLocal = -thickness * 0.15 - tk * stalkDepth;
            const row = [];
            for (let u = 0; u <= stalkSegU; u++) {
                const th = (u / stalkSegU) * Math.PI * 2;
                const organic = 1.0 + 0.08 * Math.sin(th * 4.0 + p1);
                const [vx, vy, vz] = xform(Math.cos(th) * r * organic, yLocal, Math.sin(th) * r * organic);
                const ao = 0.44 - tk * 0.14;
                row.push(mb.pushVert(vx, vy, vz, 0.28, 0.0, ao, ao * 0.98, ao * 0.94, 0.0));
            }
            stalkRings.push(row);
        }
        for (let k = 0; k < 4; k++) {
            for (let u = 0; u < stalkSegU; u++) {
                const a = stalkRings[k][u], b = stalkRings[k][u + 1], c = stalkRings[k + 1][u], d = stalkRings[k + 1][u + 1];
                mb.pushTri(a, b, d);
                mb.pushTri(a, d, c);
            }
        }
    }
}

/**
 * Multi-tier spiraling smooth Montipora/Acropora scroll terrace colony with fluted overlapping whorls.
 */
function appendTableStackColony(mb, rng) {
    appendSubBaseMound(mb, 0.82, 0.46, 0.78, rng);
    appendScallopedPlate(mb, 0.0, 0.30, 0.0, 1.44, 0.15, 0.06, -0.05, rng, 0.88);
    appendScallopedPlate(mb, 0.62, 0.48, 0.34, 1.06, 0.14, -0.08, 0.09, rng, 0.82);
    appendScallopedPlate(mb, -0.58, 0.60, -0.28, 0.96, 0.13, 0.09, -0.08, rng, 0.88);
    appendScallopedPlate(mb, -0.26, 0.74, 0.46, 0.84, 0.12, -0.07, -0.07, rng, 0.78);
    appendScallopedPlate(mb, 0.38, 0.86, -0.34, 0.76, 0.12, 0.08, 0.06, rng, 0.84);
    appendScallopedPlate(mb, 0.04, 1.02, -0.06, 0.64, 0.11, -0.04, -0.05, rng, 0.68);
}

/**
 * Smooth curved tube builder with optional elliptical cross-section and plump multi-ring rounded
 * hemisphere dome cap (zero sharp faceted pipes or pyramid tips!).
 */
function appendTubeSegment(mb, points, radii, sides, baseLum, tipLum, rimTip, swayScale, uvTag = 0.28, aspect = 1.0) {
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
        const growth = rimTip * smoothstep(0.74, 1.0, tk);
        const sway = swayScale * tk * tk;
        const ring = [];
        for (let s = 0; s <= sides; s++) {
            const ang = (s / sides) * Math.PI * 2;
            const ca = Math.cos(ang), sa = Math.sin(ang);
            const rN = rad * ca * aspect;
            const rB = rad * sa;
            ring.push(mb.pushVert(
                p[0] + tmpN.x * rN + tmpB.x * rB,
                p[1] + tmpN.y * rN + tmpB.y * rB,
                p[2] + tmpN.z * rN + tmpB.z * rB,
                uvTag, sway, lum, lum * 0.98, lum * 0.96, growth
            ));
        }
        rings.push(ring);
    }

    // Smooth 3-ring rounded hemisphere cap curving over the branch tip (no pointy cone!)
    const lastP = points[points.length - 1];
    const prevP = points[Math.max(0, points.length - 2)];
    tmpT.set(lastP[0] - prevP[0], lastP[1] - prevP[1], lastP[2] - prevP[2]).normalize();
    const ref = Math.abs(tmpT.y) > 0.92 ? refAlt : refUp;
    tmpN.cross(tmpT, ref).normalize();
    tmpB.cross(tmpT, tmpN).normalize();
    const tipR = Math.max(0.008, radii[radii.length - 1]);
    for (let ck = 1; ck <= 3; ck++) {
        const a = (ck / 4) * (Math.PI * 0.5);
        const rCap = tipR * Math.cos(a);
        const adv = tipR * Math.sin(a) * 0.92;
        const ring = [];
        for (let s = 0; s <= sides; s++) {
            const ang = (s / sides) * Math.PI * 2;
            const ca = Math.cos(ang), sa = Math.sin(ang);
            const rN = rCap * ca * aspect;
            const rB = rCap * sa;
            ring.push(mb.pushVert(
                lastP[0] + tmpT.x * adv + tmpN.x * rN + tmpB.x * rB,
                lastP[1] + tmpT.y * adv + tmpN.y * rN + tmpB.y * rB,
                lastP[2] + tmpT.z * adv + tmpN.z * rN + tmpB.z * rB,
                uvTag, swayScale, tipLum * 1.03, tipLum * 1.01, tipLum * 0.98, rimTip
            ));
        }
        rings.push(ring);
    }

    for (let k = 0; k < rings.length - 1; k++) {
        for (let s = 0; s < sides; s++) {
            const a = rings[k][s], b = rings[k][s + 1], c = rings[k + 1][s], d = rings[k + 1][s + 1];
            mb.pushTri(a, b, d);
            mb.pushTri(a, d, c);
        }
    }
    const tipV = mb.pushVert(
        lastP[0] + tmpT.x * tipR * 0.94,
        lastP[1] + tmpT.y * tipR * 0.94,
        lastP[2] + tmpT.z * tipR * 0.94,
        uvTag, swayScale, tipLum * 1.05, tipLum * 1.03, tipLum * 1.00, rimTip
    );
    const lastRing = rings[rings.length - 1];
    for (let s = 0; s < sides; s++) {
        mb.pushTri(lastRing[s], lastRing[s + 1], tipV);
    }
}

/**
 * Smooth plump digitate Acropora humilis cluster with curved fingers and rounded pale dome tips.
 */
function appendDigitCluster(mb, scale, rng) {
    appendSubBaseMound(mb, 0.56 * scale, 0.30 * scale, 0.52 * scale, rng);
    const digits = 20;
    for (let i = 0; i < digits; i++) {
        const ringT = i < 5 ? 0.24 : (i < 13 ? 0.58 : 0.88);
        const theta = (i * 2.39996) + (rng() - 0.5) * 0.32;
        const radOff = ringT * 0.42 * scale;
        const phi = ringT * 0.60 + (rng() - 0.5) * 0.14;
        const sinP = Math.sin(phi), cosP = Math.cos(phi);
        const len = (0.42 + (1.0 - ringT * 0.32) * 0.26 + rng() * 0.16) * scale;
        const dx = Math.cos(theta) * sinP;
        const dy = cosP;
        const dz = Math.sin(theta) * sinP;
        const bx = Math.cos(theta) * radOff;
        const bz = Math.sin(theta) * radOff;
        const bendX = (rng() - 0.5) * 0.08 * scale;
        const bendZ = (rng() - 0.5) * 0.08 * scale;
        const pts = [];
        const rads = [];
        const r0 = (0.072 + rng() * 0.022) * scale;
        for (let k = 0; k <= 4; k++) {
            const t = k / 4;
            const bow = Math.sin(t * Math.PI);
            pts.push([
                bx + dx * len * t * 0.90 + bendX * bow,
                -0.08 * scale + dy * len * (t * 0.96 + 0.06 * bow),
                bz + dz * len * t * 0.90 + bendZ * bow
            ]);
            rads.push(r0 * (0.94 + 0.14 * Math.sin(t * Math.PI * 0.9) - 0.18 * t * t));
        }
        appendTubeSegment(mb, pts, rads, 10, 0.38, 0.95, 1.0, 0.0, 0.28);
    }
}

/**
 * Silky curved branching staghorn antler thicket with rounded forked tips.
 */
function appendStaghornThicket(mb, scale, rng) {
    const stems = 9;
    for (let i = 0; i < stems; i++) {
        const ang = (i / stems) * Math.PI * 2 + (rng() - 0.5) * 0.55;
        const radOff = (0.06 + rng() * 0.38) * scale;
        const sx = Math.cos(ang) * radOff;
        const sz = Math.sin(ang) * radOff;
        const tilt = 0.28 + rng() * 0.44;
        const len = (0.68 + rng() * 0.48) * scale;
        const dx = Math.cos(ang) * Math.sin(tilt);
        const dy = Math.cos(tilt);
        const dz = Math.sin(ang) * Math.sin(tilt);
        const swayX = (rng() - 0.5) * 0.18 * scale;
        const swayZ = (rng() - 0.5) * 0.18 * scale;
        const r0 = (0.044 + rng() * 0.014) * scale;
        const pts = [];
        const rads = [];
        for (let k = 0; k <= 5; k++) {
            const t = k / 5;
            const curve = Math.sin(t * Math.PI);
            pts.push([
                sx + dx * len * t + swayX * curve * t,
                -0.12 * scale + dy * len * t + 0.05 * len * curve,
                sz + dz * len * t + swayZ * curve * t
            ]);
            rads.push(r0 * (1.0 - 0.56 * Math.pow(t, 1.15)));
        }
        appendTubeSegment(mb, pts, rads, 8, 0.42, 0.92, 0.94, 0.0, 0.28);

        for (let f = 0; f < 2; f++) {
            const fp = pts[f === 0 ? 2 : 3];
            const fang = ang + (f === 0 ? 1 : -1) * (0.50 + rng() * 0.42);
            const flen = len * (0.40 + rng() * 0.20);
            const fpts = [];
            const frads = [];
            for (let k = 0; k <= 3; k++) {
                const t = k / 3;
                fpts.push([
                    fp[0] + Math.cos(fang) * flen * 0.50 * t,
                    fp[1] + flen * (0.82 * t + 0.08 * Math.sin(t * Math.PI)),
                    fp[2] + Math.sin(fang) * flen * 0.50 * t
                ]);
                frads.push(r0 * (0.58 - 0.30 * t));
            }
            appendTubeSegment(mb, fpts, frads, 8, 0.52, 0.96, 1.0, 0.0, 0.28);
        }
    }
}

/**
 * High-res smoothly rounded grooved brain coral dome (Platygyra/Diploria) with crisp labyrinthine ridges.
 */
function appendBrainDome(mb, rx, ry, rz, rng) {
    const segU = 44;
    const segV = 22;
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
            const warp = Math.sin(theta * 3.0 + p1) * 1.85 + Math.cos(phi * 5.0 + p2) * 1.45 + Math.sin((theta + phi) * 4.0) * 0.65;
            const groove = 0.5 + 0.5 * Math.sin(theta * 9.0 + warp + phi * 11.0);
            const ridge = Math.pow(groove, 0.58);
            const lobe = 1.0 + 0.07 * Math.sin(theta * 3.0 + p2) * sinP;
            const disp = (0.90 + 0.13 * ridge) * lobe;
            const ao = (0.34 + 0.66 * ridge) * (0.64 + 0.36 * smoothstep(-0.15, 0.82, cosP));
            ring.push(mb.pushVert(
                Math.cos(theta) * sinP * rx * disp,
                (cosP * 0.92 - 0.24) * ry * disp,
                Math.sin(theta) * sinP * rz * disp,
                0.45, 0.0, ao, ao * 0.98, ao * 0.94, smoothstep(0.32, 0.90, ridge)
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
    appendSubBaseMound(mb, 0.42 * scale, 0.24 * scale, 0.40 * scale, rng);
    const count = 11;
    for (let i = 0; i < count; i++) {
        const ang = (i / count) * Math.PI * 2 + (rng() - 0.5) * 0.4;
        const radOff = (0.06 + rng() * 0.22) * scale;
        const sx = Math.cos(ang) * radOff;
        const sz = Math.sin(ang) * radOff;
        const spread = 0.26 + rng() * 0.48;
        const height = (0.48 + rng() * 0.46) * scale;
        const baseR = (0.056 + rng() * 0.020) * scale;
        const dirX = Math.cos(ang) * spread;
        const dirZ = Math.sin(ang) * spread;
        const pts = [];
        const rads = [];
        for (let k = 0; k <= 5; k++) {
            const t = k / 5;
            const sCurve = Math.sin(t * Math.PI * 1.15) * 0.08 * scale;
            pts.push([
                sx + dirX * height * t * 0.72 + sCurve,
                -0.06 * scale + height * (t - 0.14 * t * t * t),
                sz + dirZ * height * t * 0.72 - sCurve * 0.6
            ]);
            rads.push(baseR * (0.94 + 0.18 * Math.sin(t * Math.PI * 0.92) - 0.10 * t * t));
        }
        appendTubeSegment(mb, pts, rads, 10, 0.48, 0.96, 0.42, 0.065 * scale, 1.0);
    }
}

/**
 * Delicate multi-tiered lacy Gorgonian sea fan (Subergorgia) with primary ribs, branching twigs,
 * and fine cross-lattice webbing struts that sway gracefully in ocean surge.
 */
function appendSeaFan(mb, scale, rng) {
    const stems = 9;
    const fanTips = [];
    for (let i = 0; i < stems; i++) {
        const u = (i / (stems - 1)) * 2.0 - 1.0;
        const spread = u * 1.48;
        const arch = 1.0 - 0.26 * u * u;
        const h = (0.86 + rng() * 0.28) * arch * scale;
        const pts = [];
        const rads = [];
        const depthBow = (rng() - 0.5) * 0.14 * scale;
        for (let k = 0; k <= 5; k++) {
            const t = k / 5;
            const waveX = Math.sin(t * Math.PI * 1.3 + i * 0.9) * 0.045 * scale;
            pts.push([
                spread * h * (0.84 * t + 0.12 * Math.sin(t * Math.PI * 0.9)) + waveX,
                -0.12 * scale + h * (t - 0.06 * t * t),
                depthBow * Math.sin(t * Math.PI) + u * 0.08 * t * scale
            ]);
            rads.push((0.022 - 0.014 * t) * (i === 4 ? 1.25 : 1.0) * scale);
        }
        fanTips.push(pts);
        appendTubeSegment(mb, pts, rads, 6, 0.42, 0.94, 0.52, 0.125 * scale, 1.0);

        // Secondary & tertiary lacy bifurcating twigs across upper fan canopy
        for (let f = 1; f <= 3; f++) {
            const anchor = pts[f + 1];
            const side = (f + i) % 2 === 0 ? 1 : -1;
            const twLen = (0.18 + rng() * 0.14) * scale;
            const sPts = [
                anchor,
                [anchor[0] + side * twLen * 0.65, anchor[1] + twLen * 0.72, anchor[2] + (rng() - 0.5) * 0.04 * scale],
                [anchor[0] + side * twLen * 1.12, anchor[1] + twLen * 1.30, anchor[2] + (rng() - 0.5) * 0.07 * scale]
            ];
            appendTubeSegment(mb, sPts, [0.011 * scale, 0.008 * scale, 0.005 * scale], 5, 0.52, 0.98, 0.68, 0.155 * scale, 1.0);
        }
    }
    // Delicate cross-lattice webbing struts binding neighboring ribs like real gorgonian mesh
    for (let i = 0; i < fanTips.length - 1; i++) {
        for (let k = 2; k <= 5; k++) {
            const a = fanTips[i][k];
            const b = fanTips[i + 1][k];
            const mid = [
                (a[0] + b[0]) * 0.5,
                (a[1] + b[1]) * 0.5 + 0.03 * scale,
                (a[2] + b[2]) * 0.5 + (rng() - 0.5) * 0.03 * scale
            ];
            appendTubeSegment(mb, [a, mid, b], [0.006 * scale, 0.005 * scale, 0.006 * scale], 4, 0.58, 0.92, 0.64, 0.140 * scale, 1.0);
        }
    }
}

/**
 * Silky sinuous kelp / Sargassum ribbon clump with fuller spread and smooth curved leaf tips.
 */
function appendRuffledSeaweed(mb, scale, rng) {
    const blades = 15;
    for (let i = 0; i < blades; i++) {
        const ang = (i / blades) * Math.PI * 2 + (rng() - 0.5) * 0.48;
        const radOff = (0.04 + Math.sqrt(rng()) * 0.48) * scale;
        const bx = Math.cos(ang) * radOff;
        const bz = Math.sin(ang) * radOff;
        const h = (0.82 + rng() * 0.96) * scale;
        const baseW = (0.070 + rng() * 0.038) * scale;
        const sx = Math.cos(ang), sz = Math.sin(ang);
        const px = -sz, pz = sx;
        const lean = (0.34 + rng() * 0.48) * scale;
        const ph = rng() * Math.PI * 2;
        const segs = 6;
        const rows = [];
        for (let k = 0; k <= segs; k++) {
            const t = k / segs;
            const twist = Math.sin(t * 4.2 + ph) * 0.42;
            const rx = px * Math.cos(twist) + sx * Math.sin(twist);
            const rz = pz * Math.cos(twist) + sz * Math.sin(twist);
            const ruffle = Math.sin(t * 8.5 + ph) * 0.032 * scale * t;
            // Smooth rounded leaf-tip silhouette (cosine taper to near-point at tip)
            const bw = baseW * Math.pow(Math.max(0.05, Math.sin(Math.min(1.0, t * 0.94 + 0.06) * Math.PI)), 0.55) * (0.88 + 0.16 * Math.sin(t * 6.5 + ph));
            const cxk = bx + sx * (0.05 + lean * t * t) + px * Math.sin(t * 4.0 + ph) * 0.14 * scale;
            const cyk = -0.14 + h * (t - 0.22 * t * t * t);
            const czk = bz + sz * (0.05 + lean * t * t) + pz * Math.sin(t * 4.0 + ph) * 0.14 * scale;
            const shade = 0.42 + 0.58 * t;
            const sw = 0.19 * scale * t * t;
            rows.push([
                mb.pushVert(cxk - rx * bw, cyk + ruffle, czk - rz * bw, 1.0, sw, shade * 0.82, shade, shade * 0.72, t * 0.18),
                mb.pushVert(cxk + rx * bw, cyk - ruffle, czk + rz * bw, 1.0, sw, shade * 0.82, shade, shade * 0.72, t * 0.18)
            ]);
        }
        for (let k = 0; k < segs; k++) {
            mb.pushTri(rows[k][0], rows[k][1], rows[k + 1][1]);
            mb.pushTri(rows[k][0], rows[k + 1][1], rows[k + 1][0]);
        }
    }
}

/**
 * Lush feathery seagrass / macroalgae meadow mat with broad natural blade spread.
 */
function appendReefTurf(mb, scale, rng) {
    const blades = 22;
    for (let i = 0; i < blades; i++) {
        const ang = (i / blades) * Math.PI * 2 + (rng() - 0.5) * 0.55;
        const radOff = (0.04 + Math.sqrt(rng()) * 0.84) * scale;
        const bx = Math.cos(ang) * radOff;
        const bz = Math.sin(ang) * radOff;
        const h = (0.38 + rng() * 0.44) * scale;
        const w = (0.052 + rng() * 0.026) * scale;
        const sx = Math.cos(ang), sz = Math.sin(ang);
        const px = -sz, pz = sx;
        const lean = (0.28 + rng() * 0.36) * scale;
        const segs = 4;
        const rows = [];
        for (let k = 0; k <= segs; k++) {
            const t = k / segs;
            const bw = w * Math.pow(Math.max(0.08, Math.sin((0.12 + 0.86 * t) * Math.PI)), 0.58);
            const cxk = bx + sx * lean * t * t;
            const cyk = -0.10 + h * (t - 0.16 * t * t);
            const czk = bz + sz * lean * t * t;
            const shade = 0.44 + 0.56 * t;
            const sw = 0.13 * scale * t * t;
            rows.push([
                mb.pushVert(cxk - px * bw, cyk, czk - pz * bw, 1.0, sw, shade * 0.84, shade, shade * 0.68, t * 0.14),
                mb.pushVert(cxk + px * bw, cyk, czk + pz * bw, 1.0, sw, shade * 0.84, shade, shade * 0.68, t * 0.14)
            ]);
        }
        for (let k = 0; k < segs; k++) {
            mb.pushTri(rows[k][0], rows[k][1], rows[k + 1][1]);
            mb.pushTri(rows[k][0], rows[k + 1][1], rows[k + 1][0]);
        }
    }
}

/**
 * Smooth high-res hollow fluted barrel/vase sponge (Xestospongia) with rounded donut rim lip.
 */
function appendBarrelSponge(mb, scale, rng) {
    const segU = 32;
    const h = 1.38 * scale;
    const p1 = rng() * Math.PI * 2;
    const prof = [];
    for (let v = 0; v <= 8; v++) {
        const tv = v / 8;
        const r = 0.42 + 0.25 * Math.sin(tv * Math.PI * 0.88) - 0.09 * Math.pow(tv, 2.2);
        prof.push({ r, y: -0.18 * scale + tv * h, lum: 0.44 + 0.54 * smoothstep(0.0, 0.88, tv), rim: smoothstep(0.76, 1.0, tv) * 0.55, inner: false });
    }
    // Rounded thick torus rim turning smoothly inward into the hollow vase cavity!
    const topR = prof[prof.length - 1].r;
    const lipR = 0.075;
    for (let k = 1; k <= 3; k++) {
        const a = (k / 4) * Math.PI;
        prof.push({
            r: (topR - lipR) + Math.cos(a) * lipR,
            y: -0.18 * scale + h + Math.sin(a) * lipR * scale * 1.15,
            lum: 0.92 - k * 0.14,
            rim: 0.55 * (1.0 - k * 0.25),
            inner: k >= 2
        });
    }
    for (let v = 1; v <= 3; v++) {
        const ti = v / 3;
        prof.push({
            r: (topR - lipR * 2.0) - ti * 0.10,
            y: -0.18 * scale + h - ti * h * 0.56,
            lum: 0.36 - ti * 0.16,
            rim: 0.0,
            inner: true
        });
    }

    const outerRings = [];
    for (let pIdx = 0; pIdx < prof.length; pIdx++) {
        const pf = prof[pIdx];
        const ring = [];
        for (let u = 0; u <= segU; u++) {
            const th = (u / segU) * Math.PI * 2;
            const flute = pf.inner ? 0.97 : (1.0 + 0.09 * Math.sin(th * 8.0 + p1 + (pf.y / h) * 1.4) + 0.04 * Math.cos(th * 5.0));
            const r = pf.r * scale * flute;
            const swayBreath = smoothstep(-0.04 * scale, h * 0.95, pf.y) * 0.042 * scale;
            ring.push(mb.pushVert(Math.cos(th) * r, pf.y, Math.sin(th) * r, 0.78, swayBreath, pf.lum, pf.lum * 0.97, pf.lum * 0.94, pf.rim));
        }
        outerRings.push(ring);
    }
    for (let pIdx = 0; pIdx < outerRings.length - 1; pIdx++) {
        for (let u = 0; u < segU; u++) {
            const a = outerRings[pIdx][u], b = outerRings[pIdx][u + 1], c = outerRings[pIdx + 1][u], d = outerRings[pIdx + 1][u + 1];
            mb.pushTri(a, d, b);
            mb.pushTri(a, c, d);
        }
    }
}

/**
 * Smooth bowed hollow chimney tube sponge cluster (Aplysina / Callyspongia):
 * 16-sided smooth rounded tubes curving softly into real rounded donut openings (zero PVC pipes!).
 */
function appendTubeSpongeCluster(mb, scale, rng) {
    const count = 6;
    const sides = 16;
    const tmpT = new Vec3();
    const tmpN = new Vec3();
    const tmpB = new Vec3();
    const refUp = new Vec3(0, 1, 0);
    const refAlt = new Vec3(1, 0, 0);

    for (let i = 0; i < count; i++) {
        const ang = (i / count) * Math.PI * 2 + (rng() - 0.5) * 0.45;
        const offR = (i === 0 ? 0.0 : (0.16 + rng() * 0.22)) * scale;
        const bx = Math.cos(ang) * offR;
        const bz = Math.sin(ang) * offR;
        const h = (0.72 + rng() * 0.92) * scale;
        const rBase = (0.095 + rng() * 0.036) * scale;
        const tilt = i === 0 ? 0.08 : (0.16 + rng() * 0.26);
        const dx = Math.cos(ang) * tilt;
        const dz = Math.sin(ang) * tilt;
        const ph = rng() * Math.PI * 2;

        const segs = 7;
        const spine = [];
        const rads = [];
        for (let k = 0; k <= segs; k++) {
            const t = k / segs;
            const bow = Math.sin(t * Math.PI);
            spine.push([
                bx + dx * h * (t * 0.85 + 0.12 * bow),
                -0.14 * scale + h * t,
                bz + dz * h * (t * 0.85 + 0.12 * bow)
            ]);
            rads.push(rBase * (0.86 + 0.22 * Math.sin(t * Math.PI * 0.82) + 0.05 * Math.sin(t * 7.0 + ph)));
        }

        // Build profile points along spine -> rounded rim lip -> recessed inner hollow wall
        const rings = [];
        const sampleFrame = (k) => {
            const prev = spine[Math.max(0, k - 1)];
            const next = spine[Math.min(segs, k + 1)];
            tmpT.set(next[0] - prev[0], next[1] - prev[1], next[2] - prev[2]).normalize();
            const ref = Math.abs(tmpT.y) > 0.92 ? refAlt : refUp;
            tmpN.cross(tmpT, ref).normalize();
            tmpB.cross(tmpT, tmpN).normalize();
        };
        const pushRing = (center, r, lum, rim, swayBreath = 0.0) => {
            const row = [];
            for (let s = 0; s <= sides; s++) {
                const a = (s / sides) * Math.PI * 2;
                const ca = Math.cos(a), sa = Math.sin(a);
                row.push(mb.pushVert(
                    center[0] + (tmpN.x * ca + tmpB.x * sa) * r,
                    center[1] + (tmpN.y * ca + tmpB.y * sa) * r,
                    center[2] + (tmpN.z * ca + tmpB.z * sa) * r,
                    0.78, swayBreath, lum, lum * 0.97, lum * 0.94, rim
                ));
            }
            rings.push(row);
        };

        for (let k = 0; k <= segs; k++) {
            const t = k / segs;
            sampleFrame(k);
            pushRing(spine[k], rads[k], 0.44 + 0.52 * smoothstep(0.0, 0.88, t), smoothstep(0.76, 1.0, t) * 0.58, t * t * 0.045 * scale);
        }
        // Smooth rounded donut lip curving into the hollow tube opening
        sampleFrame(segs);
        const topP = spine[segs];
        const topR = rads[segs];
        const lipR = topR * 0.24;
        for (let k = 1; k <= 3; k++) {
            const a = (k / 4) * Math.PI;
            const c = [topP[0] + tmpT.x * Math.sin(a) * lipR, topP[1] + tmpT.y * Math.sin(a) * lipR, topP[2] + tmpT.z * Math.sin(a) * lipR];
            pushRing(c, (topR - lipR) + Math.cos(a) * lipR, 0.92 - k * 0.16, 0.58 * (1.0 - k * 0.28), 0.045 * scale);
        }
        // Inner cavity plunges smoothly downward
        const innerR = topR - lipR * 2.0;
        for (let k = 1; k <= 2; k++) {
            const depth = k * 0.22 * h;
            const c = [topP[0] - tmpT.x * depth, topP[1] - tmpT.y * depth, topP[2] - tmpT.z * depth];
            pushRing(c, innerR * (1.0 - k * 0.12), 0.28 - k * 0.08, 0.0, 0.020 * scale);
        }

        for (let k = 0; k < rings.length - 1; k++) {
            for (let s = 0; s < sides; s++) {
                const a = rings[k][s], b = rings[k][s + 1], c = rings[k + 1][s], d = rings[k + 1][s + 1];
                mb.pushTri(a, b, d);
                mb.pushTri(a, d, c);
            }
        }
    }
}

/**
 * Smooth rounded 3D palmate elkhorn coral (Acropora palmata) with thick oval beveled branches.
 */
function appendElkhornCoral(mb, scale, rng) {
    appendSubBaseMound(mb, 0.46 * scale, 0.26 * scale, 0.42 * scale, rng);
    const arms = 6;
    for (let i = 0; i < arms; i++) {
        const ang = (i / arms) * Math.PI * 2 + (rng() - 0.5) * 0.45;
        const h = (0.64 + rng() * 0.48) * scale;
        const rLen = (0.66 + rng() * 0.50) * scale;
        const sx = Math.cos(ang), sz = Math.sin(ang);
        const pts = [];
        const rads = [];
        for (let k = 0; k <= 5; k++) {
            const t = k / 5;
            pts.push([
                sx * rLen * (t * 0.90 + 0.08),
                -0.06 * scale + h * (t * 0.78 + 0.16 * Math.sin(t * Math.PI)),
                sz * rLen * (t * 0.90 + 0.08)
            ]);
            rads.push((0.062 + 0.040 * Math.sin(t * Math.PI * 0.85)) * scale);
        }
        // Elliptical flattened paddle branches with smooth rounded edges & hemisphere tips!
        appendTubeSegment(mb, pts, rads, 10, 0.44, 0.94, 0.80, 0.0, 0.28, 2.15);
    }
}

/**
 * Plump rounded bubble-tip sea anemone rosette anchored solidly on a visible rounded pedal dome
 * (zero floating matchsticks!).
 */
function appendSeaAnemone(mb, scale, rng) {
    // Solid rounded cushion pedal disc sitting right on sand
    const segU = 24;
    const segV = 7;
    const rings = [];
    for (let v = 0; v <= segV; v++) {
        const phi = (v / segV) * Math.PI * 0.56;
        const sinP = Math.sin(phi), cosP = Math.cos(phi);
        const row = [];
        for (let u = 0; u <= segU; u++) {
            const th = (u / segU) * Math.PI * 2;
            const r = (0.36 + 0.04 * Math.sin(th * 6.0)) * scale * sinP;
            const y = (-0.08 + cosP * 0.28) * scale;
            const lum = 0.46 + 0.36 * cosP;
            row.push(mb.pushVert(Math.cos(th) * r, y, Math.sin(th) * r, 1.0, 0.0, lum, lum * 0.92, lum * 0.90, 0.12));
        }
        rings.push(row);
    }
    for (let v = 0; v < segV; v++) {
        for (let u = 0; u < segU; u++) {
            const a = rings[v][u], b = rings[v][u + 1], c = rings[v + 1][u], d = rings[v + 1][u + 1];
            mb.pushTri(a, b, d);
            mb.pushTri(a, d, c);
        }
    }

    const tentacles = 22;
    for (let i = 0; i < tentacles; i++) {
        const ringT = i < 8 ? 0.34 : 0.74;
        const ang = (i * 2.39996) + (rng() - 0.5) * 0.25;
        const radOff = ringT * 0.28 * scale;
        const sx = Math.cos(ang) * radOff;
        const sz = Math.sin(ang) * radOff;
        const len = (0.34 + (1.0 - ringT * 0.28) * 0.24 + rng() * 0.14) * scale;
        const spread = 0.44 + ringT * 0.52;
        const dx = Math.cos(ang) * spread;
        const dz = Math.sin(ang) * spread;
        const pts = [];
        const rads = [];
        for (let k = 0; k <= 5; k++) {
            const t = k / 5;
            const droop = Math.sin(t * Math.PI * 0.88);
            pts.push([
                sx + dx * len * t * 0.96,
                0.08 * scale + len * (0.68 * t + 0.22 * droop - 0.26 * t * t * t),
                sz + dz * len * t * 0.96
            ]);
            // Iconic bubble-tip swelling near outer tip!
            const bulb = Math.exp(-Math.pow((t - 0.86) / 0.16, 2.0)) * 0.022;
            rads.push((0.036 * (1.0 - 0.38 * t) + bulb) * scale);
        }
        appendTubeSegment(mb, pts, rads, 8, 0.54, 1.0, 0.70, 0.085 * scale, 1.0);
    }
}

/**
 * Deterministic sculpted ocean-worn limestone boulder evaluator shared between stone & flora meshes.
 */
function makeBoulderSpec(rx, ry, rz, rng) {
    const p1 = rng() * Math.PI * 2;
    const p2 = rng() * Math.PI * 2;
    const p3 = rng() * Math.PI * 2;
    const p4 = rng() * Math.PI * 2;
    const evalPoint = (theta, phi) => {
        const sinP = Math.sin(phi);
        const cosP = Math.cos(phi);
        // Smooth ocean-eroded rounded strata (softer lobes, zero sharp low-poly facets).
        const crag = 1.0
            + 0.12 * Math.sin(theta * 3.0 + p1) * Math.sin(phi * 2.0 + p2)
            + 0.08 * Math.cos(theta * 4.0 - p3) * Math.sin(phi * 3.0 + p1)
            + 0.04 * Math.sin(theta * 6.0 + p4) * sinP;
        const terrace = 1.0 + 0.04 * Math.sin(cosP * 5.0 + p3);
        const skirtFlare = 1.0 + Math.pow(Math.max(0.0, (phi - 1.25) / 0.95), 1.6) * 0.38;
        const rMul = crag * terrace * skirtFlare;
        const px = Math.cos(theta) * sinP * rx * rMul;
        const pz = Math.sin(theta) * sinP * rz * rMul;
        const py = (cosP * 0.92 + 0.24) * ry * crag - Math.max(0.0, (phi - 1.50) / 0.70) * ry * 0.56;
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
varying vec3 vLocalPos;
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
    float tag = vertex_texCoord0.x;
    float sway = vertex_texCoord0.y * sc;
    if (sway > 0.001) {
        if (tag > 0.72 && tag < 0.86) {
            // Living respiratory osculum pulse for hollow barrel & tube sponges (subtle radial inhale/exhale)
            float breath = sin(uTime * 1.15 + instance_posScale.x * 0.7 + instance_posScale.z * 0.5);
            vec2 outXZ = normalize(p.xz + vec2(1e-4, 0.0));
            wp.xz += outXZ * breath * sway * 0.65;
            wp.y += breath * sway * 0.35;
        } else {
            // Multi-phase surge sway + independent per-tentacle/frond ripple so living reefs undulate organically
            float phase = wp.x * 0.52 + wp.z * 0.44 + vertex_position.x * 3.8 + vertex_position.z * 3.2;
            float w1 = sin(uTime * 1.48 + phase);
            float w2 = cos(uTime * 1.04 - wp.z * 0.48 + wp.x * 0.38 + vertex_position.z * 2.8);
            float w3 = sin(uTime * 2.15 + vertex_position.y * 2.6 + wp.x * 0.9);
            wp.x += (w1 * 0.86 + w2 * 0.28 + w3 * 0.14) * sway;
            wp.z += (w2 * 0.78 - w1 * 0.24 + w3 * 0.12) * sway;
            wp.y += (w1 * w2) * sway * 0.24;
        }
    }

    vWorldPos = wp;
    vLocalPos = vertex_position;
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
varying vec3 vLocalPos;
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
    float isPlate = smoothstep(0.31, 0.33, vMeta.x) * (1.0 - smoothstep(0.36, 0.40, vMeta.x));
    float isBrain = smoothstep(0.41, 0.44, vMeta.x) * (1.0 - smoothstep(0.48, 0.54, vMeta.x));
    float isSponge = smoothstep(0.73, 0.76, vMeta.x) * (1.0 - smoothstep(0.82, 0.86, vMeta.x));
    float softFlag = smoothstep(0.88, 1.0, vMeta.x);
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
        // Living Great Barrier Reef porous hard corals, radially striated plates, grooved brain corals & breathing sponges
        float fbmLow = reefFbm(vWorldPos * 4.8);
        float polyp = polypPattern(vWorldPos * 38.0);
        float polypFine = polypPattern(vWorldPos * 68.0 + vec3(2.3, 1.1, -3.7));
        float calyx = mix(polyp, polypFine, 0.45);
        // Subtle traveling living polyp-tentacle shimmer across coral tissue (micro-life in current)
        float polypWave = 0.5 + 0.5 * sin(uTime * 1.9 + vWorldPos.x * 3.8 + vWorldPos.z * 3.4 + fbmLow * 4.0);
        float polypSheen = 1.0 + (polypWave - 0.5) * mix(0.11, 0.04, isSponge) * (1.0 - calyx * 0.5);

        float eps = 0.018;
        float bX = polypPattern((vWorldPos + vec3(eps, 0.0, 0.0)) * 38.0) - polyp;
        float bZ = polypPattern((vWorldPos + vec3(0.0, 0.0, eps)) * 38.0) - polyp;
        float mX = reefFbm(vWorldPos * 6.0 + vec3(eps, 0.0, 0.0)) - fbmLow;
        float mZ = reefFbm(vWorldPos * 6.0 + vec3(0.0, 0.0, eps)) - fbmLow;
        N = normalize(geomN - vec3(bX * 0.95 + mX * 0.90, 0.0, bZ * 0.95 + mZ * 0.90));

        vec3 baseCol = pow(max(vColor.rgb * vTint, vec3(0.0)), vec3(1.16));
        float poreAO = mix(0.78, 1.14, calyx) * (0.82 + 0.34 * fbmLow) * polypSheen;
        if (isBrain > 0.5) {
            // Vivid grooved brain coral (deep emerald/teal valley vs luminous mint-ivory ridge crest!)
            vec3 valleyCol = baseCol * vec3(0.46, 0.62, 0.68);
            vec3 crestCol = mix(baseCol * vec3(1.28, 1.32, 1.14), vec3(0.84, 0.92, 0.78), 0.45);
            albedo = mix(valleyCol, crestCol, smoothstep(0.22, 0.88, growthRim)) * (0.84 + 0.24 * calyx) * polypSheen;
        } else if (isPlate > 0.5) {
            // Delicate radial Montipora / Acropora growth striations + crisp ivory margin
            float ang = atan(vLocalPos.z, vLocalPos.x);
            float rad = length(vLocalPos.xz);
            float stria = 0.5 + 0.5 * sin(ang * 34.0 + fbmLow * 2.5) * cos(rad * 14.0 - fbmLow * 1.4);
            vec3 creamRim = vec3(0.92, 0.88, 0.76);
            float rimBlend = pow(growthRim, 2.1);
            albedo = mix(baseCol * (0.86 + 0.24 * stria), creamRim, rimBlend * 0.78) * poreAO;
        } else if (isSponge > 0.5) {
            // Velvety porous sponge skin with subtle sunlit osculum lip glow
            vec3 spongeRim = mix(baseCol * 1.35, vec3(0.94, 0.88, 0.74), 0.28);
            albedo = mix(baseCol, spongeRim, growthRim * 0.65) * mix(0.82, 1.16, calyx) * polypSheen;
        } else {
            vec3 creamRim = vec3(0.92, 0.86, 0.72);
            float rimBlend = pow(growthRim, 1.95);
            albedo = mix(baseCol, creamRim, rimBlend * 0.74) * poreAO;
        }
    } else {
        // Flowing ruffled seaweed, lacy gorgonian sea fans, anemones & soft fleshy corals
        float fbm = reefFbm(vWorldPos * 5.0);
        float vein = 0.5 + 0.5 * sin(vWorldPos.x * 26.0 + vWorldPos.z * 22.0 + fbm * 4.0);
        float livePulse = 1.0 + 0.08 * sin(uTime * 2.2 + vWorldPos.x * 2.6 - vWorldPos.z * 2.2);
        float texMod = (0.78 + 0.30 * fbm + 0.14 * vein) * livePulse;
        vec3 baseCol = pow(max(vColor.rgb * vTint, vec3(0.0)), vec3(1.38));
        albedo = mix(baseCol, baseCol * vec3(1.26, 1.28, 1.08), growthRim * 0.70) * texMod;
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

/**
 * Sculpted solid 3D tropical reef fish mesh swimming along +Z (dorsal +Y, plump rounded flanks +-X).
 * Built with watertight outward CCW normals for opaque depth-tested CULLFACE_BACK instancing.
 */
function buildFish3DMesh(device) {
    const pos = [];
    const uv = [];
    const idx = [];
    const pushV = (x, y, z, u, v) => {
        const i = pos.length / 3;
        pos.push(x, y, z);
        uv.push(u, v);
        return i;
    };
    const pushTri = (a, b, c) => idx.push(a, b, c);

    // 1) Sleek laterally-compressed 3D body from tapered snout (z = +1.0) to narrow caudal peduncle (z = -0.62)
    const segZ = 16;
    const segR = 16;
    const bodyRings = [];
    for (let k = 0; k <= segZ; k++) {
        const t = k / segZ; // 0 = nose, 1 = peduncle
        const z = 1.0 - t * 1.62;
        // Hydrodynamic reef fish profile: sharper streamlined nose, slender airfoil flanks, graceful tapered tail stalk
        const noseTaper = Math.pow(Math.sin(Math.pow(t, 0.78) * Math.PI * 0.94 + 0.02), 0.88);
        const flankTaper = Math.pow(Math.sin(Math.pow(t, 0.66) * Math.PI * 0.96 + 0.02), 0.82);
        const ry = Math.max(0.014, 0.40 * noseTaper + (t > 0.76 ? 0.048 * Math.pow((t - 0.76) / 0.24, 0.6) : 0.0));
        const rx = Math.max(0.008, 0.128 * flankTaper + (t > 0.82 ? 0.014 : 0.0));
        const yOff = 0.015 * Math.sin(t * Math.PI);
        const ring = [];
        for (let s = 0; s <= segR; s++) {
            const th = (s / segR) * Math.PI * 2;
            const ct = Math.cos(th), st = Math.sin(th);
            // Airfoil dorsal/ventral keel pinch (no sausage-round balloon top/bottom!)
            const pinch = 1.0 - 0.28 * Math.pow(Math.abs(st), 1.8);
            const keel = st < 0 ? 0.86 : 1.0;
            ring.push(pushV(ct * rx * pinch, st * ry * keel + yOff, z, 0.0, t));
        }
        bodyRings.push(ring);
    }
    for (let k = 0; k < segZ; k++) {
        for (let s = 0; s < segR; s++) {
            const a = bodyRings[k][s], b = bodyRings[k][s + 1];
            const c = bodyRings[k + 1][s], d = bodyRings[k + 1][s + 1];
            pushTri(a, c, d);
            pushTri(a, d, b);
        }
    }
    // Close snout tip & caudal peduncle cleanly
    const noseV = pushV(0, 0.0, 1.03, 0.0, 0.0);
    for (let s = 0; s < segR; s++) pushTri(noseV, bodyRings[0][s], bodyRings[0][s + 1]);
    const backV = pushV(0, 0.0, -0.64, 0.0, 1.0);
    for (let s = 0; s < segR; s++) pushTri(backV, bodyRings[segZ][s + 1], bodyRings[segZ][s]);

    // Helper: solid double-sided fin quad strip in YZ plane with slight 3D thickness (never razor-culled)
    const addMidFin = (cols, tag) => {
        const right = [];
        const left = [];
        for (let i = 0; i < cols.length; i++) {
            const c = cols[i]; // [z0, y0, th0, z1, y1, th1]
            right.push([pushV(c[2], c[1], c[0], tag, c[6]), pushV(c[5], c[4], c[3], tag, c[7])]);
            left.push([pushV(-c[2], c[1], c[0], tag, c[6]), pushV(-c[5], c[4], c[3], tag, c[7])]);
        }
        for (let i = 0; i < cols.length - 1; i++) {
            // Right (+X outward)
            pushTri(right[i][0], right[i + 1][0], right[i + 1][1]);
            pushTri(right[i][0], right[i + 1][1], right[i][1]);
            // Left (-X outward)
            pushTri(left[i][0], left[i + 1][1], left[i + 1][0]);
            pushTri(left[i][0], left[i][1], left[i + 1][1]);
        }
    };

    // 2) Forked 3D caudal tail fin (z = -0.56 -> -1.16)
    addMidFin([
        [-0.56, -0.09, 0.024, -0.56, 0.11, 0.024, 0.0, 1.0],
        [-0.78, -0.24, 0.015, -0.78, 0.28, 0.015, 0.0, 1.0],
        [-1.08, -0.44, 0.006, -1.10, 0.48, 0.006, 0.0, 1.0]
    ], 0.35);
    // Slight central fork notch cut by leaving upper/lower lobes sculpted independently:
    // Replace flat back edge with upper & lower forked lobes cleanly
    idx.length -= 12;
    const addForkLobe = (sign) => {
        const th0 = 0.022, th1 = 0.013, th2 = 0.005;
        const r0 = pushV(th0, sign * 0.01, -0.56, 0.35, 0.5);
        const r1 = pushV(th0, sign * 0.12, -0.56, 0.35, 1.0);
        const r2 = pushV(th1, sign * 0.02, -0.80, 0.35, 0.5);
        const r3 = pushV(th1, sign * 0.30, -0.80, 0.35, 1.0);
        const r4 = pushV(th2, sign * 0.44, -1.14, 0.35, 1.0);
        const l0 = pushV(-th0, sign * 0.01, -0.56, 0.35, 0.5);
        const l1 = pushV(-th0, sign * 0.12, -0.56, 0.35, 1.0);
        const l2 = pushV(-th1, sign * 0.02, -0.80, 0.35, 0.5);
        const l3 = pushV(-th1, sign * 0.30, -0.80, 0.35, 1.0);
        const l4 = pushV(-th2, sign * 0.44, -1.14, 0.35, 1.0);
        if (sign > 0) {
            pushTri(r0, r2, r3); pushTri(r0, r3, r1); pushTri(r2, r4, r3);
            pushTri(l0, l3, l2); pushTri(l0, l1, l3); pushTri(l2, l3, l4);
        } else {
            pushTri(r0, r3, r2); pushTri(r0, r1, r3); pushTri(r2, r3, r4);
            pushTri(l0, l2, l3); pushTri(l0, l3, l1); pushTri(l2, l4, l3);
        }
    };
    addForkLobe(1);
    addForkLobe(-1);

    // 3) Swept dorsal fin crest along spine (+Y)
    addMidFin([
        [0.42, 0.34, 0.018, 0.24, 0.48, 0.008, 0.0, 1.0],
        [0.08, 0.39, 0.016, -0.06, 0.64, 0.006, 0.0, 1.0],
        [-0.24, 0.28, 0.014, -0.38, 0.56, 0.005, 0.0, 1.0],
        [-0.46, 0.14, 0.010, -0.58, 0.30, 0.004, 0.0, 1.0]
    ], 0.35);

    // 4) Ventral / anal fin along lower rear belly
    addMidFin([
        [-0.12, -0.34, 0.014, -0.22, -0.49, 0.006, 0.0, 1.0],
        [-0.30, -0.24, 0.012, -0.44, -0.46, 0.005, 0.0, 1.0],
        [-0.48, -0.11, 0.009, -0.56, -0.26, 0.004, 0.0, 1.0]
    ], 0.35);

    // 5) Paired sleek translucent pectoral fins nestled tight beside gill plates
    for (const side of [-1, 1]) {
        const rootTop = pushV(side * 0.11, -0.05, 0.34, 0.75, 0.0);
        const rootBot = pushV(side * 0.10, -0.14, 0.29, 0.75, 0.0);
        const tipTop = pushV(side * 0.26, -0.08, -0.04, 0.75, 1.0);
        const tipBot = pushV(side * 0.22, -0.19, -0.12, 0.75, 1.0);
        const backR = pushV(side * 0.11, -0.09, 0.24, 0.75, 0.0);
        // Outward top/outer face + underside face
        if (side > 0) {
            pushTri(rootTop, tipTop, tipBot);
            pushTri(rootTop, tipBot, rootBot);
            pushTri(rootTop, backR, tipTop);
            pushTri(backR, rootBot, tipBot);
            pushTri(backR, tipBot, tipTop);
        } else {
            pushTri(rootTop, tipBot, tipTop);
            pushTri(rootTop, rootBot, tipBot);
            pushTri(rootTop, tipTop, backR);
            pushTri(backR, tipBot, rootBot);
            pushTri(backR, tipTop, tipBot);
        }
    }

    const pArr = new Float32Array(pos);
    const iArr = new Uint32Array(idx);
    const nArr = new Float32Array(calculateNormals(pArr, iArr));
    const mesh = new Mesh(device);
    mesh.setPositions(pArr);
    mesh.setNormals(nArr);
    mesh.setUvs(0, new Float32Array(uv));
    mesh.setIndices(iArr);
    mesh.update();
    mesh.aabb = new BoundingBox(new Vec3(0, -10, 0), new Vec3(700, 40, 700));
    return mesh;
}

const FISH3D_VS = /* glsl */ `
attribute vec3 vertex_position;
attribute vec3 vertex_normal;
attribute vec2 vertex_texCoord0;
attribute vec4 instance_posScale;
attribute vec4 instance_rotMeta; // yaw, pitch, bankRoll, speciesId
attribute vec4 instance_anim;    // r, g, b, swimPhase

uniform mat4 matrix_view;
uniform mat4 matrix_viewProjection;
uniform float uTime;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vLocalPos;
varying vec2 vMeta;
varying vec4 vColor;
varying float vSpecies;

void main() {
    float sz = instance_posScale.w;
    float sp = instance_rotMeta.w;
    float phase = instance_anim.w;
    float finTag = vertex_texCoord0.x;

    // Distinct realistic 3D proportions per tropical reef species
    vec3 spScale = vec3(1.0);
    if (sp > 1.5 && sp < 2.5) {
        spScale = vec3(0.76, 1.32, 0.90); // tall laterally-thin butterflyfish disc
    } else if (sp > 0.5 && sp < 1.5) {
        spScale = vec3(0.88, 0.78, 1.14); // sleek darting chromis fusilier
    } else if (sp > 2.5 && sp < 3.5) {
        spScale = vec3(1.04, 0.98, 0.92); // compact oval clownfish
    } else if (sp > 3.5) {
        spScale = vec3(0.82, 0.96, 0.96); // crisp bicolor damselfish
    }

    vec3 p = vertex_position * spScale;
    vec3 n = vertex_normal;

    // Real-time traveling S-wave swimming flex (rigid snout, lively whipping caudal tail fin!)
    float tailT = clamp((0.45 - vertex_position.z) / 1.55, 0.0, 1.0);
    float flexAmp = 0.24 * tailT * tailT;
    float wave = sin(phase - vertex_position.z * 3.8);
    p.x += wave * flexAmp;
    float dWave = cos(phase - vertex_position.z * 3.8) * 3.8 * flexAmp;
    n.z += n.x * dWave * 0.45;

    // Gentle pectoral fin rowing flutter
    if (finTag > 0.65) {
        float side = sign(vertex_position.x);
        float flap = sin(phase * 1.45) * 0.28 * vertex_texCoord0.y;
        p.y += flap * 0.55;
        p.z -= flap * side * 0.14 * side;
    }

    p *= sz;

    // Bank/roll -> pitch -> yaw into actual 3D swim direction
    float roll = instance_rotMeta.z;
    float pitch = instance_rotMeta.y;
    float yaw = instance_rotMeta.x;

    float cr = cos(roll), sr = sin(roll);
    p = vec3(p.x * cr - p.y * sr, p.x * sr + p.y * cr, p.z);
    n = vec3(n.x * cr - n.y * sr, n.x * sr + n.y * cr, n.z);

    float cp = cos(pitch), spA = sin(pitch);
    p = vec3(p.x, p.y * cp - p.z * spA, p.y * spA + p.z * cp);
    n = vec3(n.x, n.y * cp - n.z * spA, n.y * spA + n.z * cp);

    float cy = cos(yaw), sy = sin(yaw);
    p = vec3(p.x * cy + p.z * sy, p.y, -p.x * sy + p.z * cy);
    n = vec3(n.x * cy + n.z * sy, n.y, -n.x * sy + n.z * cy);

    vec3 wp = p + instance_posScale.xyz;
    vWorldPos = wp;
    vWorldNormal = normalize(n);
    vLocalPos = vertex_position;
    vMeta = vertex_texCoord0;
    vColor = vec4(instance_anim.rgb, 1.0);
    vSpecies = sp;
    gl_Position = matrix_viewProjection * vec4(wp, 1.0);
}
`;

const FISH3D_FS = /* glsl */ `
precision highp float;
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
varying vec3 vLocalPos;
varying vec2 vMeta;
varying vec4 vColor;
varying float vSpecies;

void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 toCam = view_position - vWorldPos;
    float dist = length(toCam);
    vec3 V = toCam / max(dist, 1e-4);
    vec3 L = normalize(vec3(uSunDir.x * 0.42, max(uSunDir.y, 0.62), uSunDir.z * 0.42));

    float z = vLocalPos.z;
    float y = vLocalPos.y;
    float isFin = smoothstep(0.20, 0.36, vMeta.x);

    // Photorealistic diamond overlapping scale relief & metallic flank shimmer
    vec2 scUv = vec2(z * 16.0 + y * 14.0, z * 16.0 - y * 14.0);
    vec2 scF = fract(scUv) - 0.5;
    float scaleDome = clamp(1.0 - dot(scF, scF) * 2.8, 0.0, 1.0);
    float scaleEdge = smoothstep(0.42, 0.14, length(scF));
    float bodyZone = (1.0 - isFin) * smoothstep(0.42, 0.24, z) * smoothstep(-0.62, -0.45, z);
    N = normalize(N + vec3(0.0, scF.y * 0.26, scF.x * 0.26) * bodyZone);

    // Curved gill operculum seam & subtle mouth crease for real anatomical sharpness (zero toy smoothness!)
    float gillArch = abs((z - 0.44) + y * y * 1.15);
    float gillLine = smoothstep(0.026, 0.005, gillArch) * smoothstep(-0.24, 0.14, y) * smoothstep(0.04, 0.08, abs(vLocalPos.x)) * (1.0 - isFin);
    float latLine = smoothstep(0.018, 0.003, abs(y - (0.04 + 0.05 * sin((z + 0.2) * 2.2)))) * bodyZone;
    float mouthSeam = smoothstep(0.032, 0.008, abs(y + 0.04)) * smoothstep(0.86, 0.96, z) * (1.0 - isFin);

    // Delicate radiating fin-ray striations along dorsal, caudal, anal & pectoral fins
    float finRay = 0.5 + 0.5 * sin((atan(y, -(z + 0.45)) * 42.0) + z * 18.0);
    float finTipFade = smoothstep(0.35, 1.0, vMeta.y);

    // True oceanic countershading: rich darker dorsal ridge -> metallic iridescent flank -> pearly silver belly
    vec3 base = vColor.rgb;
    float backMask = smoothstep(-0.08, 0.30, y);
    float bellyMask = smoothstep(0.02, -0.32, y);
    vec3 dorsalCol = base * vec3(0.56, 0.60, 0.68);
    vec3 silverBelly = mix(base * 0.55, vec3(0.76, 0.84, 0.88), 0.72);
    vec3 albedo = mix(mix(base * 0.92, dorsalCol, backMask), silverBelly, bellyMask * 0.68 * (1.0 - isFin));

    if (vSpecies < 0.5) {
        // Sea goldie anthias: rich amber-coral dorsal fading to warm rose flank & delicate translucent pink-gold fin tips
        albedo = mix(albedo, vec3(0.92, 0.30, 0.38), isFin * (0.38 + 0.36 * finTipFade));
        albedo *= 0.90 + 0.14 * scaleDome * bodyZone;
    } else if (vSpecies >= 0.5 && vSpecies < 1.5) {
        // Blue-green chromis: metallic teal-cobalt dorsal fading cleanly to crisp silver flanks
        vec3 chromisBack = vec3(0.08, 0.44, 0.66);
        albedo = mix(albedo, chromisBack, backMask * 0.55 * (1.0 - isFin));
        albedo = mix(albedo, vec3(0.07, 0.24, 0.38), isFin * smoothstep(-0.45, -1.05, z) * 0.62);
    } else if (vSpecies >= 1.5 && vSpecies < 2.5) {
        // Reef butterflyfish: warm honey-gold oval with crisp feathered charcoal bands + pale brow/snout
        float fbmStripe = sin(y * 18.0 + z * 10.0) * 0.012;
        float b1 = smoothstep(0.095, 0.032, abs(z - 0.56 + fbmStripe));
        float b2 = smoothstep(0.115, 0.036, abs(z + 0.03 - fbmStripe));
        float b3 = smoothstep(0.085, 0.025, abs(z + 0.50));
        float band = clamp(b1 + b2 * 0.95 + b3 * 0.65, 0.0, 1.0) * (1.0 - isFin * 0.28);
        albedo = mix(albedo, vec3(0.06, 0.07, 0.09), band * 0.92);
        albedo = mix(albedo, vec3(0.88, 0.86, 0.72), smoothstep(0.68, 0.92, z) * 0.38);
    } else if (vSpecies >= 2.5 && vSpecies < 3.5) {
        // Ocellaris clownfish: warm burnt-tangerine with fine black-edged white saddle bars
        float w1 = smoothstep(0.095, 0.042, abs(z - 0.42));
        float w2 = smoothstep(0.105, 0.044, abs(z + 0.14));
        float rim1 = smoothstep(0.135, 0.090, abs(z - 0.42)) - w1;
        float rim2 = smoothstep(0.145, 0.098, abs(z + 0.14)) - w2;
        albedo = mix(albedo, vec3(0.04, 0.04, 0.05), clamp(rim1 + rim2, 0.0, 1.0) * 0.90 * (1.0 - isFin));
        albedo = mix(albedo, vec3(0.92, 0.94, 0.96), clamp(w1 + w2, 0.0, 1.0) * 0.92 * (1.0 - isFin));
        albedo = mix(albedo, vec3(0.05, 0.05, 0.06), isFin * smoothstep(-0.76, -1.04, z) * 0.78);
    } else {
        // Bicolor damselfish: deep indigo-slate front blending sharply into clean ivory tail
        float rear = smoothstep(-0.04, -0.18, z);
        albedo = mix(vec3(0.08, 0.12, 0.22), vec3(0.88, 0.91, 0.94), rear);
    }

    // Apply natural scale micro-contrast, gill crease, lateral line & striated fin rays
    albedo *= mix(1.0, 0.88 + 0.18 * scaleEdge, bodyZone * 0.65);
    albedo *= (1.0 - gillLine * 0.48 - mouthSeam * 0.55 - latLine * 0.16);
    if (isFin > 0.2) {
        albedo *= (0.76 + 0.26 * finRay) * (1.0 - finTipFade * 0.22);
    }

    // Smaller natural obsidian eye recessed slightly into the brow with muted metallic bronze-gold iris
    if (isFin < 0.2 && abs(vLocalPos.x) > 0.03) {
        float eyeD = length(vec2(z - 0.64, y - 0.09));
        float socket = smoothstep(0.095, 0.065, eyeD);
        float iris = smoothstep(0.068, 0.046, eyeD);
        float pupil = smoothstep(0.046, 0.028, eyeD);
        float glint = smoothstep(0.015, 0.004, length(vec2(z - 0.655, y - 0.105)));
        albedo *= (1.0 - socket * 0.26);
        albedo = mix(albedo, vec3(0.46, 0.42, 0.30), iris * 0.72);
        albedo = mix(albedo, vec3(0.015, 0.020, 0.028), pupil * 0.98);
        albedo += vec3(0.75, 0.92, 1.0) * glint * 0.85;
    }

    float depth = max(0.0, -vWorldPos.y);
    float uwDepth = max(uUwDepth, max(0.0, -view_position.y));
    float uwSun = mix(0.14, 1.0, smoothstep(-0.14, 0.24, uSunDir.y));
    float stormDim = 1.0 - uStorm * 0.88;
    float depthLight = exp(-max(0.0, depth - 8.0) * 0.045);

    float ndl = max(dot(N, L), 0.0);
    float wrap = clamp((dot(N, L) + 0.45) / 1.45, 0.0, 1.0);
    vec3 sunCol = mix(vec3(0.90, 0.97, 1.0), uSunColor, 0.42);
    vec3 depthTint = exp(-vec3(0.068, 0.024, 0.010) * max(0.0, depth - 4.0));
    vec3 ambBlue = mix(vec3(0.032, 0.165, 0.275), vec3(0.088, 0.365, 0.495), N.y * 0.5 + 0.5) * (0.40 + 0.85 * uwSun) * depthLight;
    vec3 sandBounce = vec3(0.11, 0.25, 0.28) * max(0.0, -N.y) * uwSun * depthLight * stormDim;
    vec3 direct = sunCol * uSunIntensity * 0.68 * wrap * depthTint * depthLight * stormDim;

    // Crisp metallic scale specular glint + dynamic overhead caustic ripple across dorsal back!
    float dorsalCaust = (0.5 + 0.5 * sin(vWorldPos.x * 3.6 + uTime * 2.1) * cos(vWorldPos.z * 3.4 - uTime * 1.7));
    direct += vec3(0.45, 0.82, 0.96) * pow(dorsalCaust, 3.0) * smoothstep(0.1, 0.85, N.y) * 0.38 * uwSun * depthLight * stormDim;

    vec3 H = normalize(L + V);
    float spec = pow(max(dot(N, H), 0.0), mix(42.0, 20.0, isFin)) * mix(0.68, 0.24, isFin) * ndl * uwSun * depthLight * stormDim;
    float rim = pow(1.0 - max(dot(N, V), 0.0), 2.8);
    vec3 sss = mix(albedo, vec3(0.68, 0.96, 1.0), 0.45) * rim * (0.28 + 0.40 * isFin) * uwSun * depthLight * stormDim;
    vec3 lit = albedo * (ambBlue + sandBounce + direct) + sss + sunCol * spec;

    if (uStorm > 0.001) {
        vec3 flashAmb = vec3(0.035, 0.072, 0.11) * uLightningFlash;
        lit = mix(lit, albedo * (vec3(0.018, 0.042, 0.058) + flashAmb), uStorm * 0.82);
    }

    // Exact match to underwaterReef fog curve so 3D fish melt naturally into distant blue haze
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
    gl_FragColor = vec4(mix(lit * absorb, uwFog, clamp(fogFac, 0.0, 1.0)), 1.0);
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
    // Sparse meandering coral-garden & boulder bands (~25-30% coverage) separated by wide clean sandy plains.
    const warpX = Math.sin(wz * 0.026 + 0.7) * 18.0 + Math.cos(wx * 0.018) * 11.0;
    const warpZ = Math.cos(wx * 0.029 - 1.1) * 18.0 + Math.sin(wz * 0.020) * 11.0;
    const px = wx + warpX;
    const pz = wz + warpZ;
    const a = 0.5 + 0.5 * Math.sin(px * 0.038) * Math.cos(pz * 0.036);
    const b = 0.5 + 0.5 * Math.cos(px * 0.022 - pz * 0.025 + 1.4);
    return smoothstep(0.46, 0.80, a * 0.56 + b * 0.44);
}

function macroFloraPatch(wx, wz) {
    // Broader undulating seagrass & kelp meadow belts (~55% coverage) wrapping reef oases with open sand channels.
    const warpX = Math.sin(wz * 0.024 + 0.4) * 16.0 + Math.cos(wx * 0.019) * 9.0;
    const warpZ = Math.cos(wx * 0.027 - 0.9) * 16.0 + Math.sin(wz * 0.021) * 9.0;
    const px = wx + warpX;
    const pz = wz + warpZ;
    const a = 0.5 + 0.5 * Math.sin(px * 0.044) * Math.cos(pz * 0.040);
    const b = 0.5 + 0.5 * Math.cos(px * 0.026 - pz * 0.029 + 1.1);
    return smoothstep(0.28, 0.70, a * 0.54 + b * 0.46);
}

// Power-law size variance: plenty of small/medium colonies mixed with dramatic giant hero specimens.
function variedScale(r, minS, maxS, exp = 1.45) {
    return minS + Math.pow(r, exp) * (maxS - minS);
}

function edgeAndDepthScale(wx, wz, camX, camZ, halfSpan, startH, fullH) {
    const hab = evaluateReefHabitat(wx, wz, startH, fullH);
    if (hab <= 0.0) return { hab: 0.0, scaleMul: 0.0, probMul: 0.0 };
    const edgeDist = Math.max(Math.abs(wx - camX), Math.abs(wz - camZ));
    const ringFade = 1.0 - smoothstep(halfSpan * 0.78, halfSpan * 0.99, edgeDist);
    if (ringFade <= 0.02) return { hab: 0.0, scaleMul: 0.0, probMul: 0.0 };
    // Smooth biological succession: sparse young pioneers first, full dense mature colonies deeper offshore.
    return {
        hab,
        scaleMul: (0.46 + 0.54 * hab) * ringFade,
        probMul: Math.pow(hab, 1.35)
    };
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

    // Authentic Great Barrier Reef palettes (vibrant zooxanthellae tones matched to user reference stills).
    const tablePalettes = [
        [0.78, 0.48, 0.24], // warm golden-bronze Acropora
        [0.84, 0.30, 0.24], // terracotta rust table coral
        [0.26, 0.64, 0.58], // Great Barrier Reef jade-teal Montipora scroll
        [0.82, 0.38, 0.42], // copper-rose plate
        [0.64, 0.58, 0.30]  // golden olive-khaki reef plate
    ];
    const digitPalettes = [
        [0.82, 0.38, 0.22], // warm amber-rust w/ ivory tips
        [0.84, 0.26, 0.34], // crimson-rose w/ ivory tips
        [0.70, 0.46, 0.24], // bronze-gold w/ ivory tips
        [0.74, 0.44, 0.40]  // dusty rose-tan w/ ivory tips
    ];
    const stagPalettes = [
        [0.78, 0.58, 0.36], // sunlit golden-tan staghorn
        [0.70, 0.48, 0.46], // lilac-rose staghorn
        [0.60, 0.58, 0.30], // warm olive-gold branching coral
        [0.82, 0.46, 0.30]  // terracotta-peach staghorn
    ];
    const brainPalettes = [
        [0.18, 0.66, 0.60], // vivid teal-white Platygyra (ref still 3!)
        [0.34, 0.62, 0.42], // emerald-jade brain coral
        [0.74, 0.58, 0.28], // sunlit golden-ochre brain dome
        [0.66, 0.42, 0.42]  // warm rose-umber brain coral
    ];
    const softPalettes = [
        [0.84, 0.50, 0.30],
        [0.78, 0.58, 0.34],
        [0.82, 0.42, 0.50]
    ];
    const fanPalettes = [
        [0.92, 0.54, 0.58], // blush rose-pink lacy gorgonian fan (ref still 1!)
        [0.96, 0.50, 0.20], // vibrant amber-orange crinoid/fan
        [0.78, 0.44, 0.72]  // lilac-magenta translucent sea fan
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
            [0.88, 0.44, 0.22],
            [0.88, 0.28, 0.24],
            [0.28, 0.68, 0.60],
            [0.84, 0.38, 0.42]
        ],
        digit: [
            [0.90, 0.40, 0.22],
            [0.88, 0.26, 0.34],
            [0.82, 0.56, 0.24]
        ],
        stag: [
            [0.84, 0.60, 0.36],
            [0.78, 0.48, 0.44],
            [0.84, 0.46, 0.28]
        ],
        brain: [
            [0.20, 0.70, 0.62],
            [0.40, 0.66, 0.44],
            [0.78, 0.60, 0.30]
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

    // 3 distinct smoothly rounded coral-encrusted reef boulder tiers (hero bommies, mid boulders, small cobbles).
    const boulderLarge = buildEncrustedBoulderPair(device, rng, 3.6, 3.2, 3.1, 36, 18, {
        plates: 5, plateR: 0.66, digits: 6, stags: 5, brains: 5, elkhorns: 3,
        barrels: 3, tubes: 4, anemones: 4, fans: 4, softs: 3, seaweed: 4, moss: 10,
        coralS: 0.86, spongeS: 0.78, floraS: 0.56, mossS: 0.78
    }, boulderAllPalettes);
    const boulderMed = buildEncrustedBoulderPair(device, rng, 2.0, 1.72, 1.82, 28, 14, {
        plates: 3, plateR: 0.50, digits: 4, stags: 3, brains: 3, elkhorns: 1,
        barrels: 1, tubes: 3, anemones: 3, fans: 3, softs: 2, seaweed: 3, moss: 7,
        coralS: 0.66, spongeS: 0.60, floraS: 0.46, mossS: 0.66
    }, boulderAllPalettes);
    const boulderSmall = buildEncrustedBoulderPair(device, rng, 1.02, 0.80, 0.92, 22, 12, {
        plates: 0, plateR: 0.0, digits: 2, stags: 2, brains: 2, elkhorns: 0,
        barrels: 0, tubes: 1, anemones: 2, fans: 1, softs: 0, seaweed: 2, moss: 5,
        coralS: 0.44, spongeS: 0.42, floraS: 0.36, mossS: 0.54
    }, boulderAllPalettes);

    // Forward hook cleared against solid coral/plate/boulder footprints so grass stays framed around colonies.
    let hasSolidCoralAt = () => false;

    const makeBoulderFill = (s, probBase, probPatch, minS, maxS, exp, sampleR, buryScale, yMinScale, yMaxScale, zone) =>
        (ix, iz, k, cell, cx, cz, halfSpan, out, off) => {
            const wx = (ix + 0.08 + hash2i(ix, iz, s + 1) * 0.84) * cell;
            const wz = (iz + 0.08 + hash2i(ix, iz, s + 2) * 0.84) * cell;
            const g = edgeAndDepthScale(wx, wz, cx, cz, halfSpan, zone[0], zone[1]);
            if (g.scaleMul <= 0.04) return off;
            const patch = macroReefPatch(wx, wz);
            if (hash2i(ix, iz, s) > (probBase + probPatch * patch) * g.probMul) return off;
            const sl = slopeTilt(wx, wz, sampleR);
            const sc = variedScale(hash2i(ix, iz, s + 3), minS, maxS, exp) * g.scaleMul;
            const yaw = hash2i(ix, iz, s + 4) * Math.PI * 2;
            const sh = 0.88 + hash2i(ix, iz, s + 5) * 0.18;
            const scY = yMinScale + hash2i(ix, iz, s + 6) * (yMaxScale - yMinScale);
            return writeInst(out, off, wx, sl.y - buryScale * sc, wz, sc, yaw, sl.tiltX * 0.25, sl.tiltZ * 0.25, scY, sh, sh * 0.99, sh * 0.98);
        };

    const layers = [
        // 1) Low coralline-encrusted limestone reef base strictly underneath sparse deep coral oases
        makeInstancedLayer(app, 'DeepReefSubBase', subBaseMesh, solidMat, 14.5, 5, 1,
            (ix, iz, k, cell, cx, cz, halfSpan, out, off) => {
                const s = 101;
                const wx = (ix + 0.08 + hash2i(ix, iz, s + 1) * 0.84) * cell;
                const wz = (iz + 0.08 + hash2i(ix, iz, s + 2) * 0.84) * cell;
                const g = edgeAndDepthScale(wx, wz, cx, cz, halfSpan, REEF_ZONES.subBase[0], REEF_ZONES.subBase[1]);
                if (g.scaleMul <= 0.04) return off;
                const patch = macroReefPatch(wx, wz);
                if (hash2i(ix, iz, s) > (0.01 + 0.62 * patch) * g.probMul) return off;
                const sl = slopeTilt(wx, wz);
                const sc = variedScale(hash2i(ix, iz, s + 3), 0.38, 2.15, 2.0) * g.scaleMul;
                const yaw = hash2i(ix, iz, s + 4) * Math.PI * 2;
                const sh = 0.76 + hash2i(ix, iz, s + 5) * 0.28;
                return writeInst(out, off, wx, sl.centerY - 0.18 * sc, wz, sc, yaw, sl.tiltX * 0.4, sl.tiltZ * 0.4, 0.55 + hash2i(ix, iz, s + 6) * 0.40, sh, sh * 0.96, sh * 0.98);
            }),

        // 2) Rare hero stacked Acropora table centerpieces with wide 6x size spread
        makeInstancedLayer(app, 'DeepReefTableStacks', tableStackMesh, solidMat, 12.5, 5, 1,
            (ix, iz, k, cell, cx, cz, halfSpan, out, off) => {
                const s = 211;
                const wx = (ix + 0.06 + hash2i(ix, iz, s + 1) * 0.88) * cell;
                const wz = (iz + 0.06 + hash2i(ix, iz, s + 2) * 0.88) * cell;
                const g = edgeAndDepthScale(wx, wz, cx, cz, halfSpan, REEF_ZONES.tableStack[0], REEF_ZONES.tableStack[1]);
                if (g.scaleMul <= 0.04) return off;
                const patch = macroReefPatch(wx, wz);
                if (hash2i(ix, iz, s) > (0.00 + 0.56 * patch) * g.probMul) return off;
                const sl = slopeTilt(wx, wz);
                const sc = variedScale(hash2i(ix, iz, s + 3), 0.30, 1.95, 2.1) * g.scaleMul;
                const yaw = hash2i(ix, iz, s + 4) * Math.PI * 2;
                const pal = tablePalettes[Math.floor(hash2i(ix, iz, s + 5) * tablePalettes.length)];
                return writeInst(out, off, wx, sl.y - 0.06, wz, sc, yaw, sl.tiltX * 0.35, sl.tiltZ * 0.35, 0.68 + hash2i(ix, iz, s + 6) * 0.52, pal[0], pal[1], pal[2]);
            }),

        // 3) Smooth single scalloped Acropora plate brackets scattered sparsely across deep oases
        makeInstancedLayer(app, 'DeepReefPlateSingles', plateSingleMesh, solidMat, 9.8, 5, 1,
            (ix, iz, k, cell, cx, cz, halfSpan, out, off) => {
                const s = 307;
                const wx = (ix + 0.06 + hash2i(ix, iz, s + 1) * 0.88) * cell;
                const wz = (iz + 0.06 + hash2i(ix, iz, s + 2) * 0.88) * cell;
                const g = edgeAndDepthScale(wx, wz, cx, cz, halfSpan, REEF_ZONES.plate[0], REEF_ZONES.plate[1]);
                if (g.scaleMul <= 0.04) return off;
                const patch = macroReefPatch(wx, wz);
                if (hash2i(ix, iz, s) > (0.01 + 0.58 * patch) * g.probMul) return off;
                const sl = slopeTilt(wx, wz);
                const sc = variedScale(hash2i(ix, iz, s + 3), 0.28, 1.90, 2.15) * g.scaleMul;
                const yaw = hash2i(ix, iz, s + 4) * Math.PI * 2;
                const pal = tablePalettes[Math.floor(hash2i(ix, iz, s + 5) * tablePalettes.length)];
                return writeInst(out, off, wx, sl.centerY - 0.05 + hash2i(ix, iz, s + 6) * 0.34, wz, sc, yaw, sl.tiltX * 0.4 + (hash2i(ix, iz, s + 7) - 0.5) * 0.18, sl.tiltZ * 0.4, 0.85 + hash2i(ix, iz, s + 8) * 0.35, pal[0], pal[1], pal[2]);
            }),

        // 4) Smooth hollow fluted barrel/vase sponges
        makeInstancedLayer(app, 'DeepReefBarrelSponges', barrelMesh, softMat, 10.8, 5, 1,
            (ix, iz, k, cell, cx, cz, halfSpan, out, off) => {
                const s = 1217;
                const wx = (ix + 0.06 + hash2i(ix, iz, s + 1) * 0.88) * cell;
                const wz = (iz + 0.06 + hash2i(ix, iz, s + 2) * 0.88) * cell;
                const g = edgeAndDepthScale(wx, wz, cx, cz, halfSpan, REEF_ZONES.barrel[0], REEF_ZONES.barrel[1]);
                if (g.scaleMul <= 0.04) return off;
                const patch = macroReefPatch(wx, wz);
                if (hash2i(ix, iz, s) > (0.01 + 0.56 * patch) * g.probMul) return off;
                const sl = slopeTilt(wx, wz);
                const sc = variedScale(hash2i(ix, iz, s + 3), 0.34, 2.05, 2.0) * g.scaleMul;
                const yaw = hash2i(ix, iz, s + 4) * Math.PI * 2;
                const pal = barrelPalettes[Math.floor(hash2i(ix, iz, s + 5) * barrelPalettes.length)];
                return writeInst(out, off, wx, sl.y - 0.05, wz, sc, yaw, (hash2i(ix, iz, s + 7) - 0.5) * 0.16, (hash2i(ix, iz, s + 8) - 0.5) * 0.16, 0.72 + hash2i(ix, iz, s + 6) * 0.62, pal[0], pal[1], pal[2]);
            }),

        // 5) Smooth hollow bowed chimney tube sponge clusters
        makeInstancedLayer(app, 'DeepReefTubeSponges', tubeMesh, softMat, 9.8, 5, 1,
            (ix, iz, k, cell, cx, cz, halfSpan, out, off) => {
                const s = 1327;
                const wx = (ix + 0.06 + hash2i(ix, iz, s + 1) * 0.88) * cell;
                const wz = (iz + 0.06 + hash2i(ix, iz, s + 2) * 0.88) * cell;
                const g = edgeAndDepthScale(wx, wz, cx, cz, halfSpan, REEF_ZONES.tube[0], REEF_ZONES.tube[1]);
                if (g.scaleMul <= 0.04) return off;
                const patch = macroReefPatch(wx, wz);
                if (hash2i(ix, iz, s) > (0.01 + 0.58 * patch) * g.probMul) return off;
                const sl = slopeTilt(wx, wz);
                const sc = variedScale(hash2i(ix, iz, s + 3), 0.30, 1.95, 2.1) * g.scaleMul;
                const yaw = hash2i(ix, iz, s + 4) * Math.PI * 2;
                const pal = tubePalettes[Math.floor(hash2i(ix, iz, s + 5) * tubePalettes.length)];
                return writeInst(out, off, wx, sl.y - 0.04, wz, sc, yaw, sl.tiltX * 0.35, sl.tiltZ * 0.35, 0.75 + hash2i(ix, iz, s + 6) * 0.65, pal[0], pal[1], pal[2]);
            }),

        // 6) Smooth rounded 3D palmate elkhorn coral fronds
        makeInstancedLayer(app, 'DeepReefElkhornCorals', elkhornMesh, softMat, 10.8, 5, 1,
            (ix, iz, k, cell, cx, cz, halfSpan, out, off) => {
                const s = 1439;
                const wx = (ix + 0.06 + hash2i(ix, iz, s + 1) * 0.88) * cell;
                const wz = (iz + 0.06 + hash2i(ix, iz, s + 2) * 0.88) * cell;
                const g = edgeAndDepthScale(wx, wz, cx, cz, halfSpan, REEF_ZONES.elkhorn[0], REEF_ZONES.elkhorn[1]);
                if (g.scaleMul <= 0.04) return off;
                const patch = macroReefPatch(wx, wz);
                if (hash2i(ix, iz, s) > (0.00 + 0.54 * patch) * g.probMul) return off;
                const sl = slopeTilt(wx, wz);
                const sc = variedScale(hash2i(ix, iz, s + 3), 0.32, 1.90, 2.0) * g.scaleMul;
                const yaw = hash2i(ix, iz, s + 4) * Math.PI * 2;
                const pal = elkhornPalettes[Math.floor(hash2i(ix, iz, s + 5) * elkhornPalettes.length)];
                return writeInst(out, off, wx, sl.y - 0.05, wz, sc, yaw, sl.tiltX * 0.3, sl.tiltZ * 0.3, 0.72 + hash2i(ix, iz, s + 6) * 0.52, pal[0], pal[1], pal[2]);
            }),

        // 7) Plump rounded digitate rosettes
        makeInstancedLayer(app, 'DeepReefDigitClusters', digitMesh, solidMat, 8.2, 6, 1,
            (ix, iz, k, cell, cx, cz, halfSpan, out, off) => {
                const s = 419;
                const wx = (ix + 0.06 + hash2i(ix, iz, s + 1) * 0.88) * cell;
                const wz = (iz + 0.06 + hash2i(ix, iz, s + 2) * 0.88) * cell;
                const g = edgeAndDepthScale(wx, wz, cx, cz, halfSpan, REEF_ZONES.digit[0], REEF_ZONES.digit[1]);
                if (g.scaleMul <= 0.04) return off;
                const patch = macroReefPatch(wx, wz);
                if (hash2i(ix, iz, s) > (0.01 + 0.60 * patch) * g.probMul) return off;
                const sl = slopeTilt(wx, wz);
                const sc = variedScale(hash2i(ix, iz, s + 3), 0.30, 1.85, 2.15) * g.scaleMul;
                const yaw = hash2i(ix, iz, s + 4) * Math.PI * 2;
                const pal = digitPalettes[Math.floor(hash2i(ix, iz, s + 5) * digitPalettes.length)];
                return writeInst(out, off, wx, sl.y - 0.04 + hash2i(ix, iz, s + 6) * 0.14, wz, sc, yaw, sl.tiltX * 0.45, sl.tiltZ * 0.45, 0.76 + hash2i(ix, iz, s + 7) * 0.48, pal[0], pal[1], pal[2]);
            }),

        // 8) Silky curved branching staghorn antler clumps
        makeInstancedLayer(app, 'DeepReefStaghornBeds', stagMesh, solidMat, 8.6, 6, 1,
            (ix, iz, k, cell, cx, cz, halfSpan, out, off) => {
                const s = 523;
                const wx = (ix + 0.06 + hash2i(ix, iz, s + 1) * 0.88) * cell;
                const wz = (iz + 0.06 + hash2i(ix, iz, s + 2) * 0.88) * cell;
                const g = edgeAndDepthScale(wx, wz, cx, cz, halfSpan, REEF_ZONES.staghorn[0], REEF_ZONES.staghorn[1]);
                if (g.scaleMul <= 0.04) return off;
                const patch = macroReefPatch(wx, wz);
                if (hash2i(ix, iz, s) > (0.01 + 0.58 * patch) * g.probMul) return off;
                const sl = slopeTilt(wx, wz);
                const sc = variedScale(hash2i(ix, iz, s + 3), 0.32, 1.85, 2.15) * g.scaleMul;
                const yaw = hash2i(ix, iz, s + 4) * Math.PI * 2;
                const pal = stagPalettes[Math.floor(hash2i(ix, iz, s + 5) * stagPalettes.length)];
                return writeInst(out, off, wx, sl.y - 0.04, wz, sc, yaw, sl.tiltX * 0.35, sl.tiltZ * 0.35, 0.74 + hash2i(ix, iz, s + 6) * 0.54, pal[0], pal[1], pal[2]);
            }),

        // 9) High-res smoothly rounded grooved brain coral domes (7.5x size variation!)
        makeInstancedLayer(app, 'DeepReefBrainDomes', brainMesh, solidMat, 9.2, 5, 1,
            (ix, iz, k, cell, cx, cz, halfSpan, out, off) => {
                const s = 631;
                const wx = (ix + 0.06 + hash2i(ix, iz, s + 1) * 0.88) * cell;
                const wz = (iz + 0.06 + hash2i(ix, iz, s + 2) * 0.88) * cell;
                const g = edgeAndDepthScale(wx, wz, cx, cz, halfSpan, REEF_ZONES.brain[0], REEF_ZONES.brain[1]);
                if (g.scaleMul <= 0.04) return off;
                const patch = macroReefPatch(wx, wz);
                if (hash2i(ix, iz, s) > (0.02 + 0.58 * patch) * g.probMul) return off;
                const sl = slopeTilt(wx, wz);
                const sc = variedScale(hash2i(ix, iz, s + 3), 0.28, 2.10, 2.2) * g.scaleMul;
                const yaw = hash2i(ix, iz, s + 4) * Math.PI * 2;
                const pal = brainPalettes[Math.floor(hash2i(ix, iz, s + 5) * brainPalettes.length)];
                return writeInst(out, off, wx, sl.y - 0.06 * sc, wz, sc, yaw, sl.tiltX * 0.5, sl.tiltZ * 0.5, 0.68 + hash2i(ix, iz, s + 6) * 0.48, pal[0], pal[1], pal[2]);
            }),

        // 10) Plump bubble-tip sea anemone rosettes seated flush on sand (sl.centerY!)
        makeInstancedLayer(app, 'DeepReefAnemones', anemoneMesh, softMat, 9.4, 5, 1,
            (ix, iz, k, cell, cx, cz, halfSpan, out, off) => {
                const s = 1553;
                const wx = (ix + 0.06 + hash2i(ix, iz, s + 1) * 0.88) * cell;
                const wz = (iz + 0.06 + hash2i(ix, iz, s + 2) * 0.88) * cell;
                const g = edgeAndDepthScale(wx, wz, cx, cz, halfSpan, REEF_ZONES.anemone[0], REEF_ZONES.anemone[1]);
                if (g.scaleMul <= 0.04) return off;
                const patch = macroReefPatch(wx, wz);
                if (hash2i(ix, iz, s) > (0.01 + 0.54 * patch) * g.probMul) return off;
                const sl = slopeTilt(wx, wz);
                const sc = variedScale(hash2i(ix, iz, s + 3), 0.36, 1.80, 2.0) * g.scaleMul;
                const yaw = hash2i(ix, iz, s + 4) * Math.PI * 2;
                const pal = anemonePalettes[Math.floor(hash2i(ix, iz, s + 5) * anemonePalettes.length)];
                return writeInst(out, off, wx, sl.centerY - 0.04 * sc, wz, sc, yaw, sl.tiltX * 0.4, sl.tiltZ * 0.4, 0.78 + hash2i(ix, iz, s + 6) * 0.42, pal[0], pal[1], pal[2]);
            }),

        // 11) Smooth rounded fleshy soft finger corals
        makeInstancedLayer(app, 'DeepReefSoftCorals', fingerMesh, softMat, 9.8, 5, 1,
            (ix, iz, k, cell, cx, cz, halfSpan, out, off) => {
                const s = 743;
                const wx = (ix + 0.06 + hash2i(ix, iz, s + 1) * 0.88) * cell;
                const wz = (iz + 0.06 + hash2i(ix, iz, s + 2) * 0.88) * cell;
                const g = edgeAndDepthScale(wx, wz, cx, cz, halfSpan, REEF_ZONES.soft[0], REEF_ZONES.soft[1]);
                if (g.scaleMul <= 0.04) return off;
                const patch = macroReefPatch(wx, wz);
                if (hash2i(ix, iz, s) > (0.01 + 0.54 * patch) * g.probMul) return off;
                const sl = slopeTilt(wx, wz);
                const sc = variedScale(hash2i(ix, iz, s + 3), 0.32, 1.90, 2.05) * g.scaleMul;
                const yaw = hash2i(ix, iz, s + 4) * Math.PI * 2;
                const pal = softPalettes[Math.floor(hash2i(ix, iz, s + 5) * softPalettes.length)];
                return writeInst(out, off, wx, sl.y - 0.06 * sc, wz, sc, yaw, sl.tiltX * 0.4, sl.tiltZ * 0.4, 0.76 + hash2i(ix, iz, s + 6) * 0.46, pal[0], pal[1], pal[2]);
            }),

        // 12) Smooth delicate gorgonian sea fans
        makeInstancedLayer(app, 'DeepReefSeaFans', fanMesh, softMat, 10.2, 5, 1,
            (ix, iz, k, cell, cx, cz, halfSpan, out, off) => {
                const s = 857;
                const wx = (ix + 0.06 + hash2i(ix, iz, s + 1) * 0.88) * cell;
                const wz = (iz + 0.06 + hash2i(ix, iz, s + 2) * 0.88) * cell;
                const g = edgeAndDepthScale(wx, wz, cx, cz, halfSpan, REEF_ZONES.seaFan[0], REEF_ZONES.seaFan[1]);
                if (g.scaleMul <= 0.04) return off;
                const patch = macroReefPatch(wx, wz);
                if (hash2i(ix, iz, s) > (0.01 + 0.56 * patch) * g.probMul) return off;
                const sl = slopeTilt(wx, wz);
                const sc = variedScale(hash2i(ix, iz, s + 3), 0.34, 1.95, 2.0) * g.scaleMul;
                const yaw = hash2i(ix, iz, s + 4) * Math.PI * 2;
                const pal = fanPalettes[Math.floor(hash2i(ix, iz, s + 5) * fanPalettes.length)];
                return writeInst(out, off, wx, sl.y - 0.04 * sc, wz, sc, yaw, sl.tiltX * 0.35, sl.tiltZ * 0.35, 0.78 + hash2i(ix, iz, s + 6) * 0.44, pal[0], pal[1], pal[2]);
            }),

        // 13) Lush undulating kelp / Sargassum seaweed meadows framing sand corridors & reef oases
        makeInstancedLayer(app, 'DeepReefSeaweed', seaweedMesh, softMat, 4.8, 9, 2,
            (ix, iz, k, cell, cx, cz, halfSpan, out, off) => {
                const s = 967 + k * 79;
                const wx = (ix + 0.06 + hash2i(ix, iz, s + 1) * 0.88) * cell;
                const wz = (iz + 0.06 + hash2i(ix, iz, s + 2) * 0.88) * cell;
                const g = edgeAndDepthScale(wx, wz, cx, cz, halfSpan, REEF_ZONES.seaweed[0], REEF_ZONES.seaweed[1]);
                if (g.scaleMul <= 0.04) return off;
                const fPatch = macroFloraPatch(wx, wz);
                const rPatch = macroReefPatch(wx, wz);
                const prob = (0.14 + 0.68 * Math.max(fPatch, rPatch)) * Math.pow(g.hab, 0.95);
                if (hash2i(ix, iz, s) > prob) return off;
                if (hasSolidCoralAt(wx, wz, 0.42)) return off;
                const sl = slopeTilt(wx, wz);
                const sc = variedScale(hash2i(ix, iz, s + 3), 0.46, 1.90, 1.65) * g.scaleMul;
                const yaw = hash2i(ix, iz, s + 4) * Math.PI * 2;
                const pal = seaweedPalettes[Math.floor(hash2i(ix, iz, s + 5) * seaweedPalettes.length)];
                return writeInst(out, off, wx, sl.centerY - 0.04, wz, sc, yaw, 0, 0, 0.72 + hash2i(ix, iz, s + 6) * 0.58, pal[0], pal[1], pal[2]);
            }),

        // 14) Broad lush seagrass & reef turf carpets weaving between sandy channels and deep bommies
        makeInstancedLayer(app, 'DeepReefTurf', turfMesh, softMat, 3.6, 11, 2,
            (ix, iz, k, cell, cx, cz, halfSpan, out, off) => {
                const s = 1093 + k * 97;
                const wx = (ix + 0.06 + hash2i(ix, iz, s + 1) * 0.88) * cell;
                const wz = (iz + 0.06 + hash2i(ix, iz, s + 2) * 0.88) * cell;
                const g = edgeAndDepthScale(wx, wz, cx, cz, halfSpan, REEF_ZONES.turf[0], REEF_ZONES.turf[1]);
                if (g.scaleMul <= 0.04) return off;
                const fPatch = macroFloraPatch(wx, wz);
                const rPatch = macroReefPatch(wx, wz);
                const prob = (0.24 + 0.72 * Math.max(fPatch, rPatch)) * Math.pow(g.hab, 0.88);
                if (hash2i(ix, iz, s) > prob) return off;
                if (hasSolidCoralAt(wx, wz, 0.16)) return off;
                const sl = slopeTilt(wx, wz);
                const sc = variedScale(hash2i(ix, iz, s + 3), 0.52, 1.85, 1.55) * g.scaleMul;
                const yaw = hash2i(ix, iz, s + 4) * Math.PI * 2;
                const pal = turfPalettes[Math.floor(hash2i(ix, iz, s + 5) * turfPalettes.length)];
                return writeInst(out, off, wx, sl.centerY - 0.04, wz, sc, yaw, 0, 0, 0.76 + hash2i(ix, iz, s + 6) * 0.48, pal[0], pal[1], pal[2]);
            }),

        // 15-20) Sparse deep reef boulder bands & cobble outcrops encrusted in smooth corals & moss
        makeInstancedLayer(app, 'DeepReefBoulderStoneLarge', boulderLarge.stoneMesh, solidMat, 30.0, 2, 1,
            makeBoulderFill(1609, 0.01, 0.56, 0.45, 1.85, 1.85, 2.2, 0.22, 0.82, 1.24, REEF_ZONES.boulderLarge)),
        makeInstancedLayer(app, 'DeepReefBoulderFloraLarge', boulderLarge.floraMesh, softMat, 30.0, 2, 1,
            makeBoulderFill(1609, 0.01, 0.56, 0.45, 1.85, 1.85, 2.2, 0.22, 0.82, 1.24, REEF_ZONES.boulderLarge)),
        makeInstancedLayer(app, 'DeepReefBoulderStoneMed', boulderMed.stoneMesh, solidMat, 19.5, 3, 1,
            makeBoulderFill(1721, 0.02, 0.58, 0.38, 1.75, 1.95, 1.4, 0.18, 0.78, 1.22, REEF_ZONES.boulderMed)),
        makeInstancedLayer(app, 'DeepReefBoulderFloraMed', boulderMed.floraMesh, softMat, 19.5, 3, 1,
            makeBoulderFill(1721, 0.02, 0.58, 0.38, 1.75, 1.95, 1.4, 0.18, 0.78, 1.22, REEF_ZONES.boulderMed)),
        makeInstancedLayer(app, 'DeepReefBoulderStoneSmall', boulderSmall.stoneMesh, solidMat, 13.5, 4, 1,
            makeBoulderFill(1831, 0.03, 0.60, 0.36, 1.90, 2.0, 0.9, 0.10, 0.74, 1.22, REEF_ZONES.cobbleSmall)),
        makeInstancedLayer(app, 'DeepReefBoulderFloraSmall', boulderSmall.floraMesh, softMat, 13.5, 4, 1,
            makeBoulderFill(1831, 0.03, 0.60, 0.36, 1.90, 2.0, 0.9, 0.10, 0.74, 1.22, REEF_ZONES.cobbleSmall))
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
        uniqueName: 'UnderwaterFish3D_v5',
        attributes: {
            vertex_position: SEMANTIC_POSITION,
            vertex_normal: SEMANTIC_NORMAL,
            vertex_texCoord0: SEMANTIC_TEXCOORD0,
            instance_posScale: SEMANTIC_ATTR8,
            instance_rotMeta: SEMANTIC_ATTR9,
            instance_anim: SEMANTIC_ATTR10
        },
        vertexGLSL: FISH3D_VS,
        fragmentGLSL: FISH3D_FS
    });
    fishMat.cull = CULLFACE_BACK;
    fishMat.depthWrite = true;
    fishMat.setParameter('uSunDir', [0.4, 0.8, 0.3]);
    fishMat.setParameter('uSunColor', [1, 0.95, 0.88]);
    fishMat.setParameter('uSunIntensity', 4.0);
    fishMat.setParameter('uTime', 0.0);
    fishMat.setParameter('uUnderwaterBlend', 0.0);
    fishMat.setParameter('uUwDepth', 0.0);
    fishMat.setParameter('uStorm', 0.0);
    fishMat.setParameter('uLightningFlash', 0.0);

    const MAX_BUBBLES = 180;
    const SNOW_COUNT = 300;
    const RAY_COUNT = 12;
    const FISH_COUNT = 138;

    const bubblesMesh = makeDynamicMesh(app, 'UnderwaterBubbles', MAX_BUBBLES * 6, bubbleMat, 14);
    const snowMesh = makeDynamicMesh(app, 'UnderwaterMarineSnow', SNOW_COUNT * 6, snowMat, 12);
    const rayMesh = makeDynamicMesh(app, 'UnderwaterGodRays', RAY_COUNT * 6, rayMat, 11);

    // Hardware-instanced opaque 3D sculpted fish school (depth-tested, zero paper-thin silhouettes)
    const fishGeo = buildFish3DMesh(device);
    const fishFmt = new VertexFormat(device, [
        { semantic: SEMANTIC_ATTR8, components: 4, type: TYPE_FLOAT32 },
        { semantic: SEMANTIC_ATTR9, components: 4, type: TYPE_FLOAT32 },
        { semantic: SEMANTIC_ATTR10, components: 4, type: TYPE_FLOAT32 }
    ]);
    const fishData = new Float32Array(FISH_COUNT * 12);
    const fishVb = new VertexBuffer(device, fishFmt, FISH_COUNT, { usage: BUFFER_DYNAMIC, data: fishData });
    const fishMi = new MeshInstance(fishGeo, fishMat);
    fishMi.setInstancing(fishVb, false);
    fishMi.instancingData.count = 0;
    fishMi.cull = false;
    fishMi.castShadow = false;
    fishMi.receiveShadow = false;
    const fishEntity = new Entity('UnderwaterFishSchool3D');
    fishEntity.addComponent('render', { meshInstances: [fishMi], castShadows: false, receiveShadows: false });
    app.root.addChild(fishEntity);
    const fishMesh = { entity: fishEntity, mi: fishMi, vb: fishVb, data: fishData };

    const bubbles = [];
    let bubbleAccum = 0;
    let ventAccum = 0;
    let vfxAnchorX = -114.0;
    let vfxAnchorZ = -158.0;
    let vents = [];
    let rays = [];
    let fish = [];

    // Realistic natural reef fish scale (~16-28cm length) & richer authentic pigments
    const fishCatalog = [
        { col: [0.92, 0.36, 0.09], sp: 0, szMin: 0.095, szSpan: 0.048 }, // sea goldie anthias
        { col: [0.12, 0.66, 0.84], sp: 1, szMin: 0.085, szSpan: 0.044 }, // blue-green chromis
        { col: [0.92, 0.78, 0.16], sp: 2, szMin: 0.115, szSpan: 0.052 }, // striped butterflyfish
        { col: [0.92, 0.30, 0.06], sp: 3, szMin: 0.095, szSpan: 0.042 }, // ocellaris clownfish
        { col: [0.10, 0.16, 0.28], sp: 4, szMin: 0.095, szSpan: 0.040 }  // bicolor damselfish
    ];

    let rebuildVfxAround = () => {};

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

    // Exact deterministic mirror of solid coral/sponge/boulder layer hashes + staggered habitat succession!
    const pushLayerColliders = (px, pz, cell, s, probFn, minS, maxS, exp, radMul, topFn, minYOffFn, zone, maxDist = 4.2, jitterLo = 0.06, jitterSpan = 0.88, sampleR = 0.8) => {
        const cx = Math.floor(px / cell);
        const cz = Math.floor(pz / cell);
        for (let dz = -1; dz <= 1; dz++) {
            const iz = cz + dz;
            for (let dx = -1; dx <= 1; dx++) {
                const ix = cx + dx;
                const wx = (ix + jitterLo + hash2i(ix, iz, s + 1) * jitterSpan) * cell;
                const wz = (iz + jitterLo + hash2i(ix, iz, s + 2) * jitterSpan) * cell;
                if (Math.abs(wx - px) > maxDist || Math.abs(wz - pz) > maxDist) continue;
                const hab = evaluateReefHabitat(wx, wz, zone[0], zone[1]);
                if (hab <= 0.0) continue;
                const scaleMul = 0.46 + 0.54 * hab;
                const probMul = Math.pow(hab, 1.35);
                const patch = macroReefPatch(wx, wz);
                if (hash2i(ix, iz, s) > probFn(patch) * probMul) continue;
                const sl = slopeTilt(wx, wz, sampleR);
                const raw = variedScale(hash2i(ix, iz, s + 3), minS, maxS, exp) * scaleMul;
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
        if (sampleCoastHeight(px, pz) > -3.6) return coralHits;
        pushLayerColliders(px, pz, 12.5, 211, (p) => 0.00 + 0.56 * p, 0.30, 1.95, 2.1, 1.48,
            (by, raw, r6) => by + (0.68 + r6 * 0.52) * raw * 0.96, (sl) => sl.y - 0.06, REEF_ZONES.tableStack);
        pushLayerColliders(px, pz, 9.8, 307, (p) => 0.01 + 0.58 * p, 0.28, 1.90, 2.15, 1.18,
            (by, raw) => by + raw * 0.44, (sl, _r, r6) => sl.centerY - 0.05 + r6 * 0.34, REEF_ZONES.plate);
        pushLayerColliders(px, pz, 10.8, 1217, (p) => 0.01 + 0.56 * p, 0.34, 2.05, 2.0, 0.64,
            (by, raw, r6) => by + (0.72 + r6 * 0.62) * raw * 1.25, (sl) => sl.y - 0.05, REEF_ZONES.barrel);
        pushLayerColliders(px, pz, 9.8, 1327, (p) => 0.01 + 0.58 * p, 0.30, 1.95, 2.1, 0.45,
            (by, raw, r6) => by + (0.75 + r6 * 0.65) * raw * 1.30, (sl) => sl.y - 0.04, REEF_ZONES.tube);
        pushLayerColliders(px, pz, 10.8, 1439, (p) => 0.00 + 0.54 * p, 0.32, 1.90, 2.0, 0.95,
            (by, raw, r6) => by + (0.72 + r6 * 0.52) * raw * 0.92, (sl) => sl.y - 0.05, REEF_ZONES.elkhorn);
        pushLayerColliders(px, pz, 8.2, 419, (p) => 0.01 + 0.60 * p, 0.30, 1.85, 2.15, 0.72,
            (by, raw, r6) => by + (0.76 + r6 * 0.48) * raw * 0.72, (sl, _r, r6) => sl.y - 0.04 + r6 * 0.14, REEF_ZONES.digit);
        pushLayerColliders(px, pz, 8.6, 523, (p) => 0.01 + 0.58 * p, 0.32, 1.85, 2.15, 0.78,
            (by, raw, r6) => by + (0.74 + r6 * 0.54) * raw * 0.90, (sl) => sl.y - 0.04, REEF_ZONES.staghorn);
        pushLayerColliders(px, pz, 9.2, 631, (p) => 0.02 + 0.58 * p, 0.28, 2.10, 2.2, 0.92,
            (by, raw, r6) => by + (0.68 + r6 * 0.48) * raw * 0.54, (sl, raw) => sl.y - 0.06 * raw, REEF_ZONES.brain);
        // Solid boulder bommies (large, medium, small) matched verbatim to makeBoulderFill & enlarged sculpted cores.
        pushLayerColliders(px, pz, 30.0, 1609, (p) => 0.01 + 0.56 * p, 0.45, 1.85, 1.85, 3.25,
            (by, raw, r6) => by + (0.82 + r6 * 0.42) * raw * 3.45, (sl, raw) => sl.y - 0.22 * raw, REEF_ZONES.boulderLarge, 9.5, 0.08, 0.84, 2.2);
        pushLayerColliders(px, pz, 19.5, 1721, (p) => 0.02 + 0.58 * p, 0.38, 1.75, 1.95, 1.85,
            (by, raw, r6) => by + (0.78 + r6 * 0.44) * raw * 1.85, (sl, raw) => sl.y - 0.18 * raw, REEF_ZONES.boulderMed, 6.5, 0.08, 0.84, 1.4);
        pushLayerColliders(px, pz, 13.5, 1831, (p) => 0.03 + 0.60 * p, 0.36, 1.90, 2.0, 0.94,
            (by, raw, r6) => by + (0.74 + r6 * 0.48) * raw * 0.90, (sl, raw) => sl.y - 0.10 * raw, REEF_ZONES.cobbleSmall, 4.5, 0.08, 0.84, 0.9);
        return coralHits;
    };

    hasSolidCoralAt = (wx, wz, pad) => {
        const hits = getCoralObstaclesNear(wx, wz);
        for (let i = 0; i < hits.length; i++) {
            const h = hits[i];
            if (Math.hypot(h.x - wx, h.z - wz) < h.r + pad) return true;
        }
        return false;
    };

    // Anchor reef fish schools & living sponge/coral micro-bubble plumes directly onto REAL nearby bommies!
    rebuildVfxAround = (ax, az) => {
        vfxAnchorX = ax;
        vfxAnchorZ = az;

        const found = [];
        const seen = new Set();
        for (let oz = -22; oz <= 22; oz += 11) {
            for (let ox = -22; ox <= 22; ox += 11) {
                const hits = getCoralObstaclesNear(ax + ox, az + oz);
                for (let i = 0; i < hits.length; i++) {
                    const h = hits[i];
                    const key = `${Math.round(h.x * 2)},${Math.round(h.z * 2)}`;
                    if (seen.has(key)) continue;
                    seen.add(key);
                    const dist = Math.hypot(h.x - ax, h.z - az);
                    found.push({ x: h.x, z: h.z, r: h.r, topY: h.maxY, dist, score: h.r * 5.0 - dist * 0.22 });
                }
            }
        }
        found.sort((a, b) => b.score - a.score);

        // Pick well-separated real coral bommies for bustling reef communities
        const anchors = [];
        for (let i = 0; i < found.length && anchors.length < 5; i++) {
            const cand = found[i];
            if (anchors.every((a) => Math.hypot(a.x - cand.x, a.z - cand.z) > 6.5)) {
                anchors.push(cand);
            }
        }

        if (anchors.length > 0) {
            vents = anchors.map((a) => [a.x, a.topY - 0.15, a.z]);
        } else {
            vents = [
                [ax - 4.2, sampleCoastHeight(ax - 4.2, az - 2.0) + 0.4, az - 2.0],
                [ax + 5.6, sampleCoastHeight(ax + 5.6, az - 6.0) + 0.4, az - 6.0]
            ];
        }

        rays = [
            { x: ax - 9.0, z: az - 2.5, slantX: 2.2, slantZ: -1.4, wTop: 0.28, wBot: 1.30, len: 12.2, ph: 0.4, a: 0.048 },
            { x: ax - 1.5, z: az - 4.0, slantX: 2.5, slantZ: -1.2, wTop: 0.24, wBot: 1.18, len: 13.0, ph: 1.7, a: 0.056 },
            { x: ax - 4.2, z: az - 9.8, slantX: 2.8, slantZ: -1.6, wTop: 0.36, wBot: 1.58, len: 13.5, ph: 2.9, a: 0.046 },
            { x: ax + 5.8, z: az - 6.2, slantX: 2.4, slantZ: -1.0, wTop: 0.26, wBot: 1.24, len: 12.8, ph: 4.1, a: 0.042 },
            { x: ax - 11.2, z: az - 13.5, slantX: 2.6, slantZ: -1.5, wTop: 0.34, wBot: 1.50, len: 13.8, ph: 5.0, a: 0.044 },
            { x: ax + 2.5, z: az - 15.5, slantX: 3.0, slantZ: -1.8, wTop: 0.38, wBot: 1.65, len: 14.2, ph: 0.9, a: 0.038 },
            { x: ax + 9.2, z: az - 1.5, slantX: 2.1, slantZ: -1.1, wTop: 0.22, wBot: 1.10, len: 11.8, ph: 3.3, a: 0.040 },
            { x: ax - 4.5, z: az - 19.5, slantX: 2.9, slantZ: -1.4, wTop: 0.36, wBot: 1.60, len: 14.0, ph: 2.2, a: 0.034 },
            { x: ax + 7.4, z: az - 12.0, slantX: 2.3, slantZ: -1.2, wTop: 0.28, wBot: 1.32, len: 13.2, ph: 1.1, a: 0.042 },
            { x: ax - 6.8, z: az - 5.8, slantX: 2.4, slantZ: -1.3, wTop: 0.22, wBot: 1.05, len: 12.6, ph: 4.7, a: 0.050 },
            { x: ax + 0.8, z: az - 11.0, slantX: 2.7, slantZ: -1.5, wTop: 0.30, wBot: 1.40, len: 13.6, ph: 2.6, a: 0.044 },
            { x: ax + 11.0, z: az - 8.5, slantX: 2.6, slantZ: -1.4, wTop: 0.32, wBot: 1.45, len: 13.4, ph: 5.5, a: 0.036 }
        ];

        const schoolCenters = anchors.length > 0
            ? anchors.map((a) => ({
                cx: a.x,
                cz: a.z,
                baseY: Math.min(-2.0, a.topY + 0.85),
                rad: Math.max(2.1, a.r + 1.35)
            }))
            : [
                { cx: ax - 2.4, cz: az - 4.0, baseY: Math.min(-2.2, sampleCoastHeight(ax - 2.4, az - 4.0) + 2.2), rad: 3.6 },
                { cx: ax + 5.2, cz: az - 7.5, baseY: Math.min(-2.2, sampleCoastHeight(ax + 5.2, az - 7.5) + 2.4), rad: 3.8 }
            ];

        let fishAnchors = [];
        fish = Array.from({ length: FISH_COUNT }, (_, i) => {
            const scIdx = i % schoolCenters.length;
            const sc = schoolCenters[scIdx];
            fishAnchors = schoolCenters;
            // Tightly coherent species sub-schools per coral bommie
            const spInfo = fishCatalog[(scIdx + (i % 6 < 3 ? 0 : (i % 6 < 5 ? 1 : 2))) % fishCatalog.length];
            const hugClose = spInfo.sp === 3;
            const a0 = rng() * Math.PI * 2;
            const r0 = sc.rad * (hugClose ? (0.35 + rng() * 0.30) : (0.45 + rng() * 0.65));
            const hYaw = rng() * Math.PI * 2;
            const baseSpd = hugClose ? (0.72 + rng() * 0.28) : (0.95 + rng() * 0.55);
            const fx = sc.cx + Math.cos(a0) * r0;
            const fz = sc.cz + Math.sin(a0) * r0;
            const bed = sampleCoastHeight(fx, fz);
            const fy = Math.max(bed + 0.55, Math.min(-1.45, sc.baseY + (hugClose ? -0.25 : (rng() - 0.3) * 1.45)));
            return {
                x: fx,
                y: fy,
                z: fz,
                vx: Math.sin(hYaw) * baseSpd,
                vy: (rng() - 0.5) * 0.12,
                vz: Math.cos(hYaw) * baseSpd,
                homeX: sc.cx,
                homeY: Math.max(bed + 0.85, Math.min(-1.65, sc.baseY + (hugClose ? -0.2 : 0.45))),
                homeZ: sc.cz,
                homeR: hugClose ? Math.min(2.2, sc.rad * 0.85) : sc.rad * 1.15,
                schoolId: scIdx * 5 + spInfo.sp,
                baseSpd,
                dartTimer: rng() * 2.8,
                dartBoost: 0.0,
                yaw: hYaw,
                pitch: 0.0,
                bank: 0.0,
                sz: spInfo.szMin + rng() * spInfo.szSpan,
                col: spInfo.col,
                sp: spInfo.sp,
                ph: rng() * Math.PI * 2,
                swimPhase: rng() * Math.PI * 2
            };
        });
        void fishAnchors;
    };
    rebuildVfxAround(vfxAnchorX, vfxAnchorZ);

    const rockLifeEntities = [];
    const populateRockLife = (wallAnchors) => {
        for (const e of rockLifeEntities) e.destroy();
        rockLifeEntities.length = 0;
        if (!Array.isArray(wallAnchors) || wallAnchors.length === 0) return;

        const hardMb = new MeshBuilder();
        const softMb = new MeshBuilder();
        const rRng = mulberry32(20261231);
        const pick = (arr) => arr[Math.floor(rRng() * arr.length)];

        const makeAnchorXform = (a, upBias, yaw, sinkDepth) => {
            let ux = a.nx * (1.0 - upBias);
            let uy = a.ny * (1.0 - upBias) + upBias;
            let uz = a.nz * (1.0 - upBias);
            const uLen = Math.hypot(ux, uy, uz) || 1.0;
            ux /= uLen; uy /= uLen; uz /= uLen;
            const refX = Math.abs(uy) > 0.92 ? 1.0 : 0.0;
            const refY = Math.abs(uy) > 0.92 ? 0.0 : 1.0;
            let r0x = refY * uz;
            let r0y = -refX * uz;
            let r0z = refX * uy - refY * ux;
            const rLen = Math.hypot(r0x, r0y, r0z) || 1.0;
            r0x /= rLen; r0y /= rLen; r0z /= rLen;
            const f0x = r0y * uz - r0z * uy;
            const f0y = r0z * ux - r0x * uz;
            const f0z = r0x * uy - r0y * ux;
            const cy = Math.cos(yaw), sy = Math.sin(yaw);
            const rx = r0x * cy + f0x * sy, ry = r0y * cy + f0y * sy, rz = r0z * cy + f0z * sy;
            const fx = -r0x * sy + f0x * cy, fy = -r0y * sy + f0y * cy, fz = -r0z * sy + f0z * cy;
            const ax = a.x - a.nx * sinkDepth;
            const ay = a.y - a.ny * sinkDepth;
            const az = a.z - a.nz * sinkDepth;
            return (lx, ly, lz) => [
                ax + rx * lx + ux * ly + fx * lz,
                ay + ry * lx + uy * ly + fy * lz,
                az + rz * lx + uz * ly + fz * lz
            ];
        };

        const place = (mb, a, upBias, sink, tint, drawFn) => {
            mb.xform = makeAnchorXform(a, upBias, rRng() * Math.PI * 2, sink);
            mb.tint = tint;
            mb.skipSubBase = true;
            drawFn(mb);
            mb.xform = null;
            mb.tint = null;
            mb.skipSubBase = false;
        };

        // Rich coral, sponge, sea fan, anemone & swaying kelp encrustation across colossal abyssal reef ridges
        const stride = Math.max(1, Math.floor(wallAnchors.length / 1650));
        for (let i = 0; i < wallAnchors.length; i += stride) {
            const a = wallAnchors[i];
            const roll = rRng();
            const sc = 0.72 + rRng() * 0.88;
            if (roll < 0.14) {
                place(hardMb, a, 0.50, 0.18, pick(tablePalettes),
                    (mb) => appendScallopedPlate(mb, 0, 0.08, 0, 0.86 * sc, 0.11, 0.05, -0.04, rRng, 0.36));
            } else if (roll < 0.28) {
                place(hardMb, a, 0.22, 0.14 * sc, pick(brainPalettes),
                    (mb) => appendBrainDome(mb, 0.68 * sc, 0.44 * sc, 0.64 * sc, rRng));
            } else if (roll < 0.40) {
                place(hardMb, a, 0.44, 0.14, pick(digitPalettes),
                    (mb) => appendDigitCluster(mb, 0.76 * sc, rRng));
            } else if (roll < 0.50) {
                place(hardMb, a, 0.48, 0.14, pick(stagPalettes),
                    (mb) => appendStaghornThicket(mb, 0.80 * sc, rRng));
            } else if (roll < 0.62) {
                place(softMb, a, 0.46, 0.14, pick(tubePalettes),
                    (mb) => appendTubeSpongeCluster(mb, 0.76 * sc, rRng));
            } else if (roll < 0.72) {
                place(softMb, a, 0.18, 0.10, pick(fanPalettes),
                    (mb) => appendSeaFan(mb, 0.90 * sc, rRng));
            } else if (roll < 0.80) {
                place(softMb, a, 0.32, 0.10, pick(anemonePalettes),
                    (mb) => appendSeaAnemone(mb, 0.80 * sc, rRng));
            } else if (roll < 0.90) {
                place(softMb, a, 0.72, 0.14, pick(seaweedPalettes),
                    (mb) => appendRuffledSeaweed(mb, 0.82 * sc, rRng));
            } else {
                place(softMb, a, 0.30, 0.10, pick(turfPalettes),
                    (mb) => appendReefTurf(mb, 0.96 * sc, rRng));
            }
        }

        const makeStatic = (name, mb, mat) => {
            if (mb.idx.length === 0) return;
            const mesh = mb.toMesh(device);
            const fmt = new VertexFormat(device, [
                { semantic: SEMANTIC_ATTR8, components: 4, type: TYPE_FLOAT32 },
                { semantic: SEMANTIC_ATTR9, components: 4, type: TYPE_FLOAT32 },
                { semantic: SEMANTIC_ATTR10, components: 4, type: TYPE_FLOAT32 }
            ]);
            const instData = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 1, 1, 1, 1]);
            const vb = new VertexBuffer(device, fmt, 1, { usage: BUFFER_DYNAMIC, data: instData });
            const mi = new MeshInstance(mesh, mat);
            mi.setInstancing(vb, false);
            mi.instancingData.count = 1;
            mi.cull = false;
            const entity = new Entity(name);
            entity.addComponent('render', { meshInstances: [mi], castShadows: false, receiveShadows: false });
            app.root.addChild(entity);
            rockLifeEntities.push(entity);
        };
        makeStatic('RockWallHardCorals', hardMb, solidMat);
        makeStatic('RockWallSoftLife', softMb, softMat);
    };

    return {
        getCoralObstaclesNear,
        populateRockLife,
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
            sync(fishMat);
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
            fishMat.setParameter('uTime', curTime);
            fishMat.setParameter('uUnderwaterBlend', uwBlend);
            fishMat.setParameter('uUwDepth', uwDepth);
            fishMat.setParameter('uStorm', stormIntensity);
            fishMat.setParameter('uLightningFlash', lightningFlash);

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

            if (Math.hypot(camPos.x - vfxAnchorX, camPos.z - vfxAnchorZ) > 18.0 || vents.length === 0) {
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
                if (sampleCoastHeight(vfxAnchorX, vfxAnchorZ) <= -5.5) {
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

            // Intelligent 3D Boids flocking + stop-and-go plankton foraging + collective diver avoidance!
            const fArr = fishMesh.data;
            let fOff = 0;
            const hasDiver = Boolean(player?.state?.isDiving);
            if (hasDiver) player.entity.getPosition(tmpPos);
            const focusX = hasDiver ? tmpPos.x : camPos.x;
            const focusY = hasDiver ? tmpPos.y + 0.72 : camPos.y;
            const focusZ = hasDiver ? tmpPos.z : camPos.z;
            const curXDrift = Math.sin(curTime * 0.28) * 0.18;
            const curZDrift = Math.cos(curTime * 0.22) * 0.18;
            const subDt = Math.min(0.05, Math.max(0.0, dt));

            for (let i = 0; i < FISH_COUNT; i++) {
                const f = fish[i];
                let sepX = 0, sepY = 0, sepZ = 0;
                let aliX = 0, aliY = 0, aliZ = 0, aliN = 0;
                let cohX = 0, cohY = 0, cohZ = 0, cohN = 0;

                if (subDt > 0) {
                    for (let j = 0; j < FISH_COUNT; j++) {
                        if (i === j) continue;
                        const o = fish[j];
                        const dx = f.x - o.x;
                        const dy = f.y - o.y;
                        const dz = f.z - o.z;
                        const d2 = dx * dx + dy * dy + dz * dz;
                        if (d2 > 10.5 || d2 < 1e-6) continue;
                        // Personal-space separation across all species so fish never intersect
                        if (d2 < 0.42) {
                            const inv = 1.0 / (Math.sqrt(d2) + 0.08);
                            const w = (0.65 - Math.sqrt(d2)) * inv;
                            sepX += dx * w * 3.4;
                            sepY += dy * w * 2.4;
                            sepZ += dz * w * 3.4;
                        }
                        if (o.schoolId === f.schoolId) {
                            if (d2 < 4.8) {
                                aliX += o.vx; aliY += o.vy; aliZ += o.vz;
                                aliN++;
                            }
                            cohX += o.x; cohY += o.y; cohZ += o.z;
                            cohN++;
                        }
                    }

                    let axF = sepX + curXDrift;
                    let ayF = sepY;
                    let azF = sepZ + curZDrift;
                    if (aliN > 0) {
                        axF += (aliX / aliN - f.vx) * 2.15;
                        ayF += (aliY / aliN - f.vy) * 1.40;
                        azF += (aliZ / aliN - f.vz) * 2.15;
                    }
                    if (cohN > 0) {
                        axF += (cohX / cohN - f.x) * 0.92;
                        ayF += (cohY / cohN - f.y) * 0.65;
                        azF += (cohZ / cohN - f.z) * 0.92;
                    }

                    // Gentle tether to home coral bommie + vertical hover band
                    const hx = f.homeX - f.x;
                    const hz = f.homeZ - f.z;
                    const hDist = Math.hypot(hx, hz);
                    if (hDist > f.homeR) {
                        const pull = Math.min(2.6, (hDist - f.homeR) * 1.15);
                        axF += (hx / hDist) * pull;
                        azF += (hz / hDist) * pull;
                    }
                    ayF += (f.homeY + Math.sin(curTime * 0.9 + f.ph) * 0.35 - f.y) * 0.95;

                    // Subtle reef foraging rhythm: hover calmly then dart forward for plankton
                    f.dartTimer -= subDt;
                    if (f.dartTimer <= 0) {
                        f.dartTimer = 1.6 + Math.abs(Math.sin(f.ph * 13.7 + curTime)) * 2.6;
                        f.dartBoost = 0.85;
                    }
                    f.dartBoost = Math.max(0.0, f.dartBoost - subDt * 1.9);

                    // Collective predator/diver avoidance (ripples outward via Boids alignment!)
                    const tx = f.x - focusX;
                    const ty = f.y - focusY;
                    const tz = f.z - focusZ;
                    const tDist = Math.hypot(tx, ty, tz);
                    let panic = 0.0;
                    if (tDist > 0.01 && tDist < 4.4) {
                        panic = (4.4 - tDist) / 4.4;
                        const repel = panic * 7.8;
                        axF += (tx / tDist) * repel;
                        ayF += (ty / tDist) * repel * 0.55;
                        azF += (tz / tDist) * repel;
                        f.dartBoost = Math.max(f.dartBoost, panic * 1.25);
                    }

                    // Avoid clipping into solid coral boulders & seafloor sand
                    const bed = sampleCoastHeight(f.x, f.z) + 0.42;
                    if (f.y < bed) ayF += (bed - f.y) * 14.0;
                    if (f.y > -1.25) ayF += (-1.25 - f.y) * 10.0;
                    const obs = getCoralObstaclesNear(f.x, f.z);
                    for (let oi = 0; oi < obs.length; oi++) {
                        const ob = obs[oi];
                        if (f.y > ob.maxY + 0.25) continue;
                        const odx = f.x - ob.x;
                        const odz = f.z - ob.z;
                        const od = Math.hypot(odx, odz);
                        const safeR = ob.r + 0.52;
                        if (od > 0.001 && od < safeR) {
                            const push = (safeR - od) * 6.5;
                            axF += (odx / od) * push;
                            azF += (odz / od) * push;
                            ayF += 1.4;
                        }
                    }

                    // Gentle hydrodynamic acceleration damping & species speed envelope
                    const oldVx = f.vx, oldVz = f.vz;
                    f.vx += axF * subDt;
                    f.vy += ayF * subDt;
                    f.vz += azF * subDt;
                    const targetSpd = f.baseSpd * (0.68 + f.dartBoost * 1.45);
                    const spdNow = Math.hypot(f.vx, f.vy, f.vz) || 0.001;
                    const clampedSpd = Math.max(f.baseSpd * 0.42, Math.min(f.baseSpd * 2.35, spdNow + (targetSpd - spdNow) * Math.min(1.0, subDt * 3.8)));
                    const invS = clampedSpd / spdNow;
                    f.vx *= invS; f.vy *= invS; f.vz *= invS;
                    f.x += f.vx * subDt;
                    f.y = Math.max(bed - 0.08, Math.min(-1.15, f.y + f.vy * subDt));
                    f.z += f.vz * subDt;

                    // Natural yaw, pitch & turn-bank roll directly from velocity & lateral acceleration
                    const horiz = Math.hypot(f.vx, f.vz) || 0.001;
                    const desYaw = Math.atan2(f.vx, f.vz);
                    let dYaw = desYaw - f.yaw;
                    while (dYaw > Math.PI) dYaw -= Math.PI * 2;
                    while (dYaw < -Math.PI) dYaw += Math.PI * 2;
                    f.yaw += dYaw * Math.min(1.0, subDt * 9.0);
                    const desPitch = -Math.max(-0.42, Math.min(0.42, Math.atan2(f.vy, horiz)));
                    f.pitch += (desPitch - f.pitch) * Math.min(1.0, subDt * 7.5);
                    const turnCross = (oldVx * f.vz - oldVz * f.vx) / Math.max(0.05, subDt * horiz);
                    const desBank = Math.max(-0.48, Math.min(0.48, turnCross * 0.16));
                    f.bank += (desBank - f.bank) * Math.min(1.0, subDt * 6.5);
                    f.swimPhase += subDt * (5.2 + clampedSpd * 6.2);
                }

                const [fr, fg, fb] = f.col;
                fArr[fOff] = f.x; fArr[fOff + 1] = f.y; fArr[fOff + 2] = f.z; fArr[fOff + 3] = f.sz;
                fArr[fOff + 4] = f.yaw; fArr[fOff + 5] = f.pitch; fArr[fOff + 6] = f.bank; fArr[fOff + 7] = f.sp;
                fArr[fOff + 8] = fr; fArr[fOff + 9] = fg; fArr[fOff + 10] = fb; fArr[fOff + 11] = f.swimPhase;
                fOff += 12;
            }
            fishMesh.vb.setData(fishMesh.data);
            fishMesh.mi.instancingData.count = FISH_COUNT;
        },
        destroy() {
            for (const l of layers) l.entity.destroy();
            for (const e of rockLifeEntities) e.destroy();
            bubblesMesh.entity.destroy();
            snowMesh.entity.destroy();
            rayMesh.entity.destroy();
            fishMesh.entity.destroy();
        }
    };
}
