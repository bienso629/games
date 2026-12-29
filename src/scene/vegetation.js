import {
    Entity,
    Mesh,
    MeshInstance,
    ShaderMaterial,
    Texture,
    SEMANTIC_POSITION,
    SEMANTIC_NORMAL,
    SEMANTIC_TEXCOORD0,
    SEMANTIC_COLOR,
    BLEND_MULTIPLICATIVE,
    CULLFACE_NONE,
    CULLFACE_BACK,
    FUNC_NOTEQUAL,
    STENCILOP_KEEP,
    STENCILOP_REPLACE,
    StencilParameters,
    ADDRESS_CLAMP_TO_EDGE,
    ADDRESS_REPEAT,
    FILTER_LINEAR_MIPMAP_LINEAR,
    FILTER_LINEAR,
    FILTER_NEAREST,
    PIXELFORMAT_RGBA8,
    BoundingBox,
    Vec3
} from 'playcanvas';
import { sampleCoastHeight, sampleCoastMeshHeight, sampleCoastNormal } from './terrain.js';
import { buildVegetationLayout, buildPalmColliders, samplePalmTrunkPoint } from './vegetationPlan.js';

const SHADOW_HM_MIN_X = -235.0;
const SHADOW_HM_MIN_Z = 25.0;
const SHADOW_HM_SPAN = 180.0;
const SHADOW_HM_HMIN = -10.0;
const SHADOW_HM_HSPAN = 30.0;
const SHADOW_HM_RES = 128;

/** Exact mesh-matched 16-bit-in-RG8 terrain heightmap for palm shadows (eliminates GLSL vs JS hash drift). */
function createShadowHeightTexture(device) {
    const tex = new Texture(device, {
        name: 'PalmShadowTerrainHeight',
        width: SHADOW_HM_RES,
        height: SHADOW_HM_RES,
        format: PIXELFORMAT_RGBA8,
        mipmaps: false,
        flipY: false,
        minFilter: FILTER_NEAREST,
        magFilter: FILTER_NEAREST,
        addressU: ADDRESS_CLAMP_TO_EDGE,
        addressV: ADDRESS_CLAMP_TO_EDGE
    });
    const data = tex.lock();
    for (let j = 0; j < SHADOW_HM_RES; j++) {
        const z = SHADOW_HM_MIN_Z + (j / (SHADOW_HM_RES - 1)) * SHADOW_HM_SPAN;
        for (let i = 0; i < SHADOW_HM_RES; i++) {
            const x = SHADOW_HM_MIN_X + (i / (SHADOW_HM_RES - 1)) * SHADOW_HM_SPAN;
            const h = sampleCoastMeshHeight(x, z);
            const norm = Math.max(0, Math.min(1, (h - SHADOW_HM_HMIN) / SHADOW_HM_HSPAN));
            const q = Math.round(norm * 65535);
            const idx = (j * SHADOW_HM_RES + i) * 4;
            data[idx] = (q >> 8) & 255;
            data[idx + 1] = q & 255;
            data[idx + 2] = 0;
            data[idx + 3] = 255;
        }
    }
    tex.unlock();
    return tex;
}

function createCanvasTexture(device, width, height, drawFn, name, repeat = false) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, width, height);
    drawFn(ctx, width, height);

    const tex = new Texture(device, {
        name,
        width,
        height,
        mipmaps: true,
        minFilter: FILTER_LINEAR_MIPMAP_LINEAR,
        magFilter: FILTER_LINEAR,
        addressU: repeat ? ADDRESS_REPEAT : ADDRESS_CLAMP_TO_EDGE,
        addressV: repeat ? ADDRESS_REPEAT : ADDRESS_CLAMP_TO_EDGE
    });
    tex.anisotropy = Math.min(8, device.maxAnisotropy || 4);
    tex.setSource(canvas);
    return tex;
}

/** Craggy, fibrous, salt-weathered coconut palm bark (1024x1024, strictly periodic horizontally for zero seams). */
function createPalmBarkTexture(device) {
    return createCanvasTexture(device, 1024, 1024, (ctx, w, h) => {
        const bg = ctx.createLinearGradient(0, 0, 0, h);
        bg.addColorStop(0.0, '#625547');
        bg.addColorStop(0.24, '#7d6e5c');
        bg.addColorStop(0.62, '#766756');
        bg.addColorStop(1.0, '#54473a');
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, w, h);

        let s = 314159;
        const rng = () => {
            s = (s * 1664525 + 1013904223) >>> 0;
            return s / 4294967296;
        };

        // Salt-bleached silver-ash patches & dark weathered hollows wrapped across x=0/w
        for (let i = 0; i < 240; i++) {
            const x = rng() * w;
            const y = rng() * h;
            const rx = 16 + rng() * 48;
            const ry = 22 + rng() * 90;
            const rot = (rng() - 0.5) * 0.24;
            const light = rng() > 0.44;
            ctx.fillStyle = light
                ? `rgba(178, 170, 154, ${0.06 + rng() * 0.11})`
                : `rgba(42, 34, 27, ${0.08 + rng() * 0.13})`;
            for (const ox of [-w, 0, w]) {
                if (x + ox + rx < 0 || x + ox - rx > w) continue;
                ctx.beginPath();
                ctx.ellipse(x + ox, y, rx, ry, rot, 0, Math.PI * 2);
                ctx.fill();
            }
        }

        // Dense overlapping scaly leaf-scar ledges (broken arcs instead of straight pencil rings)
        let yCursor = 0;
        let rIdx = 0;
        while (yCursor < h) {
            const bandH = 16 + rng() * 22;
            const y0 = yCursor;
            const phase = rng() * Math.PI * 2;
            const waveAmp = 2.4 + rng() * 4.5;

            // Subtle varied tone band
            ctx.fillStyle = `rgba(${104 + Math.floor(rng() * 38)}, ${92 + Math.floor(rng() * 32)}, ${76 + Math.floor(rng() * 26)}, ${0.14 + rng() * 0.14})`;
            ctx.fillRect(0, y0, w, bandH * 0.62);

            // Continuous wavy weathered scar ridge (step 8 divides 1024 evenly -> zero UV seam)
            ctx.strokeStyle = `rgba(174, 162, 144, ${0.22 + rng() * 0.22})`;
            ctx.lineWidth = 2.4 + rng() * 2.8;
            ctx.beginPath();
            for (let x = 0; x <= w; x += 8) {
                const ang = (x / w) * Math.PI * 2;
                const wy = y0 + Math.sin(ang + phase) * waveAmp + Math.cos(ang * 3.0 + rIdx * 1.7) * 2.2;
                if (x === 0) ctx.moveTo(x, wy);
                else ctx.lineTo(x, wy);
            }
            ctx.stroke();

            // Dark fissured under-crevice directly beneath each ridge
            ctx.strokeStyle = `rgba(42, 34, 26, ${0.30 + rng() * 0.26})`;
            ctx.lineWidth = 2.2 + rng() * 2.8;
            ctx.beginPath();
            for (let x = 0; x <= w; x += 8) {
                const ang = (x / w) * Math.PI * 2;
                const wy = y0 + 5.5 + Math.sin(ang + phase) * waveAmp + Math.cos(ang * 3.0 + rIdx * 1.7) * 2.3;
                if (x === 0) ctx.moveTo(x, wy);
                else ctx.lineTo(x, wy);
            }
            ctx.stroke();

            // Broken irregular horizontal scaly bark flakes wrapped around seam
            const flakeCount = 7 + Math.floor(rng() * 6);
            for (let f = 0; f < flakeCount; f++) {
                const fx = rng() * w;
                const flen = 36 + rng() * 96;
                const fy = y0 + (rng() - 0.5) * 8.0;
                const dark = rng() > 0.42;
                ctx.strokeStyle = dark
                    ? `rgba(38, 30, 22, ${0.22 + rng() * 0.24})`
                    : `rgba(196, 186, 168, ${0.18 + rng() * 0.20})`;
                ctx.lineWidth = 1.4 + rng() * 2.4;
                for (const ox of [-w, 0, w]) {
                    if (fx + ox + flen < 0 || fx + ox > w) continue;
                    ctx.beginPath();
                    ctx.moveTo(fx + ox, fy);
                    ctx.lineTo(fx + ox + flen, fy + (rng() - 0.5) * 5.0);
                    ctx.stroke();
                }
            }

            yCursor += bandH;
            rIdx += 1;
        }

        // Dense vertical fibrous bark cracks & torn splinters (matches photo close-up 4331758)
        for (let i = 0; i < 2400; i++) {
            const x = rng() * w;
            const y = rng() * h;
            const len = 18 + rng() * 88;
            const dx = (rng() - 0.5) * 5.0;
            const isLight = rng() > 0.54;
            const lw = 0.8 + rng() * 1.7;
            ctx.strokeStyle = isLight
                ? `rgba(${156 + Math.floor(rng() * 44)}, ${146 + Math.floor(rng() * 38)}, ${128 + Math.floor(rng() * 30)}, ${0.14 + rng() * 0.18})`
                : `rgba(${38 + Math.floor(rng() * 26)}, ${30 + Math.floor(rng() * 20)}, ${22 + Math.floor(rng() * 16)}, ${0.16 + rng() * 0.22})`;
            ctx.lineWidth = lw;
            for (const ox of [-w, 0, w]) {
                if (x + ox + 8 < 0 || x + ox - 8 > w) continue;
                ctx.beginPath();
                ctx.moveTo(x + ox, y);
                ctx.lineTo(x + ox + dx, y + len);
                ctx.stroke();
            }
        }
    }, 'ProceduralPalmBarkTex', true);
}

