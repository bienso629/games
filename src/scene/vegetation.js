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
import { buildVegetationLayout } from './vegetationPlan.js';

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

/** High-detail weathered silver-taupe ringed coconut palm bark texture with organic crescent leaf scars. */
function createPalmBarkTexture(device) {
    return createCanvasTexture(device, 512, 1024, (ctx, w, h) => {
        const bg = ctx.createLinearGradient(0, 0, 0, h);
        bg.addColorStop(0.0, '#786d5f');
        bg.addColorStop(0.25, '#928574');
        bg.addColorStop(0.65, '#8a7e6e');
        bg.addColorStop(1.0, '#6a5d4e');
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, w, h);

        let s = 314159;
        const rng = () => {
            s = (s * 1664525 + 1013904223) >>> 0;
            return s / 4294967296;
        };

        // Soft mottled lichen & salt-bleached vertical patches (wrapped horizontally for seamless cylinders)
        for (let i = 0; i < 140; i++) {
            const x = rng() * w;
            const y = rng() * h;
            const rx = 14 + rng() * 34;
            const ry = 24 + rng() * 88;
            const rot = (rng() - 0.5) * 0.2;
            const light = rng() > 0.45;
            ctx.fillStyle = light
                ? `rgba(182, 174, 158, ${0.05 + rng() * 0.08})`
                : `rgba(58, 50, 42, ${0.06 + rng() * 0.10})`;
            for (const ox of [-w, 0, w]) {
                if (x + ox + rx < 0 || x + ox - rx > w) continue;
                ctx.beginPath();
                ctx.ellipse(x + ox, y, rx, ry, rot, 0, Math.PI * 2);
                ctx.fill();
            }
        }

        // Fine vertical fibrous bark strands
        for (let i = 0; i < 1100; i++) {
            const x = rng() * w;
            const y = rng() * h;
            const len = 18 + rng() * 72;
            const shade = Math.floor(88 + rng() * 74);
            ctx.strokeStyle = `rgba(${shade}, ${shade - 10}, ${shade - 22}, ${0.11 + rng() * 0.16})`;
            ctx.lineWidth = 0.8 + rng() * 1.4;
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.lineTo(x + (rng() - 0.5) * 3.5, y + len);
            ctx.stroke();
        }

        // Overlapping organic leaf-scar rings (strictly periodic across x=0..w so zero UV seam appears!)
        let yCursor = 0;
        let rIdx = 0;
        while (yCursor < h) {
            const bandH = 22 + rng() * 18;
            const y0 = yCursor;
            const phase = rng() * Math.PI * 2;
            const waveAmp = 2.0 + rng() * 3.2;

            // Subtle warm weathered band fill
            ctx.fillStyle = `rgba(${128 + Math.floor(rng() * 32)}, ${116 + Math.floor(rng() * 26)}, ${100 + Math.floor(rng() * 22)}, ${0.16 + rng() * 0.14})`;
            ctx.fillRect(0, y0, w, bandH * 0.58);

            // Soft sunlit lip ridge (step 8 divides 512 evenly so ring closes smoothly at u=1)
            ctx.strokeStyle = `rgba(188, 178, 158, ${0.28 + rng() * 0.22})`;
            ctx.lineWidth = 2.2 + rng() * 2.4;
            ctx.beginPath();
            for (let x = 0; x <= w; x += 8) {
                const ang = (x / w) * Math.PI * 2;
                const wy = y0 + Math.sin(ang + phase) * waveAmp + Math.cos(ang * 2.0 + rIdx) * 1.8;
                if (x === 0) ctx.moveTo(x, wy);
                else ctx.lineTo(x, wy);
            }
            ctx.stroke();

            // Natural broken crevice shadow directly beneath scar ridge
            ctx.strokeStyle = `rgba(62, 53, 44, ${0.28 + rng() * 0.24})`;
            ctx.lineWidth = 2.0 + rng() * 2.2;
            ctx.beginPath();
            for (let x = 0; x <= w; x += 8) {
                const ang = (x / w) * Math.PI * 2;
                const wy = y0 + 5.0 + Math.sin(ang + phase) * waveAmp + Math.cos(ang * 2.0 + rIdx) * 1.8;
                if (x === 0) ctx.moveTo(x, wy);
                else ctx.lineTo(x, wy);
            }
            ctx.stroke();

            yCursor += bandH;
            rIdx += 1;
        }
    }, 'ProceduralPalmBarkTex', true);
}

