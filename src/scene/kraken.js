import {
    BLEND_NORMAL,
    BoundingBox,
    CULLFACE_BACK,
    CULLFACE_NONE,
    Entity,
    Mesh,
    MeshInstance,
    SEMANTIC_COLOR,
    SEMANTIC_NORMAL,
    SEMANTIC_POSITION,
    SEMANTIC_TEXCOORD0,
    SEMANTIC_TEXCOORD1,
    ShaderMaterial,
    Vec3,
    calculateNormals
} from 'playcanvas';

/**
 * Colossal 8-tentacle stormy-sea Kraken rising far offshore strictly during thunderstorms.
 * Inspired by dark crimson-terracotta mottled octopus anatomy with scowling supraorbital brows,
 * glowing amber slit-pupil eyes, webbed muscular skirt, and dual alternating rows of 3D cup suckers.
 */

const DEFAULT_KRAKEN_POS = [-148.0, -210.0];

// Exact v1 8-arm layout radiating around the webbed skirt (front faces +Z = PI/2)
export const ARM_SPECS = [
    { angle: Math.PI * 0.5 - 1.18, len: 42.0, arch: 26.0, curl: 1.18, phase: 0.2, roll: 0.35, lift: 19.5, baseR: 3.35 },
    { angle: Math.PI * 0.5 - 0.56, len: 31.0, arch: 13.5, curl: 1.42, phase: 1.6, roll: -0.65, lift: 8.5, baseR: 3.05 },
    { angle: Math.PI * 0.5 + 0.44, len: 36.0, arch: 10.5, curl: 0.92, phase: 2.8, roll: 0.55, lift: 4.5, baseR: 3.10 },
    { angle: Math.PI * 0.5 + 1.08, len: 44.0, arch: 24.5, curl: -1.16, phase: 4.0, roll: -0.40, lift: 16.5, baseR: 3.40 },
    { angle: Math.PI * 0.5 - 1.88, len: 39.0, arch: 18.0, curl: 1.05, phase: 5.1, roll: 0.48, lift: 10.5, baseR: 3.00 },
    { angle: Math.PI * 0.5 + 1.84, len: 41.0, arch: 19.5, curl: -1.08, phase: 0.9, roll: -0.50, lift: 12.0, baseR: 3.05 },
    { angle: Math.PI * 0.5 - 2.62, len: 45.0, arch: 28.0, curl: 1.25, phase: 3.4, roll: 0.25, lift: 22.0, baseR: 3.15 },
    { angle: Math.PI * 0.5 + 2.58, len: 43.0, arch: 25.0, curl: -1.22, phase: 2.1, roll: -0.25, lift: 18.5, baseR: 3.10 }
];

/** Exact CPU mirror of v1 KRAKEN_ARM_VS evalArmCenter(s) for solid collision tracking. */
export function evalKrakenArmLocal(spec, s, time, rage = 1.0) {
    const ph = spec.phase;
    const rag = 0.55 + 0.45 * rage;
    const reach = spec.len * (0.12 + 0.88 * Math.pow(s, 0.90)) * (1.0 - 0.14 * Math.pow(s, 2.2));
    const waveLat = Math.sin(s * 4.4 - time * (1.45 + 0.16 * ph) + ph) * (4.6 * s * s * rag)
                  + Math.cos(s * 2.6 + time * 0.88 + ph * 1.7) * (2.2 * s * rag);
    const archBase = Math.sin(Math.pow(s, 0.78) * Math.PI) * spec.arch;
    const tipRise = Math.pow(s, 1.45) * spec.lift * 0.72;
    const slamWave = Math.sin(s * 3.6 - time * (1.75 + 0.10 * ph) + ph * 0.8) * (3.6 * s * rag);
    const curlT = Math.pow(s, 2.0);
    const spiralAng = curlT * spec.curl * (2.35 + 0.45 * Math.sin(time * 1.25 + ph));
    const spiralR = curlT * 4.6;

    const localOut = 8.4 + reach - Math.sin(spiralAng) * spiralR * 0.68;
    const localY = -3.8 + archBase + tipRise + slamWave + (1.0 - Math.cos(spiralAng)) * spiralR * 0.92 - 3.2 * (1.0 - s);
    const localSide = waveLat + Math.sin(s * 4.2 - time * 1.6 + ph) * curlT * 1.2;

    const ca = Math.cos(spec.angle), sa = Math.sin(spec.angle);
    return [
        ca * localOut - sa * localSide,
        localY,
        sa * localOut + ca * localSide
    ];
}

function clamp01(v) {
    return Math.max(0.0, Math.min(1.0, v));
}

function smoothstep(e0, e1, x) {
    const t = clamp01((x - e0) / (e1 - e0));
    return t * t * (3.0 - 2.0 * t);
}

class KrakenMeshBuilder {
    constructor() {
        this.pos = [];
        this.nrm = [];
        this.uv0 = [];
        this.uv1 = [];
        this.col = [];
        this.idx = [];
    }

    /**
     * uv0 = (u, v) where u=around/radial, v=along length/arc t in [0..1]
     * uv1 = (armIdOrMat, matTag) where matTag: 0=body skin, 1=tentacle skin, 2=sucker fleshy cup, 3=eye glow
     */
    pushVert(x, y, z, uv0x, uv0y, armId, matTag, r, g, b, a = 1.0, nx = 0, ny = 1, nz = 0) {
        const i = this.pos.length / 3;
        this.pos.push(x, y, z);
        this.nrm.push(nx, ny, nz);
        this.uv0.push(uv0x, uv0y);
        this.uv1.push(armId, matTag);
        this.col.push(r, g, b, a);
        return i;
    }

    pushTri(a, b, c) {
        this.idx.push(a, b, c);
    }