// Trunk, crown collar, burlap sheaths, boat spathes, fruit stalks & coconuts stay 100% anchored (zero sway).
const STATIC_VS = /* glsl */ `
attribute vec3 vertex_position;
attribute vec3 vertex_normal;
attribute vec2 vertex_texCoord0;
attribute vec4 vertex_color;

uniform mat4 matrix_view;
uniform mat4 matrix_viewProjection;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec2 vUv;
varying vec4 vColor;
#ifdef PREPASS_PASS
varying float vLinearDepth;
#endif

void main() {
    vec3 p = vertex_position;
    vWorldPos = p;
    vWorldNormal = normalize(vertex_normal);
    vUv = vertex_texCoord0;
    vColor = vertex_color;
    #ifdef PREPASS_PASS
    vLinearDepth = -(matrix_view * vec4(p, 1.0)).z;
    #endif
    gl_Position = matrix_viewProjection * vec4(p, 1.0);
}
`;

const BARK_FS = /* glsl */ `
precision highp float;
#ifdef PREPASS_PASS
#include "floatAsUintPS"
varying float vLinearDepth;
#endif

uniform sampler2D uBarkTex;
uniform sampler2D uSkyViewLut;
uniform vec3 view_position;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunIntensity;
uniform float uHaze;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec2 vUv;
varying vec4 vColor;

const float PI = 3.14159265359;

vec3 sampleSkyAmb(vec3 dir) {
    vec3 d = normalize(dir);
    float az = atan(d.z, d.x);
    float u = fract(az / (2.0 * PI) + 0.5);
    float elev = asin(clamp(d.y, -1.0, 1.0));
    float signE = elev >= 0.0 ? 1.0 : -1.0;
    float v = 0.5 + 0.5 * signE * sqrt(abs(elev) / (0.5 * PI));
    return texture2D(uSkyViewLut, vec2(u, clamp(v, 0.002, 0.998))).rgb;
}

void main() {
    #ifdef PREPASS_PASS
    gl_FragColor = float2vec4(vLinearDepth);
    return;
    #endif

    vec3 baseN = normalize(vWorldNormal);
    vec3 barkSample = pow(max(texture2D(uBarkTex, vUv).rgb, vec3(0.0)), vec3(2.2));
    // Strong finite-difference relief shading gives craggy fibrous ridges under harsh tropical sun.
    float h0 = dot(barkSample, vec3(0.299, 0.587, 0.114));
    float hu = dot(pow(max(texture2D(uBarkTex, vUv + vec2(0.003, 0.0)).rgb, vec3(0.0)), vec3(2.2)), vec3(0.299, 0.587, 0.114));
    float hv = dot(pow(max(texture2D(uBarkTex, vUv + vec2(0.0, 0.0025)).rgb, vec3(0.0)), vec3(2.2)), vec3(0.299, 0.587, 0.114));
    vec3 tang = normalize(cross(vec3(0.0, 1.0, 0.0), baseN) + vec3(1e-4, 0.0, 0.0));
    vec3 bitang = normalize(cross(baseN, tang));
    vec3 N = normalize(baseN + tang * (h0 - hu) * 4.8 + bitang * (h0 - hv) * 6.4);

    vec3 L = normalize(uSunDir);
    vec3 V = normalize(view_position - vWorldPos);

    float baseAO = mix(0.72, 1.0, smoothstep(0.0, 0.11, vColor.a));
    float crownShade = mix(1.0, 0.68, smoothstep(0.84, 1.0, vColor.a));
    vec3 albedo = barkSample * vColor.rgb * baseAO * crownShade;

    float sunVis = smoothstep(-0.02, 0.09, L.y);
    float NdotL = max(dot(N, L), 0.0);
    vec3 direct = (albedo / PI) * uSunColor * uSunIntensity * 0.92 * NdotL * sunVis;
    vec3 skyAmb = sampleSkyAmb(vec3(N.x, max(N.y, 0.2), N.z)) * 0.72;
    vec3 sandBounce = vec3(0.32, 0.26, 0.18) * max(-N.y * 0.5 + 0.5, 0.0) * 0.80 * sunVis;
    vec3 color = direct + albedo * (skyAmb + sandBounce);

    float dist = length(view_position - vWorldPos);
    float aerial = 1.0 - exp(-dist * (0.00032 + 0.00028 * uHaze));
    vec3 horizon = sampleSkyAmb(normalize(vec3(-V.x, max(-V.y, 0.015), -V.z)));
    color = mix(color, horizon, clamp(aerial * 0.86, 0.0, 1.0));
    gl_FragColor = vec4(color, 1.0);
}
`;

// Dry fibrous burlap sheaths & pointed woody boat-shaped spathes (double-sided matte organic).
const FIBROUS_FS = /* glsl */ `
precision highp float;
#ifdef PREPASS_PASS
#include "floatAsUintPS"
varying float vLinearDepth;
#endif

uniform sampler2D uBarkTex;
uniform sampler2D uSkyViewLut;
uniform vec3 view_position;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunIntensity;
uniform float uHaze;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec2 vUv;
varying vec4 vColor;

const float PI = 3.14159265359;

vec3 sampleSkyAmb(vec3 dir) {
    vec3 d = normalize(dir);
    float az = atan(d.z, d.x);
    float u = fract(az / (2.0 * PI) + 0.5);
    float elev = asin(clamp(d.y, -1.0, 1.0));
    float signE = elev >= 0.0 ? 1.0 : -1.0;
    float v = 0.5 + 0.5 * signE * sqrt(abs(elev) / (0.5 * PI));
    return texture2D(uSkyViewLut, vec2(u, clamp(v, 0.002, 0.998))).rgb;
}

void main() {
    #ifdef PREPASS_PASS
    gl_FragColor = float2vec4(vLinearDepth);
    return;
    #endif

    vec3 N = normalize(gl_FrontFacing ? vWorldNormal : -vWorldNormal);
    vec3 L = normalize(uSunDir);
    vec3 V = normalize(view_position - vWorldPos);
    vec3 tex = pow(max(texture2D(uBarkTex, vUv).rgb, vec3(0.0)), vec3(2.2));
    vec3 albedo = mix(vColor.rgb, vColor.rgb * tex * 2.15, 0.45);

    float sunVis = smoothstep(-0.02, 0.09, L.y);
    float wrap = clamp((dot(N, L) + 0.30) / 1.30, 0.0, 1.0);
    float sss = pow(clamp(dot(V, -L), 0.0, 1.0), 3.0) * 0.25;
    vec3 direct = (albedo / PI) * uSunColor * uSunIntensity * (0.86 * wrap + sss) * sunVis;
    vec3 skyAmb = sampleSkyAmb(vec3(N.x, max(N.y, 0.2), N.z)) * 0.68;
    vec3 sandBounce = vec3(0.28, 0.23, 0.16) * 0.55 * sunVis;
    vec3 color = direct + albedo * (skyAmb + sandBounce);

    float dist = length(view_position - vWorldPos);
    float aerial = 1.0 - exp(-dist * (0.00032 + 0.00028 * uHaze));
    vec3 horizon = sampleSkyAmb(normalize(vec3(-V.x, max(-V.y, 0.015), -V.z)));
    color = mix(color, horizon, clamp(aerial * 0.86, 0.0, 1.0));
    gl_FragColor = vec4(color, 1.0);
}
`;