/** Lush 2048x1024 pinnate coconut palm frond texture with glossy curved leaflets and natural sunlit slits. */
function createPalmFrondTexture(device) {
    return createCanvasTexture(device, 2048, 1024, (ctx, w, h) => {
        const midY = h * 0.5;
        let s = 77123;
        const rng = () => {
            s = (s * 1664525 + 1013904223) >>> 0;
            return s / 4294967296;
        };

        // Stout woody olive-ochre petiole stalk & central tapering rachis midrib
        for (let seg = 0; seg < 96; seg++) {
            const t = seg / 95;
            const x0 = seg * (w / 95);
            const x1 = (seg + 1) * (w / 95) + 1;
            const rr = Math.floor(118 + t * 18);
            const gg = Math.floor(126 + t * 24);
            const bb = Math.floor(46 + t * 8);
            ctx.strokeStyle = `rgb(${rr}, ${gg}, ${bb})`;
            ctx.lineWidth = 28 * Math.pow(1 - t * 0.84, 1.15);
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(x0, midY);
            ctx.lineTo(x1, midY);
            ctx.stroke();
        }

        // 54 pairs of broad curving tapering palm leaflets with rich natural overlap and soft sunlit slits
        const pairs = 54;
        for (let i = 0; i < pairs; i++) {
            const t = i / (pairs - 1);
            const xBase = 160 + t * (w - 190); // Authentic woody petiole base before leaflets begin
            const envelope = Math.sin(Math.pow(t, 0.54) * Math.PI);
            const baseLen = (h * 0.49) * (0.34 + 0.66 * envelope);

            for (const side of [-1, 1]) {
                const len = baseLen * (0.88 + rng() * 0.22);
                const sweep = 76 + t * 148 + (rng() - 0.5) * 28;
                const width = (22.5 - t * 7.2) * (0.86 + rng() * 0.28);
                const droopCurve = 0.55 + rng() * 0.14;
                const jitterX = (rng() - 0.5) * 6.0;

                const r = Math.floor(62 + t * 44 + (rng() - 0.5) * 16);
                const g = Math.floor(94 + t * 44 + (rng() - 0.5) * 18);
                const b = Math.floor(30 + (1 - t) * 14 + (rng() - 0.5) * 8);

                const tipX = xBase + sweep;
                const tipY = midY + side * len;
                const grad = ctx.createLinearGradient(xBase, midY, tipX, tipY);
                grad.addColorStop(0.0, `rgb(${Math.max(32, r - 18)}, ${Math.max(54, g - 22)}, ${Math.max(16, b - 8)})`);
                grad.addColorStop(0.32, `rgb(${r}, ${g + 8}, ${b})`);
                grad.addColorStop(0.74, `rgb(${Math.min(255, r + 20)}, ${Math.min(255, g + 26)}, ${Math.min(255, b + 6)})`);
                grad.addColorStop(1.0, `rgb(${Math.min(255, r + 34)}, ${Math.min(255, g + 30)}, ${Math.min(255, b + 8)})`);

                ctx.fillStyle = grad;
                ctx.beginPath();
                ctx.moveTo(xBase + jitterX - width * 0.50, midY - side * 2);
                ctx.quadraticCurveTo(
                    xBase + sweep * 0.38 - width * 0.22,
                    midY + side * len * droopCurve,
                    tipX,
                    tipY
                );
                ctx.quadraticCurveTo(
                    xBase + sweep * 0.36 + width * 0.90,
                    midY + side * len * (droopCurve - 0.08),
                    xBase + jitterX + width * 0.68,
                    midY + side * 2
                );
                ctx.closePath();
                ctx.fill();

                // Soft bright waxy mid-vein highlight down each leaflet
                ctx.strokeStyle = `rgba(${Math.min(255, r + 48)}, ${Math.min(255, g + 54)}, ${Math.min(255, b + 20)}, 0.44)`;
                ctx.lineWidth = Math.max(1.5, 3.0 * (1 - t * 0.42));
                ctx.beginPath();
                ctx.moveTo(xBase + jitterX + width * 0.08, midY);
                ctx.quadraticCurveTo(
                    xBase + sweep * 0.38 + width * 0.26,
                    midY + side * len * (droopCurve - 0.04),
                    tipX,
                    tipY
                );
                ctx.stroke();
            }
        }
    }, 'ProceduralPalmFrondTex', false);
}

