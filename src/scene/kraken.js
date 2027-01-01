import {
    Asset,
    BLEND_NORMAL,
    BUFFER_DYNAMIC,
    BoundingBox,
    CULLFACE_NONE,
    Color,
    Entity,
    Mesh,
    MeshInstance,
    PRIMITIVE_TRIANGLES,
    Quat,
    SEMANTIC_COLOR,
    SEMANTIC_POSITION,
    SEMANTIC_TEXCOORD0,
    ShaderMaterial,
    TYPE_FLOAT32,
    Vec3,
    VertexBuffer,
    VertexFormat
} from 'playcanvas';

/**
 * Swimming giant stormy-sea Octopus (Kraken) powered by our Blender-sculpted, 49-bone rigged
 * PBR asset (/assets/models/octopus.glb):
 * - Slowly cruises offshore with ONLY its colossal head & fierce black-pupil eyes breaking the waves.
 * - All 8 rigged tentacle chains wriggle continuously underwater via traveling sinusoidal S-waves.
 * - Periodically rears 1-2 enraged tentacles high into the storm sky, trembles briefly, then whips
 *   them violently down into the sea, exploding twin-sided white ocean spray plumes!
 */

export const DEFAULT_KRAKEN_POS = [-410.0, -680.0];
const KRAKEN_DIVE_CYCLE_SEC = 36.0;
const KRAKEN_DIVE_OFFSET_M = -29.2; // Submerges full +27.2m crown cleanly beneath waves (y <= -2.5m)
const MODEL_URL = '/assets/models/octopus.glb';
export const KRAKEN_SCALE = 2.85;
export const BONES_PER_ARM = 14;
export const SLAM_DURATION = 4.00;

const MAX_SPLASH = 280;
const SPLASH_GRAVITY = 24.0;

// Exact glTF-space (X=right, Y=up, Z=front) spine samples & horizontal directions mirrored from
// rigging/octopus_meta.json for live animation axes, collision parity, and unit testing.
export const ARM_SPECS = [
    {
        name: 'FR',
        index: 0,
        dir: [0.4063, 0, 0.9137],
        samples: [
            { s: 0, x: 0.55, y: 0, z: 0.78, r: 0.905 },
            { s: 0.168, x: 1.638, y: -1.249, z: 2.629, r: 0.714 },
            { s: 0.336, x: 2.258, y: -3.016, z: 4.335, r: 0.548 },
            { s: 0.505, x: 1.788, y: -3.609, z: 4.093, r: 0.404 },
            { s: 0.673, x: 1.094, y: -2.845, z: 1.834, r: 0.277 },
            { s: 0.841, x: 0.547, y: -2.894, z: -0.079, r: 0.169 },
            { s: 1, x: 0.176, y: -3.607, z: -1.081, r: 0.043 }
        ]
    },
    {
        name: 'FL',
        index: 1,
        dir: [-0.3009, 0, 0.9537],
        samples: [
            { s: 0, x: -0.55, y: 0, z: 0.78, r: 0.905 },
            { s: 0.168, x: -1.168, y: -0.676, z: 2.69, r: 0.713 },
            { s: 0.336, x: -1.897, y: -1.711, z: 4.971, r: 0.546 },
            { s: 0.505, x: -2.383, y: -2.551, z: 7.272, r: 0.401 },
            { s: 0.673, x: -2.322, y: -2.541, z: 9.088, r: 0.274 },
            { s: 0.841, x: -1.971, y: -1.745, z: 10.693, r: 0.165 },
            { s: 1, x: -2.061, y: -1.257, z: 9.859, r: 0.041 }
        ]
    },
    {
        name: 'MFR',
        index: 2,
        dir: [0.6162, 0, -0.7876],
        samples: [
            { s: 0, x: 0.76, y: -0.22, z: 0.1, r: 1.021 },
            { s: 0.168, x: 3.226, y: -0.352, z: -1.739, r: 0.806 },
            { s: 0.336, x: 4.354, y: -0.357, z: -4.133, r: 0.618 },
            { s: 0.505, x: 4.481, y: -0.417, z: -6.017, r: 0.455 },
            { s: 0.673, x: 4.046, y: 0.168, z: -6.991, r: 0.313 },
            { s: 0.841, x: 3.738, y: 1.363, z: -7.067, r: 0.191 },
            { s: 1, x: 4.113, y: 0.691, z: -6.318, r: 0.049 }
        ]
    },
    {
        name: 'MFL',
        index: 3,
        dir: [-0.6775, 0, 0.7355],
        samples: [
            { s: 0, x: -0.76, y: -0.05, z: 0.15, r: 0.882 },
            { s: 0.168, x: -3.088, y: -0.637, z: 2.232, r: 0.696 },
            { s: 0.336, x: -4.805, y: -1.64, z: 4.443, r: 0.534 },
            { s: 0.505, x: -5.748, y: -2.04, z: 5.936, r: 0.393 },
            { s: 0.673, x: -6.136, y: -1.431, z: 6.473, r: 0.27 },
            { s: 0.841, x: -6.414, y: -0.217, z: 6.435, r: 0.165 },
            { s: 1, x: -6.079, y: -0.978, z: 5.987, r: 0.042 }
        ]
    },
    {
        name: 'MBR',
        index: 4,
        dir: [0.3251, 0, -0.9457],
        samples: [
            { s: 0, x: 0.72, y: -0.12, z: -0.42, r: 0.858 },
            { s: 0.168, x: 1.372, y: -0.636, z: -1.949, r: 0.678 },
            { s: 0.336, x: 1.926, y: -1.188, z: -3.791, r: 0.519 },
            { s: 0.505, x: 2.197, y: -1.796, z: -5.332, r: 0.382 },
            { s: 0.673, x: 2.081, y: -2.454, z: -5.952, r: 0.262 },
            { s: 0.841, x: 1.691, y: -3.105, z: -5.309, r: 0.159 },
            { s: 1, x: 1.161, y: -4.098, z: -4.847, r: 0.04 }
        ]
    },
    {
        name: 'MBL',
        index: 5,
        dir: [-0.9531, 0, 0.3027],
        samples: [
            { s: 0, x: -0.72, y: -0.12, z: -0.42, r: 0.835 },
            { s: 0.168, x: -2.028, y: -1.121, z: -0.576, r: 0.659 },
            { s: 0.336, x: -2.713, y: -2.232, z: 0.024, r: 0.506 },
            { s: 0.505, x: -2.417, y: -2.841, z: 1.107, r: 0.372 },
            { s: 0.673, x: -1.666, y: -2.724, z: 1.919, r: 0.255 },
            { s: 0.841, x: -0.707, y: -2.141, z: 2.474, r: 0.155 },
            { s: 1, x: -0.563, y: -1.342, z: 1.656, r: 0.039 }
        ]
    },
    {
        name: 'BR',
        index: 6,
        dir: [0.1358, 0, -0.9907],
        samples: [
            { s: 0, x: 0.54, y: -0.12, z: -0.8, r: 0.812 },
            { s: 0.168, x: 0.529, y: -1.009, z: -1.45, r: 0.641 },
            { s: 0.336, x: 0.724, y: -1.967, z: -2.367, r: 0.492 },
            { s: 0.505, x: 0.917, y: -2.832, z: -3.236, r: 0.362 },
            { s: 0.673, x: 0.929, y: -3.439, z: -3.451, r: 0.248 },
            { s: 0.841, x: 0.711, y: -3.685, z: -2.309, r: 0.151 },
            { s: 1, x: 0.569, y: -4.546, z: -1.426, r: 0.038 }
        ]
    },
    {
        name: 'BL',
        index: 7,
        dir: [-0.2074, 0, -0.9783],
        samples: [
            { s: 0, x: -0.54, y: -0.12, z: -0.8, r: 0.812 },
            { s: 0.168, x: -0.664, y: -0.943, z: -1.469, r: 0.641 },
            { s: 0.336, x: -0.876, y: -1.906, z: -2.384, r: 0.492 },
            { s: 0.505, x: -0.942, y: -2.784, z: -3.194, r: 0.362 },
            { s: 0.673, x: -0.793, y: -3.37, z: -3.344, r: 0.248 },
            { s: 0.841, x: -0.526, y: -3.625, z: -2.478, r: 0.151 },
            { s: 1, x: -0.17, y: -3.14, z: -1.426, r: 0.038 }
        ]
    }
];