const COCONUT_FS = /* glsl */ `
precision highp float;
#ifdef PREPASS_PASS
#include "floatAsUintPS"
varying float vLinearDepth;
#endif

uniform sampler2D uSkyViewLut;
uniform vec3 view_position;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunIntensity;
uniform float uHaze;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec2 vUv;
varying vec4 vColor;

const float PI = 3.14159265359;

vec3 sampleSkyAmb(vec3 dir) {
    vec3 d = normalize(dir);
    float az = atan(d.z, d.x);
    float u = fract(az / (2.0 * PI) + 0.5);
    float elev = asin(clamp(d.y, -1.0, 1.0));
    float signE = elev >= 0.0 ? 1.0 : -1.0;
    float v = 0.5 + 0.5 * signE * sqrt(abs(elev) / (0.5 * PI));
    return texture2D(uSkyViewLut, vec2(u, clamp(v, 0.002, 0.998))).rgb;
}

void main() {
    #ifdef PREPASS_PASS
    gl_FragColor = float2vec4(vLinearDepth);
    return;
    #endif

    vec3 N = normalize(vWorldNormal);
    vec3 L = normalize(uSunDir);
    vec3 V = normalize(view_position - vWorldPos);
    vec3 H = normalize(L + V);

    // Subtle matte-waxy husk skin with natural darkening around stem calyx shoulder
    float capShade = mix(0.84, 1.0, smoothstep(0.05, 0.32, vUv.y));
    vec3 albedo = vColor.rgb * capShade;
    float sunVis = smoothstep(-0.02, 0.09, L.y);
    float wrapNdotL = clamp((dot(N, L) + 0.22) / 1.22, 0.0, 1.0);
    float spec = pow(max(dot(N, H), 0.0), 28.0) * 0.16 * max(dot(N, L), 0.0) * sunVis;
    vec3 direct = (albedo / PI) * uSunColor * uSunIntensity * 0.88 * wrapNdotL * sunVis + uSunColor * uSunIntensity * spec;
    vec3 skyAmb = sampleSkyAmb(vec3(N.x, max(N.y, 0.22), N.z)) * 0.62;
    vec3 sandBounce = vec3(0.28, 0.24, 0.16) * max(-N.y * 0.5 + 0.5, 0.0) * 0.58 * sunVis;
    vec3 color = direct + albedo * (skyAmb + sandBounce);

    float dist = length(view_position - vWorldPos);
    float aerial = 1.0 - exp(-dist * (0.00032 + 0.00028 * uHaze));
    vec3 horizon = sampleSkyAmb(normalize(vec3(-V.x, max(-V.y, 0.015), -V.z)));
    color = mix(color, horizon, clamp(aerial * 0.86, 0.0, 1.0));
    gl_FragColor = vec4(color, 1.0);
}
`;

// Shared gentle breeze sway for 3D curved yellow-green petioles/rachis AND individual drooping leaflets.
// Petiole root (u=0 -> vertex_color.a=0) stays 100% locked to the stationary crownshaft.
const FROND_SWAY_VS = /* glsl */ `
attribute vec3 vertex_position;
attribute vec3 vertex_normal;
attribute vec2 vertex_texCoord0;
attribute vec4 vertex_color;

uniform mat4 matrix_view;
uniform mat4 matrix_viewProjection;
uniform float uTime;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec2 vUv;
varying vec4 vColor;
#ifdef PREPASS_PASS
varying float vLinearDepth;
#endif

void main() {
    vec3 p = vertex_position;
    float flex = vertex_color.a;
    float waveA = sin(uTime * 1.35 + p.x * 0.17 + p.z * 0.14);
    float waveB = cos(uTime * 2.15 + p.z * 0.26 - p.x * 0.13);
    p.x += waveA * 0.30 * flex;
    p.y += waveB * 0.12 * flex;
    p.z += waveB * 0.20 * flex;

    vWorldPos = p;
    vWorldNormal = normalize(vertex_normal);
    vUv = vertex_texCoord0;
    vColor = vertex_color;
    #ifdef PREPASS_PASS
    vLinearDepth = -(matrix_view * vec4(p, 1.0)).z;
    #endif
    gl_Position = matrix_viewProjection * vec4(p, 1.0);
}
`;

const STEM_FS = /* glsl */ `
precision highp float;
#ifdef PREPASS_PASS
#include "floatAsUintPS"
varying float vLinearDepth;
#endif

uniform sampler2D uSkyViewLut;
uniform vec3 view_position;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunIntensity;
uniform float uHaze;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec2 vUv;
varying vec4 vColor;

const float PI = 3.14159265359;

vec3 sampleSkyAmb(vec3 dir) {
    vec3 d = normalize(dir);
    float az = atan(d.z, d.x);
    float u = fract(az / (2.0 * PI) + 0.5);
    float elev = asin(clamp(d.y, -1.0, 1.0));
    float signE = elev >= 0.0 ? 1.0 : -1.0;
    float v = 0.5 + 0.5 * signE * sqrt(abs(elev) / (0.5 * PI));
    return texture2D(uSkyViewLut, vec2(u, clamp(v, 0.002, 0.998))).rgb;
}

void main() {
    #ifdef PREPASS_PASS
    gl_FragColor = float2vec4(vLinearDepth);
    return;
    #endif

    vec3 N = normalize(vWorldNormal);
    vec3 L = normalize(uSunDir);
    vec3 V = normalize(view_position - vWorldPos);
    vec3 H = normalize(L + V);

    vec3 albedo = vColor.rgb;
    float sunVis = smoothstep(-0.02, 0.09, L.y);
    float wrap = clamp((dot(N, L) + 0.34) / 1.34, 0.0, 1.0);
    float spec = pow(max(dot(N, H), 0.0), 22.0) * 0.14 * max(dot(N, L), 0.0) * sunVis;
    float crownAo = mix(0.62, 1.0, smoothstep(0.0, 0.25, vUv.x));
    vec3 direct = (albedo / PI) * uSunColor * uSunIntensity * 0.90 * wrap * sunVis + vec3(spec) * uSunColor * uSunIntensity;
    vec3 skyAmb = sampleSkyAmb(vec3(N.x, max(N.y, 0.2), N.z)) * 0.78 * crownAo;
    vec3 sandBounce = vec3(0.30, 0.26, 0.16) * max(-N.y * 0.5 + 0.5, 0.0) * 0.62 * sunVis;
    vec3 color = direct + albedo * (skyAmb + sandBounce);

    float dist = length(view_position - vWorldPos);
    float aerial = 1.0 - exp(-dist * (0.00032 + 0.00028 * uHaze));
    vec3 horizon = sampleSkyAmb(normalize(vec3(-V.x, max(-V.y, 0.015), -V.z)));
    color = mix(color, horizon, clamp(aerial * 0.86, 0.0, 1.0));
    gl_FragColor = vec4(color, 1.0);
}
`;

// Pure solid 3D leaflet shader (zero alpha-discard aliasing, sharp needle-lance silhouettes, waxy pleat sheen & golden SSS).
const LEAFLET_FS = /* glsl */ `
precision highp float;
#ifdef PREPASS_PASS
#include "floatAsUintPS"
varying float vLinearDepth;
#endif

uniform sampler2D uSkyViewLut;
uniform vec3 view_position;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunIntensity;
uniform float uHaze;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec2 vUv; // x = along frond [0..1], y = along leaflet [0..1]
varying vec4 vColor;

const float PI = 3.14159265359;

vec3 sampleSkyAmb(vec3 dir) {
    vec3 d = normalize(dir);
    float az = atan(d.z, d.x);
    float u = fract(az / (2.0 * PI) + 0.5);
    float elev = asin(clamp(d.y, -1.0, 1.0));
    float signE = elev >= 0.0 ? 1.0 : -1.0;
    float v = 0.5 + 0.5 * signE * sqrt(abs(elev) / (0.5 * PI));
    return texture2D(uSkyViewLut, vec2(u, clamp(v, 0.002, 0.998))).rgb;
}

void main() {
    #ifdef PREPASS_PASS
    gl_FragColor = float2vec4(vLinearDepth);
    return;
    #endif

    vec3 N = normalize(gl_FrontFacing ? vWorldNormal : -vWorldNormal);
    vec3 L = normalize(uSunDir);
    vec3 V = normalize(view_position - vWorldPos);
    vec3 H = normalize(L + V);

    // Subtle stem-to-tip sunlit gradient along every individual hanging leaflet blade
    float bladeShade = mix(0.76, 1.18, smoothstep(0.0, 0.85, vUv.y));
    float crownAo = mix(0.58, 1.0, smoothstep(0.18, 0.44, vUv.x));
    vec3 albedo = vColor.rgb * bladeShade * crownAo;

    float sunVis = smoothstep(-0.02, 0.09, L.y);
    float wrapNdotL = clamp((dot(N, L) + 0.46) / 1.46, 0.0, 1.0);
    // Waxy coconut blade sheen catching sunlit pleats + warm golden-green backlit translucency
    float waxSpec = pow(max(dot(N, H), 0.0), 28.0) * 0.16 * max(dot(N, L), 0.0);
    float sss = pow(clamp(dot(V, -L), 0.0, 1.0), 2.1) * 1.05 * (0.45 + 0.55 * vUv.y);
    vec3 sunLit = ((albedo / PI) * (0.98 * wrapNdotL + sss) + vec3(waxSpec)) * uSunColor * uSunIntensity * sunVis;

    vec3 skyAmb = sampleSkyAmb(vec3(N.x, max(N.y, 0.22), N.z)) * 0.96 * crownAo;
    vec3 sandBounce = vec3(0.32, 0.28, 0.18) * 0.68 * sunVis;
    vec3 color = sunLit + albedo * (skyAmb + sandBounce);

    float distCam = length(view_position - vWorldPos);
    float aerial = 1.0 - exp(-distCam * (0.00032 + 0.00028 * uHaze));
    vec3 horizon = sampleSkyAmb(normalize(vec3(-V.x, max(-V.y, 0.015), -V.z)));
    color = mix(color, horizon, clamp(aerial * 0.86, 0.0, 1.0));
    gl_FragColor = vec4(color, 1.0);
}
`;

