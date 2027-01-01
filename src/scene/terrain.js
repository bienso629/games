import { getCachedAssetFile } from './assetCache.js';
import {
    Asset,
    Entity,
    Mesh,
    MeshInstance,
    ShaderMaterial,
    SEMANTIC_POSITION,
    SEMANTIC_NORMAL,
    CULLFACE_BACK,
    ADDRESS_REPEAT,
    FILTER_LINEAR_MIPMAP_LINEAR,
    FILTER_LINEAR,
    BoundingBox,
    Vec3
} from 'playcanvas';

/**
 * Deterministic analytical coastal heightfield.
 * Shared verbatim in math with COAST_HEIGHT_GLSL in src/ocean/shaders.js so
 * beach waves, seabed, and rock placements agree cleanly.
 */

function fract(x) {
    return x - Math.floor(x);
}

function smoothstep(edge0, edge1, x) {
    const t = Math.max(0.0, Math.min(1.0, (x - edge0) / (edge1 - edge0)));
    return t * t * (3.0 - 2.0 * t);
}

function coastalHash(ix, iy) {
    return fract(Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453123);
}

function coastalNoise(px, py) {
    const ix = Math.floor(px);
    const iy = Math.floor(py);
    let fx = px - ix;
    let fy = py - iy;
    fx = fx * fx * (3.0 - 2.0 * fx);
    fy = fy * fy * (3.0 - 2.0 * fy);

    const a = coastalHash(ix, iy);
    const b = coastalHash(ix + 1.0, iy);
    const c = coastalHash(ix, iy + 1.0);
    const d = coastalHash(ix + 1.0, iy + 1.0);

    const ab = a + (b - a) * fx;
    const cd = c + (d - c) * fx;
    return ab + (cd - ab) * fy;
}

function coastalFbm(x, y) {
    let v = 0.0;
    let amp = 0.5;
    let px = x;
    let py = y;
    for (let i = 0; i < 4; i++) {
        v += amp * coastalNoise(px, py);
        const nx = 0.80 * px + 0.60 * py;
        const ny = -0.60 * px + 0.80 * py;
        px = nx * 2.03 + 11.3;
        py = ny * 2.03 + 7.1;
        amp *= 0.5;
    }
    return v;
}

export function sampleCoastHeight(x, z) {
    const base = -17.0;

    // Massive gently sloping crescent sandbar cay centered around (-110, 108).
    // Ultra-broad shallow turquoise apron + long 60-75m sweeping beaches + soft ~5.8m dunes.
    const cx = x + 110.0;
    const cz = z - 108.0;
    const u = cx * 0.96 + cz * 0.28;
    const vBase = -cx * 0.28 + cz * 0.96;
    const bend = -0.0012 * u * u + 16.0 * Math.sin(u * 0.0085 + 0.35);
    const v = vBase - bend;

    const lenNorm = u / 245.0;
    const widthScale = Math.max(32.0, 118.0 * Math.exp(-lenNorm * lenNorm * 0.55) + 26.0);
    const d = Math.hypot(lenNorm, v / widthScale);

    const apron = 16.4 * Math.exp(-d * d * 0.54);
    const broadBeach = 2.6 * Math.exp(-d * d * 1.15);
    const duneSpine = 2.9 * Math.exp(-Math.pow((v - 14.0) / 36.0, 2) - Math.pow((u + 35.0) / 128.0, 2));
    const secondaryDune = 2.1 * Math.exp(-Math.pow((v + 12.0) / 28.0, 2) - Math.pow((u - 78.0) / 92.0, 2));
    const eastSpit = 11.4 * Math.exp(-Math.pow((u - 245.0) / 88.0, 2) - Math.pow((v + 8.0) / 28.0, 2));
    const westSpit = 10.2 * Math.exp(-Math.pow((u + 240.0) / 76.0, 2) - Math.pow((v - 12.0) / 26.0, 2));

    let sandRaw = base + apron + broadBeach + duneSpine + secondaryDune + eastSpit + westSpit;

    // Long gently sloping foreshore & shallow sandy surf shelf (~105m wide from waterline out to -4m)
    // so large wind-driven swells shoal and break far offshore before rushing up the broad beach.
    const surfSpan = Math.exp(-Math.pow((u + 30.0) / 195.0, 2));
    const shelfTarget = 1.15 - 0.032 * (-(v + 42.0));
    const shelfFade = smoothstep(-290.0, -135.0, v) * smoothstep(20.0, -80.0, v) * surfSpan;
    sandRaw += Math.max(0.0, shelfTarget - sandRaw) * shelfFade * 0.90;

    const sandDetail = (coastalFbm(x * 0.011, z * 0.013) - 0.48) * 2.1 * smoothstep(-3.0, 1.5, sandRaw)
                     + (1.0 - Math.abs(coastalFbm(x * 0.025 + 1.9, z * 0.028 - 0.8) * 2.0 - 1.0) - 0.5) * 0.85 * smoothstep(1.0, 4.5, sandRaw);

    // Colossal ABYSSAL rocky reef canyon & ridge system centered at (390, -78),
    // plunging down to -46m..-66m with sweeping deep ocean trenches and towering submerged walls.
    const rfx = (x - 390.0) / 176.0;
    const rfz = (z + 78.0) / 158.0;
    const rf2 = rfx * rfx + rfz * rfz;
    const reefWarp = (coastalFbm(x * 0.017 + 3.1, z * 0.017 - 2.4) - 0.5) * 0.45;
    let reefShelf = 2.8 * Math.exp(-Math.max(0.0, rf2 + reefWarp * 0.24) * (0.62 + 0.30 * rf2));
    // Carve extreme abyssal canyon troughs plunging past -58m..-68m beneath the colossal ridges
    const gorgeA = Math.exp(-Math.pow((x - (358.0 + Math.sin(z * 0.036) * 14.0)) / 12.0, 2));
    const gorgeB = Math.exp(-Math.pow((z - (-78.0 + Math.cos(x * 0.032) * 12.0)) / 11.5, 2));
    const gorgeC = Math.exp(-Math.pow((x - (432.0 - Math.sin(z * 0.042) * 12.0)) / 11.0, 2));
    reefShelf -= Math.max(gorgeA, gorgeB, gorgeC) * 14.5 * smoothstep(2.0, 0.16, rf2);
    // Deepen entire reef basin far into the deep ocean (-46m..-66m) while keeping western channel < -12m
    const abyssPocket = smoothstep(248.0, 340.0, x) * smoothstep(2.05, 0.14, rf2) * 32.0;
    reefShelf = reefShelf - abyssPocket;

    // Undulating deep seabed highs & lows (crisp rolling mounds, ridges, and sunken valleys visible within dive sightline)
    // keeping shore, lagoon, rocky reef shoal, and ±640m abyssal skirt boundary completely clean and seamless.
    const outerBorderFade = 1.0 - smoothstep(420.0, 505.0, Math.hypot(x - 10.0, z - 40.0));
    const reefProtect = 1.0 - smoothstep(0.25, 2.2, reefShelf);
    const seabedMask = (1.0 - smoothstep(-12.0, -7.2, sandRaw)) * reefProtect * outerBorderFade;
    const sbWarp = coastalFbm(x * 0.012, z * 0.013);
    const macroBasin = (coastalFbm(x * 0.016 + 5.7, z * 0.017 - 3.2) - 0.56) * 8.4;
    const ridgeWave = Math.sin(x * 0.036 + z * 0.024 + 2.4 * sbWarp - 3.9) * 2.4;
    const medDunes = (coastalFbm(x * 0.056 - 2.1, z * 0.052 + 4.8) - 0.52) * 5.2;
    const rawRelief = macroBasin + ridgeWave + medDunes;
    const seabedRelief = (rawRelief - Math.max(0.0, rawRelief - 2.0) * 0.72) * seabedMask;

    const outerDrop = smoothstep(495.0, 640.0, Math.hypot(x - 10.0, z - 40.0)) * 16.0;
    return sandRaw + sandDetail + seabedRelief + reefShelf - outerDrop;
}