function clamp01(v) {
    return Math.max(0.0, Math.min(1.0, v));
}

function smoothstep(e0, e1, x) {
    const t = clamp01((x - e0) / (e1 - e0));
    return t * t * (3.0 - 2.0 * t);
}

function smootherstep(e0, e1, x) {
    const t = clamp01((x - e0) / (e1 - e0));
    return t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
}

/**
 * Precomputes a clamped C2 natural cubic spline (zero velocity & smooth acceleration across every
 * keyframe knot) via Thomas tridiagonal solve — eliminates the C1 acceleration kinks and mid-air
 * velocity stalls that made tentacle whips feel stiff.
 */
function prepareSmoothSpline(pts) {
    const n = pts.length;
    const h = new Array(n - 1);
    const d = new Array(n - 1);
    for (let i = 0; i < n - 1; i++) {
        h[i] = pts[i + 1][0] - pts[i][0];
        d[i] = (pts[i + 1][1] - pts[i][1]) / h[i];
    }
    // Solve clamped spline system A * m = rhs with m[0] = m[n-1] = 0 for C2 continuity across all interior knots
    const a = new Float64Array(n);
    const b = new Float64Array(n);
    const c = new Float64Array(n);
    const rhs = new Float64Array(n);
    b[0] = 1.0; rhs[0] = 0.0;
    b[n - 1] = 1.0; rhs[n - 1] = 0.0;
    for (let i = 1; i < n - 1; i++) {
        a[i] = h[i];
        b[i] = 2.0 * (h[i - 1] + h[i]);
        c[i] = h[i - 1];
        rhs[i] = 3.0 * (h[i] * d[i - 1] + h[i - 1] * d[i]);
    }
    // Forward elimination
    for (let i = 1; i < n; i++) {
        const w = a[i] / b[i - 1];
        b[i] -= w * c[i - 1];
        rhs[i] -= w * rhs[i - 1];
    }
    // Back substitution
    const m = new Array(n);
    m[n - 1] = rhs[n - 1] / b[n - 1];
    for (let i = n - 2; i >= 0; i--) {
        m[i] = (rhs[i] - c[i] * m[i + 1]) / b[i];
    }
    return { pts, m };
}

function evalHermiteCurve(t, curve) {
    const { pts, m } = curve;
    const n = pts.length;
    if (t <= pts[0][0]) return pts[0][1];
    if (t >= pts[n - 1][0]) return pts[n - 1][1];
    let i = 0;
    for (let k = 0; k < n - 1; k++) {
        if (t <= pts[k + 1][0]) { i = k; break; }
    }
    const h = pts[i + 1][0] - pts[i][0];
    const u = (t - pts[i][0]) / h;
    const u2 = u * u;
    const u3 = u2 * u;
    return (2.0 * u3 - 3.0 * u2 + 1.0) * pts[i][1]
         + (u3 - 2.0 * u2 + u) * h * m[i]
         + (-2.0 * u3 + 3.0 * u2) * pts[i + 1][1]
         + (u3 - u2) * h * m[i + 1];
}

// Smooth stall-free C2 whip-slam arcs (zero mid-air braking zig-zags!)
const SLAM_BASE_CURVE = prepareSmoothSpline([
    [0.00,  0.0], [0.65, 31.0], [1.32, 39.5], [1.96, 35.5],
    [2.48, 22.5], [2.88,  7.0], [3.38,  1.0], [3.70,  0.0]
]);
const SLAM_ARCH_CURVE = prepareSmoothSpline([
    [0.00,   0.0], [0.65, -16.0], [1.35,  -4.0], [1.95, -11.0],
    [2.48, -17.0], [2.86, -20.5], [3.36,  -3.5], [3.70,   0.0]
]);
const SLAM_COIL_CURVE = prepareSmoothSpline([
    [0.00,   0.0], [0.60, -24.0], [1.45, -14.0], [2.25, -39.0],
    [2.82, -25.0], [3.36,  -4.0], [3.70,   0.0]
]);

export function evalSlamJointDeg(elapsed, jointIdx, nJoints = BONES_PER_ARM) {
    if (elapsed < 0.0 || elapsed >= SLAM_DURATION) return 0.0;
    const f = nJoints > 1 ? jointIdx / (nJoints - 1) : 0.0;

    // 3 smooth C2 anatomical zones along the 14-bone chain:
    //   baseW lifts the giant arm high above the head while leaning clear of the skull
    //   archW & coilW drive one fluid overhead arch and uncoiling rainbow whip down into the sea
    const rootEase = 0.38 + 0.62 * smootherstep(0.0, 0.20, f);
    const baseW = smootherstep(0.54, 0.04, f) * rootEase;
    const archW = Math.exp(-Math.pow((f - 0.46) / 0.24, 2.0));
    const coilW = smootherstep(0.42, 0.90, f);

    // Fluid whip lag (0.28s base -> tip) so shoulder leads, mid billows, tip follows seamlessly
    const tl = Math.max(0.0, elapsed - f * 0.28);

    // Flowing traveling airborne S-wave timed with tl so base-to-tip waves never fight the whip lag
    const airEnv = smootherstep(0.24, 0.88, elapsed) * (1.0 - smootherstep(2.20, 2.78, elapsed));
    const airWave = Math.sin(tl * 3.8 - f * 4.4) * 10.5 * airEnv * smootherstep(0.18, 0.74, f);
    return baseW * evalHermiteCurve(tl, SLAM_BASE_CURVE)
         + archW * evalHermiteCurve(tl, SLAM_ARCH_CURVE)
         + coilW * evalHermiteCurve(tl, SLAM_COIL_CURVE)
         + airWave;
}