const BARK_VS = /* glsl */ `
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
    float swayAmt = clamp(vertex_color.a, 0.0, 1.0);
    vec3 p = vertex_position;
    float gust = sin(uTime * 1.15 + p.x * 0.11 + p.z * 0.09);
    p.x += gust * 0.28 * swayAmt * swayAmt;
    p.z += cos(uTime * 0.92 + p.x * 0.10) * 0.20 * swayAmt * swayAmt;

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
    // Finite-difference relief shading from bark luminance so sunlight sculpts every leaf-scar ring.
    float h0 = dot(barkSample, vec3(0.299, 0.587, 0.114));
    float hu = dot(pow(max(texture2D(uBarkTex, vUv + vec2(0.004, 0.0)).rgb, vec3(0.0)), vec3(2.2)), vec3(0.299, 0.587, 0.114));
    float hv = dot(pow(max(texture2D(uBarkTex, vUv + vec2(0.0, 0.003)).rgb, vec3(0.0)), vec3(2.2)), vec3(0.299, 0.587, 0.114));
    vec3 tang = normalize(cross(vec3(0.0, 1.0, 0.0), baseN) + vec3(1e-4, 0.0, 0.0));
    vec3 bitang = normalize(cross(baseN, tang));
    vec3 N = normalize(baseN + tang * (h0 - hu) * 3.1 + bitang * (h0 - hv) * 4.4);

    vec3 L = normalize(uSunDir);
    vec3 V = normalize(view_position - vWorldPos);

    // Subtle sand-dusted buttress base and soft ambient occlusion right under the fronds.
    float baseAO = mix(0.76, 1.0, smoothstep(0.0, 0.11, vColor.a));
    float crownShade = mix(1.0, 0.72, smoothstep(0.84, 0.99, vColor.a));
    vec3 albedo = barkSample * vColor.rgb * baseAO * crownShade;

    float sunVis = smoothstep(-0.02, 0.09, L.y);
    float NdotL = max(dot(N, L), 0.0);
    vec3 direct = (albedo / PI) * uSunColor * uSunIntensity * 0.90 * NdotL * sunVis;
    vec3 skyAmb = sampleSkyAmb(vec3(N.x, max(N.y, 0.2), N.z)) * 0.80;
    vec3 sandBounce = vec3(0.32, 0.27, 0.19) * max(-N.y * 0.5 + 0.5, 0.0) * 0.85 * sunVis;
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

    vec3 albedo = vColor.rgb;
    float sunVis = smoothstep(-0.02, 0.09, L.y);
    float wrapNdotL = clamp((dot(N, L) + 0.24) / 1.24, 0.0, 1.0);
    float spec = pow(max(dot(N, H), 0.0), 40.0) * 0.26 * max(dot(N, L), 0.0) * sunVis;
    vec3 direct = (albedo / PI) * uSunColor * uSunIntensity * 0.85 * wrapNdotL * sunVis + uSunColor * uSunIntensity * spec;
    vec3 skyAmb = sampleSkyAmb(vec3(N.x, max(N.y, 0.22), N.z)) * 0.58;
    vec3 sandBounce = vec3(0.24, 0.21, 0.14) * max(-N.y * 0.5 + 0.5, 0.0) * 0.48 * sunVis;
    vec3 color = direct + albedo * (skyAmb + sandBounce);

    float dist = length(view_position - vWorldPos);
    float aerial = 1.0 - exp(-dist * (0.00032 + 0.00028 * uHaze));
    vec3 horizon = sampleSkyAmb(normalize(vec3(-V.x, max(-V.y, 0.015), -V.z)));
    color = mix(color, horizon, clamp(aerial * 0.86, 0.0, 1.0));
    gl_FragColor = vec4(color, 1.0);
}
`;

const FOLIAGE_VS = /* glsl */ `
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
    float waveA = sin(uTime * 1.4 + p.x * 0.18 + p.z * 0.15);
    float waveB = cos(uTime * 2.3 + p.z * 0.28 - p.x * 0.14);
    p.x += waveA * 0.34 * flex;
    p.y += waveB * 0.14 * flex;
    p.z += waveB * 0.22 * flex;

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

const FOLIAGE_FS = /* glsl */ `
precision highp float;
#ifdef PREPASS_PASS
#include "floatAsUintPS"
varying float vLinearDepth;
#endif