    toMesh(device, computeNorms = true, boundsCenter = new Vec3(0, 14, 0), boundsExtents = new Vec3(68, 48, 68)) {
        const positions = new Float32Array(this.pos);
        const indices = new Uint32Array(this.idx);
        const normals = computeNorms ? new Float32Array(calculateNormals(positions, indices)) : new Float32Array(this.nrm);
        const mesh = new Mesh(device);
        mesh.setPositions(positions);
        mesh.setNormals(normals);
        mesh.setUvs(0, new Float32Array(this.uv0));
        mesh.setUvs(1, new Float32Array(this.uv1));
        mesh.setColors(new Float32Array(this.col));
        mesh.setIndices(indices);
        mesh.update();
        mesh.aabb = new BoundingBox(boundsCenter, boundsExtents);
        return mesh;
    }
}

/**
 * Sculpted bulbous wet octopus mantle, scowling overhanging brow ridges, lower lateral fins/siphon,
 * and an 8-lobed flared webbed muscular skirt blending seamlessly into the 8 colossal arm roots.
 */
function buildMantleAndEyes(device) {
    const bodyMb = new KrakenMeshBuilder();
    const eyeMb = new KrakenMeshBuilder();

    const segU = 52;
    const segV = 34;
    const rings = [];

    for (let v = 0; v <= segV; v++) {
        const tv = v / segV; // 0 = buried deep neck/skirt foot (-14m), 1 = rounded crown tip (+23.5m)
        const ring = [];
        for (let u = 0; u <= segU; u++) {
            const tu = u / segU;
            const theta = tu * Math.PI * 2; // 0 = +X, PI/2 = +Z (front face looking toward camera/shore)
            const sinT = Math.sin(theta);
            const cosT = Math.cos(theta);

            // Height runs from -13.5m underwater up to +23.5m apex
            let y = -13.5 + tv * 37.0;
            let rad;
            if (tv < 0.38) {
                // Tight muscular webbed collar tapering cleanly into the 8 arm roots (no flat starfish underwater cutout)
                const st = tv / 0.38;
                const webLobe = 1.0 + 0.12 * Math.cos(theta * 8.0 + 0.39);
                rad = (10.6 - 1.6 * Math.pow(st, 0.72)) * webLobe;
            } else if (tv < 0.62) {
                // Fierce thick head / eye-socket collar narrowing gently below the mantle bulge
                const ht = (tv - 0.38) / 0.24;
                rad = 9.0 + Math.sin(ht * Math.PI * 0.85) * 0.9 - ht * 1.1;
            } else {
                // Broad, rounded bulbous octopus mantle dome swelling menacingly up & back (zero pointy cone tip)
                const mt = (tv - 0.62) / 0.38;
                const domeProfile = Math.sqrt(Math.max(0.0004, 1.0 - Math.pow(mt, 2.35)));
                const bulge = 1.0 + 0.36 * Math.sin(mt * Math.PI * 0.92);
                rad = Math.max(0.02, 8.2 * domeProfile * bulge);
            }

            // Elongate mantle slightly front-to-back & sweep crown menacingly backward (angry hunch posture)
            const zScale = tv > 0.55 ? 1.18 : 1.06;
            const xScale = tv > 0.55 ? 0.96 : 1.04;
            const hunchZ = tv > 0.45 ? -Math.pow((tv - 0.45) / 0.55, 1.3) * 4.8 : (0.45 - tv) * 2.5;
            const hunchForwardFace = Math.exp(-Math.pow((tv - 0.53) / 0.16, 2.0)) * Math.max(0.0, sinT) * 2.4;

            // Angry scowling overhanging supraorbital brow ridges flanking front eye sockets (+Z side!)
            const leftEyeAng = Math.PI * 0.5 - 0.56;
            const rightEyeAng = Math.PI * 0.5 + 0.56;
            const dL = Math.atan2(Math.sin(theta - leftEyeAng), Math.cos(theta - leftEyeAng));
            const dR = Math.atan2(Math.sin(theta - rightEyeAng), Math.cos(theta - rightEyeAng));
            const browL = Math.exp(-Math.pow((dL + 0.02) / 0.28, 2.0) - Math.pow((tv - (0.585 + dL * 0.09)) / 0.036, 2.0));
            const browR = Math.exp(-Math.pow((dR - 0.02) / 0.28, 2.0) - Math.pow((tv - (0.585 - dR * 0.09)) / 0.036, 2.0));
            const socketL = Math.exp(-Math.pow(dL / 0.22, 2.0) - Math.pow((tv - 0.525) / 0.045, 2.0));
            const socketR = Math.exp(-Math.pow(dR / 0.22, 2.0) - Math.pow((tv - 0.525) / 0.045, 2.0));

            // Deep organic mantle creases, dorsal ridge wrinkles, and muscular arm-root tendons
            const rib = Math.sin(theta * 8.0 + 0.39) * smoothstep(0.50, 0.10, tv) * 1.15;
            const crease = (Math.sin(theta * 14.0 + tv * 9.0) * 0.32 + Math.cos(theta * 21.0 - tv * 13.0) * 0.16) * (0.45 + 0.55 * Math.sin(tv * Math.PI));
            const disp = (browL + browR) * 2.45 - (socketL + socketR) * 1.65 + rib + crease;

            // Lateral ear-like muscular siphon folds behind the eyes (matching screenshot_1798531477432.png!)
            const earL = Math.exp(-Math.pow((theta - (Math.PI * 0.5 - 1.18)) / 0.26, 2.0) - Math.pow((tv - 0.51) / 0.09, 2.0));
            const earR = Math.exp(-Math.pow((theta - (Math.PI * 0.5 + 1.18)) / 0.26, 2.0) - Math.pow((tv - 0.51) / 0.09, 2.0));

            const rFinal = Math.max(0.15, rad + disp + (earL + earR) * 2.35);
            const px = cosT * rFinal * xScale;
            const pz = sinT * rFinal * zScale + hunchZ + hunchForwardFace;

            // Dark AO under angry brows, eye sockets, and webbed grooves
            const socketDark = 1.0 - Math.min(0.68, (socketL + socketR) * 0.72);
            const browHighlight = 1.0 + (browL + browR) * 0.18;
            const baseLum = (0.62 + 0.38 * smoothstep(0.12, 0.80, tv)) * socketDark * browHighlight;
            const webTint = smoothstep(0.45, 0.14, tv) * Math.max(0.0, -Math.cos(theta * 8.0 + 0.39)) * 0.22;

            ring.push(bodyMb.pushVert(
                px, y, pz,
                tu * 2.0, tv,
                -1.0, 0.0,
                baseLum * (1.0 - webTint * 0.45),
                baseLum * (0.96 - webTint * 0.35),
                baseLum * (0.92 - webTint * 0.30),
                1.0
            ));
        }
        rings.push(ring);
    }

    for (let v = 0; v < segV; v++) {
        for (let u = 0; u < segU; u++) {
            const a = rings[v][u], b = rings[v][u + 1], c = rings[v + 1][u], d = rings[v + 1][u + 1];
            bodyMb.pushTri(a, d, b);
            bodyMb.pushTri(a, c, d);
        }
    }

    // Two fierce sculpted recessed eyeballs tucked right beneath the scowling brow arches (glowing amber core!)
    const addEye = (eyeTheta, sideSign) => {
        const tv = 0.525;
        const yC = -13.5 + tv * 37.0 + 0.25;
        const baseR = 8.4;
        const zC = Math.sin(eyeTheta) * baseR * 1.06 + Math.exp(-Math.pow((tv - 0.53) / 0.16, 2.0)) * Math.max(0, Math.sin(eyeTheta)) * 2.4 - 0.2;
        const xC = Math.cos(eyeTheta) * baseR * 1.04 + sideSign * 0.55;
        const eR = 1.65;
        const eU = 18, eV = 12;
        const eRings = [];
        for (let v = 0; v <= eV; v++) {
            const phi = (v / eV) * Math.PI;
            const ring = [];
            for (let u = 0; u <= eU; u++) {
                const th = (u / eU) * Math.PI * 2;
                const nx = Math.sin(phi) * Math.cos(th);
                const ny = Math.cos(phi);
                const nz = Math.sin(phi) * Math.sin(th);
                // Pack local forward-eye direction inside uv0 so fragment shader paints horizontal octopus slit pupil
                ring.push(eyeMb.pushVert(
                    xC + nx * eR, yC + ny * eR * 0.86, zC + nz * eR,
                    nx * sideSign, ny,
                    -1.0, 3.0,
                    1.0, 0.72, 0.16, 1.0,
                    nx, ny, nz
                ));
            }
            eRings.push(ring);
        }
        for (let v = 0; v < eV; v++) {
            for (let u = 0; u < eU; u++) {
                const a = eRings[v][u], b = eRings[v][u + 1], c = eRings[v + 1][u], d = eRings[v + 1][u + 1];
                eyeMb.pushTri(a, d, b);
                eyeMb.pushTri(a, c, d);
            }
        }
    };
    addEye(Math.PI * 0.5 - 0.56, 1.0);
    addEye(Math.PI * 0.5 + 0.56, -1.0);

    return {
        bodyMesh: bodyMb.toMesh(device, true),
        eyeMesh: eyeMb.toMesh(device, false)
    };
}