// Independent organic motion profiles per arm for normal underwater swimming/undulating
// (desynchronized traveling S-waves + continuous curl/uncurl breathing inspired by Normal_movement_of_an_octopus).
const ARM_IDLE_PROFILES = [
    { p1: 0.00, p2: 1.30, pc: 0.40, sYaw: 0.88, sPit: 0.76, sCurl: 0.48, sTwi: 0.84, biasYaw:  1.0, curlAmp: 16.5, pitchBias: -0.8 },
    { p1: 2.15, p2: 0.65, pc: 3.10, sYaw: 0.98, sPit: 0.84, sCurl: 0.43, sTwi: 0.94, biasYaw: -1.0, curlAmp: 17.5, pitchBias: -0.6 },
    { p1: 1.42, p2: 4.10, pc: 1.85, sYaw: 0.82, sPit: 0.71, sCurl: 0.53, sTwi: 0.78, biasYaw:  1.0, curlAmp: 18.0, pitchBias: -0.6 },
    { p1: 4.05, p2: 2.75, pc: 5.05, sYaw: 1.02, sPit: 0.80, sCurl: 0.46, sTwi: 0.98, biasYaw: -1.0, curlAmp: 18.0, pitchBias: -0.6 },
    { p1: 2.95, p2: 5.20, pc: 0.95, sYaw: 0.86, sPit: 0.86, sCurl: 0.40, sTwi: 0.82, biasYaw:  1.0, curlAmp: 17.0, pitchBias: -0.8 },
    { p1: 5.30, p2: 1.80, pc: 4.20, sYaw: 0.96, sPit: 0.74, sCurl: 0.50, sTwi: 0.92, biasYaw: -1.0, curlAmp: 17.5, pitchBias: -0.8 },
    { p1: 0.85, p2: 3.45, pc: 2.40, sYaw: 0.78, sPit: 0.68, sCurl: 0.39, sTwi: 0.80, biasYaw:  1.0, curlAmp: 16.0, pitchBias: -3.2 },
    { p1: 3.60, p2: 0.20, pc: 5.75, sYaw: 0.92, sPit: 0.82, sCurl: 0.44, sTwi: 0.88, biasYaw: -1.0, curlAmp: 16.0, pitchBias: -4.0 }
];

/**
 * Computes normal underwater idle motion (degrees) for one bone of one arm:
 * - Low-frequency C-infinity traveling lateral S-waves flowing smoothly from shoulder to whip tip
 * - Gentle vertical arch breathing keeping all 8 arms gracefully submerged
 * - Continuous slow tip curl <-> uncurl cycle (tight spiral <-> open sweeping whip)
 * - Subtle flesh roll/twist so suckers turn in and out of view without jitter
 */
/**
 * Subtle ~4s volume-conserving mantle breathing & glide pulse inspired by
 * Normal_movement_of_an_octopus_cd62ddad.mp4 — shared by kraken.js and characterViewer.js.
 */
export function evalOctopusBreathPose(time) {
    const swell = Math.sin(time * 1.56) * 0.78 + Math.cos(time * 0.78) * 0.22;
    return {
        swell,
        scaleXZ: 1.0 + swell * 0.036,
        scaleY: 1.0 - swell * 0.022,
        heaveNorm: Math.sin(time * 1.56 - 0.55) * 0.032,
        pitchDeg: Math.sin(time * 1.56 - 0.35) * 2.1,
        rollDeg: Math.cos(time * 0.78) * 1.4
    };
}

export function evalIdleArmJoint(armIdx, jointIdx, nJoints, time) {
    const pr = ARM_IDLE_PROFILES[armIdx % ARM_IDLE_PROFILES.length];
    const f = nJoints > 1 ? jointIdx / (nJoints - 1) : 0.0;
    const rootEase = 0.14 + 0.86 * smootherstep(0.0, 0.28, f);
    const midBell = Math.exp(-Math.pow((f - 0.50) / 0.32, 2.0));
    const tipEnv = smootherstep(0.32, 0.84, f);
    const flowEnv = (0.30 + 0.70 * Math.pow(f, 0.76)) * rootEase;

    const yawWave1 = Math.sin(time * pr.sYaw - f * 4.0 + pr.p1) * 7.8;
    const yawWave2 = Math.sin(time * (pr.sYaw * 1.38) - f * 5.6 + pr.p2) * 2.6;
    const yawDrift = Math.sin(time * (pr.sCurl * 0.62) + pr.pc) * 3.8 * pr.biasYaw * midBell;
    const yawDeg = (yawWave1 + yawWave2) * flowEnv + yawDrift;

    const archWave = Math.sin(time * pr.sPit - f * 3.8 + pr.p2) * (5.8 * midBell + 2.4 * rootEase);
    const ripple = Math.cos(time * (pr.sPit * 1.42) - f * 5.4 + pr.p1) * 2.0 * flowEnv;
    const curlPhase = 0.5 + 0.5 * Math.sin(time * pr.sCurl - f * 2.0 + pr.pc);
    const curlDeg = (3.5 - curlPhase * (3.5 + pr.curlAmp)) * tipEnv;
    const pitchDeg = archWave + ripple + curlDeg + pr.pitchBias * rootEase;

    const twistDeg = (
        Math.sin(time * pr.sTwi - f * 3.4 + pr.p1 * 1.3) * 6.4 +
        Math.cos(time * (pr.sTwi * 0.58) + pr.pc) * 3.0
    ) * (0.20 + 0.80 * smootherstep(0.08, 0.74, f));

    return { yawDeg, pitchDeg, twistDeg };
}

/**
 * Wide far-offshore figure-8 patrol + smooth C2 dive-and-resurface cycle:
 * - Cruises far beyond the lagoon across 220m x 88m of deep open sea.
 * - Periodically dips its colossal head cleanly beneath the waves (yOffset = -29.2m) to swim underwater,
 *   then breaches smoothly back up to the storm surface.
 */
export function evalKrakenSwimState(homeX, homeZ, baseYawRad, time) {
    const x = homeX + Math.sin(time * 0.055) * 110.0;
    const z = homeZ + Math.sin(time * 0.11) * 44.0;
    const dx = Math.cos(time * 0.055) * 110.0 * 0.055;
    const dz = Math.cos(time * 0.11) * 44.0 * 0.11;
    const travelYaw = Math.atan2(dx, dz);
    // Blend smoothly toward travel direction while cruising offshore so swims look purposeful
    const yawRad = travelYaw * 0.65 + (baseYawRad + Math.sin(time * 0.055) * 0.42) * 0.35;

    const cycleT = ((time % KRAKEN_DIVE_CYCLE_SEC) + KRAKEN_DIVE_CYCLE_SEC) % KRAKEN_DIVE_CYCLE_SEC;
    const diveIn = smootherstep(15.0, 20.0, cycleT);
    const diveOut = smootherstep(28.0, 33.0, cycleT);
    const diveT = clamp01(diveIn * (1.0 - diveOut));
    const yOffset = KRAKEN_DIVE_OFFSET_M * diveT;

    // Gentle nose-down pitch while plunging & nose-up while breaching back out
    const plunging = Math.sin(Math.PI * clamp01((cycleT - 15.0) / 5.0));
    const breaching = Math.sin(Math.PI * clamp01((cycleT - 28.0) / 5.0));
    const divePitchDeg = plunging * 16.0 - breaching * 13.0;

    const rollDeg = Math.cos(time * 0.055) * 4.2 + Math.cos(time * 0.58) * 1.8;
    const pitchDeg = 3.0 + Math.sin(time * 0.72) * 2.0 + divePitchDeg;
    return { x, z, dx, dz, yawRad, yawDeg: (yawRad * 180.0) / Math.PI, rollDeg, pitchDeg, diveT, yOffset };
}