export const TERRAIN_RES = 280;
export const TERRAIN_SPAN = 1280.0;

/**
 * Exact barycentric elevation matching the rendered CoastalTerrain triangle grid
 * so grounded characters and contact shadows never float above convex ridges.
 */
export function sampleCoastMeshHeight(x, z) {
    const half = TERRAIN_SPAN * 0.5;
    const step = TERRAIN_SPAN / TERRAIN_RES;
    const gx = Math.max(0.0, Math.min(TERRAIN_RES - 1e-6, (x + half) / step));
    const gz = Math.max(0.0, Math.min(TERRAIN_RES - 1e-6, (z + half) / step));
    const ix = Math.floor(gx);
    const iz = Math.floor(gz);
    const fx = gx - ix;
    const fz = gz - iz;

    const x0 = -half + ix * step;
    const z0 = -half + iz * step;
    if (fx + fz <= 1.0) {
        const ha = sampleCoastHeight(x0, z0);
        const hb = sampleCoastHeight(x0 + step, z0);
        const hc = sampleCoastHeight(x0, z0 + step);
        return ha + (hb - ha) * fx + (hc - ha) * fz;
    }
    const hb = sampleCoastHeight(x0 + step, z0);
    const hc = sampleCoastHeight(x0, z0 + step);
    const hd = sampleCoastHeight(x0 + step, z0 + step);
    return hd + (hc - hd) * (1.0 - fx) + (hb - hd) * (1.0 - fz);
}

/**
 * Exact upward-facing triangle normal matching the rendered CoastalTerrain mesh.
 */
export function sampleCoastMeshNormal(x, z) {
    const half = TERRAIN_SPAN * 0.5;
    const step = TERRAIN_SPAN / TERRAIN_RES;
    const gx = Math.max(0.0, Math.min(TERRAIN_RES - 1e-6, (x + half) / step));
    const gz = Math.max(0.0, Math.min(TERRAIN_RES - 1e-6, (z + half) / step));
    const ix = Math.floor(gx);
    const iz = Math.floor(gz);
    const fx = gx - ix;
    const fz = gz - iz;

    const x0 = -half + ix * step;
    const z0 = -half + iz * step;
    let dHx;
    let dHz;
    if (fx + fz <= 1.0) {
        const ha = sampleCoastHeight(x0, z0);
        dHx = (sampleCoastHeight(x0 + step, z0) - ha) / step;
        dHz = (sampleCoastHeight(x0, z0 + step) - ha) / step;
    } else {
        const hd = sampleCoastHeight(x0 + step, z0 + step);
        dHx = (hd - sampleCoastHeight(x0, z0 + step)) / step;
        dHz = (hd - sampleCoastHeight(x0 + step, z0)) / step;
    }
    const inv = 1.0 / Math.sqrt(dHx * dHx + 1.0 + dHz * dHz);
    return [-dHx * inv, inv, -dHz * inv];
}