uniform sampler2D uAlbedoTex;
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
    vec4 tex = texture2D(uAlbedoTex, vUv);
    float distCam = length(view_position - vWorldPos);
    float alphaBoost = 1.0 + clamp((distCam - 45.0) * 0.008, 0.0, 0.72);
    if (tex.a * alphaBoost < 0.26) discard;

    #ifdef PREPASS_PASS
    gl_FragColor = float2vec4(vLinearDepth);
    return;
    #endif

    vec3 N = normalize(gl_FrontFacing ? vWorldNormal : -vWorldNormal);
    vec3 L = normalize(uSunDir);
    vec3 V = normalize(view_position - vWorldPos);
    vec3 H = normalize(L + V);

    vec3 albedo = pow(max(tex.rgb, vec3(0.0)), vec3(2.2)) * vColor.rgb;
    float sunVis = smoothstep(-0.02, 0.09, L.y);
    float wrapNdotL = clamp((dot(N, L) + 0.56) / 1.56, 0.0, 1.0);
    // Waxy coconut frond sheen catching bright tropical sunlight + golden backlit SSS
    float waxSpec = pow(max(dot(N, H), 0.0), 22.0) * 0.18 * max(dot(N, L), 0.0);
    float sss = pow(clamp(dot(V, -L), 0.0, 1.0), 2.2) * 0.95;
    vec3 sunLit = ((albedo / PI) * (1.02 * wrapNdotL + sss) + vec3(waxSpec)) * uSunColor * uSunIntensity * sunVis;

    float crownAo = mix(0.66, 1.0, smoothstep(0.0, 0.34, vUv.x));
    vec3 skyAmb = sampleSkyAmb(vec3(N.x, max(N.y, 0.20), N.z)) * 1.18 * crownAo;
    vec3 sandBounce = vec3(0.32, 0.28, 0.19) * 0.72 * sunVis;
    vec3 color = sunLit + albedo * (skyAmb + sandBounce);

    float aerial = 1.0 - exp(-distCam * (0.00032 + 0.00028 * uHaze));
    vec3 horizon = sampleSkyAmb(normalize(vec3(-V.x, max(-V.y, 0.015), -V.z)));
    color = mix(color, horizon, clamp(aerial * 0.86, 0.0, 1.0));
    gl_FragColor = vec4(color, 1.0);
}
`;

// Real stencil-deduplicated sun-projected geometry shadow matching exact dune curvature & wind sway.
const PALM_SHADOW_VS = /* glsl */ `
attribute vec3 vertex_position;
attribute vec2 vertex_texCoord0;
attribute vec4 vertex_color;

uniform mat4 matrix_viewProjection;
uniform sampler2D uHeightTex;
uniform vec3 uSunDir;
uniform float uTime;
uniform float uIsFrond;

varying vec2 vUv;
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
        p.x += sin(uTime * 1.4 + p.x * 0.18 + p.z * 0.15) * 0.34 * flex;
        p.y += cos(uTime * 2.3 + p.z * 0.28 - p.x * 0.14) * 0.14 * flex;
        p.z += cos(uTime * 2.3 + p.z * 0.28 - p.x * 0.14) * 0.22 * flex;
    } else {
        float swayAmt = clamp(vertex_color.a, 0.0, 1.0);
        p.x += sin(uTime * 1.15 + p.x * 0.11 + p.z * 0.09) * 0.28 * swayAmt * swayAmt;
        p.z += cos(uTime * 0.92 + p.x * 0.10) * 0.20 * swayAmt * swayAmt;
    }

    vec3 L = normalize(uSunDir);
    float ly = max(L.y, 0.11);
    float groundApprox = sampleMeshGround(p.xz);
    float t = clamp((p.y - groundApprox) / ly, 0.0, 42.0);
    // Two fixed-point projection steps lock shadow cleanly onto exact rendered dune mesh triangles.
    vec2 hitXZ = p.xz - L.xz * t;
    float hHit = sampleMeshGround(hitXZ);
    t = clamp((p.y - hHit) / ly, 0.0, 42.0);
    hitXZ = p.xz - L.xz * t;
    hHit = sampleMeshGround(hitXZ);

    float lift = mix(0.038, 0.095, smoothstep(0.0, 10.0, t));
    vec3 proj = vec3(hitXZ.x, hHit + lift, hitXZ.y);

    float sunVis = smoothstep(0.02, 0.13, L.y);
    float distFade = 1.0 - smoothstep(28.0, 41.5, t);
    vUv = vertex_texCoord0;
    vFade = sunVis * distFade;
    vProjY = hHit;
    gl_Position = matrix_viewProjection * vec4(proj, 1.0);
}
`;

const PALM_SHADOW_FS = /* glsl */ `
precision highp float;
uniform sampler2D uAlbedoTex;
uniform float uIsFrond;
varying vec2 vUv;
varying float vFade;
varying float vProjY;

