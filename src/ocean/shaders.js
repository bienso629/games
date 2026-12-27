/**
 * Clean-room GLSL shaders for:
 *  1) Tessendorf spectral time evolution + packed Hermitian k-space fields
 *  2) Stockham autosort radix-2 inverse FFT butterfly passes
 *  3) Spatial-domain packing of displacement & slope/Jacobian textures
 *  4) Physically-inspired ocean surface rendering (refraction, Beer-Lambert absorption,
 *     SSS, sky/SSR reflections, Schlick Fresnel, foam, caustics, Snell's window, haze)
 */

export const FULLSCREEN_QUAD_VS = /* glsl */ `
attribute vec2 aPosition;
varying vec2 vUv;
void main() {
    vUv = aPosition * 0.5 + 0.5;
    gl_Position = vec4(aPosition, 0.0, 1.0);
}
`;

export const FFT_TIME_EVOLVE_FS = /* glsl */ `
precision highp float;

uniform sampler2D uH0Tex;
uniform float uSize;
uniform float uPatchSize;
uniform float uTime;
uniform int uFieldSet; // 0: (H, Dx, Dz, dHdx), 1: (dHdz, dDxdx, dDzdz, dDxdz)

const float PI = 3.14159265359;
const float G = 9.81;

vec2 cmul(vec2 a, vec2 b) {
    return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x);
}

void main() {
    ivec2 coord = ivec2(gl_FragCoord.xy);
    int n = int(uSize);
    int halfN = n / 2;

    // Wrapped wavenumber indices matching unshifted Stockham FFT layout.
    float mx = float(coord.x < halfN ? coord.x : coord.x - n);
    float mz = float(coord.y < halfN ? coord.y : coord.y - n);

    float dk = (2.0 * PI) / uPatchSize;
    vec2 k = vec2(mx, mz) * dk;
    float kLen = length(k);

    if (kLen < 1e-6) {
        gl_FragColor = vec4(0.0);
        return;
    }

    vec4 h0Data = texelFetch(uH0Tex, coord, 0);
    vec2 h0 = h0Data.xy;
    vec2 h0NegConj = h0Data.zw;

    // Deep-water dispersion omega(k) = sqrt(g * |k|).
    float omega = sqrt(G * kLen);
    float phase = omega * uTime;
    vec2 expPos = vec2(cos(phase), sin(phase));
    vec2 expNeg = vec2(expPos.x, -expPos.y);

    // Tessendorf Eq. (26): h~(k,t) = h0(k) e^{iwt} + h0*(-k) e^{-iwt}.
    vec2 hTilde = cmul(h0, expPos) + cmul(h0NegConj, expNeg);

    // Multiply by i: i * (a + ib) = (-b, a); by -i: (b, -a).
    vec2 minusIH = vec2(hTilde.y, -hTilde.x);
    vec2 plusIH = vec2(-hTilde.y, hTilde.x);

    vec2 kHat = k / kLen;

    if (uFieldSet == 0) {
        // Pack 4 Hermitian-symmetric fields into 2 complex lanes:
        //   lane0 = H + i * Dx    -> real H in .x, real Dx in .y
        //   lane1 = Dz + i * dHdx -> real Dz in .z, real dHdx in .w
        vec2 dx = minusIH * kHat.x;
        vec2 dz = minusIH * kHat.y;
        vec2 dHdx = plusIH * k.x;

        vec2 lane0 = hTilde + vec2(-dx.y, dx.x);
        vec2 lane1 = dz + vec2(-dHdx.y, dHdx.x);
        gl_FragColor = vec4(lane0, lane1);
    } else {
        //   lane0 = dHdz + i * dDxdx -> real dHdz in .x, real dDxdx in .y
        //   lane1 = dDzdz + i * dDxdz -> real dDzdz in .z, real dDxdz in .w
        vec2 dHdz = plusIH * k.y;
        vec2 dDxdx = hTilde * (k.x * kHat.x);
        vec2 dDzdz = hTilde * (k.y * kHat.y);
        vec2 dDxdz = hTilde * (k.x * kHat.y);

        vec2 lane0 = dHdz + vec2(-dDxdx.y, dDxdx.x);
        vec2 lane1 = dDzdz + vec2(-dDxdz.y, dDxdz.x);
        gl_FragColor = vec4(lane0, lane1);
    }
}
`;

export const FFT_BUTTERFLY_FS = /* glsl */ `
precision highp float;

uniform sampler2D uSource;
uniform int uSize;
uniform int uSpan;
uniform int uHalfSpan;
uniform int uHorizontal; // 1 = horizontal pass, 0 = vertical pass

const float TWO_PI = 6.28318530718;

vec2 cmul(vec2 a, vec2 b) {
    return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x);
}

void main() {
    ivec2 coord = ivec2(gl_FragCoord.xy);
    int i = uHorizontal == 1 ? coord.x : coord.y;

    // Stockham autosort radix-2 DIT inverse FFT butterfly.
    int group = i / uSpan;
    int offset = i - group * uSpan;
    int j = offset - (offset / uHalfSpan) * uHalfSpan;
    int inA = group * uHalfSpan + j;
    int inB = inA + (uSize / 2);

    float angle = TWO_PI * float(offset) / float(uSpan);
    vec2 twiddle = vec2(cos(angle), sin(angle));

    ivec2 cA = uHorizontal == 1 ? ivec2(inA, coord.y) : ivec2(coord.x, inA);
    ivec2 cB = uHorizontal == 1 ? ivec2(inB, coord.y) : ivec2(coord.x, inB);

    vec4 a = texelFetch(uSource, cA, 0);
    vec4 b = texelFetch(uSource, cB, 0);

    vec2 r0 = a.xy + cmul(twiddle, b.xy);
    vec2 r1 = a.zw + cmul(twiddle, b.zw);
    gl_FragColor = vec4(r0, r1);
}
`;