/**
 * High-detail tapered rest-space tentacle + two alternating rows of 3D recessed cup suckers!
 * Every vertex stores parametric (s along arm, local X, local Y, matTag, armIndex) so the GPU vertex shader
 * smoothly wrangles all 8 colossal arms + 360+ suckers along live dynamic curves with zero squashing!
 */
function buildSingleTentacleMesh(device, armIdx, segLen = 30, segRad = 14, baseRad = 3.15, tipRad = 0.24) {
    const mb = new KrakenMeshBuilder();
    const rings = [];

    // Store parametric coordinates in position: (s in [0..1], localRadialX, localRadialY).
    // Store rest-space surface normal direction in normal: (nx, ny, nz) where z = tangent taper component.
    for (let i = 0; i <= segLen; i++) {
        const s = i / segLen;
        // Thick muscular root tapering organically into a whip-like coiled tip
        const rad = baseRad * Math.pow(1.0 - s, 1.18) + tipRad * Math.pow(s, 0.72);
        const ring = [];
        for (let j = 0; j <= segRad; j++) {
            const tu = j / segRad;
            const ang = tu * Math.PI * 2;
            const cx = Math.cos(ang);
            const cy = Math.sin(ang);
            // Slight longitudinal muscle flute & wider flattened underside bearing the twin sucker rows
            const flatUnder = cy < 0 ? (0.86 + 0.14 * (1.0 + cy)) : 1.0;
            const flute = 1.0 + 0.06 * Math.sin(ang * 5.0 + s * 6.0);
            const lx = cx * rad * flute;
            const ly = cy * rad * flatUnder;
            // Underside slightly paler fleshy crimson-peach vs deep mottled rust-crimson dorsal back
            const dorsal = smoothstep(-0.35, 0.65, cy);
            const lr = 0.92 + 0.08 * (1.0 - dorsal);
            const lg = 0.78 + 0.14 * (1.0 - dorsal);
            const lb = 0.72 + 0.16 * (1.0 - dorsal);
            ring.push(mb.pushVert(
                s, lx, ly,
                tu * 2.0, s,
                armIdx, 1.0,
                lr, lg, lb, 1.0,
                cx, cy, 0.08
            ));
        }
        rings.push(ring);
    }
    for (let i = 0; i < segLen; i++) {
        for (let j = 0; j < segRad; j++) {
            const a = rings[i][j], b = rings[i][j + 1], c = rings[i + 1][j], d = rings[i + 1][j + 1];
            mb.pushTri(a, d, c);
            mb.pushTri(a, b, d);
        }
    }

    // Two bold alternating rows of 3D sculpted recessed cup-shaped suction cups along the underside (-Y)!
    const cupPairs = 21;
    const cupSides = 8;
    for (let p = 0; p < cupPairs; p++) {
        for (let row = 0; row < 2; row++) {
            const s = 0.08 + ((p + row * 0.48) / cupPairs) * 0.85;
            if (s > 0.94) continue;
            const armR = baseRad * Math.pow(1.0 - s, 1.18) + tipRad * Math.pow(s, 0.72);
            const sideSign = row === 0 ? -1.0 : 1.0;
            const latOff = sideSign * armR * 0.42;
            const outAng = Math.PI * 1.5 + sideSign * 0.42;
            const nx0 = Math.cos(outAng);
            const ny0 = Math.sin(outAng);
            const tx0 = -ny0;
            const ty0 = nx0;

            const baseCenterX = latOff * 0.45 + nx0 * armR * 0.78;
            const baseCenterY = ny0 * armR * 0.78;
            const cupR = armR * 0.34;
            const cupH = armR * 0.32;
            const dsCup = Math.min(0.015, (cupR * 0.021));

            const rBase = [];
            const rRim = [];
            const rPit = [];
            for (let k = 0; k <= cupSides; k++) {
                const a = (k / cupSides) * Math.PI * 2;
                const ca = Math.cos(a), sa = Math.sin(a);
                const offS = sa * dsCup;
                // Slightly recessed flared fleshy rim
                rBase.push(mb.pushVert(
                    s + offS * 0.95,
                    baseCenterX + tx0 * ca * cupR * 0.88,
                    baseCenterY + ty0 * ca * cupR * 0.88,
                    k / cupSides, s,
                    armIdx, 2.0,
                    0.78, 0.46, 0.38, 0.15,
                    nx0 * 0.3 + tx0 * ca * 0.7, ny0 * 0.3 + ty0 * ca * 0.7, sa * 0.7
                ));
                rRim.push(mb.pushVert(
                    s + offS * 1.15,
                    baseCenterX + nx0 * cupH + tx0 * ca * cupR * 1.12,
                    baseCenterY + ny0 * cupH + ty0 * ca * cupR * 1.12,
                    k / cupSides, s,
                    armIdx, 2.0,
                    1.0, 0.90, 0.76, 1.0,
                    nx0 * 0.85 + tx0 * ca * 0.35, ny0 * 0.85 + ty0 * ca * 0.35, sa * 0.35
                ));
                rPit.push(mb.pushVert(
                    s + offS * 0.55,
                    baseCenterX + nx0 * (cupH * 0.38) + tx0 * ca * cupR * 0.56,
                    baseCenterY + ny0 * (cupH * 0.38) + ty0 * ca * cupR * 0.56,
                    k / cupSides, s,
                    armIdx, 2.0,
                    0.40, 0.18, 0.14, 0.0,
                    -nx0 * 0.55 - tx0 * ca * 0.65, -ny0 * 0.55 - ty0 * ca * 0.65, -sa * 0.65
                ));
            }
            const pitCenter = mb.pushVert(
                s,
                baseCenterX + nx0 * (cupH * 0.28),
                baseCenterY + ny0 * (cupH * 0.28),
                0.5, s,
                armIdx, 2.0,
                0.24, 0.10, 0.09, 0.0,
                nx0, ny0, 0.0
            );
            for (let k = 0; k < cupSides; k++) {
                mb.pushTri(rBase[k], rRim[k + 1], rBase[k + 1]);
                mb.pushTri(rBase[k], rRim[k], rRim[k + 1]);
                mb.pushTri(rRim[k], rPit[k + 1], rRim[k + 1]);
                mb.pushTri(rRim[k], rPit[k], rPit[k + 1]);
                mb.pushTri(rPit[k], pitCenter, rPit[k + 1]);
            }
        }
    }

    return mb.toMesh(device, false, new Vec3(0, 14, 0), new Vec3(75, 58, 75));
}