void main() {
    if (uIsFrond > 0.5) {
        if (texture2D(uAlbedoTex, vUv).a < 0.28) discard;
    }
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

function appendRingedTrunk(builder, points, radii, radialSegs, colBase, colTop, uvVScale = 1.0, rootFlarePhase = null) {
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

        const rad = radii[i];
        const r = colBase[0] + (colTop[0] - colBase[0]) * t;
        const g = colBase[1] + (colTop[1] - colBase[1]) * t;
        const b = colBase[2] + (colTop[2] - colBase[2]) * t;

        const ring = [];
        const buttressEnv = rootFlarePhase !== null ? Math.exp(-t * 14.0) : 0.0;
        for (let a = 0; a <= radialSegs; a++) {
            const ang = (a / radialSegs) * Math.PI * 2;
            const ca = Math.cos(ang), sa = Math.sin(ang);
            const lobe = rootFlarePhase !== null
                ? 1.0 + buttressEnv * (0.14 * Math.sin(ang * 5.0 + rootFlarePhase) + 0.08 * Math.cos(ang * 3.0 - rootFlarePhase))
                : 1.0;
            const nx = rx * ca + bx * sa;
            const ny = ry * ca + by * sa;
            const nz = rz * ca + bz * sa;
            ring.push(builder.pushVertex(
                p[0] + nx * rad * lobe, p[1] + ny * rad * lobe, p[2] + nz * rad * lobe,
                nx, ny, nz, r, g, b, t, a / radialSegs, t * uvVScale
            ));
        }
        baseIndices.push(ring);
    }

    for (let i = 0; i < ringCount - 1; i++) {
        const r0 = baseIndices[i];
        const r1 = baseIndices[i + 1];
        for (let a = 0; a < radialSegs; a++) {
            // Outward-facing CCW winding for right-handed {R, B=T×R, T} frame so front cylinder walls render.
            builder.pushTri(r0[a], r0[a + 1], r1[a + 1]);
            builder.pushTri(r0[a], r1[a + 1], r1[a]);
        }
    }
}