export const FFT_PACK_DISPLACEMENT_FS = /* glsl */ `
precision highp float;

uniform sampler2D uField0;
uniform float uInvSize;
uniform float uChoppiness;

void main() {
    ivec2 coord = ivec2(gl_FragCoord.xy);
    vec4 raw = texelFetch(uField0, coord, 0) * uInvSize;
    // raw = (H, Dx, Dz, dHdx)
    float h = raw.x;
    float dx = raw.y * uChoppiness;
    float dz = raw.z * uChoppiness;
    gl_FragColor = vec4(dx, h, dz, 1.0);
}
`;

export const FFT_PACK_DERIVATIVES_FS = /* glsl */ `
precision highp float;

uniform sampler2D uField0;
uniform sampler2D uField1;
uniform float uInvSize;
uniform float uChoppiness;

void main() {
    ivec2 coord = ivec2(gl_FragCoord.xy);
    vec4 f0 = texelFetch(uField0, coord, 0) * uInvSize; // (H, Dx, Dz, dHdx)
    vec4 f1 = texelFetch(uField1, coord, 0) * uInvSize; // (dHdz, dDxdx, dDzdz, dDxdz)

    float dHdx = f0.w;
    float dHdz = f1.x;
    float dDxdx = f1.y * uChoppiness;
    float dDzdz = f1.z * uChoppiness;
    float dDxdz = f1.w * uChoppiness;

    // 2x2 horizontal displacement Jacobian determinant.
    float jacobian = (1.0 + dDxdx) * (1.0 + dDzdz) - dDxdz * dDxdz;
    // Pack: (dHdx, dHdz, dDxdx + dDzdz, jacobian)
    gl_FragColor = vec4(dHdx, dHdz, dDxdx + dDzdz, jacobian);
}
`;

/**
 * Shared analytical coastal heightfield formula (must match src/scene/terrain.js)
 * so the ocean mesh damps waves naturally over dry beach and shallow reefs.
 */
export const COAST_HEIGHT_GLSL = /* glsl */ `
float coastalHash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float coastalNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = coastalHash(i);
    float b = coastalHash(i + vec2(1.0, 0.0));
    float c = coastalHash(i + vec2(0.0, 1.0));
    float d = coastalHash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float coastalFbm(vec2 p) {
    float v = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 4; i++) {
        v += amp * coastalNoise(p);
        p = mat2(0.80, -0.60, 0.60, 0.80) * p * 2.03 + vec2(11.3, 7.1);
        amp *= 0.5;
    }
    return v;
}

float sampleCoastHeight(vec2 xz) {
    float x = xz.x;
    float z = xz.y;
    float base = -17.0;

    float cx = x + 110.0;
    float cz = z - 108.0;
    float u = cx * 0.96 + cz * 0.28;
    float vBase = -cx * 0.28 + cz * 0.96;
    float bend = -0.0012 * u * u + 16.0 * sin(u * 0.0085 + 0.35);
    float v = vBase - bend;

    float lenNorm = u / 245.0;
    float widthScale = max(32.0, 118.0 * exp(-lenNorm * lenNorm * 0.55) + 26.0);
    float d = length(vec2(lenNorm, v / widthScale));

    float apron = 16.4 * exp(-d * d * 0.54);
    float broadBeach = 2.6 * exp(-d * d * 1.15);
    float ds1 = (v - 14.0) / 36.0;
    float ds2 = (u + 35.0) / 128.0;
    float duneSpine = 2.9 * exp(-ds1 * ds1 - ds2 * ds2);
    float sd1 = (v + 12.0) / 28.0;
    float sd2 = (u - 78.0) / 92.0;
    float secondaryDune = 2.1 * exp(-sd1 * sd1 - sd2 * sd2);
    float es1 = (u - 245.0) / 88.0;
    float es2 = (v + 8.0) / 28.0;
    float eastSpit = 11.4 * exp(-es1 * es1 - es2 * es2);
    float ws1 = (u + 240.0) / 76.0;
    float ws2 = (v - 12.0) / 26.0;
    float westSpit = 10.2 * exp(-ws1 * ws1 - ws2 * ws2);

    float sandRaw = base + apron + broadBeach + duneSpine + secondaryDune + eastSpit + westSpit;

    // Keep identical long shallow surf shelf formula with src/scene/terrain.js.
    float ss1 = (u + 30.0) / 195.0;
    float surfSpan = exp(-ss1 * ss1);
    float shelfTarget = 1.15 - 0.032 * (-(v + 42.0));
    float shelfFade = smoothstep(-290.0, -135.0, v) * smoothstep(20.0, -80.0, v) * surfSpan;
    sandRaw += max(0.0, shelfTarget - sandRaw) * shelfFade * 0.90;

    float sandDetail = (coastalFbm(vec2(x * 0.011, z * 0.013)) - 0.48) * 2.1 * smoothstep(-3.0, 1.5, sandRaw)
                     + (1.0 - abs(coastalFbm(vec2(x * 0.025 + 1.9, z * 0.028 - 0.8)) * 2.0 - 1.0) - 0.5) * 0.85 * smoothstep(1.0, 4.5, sandRaw);

    vec2 rf = (xz - vec2(340.0, -78.0)) / vec2(56.0, 42.0);
    float reefShelf = 14.8 * exp(-dot(rf, rf));

    float outerDrop = smoothstep(495.0, 640.0, length(xz - vec2(10.0, 40.0))) * 16.0;
    return sandRaw + sandDetail + reefShelf - outerDrop;
}
`;