const KRAKEN_BODY_VS = /* glsl */ `
attribute vec3 vertex_position;
attribute vec3 vertex_normal;
attribute vec2 vertex_texCoord0;
attribute vec2 vertex_texCoord1;
attribute vec4 vertex_color;

uniform mat4 matrix_viewProjection;
uniform float uTime;
uniform vec3 uKrakenPos;
uniform float uKrakenYaw;
uniform float uRage;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec2 vUv0;
varying vec2 vMeta;
varying vec4 vColor;

void main() {
    vec3 p = vertex_position;
    vec3 n = vertex_normal;

    // Angry heavy breathing swell on the bulbous mantle + ominous menacing sway
    float mantleMask = smoothstep(0.45, 0.88, vertex_texCoord0.y);
    float breath = sin(uTime * 1.45) * 0.55 + sin(uTime * 2.8) * 0.18;
    p.xz *= 1.0 + mantleMask * breath * 0.045;
    p.y += mantleMask * breath * 0.42;

    float swayPitch = sin(uTime * 0.82) * 0.045 + 0.22 * uRage; // scowling forward lean
    float swayRoll = cos(uTime * 0.64) * 0.035;
    float cp = cos(swayPitch), sp = sin(swayPitch);
    p = vec3(p.x, p.y * cp - p.z * sp, p.y * sp + p.z * cp);
    n = vec3(n.x, n.y * cp - n.z * sp, n.y * sp + n.z * cp);
    float cr = cos(swayRoll), sr = sin(swayRoll);
    p = vec3(p.x * cr - p.y * sr, p.x * sr + p.y * cr, p.z);
    n = vec3(n.x * cr - n.y * sr, n.x * sr + n.y * cr, n.z);

    float cy = cos(uKrakenYaw), sy = sin(uKrakenYaw);
    p = vec3(p.x * cy + p.z * sy, p.y, -p.x * sy + p.z * cy);
    n = vec3(n.x * cy + n.z * sy, n.y, -n.x * sy + n.z * cy);

    vec3 wp = p + uKrakenPos;
    vWorldPos = wp;
    vWorldNormal = normalize(n);
    vUv0 = vertex_texCoord0;
    vMeta = vertex_texCoord1;
    vColor = vertex_color;
    gl_Position = matrix_viewProjection * vec4(wp, 1.0);
}
`;

/**
 * Analytic GPU Frenet-curve tentacle animation shader:
 * Positions each of the 8 giant arms + all ~360 3D cup suckers smoothly with zero CPU work,
 * giving towering S-coils, slamming sweeps, spiral curling tips, and raging tempest motion.
 */