function appendCoconut(builder, cx, cy, cz, radius, color, swayAlpha) {
    const pts = [
        [cx, cy - radius * 1.24, cz],
        [cx, cy - radius * 0.65, cz],
        [cx, cy + radius * 0.12, cz],
        [cx, cy + radius * 0.78, cz],
        [cx, cy + radius * 1.18, cz]
    ];
    const rads = [radius * 0.18, radius * 0.88, radius * 1.02, radius * 0.84, radius * 0.18];
    const ringCount = pts.length;
    const radialSegs = 9;
    const baseIndices = [];
    for (let i = 0; i < ringCount; i++) {
        const p = pts[i];
        const rad = rads[i];
        const ny = (i / (ringCount - 1)) * 2.0 - 1.0;
        const nSide = Math.sqrt(Math.max(0.04, 1.0 - ny * ny));
        const ring = [];
        for (let a = 0; a <= radialSegs; a++) {
            const ang = (a / radialSegs) * Math.PI * 2;
            const ca = Math.cos(ang), sa = Math.sin(ang);
            ring.push(builder.pushVertex(
                p[0] + ca * rad, p[1], p[2] + sa * rad,
                ca * nSide, ny * 0.75, sa * nSide,
                color[0], color[1], color[2], swayAlpha, a / radialSegs, i / (ringCount - 1)
            ));
        }
        baseIndices.push(ring);
    }
    for (let i = 0; i < ringCount - 1; i++) {
        const r0 = baseIndices[i], r1 = baseIndices[i + 1];
        for (let a = 0; a < radialSegs; a++) {
            builder.pushTri(r0[a], r1[a], r1[a + 1]);
            builder.pushTri(r0[a], r1[a + 1], r0[a + 1]);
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

/**
 * Generates a lush, asymmetric tropical coconut palm crown matching screenshot_1798468334093:
 *  - 4 bright upright emerging central spears
 *  - 10 upper sweeping arching fronds
 *  - 8 broad drooping mature canopy fronds
 *  - 4 heavy drooping lower mature/ochre fronds hanging down beside the trunk
 * Built with 14 longitudinal segments & 5-column cupped W-fold cross-sections for silky curves.
 */
function appendRealisticPalmCrown(builder, cx, cy, cz, seed, scale) {
    const rng = seededRng(Math.floor(seed * 10000) + 17);
    const golden = 2.399963229728653;

    const specs = [];
    // Central upright spear fronds
    for (let i = 0; i < 4; i++) {
        specs.push({
            az: i * 1.57 + rng() * 0.75 + seed,
            len: (3.6 + rng() * 0.9) * scale,
            hw: (1.18 + rng() * 0.24) * scale,
            lift: 0.98 + rng() * 0.32,
            droop: 0.85 + rng() * 0.38,
            twist: (rng() - 0.5) * 0.42,
            col: [1.02, 1.12, 0.62]
        });
    }
    // Upper arching canopy layer
    for (let i = 0; i < 10; i++) {
        specs.push({
            az: i * golden + (rng() - 0.5) * 0.32 + seed,
            len: (4.8 + rng() * 1.4) * scale,
            hw: (1.52 + rng() * 0.32) * scale,
            lift: 0.50 + rng() * 0.28,
            droop: 1.95 + rng() * 0.70,
            twist: (rng() - 0.5) * 0.56,
            col: [0.84 + rng() * 0.20, 0.98 + rng() * 0.16, 0.58 + rng() * 0.14]
        });
    }
    // Broad sweeping mature mid/lower fronds
    for (let i = 0; i < 8; i++) {
        specs.push({
            az: i * 0.785 + (rng() - 0.5) * 0.36 + seed * 1.3,
            len: (5.0 + rng() * 1.3) * scale,
            hw: (1.56 + rng() * 0.30) * scale,
            lift: 0.14 + rng() * 0.24,
            droop: 2.85 + rng() * 0.85,
            twist: (rng() - 0.5) * 0.64,
            col: [0.76 + rng() * 0.18, 0.88 + rng() * 0.16, 0.50 + rng() * 0.14]
        });
    }
    // Heavy hanging lower fronds curving gracefully downward while framing the coconut bunches
    for (let i = 0; i < 4; i++) {
        specs.push({
            az: i * 1.57 + (rng() - 0.5) * 0.55 + seed * 0.7,
            len: (4.4 + rng() * 1.0) * scale,
            hw: (1.28 + rng() * 0.24) * scale,
            lift: 0.02 - rng() * 0.10,
            droop: 3.15 + rng() * 0.65,
            twist: (rng() - 0.5) * 0.48,
            col: [0.98, 0.88, 0.48]
        });
    }

    const vOffsets = [-1.0, -0.48, 0.0, 0.48, 1.0];
    const uvVs = [0.0, 0.26, 0.5, 0.74, 1.0];

    for (const f of specs) {
        const dirX = Math.cos(f.az);
        const dirZ = Math.sin(f.az);
        const baseSideX = -dirZ;
        const baseSideZ = dirX;
        const segs = 14;
        const rows = [];

        for (let s = 0; s <= segs; s++) {
            const u = s / segs;
            const along = u * f.len;
            const yArch = f.lift * f.len * u - f.droop * Math.pow(u, 1.92);
            const midX = cx + dirX * along;
            const midY = cy + yArch;
            const midZ = cz + dirZ * along;

            const tw = f.twist * (0.20 + 0.80 * u);
            const ct = Math.cos(tw), st = Math.sin(tw);
            const sx = baseSideX * ct;
            const sy = st;
            const sz = baseSideZ * ct;
            const flex = 0.06 + 0.94 * u * u;
            const shade = 0.74 + 0.30 * u;

            const row = [];
            for (let k = 0; k < 5; k++) {
                const lat = vOffsets[k];
                const absLat = Math.abs(lat);
                // Natural upward V-cup right next to rachis, sweeping gracefully down at outer leaflet tips
                const foldY = (absLat === 0.0 ? 0.07 : absLat < 0.8 ? 0.09 - 0.07 * u : -0.30 * f.hw * (0.28 + 0.72 * u));
                const nLat = lat * 0.42;
                row.push(builder.pushVertex(
                    midX + sx * lat * f.hw,
                    midY + sy * lat * f.hw + foldY,
                    midZ + sz * lat * f.hw,
                    dirX * 0.14 + baseSideX * nLat,
                    0.92 - absLat * 0.24,
                    dirZ * 0.14 + baseSideZ * nLat,
                    f.col[0] * shade, f.col[1] * shade, f.col[2] * shade,
                    flex * (0.85 + 0.15 * absLat),
                    u,
                    uvVs[k]
                ));
            }
            rows.push(row);
        }

        for (let s = 0; s < segs; s++) {
            const a = rows[s];
            const b = rows[s + 1];
            for (let k = 0; k < 4; k++) {
                builder.pushTri(a[k], b[k], b[k + 1]);
                builder.pushTri(a[k], b[k + 1], a[k + 1]);
            }
        }
    }
}

export function createIslandVegetation(app) {
    const device = app.graphicsDevice;
    const layout = buildVegetationLayout(sampleCoastHeight, sampleCoastNormal);

    const barkTex = createPalmBarkTexture(device);
    const frondTex = createPalmFrondTexture(device);
    const shadowHeightTex = createShadowHeightTexture(device);

    const barkBuilder = new MeshBuilder();
    const coconutBuilder = new MeshBuilder();
    const frondBuilder = new MeshBuilder();

    for (const p of layout.palms) {
        const segs = 32;
        const pts = [];
        const rads = [];
        const dirX = Math.cos(p.leanYaw);
        const dirZ = Math.sin(p.leanYaw);
        const sideX = -dirZ;
        const sideZ = dirX;

        // Seat an extra flared root-anchor skirt 0.55m below the nominal dune point so slopes never reveal an edge gap.
        pts.push([p.x, p.y - 0.55, p.z]);
        rads.push(p.radius * 2.55);
        for (let i = 0; i <= segs; i++) {
            const t = i / segs;
            const forward = p.bend * (Math.pow(t, 1.32) - 0.20 * Math.pow(t, 3.0));
            const swaySide = Math.sin(t * Math.PI * 1.15 + p.phase) * 0.26;
            pts.push([
                p.x + dirX * forward + sideX * swaySide,
                p.y + p.height * t,
                p.z + dirZ * forward + sideZ * swaySide
            ]);
            // Wide sculpted sand-anchored buttress flare tapering gracefully into slender upper trunk
            const flare = Math.exp(-t * 9.5) * 1.25;
            const ringBump = 1.0 + 0.032 * Math.sin(t * 108.0 + p.phase) + 0.016 * Math.sin(t * 53.0);
            rads.push(p.radius * (1.06 - 0.56 * t + flare) * ringBump);
        }

        appendRingedTrunk(barkBuilder, pts, rads, 28, [0.84, 0.78, 0.69], [1.04, 0.98, 0.89], 2.0, p.phase);

        const tip = pts[pts.length - 1];
        // Sculpted fibrous crownshaft collar anchoring fronds cleanly onto trunk apex
        const shaftPts = [
            [tip[0], tip[1] - 0.52, tip[2]],
            [tip[0], tip[1] - 0.22, tip[2]],
            [tip[0], tip[1] + 0.08, tip[2]],
            [tip[0], tip[1] + 0.34, tip[2]]
        ];
        appendRingedTrunk(barkBuilder, shaftPts, [p.radius * 0.64, p.radius * 0.94, p.radius * 0.86, p.radius * 0.42], 18, [0.46, 0.38, 0.24], [0.56, 0.58, 0.30], 0.5);

        // Abundant heavy hanging coconut bunches (24 plump yellow-green/olive coconuts per palm clearly visible beneath crown!)
        const rng = seededRng(Math.floor(p.phase * 1000) + 91);
        for (let b = 0; b < 4; b++) {
            const bunchAng = p.phase + b * 1.57 + (rng() - 0.5) * 0.34;
            const outR = 0.52 + (b % 2) * 0.08;
            const bx = tip[0] + Math.cos(bunchAng) * outR;
            const bz = tip[2] + Math.sin(bunchAng) * outR;
            const by = tip[1] - 0.56 - (b % 2) * 0.22;
            for (let c = 0; c < 6; c++) {
                const ca = bunchAng + (c / 6) * Math.PI * 2 + rng() * 0.30;
                const spread = 0.14 + (c % 2) * 0.14;
                const dy = -0.05 - (c % 3) * 0.17 + rng() * 0.04;
                const cr = 0.15 + rng() * 0.045;
                const pal = c % 4 === 0
                    ? [0.16, 0.23, 0.02]
                    : c % 4 === 1
                        ? [0.24, 0.28, 0.025]
                        : c % 4 === 2
                            ? [0.30, 0.22, 0.03]
                            : [0.22, 0.14, 0.03];
                appendCoconut(
                    coconutBuilder,
                    bx + Math.cos(ca) * spread,
                    by + dy,
                    bz + Math.sin(ca) * spread,
                    cr,
                    pal,
                    1.0
                );
            }
        }

        appendRealisticPalmCrown(frondBuilder, tip[0], tip[1], tip[2], p.phase, p.tint);
    }

    const barkMat = new ShaderMaterial({
        uniqueName: 'CleanPalmBark_v3',
        attributes: {
            vertex_position: SEMANTIC_POSITION,
            vertex_normal: SEMANTIC_NORMAL,
            vertex_texCoord0: SEMANTIC_TEXCOORD0,
            vertex_color: SEMANTIC_COLOR
        },
        vertexGLSL: BARK_VS,
        fragmentGLSL: BARK_FS
    });
    barkMat.cull = CULLFACE_BACK;
    barkMat.setParameter('uBarkTex', barkTex);

    const coconutMat = new ShaderMaterial({
        uniqueName: 'CleanPalmCoconuts_v1',
        attributes: {
            vertex_position: SEMANTIC_POSITION,
            vertex_normal: SEMANTIC_NORMAL,
            vertex_texCoord0: SEMANTIC_TEXCOORD0,
            vertex_color: SEMANTIC_COLOR
        },
        vertexGLSL: BARK_VS,
        fragmentGLSL: COCONUT_FS
    });
    coconutMat.cull = CULLFACE_BACK;

    const frondMat = new ShaderMaterial({
        uniqueName: 'CleanPalmFronds_v3',
        attributes: {
            vertex_position: SEMANTIC_POSITION,
            vertex_normal: SEMANTIC_NORMAL,
            vertex_texCoord0: SEMANTIC_TEXCOORD0,
            vertex_color: SEMANTIC_COLOR
        },
        vertexGLSL: FOLIAGE_VS,
        fragmentGLSL: FOLIAGE_FS
    });
    frondMat.cull = CULLFACE_NONE;
    frondMat.setParameter('uAlbedoTex', frondTex);

    const barkMesh = barkBuilder.idx.length > 0 ? barkBuilder.toMesh(device) : null;
    const coconutMesh = coconutBuilder.idx.length > 0 ? coconutBuilder.toMesh(device) : null;
    const frondMesh = frondBuilder.idx.length > 0 ? frondBuilder.toMesh(device) : null;

    const meshInstances = [];
    if (barkMesh) meshInstances.push(new MeshInstance(barkMesh, barkMat));
    if (coconutMesh) meshInstances.push(new MeshInstance(coconutMesh, coconutMat));
    if (frondMesh) meshInstances.push(new MeshInstance(frondMesh, frondMat));

    const entity = new Entity('IslandVegetation');
    entity.addComponent('render', {
        meshInstances,
        castShadows: false,
        receiveShadows: false
    });
    app.root.addChild(entity);

    // Real stencil-deduplicated sun-projected geometry shadows (trunk + coconuts + feathery fronds!)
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
        m.setParameter('uAlbedoTex', frondTex);
        m.setParameter('uHeightTex', shadowHeightTex);
        return m;
    };

    const trunkShadowMat = makeShadowMat('CleanPalmTrunkShadow_v1', false);
    const frondShadowMat = makeShadowMat('CleanPalmFrondShadow_v1', true);
    const shadowMis = [];
    if (barkMesh) {
        const mi = new MeshInstance(barkMesh, trunkShadowMat);
        mi.castShadows = false; mi.receiveShadows = false; mi.cull = false;
        shadowMis.push(mi);
    }
    if (coconutMesh) {
        const mi = new MeshInstance(coconutMesh, trunkShadowMat);
        mi.castShadows = false; mi.receiveShadows = false; mi.cull = false;
        shadowMis.push(mi);
    }
    if (frondMesh) {
        const mi = new MeshInstance(frondMesh, frondShadowMat);
        mi.castShadows = false; mi.receiveShadows = false; mi.cull = false;
        shadowMis.push(mi);
    }
    const shadowEntity = new Entity('PalmProjectedShadows');
    shadowEntity.addComponent('render', {
        meshInstances: shadowMis,
        castShadows: false,
        receiveShadows: false
    });
    app.root.addChild(shadowEntity);

    const allMats = [barkMat, coconutMat, frondMat];
    const shadowMats = [trunkShadowMat, frondShadowMat];
    let elapsed = 0;

    return {
        entity,
        shadowEntity,
        palms: layout.palms,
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
            for (const m of allMats) {
                m.setParameter('uTime', elapsed);
            }
            for (const m of shadowMats) {
                m.setParameter('uTime', elapsed);
            }
        }
    };
}