/** Interpolates scaled octopus.glb arm spine point in Kraken-local coordinates (meters). */
export function evalKrakenArmLocal(spec, s, scale = KRAKEN_SCALE) {
    const pts = spec.samples;
    const sc = clamp01(s);
    if (sc <= pts[0].s) return [pts[0].x * scale, pts[0].y * scale, pts[0].z * scale, pts[0].r * scale];
    for (let i = 1; i < pts.length; i++) {
        if (sc <= pts[i].s) {
            const a = pts[i - 1], b = pts[i];
            const t = (sc - a.s) / Math.max(1e-5, b.s - a.s);
            return [
                (a.x + (b.x - a.x) * t) * scale,
                (a.y + (b.y - a.y) * t) * scale,
                (a.z + (b.z - a.z) * t) * scale,
                (a.r + (b.r - a.r) * t) * scale
            ];
        }
    }
    const last = pts[pts.length - 1];
    return [last.x * scale, last.y * scale, last.z * scale, last.r * scale];
}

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
    float ring = smoothstep(0.06, 0.22, r) * (1.0 - smoothstep(0.34, 0.74, r));
    float outerM = ring * smoothstep(0.40, 0.84, swirl * 0.44 + lace * 0.38 + speck * 0.22);
    float alpha = outerM * uOpacity * 0.44;
    if (alpha < 0.015) discard;
    vec3 col = mix(vec3(0.30, 0.38, 0.44), vec3(0.90, 0.96, 1.0), clamp(uLightningFlash * 1.15 + 0.18, 0.0, 1.0));
    gl_FragColor = vec4(col, alpha);
}
`;

const SPLASH_VS = /* glsl */ `
attribute vec3 vertex_position;
attribute vec2 vertex_texCoord0;
attribute vec4 vertex_color;
uniform mat4 matrix_viewProjection;
varying vec2 vUv;
varying vec4 vColor;
void main() {
    vUv = vertex_texCoord0;
    vColor = vertex_color;
    gl_Position = matrix_viewProjection * vec4(vertex_position, 1.0);
}
`;

const SPLASH_FS = /* glsl */ `
precision highp float;
uniform float uLightningFlash;
varying vec2 vUv;
varying vec4 vColor;