const KRAKEN_ARM_VS = /* glsl */ `
attribute vec3 vertex_position; // (s in [0..1], localCrossX, localCrossY)
attribute vec3 vertex_normal;   // (nx, ny, nz) in cross-section frame
attribute vec2 vertex_texCoord0;
attribute vec2 vertex_texCoord1; // (armIdx, matTag)
attribute vec4 vertex_color;

uniform mat4 matrix_viewProjection;
uniform float uTime;
uniform vec3 uKrakenPos;
uniform float uKrakenYaw;
uniform float uRage;
uniform float uArmAngle;
uniform float uArmLen;
uniform float uArmArch;
uniform float uArmCurl;
uniform float uArmWavePhase;
uniform float uArmRollBias;
uniform float uArmLift;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec2 vUv0;
varying vec2 vMeta;
varying vec4 vColor;

vec3 evalArmCenter(float s) {
    float ph = uArmWavePhase;
    float t = uTime;
    float rag = 0.55 + 0.45 * uRage;

    // Dramatic sweeping radial reach + soaring arch + graceful continuous spiral whip tip (zero hairpin kinks!)
    float reach = uArmLen * (0.12 + 0.88 * pow(s, 0.90)) * (1.0 - 0.14 * pow(s, 2.2));
    float waveLat = sin(s * 4.4 - t * (1.45 + 0.16 * ph) + ph) * (4.6 * s * s * rag)
                  + cos(s * 2.6 + t * 0.88 + ph * 1.7) * (2.2 * s * rag);
    float archBase = sin(pow(s, 0.78) * 3.14159) * uArmArch;
    float tipRise = pow(s, 1.45) * uArmLift * 0.72;
    float slamWave = sin(s * 3.6 - t * (1.75 + 0.10 * ph) + ph * 0.8) * (3.6 * s * rag);
    float curlT = pow(s, 2.0);
    float spiralAng = curlT * uArmCurl * (2.35 + 0.45 * sin(t * 1.25 + ph));
    float spiralR = curlT * 4.6;

    float localOut = 8.4 + reach - sin(spiralAng) * spiralR * 0.68;
    float localY = -3.8 + archBase + tipRise + slamWave + (1.0 - cos(spiralAng)) * spiralR * 0.92 - 3.2 * (1.0 - s);
    float localSide = waveLat + sin(s * 4.2 - t * 1.6 + ph) * curlT * 1.2;

    float ca = cos(uArmAngle), sa = sin(uArmAngle);
    return vec3(ca * localOut - sa * localSide, localY, sa * localOut + ca * localSide);
}

void main() {
    float s = vertex_position.x;
    vec2 crossXY = vertex_position.yz;

    float eps = 0.012;
    vec3 c0 = evalArmCenter(s);
    vec3 cPrev = evalArmCenter(max(0.0, s - eps));
    vec3 cNext = evalArmCenter(min(1.0, s + eps));
    vec3 T = normalize(cNext - cPrev);

    // 8-arm smooth tangent-continuous frame anchored to the arm's own lateral sideRef vector
    // so curling vertical spiral tips NEVER hit a worldUp pole flip or kink/flatten!
    vec3 sideRef = vec3(-sin(uArmAngle), 0.0, cos(uArmAngle));
    vec3 N0 = cross(T, sideRef);
    if (dot(N0, N0) < 1e-4) {
        N0 = cross(T, vec3(0.0, 1.0, 0.0));
    }
    N0 = normalize(N0);
    vec3 B0 = normalize(cross(N0, T));

    float twAng = uArmRollBias + sin(uTime * 0.95 + uArmWavePhase) * 0.34 * s + 0.25 * s;
    float ct = cos(twAng), st = sin(twAng);
    vec3 B = B0 * ct + N0 * st;
    vec3 N = -B0 * st + N0 * ct;

    vec3 p = c0 + B * crossXY.x + N * crossXY.y;
    vec3 n = normalize(B * vertex_normal.x + N * vertex_normal.y + T * vertex_normal.z);

    float cy = cos(uKrakenYaw), sy = sin(uKrakenYaw);
    p = vec3(p.x * cy + p.z * sy, p.y, -p.x * sy + p.z * cy);
    n = vec3(n.x * cy + n.z * sy, n.y, -n.x * sy + n.z * cy);

    vec3 wp = p + uKrakenPos;
    vWorldPos = wp;
    vWorldNormal = normalize(n);
    vUv0 = vertex_texCoord0;
    vMeta = vertex_texCoord1;
    vColor = vertex_color;
    gl_Position = matrix_viewProjection * vec4(wp, 1.0);
}
`;