export function sampleCoastNormal(x, z, eps = 0.5) {
    const hL = sampleCoastHeight(x - eps, z);
    const hR = sampleCoastHeight(x + eps, z);
    const hD = sampleCoastHeight(x, z - eps);
    const hU = sampleCoastHeight(x, z + eps);
    const nx = hL - hR;
    const ny = 2.0 * eps;
    const nz = hD - hU;
    const inv = 1.0 / Math.sqrt(nx * nx + ny * ny + nz * nz);
    return [nx * inv, ny * inv, nz * inv];
}

const TERRAIN_VS = /* glsl */ `
attribute vec3 vertex_position;
attribute vec3 vertex_normal;

uniform mat4 matrix_view;
uniform mat4 matrix_viewProjection;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
#ifdef PREPASS_PASS
varying float vLinearDepth;
#endif

void main() {
    vWorldPos = vertex_position;
    vWorldNormal = normalize(vertex_normal);
    #ifdef PREPASS_PASS
    vLinearDepth = -(matrix_view * vec4(vertex_position, 1.0)).z;
    #endif
    gl_Position = matrix_viewProjection * vec4(vertex_position, 1.0);
}
`;

// World-space triplanar PBR blending of the three CC0 Poly Haven 2K texture sets:
//   coast_sand_01, coast_land_rocks_01, rock_face_03
const TERRAIN_FS = /* glsl */ `
precision highp float;

#ifdef PREPASS_PASS
#include "floatAsUintPS"
varying float vLinearDepth;
#endif

uniform sampler2D uSandDiff;
uniform sampler2D uSandNorm;
uniform sampler2D uLandDiff;
uniform sampler2D uLandNorm;
uniform sampler2D uRockDiff;
uniform sampler2D uRockNorm;
uniform sampler2D uRockArm;
uniform sampler2D uSkyViewLut;

uniform vec3 view_position;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunIntensity;
uniform float uHaze;
uniform float uSeaLevel;
uniform float uUnderwaterBlend;
uniform float uUwDepth;
uniform float uStorm;
uniform float uLightningFlash;
uniform float uTime;
uniform vec4 uPalmShadow0;
uniform vec4 uPalmShadow1;
uniform vec4 uPalmShadow2;
uniform vec4 uPalmShadow3;
uniform vec4 uPalmShadow4;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;

const float PI = 3.14159265359;

float sandHash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float sandNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
        mix(sandHash(i), sandHash(i + vec2(1.0, 0.0)), f.x),
        mix(sandHash(i + vec2(0.0, 1.0)), sandHash(i + vec2(1.0, 1.0)), f.x),
        f.y
    );
}

// Soft grounded root-mound contact AO at each palm base (real trunk/frond shadows come from PalmProjectedShadows).
float palmShadowFactor(vec2 xz, vec4 palm, vec3 L) {
    if (palm.z <= 0.1) return 1.0;
    float d = length(xz - palm.xy);
    float contactAo = smoothstep(0.28, 2.25, d);
    return mix(0.46, 1.0, contactAo);
}

vec3 toLinear(vec3 srgb) {
    return pow(max(srgb, vec3(0.0)), vec3(2.2));
}

vec3 sampleSkyAmb(vec3 dir) {
    vec3 d = normalize(dir);
    float az = atan(d.z, d.x);
    float u = fract(az / (2.0 * PI) + 0.5);
    float elev = asin(clamp(d.y, -1.0, 1.0));
    float signE = elev >= 0.0 ? 1.0 : -1.0;
    float v = 0.5 + 0.5 * signE * sqrt(abs(elev) / (0.5 * PI));
    return texture2D(uSkyViewLut, vec2(u, clamp(v, 0.002, 0.998))).rgb;
}

// Dual-scale rotated triplanar sampling breaks up visible UV tiling on sand & cliffs.
vec3 sampleTriplanarDual(sampler2D tex, vec3 p, vec3 blend, float scaleA, float scaleB, float mixFac) {
    vec2 rotXZ = mat2(0.80, -0.60, 0.60, 0.80) * p.xz;
    vec3 a = texture2D(tex, p.zy * scaleA).rgb * blend.x
           + texture2D(tex, p.xz * scaleA).rgb * blend.y
           + texture2D(tex, p.xy * scaleA).rgb * blend.z;
    vec3 b = texture2D(tex, p.zy * scaleB + 0.37).rgb * blend.x
           + texture2D(tex, rotXZ * scaleB + 0.21).rgb * blend.y
           + texture2D(tex, p.xy * scaleB + 0.53).rgb * blend.z;
    return mix(a, b, mixFac);
}

vec3 unpackNormalTriplanar(sampler2D tex, vec3 p, vec3 geomN, vec3 blend, float scale, float strength) {
    vec3 nx = texture2D(tex, p.zy * scale).rgb * 2.0 - 1.0;
    vec3 ny = texture2D(tex, p.xz * scale).rgb * 2.0 - 1.0;
    vec3 nz = texture2D(tex, p.xy * scale).rgb * 2.0 - 1.0;

    vec3 rx = vec3(0.0, nx.y, nx.x) * blend.x;
    vec3 ry = vec3(ny.x, 0.0, ny.y) * blend.y;
    vec3 rz = vec3(nz.x, nz.y, 0.0) * blend.z;
    return normalize(geomN + (rx + ry + rz) * strength);
}

void main() {
    #ifdef PREPASS_PASS
    gl_FragColor = float2vec4(vLinearDepth);
    return;
    #endif

    vec3 geomN = normalize(vWorldNormal);
    vec3 blend = pow(abs(geomN), vec3(4.0));
    blend /= max(blend.x + blend.y + blend.z, 1e-4);

    float h = vWorldPos.y - uSeaLevel;
    float slope = 1.0 - clamp(geomN.y, 0.0, 1.0);
    float tileBreak = sandNoise(vWorldPos.xz * 0.045);
    float macroPatch = sandNoise(vWorldPos.xz * 0.018 + vec2(4.2, -3.1));

    // Warm golden-ivory coral sand preserving crisp Poly Haven ripple & grain detail.
    vec3 sandFine = toLinear(sampleTriplanarDual(uSandDiff, vWorldPos, blend, 0.36, 0.13, tileBreak));
    vec3 sandWide = toLinear(sampleTriplanarDual(uSandDiff, vWorldPos, blend, 0.042, 0.018, macroPatch));
    vec3 sandTex = mix(sandFine, sandWide, 0.28) * 1.48;

    vec3 bleached = vec3(0.92, 0.80, 0.58);
    vec3 warmGold = vec3(0.79, 0.62, 0.39);
    vec3 lagoonBed = vec3(0.92, 0.87, 0.74);
    vec3 duneTone = mix(warmGold, bleached, smoothstep(0.6, 4.4, h) * 0.65 + macroPatch * 0.35);
    vec3 sandCol = mix(sandTex, duneTone, 0.24);
    // Keep underwater shelf sand luminous so turquoise lagoon pops brilliantly.
    sandCol = mix(sandCol, mix(sandTex, lagoonBed, 0.38), 1.0 - smoothstep(-1.4, 0.3, h));

    // Distant rocky reef shoal material blend (far across deep ocean channel from sandbar cay).
    vec3 rockRaw = toLinear(sampleTriplanarDual(uRockDiff, vWorldPos, blend, 0.14, 0.055, tileBreak));
    float reefZone = smoothstep(235.0, 295.0, vWorldPos.x) * smoothstep(20.0, -35.0, vWorldPos.z);
    // Subtle seabed ridge/slope sediment variation so undulating deep underwater mounds & valleys read clearly.
    float deepFloorMask = 1.0 - smoothstep(-10.2, -6.8, h);
    float deepSlopeSed = smoothstep(0.04, 0.24, slope) * deepFloorMask * (1.0 - reefZone);
    vec3 deepSediment = mix(rockRaw * vec3(0.68, 0.72, 0.66), vec3(0.18, 0.24, 0.19), 0.42);
    vec3 albedo = mix(sandCol, deepSediment, deepSlopeSed * 0.72);
    float crestBright = smoothstep(-17.5, -10.5, h) * deepFloorMask * (1.0 - reefZone);
    albedo *= 0.86 + crestBright * 0.34;
    albedo = mix(albedo, mix(rockRaw, vec3(0.32, 0.29, 0.25), 0.30), reefZone * 0.78);

    // Organic wind-drift albedo toning (no periodic zebra stripes!).
    float drift = sandNoise(vWorldPos.xz * 0.09 + vec2(sandNoise(vWorldPos.xz * 0.03) * 2.5, 0.0));
    albedo *= 0.94 + drift * 0.12 * (1.0 - reefZone);

    // Crisp dual-scale real Poly Haven sand normal relief (zero synthetic sine stripes).
    vec3 nSandFine = unpackNormalTriplanar(uSandNorm, vWorldPos, geomN, blend, 0.42, 0.95);
    vec3 nSandMid = unpackNormalTriplanar(uSandNorm, vWorldPos, geomN, blend, 0.14, 0.62);
    vec3 nSand = normalize(mix(nSandFine, nSandMid, 0.45));
    vec3 nRock = unpackNormalTriplanar(uRockNorm, vWorldPos, geomN, blend, 0.14, 0.72);
    vec3 N = normalize(mix(nSand, nRock, reefZone * 0.65));

    // Glossy sky-reflecting wet swash zone + slightly damp tidal berm line (drenched during storms).
    float wet = (1.0 - smoothstep(-0.05, 1.35, h)) * smoothstep(-2.4, 0.15, h) * (1.0 - reefZone);
    wet = max(wet, 0.78 * uStorm * smoothstep(-0.5, 0.25, h));
    float berm = exp(-pow((h - 1.45) / 0.48, 2.0)) * 0.14 * (1.0 - reefZone);
    albedo *= mix(1.0, 0.54, wet) * (1.0 - berm);
    float roughness = mix(mix(0.84, 0.72, reefZone), 0.10, wet);

    float dist = length(view_position - vWorldPos);
    if (uStorm > 0.001 && h > -0.1 && dist < 34.0) {
        vec2 gp = vWorldPos.xz * 2.25;
        vec2 gi = floor(gp);
        vec2 gf = fract(gp);
        float gh = sandHash(gi);
        float gh2 = sandHash(gi + vec2(17.3, 9.1));
        vec2 gd = gf - vec2(0.24 + gh * 0.52, 0.24 + gh2 * 0.52);
        float gr = length(gd) + 1e-4;
        float gage = fract(uTime * (1.4 + gh * 0.7) + gh2 * 3.7);
        float gring = exp(-pow((gr - gage * 0.36) / 0.06, 2.0)) * (1.0 - gage);
        float gfade = (1.0 - smoothstep(10.0, 34.0, dist)) * uStorm;
        N = normalize(N + vec3((gd.x / gr) * gring * gfade * 0.14, 0.0, (gd.y / gr) * gring * gfade * 0.14));
    }

    vec3 L = normalize(uSunDir);
    vec3 V = normalize(view_position - vWorldPos);
    vec3 H = normalize(L + V);

    float sunVis = smoothstep(-0.02, 0.09, L.y);
    // Soft analytical palm shadows anchored onto the bright golden sand!
    float sh = 1.0;
    if (h > 0.2 && vWorldPos.x < 10.0) {
        sh = min(sh, palmShadowFactor(vWorldPos.xz, uPalmShadow0, L));
        sh = min(sh, palmShadowFactor(vWorldPos.xz, uPalmShadow1, L));
        sh = min(sh, palmShadowFactor(vWorldPos.xz, uPalmShadow2, L));
        sh = min(sh, palmShadowFactor(vWorldPos.xz, uPalmShadow3, L));
        sh = min(sh, palmShadowFactor(vWorldPos.xz, uPalmShadow4, L));
    }

    float NdotL = max(dot(N, L), 0.0);
    float NdotV = max(dot(N, V), 0.001);
    float NdotH = max(dot(N, H), 0.0);

    vec3 directDiff = (albedo / PI) * uSunColor * uSunIntensity * 0.90 * NdotL * sunVis * sh;
    float specPow = mix(140.0, 14.0, roughness * roughness);
    float fres = 0.04 + 0.96 * pow(1.0 - NdotV, 5.0);
    vec3 directSpec = uSunColor * uSunIntensity * mix(0.18, 0.85, wet) * pow(NdotH, specPow) * fres * NdotL * sunVis * sh;

    // Subtle smooth specular sheen on dry sunlit sand (no blocky grid squares).
    float sparkle = pow(max(NdotH, 0.0), 32.0) * smoothstep(0.9, 2.2, h) * 0.14;
    vec3 quartzGlint = uSunColor * uSunIntensity * sparkle * NdotL * sunVis * sh;

    // Glossy Fresnel sky reflection on wet shoreline sand!
    vec3 R = reflect(-V, N);
    vec3 wetSkyRefl = sampleSkyAmb(vec3(R.x, max(R.y, 0.02), R.z)) * fres * wet * 0.65;

    vec3 skyAmb = sampleSkyAmb(vec3(N.x, max(N.y, 0.14), N.z)) * 0.90 * mix(0.72, 1.0, sh);
    vec3 bounce = vec3(0.08, 0.095, 0.095) * (0.25 + 0.75 * max(L.y, 0.0));
    vec3 color = directDiff + directSpec + quartzGlint + wetSkyRefl + albedo * (skyAmb + bounce);
    if (uStorm > 0.001) {
        vec3 stormAmb = vec3(0.11, 0.14, 0.17) + vec3(0.45, 0.60, 0.82) * uLightningFlash * 0.55;
        vec3 stormWetRefl = (vec3(0.08, 0.11, 0.14) + vec3(0.45, 0.62, 0.85) * uLightningFlash * 0.65) * fres * wet * 0.85;
        vec3 stormColor = albedo * stormAmb + directDiff * 0.18 + directSpec * 0.25 + stormWetRefl;
        color = mix(color, stormColor, uStorm);
    }

    // Smoothly crossfade between atmospheric horizon haze and tropical underwater fog
    // using the unified uUnderwaterBlend factor so terrain never snaps dry/submerged.
    if (uUnderwaterBlend < 0.999 && h >= -0.05) {
        float fogDensity = mix(0.00038 + 0.00032 * uHaze, 0.0036, uStorm);
        float aerial = 1.0 - exp(-dist * fogDensity);
        vec3 horizon = sampleSkyAmb(normalize(vec3(-V.x, max(-V.y, 0.015), -V.z)));
        if (uStorm > 0.001) {
            horizon = mix(horizon, vec3(0.068, 0.092, 0.120) + vec3(0.45, 0.62, 0.85) * uLightningFlash * 0.38, uStorm);
        }
        color = mix(color, horizon, clamp(aerial * 0.92, 0.0, 1.0) * (1.0 - uUnderwaterBlend));
    }
    if (uUnderwaterBlend > 0.001) {
        // Dancing animated sunlight caustic webs on the submerged coral sand floor.
        float bedDepth = max(0.0, -h);
        float uwDepth = max(uUwDepth, max(0.0, -view_position.y));
        float depthLight = exp(-max(0.0, bedDepth - 8.0) * 0.045);
        if (h < -0.10) {
            vec2 cw = vec2(
                sin(vWorldPos.z * 0.72 + uTime * 1.05) + cos(vWorldPos.x * 0.56 - uTime * 0.78),
                cos(vWorldPos.x * 0.68 + uTime * 0.92) - sin(vWorldPos.z * 0.58 - uTime * 0.66)
            ) * 0.52;
            vec2 qA = vWorldPos.xz * 1.28 + cw + vec2(uTime * 0.36, -uTime * 0.24);
            vec2 qB = mat2(0.80, -0.60, 0.60, 0.80) * (vWorldPos.xz * 1.66 - cw * 0.68) - vec2(uTime * 0.28, uTime * 0.32);
            float wA = sin(qA.x + sin(qA.y * 0.92 + uTime * 0.62)) * cos(qA.y + cos(qA.x * 0.84 - uTime * 0.52));
            float wB = sin(qB.x - cos(qB.y * 0.90 - uTime * 0.68)) * cos(qB.y + sin(qB.x * 0.80 + uTime * 0.56));
            float cWeb = pow(clamp(1.0 - abs(wA + wB) * 0.76, 0.0, 1.0), 3.1);
            float cFade = smoothstep(0.10, 0.85, bedDepth) * exp(-bedDepth * 0.052) * (1.0 - uStorm * 0.88) * sunVis;
            color += vec3(0.50, 0.86, 1.0) * cWeb * cFade * 0.54;
        }
        color *= mix(1.0, depthLight, clamp(uUnderwaterBlend, 0.0, 1.0));
        float deepT = clamp((uwDepth - 8.0) / 24.0, 0.0, 1.0);
        vec3 absorb = exp(-vec3(0.24, 0.080, 0.030) * min(dist, 46.0) * mix(0.26 + 0.36 * deepT, 0.72, uStorm));
        float uwSun = mix(0.14, 1.0, smoothstep(-0.14, 0.24, L.y));
        float camDL = exp(-max(0.0, uwDepth - 8.0) * 0.042);
        vec3 abyssCol = mix(vec3(0.012, 0.165, 0.268), vec3(0.001, 0.018, 0.072), deepT) * camDL;
        vec3 horizonCol = mix(vec3(0.026, 0.275, 0.390), vec3(0.004, 0.056, 0.155), deepT) * camDL;
        vec3 zenithCol = mix(vec3(0.088, 0.515, 0.640), vec3(0.018, 0.215, 0.365), deepT) * camDL;
        vec3 sunnyUwFog = mix(
            mix(abyssCol, horizonCol, smoothstep(-0.48, 0.08, -V.y)),
            zenithCol,
            smoothstep(0.08, 0.78, -V.y)
        ) * uwSun * (0.45 + 0.55 * uSunColor);
        vec3 stormUwFog = vec3(0.006, 0.018, 0.028) + vec3(0.028, 0.056, 0.084) * uLightningFlash;
        vec3 uwFog = mix(sunnyUwFog, stormUwFog, uStorm);
        float uwFactor = 1.0 - exp(-dist * mix(mix(0.036, 0.125, deepT), 0.195, uStorm));
        vec3 uwCol = mix(color * absorb, uwFog, clamp(uwFactor, 0.0, 1.0));
        color = mix(color, uwCol, uUnderwaterBlend);
    }

    gl_FragColor = vec4(color, 1.0);
}
`;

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