export const OCEAN_SURFACE_VS = /* glsl */ `
attribute vec3 vertex_position;

uniform mat4 matrix_viewProjection;
uniform vec3 uCameraSnapped;
uniform float uSeaLevel;
uniform sampler2D uDisp0;
uniform sampler2D uDisp1;
uniform float uPatchSize0;
uniform float uPatchSize1;
uniform float uAmplitude;
uniform float uWindSpeed;

varying vec3 vWorldPos;
varying vec2 vFlatXZ;
varying float vWaveHeight;
varying float vWaterDepth;
varying float vSurfBreaker;
varying vec2 vSurfSlope;

${COAST_HEIGHT_GLSL}

// Asymmetric shore-aligned surf wave profile: steep shore-facing front, gentle seaward back.
float surfWaveShape(float p) {
    return sin(p) + 0.30 * sin(2.0 * p) + 0.08 * sin(3.0 * p);
}

float surfWaveDeriv(float p) {
    return cos(p) + 0.60 * cos(2.0 * p) + 0.24 * cos(3.0 * p);
}

void main() {
    vec2 flatXZ = vertex_position.xz + uCameraSnapped.xz;
    float bedH = sampleCoastHeight(flatXZ);
    float waterDepth = max(0.0, uSeaLevel - bedH);
    float windFactor = smoothstep(5.5, 22.5, uWindSpeed);

    // Calm wind damps waves far out; strong wind smoothly refracts offshore swells into
    // coherent shore-parallel breaking surf trains that progressively decay as they wash onto the beach.
    float dampDepth = mix(4.2, 2.2, windFactor);
    float shoreDamp = smoothstep(0.0, dampDepth, waterDepth);
    float shoalBoost = 1.0 + windFactor * 0.22 * smoothstep(0.25, 1.8, waterDepth) * smoothstep(7.2, 2.8, waterDepth);
    // Allow energetic surf wash gently up the sloping wet sandbar while staying clamped above dry dunes.
    float dryClamp = smoothstep(-0.65 * windFactor - 0.04, 0.08, -bedH);
    float dist = length(flatXZ - uCameraSnapped.xz);
    float farDamp = 1.0 - smoothstep(900.0, 2000.0, dist);

    vec3 d0 = textureLod(uDisp0, flatXZ / uPatchSize0, 0.0).xyz;
    vec3 d1 = textureLod(uDisp1, flatXZ / uPatchSize1, 0.0).xyz * 0.65;
    vec3 disp = (d0 + d1) * uAmplitude * shoalBoost;

    disp.xz *= mix(mix(0.04, 0.16, windFactor), 1.0, shoreDamp) * dryClamp;
    disp.y *= mix(mix(0.015, 0.16, windFactor), 1.0, shoreDamp) * dryClamp;

    // Depth-limited soft cap on random FFT displacement across the shallow shelf.
    float maxY = mix(0.06, 0.42, windFactor) + waterDepth * mix(0.24, 0.50, windFactor);
    disp.y = maxY * (disp.y / sqrt(maxY * maxY + disp.y * disp.y + 1e-4));
    float maxXZ = mix(0.20, 0.90, windFactor) + waterDepth * 0.55;
    float lenXZ = length(disp.xz);
    disp.xz *= maxXZ / sqrt(maxXZ * maxXZ + lenXZ * lenXZ + 1e-4);

    // --- Shore-parallel shoaling & decaying breaker trains (Snell's Law refraction visual) ---
    float surfBreaker = 0.0;
    vec2 surfSlope = vec2(0.0);
    if (bedH < 0.70 && waterDepth < 9.5 && windFactor > 0.005) {
        float signedD = uSeaLevel - bedH;
        // Warp wave phase slightly alongshore so crests bend naturally like real beach sets.
        float warp = (coastalFbm(flatXZ * 0.014 + vec2(1.7, -0.9)) - 0.5) * 1.45;
        float speed = mix(1.25, 2.55, windFactor);
        float waveK = 2.65;
        float pA = signedD * waveK + uTime * speed + warp;
        float pB = signedD * (waveK * 1.38) + uTime * (speed * 1.18) - warp * 0.65 + 2.1;

        float wA = surfWaveShape(pA);
        float wB = surfWaveShape(pB) * 0.42;
        float dwA = surfWaveDeriv(pA);
        float dwB = surfWaveDeriv(pB) * 0.42 * 1.38;

        // Modulate sets so stronger wave groups roll in, followed by calmer lulls.
        float setMod = 0.62 + 0.38 * sin(signedD * 0.55 + uTime * 0.52 + warp * 0.7);
        // Tallest offshore at the outer breaking bar (depth ~2.4-5.2m), then progressively decaying toward shore!
        float outerIn = smoothstep(9.2, 4.6, waterDepth);
        float decay = pow(clamp((signedD + 0.55) / 5.2, 0.0, 1.0), 0.92);
        float amp = windFactor * (0.14 + 0.68 * max(uAmplitude, 0.45)) * outerIn * decay * setMod * dryClamp;

        float waveY = (wA + wB) * amp;
        disp.y += waveY;

        // Compute exact seabed depth gradient to push waves forward & derive crisp 3D roller normals.
        float eps = 1.6;
        float dDx = (sampleCoastHeight(flatXZ) - sampleCoastHeight(flatXZ + vec2(eps, 0.0))) / eps;
        float dDz = (sampleCoastHeight(flatXZ) - sampleCoastHeight(flatXZ + vec2(0.0, eps))) / eps;
        vec2 gradD = vec2(dDx, dDz);
        float gLen = max(length(gradD), 1e-4);
        vec2 shoreInDir = -gradD / gLen;

        // Slight shoreward surge displacement on crests (adds physical curling push toward beach).
        disp.xz += shoreInDir * max(waveY, 0.0) * 0.55 * dryClamp;
        surfSlope = gradD * (dwA + dwB) * waveK * amp;

        // Breaking whitewater concentrates on the steep shore-facing crest face and fades as wave loses height.
        float crestHeight = smoothstep(0.18, 0.95, wA + wB * 0.8);
        float steepFront = smoothstep(0.05, 1.05, dwA + dwB);
        float breakZone = smoothstep(8.2, 4.2, waterDepth) * smoothstep(-0.35, 0.25, signedD);
        surfBreaker = crestHeight * steepFront * breakZone * setMod * (0.35 + 0.65 * decay) * windFactor;
    }

    disp *= farDamp;
    vec3 worldPos = vec3(flatXZ.x + disp.x, uSeaLevel + disp.y, flatXZ.y + disp.z);

    vWorldPos = worldPos;
    vFlatXZ = flatXZ;
    vWaveHeight = disp.y;
    vWaterDepth = waterDepth;
    vSurfBreaker = surfBreaker;
    vSurfSlope = surfSlope * farDamp;

    gl_Position = matrix_viewProjection * vec4(worldPos, 1.0);
}
`;