const KRAKEN_FS = /* glsl */ `
precision highp float;

uniform vec3 view_position;
uniform vec3 uSunDir;
uniform float uTime;
uniform float uStorm;
uniform float uLightningFlash;
uniform vec3 uLightningDir;
uniform float uUnderwaterBlend;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec2 vUv0;
varying vec2 vMeta;
varying vec4 vColor;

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

float kFbm(vec3 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 3; i++) {
        v += a * vnoise3(p);
        p = p * 2.12 + vec3(1.9, -2.3, 1.3);
        a *= 0.5;
    }
    return v;
}

void main() {
    float matTag = vMeta.y;
    vec3 N = normalize(vWorldNormal);
    vec3 toCam = view_position - vWorldPos;
    float dist = length(toCam);
    vec3 V = toCam / max(dist, 1e-4);

    // 1) Fierce glowing amber-orange octopus eye with sharp dark horizontal slit pupil!
    if (matTag > 2.5) {
        float lx = vUv0.x;
        float ly = vUv0.y;
        float pupil = smoothstep(0.08, 0.16, abs(ly)) + smoothstep(0.58, 0.72, abs(lx));
        float slitMask = clamp(1.0 - pupil, 0.0, 1.0);
        float irisRing = smoothstep(0.85, 0.25, length(vec2(lx * 0.85, ly * 1.15)));
        vec3 irisCol = mix(vec3(0.58, 0.14, 0.02), vec3(1.95, 0.92, 0.14), irisRing);
        vec3 eyeCol = mix(irisCol, vec3(0.02, 0.01, 0.01), slitMask * 0.92);
        // Wet corneal lightning glint
        vec3 BL = normalize(uLightningDir);
        float spec = pow(max(dot(N, normalize(V + BL)), 0.0), 48.0) * (0.45 + 1.5 * uLightningFlash);
        eyeCol += vec3(0.95, 0.98, 1.0) * spec;
        float fogDens = mix(0.0005, 0.0024, uStorm);
        vec3 stormMist = vec3(0.068, 0.092, 0.120) + vec3(0.45, 0.62, 0.85) * uLightningFlash * 0.36;
        gl_FragColor = vec4(mix(eyeCol, stormMist, clamp(1.0 - exp(-dist * fogDens), 0.0, 0.62)), 1.0);
        return;
    }

    // 2) Rich mottled wet crimson-terracotta/umber cephalopod skin with dermal warts & muscle striations
    float fMacro = kFbm(vWorldPos * 0.18 + vec3(0.7, -1.2, 0.5));
    float fWart = vnoise3(vWorldPos * 0.85);
    float fFine = vnoise3(vWorldPos * 2.15 + vec3(2.4, 1.1, -3.2));
    float striation = 0.5 + 0.5 * sin(vUv0.x * 16.0 + fMacro * 4.5);

    vec3 albedo;
    float roughness = 0.24;
    if (matTag > 1.5) {
        // Creamy-fleshy recessed 3D suction cups matching screenshot_1798531477432.png!
        vec3 rimPale = vec3(0.68, 0.42, 0.26);
        vec3 cupDark = vec3(0.18, 0.06, 0.05);
        albedo = mix(cupDark, rimPale, vColor.a) * (0.85 + 0.30 * fFine) * vColor.rgb;
        roughness = 0.18;
    } else {
        vec3 darkUmber = vec3(0.16, 0.06, 0.04);
        vec3 rustCrimson = vec3(0.44, 0.14, 0.07);
        vec3 ochreHighlight = vec3(0.62, 0.30, 0.14);
        vec3 mottle = mix(darkUmber, rustCrimson, smoothstep(0.28, 0.72, fMacro));
        mottle = mix(mottle, ochreHighlight, smoothstep(0.55, 0.86, fWart * 0.65 + striation * 0.35) * 0.58);
        albedo = mottle * vColor.rgb;
        // Organic bump perturbation from dermal warts & striations
        float eps = 0.28;
        float bx = vnoise3((vWorldPos + vec3(eps, 0.0, 0.0)) * 0.85) - fWart;
        float by = vnoise3((vWorldPos + vec3(0.0, eps, 0.0)) * 0.85) - fWart;
        float bz = vnoise3((vWorldPos + vec3(0.0, 0.0, eps)) * 0.85) - fWart;
        N = normalize(N - vec3(bx, by, bz) * 1.45);
        roughness = 0.20 + 0.14 * (1.0 - fFine);
    }

    // Wet stormy multi-source lighting: brooding overcast sky, angry sea-foam bounce, & dramatic lightning rim!
    vec3 skyAmb = mix(vec3(0.032, 0.048, 0.062), vec3(0.135, 0.175, 0.215), N.y * 0.5 + 0.5);
    vec3 seaBounce = vec3(0.045, 0.095, 0.110) * max(0.0, -N.y);
    vec3 sunL = normalize(uSunDir);
    vec3 weakSun = vec3(0.55, 0.52, 0.46) * max(dot(N, sunL), 0.0) * (1.0 - uStorm * 0.70) * 0.65;

    // Dramatic lightning flash sculpting wet mantle ridges & coiled arms!
    vec3 BL = normalize(uLightningDir);
    float bNdl = max(dot(N, BL), 0.0);
    float bWrap = clamp((dot(N, BL) + 0.35) / 1.35, 0.0, 1.0);
    vec3 lightFlash = vec3(0.72, 0.84, 1.05) * (0.20 + uLightningFlash * 2.15) * (bWrap * 0.68 + bNdl * 0.52);

    vec3 BH = normalize(V + BL);
    vec3 SH = normalize(V + sunL);
    float specPow = mix(92.0, 16.0, roughness * roughness);
    float fres = 0.04 + 0.96 * pow(1.0 - max(dot(N, V), 0.0), 4.0);
    float wetSpecB = pow(max(dot(N, BH), 0.0), specPow) * (0.28 + uLightningFlash * 1.95) * fres;
    float wetSpecS = pow(max(dot(N, SH), 0.0), specPow) * 0.35 * fres;
    vec3 wetSkyRim = vec3(0.16, 0.24, 0.32) * fres * (0.85 + uLightningFlash * 1.45);

    vec3 lit = albedo * (skyAmb + seaBounce + weakSun + lightFlash) + vec3(0.84, 0.92, 1.0) * wetSpecB + vec3(0.85, 0.80, 0.72) * wetSpecS + wetSkyRim;

    // Subtle stormy rain-mist aerial perspective + deep dark abyss fade below waterline
    float waterLineMask = smoothstep(-1.2, 2.6, vWorldPos.y);
    lit = mix(vec3(0.005, 0.014, 0.022), lit, waterLineMask);
    float fogDensity = mix(0.0005, 0.0029, uStorm);
    float aerial = clamp(1.0 - exp(-dist * fogDensity), 0.0, 0.82);
    vec3 stormMist = vec3(0.068, 0.092, 0.120) + vec3(0.45, 0.62, 0.85) * uLightningFlash * 0.38;
    vec3 color = mix(lit, stormMist, aerial);

    // Submerge smoothly into underwater fog if camera dives
    if (uUnderwaterBlend > 0.01) {
        color = mix(color, vec3(0.006, 0.018, 0.028), uUnderwaterBlend);
    }

    gl_FragColor = vec4(color, 1.0);
}
`;

/**
 * Swirling violent ocean foam collar & spray burst boiling around the Kraken's emergent base.
 */