// Real stencil-deduplicated sun-projected geometry shadow matching exact dune mesh triangles & frond sway.
const PALM_SHADOW_VS = /* glsl */ `
attribute vec3 vertex_position;
attribute vec2 vertex_texCoord0;
attribute vec4 vertex_color;

uniform mat4 matrix_viewProjection;
uniform sampler2D uHeightTex;
uniform vec3 uSunDir;
uniform float uTime;
uniform float uIsFrond;

varying float vFade;
varying float vProjY;

float decodeHeightTex(vec2 uv) {
    vec2 rg = texture2D(uHeightTex, clamp(uv, vec2(0.004), vec2(0.996))).rg;
    float norm = (rg.r * 255.0 * 256.0 + rg.g * 255.0) / 65535.0;
    return ${SHADOW_HM_HMIN.toFixed(1)} + norm * ${SHADOW_HM_HSPAN.toFixed(1)};
}

// Manual bilinear decode over 16-bit RG8 texels avoids byte-wrap seams & float-filtering extensions.
float sampleMeshGround(vec2 xz) {
    vec2 fuv = clamp((xz - vec2(${SHADOW_HM_MIN_X.toFixed(1)}, ${SHADOW_HM_MIN_Z.toFixed(1)})) / ${SHADOW_HM_SPAN.toFixed(1)}, vec2(0.0), vec2(1.0));
    float res = ${SHADOW_HM_RES.toFixed(1)};
    vec2 grid = fuv * (res - 1.0);
    vec2 i0 = floor(grid);
    vec2 frac = grid - i0;
    vec2 inv = vec2(1.0 / res);
    vec2 uv00 = (i0 + 0.5) * inv;
    float h00 = decodeHeightTex(uv00);
    float h10 = decodeHeightTex(uv00 + vec2(inv.x, 0.0));
    float h01 = decodeHeightTex(uv00 + vec2(0.0, inv.y));
    float h11 = decodeHeightTex(uv00 + inv);
    return mix(mix(h00, h10, frac.x), mix(h01, h11, frac.x), frac.y);
}

void main() {
    vec3 p = vertex_position;
    if (uIsFrond > 0.5) {
        float flex = vertex_color.a;
        p.x += sin(uTime * 1.35 + p.x * 0.17 + p.z * 0.14) * 0.30 * flex;
        p.y += cos(uTime * 2.15 + p.z * 0.26 - p.x * 0.13) * 0.12 * flex;
        p.z += cos(uTime * 2.15 + p.z * 0.26 - p.x * 0.13) * 0.20 * flex;
    }

    vec3 L = normalize(uSunDir);
    float ly = max(L.y, 0.11);
    float groundApprox = sampleMeshGround(p.xz);
    float t = clamp((p.y - groundApprox) / ly, 0.0, 42.0);
    vec2 hitXZ = p.xz - L.xz * t;
    float hHit = sampleMeshGround(hitXZ);
    t = clamp((p.y - hHit) / ly, 0.0, 42.0);
    hitXZ = p.xz - L.xz * t;
    hHit = sampleMeshGround(hitXZ);

    float lift = mix(0.038, 0.095, smoothstep(0.0, 10.0, t));
    vec3 proj = vec3(hitXZ.x, hHit + lift, hitXZ.y);

    float sunVis = smoothstep(0.02, 0.13, L.y);
    float distFade = 1.0 - smoothstep(28.0, 41.5, t);
    vFade = sunVis * distFade;
    vProjY = hHit;
    gl_Position = matrix_viewProjection * vec4(proj, 1.0);
}
`;

const PALM_SHADOW_FS = /* glsl */ `
precision highp float;
varying float vFade;
varying float vProjY;

void main() {
    float waterFade = smoothstep(-0.14, 0.16, vProjY);
    float a = clamp(0.48 * vFade * waterFade, 0.0, 0.56);
    if (a < 0.01) discard;
    gl_FragColor = vec4(mix(vec3(1.0), vec3(0.36, 0.41, 0.50), a), 1.0);
}
`;

class MeshBuilder {
    constructor() {
        this.pos = [];
        this.norm = [];
        this.uv = [];
        this.col = [];
        this.idx = [];
    }

    pushVertex(x, y, z, nx, ny, nz, r, g, b, a, u, v) {
        const i = this.pos.length / 3;
        this.pos.push(x, y, z);
        this.norm.push(nx, ny, nz);
        this.col.push(r, g, b, a);
        this.uv.push(u, v);
        return i;
    }

    pushTri(a, b, c) {
        this.idx.push(a, b, c);
    }

    toMesh(device) {
        const mesh = new Mesh(device);
        mesh.setPositions(new Float32Array(this.pos));
        mesh.setNormals(new Float32Array(this.norm));
        mesh.setColors(new Float32Array(this.col));
        mesh.setUvs(0, new Float32Array(this.uv));
        mesh.setIndices(new Uint32Array(this.idx));
        mesh.update();
        mesh.aabb = new BoundingBox(new Vec3(-140, 12, 108), new Vec3(140, 48, 140));
        return mesh;
    }
}

/** Outward-facing CCW tube along 3D polyline with optional oval width/height squash, organic gnarliness, and custom alpha. */
function appendTaperedTube(builder, points, radiiX, radiiY, radialSegs, colBase, colTop, uvVScale = 1.0, opts = {}) {
    const { rootFlarePhase = null, alphaFn = (t) => t, gnarl = 0.0, uvXFn = (t) => t } = opts;
    const ringCount = points.length;
    const baseIndices = [];

    for (let i = 0; i < ringCount; i++) {
        const t = i / (ringCount - 1);
        const p = points[i];
        const prev = points[Math.max(0, i - 1)];
        const next = points[Math.min(ringCount - 1, i + 1)];
        let tx = next[0] - prev[0], ty = next[1] - prev[1], tz = next[2] - prev[2];
        const tLen = Math.hypot(tx, ty, tz) || 1;
        tx /= tLen; ty /= tLen; tz /= tLen;

        const upX = Math.abs(ty) < 0.9 ? 0 : 1;
        const upY = Math.abs(ty) < 0.9 ? 1 : 0;
        let rx = -tz * upY;
        let ry = tz * upX;
        let rz = tx * upY - ty * upX;
        const rLen = Math.hypot(rx, ry, rz) || 1;
        rx /= rLen; ry /= rLen; rz /= rLen;

        const bx = ty * rz - tz * ry;
        const by = tz * rx - tx * rz;
        const bz = tx * ry - ty * rx;

        const radX = radiiX[i];
        const radY = radiiY[i];
        const r = colBase[0] + (colTop[0] - colBase[0]) * t;
        const g = colBase[1] + (colTop[1] - colBase[1]) * t;
        const b = colBase[2] + (colTop[2] - colBase[2]) * t;
        const vertA = alphaFn(t);
        const uCoord = uvXFn(t);

        const ring = [];
        const buttressEnv = rootFlarePhase !== null ? Math.exp(-t * 14.0) : 0.0;
        for (let a = 0; a <= radialSegs; a++) {
            const ang = (a / radialSegs) * Math.PI * 2;
            const ca = Math.cos(ang), sa = Math.sin(ang);
            const lobe = rootFlarePhase !== null
                ? 1.0 + buttressEnv * (0.16 * Math.sin(ang * 5.0 + rootFlarePhase) + 0.09 * Math.cos(ang * 3.0 - rootFlarePhase))
                : 1.0;
            const bump = gnarl > 0.0
                ? 1.0 + gnarl * (Math.sin(ang * 3.0 + t * 26.0 + (rootFlarePhase || 0)) * 0.65 + Math.cos(ang * 5.0 - t * 42.0) * 0.35)
                : 1.0;
            const lx = ca * radX * lobe * bump;
            const ly = sa * radY * lobe * bump;
            const nx = rx * ca + bx * sa;
            const ny = ry * ca + by * sa;
            const nz = rz * ca + bz * sa;
            ring.push(builder.pushVertex(
                p[0] + rx * lx + bx * ly,
                p[1] + ry * lx + by * ly,
                p[2] + rz * lx + bz * ly,
                nx, ny, nz, r, g, b, vertA,
                uCoord === null ? a / radialSegs : uCoord,
                uCoord === null ? t * uvVScale : a / radialSegs
            ));
        }
        baseIndices.push(ring);
    }

    for (let i = 0; i < ringCount - 1; i++) {
        const r0 = baseIndices[i];
        const r1 = baseIndices[i + 1];
        for (let a = 0; a < radialSegs; a++) {
            // Outward-facing CCW winding for right-handed {R, B=T×R, T} frame.
            builder.pushTri(r0[a], r0[a + 1], r1[a + 1]);
            builder.pushTri(r0[a], r1[a + 1], r1[a]);
        }
    }
}