export async function createCoastalTerrain(app) {
    const device = app.graphicsDevice;
    const base = './assets/textures';

    const [sandDiff, sandNorm, landDiff, landNorm, rockDiff, rockNorm, rockArm] = await Promise.all([
        loadTexture(app, `${base}/coast_sand_01/coast_sand_01_diffuse_2k.jpg`),
        loadTexture(app, `${base}/coast_sand_01/coast_sand_01_nor_gl_2k.jpg`),
        loadTexture(app, `${base}/coast_land_rocks_01/coast_land_rocks_01_diffuse_2k.jpg`),
        loadTexture(app, `${base}/coast_land_rocks_01/coast_land_rocks_01_nor_gl_2k.jpg`),
        loadTexture(app, `${base}/rock_face_03/rock_face_03_diffuse_2k.jpg`),
        loadTexture(app, `${base}/rock_face_03/rock_face_03_nor_gl_2k.jpg`),
        loadTexture(app, `${base}/rock_face_03/rock_face_03_arm_2k.jpg`)
    ]);

    const res = TERRAIN_RES;
    const span = TERRAIN_SPAN;
    const half = span * 0.5;
    const positions = new Float32Array((res + 1) * (res + 1) * 3);
    const normals = new Float32Array((res + 1) * (res + 1) * 3);
    const indices = new Uint32Array(res * res * 6);

    let p = 0;
    for (let z = 0; z <= res; z++) {
        const wz = -half + (z / res) * span;
        for (let x = 0; x <= res; x++) {
            const wx = -half + (x / res) * span;
            const wy = sampleCoastHeight(wx, wz);
            const [nx, ny, nz] = sampleCoastNormal(wx, wz, 0.75);
            positions[p] = wx;
            positions[p + 1] = wy;
            positions[p + 2] = wz;
            normals[p] = nx;
            normals[p + 1] = ny;
            normals[p + 2] = nz;
            p += 3;
        }
    }

    let idx = 0;
    const row = res + 1;
    for (let z = 0; z < res; z++) {
        for (let x = 0; x < res; x++) {
            const a = z * row + x;
            const b = a + 1;
            const c = a + row;
            const d = c + 1;
            indices[idx++] = a;
            indices[idx++] = c;
            indices[idx++] = b;
            indices[idx++] = b;
            indices[idx++] = c;
            indices[idx++] = d;
        }
    }

    const mesh = new Mesh(device);
    mesh.setPositions(positions);
    mesh.setNormals(normals);
    mesh.setIndices(indices);
    mesh.update();
    mesh.aabb = new BoundingBox(new Vec3(0, 0, 0), new Vec3(half, 60, half));

    const material = new ShaderMaterial({
        uniqueName: 'CleanCoastTerrain_v1',
        attributes: {
            vertex_position: SEMANTIC_POSITION,
            vertex_normal: SEMANTIC_NORMAL
        },
        vertexGLSL: TERRAIN_VS,
        fragmentGLSL: TERRAIN_FS
    });
    material.cull = CULLFACE_BACK;
    material.setParameter('uSandDiff', sandDiff);
    material.setParameter('uSandNorm', sandNorm);
    material.setParameter('uLandDiff', landDiff);
    material.setParameter('uLandNorm', landNorm);
    material.setParameter('uRockDiff', rockDiff);
    material.setParameter('uRockNorm', rockNorm);
    material.setParameter('uRockArm', rockArm);
    material.setParameter('uSeaLevel', 0.0);
    material.setParameter('uUnderwaterBlend', 0.0);
    material.setParameter('uUwDepth', 0.0);
    material.setParameter('uStorm', 0.0);
    material.setParameter('uLightningFlash', 0.0);
    material.setParameter('uTime', 0.0);
    for (let i = 0; i < 5; i++) {
        material.setParameter(`uPalmShadow${i}`, [0, 0, 0, 0]);
    }

    const meshInstance = new MeshInstance(mesh, material);
    // Seamless outer abyssal seabed skirt (±640m -> ±2600m) prevents the straight square cutoff line
    // separating light/dark ocean water when swimming past the detailed terrain grid boundary.
    const H = half - 1.0;
    const O = 2600.0;
    const sy = -33.0;
    const sPos = new Float32Array([
        // North (-O..-H)
        -O, sy, -O,  O, sy, -O,  -H, sy, -H,  H, sy, -H,
        // South (H..O)
        -H, sy,  H,  H, sy,  H,  -O, sy,  O,  O, sy,  O,
        // West (-O..-H)
        -O, sy, -H, -H, sy, -H,  -O, sy,  H, -H, sy,  H,
        // East (H..O)
         H, sy, -H,  O, sy, -H,   H, sy,  H,  O, sy,  H
    ]);
    const sNorm = new Float32Array([
        0, 1, 0,  0, 1, 0,  0, 1, 0,  0, 1, 0,
        0, 1, 0,  0, 1, 0,  0, 1, 0,  0, 1, 0,
        0, 1, 0,  0, 1, 0,  0, 1, 0,  0, 1, 0,
        0, 1, 0,  0, 1, 0,  0, 1, 0,  0, 1, 0
    ]);
    const sIdx = new Uint16Array([
        0, 2, 1,  1, 2, 3,
        4, 6, 5,  5, 6, 7,
        8, 10, 9,  9, 10, 11,
        12, 14, 13,  13, 14, 15
    ]);
    const skirtMesh = new Mesh(device);
    skirtMesh.setPositions(sPos);
    skirtMesh.setNormals(sNorm);
    skirtMesh.setIndices(sIdx);
    skirtMesh.update();
    skirtMesh.aabb = new BoundingBox(new Vec3(0, sy, 0), new Vec3(O, 10, O));
    const skirtMi = new MeshInstance(skirtMesh, material);

    const entity = new Entity('CoastalTerrain');
    entity.addComponent('render', {
        meshInstances: [meshInstance, skirtMi],
        castShadows: false,
        receiveShadows: true
    });
    app.root.addChild(entity);

    return {
        entity,
        material,
        setPalmShadows(palms) {
            for (let i = 0; i < 5; i++) {
                const p = palms[i];
                material.setParameter(`uPalmShadow${i}`, p ? [p.x, p.z, p.height, p.leanYaw] : [0, 0, 0, 0]);
            }
        },
        setUnderwaterBlend(blend, uwDepth = 0.0) {
            material.setParameter('uUnderwaterBlend', Math.max(0.0, Math.min(1.0, blend)));
            material.setParameter('uUwDepth', Math.max(0.0, uwDepth));
        },
        setStorm(intensity, lightningFlash = 0.0, time = 0.0) {
            material.setParameter('uStorm', Math.max(0.0, Math.min(1.0, intensity)));
            material.setParameter('uLightningFlash', Math.max(0.0, lightningFlash));
            material.setParameter('uTime', time);
        },
        syncSky(skySystem) {
            material.setParameter('uSkyViewLut', skySystem.skyViewTexture);
            material.setParameter('uSunDir', skySystem.sunDirectionArray);
            material.setParameter('uSunColor', skySystem.sunColorArray);
            material.setParameter('uSunIntensity', skySystem.sunIntensity);
            material.setParameter('uHaze', skySystem.params.haze);
        }
    };
}