const FOAM_VS = /* glsl */ `
attribute vec3 vertex_position;
attribute vec2 vertex_texCoord0;
uniform mat4 matrix_viewProjection;
uniform vec3 uKrakenPos;
uniform float uTime;
varying vec2 vUv;
varying vec3 vWorldPos;
void main() {
    vUv = vertex_texCoord0;
    vec3 p = vertex_position;
    float r = length(p.xz);
    float ang = atan(p.z, p.x);
    p.y += sin(ang * 5.0 + uTime * 2.1) * 0.38 + cos(r * 0.24 - uTime * 2.6) * 0.42;
    vec3 wp = vec3(uKrakenPos.x + p.x, p.y, uKrakenPos.z + p.z);
    vWorldPos = wp;
    gl_Position = matrix_viewProjection * vec4(wp, 1.0);
}
`;

const FOAM_FS = /* glsl */ `
precision highp float;
uniform float uTime;
uniform float uOpacity;
uniform float uLightningFlash;
varying vec2 vUv;
varying vec3 vWorldPos;

float h21(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
float n2(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
}
void main() {
    vec2 d = vUv * 2.0 - 1.0;
    float r = length(d);
    if (r > 1.0) discard;
    float ang = atan(d.y, d.x);
    float warp = n2(d * 4.5 + vec2(uTime * 0.35, -uTime * 0.28));
    float swirl = n2(vec2(r * 9.5 - uTime * 1.05, ang * 4.0 + r * 4.5 + warp * 2.2 - uTime * 0.35));
    float lace = n2(d * 18.0 + vec2(swirl * 2.1, -uTime * 0.75));
    float speck = n2(d * 34.0 - vec2(uTime * 0.55, uTime * 0.45));
    float ring = smoothstep(0.14, 0.30, r) * (1.0 - smoothstep(0.40, 0.82, r));
    float outerM = ring * smoothstep(0.42, 0.86, swirl * 0.44 + lace * 0.38 + speck * 0.22);
    float alpha = outerM * uOpacity * 0.50;
    if (alpha < 0.015) discard;
    vec3 col = mix(vec3(0.24, 0.31, 0.36), vec3(0.86, 0.92, 1.0), clamp(uLightningFlash * 1.15 + 0.16, 0.0, 1.0));
    gl_FragColor = vec4(col, alpha);
}
`;

function createFoamDiscMesh(device, radius = 48.0, rings = 10, sectors = 40) {
    const pos = [];
    const uv = [];
    const idx = [];
    for (let v = 0; v <= rings; v++) {
        const tr = v / rings;
        const r = tr * radius;
        for (let u = 0; u <= sectors; u++) {
            const th = (u / sectors) * Math.PI * 2;
            const x = Math.cos(th) * r;
            const z = Math.sin(th) * r;
            pos.push(x, 0.22 + (1.0 - tr) * 0.48, z);
            uv.push(0.5 + (x / (radius * 2.0)), 0.5 + (z / (radius * 2.0)));
        }
    }
    const row = sectors + 1;
    for (let v = 0; v < rings; v++) {
        for (let u = 0; u < sectors; u++) {
            const a = v * row + u, b = a + 1, c = a + row, d = c + 1;
            idx.push(a, c, b);
            idx.push(b, c, d);
        }
    }
    const mesh = new Mesh(device);
    mesh.setPositions(new Float32Array(pos));
    mesh.setUvs(0, new Float32Array(uv));
    mesh.setIndices(new Uint32Array(idx));
    mesh.update();
    mesh.aabb = new BoundingBox(new Vec3(0, 2, 0), new Vec3(radius + 4, 12, radius + 4));
    return mesh;
}