function normalize3(x, y, z) {
    const l = Math.hypot(x, y, z) || 1;
    return [x / l, y / l, z / l];
}

/** Authentic 3-sided rounded-triangular (trigonous obovoid) coconut with subtle sepal ridges & tilted hanging axis. */
function appendTrigonousCoconut(builder, cx, cy, cz, dirX, dirY, dirZ, radius, color) {
    const ax = normalize3(dirX, dirY, dirZ); // Points from stem shoulder down toward pointed coconut apex
    const up = Math.abs(ax[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const rVec = normalize3(
        ax[1] * up[2] - ax[2] * up[1],
        ax[2] * up[0] - ax[0] * up[2],
        ax[0] * up[1] - ax[1] * up[0]
    );
    const bVec = normalize3(
        ax[1] * rVec[2] - ax[2] * rVec[1],
        ax[2] * rVec[0] - ax[0] * rVec[2],
        ax[0] * rVec[1] - ax[1] * rVec[0]
    );

    // Stem shoulder (d=0) -> full belly (d=0.45) -> trigonous tapered point (d=1.0)
    const profile = [
        { s: -1.05, r: 0.24, ny: -0.92 },
        { s: -0.82, r: 0.78, ny: -0.58 },
        { s: -0.25, r: 1.04, ny: -0.10 },
        { s: 0.36, r: 0.96, ny: 0.36 },
        { s: 0.88, r: 0.56, ny: 0.74 },
        { s: 1.24, r: 0.14, ny: 0.96 }
    ];
    const radialSegs = 14;
    const baseIndices = [];
    for (let i = 0; i < profile.length; i++) {
        const pf = profile[i];
        const vUv = i / (profile.length - 1);
        const isCalyx = i <= 1;
        const cR = isCalyx ? color[0] * 0.74 + 0.08 : color[0];
        const cG = isCalyx ? color[1] * 0.72 + 0.06 : color[1];
        const cB = isCalyx ? color[2] * 0.70 + 0.025 : color[2];
        const nSide = Math.sqrt(Math.max(0.06, 1.0 - pf.ny * pf.ny));
        const ring = [];
        for (let a = 0; a <= radialSegs; a++) {
            const ang = (a / radialSegs) * Math.PI * 2;
            const ca = Math.cos(ang), sa = Math.sin(ang);
            // Characteristic 3-lobed rounded triangular cross-section of Cocos nucifera
            const triLobe = 1.0 + 0.10 * Math.cos(ang * 3.0) * (1.0 - Math.abs(pf.ny) * 0.45);
            const rad = radius * pf.r * triLobe;
            const vx = cx + ax[0] * (pf.s * radius) + (rVec[0] * ca + bVec[0] * sa) * rad;
            const vy = cy + ax[1] * (pf.s * radius) + (rVec[1] * ca + bVec[1] * sa) * rad;
            const vz = cz + ax[2] * (pf.s * radius) + (rVec[2] * ca + bVec[2] * sa) * rad;
            const nx = (rVec[0] * ca + bVec[0] * sa) * nSide + ax[0] * pf.ny;
            const ny = (rVec[1] * ca + bVec[1] * sa) * nSide + ax[1] * pf.ny;
            const nz = (rVec[2] * ca + bVec[2] * sa) * nSide + ax[2] * pf.ny;
            const nn = normalize3(nx, ny, nz);
            ring.push(builder.pushVertex(vx, vy, vz, nn[0], nn[1], nn[2], cR, cG, cB, 1.0, a / radialSegs, vUv));
        }
        baseIndices.push(ring);
    }
    for (let i = 0; i < profile.length - 1; i++) {
        const r0 = baseIndices[i], r1 = baseIndices[i + 1];
        for (let a = 0; a < radialSegs; a++) {
            builder.pushTri(r0[a], r0[a + 1], r1[a + 1]);
            builder.pushTri(r0[a], r1[a + 1], r1[a]);
        }
    }
}

/** Dry papery curved fibrous bract / burlap leaf-base sheath (mo dừa khô) cradling the crownshaft. */
function appendCurvedSheath(builder, ox, oy, oz, az, len, maxW, pitchStart, droop, colBase, colTip, rng) {
    const dx = Math.cos(az), dz = Math.sin(az);
    const sx = -dz, sz = dx;
    const segs = 5;
    const rows = [];
    for (let s = 0; s <= segs; s++) {
        const u = s / segs;
        const out = len * u * Math.cos(pitchStart - droop * u);
        const y = oy + len * u * Math.sin(pitchStart - droop * u);
        const hw = maxW * Math.sin(Math.pow(1.0 - u * 0.85, 0.7) * Math.PI * 0.5) * (s === segs ? 0.06 : 1.0);
        const cR = colBase[0] + (colTip[0] - colBase[0]) * u;
        const cG = colBase[1] + (colTip[1] - colBase[1]) * u;
        const cB = colBase[2] + (colTip[2] - colBase[2]) * u;
        const cup = 0.055 * (1.0 - u * 0.7);
        const jit = (rng() - 0.5) * 0.025;
        rows.push([
            builder.pushVertex(ox + dx * out - sx * hw, y + cup, oz + dz * out - sz * hw, dx * 0.4 - sx * 0.6, 0.6, dz * 0.4 - sz * 0.6, cR, cG, cB, 1.0, 0.0, u),
            builder.pushVertex(ox + dx * (out + jit), y, oz + dz * (out + jit), dx * 0.75, 0.5, dz * 0.75, cR * 0.9, cG * 0.9, cB * 0.9, 1.0, 0.5, u),
            builder.pushVertex(ox + dx * out + sx * hw, y + cup, oz + dz * out + sz * hw, dx * 0.4 + sx * 0.6, 0.6, dz * 0.4 + sz * 0.6, cR, cG, cB, 1.0, 1.0, u)
        ]);
    }
    for (let s = 0; s < segs; s++) {
        const a = rows[s], b = rows[s + 1];
        for (let k = 0; k < 2; k++) {
            builder.pushTri(a[k], b[k], b[k + 1]);
            builder.pushTri(a[k], b[k + 1], a[k + 1]);
        }
    }
}

function seededRng(seed) {
    let s = seed >>> 0;
    return () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 4294967296;
    };
}

/** Exact parabolic coconut fountain-arch spline matching real coastal palms (4293578 / 4313166). */
function evalFrondPoint(ox, oy, oz, f, u) {
    const dirX = Math.cos(f.az), dirZ = Math.sin(f.az);
    const along = f.len * (0.98 * u - 0.16 * u * u * u);
    const y = f.lift * f.len * u - f.droop * Math.pow(u, 2.08);
    // Gentle lateral wind sweep near outer tip for organic asymmetry
    const sideX = -dirZ, sideZ = dirX;
    const sweep = f.latSweep * u * u;
    return [
        ox + dirX * along + sideX * sweep,
        oy + y,
        oz + dirZ * along + sideZ * sweep
    ];
}

/** Adds one individual curved, gravity-drooping, sharp-tipped 3D coconut leaflet blade (5 tris). */
function appendDroopingLeaflet(builder, pBase, fDir, sideVec, sideSign, uFrond, len, hw0, outMag, fwdSweep, upKick, hangDrop, colBase, colTip, flex) {
    // 4 curved longitudinal stations: arches outward/slightly upward first, then plunges gracefully under gravity.
    const c = normalize3(
        sideVec[0] * sideSign * outMag + fDir[0] * fwdSweep,
        sideVec[1] * sideSign * outMag + fDir[1] * fwdSweep + upKick,
        sideVec[2] * sideSign * outMag + fDir[2] * fwdSweep
    );

    const pts = [];
    const widths = [hw0, hw0 * 0.94, hw0 * 0.56, 0.0];
    for (let s = 0; s < 4; s++) {
        const t = s / 3;
        const reach = len * (t * 0.88 - 0.14 * t * t);
        // Strong quadratic gravity hang gives the iconic pleated coconut-palm curtain fringe.
        const yDrop = -hangDrop * Math.pow(t, 1.85);
        pts.push([
            pBase[0] + c[0] * reach,
            pBase[1] + c[1] * reach + yDrop,
            pBase[2] + c[2] * reach
        ]);
    }

    // Approximate consistent blade normal facing mostly outward/upward toward sunlight.
    const ribSide = normalize3(
        fDir[0] * 0.88 - sideVec[0] * sideSign * 0.35,
        0.18,
        fDir[2] * 0.88 - sideVec[2] * sideSign * 0.35
    );
    const rows = [];
    for (let s = 0; s < 3; s++) {
        const t = s / 3;
        const p = pts[s];
        const hw = widths[s];
        const tan = normalize3(pts[s + 1][0] - p[0], pts[s + 1][1] - p[1], pts[s + 1][2] - p[2]);
        const nrm = normalize3(
            tan[1] * ribSide[2] - tan[2] * ribSide[1],
            tan[2] * ribSide[0] - tan[0] * ribSide[2],
            tan[0] * ribSide[1] - tan[1] * ribSide[0]
        );
        const nySign = nrm[1] >= -0.25 ? 1 : -1;
        const r = colBase[0] + (colTip[0] - colBase[0]) * t;
        const g = colBase[1] + (colTip[1] - colBase[1]) * t;
        const b = colBase[2] + (colTip[2] - colBase[2]) * t;
        const vL = builder.pushVertex(
            p[0] - ribSide[0] * hw, p[1] - ribSide[1] * hw, p[2] - ribSide[2] * hw,
            nrm[0] * nySign, nrm[1] * nySign, nrm[2] * nySign,
            r, g, b, flex, uFrond, t
        );
        const vR = builder.pushVertex(
            p[0] + ribSide[0] * hw, p[1] + ribSide[1] * hw, p[2] + ribSide[2] * hw,
            nrm[0] * nySign, nrm[1] * nySign, nrm[2] * nySign,
            r, g, b, flex, uFrond, t
        );
        rows.push([vL, vR]);
    }
    const pTip = pts[3];
    const tLast = normalize3(pTip[0] - pts[2][0], pTip[1] - pts[2][1], pTip[2] - pts[2][2]);
    const nTip = normalize3(
        tLast[1] * ribSide[2] - tLast[2] * ribSide[1],
        tLast[2] * ribSide[0] - tLast[0] * ribSide[2],
        tLast[0] * ribSide[1] - tLast[1] * ribSide[0]
    );
    const tipSign = nTip[1] >= -0.25 ? 1 : -1;
    const vTip = builder.pushVertex(
        pTip[0], pTip[1], pTip[2],
        nTip[0] * tipSign, nTip[1] * tipSign, nTip[2] * tipSign,
        colTip[0], colTip[1], colTip[2], flex, uFrond, 1.0
    );

    builder.pushTri(rows[0][0], rows[1][0], rows[1][1]);
    builder.pushTri(rows[0][0], rows[1][1], rows[0][1]);
    builder.pushTri(rows[1][0], rows[2][0], rows[2][1]);
    builder.pushTri(rows[1][0], rows[2][1], rows[1][1]);
    builder.pushTri(rows[2][0], vTip, rows[2][1]);
}

/**
 * Full botanical coconut palm crown matching screenshots 4293578 / 4313166 / 4331758:
 *   - 22 layered asymmetric fronds with real curved yellow-green 3D petioles/rachis
 *   - Bare woody petiole for u ∈ [0, 0.21] flaring wide at trunk apex
 *   - 34..42 pairs of individual curved gravity-drooping curtain leaflets per frond
 *   - u=0 locked rock-solid (flex=0.0) to stationary crownshaft; only blades sway in wind
 */
function appendBotanicalPalmCrown(stemBuilder, leafletBuilder, cx, cy, cz, seed, scale) {
    const rng = seededRng(Math.floor(seed * 10000) + 29);
    const golden = 2.399963229728653;
    const specs = [];

    // 3 upright emerging central spears rising cleanly out of crown heart
    for (let i = 0; i < 3; i++) {
        specs.push({
            tier: 'spear',
            az: i * 2.094 + (rng() - 0.5) * 0.55 + seed,
            len: (3.9 + rng() * 0.7) * scale,
            lift: 1.02 + rng() * 0.16,
            droop: 1.85 + rng() * 0.55,
            latSweep: (rng() - 0.5) * 0.45,
            twist: (rng() - 0.5) * 0.35,
            pairs: 36,
            hangScale: 0.46 + rng() * 0.18,
            baseYOff: 0.26 + rng() * 0.10,
            colBase: [0.16, 0.25, 0.03],
            colTip: [0.28, 0.36, 0.05]
        });
    }
    // 9 upper fountain-arching fronds cresting overhead
    for (let i = 0; i < 9; i++) {
        specs.push({
            tier: 'upper',
            az: i * golden + (rng() - 0.5) * 0.28 + seed * 0.9,
            len: (5.0 + rng() * 0.9) * scale,
            lift: 0.78 + rng() * 0.18,
            droop: 3.85 + rng() * 0.65,
            latSweep: (rng() - 0.5) * 0.68,
            twist: (rng() - 0.5) * 0.48,
            pairs: 46,
            hangScale: 0.74 + rng() * 0.22,
            baseYOff: 0.12 + rng() * 0.10,
            colBase: [0.10, 0.17, 0.022],
            colTip: [0.23, 0.31, 0.042]
        });
    }
    // 10 mature sweeping mid-canopy fronds plunging gracefully downward into lush overlapping curtains
    for (let i = 0; i < 10; i++) {
        specs.push({
            tier: 'mid',
            az: i * 0.628 + (rng() - 0.5) * 0.28 + seed * 1.4,
            len: (5.4 + rng() * 0.9) * scale,
            lift: 0.50 + rng() * 0.16,
            droop: 4.65 + rng() * 0.72,
            latSweep: (rng() - 0.5) * 0.80,
            twist: (rng() - 0.5) * 0.52,
            pairs: 50,
            hangScale: 0.96 + rng() * 0.24,
            baseYOff: 0.0 + rng() * 0.08,
            colBase: [0.085, 0.145, 0.020],
            colTip: [0.22, 0.28, 0.038]
        });
    }
    // 5 lower mature drooping skirt fronds framing the coconut bunches & trunk
    for (let i = 0; i < 5; i++) {
        specs.push({
            tier: 'lower',
            az: i * 1.256 + (rng() - 0.5) * 0.42 + seed * 0.6,
            len: (4.8 + rng() * 0.7) * scale,
            lift: 0.26 + rng() * 0.12,
            droop: 4.70 + rng() * 0.60,
            latSweep: (rng() - 0.5) * 0.60,
            twist: (rng() - 0.5) * 0.40,
            pairs: 44,
            hangScale: 1.02 + rng() * 0.22,
            baseYOff: -0.12 - rng() * 0.08,
            colBase: [0.10, 0.14, 0.022],
            colTip: [0.26, 0.25, 0.045]
        });
    }

    for (const f of specs) {
        const dirX = Math.cos(f.az), dirZ = Math.sin(f.az);
        const ox = cx + dirX * 0.08;
        const oy = cy + f.baseYOff;
        const oz = cz + dirZ * 0.08;

        // 1. Real 3D flared yellow-green petiole / tapering rachis spine (18 stations, flex=u^2)
        const stemSegs = 18;
        const stemPts = [];
        const stemRx = [];
        const stemRy = [];
        for (let s = 0; s <= stemSegs; s++) {
            const u = s / stemSegs;
            stemPts.push(evalFrondPoint(ox, oy, oz, f, u));
            // Thick fleshy clasping petiole base flaring wide at u=0, tapering to slender whip at u=1
            const baseFlare = Math.exp(-u * 10.0);
            const rCore = (0.046 * (1.0 - 0.80 * u) + 0.056 * baseFlare) * scale;
            stemRx.push(rCore * (1.15 + 0.55 * baseFlare));
            stemRy.push(rCore * 0.72);
        }
        appendTaperedTube(
            stemBuilder,
            stemPts,
            stemRx,
            stemRy,
            7,
            [0.24, 0.31, 0.042],
            [0.32, 0.38, 0.058],
            1.0,
            {
                alphaFn: (u) => u * u,
                uvXFn: (u) => u
            }
        );

        // 2. Individual curved gravity-drooping curtain leaflets attached directly along the rachis
        const uStart = f.tier === 'spear' ? 0.14 : 0.18;
        for (let i = 0; i < f.pairs; i++) {
            const v = i / (f.pairs - 1);
            const u = uStart + v * (0.988 - uStart);
            const pSpine = evalFrondPoint(ox, oy, oz, f, u);
            const pPrev = evalFrondPoint(ox, oy, oz, f, Math.max(0.0, u - 0.025));
            const pNext = evalFrondPoint(ox, oy, oz, f, Math.min(1.0, u + 0.025));
            const fDir = normalize3(pNext[0] - pPrev[0], pNext[1] - pPrev[1], pNext[2] - pPrev[2]);
            const baseSide = normalize3(-fDir[2], 0.0, fDir[0]);
            const tw = f.twist * (0.18 + 0.82 * v);
            const ct = Math.cos(tw), st = Math.sin(tw);
            const sideVec = normalize3(baseSide[0] * ct, st, baseSide[2] * ct);

            // Lush silhouette envelope: shorter near petiole, fuller hanging curtains mid-frond, wispy needles at tip
            const env = Math.sin(Math.pow(v, 0.50) * Math.PI);
            const tipTaper = 1.0 - 0.62 * Math.pow(v, 3.0);
            const baseLen = (f.tier === 'spear' ? 0.88 : f.tier === 'mid' ? 1.48 : 1.38) * scale * (0.26 + 0.74 * env) * (0.36 + 0.64 * tipTaper);
            const flex = u * u;

            for (const sideSign of [-1, 1]) {
                const len = baseLen * (0.86 + rng() * 0.26);
                const hw0 = (0.032 + 0.016 * env) * (1.0 - 0.42 * v) * scale * (0.88 + rng() * 0.24);
                const outMag = (f.tier === 'spear' ? 0.62 : 0.88) - 0.30 * v;
                const fwdSweep = (f.tier === 'spear' ? 0.78 : 0.34) + 0.56 * v + (rng() - 0.5) * 0.14;
                const upKick = (0.24 - 0.14 * v) + (rng() - 0.5) * 0.06;
                const hangDrop = len * f.hangScale * (0.58 + 0.48 * v + (rng() - 0.5) * 0.22);

                // Subtle organic color variance + occasional golden-brown dry edge tips on older lower fronds
                const dryHint = f.tier === 'lower' && rng() > 0.72;
                const tint = 0.88 + rng() * 0.24;
                const cBase = [f.colBase[0] * tint, f.colBase[1] * tint, f.colBase[2] * tint];
                const cTip = dryHint
                    ? [0.34 * tint, 0.24 * tint, 0.048]
                    : [f.colTip[0] * tint, f.colTip[1] * tint, f.colTip[2] * tint];

                const pAttach = [
                    pSpine[0] + sideVec[0] * sideSign * 0.012,
                    pSpine[1] + 0.008,
                    pSpine[2] + sideVec[2] * sideSign * 0.012
                ];
                appendDroopingLeaflet(
                    leafletBuilder, pAttach, fDir, sideVec, sideSign, u,
                    len, hw0, outMag, fwdSweep, upKick, hangDrop, cBase, cTip, flex
                );
            }
        }
    }
}

export function createIslandVegetation(app) {
    const device = app.graphicsDevice;
    const layout = buildVegetationLayout(sampleCoastHeight, sampleCoastNormal);

    const barkTex = createPalmBarkTexture(device);
    const shadowHeightTex = createShadowHeightTexture(device);

    const barkBuilder = new MeshBuilder();
    const fibrousBuilder = new MeshBuilder();
    const stemBuilder = new MeshBuilder();
    const coconutBuilder = new MeshBuilder();
    const leafletBuilder = new MeshBuilder();

    for (const p of layout.palms) {
        const segs = 34;
        const pts = [];
        const rxArr = [];
        const ryArr = [];
        const dirX = Math.cos(p.leanYaw);
        const dirZ = Math.sin(p.leanYaw);
        const sideX = -dirZ;
        const sideZ = dirX;

        // Extra deeply seated flared root-anchor skirt (-0.55m) ensures zero gap on steep dune slopes.
        pts.push([p.x, p.y - 0.55, p.z]);
        rxArr.push(p.radius * 2.55);
        ryArr.push(p.radius * 2.55);
        for (let i = 0; i <= segs; i++) {
            const t = i / segs;
            const tp = samplePalmTrunkPoint(p, t);
            pts.push([tp.x, tp.y, tp.z]);
            const ringBump = 1.0 + 0.034 * Math.sin(t * 116.0 + p.phase) + 0.018 * Math.sin(t * 53.0);
            const r = tp.radius * ringBump;
            rxArr.push(r);
            ryArr.push(r);
        }

        appendTaperedTube(
            barkBuilder, pts, rxArr, ryArr, 28,
            [0.84, 0.78, 0.69], [1.02, 0.96, 0.87], 2.2,
            { rootFlarePhase: p.phase, gnarl: 0.028, alphaFn: (t) => t, uvXFn: () => null }
        );

        const tip = pts[pts.length - 1];
        // Short rough crown junction hidden neatly beneath overlapping yellow-green petiole bases & burlap bracts
        const collarPts = [
            [tip[0], tip[1] - 0.34, tip[2]],
            [tip[0], tip[1] - 0.08, tip[2]],
            [tip[0], tip[1] + 0.16, tip[2]],
            [tip[0], tip[1] + 0.36, tip[2]]
        ];
        appendTaperedTube(
            barkBuilder, collarPts,
            [p.radius * 0.56, p.radius * 0.76, p.radius * 0.68, p.radius * 0.34],
            [p.radius * 0.56, p.radius * 0.76, p.radius * 0.68, p.radius * 0.34],
            16, [0.46, 0.36, 0.24], [0.54, 0.44, 0.28], 0.4,
            { alphaFn: () => 0.94, uvXFn: () => null }
        );

        const rng = seededRng(Math.floor(p.phase * 1000) + 91);

        // Layered dry tan-straw fibrous burlap sheaths (mo dừa khô) tucked snugly around the green petiole bases
        for (let sh = 0; sh < 8; sh++) {
            const saz = p.phase + (sh / 8) * Math.PI * 2 + (rng() - 0.5) * 0.30;
            const sy = tip[1] - 0.14 + (sh % 3) * 0.12;
            appendCurvedSheath(
                fibrousBuilder,
                tip[0] + Math.cos(saz) * 0.15,
                sy,
                tip[2] + Math.sin(saz) * 0.15,
                saz,
                0.48 + rng() * 0.22,
                0.11 + rng() * 0.055,
                0.08 - (sh % 3) * 0.22,
                0.92 + rng() * 0.35,
                [0.34, 0.22, 0.10],
                [0.52, 0.36, 0.18],
                rng
            );
        }

        // 3 compact hanging coconut bunches on curved yellow-green branched stalks + woody brown boat spathes (4331758)
        for (let b = 0; b < 3; b++) {
            const bunchAng = p.phase + b * 2.094 + (rng() - 0.5) * 0.36;
            const bdx = Math.cos(bunchAng), bdz = Math.sin(bunchAng);
            const bsx = -bdz, bsz = bdx;
            const stalkStart = [tip[0] + bdx * 0.14, tip[1] - 0.12 - (b % 2) * 0.08, tip[2] + bdz * 0.14];
            const stalkMid = [tip[0] + bdx * 0.40, tip[1] - 0.34 - (b % 2) * 0.10, tip[2] + bdz * 0.40];
            const stalkEnd = [tip[0] + bdx * 0.56, tip[1] - 0.72 - (b % 2) * 0.14, tip[2] + bdz * 0.56];
            appendTaperedTube(
                stemBuilder, [stalkStart, stalkMid, stalkEnd],
                [0.036, 0.028, 0.018], [0.036, 0.028, 0.018], 6,
                [0.26, 0.34, 0.045], [0.34, 0.38, 0.06], 0.5,
                { alphaFn: () => 0.0, uvXFn: (t) => t }
            );

            // Long pointed dry woody boat-shaped spathe (mo hoa dừa khô) extending diagonally beside each bunch
            appendCurvedSheath(
                fibrousBuilder,
                tip[0] + bdx * 0.22 + bsx * 0.08,
                tip[1] - 0.22 - (b % 2) * 0.08,
                tip[2] + bdz * 0.22 + bsz * 0.08,
                bunchAng + 0.38 * (b % 2 === 0 ? 1 : -1),
                0.84 + rng() * 0.20,
                0.075,
                -0.42,
                0.42,
                [0.28, 0.18, 0.085],
                [0.44, 0.30, 0.15],
                rng
            );

            // Compact cluster of 9 tightly packed 3-sided calyx-capped coconuts touching naturally around the stalk
            const clusterCx = stalkEnd[0];
            const clusterCy = stalkEnd[1] - 0.02;
            const clusterCz = stalkEnd[2];
            const slots = [
                [0.0, 0.14, 0.0],
                [0.17, 0.06, 0.10],
                [-0.17, 0.04, 0.11],
                [0.02, 0.05, -0.18],
                [0.16, -0.11, -0.10],
                [-0.15, -0.13, -0.09],
                [0.03, -0.12, 0.18],
                [0.09, -0.25, 0.04],
                [-0.08, -0.24, -0.05]
            ];
            for (let c = 0; c < slots.length; c++) {
                const sl = slots[c];
                const rotC = Math.cos(bunchAng), rotS = Math.sin(bunchAng);
                const ox = sl[0] * rotC - sl[2] * rotS + (rng() - 0.5) * 0.03;
                const oz = sl[0] * rotS + sl[2] * rotC + (rng() - 0.5) * 0.03;
                const oy = sl[1] + (rng() - 0.5) * 0.03;
                const cr = 0.128 + rng() * 0.028;

                // Fine pale yellow-green twig connecting each coconut cleanly to the main fruit stalk
                appendTaperedTube(
                    stemBuilder,
                    [stalkMid, [clusterCx + ox * 0.8, clusterCy + oy + cr * 0.65, clusterCz + oz * 0.8]],
                    [0.011, 0.008], [0.011, 0.008], 5,
                    [0.32, 0.36, 0.05], [0.28, 0.30, 0.04], 0.3,
                    { alphaFn: () => 0.0, uvXFn: (t) => t }
                );

                const pal = c % 4 === 0
                    ? [0.24, 0.34, 0.035]
                    : c % 4 === 1
                        ? [0.32, 0.38, 0.042]
                        : c % 4 === 2
                            ? [0.38, 0.34, 0.045]
                            : [0.29, 0.28, 0.04];
                appendTrigonousCoconut(
                    coconutBuilder,
                    clusterCx + ox,
                    clusterCy + oy,
                    clusterCz + oz,
                    ox * 0.55 + (rng() - 0.5) * 0.22,
                    -1.0,
                    oz * 0.55 + (rng() - 0.5) * 0.22,
                    cr,
                    pal
                );
            }
        }

        appendBotanicalPalmCrown(stemBuilder, leafletBuilder, tip[0], tip[1] + 0.08, tip[2], p.phase, p.tint);
    }

    const barkMat = new ShaderMaterial({
        uniqueName: 'CleanPalmBark_v4',
        attributes: {
            vertex_position: SEMANTIC_POSITION,
            vertex_normal: SEMANTIC_NORMAL,
            vertex_texCoord0: SEMANTIC_TEXCOORD0,
            vertex_color: SEMANTIC_COLOR
        },
        vertexGLSL: STATIC_VS,
        fragmentGLSL: BARK_FS
    });
    barkMat.cull = CULLFACE_BACK;
    barkMat.setParameter('uBarkTex', barkTex);

    const fibrousMat = new ShaderMaterial({
        uniqueName: 'CleanPalmFibrous_v1',
        attributes: {
            vertex_position: SEMANTIC_POSITION,
            vertex_normal: SEMANTIC_NORMAL,
            vertex_texCoord0: SEMANTIC_TEXCOORD0,
            vertex_color: SEMANTIC_COLOR
        },
        vertexGLSL: STATIC_VS,
        fragmentGLSL: FIBROUS_FS
    });
    fibrousMat.cull = CULLFACE_NONE;
    fibrousMat.setParameter('uBarkTex', barkTex);

    const coconutMat = new ShaderMaterial({
        uniqueName: 'CleanPalmCoconuts_v2',
        attributes: {
            vertex_position: SEMANTIC_POSITION,
            vertex_normal: SEMANTIC_NORMAL,
            vertex_texCoord0: SEMANTIC_TEXCOORD0,
            vertex_color: SEMANTIC_COLOR
        },
        vertexGLSL: STATIC_VS,
        fragmentGLSL: COCONUT_FS
    });
    coconutMat.cull = CULLFACE_BACK;

    const stemMat = new ShaderMaterial({
        uniqueName: 'CleanPalmStems_v1',
        attributes: {
            vertex_position: SEMANTIC_POSITION,
            vertex_normal: SEMANTIC_NORMAL,
            vertex_texCoord0: SEMANTIC_TEXCOORD0,
            vertex_color: SEMANTIC_COLOR
        },
        vertexGLSL: FROND_SWAY_VS,
        fragmentGLSL: STEM_FS
    });
    stemMat.cull = CULLFACE_BACK;

    const leafletMat = new ShaderMaterial({
        uniqueName: 'CleanPalmLeaflets_v4',
        attributes: {
            vertex_position: SEMANTIC_POSITION,
            vertex_normal: SEMANTIC_NORMAL,
            vertex_texCoord0: SEMANTIC_TEXCOORD0,
            vertex_color: SEMANTIC_COLOR
        },
        vertexGLSL: FROND_SWAY_VS,
        fragmentGLSL: LEAFLET_FS
    });
    leafletMat.cull = CULLFACE_NONE;

    const barkMesh = barkBuilder.idx.length > 0 ? barkBuilder.toMesh(device) : null;
    const fibrousMesh = fibrousBuilder.idx.length > 0 ? fibrousBuilder.toMesh(device) : null;
    const stemMesh = stemBuilder.idx.length > 0 ? stemBuilder.toMesh(device) : null;
    const coconutMesh = coconutBuilder.idx.length > 0 ? coconutBuilder.toMesh(device) : null;
    const leafletMesh = leafletBuilder.idx.length > 0 ? leafletBuilder.toMesh(device) : null;

    const meshInstances = [];
    if (barkMesh) meshInstances.push(new MeshInstance(barkMesh, barkMat));
    if (fibrousMesh) meshInstances.push(new MeshInstance(fibrousMesh, fibrousMat));
    if (stemMesh) meshInstances.push(new MeshInstance(stemMesh, stemMat));
    if (coconutMesh) meshInstances.push(new MeshInstance(coconutMesh, coconutMat));
    if (leafletMesh) meshInstances.push(new MeshInstance(leafletMesh, leafletMat));

    const entity = new Entity('IslandVegetation');
    entity.addComponent('render', {
        meshInstances,
        castShadows: false,
        receiveShadows: false
    });
    app.root.addChild(entity);

    // Real stencil-deduplicated sun-projected geometry shadows (zero double-darkening, zero alpha-aliasing)
    const shadowStencil = new StencilParameters({
        func: FUNC_NOTEQUAL,
        ref: 2,
        fail: STENCILOP_KEEP,
        zfail: STENCILOP_KEEP,
        zpass: STENCILOP_REPLACE,
        readMask: 0xff,
        writeMask: 0xff
    });
    const makeShadowMat = (name, isFrond) => {
        const m = new ShaderMaterial({
            uniqueName: name,
            attributes: {
                vertex_position: SEMANTIC_POSITION,
                vertex_texCoord0: SEMANTIC_TEXCOORD0,
                vertex_color: SEMANTIC_COLOR
            },
            vertexGLSL: PALM_SHADOW_VS,
            fragmentGLSL: PALM_SHADOW_FS
        });
        m.blendType = BLEND_MULTIPLICATIVE;
        m.stencilFront = shadowStencil;
        m.stencilBack = shadowStencil;
        m.depthWrite = false;
        m.depthTest = true;
        m.cull = CULLFACE_NONE;
        m.setParameter('uSunDir', new Float32Array([0.35, 0.55, 0.75]));
        m.setParameter('uTime', 0.0);
        m.setParameter('uIsFrond', isFrond ? 1.0 : 0.0);
        m.setParameter('uHeightTex', shadowHeightTex);
        return m;
    };

    const staticShadowMat = makeShadowMat('CleanPalmStaticShadow_v2', false);
    const frondShadowMat = makeShadowMat('CleanPalmFrondShadow_v2', true);
    const shadowMis = [];
    for (const [mesh, mat] of [
        [barkMesh, staticShadowMat],
        [fibrousMesh, staticShadowMat],
        [coconutMesh, staticShadowMat],
        [stemMesh, frondShadowMat],
        [leafletMesh, frondShadowMat]
    ]) {
        if (!mesh) continue;
        const mi = new MeshInstance(mesh, mat);
        mi.castShadows = false;
        mi.receiveShadows = false;
        mi.cull = false;
        shadowMis.push(mi);
    }
    const shadowEntity = new Entity('PalmProjectedShadows');
    shadowEntity.addComponent('render', {
        meshInstances: shadowMis,
        castShadows: false,
        receiveShadows: false
    });
    app.root.addChild(shadowEntity);

    const allMats = [barkMat, fibrousMat, coconutMat, stemMat, leafletMat];
    const swayMats = [stemMat, leafletMat];
    const shadowMats = [staticShadowMat, frondShadowMat];
    let elapsed = 0;

    return {
        entity,
        shadowEntity,
        palms: layout.palms,
        palmColliders: buildPalmColliders(layout.palms),
        counts: {
            palms: layout.palms.length,
            trees: 0,
            shrubs: 0,
            grass: 0
        },
        syncSky(skySystem) {
            for (const m of allMats) {
                m.setParameter('uSkyViewLut', skySystem.skyViewTexture);
                m.setParameter('uSunDir', skySystem.sunDirectionArray);
                m.setParameter('uSunColor', skySystem.sunColorArray);
                m.setParameter('uSunIntensity', skySystem.sunIntensity);
                m.setParameter('uHaze', skySystem.params.haze);
            }
            for (const m of shadowMats) {
                m.setParameter('uSunDir', skySystem.sunDirectionArray);
            }
        },
        update(dt) {
            elapsed += dt;
            for (const m of swayMats) {
                m.setParameter('uTime', elapsed);
            }
            for (const m of shadowMats) {
                m.setParameter('uTime', elapsed);
            }
        }
    };
}