float h21s(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
float n2s(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h21s(i), h21s(i + vec2(1, 0)), f.x), mix(h21s(i + vec2(0, 1)), h21s(i + vec2(1, 1)), f.x), f.y);
}
void main() {
    vec2 d = vUv * 2.0 - 1.0;
    float r = length(d);
    if (r > 1.0 || vColor.a < 0.01) discard;
    float isDrip = vColor.g;
    float seed = vColor.b;
    vec3 coolWater = vec3(0.42, 0.52, 0.62);
    vec3 silverFoam = vec3(0.90, 0.95, 0.99);
    float lightMix = clamp(0.38 + uLightningFlash * 0.62, 0.0, 1.0);

    if (isDrip > 0.5) {
        // Razor-thin shimmering falling liquid filament pouring off wet suckers
        float wobble = (n2s(vec2(d.y * 2.5, seed * 13.7)) - 0.5) * 0.24;
        float core = exp(-pow((d.x + wobble) / 0.24, 2.0));
        float bead = smoothstep(0.22, 0.88, n2s(vec2(seed * 7.3, d.y * 5.6))) * 0.58 + 0.42;
        float vFade = smoothstep(-1.0, -0.55, d.y) * smoothstep(1.0, 0.45, d.y);
        float alpha = core * bead * vFade * vColor.a;
        if (alpha < 0.03) discard;
        gl_FragColor = vec4(mix(coolWater, silverFoam, lightMix * 0.85), alpha);
        return;
    }

    // Glistening translucent silver-glass crown ribbon / sparkling droplet
    float streak = n2s(vec2(d.x * 7.5 + seed * 11.3, d.y * 3.1 + vColor.r * 5.7));
    float fine = n2s(vec2(d.x * 16.0 - vColor.r * 8.1, d.y * 9.0 + seed * 4.3));
    float breakup = streak * 0.62 + fine * 0.38;
    float radial = smoothstep(1.0, 0.14, r) * exp(-d.x * d.x * 1.15);
    float edgeHighlight = smoothstep(0.45, 0.90, breakup);
    float mask = radial * smoothstep(0.30, 0.80, breakup);
    if (mask < 0.04) discard;
    vec3 col = mix(coolWater, silverFoam, clamp(lightMix * 0.55 + edgeHighlight * 0.55, 0.0, 1.0));
    gl_FragColor = vec4(col, mask * vColor.a);
}
`;

function createFoamDiscMesh(device, radius = 64.0, rings = 20, sectors = 60) {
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
            pos.push(x, 0.24 + (1.0 - tr) * 0.56, z);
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
    mesh.aabb = new BoundingBox(new Vec3(0, 2, 0), new Vec3(radius + 4, 14, radius + 4));
    return mesh;
}

function createSplashSystem(app, root) {
    const device = app.graphicsDevice;
    const vf = new VertexFormat(device, [
        { semantic: SEMANTIC_POSITION, components: 3, type: TYPE_FLOAT32 },
        { semantic: SEMANTIC_TEXCOORD0, components: 2, type: TYPE_FLOAT32 },
        { semantic: SEMANTIC_COLOR, components: 4, type: TYPE_FLOAT32 }
    ]);
    const strideFloats = 9; // pos3 + uv2 + col4
    const vertsData = new Float32Array(MAX_SPLASH * 6 * strideFloats);
    const vb = new VertexBuffer(device, vf, MAX_SPLASH * 6, { usage: BUFFER_DYNAMIC, data: vertsData });
    const mesh = new Mesh(device);
    mesh.vertexBuffer = vb;
    mesh.primitive[0].type = PRIMITIVE_TRIANGLES;
    mesh.primitive[0].base = 0;
    mesh.primitive[0].count = 0;
    mesh.primitive[0].indexed = false;
    mesh.aabb = new BoundingBox(new Vec3(DEFAULT_KRAKEN_POS[0], 12, DEFAULT_KRAKEN_POS[1]), new Vec3(180, 60, 180));

    const mat = new ShaderMaterial({
        uniqueName: 'KrakenSlamSplash_v4',
        attributes: {
            vertex_position: SEMANTIC_POSITION,
            vertex_texCoord0: SEMANTIC_TEXCOORD0,
            vertex_color: SEMANTIC_COLOR
        },
        vertexGLSL: SPLASH_VS,
        fragmentGLSL: SPLASH_FS
    });
    mat.blendType = BLEND_NORMAL;
    mat.depthTest = true;
    mat.depthWrite = false;
    mat.cull = CULLFACE_NONE;
    mat.setParameter('uLightningFlash', 0.0);

    const mi = new MeshInstance(mesh, mat);
    mi.cull = false;
    mi.drawOrder = 15;
    const ent = new Entity('KrakenSlamSplash');
    ent.addComponent('render', { meshInstances: [mi], castShadows: false, receiveShadows: false });
    // World transparent uses SORTMODE_BACK2FRONT (ignores drawOrder), so draw splash in Immediate
    // strictly after CleanOceanSurface writes wave depth while keeping depthTest against head/waves!
    const immLayer = app.scene.layers.getLayerByName('Immediate');
    if (immLayer) ent.render.layers = [immLayer.id];
    root.addChild(ent);

    const pool = [];
    for (let i = 0; i < MAX_SPLASH; i++) {
        pool.push({
            alive: false, kind: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
            age: 0, life: 1, size: 1, grow: 1, stretch: 2.0, shade: 0.5, seed: 0.5, peakAlpha: 0.42
        });
    }
    let writeIdx = 0;
    const alloc = () => {
        const p = pool[writeIdx];
        writeIdx = (writeIdx + 1) % MAX_SPLASH;
        p.alive = true;
        p.age = 0.0;
        p.shade = 0.1 + Math.random() * 0.85;
        p.seed = Math.random();
        return p;
    };

    const spawn = (wx, wz, sideX, sideZ) => {
        // 1) Graceful radial arching crown ribbons fanning left, right & connecting center crest!
        for (let k = 0; k < 66; k++) {
            const p = alloc();
            p.kind = 0;
            const u = (k / 65) * 2.0 - 1.0; // -1 .. +1
            const tiltRad = (u * 66.0 + (Math.random() - 0.5) * 14.0) * (Math.PI / 180.0);
            const isOuter = Math.abs(u) > 0.25;
            const spd = isOuter ? (15.5 + Math.random() * 11.5) : (11.5 + Math.random() * 8.0);
            const sinT = Math.sin(tiltRad);
            const cosT = Math.cos(tiltRad);
            const perpJit = (Math.random() - 0.5) * 5.2;
            const startR = 0.4 + Math.abs(u) * 2.8 + Math.random() * 1.2;
            p.x = wx + sideX * Math.sign(sinT || 1.0) * startR + (-sideZ) * (Math.random() - 0.5) * 2.2;
            p.y = 0.25 + Math.random() * 1.2;
            p.z = wz + sideZ * Math.sign(sinT || 1.0) * startR + sideX * (Math.random() - 0.5) * 2.2;
            p.vx = sideX * sinT * spd + (-sideZ) * perpJit;
            p.vy = cosT * spd * (isOuter ? 1.24 : 1.08) + 4.0;
            p.vz = sideZ * sinT * spd + sideX * perpJit;
            p.life = 0.78 + Math.random() * 0.46;
            p.size = isOuter ? (0.56 + Math.random() * 0.44) : (0.68 + Math.random() * 0.46);
            p.grow = 0.78 + Math.random() * 0.90;
            p.stretch = isOuter ? (2.65 + Math.random() * 1.15) : (1.95 + Math.random() * 0.70);
            p.peakAlpha = isOuter ? 0.58 : 0.48;
        }
        // 2) Crisp sparkling rim droplets shooting slightly higher/wider around the crown petals
        for (let k = 0; k < 42; k++) {
            const p = alloc();
            p.kind = 0;
            const u = (Math.random() * 2.0 - 1.0);
            const tiltRad = u * 72.0 * (Math.PI / 180.0);
            const spd = 16.5 + Math.random() * 11.5;
            const perpJit = (Math.random() - 0.5) * 6.5;
            p.x = wx + sideX * u * 3.0;
            p.y = 0.8 + Math.random() * 1.8;
            p.z = wz + sideZ * u * 3.0;
            p.vx = sideX * Math.sin(tiltRad) * spd + (-sideZ) * perpJit;
            p.vy = Math.cos(tiltRad) * spd + 4.5;
            p.vz = sideZ * Math.sin(tiltRad) * spd + sideX * perpJit;
            p.life = 0.85 + Math.random() * 0.45;
            p.size = 0.18 + Math.random() * 0.24;
            p.grow = 0.18 + Math.random() * 0.26;
            p.stretch = 1.25 + Math.random() * 0.45;
            p.peakAlpha = 0.62;
        }
        // 3) Low churning base foam skirt grounding the crown cleanly into the dark sea
        for (let k = 0; k < 20; k++) {
            const p = alloc();
            p.kind = 0;
            const ang = (k / 20) * Math.PI * 2.0 + Math.random() * 0.3;
            const rOut = 2.0 + Math.random() * 3.5;
            p.x = wx + Math.cos(ang) * rOut;
            p.y = 0.25 + Math.random() * 0.45;
            p.z = wz + Math.sin(ang) * rOut;
            p.vx = Math.cos(ang) * (5.5 + Math.random() * 4.5);
            p.vy = 2.5 + Math.random() * 3.8;
            p.vz = Math.sin(ang) * (5.5 + Math.random() * 4.5);
            p.life = 0.60 + Math.random() * 0.32;
            p.size = 0.90 + Math.random() * 0.70;
            p.grow = 1.20 + Math.random() * 0.80;
            p.stretch = 1.20;
            p.peakAlpha = 0.32;
        }
    };

    // Razor-thin vertical silver water threads pouring straight down off wet arch & spiral suckers
    const spawnDrip = (wx, wy, wz, count = 2) => {
        if (wy < 1.6) return;
        for (let k = 0; k < count; k++) {
            const p = alloc();
            p.kind = 1;
            p.x = wx + (Math.random() - 0.5) * 0.65;
            p.y = wy - 0.45 - Math.random() * 0.65;
            p.z = wz + (Math.random() - 0.5) * 0.65;
            p.vx = (Math.random() - 0.5) * 0.35;
            p.vy = -5.5 - Math.random() * 3.5;
            p.vz = (Math.random() - 0.5) * 0.35;
            p.life = 0.28 + Math.random() * 0.14;
            p.size = 0.12 + Math.random() * 0.08;
            p.grow = 0.04 + Math.random() * 0.05;
            p.stretch = 7.8 + Math.random() * 3.4;
            p.peakAlpha = 0.58;
        }
    };

    const clear = () => {
        for (let i = 0; i < MAX_SPLASH; i++) pool[i].alive = false;
        mesh.primitive[0].count = 0;
    };

    const camRight = new Vec3();
    const camUp = new Vec3();
    const update = (dt, flash, camEntity) => {
        mat.setParameter('uLightningFlash', flash);
        if (camEntity) {
            camRight.copy(camEntity.right);
            camUp.copy(camEntity.up);
        } else {
            camRight.set(1, 0, 0);
            camUp.set(0, 1, 0);
        }
        let vCount = 0;
        let ptr = 0;
        const corners = [
            [-1, -1, 0, 0], [1, -1, 1, 0], [1, 1, 1, 1],
            [-1, -1, 0, 0], [1, 1, 1, 1], [-1, 1, 0, 1]
        ];
        for (let i = 0; i < MAX_SPLASH; i++) {
            const p = pool[i];
            if (!p.alive) continue;
            p.age += dt;
            if (p.age >= p.life) { p.alive = false; continue; }
            const grav = p.kind === 1 ? 34.0 : SPLASH_GRAVITY;
            p.vy -= grav * dt;
            p.vx *= 1.0 - Math.min(0.4, dt * 0.45);
            p.vz *= 1.0 - Math.min(0.4, dt * 0.45);
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            p.z += p.vz * dt;
            if (p.y < -1.0) { p.alive = false; continue; }

            const t = p.age / p.life;
            const sz = p.size + p.grow * t;
            const fadeIn = p.kind === 1 ? smoothstep(0.0, 0.16, t) : 1.0;
            const alpha = fadeIn * (1.0 - smoothstep(0.28, 1.0, t)) * p.peakAlpha;

            // Drips align strictly vertically; crown ribbons align cleanly along projected velocity!
            let tx = 0.0, ty = 1.0;
            if (p.kind === 0) {
                const vr = p.vx * camRight.x + p.vy * camRight.y + p.vz * camRight.z;
                const vu = p.vx * camUp.x + p.vy * camUp.y + p.vz * camUp.z;
                const vLen = Math.hypot(vr, vu);
                if (vLen > 0.25) {
                    tx = vr / vLen;
                    ty = vu / vLen;
                }
            }
            const nx = -ty;
            const ny = tx;
            const halfW = sz;
            const halfH = sz * p.stretch;
            const isDripFlag = p.kind === 1 ? 1.0 : 0.0;

            for (let c = 0; c < 6; c++) {
                const uOff = corners[c][0] * halfW;
                const vOff = corners[c][1] * halfH;
                const rx = nx * uOff + tx * vOff;
                const ry = ny * uOff + ty * vOff;
                vertsData[ptr++] = p.x + camRight.x * rx + camUp.x * ry;
                vertsData[ptr++] = p.y + camRight.y * rx + camUp.y * ry;
                vertsData[ptr++] = p.z + camRight.z * rx + camUp.z * ry;
                vertsData[ptr++] = corners[c][2];
                vertsData[ptr++] = corners[c][3];
                vertsData[ptr++] = p.shade;
                vertsData[ptr++] = isDripFlag;
                vertsData[ptr++] = p.seed;
                vertsData[ptr++] = alpha;
                vCount++;
            }
        }
        mesh.primitive[0].count = vCount;
        if (vCount > 0) {
            vb.setData(vertsData);
        }
        return vCount;
    };

    return { spawn, spawnDrip, clear, update, getActiveCount: () => mesh.primitive[0].count };
}

function loadOctopusContainer(app, url) {
    return new Promise((resolve, reject) => {
        const asset = new Asset('storm-kraken-octopus', 'container', { url });
        asset.once('load', () => resolve(asset.resource));
        asset.once('error', (err) => reject(new Error(`Failed to load ${url}: ${err}`)));
        app.assets.add(asset);
        app.assets.load(asset);
    });
}

export function createKraken(app, options = {}) {
    const device = app.graphicsDevice;
    const homeX = options.x ?? DEFAULT_KRAKEN_POS[0];
    const homeZ = options.z ?? DEFAULT_KRAKEN_POS[1];
    const baseYawRad = options.yawRad ?? Math.atan2(-98.0 - homeX, -118.0 - homeZ);

    const root = new Entity('StormKraken');
    app.root.addChild(root);

    const modelPivot = new Entity('KrakenModelPivot');
    modelPivot.setLocalPosition(homeX, -30.0, homeZ);
    modelPivot.setLocalScale(KRAKEN_SCALE, KRAKEN_SCALE, KRAKEN_SCALE);
    root.addChild(modelPivot);

    const stormKey = new Entity('KrakenStormKeyLight');
    stormKey.addComponent('light', {
        type: 'omni',
        color: new Color(0.95, 0.88, 0.82),
        intensity: 1.0,
        range: 145,
        castShadows: false
    });
    root.addChild(stormKey);

    const lightningRim = new Entity('KrakenLightningRimLight');
    lightningRim.addComponent('light', {
        type: 'omni',
        color: new Color(0.76, 0.88, 1.0),
        intensity: 0.6,
        range: 175,
        castShadows: false
    });
    root.addChild(lightningRim);

    const foamMat = new ShaderMaterial({
        uniqueName: 'KrakenBaseFoam_v4',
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

    const foamMesh = createFoamDiscMesh(device, 64.0, 20, 60);
    const foamMi = new MeshInstance(foamMesh, foamMat);
    foamMi.cull = false;
    foamMi.drawOrder = 8;
    const foamEntity = new Entity('KrakenBaseFoam');
    foamEntity.addComponent('render', { meshInstances: [foamMi], castShadows: false, receiveShadows: false });
    const foamLayer = app.scene.layers.getLayerByName('World');
    if (foamLayer) foamEntity.render.layers = [foamLayer.id];
    root.addChild(foamEntity);

    const splash = createSplashSystem(app, root);

    let skinMat = null;
    let eyeMat = null;
    let suckerMat = null;
    let armChains = null; // 8 arrays of 6 { entity, parent, qRest }
    let loaded = false;
    let destroyed = false;

    loadOctopusContainer(app, MODEL_URL)
        .then((container) => {
            if (destroyed) return;
            const inst = container.instantiateRenderEntity({
                castShadows: false,
                receiveShadows: false
            });
            modelPivot.addChild(inst);

            // Cache all 8 x 6 real Blender bone entities for smooth procedural wriggling & slamming!
            const chains = [];
            for (let i = 0; i < ARM_SPECS.length; i++) {
                const chain = [];
                for (let j = 0; j < BONES_PER_ARM; j++) {
                    const b = inst.findByName(`Arm_${i}_${j}`);
                    if (!b || !b.parent) break;
                    chain.push({
                        entity: b,
                        parent: b.parent,
                        qRest: b.getLocalRotation().clone()
                    });
                }
                chains.push(chain);
            }
            armChains = chains;

            const renders = inst.findComponents('render');
            for (const r of renders) {
                for (const mi of r.meshInstances) {
                    mi.cull = false;
                    const mat = mi.material;
                    if (!mat) continue;
                    const mName = (mat.name || '').toLowerCase();
                    if (mName.includes('eye')) {
                        mat.gloss = 0.94;
                        mat.specular = new Color(0.95, 0.95, 0.98);
                        if (mat.diffuseMap) mat.emissiveMap = mat.diffuseMap;
                        mat.emissive = new Color(0.95, 0.45, 0.16);
                        mat.emissiveIntensity = 0.50;
                        mat.update();
                        eyeMat = mat;
                    } else if (mName.includes('sucker')) {
                        mat.diffuseVertexColor = true;
                        mat.gloss = 0.42;
                        mat.specular = new Color(0.38, 0.24, 0.18);
                        mat.emissive = new Color(0.09, 0.04, 0.02);
                        mat.emissiveIntensity = 0.08;
                        mat.update();
                        suckerMat = mat;
                    } else {
                        mat.diffuse = new Color(0.94, 0.84, 0.76);
                        mat.gloss = 0.36;
                        mat.bumpiness = 0.85;
                        mat.useMetalness = true;
                        mat.metalness = 0.04;
                        if (mat.diffuseMap) mat.emissiveMap = mat.diffuseMap;
                        mat.emissive = new Color(0.96, 0.72, 0.54);
                        mat.emissiveIntensity = 0.03;
                        mat.update();
                        skinMat = mat;
                    }
                }
            }
            loaded = true;
        })
        .catch((err) => {
            console.error('[kraken] Failed to load octopus.glb:', err);
        });

    // Periodic enraged slam state: alternate wide side arms [2, 3, 4, 5] so splashes never cover the eyes!
    const slamSlots = [
        { armIdx: 2, elapsed: -1.0, nextAt: 1.8, splashed: false, dripAccum: 0.0 },
        { armIdx: 3, elapsed: -1.0, nextAt: 6.2, splashed: false, dripAccum: 0.0 }
    ];
    const slamCandidates = [2, 3, 4, 5];
    let lastTime = -1.0;
    let curX = homeX;
    let curZ = homeZ;
    let curYawRad = baseYawRad;
    let activeY = -30.0;
    let activeDiveT = 0.0;
    let activeStorm = 0.0;

    // Preallocated critically damped 2nd-order angular spring state (8 x 14 bones, zero GC)
    // so every joint exhibits continuous position, velocity, AND acceleration with hydrodynamic lag!
    const SPRING_COUNT = ARM_SPECS.length * BONES_PER_ARM;
    const sprYaw = new Float32Array(SPRING_COUNT);
    const sprYawV = new Float32Array(SPRING_COUNT);
    const sprPit = new Float32Array(SPRING_COUNT);
    const sprPitV = new Float32Array(SPRING_COUNT);
    const sprTwi = new Float32Array(SPRING_COUNT);
    const sprTwiV = new Float32Array(SPRING_COUNT);
    let springsInitialized = false;

    const stepCritSpring = (cur, vel, target, omega, dt) => {
        const exp = Math.exp(-omega * dt);
        const diff = cur - target;
        const temp = (vel + omega * diff) * dt;
        const nextVel = (vel - omega * temp) * exp;
        const nextPos = target + (diff + temp) * exp;
        return [nextPos, nextVel];
    };

    // Reusable scratch objects (zero per-frame allocations!)
    const tmpLiftLocal = new Vec3();
    const tmpDirLocal = new Vec3();
    const tmpLiftWorld = new Vec3();
    const tmpYawWorld = new Vec3();
    const tmpSideWorld = new Vec3();
    const qYaw = new Quat();
    const qLift = new Quat();
    const qTwist = new Quat();
    const qDelta = new Quat();
    const qTmp = new Quat();
    const qOut = new Quat();
    const qParent = new Quat();
    const qParentInv = new Quat();
    const qLocal = new Quat();

    const triggerSlam = (armIdx = 2, startElapsed = 0.0) => {
        slamSlots[0].armIdx = armIdx;
        slamSlots[0].elapsed = startElapsed;
        slamSlots[0].splashed = false;
        slamSlots[0].dripAccum = 0.0;
        slamSlots[0].nextAt = lastTime + 4.8;
    };

    const colHits = [];
    const getObstaclesNear = (px, pz) => {
        colHits.length = 0;
        if (!root.enabled || activeStorm <= 0.08) return colHits;
        if (Math.hypot(px - curX, pz - curZ) > 78.0) return colHits;
        const cy = Math.cos(curYawRad), sy = Math.sin(curYawRad);
        // Giant emergent head & oral hub colliders tracking live swimming pose
        colHits.push({ x: curX, z: curZ, r: 9.8, minY: -24.0, maxY: activeY + 26.0, noTopStand: true });
        const mx = curX + (-12.5) * sy;
        const mz = curZ + (-12.5) * cy;
        colHits.push({ x: mx, z: mz, r: 11.4, minY: -24.0, maxY: activeY + 27.0, noTopStand: true });

        if (armChains && armChains.length === 8) {
            for (let i = 0; i < armChains.length; i++) {
                const chain = armChains[i];
                for (const j of [2, 6, 10, 13]) {
                    const b = chain[j];
                    if (!b) continue;
                    const wp = b.entity.getPosition();
                    if (Math.abs(wp.x - px) > 10.5 || Math.abs(wp.z - pz) > 10.5) continue;
                    const f = j / Math.max(1, chain.length - 1);
                    const rad = Math.max(0.85, (1.18 * (1.0 - f * 0.82)) * KRAKEN_SCALE * 0.70);
                    colHits.push({ x: wp.x, z: wp.z, r: rad, minY: wp.y - rad - 1.5, maxY: wp.y + rad + 0.8, noTopStand: true });
                }
            }
        }
        return colHits;
    };

    root.enabled = false;

    return {
        entity: root,
        armCount: ARM_SPECS.length,
        position: [homeX, homeZ],
        get currentPosition() { return [curX, curZ]; },
        get currentDepth() { return activeY; },
        get diveBlend() { return activeDiveT; },
        headingYaw: baseYawRad,
        isLoaded: () => loaded,
        getBoneCount: () => (armChains ? armChains.reduce((acc, c) => acc + c.length, 0) : 0),
        getSplashVertCount: () => splash.getActiveCount(),
        clearSplash: () => splash.clear(),
        triggerSlam,
        getObstaclesNear,
        update(stormIntensity, time, lightningFlash = 0.0, _strikeDir = [0.25, 0.65, -0.72], _sunDir = [0.3, 0.2, 0.8], uwBlend = 0.0) {
            const rawDt = lastTime < 0.0 ? 0.016 : (time - lastTime);
            const dt = rawDt <= 0.0 ? 0.0 : Math.min(0.05, rawDt);
            lastTime = time;

            // Keep Kraken rendered even when the player dives underwater so both can meet beneath the waves!
            const visible = stormIntensity > 0.08;
            root.enabled = visible;
            activeStorm = stormIntensity;
            if (!visible) return;

            const riseT = smoothstep(0.10, 0.72, stormIntensity);
            const heave = Math.sin(time * 0.95) * 0.68 + Math.cos(time * 1.55) * 0.28;

            const swim = evalKrakenSwimState(homeX, homeZ, baseYawRad, time);
            curX = swim.x;
            curZ = swim.z;
            curYawRad = swim.yawRad;
            activeDiveT = swim.diveT;
            const surfaceFactor = 1.0 - smootherstep(0.16, 0.58, activeDiveT);

            // Surface cruise keeps head & eyes above foaming storm waves (activeY ~ -0.6m);
            // Dive phase plunges cleanly underwater (yOffset ~ -29.2m) so the entire octopus swims below sea level!
            activeY = -30.0 + riseT * (29.4 + swim.yOffset) + heave * riseT * (0.45 + 0.55 * surfaceFactor);

            const breath = evalOctopusBreathPose(time);
            const sx = KRAKEN_SCALE * breath.scaleXZ;
            const syS = KRAKEN_SCALE * breath.scaleY;

            modelPivot.setLocalPosition(curX, activeY + breath.heaveNorm * KRAKEN_SCALE * 2.2 * riseT, curZ);
            modelPivot.setLocalEulerAngles(swim.pitchDeg + breath.pitchDeg * riseT, swim.yawDeg, swim.rollDeg + breath.rollDeg * riseT);
            modelPivot.setLocalScale(sx, syS, sx);

            // Advance periodic enraged slam slots only while near the ocean surface
            for (const slot of slamSlots) {
                if (slot.elapsed >= 0.0) {
                    slot.elapsed += dt;
                    if (slot.elapsed >= SLAM_DURATION) {
                        slot.elapsed = -1.0;
                        slot.splashed = false;
                        slot.nextAt = time + 4.8 + Math.random() * 2.8;
                    }
                } else if (riseT > 0.85 && activeDiveT < 0.12 && time >= slot.nextAt) {
                    const pick = slamCandidates[Math.floor(Math.random() * slamCandidates.length)];
                    const other = slamSlots[0] === slot ? slamSlots[1] : slamSlots[0];
                    slot.armIdx = (other.elapsed >= 0.0 && other.armIdx === pick)
                        ? slamCandidates[(slamCandidates.indexOf(pick) + 1) % slamCandidates.length]
                        : pick;
                    slot.elapsed = 0.0;
                    slot.splashed = false;
                    slot.dripAccum = 0.0;
                }
            }

            // Animate all 8 rigged bone chains: continuous underwater wriggle + angry sky-high slams!
            if (armChains) {
                const modelRot = modelPivot.getRotation();
                modelRot.transformVector(Vec3.UP, tmpYawWorld);
                tmpYawWorld.normalize();

                for (let i = 0; i < armChains.length; i++) {
                    const chain = armChains[i];
                    const sp = ARM_SPECS[i];
                    tmpDirLocal.set(sp.dir[0], 0.0, sp.dir[2]).normalize();
                    tmpLiftLocal.set(-tmpDirLocal.z, 0.0, tmpDirLocal.x);
                    modelRot.transformVector(tmpLiftLocal, tmpLiftWorld);
                    tmpLiftWorld.normalize();

                    let activeSlot = null;
                    for (const s of slamSlots) {
                        if (s.elapsed >= 0.0 && s.armIdx === i) { activeSlot = s; break; }
                    }
                    const idleBlend = activeSlot
                        ? 1.0 - smootherstep(0.0, 0.62, activeSlot.elapsed) * (1.0 - smootherstep(SLAM_DURATION - 0.80, SLAM_DURATION, activeSlot.elapsed))
                        : 1.0;

                    if (chain.length > 0) {
                        // Read Root world rotation ONCE per arm and propagate quaternions purely in JS
                        // (eliminates 104 redundant world-transform dirty flushes inside the 112-bone loop!).
                        qParent.copy(chain[0].parent.getRotation()).normalize();
                        modelRot.transformVector(tmpDirLocal, tmpSideWorld);
                    }

                    const armBaseIdx = i * BONES_PER_ARM;
                    for (let j = 0; j < chain.length; j++) {
                        const b = chain[j];
                        const idle = evalIdleArmJoint(i, j, chain.length, time);
                        const slamPitch = activeSlot ? evalSlamJointDeg(activeSlot.elapsed, j, chain.length) : 0.0;
                        // Keep subtle lateral life during slams while smoothly handing vertical arch/coil to evalSlamJointDeg
                        const tgtYaw = idle.yawDeg * (0.28 + 0.72 * idleBlend);
                        const tgtPit = idle.pitchDeg * idleBlend + slamPitch;
                        const tgtTwi = idle.twistDeg * (0.35 + 0.65 * idleBlend);

                        // Critically damped hydrodynamic spring per bone: heavy base leads, whip tips glide behind!
                        const sIdx = armBaseIdx + j;
                        const f = chain.length > 1 ? j / (chain.length - 1) : 0.0;
                        const omega = activeSlot ? (16.5 - f * 5.2) : (12.8 - f * 4.8);
                        let yawAmt, pitchAmt, twistAmt;
                        if (!springsInitialized) {
                            sprYaw[sIdx] = yawAmt = tgtYaw; sprYawV[sIdx] = 0.0;
                            sprPit[sIdx] = pitchAmt = tgtPit; sprPitV[sIdx] = 0.0;
                            sprTwi[sIdx] = twistAmt = tgtTwi; sprTwiV[sIdx] = 0.0;
                        } else if (dt > 0.0) {
                            [sprYaw[sIdx], sprYawV[sIdx]] = stepCritSpring(sprYaw[sIdx], sprYawV[sIdx], tgtYaw, omega, dt);
                            [sprPit[sIdx], sprPitV[sIdx]] = stepCritSpring(sprPit[sIdx], sprPitV[sIdx], tgtPit, omega, dt);
                            [sprTwi[sIdx], sprTwiV[sIdx]] = stepCritSpring(sprTwi[sIdx], sprTwiV[sIdx], tgtTwi, omega, dt);
                            yawAmt = sprYaw[sIdx];
                            pitchAmt = sprPit[sIdx];
                            twistAmt = sprTwi[sIdx];
                        } else {
                            yawAmt = sprYaw[sIdx];
                            pitchAmt = sprPit[sIdx];
                            twistAmt = sprTwi[sIdx];
                        }

                        qYaw.setFromAxisAngle(tmpYawWorld, yawAmt);
                        qLift.setFromAxisAngle(tmpLiftWorld, pitchAmt);
                        qTwist.setFromAxisAngle(tmpSideWorld, twistAmt);
                        qDelta.mul2(qLift, qYaw);
                        qDelta.mul(qTwist);
                        qTmp.mul2(qParent, b.qRest);
                        qOut.mul2(qDelta, qTmp).normalize();
                        qParentInv.copy(qParent).invert();
                        qLocal.mul2(qParentInv, qOut).normalize();
                        b.entity.setLocalRotation(qLocal);
                        qParent.copy(qOut);
                    }

                    // Pour razor-thin silver water curtains straight off the rising soaring arm (0.45-2.00s)
                    if (activeSlot && activeSlot.elapsed >= 0.45 && activeSlot.elapsed <= 2.00) {
                        activeSlot.dripAccum += dt;
                        while (activeSlot.dripAccum >= 0.045) {
                            activeSlot.dripAccum -= 0.045;
                            for (const dj of [5, 7, 9, 11]) {
                                const de = chain[Math.min(dj, chain.length - 1)]?.entity;
                                if (de) {
                                    const dp = de.getPosition();
                                    splash.spawnDrip(dp.x, dp.y, dp.z, dj === 11 ? 3 : 2);
                                }
                            }
                        }
                    }

                    // Trigger glistening radial silver crown splash right where the whipping arm crashes into the sea (~2.68s)!
                    if (surfaceFactor > 0.45 && activeSlot && !activeSlot.splashed && activeSlot.elapsed >= 2.68) {
                        activeSlot.splashed = true;
                        let hitX = null;
                        let hitZ = null;
                        for (let cj = 2; cj < chain.length - 1; cj++) {
                            const pA = chain[cj].entity.getPosition();
                            const pB = chain[cj + 1].entity.getPosition();
                            if (pA.y >= 0.0 && pB.y <= 0.0) {
                                const frac = pA.y / Math.max(0.001, pA.y - pB.y);
                                hitX = pA.x + (pB.x - pA.x) * frac;
                                hitZ = pA.z + (pB.z - pA.z) * frac;
                                break;
                            }
                        }
                        if (hitX === null) {
                            const tipEntity = chain[Math.min(9, chain.length - 1)]?.entity;
                            if (tipEntity) {
                                const tp = tipEntity.getPosition();
                                hitX = tp.x;
                                hitZ = tp.z;
                            }
                        }
                        if (hitX !== null) {
                            modelRot.transformVector(tmpDirLocal, tmpSideWorld);
                            const sLen = Math.hypot(tmpSideWorld.x, tmpSideWorld.z) || 1.0;
                            splash.spawn(hitX, hitZ, tmpSideWorld.x / sLen, tmpSideWorld.z / sLen);
                        }
                    }
                }
                springsInitialized = true;
            }

            const flash = clamp01(lightningFlash);
            stormKey.setLocalPosition(curX + Math.sin(curYawRad) * 34.0 + Math.cos(curYawRad) * 18.0, 26.0, curZ + Math.cos(curYawRad) * 34.0 - Math.sin(curYawRad) * 18.0);
            lightningRim.setLocalPosition(curX - Math.sin(curYawRad) * 28.0 - Math.cos(curYawRad) * 24.0, 34.0, curZ - Math.cos(curYawRad) * 28.0 + Math.sin(curYawRad) * 24.0);
            stormKey.light.intensity = (0.90 + flash * 3.0) * riseT * (1.0 - uwBlend);
            lightningRim.light.intensity = (0.60 + flash * 5.2) * riseT * (1.0 - uwBlend);
            if (skinMat) skinMat.emissiveIntensity = (0.04 + flash * 0.28) * (1.0 - uwBlend);
            if (eyeMat) eyeMat.emissiveIntensity = (0.48 + flash * 0.90) * (1.0 - uwBlend);
            if (suckerMat) suckerMat.emissiveIntensity = (0.10 + flash * 0.40) * (1.0 - uwBlend);

            foamMat.setParameter('uKrakenPos', [curX, 0.0, curZ]);
            foamMat.setParameter('uTime', time);
            foamMat.setParameter('uOpacity', riseT * surfaceFactor * (1.0 - uwBlend));
            foamMat.setParameter('uLightningFlash', flash);

            const camEnt = app.systems?.camera?.cameras?.[0]?.entity ?? app.root.findByName('Camera');
            if (surfaceFactor > 0.05 || splash.getActiveCount() > 0) {
                splash.update(dt, flash, camEnt);
            }
        },
        destroy() {
            destroyed = true;
            root.destroy();
        }
    };
}