export function createKraken(app, options = {}) {
    const device = app.graphicsDevice;
    const x = options.x ?? DEFAULT_KRAKEN_POS[0];
    const z = options.z ?? DEFAULT_KRAKEN_POS[1];
    // Face directly toward the beach / storm camera view
    const yawRad = options.yawRad ?? Math.atan2(-98.0 - x, -118.0 - z);

    const root = new Entity('StormKraken');
    app.root.addChild(root);

    const bodyMat = new ShaderMaterial({
        uniqueName: 'KrakenBody_v1',
        attributes: {
            vertex_position: SEMANTIC_POSITION,
            vertex_normal: SEMANTIC_NORMAL,
            vertex_texCoord0: SEMANTIC_TEXCOORD0,
            vertex_texCoord1: SEMANTIC_TEXCOORD1,
            vertex_color: SEMANTIC_COLOR
        },
        vertexGLSL: KRAKEN_BODY_VS,
        fragmentGLSL: KRAKEN_FS
    });
    bodyMat.cull = CULLFACE_BACK;

    const { bodyMesh, eyeMesh } = buildMantleAndEyes(device);
    const bodyMi = new MeshInstance(bodyMesh, bodyMat);
    const eyeMi = new MeshInstance(eyeMesh, bodyMat);
    bodyMi.cull = false;
    eyeMi.cull = false;
    const bodyEntity = new Entity('KrakenMantle');
    bodyEntity.addComponent('render', {
        meshInstances: [bodyMi, eyeMi],
        castShadows: false,
        receiveShadows: false
    });
    root.addChild(bodyEntity);

    const armSpecs = ARM_SPECS;

    const armMats = [];
    const armEntities = [];
    for (let i = 0; i < 8; i++) {
        const sp = armSpecs[i];
        const mat = new ShaderMaterial({
            uniqueName: `KrakenArm_v1_${i}`,
            attributes: {
                vertex_position: SEMANTIC_POSITION,
                vertex_normal: SEMANTIC_NORMAL,
                vertex_texCoord0: SEMANTIC_TEXCOORD0,
                vertex_texCoord1: SEMANTIC_TEXCOORD1,
                vertex_color: SEMANTIC_COLOR
            },
            vertexGLSL: KRAKEN_ARM_VS,
            fragmentGLSL: KRAKEN_FS
        });
        mat.cull = CULLFACE_NONE;
        mat.setParameter('uArmAngle', sp.angle);
        mat.setParameter('uArmLen', sp.len);
        mat.setParameter('uArmArch', sp.arch);
        mat.setParameter('uArmCurl', sp.curl);
        mat.setParameter('uArmWavePhase', sp.phase);
        mat.setParameter('uArmRollBias', sp.roll);
        mat.setParameter('uArmLift', sp.lift);

        const mesh = buildSingleTentacleMesh(device, i, 42, 16, sp.baseR, 0.14);
        const mi = new MeshInstance(mesh, mat);
        mi.cull = false;
        const ent = new Entity(`KrakenTentacle_${i}`);
        ent.addComponent('render', { meshInstances: [mi], castShadows: false, receiveShadows: false });
        root.addChild(ent);
        armMats.push(mat);
        armEntities.push(ent);
    }

    const foamMat = new ShaderMaterial({
        uniqueName: 'KrakenBaseFoam_v1',
        attributes: {
            vertex_position: SEMANTIC_POSITION,
            vertex_texCoord0: SEMANTIC_TEXCOORD0
        },
        vertexGLSL: FOAM_VS,
        fragmentGLSL: FOAM_FS
    });
    foamMat.blendType = BLEND_NORMAL;
    foamMat.depthWrite = false;
    foamMat.cull = CULLFACE_NONE;
    foamMat.setParameter('uOpacity', 0.0);
    foamMat.setParameter('uLightningFlash', 0.0);

    const foamMesh = createFoamDiscMesh(device, 48.0, 18, 56);
    const foamMi = new MeshInstance(foamMesh, foamMat);
    foamMi.cull = false;
    const foamEntity = new Entity('KrakenBaseFoam');
    foamEntity.addComponent('render', { meshInstances: [foamMi], castShadows: false, receiveShadows: false });
    root.addChild(foamEntity);

    const allMats = [bodyMat, ...armMats];
    for (const m of allMats) {
        m.setParameter('uKrakenYaw', yawRad);
        m.setParameter('uSunDir', [0.3, 0.2, 0.8]);
        m.setParameter('uTime', 0.0);
        m.setParameter('uStorm', 0.0);
        m.setParameter('uLightningFlash', 0.0);
        m.setParameter('uLightningDir', [0.25, 0.65, -0.72]);
        m.setParameter('uUnderwaterBlend', 0.0);
        m.setParameter('uRage', 0.0);
        m.setParameter('uKrakenPos', [x, -30.0, z]);
    }

    root.enabled = false;
    let activeY = -30.0;
    let activeTime = 0.0;
    let activeRage = 0.0;
    let activeStorm = 0.0;
    const cy = Math.cos(yawRad), sy = Math.sin(yawRad);
    const colHits = [];
    const getObstaclesNear = (px, pz) => {
        colHits.length = 0;
        if (!root.enabled || activeStorm <= 0.08) return colHits;
        if (Math.hypot(px - x, pz - z) > 74.0) return colHits;
        colHits.push({ x, z, r: 11.4, minY: -22.0, maxY: activeY + 23.5, noTopStand: true });
        const mx = x + (-4.8) * sy;
        const mz = z + (-4.8) * cy;
        colHits.push({ x: mx, z: mz, r: 10.6, minY: -22.0, maxY: activeY + 23.5, noTopStand: true });
        for (let i = 0; i < armSpecs.length; i++) {
            const sp = armSpecs[i];
            for (const s of [0.16, 0.34, 0.52, 0.70, 0.88]) {
                const [lx, ly, lz] = evalKrakenArmLocal(sp, s, activeTime, activeRage);
                const wx = x + lx * cy + lz * sy;
                const wz = z - lx * sy + lz * cy;
                const wy = activeY + ly;
                if (Math.abs(wx - px) > 9.5 || Math.abs(wz - pz) > 9.5) continue;
                const rad = Math.max(0.85, (sp.baseR * Math.pow(1.0 - s, 1.18) + 0.24 * Math.pow(s, 0.72)) * 1.15);
                colHits.push({ x: wx, z: wz, r: rad, minY: wy - rad - 1.5, maxY: wy + rad + 0.6, noTopStand: true });
            }
        }
        return colHits;
    };

    return {
        entity: root,
        armCount: armEntities.length,
        position: [x, z],
        headingYaw: yawRad,
        getObstaclesNear,
        update(stormIntensity, time, lightningFlash = 0.0, strikeDir = [0.25, 0.65, -0.72], sunDir = [0.3, 0.2, 0.8], uwBlend = 0.0) {
            const visible = stormIntensity > 0.08 && uwBlend < 0.96;
            root.enabled = visible;
            activeStorm = stormIntensity;
            if (!visible) return;

            // Emerges dramatically out of churning storm waves as intensity climbs past 0.1 -> 1.0
            const riseT = smoothstep(0.10, 0.72, stormIntensity);
            const heave = Math.sin(time * 0.95) * 0.95 + Math.cos(time * 1.6) * 0.35;
            activeY = -28.0 + riseT * 31.2 + heave * riseT;
            const rage = smoothstep(0.25, 1.0, stormIntensity);
            activeTime = time;
            activeRage = rage;

            for (let i = 0; i < allMats.length; i++) {
                const m = allMats[i];
                m.setParameter('uKrakenPos', [x, activeY, z]);
                m.setParameter('uTime', time);
                m.setParameter('uStorm', stormIntensity);
                m.setParameter('uLightningFlash', lightningFlash);
                m.setParameter('uLightningDir', strikeDir);
                m.setParameter('uSunDir', sunDir);
                m.setParameter('uUnderwaterBlend', uwBlend);
                m.setParameter('uRage', rage);
            }

            foamMat.setParameter('uKrakenPos', [x, 0.0, z]);
            foamMat.setParameter('uTime', time);
            foamMat.setParameter('uOpacity', riseT * (1.0 - uwBlend));
            foamMat.setParameter('uLightningFlash', lightningFlash);
        },
        destroy() {
            root.destroy();
        }
    };
}