/**
 * Exact watertight polar-volume collision check for sculpted rock monoliths & boulders.
 * Eliminates hollow interiors and perimeter gaps while matching rendered rock walls 1:1.
 */
export function evalRockVolumeHit(ob, px, pz, yLow, yHigh, radius, fallbackDx = 1, fallbackDz = 0) {
    if (!ob || !ob.isRockVolume) return null;
    if (yHigh < ob.minY || yLow > ob.maxY) return null;
    const dx = px - ob.x;
    const dz = pz - ob.z;
    const maxD = ob.maxR + radius;
    const dSq = dx * dx + dz * dz;
    if (dSq >= maxD * maxD) return null;

    const S = ob.sectors;
    const B = ob.sliceCount;
    const span = Math.max(1e-3, ob.maxY - ob.minY);
    const b0 = Math.max(0, Math.min(B - 1, Math.floor(((yLow - ob.minY) / span) * B)));
    const b1 = Math.max(0, Math.min(B - 1, Math.floor(((yHigh - ob.minY) / span) * B)));

    let dist = Math.sqrt(dSq);
    let rdx = dist > 1e-4 ? dx / dist : fallbackDx;
    let rdz = dist > 1e-4 ? dz / dist : fallbackDz;
    const ang = Math.atan2(rdz, rdx);
    const sf = ((ang + Math.PI) / (Math.PI * 2)) * S;
    const s0 = ((Math.floor(sf) % S) + S) % S;
    const s1 = (s0 + 1) % S;
    const frac = sf - Math.floor(sf);

    const topY = ob.sectorTopY[s0] * (1 - frac) + ob.sectorTopY[s1] * frac;
    if (yLow > topY) return null;

    let rockR = 0.0;
    let bestBand = b0;
    for (let b = b0; b <= b1; b++) {
        const off = b * S;
        const rb = ob.bandRadii[off + s0] * (1 - frac) + ob.bandRadii[off + s1] * frac;
        if (rb > rockR) {
            rockR = rb;
            bestBand = b;
        }
    }
    if (rockR <= 0.02) return null;
    const minDist = rockR + radius;
    if (dist >= minDist) return null;

    // Outward wall normal from neighboring polar samples so swimmers slide smoothly along long cliffs.
    const sPrev = (s0 - 1 + S) % S;
    const sNext = (s1 + 1) % S;
    const off = bestBand * S;
    const rPrev = ob.bandRadii[off + sPrev];
    const rNext = ob.bandRadii[off + sNext];
    const aPrev = ((sPrev + 0.5) / S) * Math.PI * 2 - Math.PI;
    const aNext = ((sNext + 0.5) / S) * Math.PI * 2 - Math.PI;
    const tx = Math.cos(aNext) * rNext - Math.cos(aPrev) * rPrev;
    const tz = Math.sin(aNext) * rNext - Math.sin(aPrev) * rPrev;
    const tLen = Math.hypot(tx, tz);
    let nx = rdx;
    let nz = rdz;
    if (tLen > 1e-4 && dist > rockR * 0.65) {
        let wnx = -tz / tLen;
        let wnz = tx / tLen;
        if (wnx * rdx + wnz * rdz < 0) { wnx = -wnx; wnz = -wnz; }
        nx = wnx * 0.65 + rdx * 0.35;
        nz = wnz * 0.65 + rdz * 0.35;
        const nLen = Math.hypot(nx, nz) || 1.0;
        nx /= nLen;
        nz /= nLen;
    }

    return { nx, nz, pen: minDist - dist };
}

export function sampleRockVolumeTopY(ob, px, pz, charBodyY, radius) {
    if (!ob || !ob.isRockVolume) return -Infinity;
    const dx = px - ob.x;
    const dz = pz - ob.z;
    const d = Math.hypot(dx, dz);
    if (d > ob.maxR + radius * 0.25) return -Infinity;
    const S = ob.sectors;
    const ang = Math.atan2(dz, dx);
    const sf = ((ang + Math.PI) / (Math.PI * 2)) * S;
    const s0 = ((Math.floor(sf) % S) + S) % S;
    const s1 = (s0 + 1) % S;
    const frac = sf - Math.floor(sf);
    const topY = ob.sectorTopY[s0] * (1 - frac) + ob.sectorTopY[s1] * frac;
    if (charBodyY < topY - 0.50) return -Infinity;
    const topBand = ob.sliceCount - 1;
    const off = topBand * S;
    const topR = (ob.bandRadii[off + s0] * (1 - frac) + ob.bandRadii[off + s1] * frac) * 0.96 + radius * 0.25;
    return d <= topR ? topY : -Infinity;
}