export const OCEAN_SURFACE_FS = /* glsl */ `
precision highp float;

#include "screenDepthPS"

uniform sampler2D uSceneColorMap;
uniform sampler2D uDisp0;
uniform sampler2D uDisp1;
uniform sampler2D uDeriv0;
uniform sampler2D uDeriv1;
uniform sampler2D uFoamTex;
uniform sampler2D uSkyViewLut;

uniform vec3 view_position;
uniform mat4 matrix_viewProjection;
uniform float uTime;
uniform float uSeaLevel;
uniform float uPatchSize0;
uniform float uPatchSize1;
uniform float uAmplitude;
uniform float uChoppiness;
uniform float uClarity;
uniform float uFoamStrength;
uniform float uRoughness;
uniform float uWindSpeed;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunIntensity;
uniform float uHaze;
uniform vec3 uDeepColor;
uniform vec3 uShallowColor;

varying vec3 vWorldPos;
varying vec2 vFlatXZ;
varying float vWaveHeight;
varying float vWaterDepth;
varying float vSurfBreaker;
varying vec2 vSurfSlope;

const float PI = 3.14159265359;

// Sample precomputed Bruneton/Hillaire sky-view LUT with horizon-biased latitude mapping.
vec3 sampleAtmosphere(vec3 dir) {
    vec3 d = normalize(dir);
    float azimuth = atan(d.z, d.x);
    float u = fract(azimuth / (2.0 * PI) + 0.5);

    float elev = asin(clamp(d.y, -1.0, 1.0));
    float signE = elev >= 0.0 ? 1.0 : -1.0;
    float normE = sqrt(abs(elev) / (0.5 * PI));
    float v = 0.5 + 0.5 * signE * normE;

    return texture2D(uSkyViewLut, vec2(u, clamp(v, 0.002, 0.998))).rgb;
}

float ggxDistribution(float NdotH, float alpha) {
    float a2 = alpha * alpha;
    float denom = NdotH * NdotH * (a2 - 1.0) + 1.0;
    return a2 / max(PI * denom * denom, 1e-5);
}

float smithGeometry(float NdotV, float NdotL, float alpha) {
    float k = (alpha + 1.0) * (alpha + 1.0) * 0.125;
    float gv = NdotV / (NdotV * (1.0 - k) + k);
    float gl = NdotL / (NdotL * (1.0 - k) + k);
    return gv * gl;
}

// Lightweight screen-space reflection raymarch against linear depth buffer.
vec4 traceScreenReflection(vec3 origin, vec3 reflDir, float maxDist) {
    const int STEPS = 14;
    float stepSize = maxDist / float(STEPS);
    vec3 pos = origin;
    for (int i = 1; i <= STEPS; i++) {
        pos += reflDir * stepSize * (0.65 + 0.08 * float(i));
        vec4 clip = matrix_viewProjection * vec4(pos, 1.0);
        if (clip.w <= 0.001) break;
        vec2 uv = clip.xy / clip.w * 0.5 + 0.5;
        if (uv.x < 0.01 || uv.x > 0.99 || uv.y < 0.01 || uv.y > 0.99) break;
        float sampleLinDepth = getLinearScreenDepth(uv);
        float rayLinDepth = getLinearDepth(pos);
        float diff = rayLinDepth - sampleLinDepth;
        if (diff > 0.02 && diff < max(1.8, stepSize * 1.4)) {
            float edgeFade = smoothstep(0.0, 0.1, min(uv.x, 1.0 - uv.x))
                           * smoothstep(0.0, 0.1, min(uv.y, 1.0 - uv.y));
            vec3 hitCol = texture2D(uSceneColorMap, uv).rgb;
            return vec4(hitCol, edgeFade * 0.85);
        }
    }
    return vec4(0.0);
}

// Subtle procedural micro-ripple derivative to crisp up grazing specular glitter.
vec2 microRippleSlope(vec2 p, float t) {
    vec2 a = vec2(sin(p.x * 2.1 + t * 1.9 + sin(p.y * 1.4)), cos(p.y * 2.5 - t * 1.5));
    vec2 b = vec2(sin(p.y * 4.3 + t * 2.7), cos(p.x * 3.9 - t * 2.2 + cos(p.y * 2.8)));
    return (a * 0.028 + b * 0.018);
}

// Smooth hash & value noise (no Worley cell borders) for organic foam & surf breakup.
float waterHash(vec2 p) {
    p = fract(p * vec2(0.1031, 0.1030));
    p += dot(p, p.yx + 33.33);
    return fract((p.x + p.y) * p.x);
}

float waterNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = waterHash(i);
    float b = waterHash(i + vec2(1.0, 0.0));
    float c = waterHash(i + vec2(0.0, 1.0));
    float d = waterHash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float waterFbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 3; i++) {
        v += a * waterNoise(p);
        p = rot * p * 2.07;
        a *= 0.5;
    }
    return v;
}

// Smooth organic sun caustics from live FFT Jacobian + domain-warped wave interference.
// Avoids Worley cell-edge sampling to prevent polygonal grey boomerang artifacts on shallow sand.
float computeCaustics(vec2 worldXZ, float depth) {
    if (depth <= 0.14 || depth > 18.0) return 0.0;
    vec3 refrSun = refract(-normalize(uSunDir), vec3(0.0, 1.0, 0.0), 1.0 / 1.333);
    vec2 p = worldXZ - refrSun.xz * depth / max(-refrSun.y, 0.25);

    vec4 dv0 = texture2D(uDeriv0, p / uPatchSize0);
    vec4 dv1 = texture2D(uDeriv1, p / uPatchSize1);

    float jac = clamp((dv0.w + dv1.w) * 0.5, 0.28, 2.5);
    float focus = clamp(1.0 / max(jac, 0.42) - 0.92, 0.0, 1.4);

    vec2 warp = vec2(
        sin(p.y * 0.55 + uTime * 0.9) + cos(p.x * 0.42 - uTime * 0.65),
        cos(p.x * 0.61 + uTime * 0.78) - sin(p.y * 0.48 - uTime * 0.58)
    ) * 0.55;
    vec2 qA = p * 1.15 + warp + vec2(uTime * 0.35, -uTime * 0.22);
    vec2 qB = mat2(0.8, -0.6, 0.6, 0.8) * (p * 1.42 - warp * 0.7) - vec2(uTime * 0.28, uTime * 0.31);

    float wA = sin(qA.x + sin(qA.y * 0.9 + uTime * 0.6)) * cos(qA.y + cos(qA.x * 0.85 - uTime * 0.5));
    float wB = sin(qB.x - cos(qB.y * 0.95 - uTime * 0.7)) * cos(qB.y + sin(qB.x * 0.8 + uTime * 0.55));
    float web = pow(clamp(1.0 - abs(wA + wB) * 0.78, 0.0, 1.0), 3.2);

    float depthFade = smoothstep(0.14, 0.95, depth) * exp(-depth * 0.16);
    return (focus * 0.35 + web * 0.85) * depthFade * max(uSunDir.y, 0.0);
}

void main() {
    vec3 toCam = view_position - vWorldPos;
    float dist = length(toCam);
    vec3 V = toCam / max(dist, 1e-4);
    vec2 screenUv = gl_FragCoord.xy * screen_size.zw;
    bool underwaterView = view_position.y < (uSeaLevel + vWaveHeight * 0.25) && !gl_FrontFacing;

    // Sample two incommensurate FFT derivative cascades for tiling-free slopes & Jacobian.
    vec2 uv0 = vFlatXZ / uPatchSize0;
    vec2 uv1 = vFlatXZ / uPatchSize1;
    vec4 dv0 = texture2D(uDeriv0, uv0);
    vec4 dv1 = texture2D(uDeriv1, uv1);

    float farFade = 1.0 - smoothstep(250.0, 1800.0, dist);
    float microFade = 1.0 - smoothstep(12.0, 140.0, dist);
    vec2 micro = microRippleSlope(vFlatXZ, uTime) * microFade;

    float windFactor = smoothstep(5.5, 22.5, uWindSpeed);
    float shoreSlopeDamp = mix(mix(0.35, 0.72, windFactor), 1.0, smoothstep(0.0, mix(2.5, 1.4, windFactor), vWaterDepth));
    vec2 rawSlope = (dv0.xy + dv1.xy * 0.82) * uAmplitude * shoreSlopeDamp + vSurfSlope + micro;
    float divD = (dv0.z + dv1.z * 0.65) * uAmplitude * shoreSlopeDamp;
    vec2 slope = rawSlope / max(1.0 + divD * uChoppiness * 0.35, 0.35);

    vec3 N = normalize(vec3(-slope.x, 1.0, -slope.y));
    float NdotV = max(dot(N, V), 0.001);

    // Linear scene depth beneath this fragment to measure optical water column thickness.
    float sceneLinDepth = getLinearScreenDepth(screenUv);
    float waterLinDepth = getLinearDepth(vWorldPos);
    float opticalThickness = max(0.0, sceneLinDepth - waterLinDepth);

    // --- Underwater camera branch: Snell's window + internal reflection ---
    if (underwaterView) {
        vec3 Nu = -N;
        float cosTheta = max(dot(Nu, V), 0.0);
        // Critical angle for water->air (n1/n2 = 1.333): sin(theta_c) = 0.75 => cos(theta_c) = 0.661.
        vec3 refrDir = refract(-V, Nu, 1.333);
        float hasTransmission = length(refrDir) > 0.01 ? 1.0 : 0.0;
        vec3 transmittedSky = hasTransmission > 0.5
            ? sampleAtmosphere(normalize(refrDir)) * uSunIntensity * 0.45
            : vec3(0.0);
        float sunSpec = pow(max(dot(normalize(refrDir), normalize(uSunDir)), 0.0), 64.0) * hasTransmission;
        vec3 internalRefl = uDeepColor * (0.28 + 0.35 * max(uSunDir.y, 0.0));
        float F = 0.02 + 0.98 * pow(1.0 - cosTheta, 5.0);
        vec3 col = mix(transmittedSky + uSunColor * sunSpec * 2.0, internalRefl, mix(1.0, F, hasTransmission));
        float fogFactor = 1.0 - exp(-dist / max(uClarity * 1.4, 2.0));
        col = mix(col, uDeepColor * 0.35, fogFactor);
        gl_FragColor = vec4(col, 1.0);
        return;
    }

    // --- Refracted seabed & submerged legs via scene color + stepped depth rejection ---
    float baseRefr = smoothstep(0.0, 0.14, opticalThickness) * 0.0055;
    float refractAmp = min(baseRefr + opticalThickness * 0.016, 0.032);
    vec2 refrOffset = N.xz * refractAmp;
    vec2 refrUv = clamp(screenUv + refrOffset, vec2(0.002), vec2(0.998));
    float refrLinDepth = getLinearScreenDepth(refrUv);
    if (refrLinDepth < waterLinDepth - 0.025) {
        // Retry with gentler offset before falling back so submerged legs retain wave wobble.
        vec2 midUv = clamp(screenUv + refrOffset * 0.42, vec2(0.002), vec2(0.998));
        float midDepth = getLinearScreenDepth(midUv);
        if (midDepth >= waterLinDepth - 0.01) {
            refrUv = midUv;
            refrLinDepth = midDepth;
        } else {
            refrUv = screenUv;
            refrLinDepth = sceneLinDepth;
        }
    }
    float thickness = max(0.0, refrLinDepth - waterLinDepth);
    vec3 seabedLinear = texture2D(uSceneColorMap, refrUv).rgb;

    // Shallow caustics brightening seabed.
    vec3 approxBedPos = vWorldPos - V * min(thickness, 28.0);
    float caust = computeCaustics(approxBedPos.xz, thickness);
    seabedLinear += uSunColor * caust * uSunIntensity * 0.085;

    // Beer-Lambert spectral absorption (red attenuates rapidly, blue/cyan travels far).
    float clarityScale = 12.0 / max(uClarity, 1.5);
    vec3 sigma = vec3(0.68, 0.17, 0.085) * clarityScale;
    vec3 transmittance = exp(-sigma * thickness);

    // Water volume in-scattering color driven by sun angle & turquoise shelf depth.
    float sunFactor = clamp(uSunDir.y * 2.2 + 0.18, 0.05, 1.15);
    vec3 scatterBase = mix(uShallowColor, uDeepColor, smoothstep(1.2, 12.0, thickness));
    vec3 skyAmb = sampleAtmosphere(vec3(0.0, 0.65, 0.75)) * 0.28;
    vec3 waterVolume = scatterBase * (uSunColor * 0.55 * sunFactor + skyAmb);

    // Wave-crest subsurface scattering (translucent emerald-cyan glow when backlit).
    vec3 L = normalize(uSunDir);
    float backLight = pow(clamp(dot(V, -L + N * 0.55), 0.0, 1.0), 4.0);
    float crestMask = smoothstep(0.08, 1.15, vWaveHeight + 0.15);
    vec3 sss = uShallowColor * uSunColor * uSunIntensity * 0.14 * backLight * crestMask * (0.35 + 0.65 * (1.0 - NdotV));

    vec3 refracted = mix(waterVolume, seabedLinear, transmittance) + sss;

    // --- Reflection: Atmosphere LUT + optional screen-space rock reflections ---
    vec3 R = reflect(-V, N);
    if (R.y < 0.01) {
        R.y = 0.01;
        R = normalize(R);
    }
    vec3 skyRefl = sampleAtmosphere(R);
    vec4 ssr = traceScreenReflection(vWorldPos, R, 85.0);
    // Fade SSR out in very shallow beach water to avoid floating self-reflection artifacts near feet/shorts.
    float ssrDepthMask = smoothstep(0.9, 2.6, vWaterDepth);
    vec3 reflected = mix(skyRefl, ssr.rgb, ssr.a * farFade * ssrDepthMask);

    // GGX specular sun glitter path.
    vec3 H = normalize(V + L);
    float NdotL = max(dot(N, L), 0.0);
    float NdotH = max(dot(N, H), 0.0);
    float alpha = clamp(uRoughness + (1.0 - farFade) * 0.075, 0.024, 0.32);
    float D = ggxDistribution(NdotH, alpha);
    float G = smithGeometry(NdotV, NdotL, alpha);
    vec3 specSun = uSunColor * uSunIntensity * 0.55 * (D * G * NdotL) / max(4.0 * NdotV * NdotL + 0.001, 0.001);
    specSun = min(specSun, vec3(9.0));

    // Schlick Fresnel for air-water interface (F0 = 0.02).
    float fresnel = 0.02 + 0.98 * pow(1.0 - NdotV, 5.0);
    fresnel = clamp(fresnel, 0.02, 0.95);

    vec3 color = mix(refracted, reflected, fresnel) + specSun * (0.35 + 0.65 * fresnel);

    // --- Crisp whitecap crests & organic rippling shoreline surf foam ---
    float jac = min(dv0.w, dv1.w) * 0.65 + (dv0.w + dv1.w) * 0.175;
    float crestFold = smoothstep(0.32, -0.18, jac) * uFoamStrength;

    // Calm presets keep whisper-light wisps that quickly dissolve; strong winds drive energetic breaking surf.
    float surfPower = mix(0.26, 0.56, clamp(uFoamStrength, 0.0, 1.2)) + windFactor * 0.58;
    float surfDepth = max(0.0, vWaterDepth);
    float surfWarp = waterFbm(vFlatXZ * 0.16 + vec2(uTime * 0.025, -uTime * 0.018));
    float surfWarp2 = waterNoise(vFlatXZ * 0.68 - vec2(uTime * 0.045, uTime * 0.032));

    // Asynchronous swash cycle per scalloped beach stretch (faster under high wind):
    //   surge in -> peak kiss -> recede & dissolve -> clear rest.
    float cycleRate = mix(0.22, 0.36, windFactor);
    float cycle = fract(uTime * cycleRate + surfWarp * 1.15);
    float surgeIn = smoothstep(0.0, 0.28, cycle);
    float recede = smoothstep(0.34, 0.78, cycle);
    float runup = surgeIn * (1.0 - recede);
    float foamLife = smoothstep(0.0, 0.14, cycle) * (1.0 - smoothstep(0.30, 0.74, cycle));
    float dissolveProg = smoothstep(0.28, 0.72, cycle);

    // Fine lacy bubble field (no Worley borders, breaks apart into shrinking specks as it dissolves).
    float laceMacro = waterFbm(vFlatXZ * 2.8 + vec2(uTime * 0.045, -uTime * 0.035));
    float laceFine = waterNoise(vFlatXZ * 10.5 - vec2(uTime * 0.18, uTime * 0.12));
    float laceSpeck = waterNoise(vFlatXZ * 19.0 + vec2(uTime * 0.15, -uTime * 0.18));
    float laceWeb = pow(1.0 - abs(laceMacro * 2.0 - 1.0), 3.2) * (0.45 + 0.55 * laceFine);
    float bubbleSig = laceMacro * 0.38 + laceFine * 0.34 + laceSpeck * 0.28;

    // Leading swash edge moves slightly up-beach on surge, then retreats while dissolving away.
    float edgeDist = mix(thickness, surfDepth, 0.32);
    float scallop = (surfWarp - 0.5) * 0.15 + 0.036 * sin(vFlatXZ.x * 0.42 + vFlatXZ.y * 0.33 + uTime * 0.55);
    float frontPos = mix(mix(0.24, 0.42, windFactor), 0.025, runup) + scallop;
    float dFront = edgeDist - frontPos;

    // 1) Delicate broken wispy leading lip that melts into specks on backwash.
    float shoreZone = smoothstep(mix(0.46, 2.2, windFactor), 0.06, surfDepth);
    float lipEnv = smoothstep(mix(0.052, 0.16, windFactor), 0.008, abs(dFront)) * smoothstep(0.0, 0.022, thickness);
    float lipThresh = mix(mix(0.46, 0.28, windFactor), 0.94, dissolveProg);
    float lipBreak = smoothstep(lipThresh, lipThresh + 0.22, bubbleSig);
    float swashLip = lipEnv * lipBreak * foamLife * shoreZone * mix(0.46, 0.85, windFactor);

    // 2) Faint lacy trailing film behind the lip, dissolving faster as water pulls back.
    float trailEnv = smoothstep(mix(0.16, 0.65, windFactor), 0.01, dFront) * smoothstep(-0.02, 0.015, dFront) * smoothstep(0.008, 0.036, thickness);
    float trailFade = foamLife * (1.0 - smoothstep(0.24, mix(0.60, 0.78, windFactor), cycle));
    float trailThresh = mix(mix(0.54, 0.34, windFactor), 0.96, dissolveProg);
    float backwashLace = trailEnv * smoothstep(trailThresh, trailThresh + 0.22, laceWeb * 0.78 + laceSpeck * 0.38) * trailFade * shoreZone * mix(0.22, 0.55, windFactor);

    // 3) Subtle traveling ripple glint (calm beaches only; strong wind uses real 3D refracted breaker trains).
    float phase = surfDepth * mix(4.8, 3.8, windFactor) + uTime * mix(1.15, 2.25, windFactor) + surfWarp * 4.4 + surfWarp2 * 0.7;
    float rippleCrest = pow(max(0.0, 0.5 + 0.5 * sin(phase)), mix(14.0, 9.0, windFactor));
    float rollerEnv = smoothstep(0.06, 0.24, surfDepth) * smoothstep(mix(0.95, 2.8, windFactor), mix(0.28, 0.9, windFactor), surfDepth);
    float rollerBreak = smoothstep(mix(0.48, 0.36, windFactor), 0.86, laceMacro * 0.58 + laceWeb * 0.42);
    float rollerFoam = rippleCrest * rollerEnv * rollerBreak * (0.55 + 0.45 * laceFine) * mix(0.18, 0.38, windFactor);

    // 4) Real 3D offshore-to-shore breaking wave-face whitewater fading as waves lose energy approaching sand.
    float breakNoise = smoothstep(0.32, 0.78, laceMacro * 0.60 + laceWeb * 0.40);
    float stormFoam = vSurfBreaker * breakNoise * 0.88;
    float surgeCrest = smoothstep(0.24, 0.75, vWaveHeight) * smoothstep(mix(1.2, 6.2, windFactor), 0.45, surfDepth) * windFactor;
    stormFoam = max(stormFoam, surgeCrest * breakNoise * 0.42);

    // Smooth low-frequency breakup from alpha channel only (no Worley hex webs from R/G/B).
    float breakup = texture2D(uFoamTex, vFlatXZ * 0.24 + vec2(uTime * 0.012, -uTime * 0.009)).a;
    float crestNoise = waterFbm(vFlatXZ * 0.65 - vec2(uTime * 0.02, uTime * 0.015));
    float crestFoam = crestFold * smoothstep(0.32, 0.76, crestNoise * (0.55 + 0.65 * breakup)) * 0.85;
    float envFoam = clamp(max(max(swashLip, backwashLace), max(rollerFoam, stormFoam)) * surfPower, 0.0, mix(0.30, 0.78, windFactor));
    envFoam *= smoothstep(0.002, 0.024, thickness);
    float foamMask = clamp(crestFoam + envFoam, 0.0, 0.85);

    vec3 skyZenith = sampleAtmosphere(vec3(0.0, 1.0, 0.0));
    vec3 skyHoriz = sampleAtmosphere(vec3(normalize(uSunDir).x, 0.16, normalize(uSunDir).z));
    vec3 foamLit = uSunColor * uSunIntensity * 0.30 * max(uSunDir.y, 0.14) + skyZenith * 0.52 + skyHoriz * 0.38;
    color = mix(color, clamp(foamLit, vec3(0.0), vec3(1.85)), foamMask);

    // --- Aerial perspective matching the horizon atmosphere LUT ---
    float fogDensity = 0.00038 + 0.00032 * uHaze;
    float aerial = 1.0 - exp(-dist * fogDensity);
    vec3 horizonSky = sampleAtmosphere(vec3(normalize(-toCam).x, max(normalize(-toCam).y, 0.01), normalize(-toCam).z));
    color = mix(color, horizonSky, clamp(aerial * 0.92, 0.0, 1.0));

    // Soft shoreline feather to eliminate any hard triangle edge while keeping frothy swash lip crisp.
    float shoreAlpha = max(
        smoothstep(0.0, 0.10, max(thickness, vWaterDepth * 0.45)),
        foamMask * smoothstep(0.002, 0.024, thickness)
    );
    gl_FragColor = vec4(color, shoreAlpha);
}
`;
