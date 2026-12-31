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
    float shelfFade = smoothstep(-290.0, -135.0, v) * (1.0 - smoothstep(-80.0, 20.0, v)) * surfSpan;
    sandRaw += max(0.0, shelfTarget - sandRaw) * shelfFade * 0.90;

    float sandDetail = (coastalFbm(vec2(x * 0.011, z * 0.013)) - 0.48) * 2.1 * smoothstep(-3.0, 1.5, sandRaw)
                     + (1.0 - abs(coastalFbm(vec2(x * 0.025 + 1.9, z * 0.028 - 0.8)) * 2.0 - 1.0) - 0.5) * 0.85 * smoothstep(1.0, 4.5, sandRaw);

    // Keep identical colossal ABYSSAL rocky reef canyon formula with src/scene/terrain.js.
    vec2 rf = (xz - vec2(390.0, -78.0)) / vec2(176.0, 158.0);
    float rf2 = dot(rf, rf);
    float reefWarp = (coastalFbm(vec2(x * 0.017 + 3.1, z * 0.017 - 2.4)) - 0.5) * 0.45;
    float reefShelf = 2.8 * exp(-max(0.0, rf2 + reefWarp * 0.24) * (0.62 + 0.30 * rf2));
    float gorgeA = exp(-pow((x - (358.0 + sin(z * 0.036) * 14.0)) / 12.0, 2.0));
    float gorgeB = exp(-pow((z - (-78.0 + cos(x * 0.032) * 12.0)) / 11.5, 2.0));
    float gorgeC = exp(-pow((x - (432.0 - sin(z * 0.042) * 12.0)) / 11.0, 2.0));
    reefShelf -= max(max(gorgeA, gorgeB), gorgeC) * 14.5 * (1.0 - smoothstep(0.16, 2.0, rf2));
    float abyssPocket = smoothstep(248.0, 340.0, x) * (1.0 - smoothstep(0.14, 2.05, rf2)) * 32.0;
    reefShelf = reefShelf - abyssPocket;

    // Keep identical undulating deep seabed relief formula with src/scene/terrain.js.
    float outerBorderFade = 1.0 - smoothstep(420.0, 505.0, length(xz - vec2(10.0, 40.0)));
    float reefProtect = 1.0 - smoothstep(0.25, 2.2, reefShelf);
    float seabedMask = (1.0 - smoothstep(-12.0, -7.2, sandRaw)) * reefProtect * outerBorderFade;
    float sbWarp = coastalFbm(vec2(x * 0.012, z * 0.013));
    float macroBasin = (coastalFbm(vec2(x * 0.016 + 5.7, z * 0.017 - 3.2)) - 0.56) * 8.4;
    float ridgeWave = sin(x * 0.036 + z * 0.024 + 2.4 * sbWarp - 3.9) * 2.4;
    float medDunes = (coastalFbm(vec2(x * 0.056 - 2.1, z * 0.052 + 4.8)) - 0.52) * 5.2;
    float rawRelief = macroBasin + ridgeWave + medDunes;
    float seabedRelief = (rawRelief - max(0.0, rawRelief - 2.0) * 0.72) * seabedMask;

    float outerDrop = smoothstep(495.0, 640.0, length(xz - vec2(10.0, 40.0))) * 16.0;
    return sandRaw + sandDetail + seabedRelief + reefShelf - outerDrop;
}
`;

export const OCEAN_DISPLACEMENT_GLSL = /* glsl */ `
// Asymmetric shore-aligned surf wave profile: steep shore-facing front, gentle seaward back.
float surfWaveShape(float p) {
    return sin(p) + 0.30 * sin(2.0 * p) + 0.08 * sin(3.0 * p);
}

float surfWaveDeriv(float p) {
    return cos(p) + 0.60 * cos(2.0 * p) + 0.24 * cos(3.0 * p);
}

/**
 * Shared exact displacement formula used by BOTH OCEAN_SURFACE_VS and OCEAN_WAVE_PROBE_FS
 * so floating watercraft ride the exact rendered FFT + shoaling surf waves with zero drift.
 */
vec3 computeOceanDisplacement(
    vec2 flatXZ,
    float seaLevel,
    sampler2D disp0,
    sampler2D disp1,
    float patchSize0,
    float patchSize1,
    float amplitude,
    float windSpeed,
    float timeSec,
    out float outWaterDepth,
    out float outSurfBreaker,
    out vec2 outSurfSlope,
    out float outSetEnergy
) {
    float bedH = sampleCoastHeight(flatXZ);
    float waterDepth = max(0.0, seaLevel - bedH);
    float signedD = seaLevel - bedH;
    float windFactor = smoothstep(5.5, 22.5, windSpeed);

    // Non-repeating multi-frequency wave group modulation so small waves stop early seaward
    // while occasional strong wave sets surge far up the sloping wet beach (no fixed stopping line).
    float alongWarp = (coastalFbm(flatXZ * 0.011 + vec2(3.1, -1.7)) - 0.5) * 2.2;
    float groupSig = 0.52
                   + 0.28 * sin(timeSec * 0.29 + alongWarp + signedD * 0.18)
                   + 0.22 * sin(timeSec * 0.17 - alongWarp * 0.68 + 1.45 + signedD * 0.11)
                   + 0.17 * sin(timeSec * 0.47 + alongWarp * 0.45 + signedD * 0.34);
    float setEnergy = clamp(groupSig * groupSig * 1.18, 0.10, 1.55);

    // Dynamic beach reach scales with both wind strength and the current wave-set energy.
    float maxReach = mix(0.10, 0.92, windFactor) * (0.22 + 0.95 * setEnergy);
    float dryClamp = smoothstep(-maxReach - 0.06, 0.10, -bedH);

    // Calm wind damps waves far out; strong wind smoothly refracts offshore swells into
    // coherent shore-parallel breaking surf trains that progressively decay as they wash onto the beach.
    float dampDepth = mix(4.2, 2.2, windFactor);
    float shoreDamp = smoothstep(0.0, dampDepth, waterDepth);
    float shoalBoost = 1.0 + windFactor * 0.22 * smoothstep(0.25, 1.8, waterDepth) * smoothstep(7.2, 2.8, waterDepth);

    vec3 d0 = textureLod(disp0, flatXZ / patchSize0, 0.0).xyz;
    vec3 d1 = textureLod(disp1, flatXZ / patchSize1, 0.0).xyz * 0.65;
    vec3 disp = (d0 + d1) * amplitude * shoalBoost;

    disp.xz *= mix(mix(0.04, 0.16, windFactor), 1.0, shoreDamp) * dryClamp;
    disp.y *= mix(mix(0.015, 0.16, windFactor), 1.0, shoreDamp) * dryClamp;

    // Depth-limited soft cap on random FFT displacement (capped in deep water to prevent folded walls).
    float maxY = min(2.85, mix(0.06, 0.42, windFactor) + waterDepth * mix(0.24, 0.44, windFactor));
    disp.y = maxY * (disp.y / sqrt(maxY * maxY + disp.y * disp.y + 1e-4));
    float maxXZ = min(2.30, mix(0.20, 0.90, windFactor) + waterDepth * 0.45);
    float lenXZ = length(disp.xz);
    disp.xz *= maxXZ / sqrt(maxXZ * maxXZ + lenXZ * lenXZ + 1e-4);

    // --- Shore-parallel shoaling & decaying breaker trains with variable run-up distance ---
    float surfBreaker = 0.0;
    vec2 surfSlope = vec2(0.0);
    if (bedH < 1.55 && waterDepth < 9.5 && windFactor > 0.005) {
        float warp = (coastalFbm(flatXZ * 0.014 + vec2(1.7, -0.9)) - 0.5) * 1.45;
        float speed = mix(1.25, 2.55, windFactor);
        float waveK = 2.65;
        float pA = signedD * waveK + timeSec * speed + warp;
        float pB = signedD * (waveK * 1.38) + timeSec * (speed * 1.18) - warp * 0.65 + 2.1;

        float wA = surfWaveShape(pA);
        float wB = surfWaveShape(pB) * 0.42;
        float dwA = surfWaveDeriv(pA);
        float dwB = surfWaveDeriv(pB) * 0.42 * 1.38;

        float localSet = mix(0.32, 1.38, clamp(setEnergy * 0.72, 0.0, 1.0))
                       * (0.68 + 0.32 * sin(signedD * 0.48 + timeSec * 0.41 + warp * 0.8));
        float outerIn = smoothstep(9.2, 4.6, waterDepth);
        float reachPad = max(0.18, maxReach * 1.05);
        float decay = pow(clamp((signedD + reachPad) / (5.0 + reachPad), 0.0, 1.0), 0.88);
        float amp = windFactor * (0.14 + 0.66 * max(amplitude, 0.45)) * outerIn * decay * localSet * dryClamp;

        float swashWave = 0.5 + 0.5 * sin(timeSec * 0.68 + signedD * 0.85 + alongWarp * 0.8);
        float surgeBase = windFactor * ((setEnergy - 0.42) * 0.48 + (swashWave - 0.5) * 0.24)
                        * smoothstep(3.2, 0.1, waterDepth) * dryClamp;

        float waveY = (wA + wB) * amp;
        disp.y += waveY + surgeBase;

        float eps = 1.6;
        float dDx = (sampleCoastHeight(flatXZ) - sampleCoastHeight(flatXZ + vec2(eps, 0.0))) / eps;
        float dDz = (sampleCoastHeight(flatXZ) - sampleCoastHeight(flatXZ + vec2(0.0, eps))) / eps;
        vec2 gradD = vec2(dDx, dDz);
        float gLen = max(length(gradD), 1e-4);
        vec2 shoreInDir = -gradD / gLen;

        disp.xz += shoreInDir * max(waveY + max(surgeBase, 0.0), 0.0) * 0.55 * dryClamp;
        surfSlope = gradD * (dwA + dwB) * waveK * amp;

        float crestHeight = smoothstep(0.18, 0.95, wA + wB * 0.8);
        float steepFront = smoothstep(0.05, 1.05, dwA + dwB);
        float breakZone = smoothstep(8.2, 4.2, waterDepth) * smoothstep(-maxReach * 0.95, 0.25, signedD);
        surfBreaker = crestHeight * steepFront * breakZone * localSet * (0.35 + 0.65 * decay) * windFactor;
    }

    outWaterDepth = waterDepth;
    outSurfBreaker = surfBreaker;
    outSurfSlope = surfSlope;
    outSetEnergy = setEnergy;
    return disp;
}
`;

export const OCEAN_WAVE_PROBE_FS = /* glsl */ `
precision highp float;

uniform vec2 uProbe0;
uniform vec2 uProbe1;
uniform vec2 uProbe2;
uniform vec2 uProbe3;
uniform vec2 uProbe4;
uniform vec2 uProbe5;
uniform vec2 uProbe6;
uniform vec2 uProbe7;
uniform float uSeaLevel;
uniform sampler2D uDisp0;
uniform sampler2D uDisp1;
uniform float uPatchSize0;
uniform float uPatchSize1;
uniform float uAmplitude;
uniform float uWindSpeed;
uniform float uTime;

${COAST_HEIGHT_GLSL}
${OCEAN_DISPLACEMENT_GLSL}

void main() {
    int idx = int(gl_FragCoord.x);
    vec2 targetXZ = uProbe0;
    if (idx == 1) targetXZ = uProbe1;
    else if (idx == 2) targetXZ = uProbe2;
    else if (idx == 3) targetXZ = uProbe3;
    else if (idx == 4) targetXZ = uProbe4;
    else if (idx == 5) targetXZ = uProbe5;
    else if (idx == 6) targetXZ = uProbe6;
    else if (idx >= 7) targetXZ = uProbe7;

    float wd, sb, se;
    vec2 ss;
    vec2 flatXZ = targetXZ;
    vec3 disp = vec3(0.0);
    // 2 fixed-point steps invert horizontal trochoidal displacement so height matches rendered surface.
    for (int it = 0; it < 2; it++) {
        disp = computeOceanDisplacement(flatXZ, uSeaLevel, uDisp0, uDisp1, uPatchSize0, uPatchSize1, uAmplitude, uWindSpeed, uTime, wd, sb, ss, se);
        flatXZ = targetXZ - disp.xz;
    }
    disp = computeOceanDisplacement(flatXZ, uSeaLevel, uDisp0, uDisp1, uPatchSize0, uPatchSize1, uAmplitude, uWindSpeed, uTime, wd, sb, ss, se);
    float h = uSeaLevel + disp.y;

    float norm = clamp((h + 12.0) / 24.0, 0.0, 1.0);
    float q = floor(norm * 65535.0 + 0.5);
    float hi = floor(q / 256.0);
    float lo = q - hi * 256.0;
    gl_FragColor = vec4(hi / 255.0, lo / 255.0, 0.0, 1.0);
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
uniform float uTime;

varying vec3 vWorldPos;
varying vec2 vFlatXZ;
varying float vWaveHeight;
varying float vWaterDepth;
varying float vSurfBreaker;
varying vec2 vSurfSlope;
varying float vSetEnergy;

${COAST_HEIGHT_GLSL}
${OCEAN_DISPLACEMENT_GLSL}

void main() {
    vec2 flatXZ = vertex_position.xz + uCameraSnapped.xz;
    float dist = length(flatXZ - uCameraSnapped.xz);
    float farDamp = 1.0 - smoothstep(900.0, 2000.0, dist);

    float waterDepth, surfBreaker, setEnergy;
    vec2 surfSlope;
    vec3 disp = computeOceanDisplacement(
        flatXZ, uSeaLevel, uDisp0, uDisp1, uPatchSize0, uPatchSize1,
        uAmplitude, uWindSpeed, uTime,
        waterDepth, surfBreaker, surfSlope, setEnergy
    );

    disp *= farDamp;
    vec3 worldPos = vec3(flatXZ.x + disp.x, uSeaLevel + disp.y, flatXZ.y + disp.z);

    vWorldPos = worldPos;
    vFlatXZ = flatXZ;
    vWaveHeight = disp.y;
    vWaterDepth = waterDepth;
    vSurfBreaker = surfBreaker;
    vSurfSlope = surfSlope * farDamp;
    vSetEnergy = setEnergy;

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
uniform vec2 uJetskiPos;
uniform vec2 uJetskiFwd;
uniform float uJetskiSpeed;
uniform float uJetskiSteer;
uniform float uJetskiY;
uniform float uJetskiPitch;
uniform vec3 uJetskiPos3;
uniform vec3 uJetskiRight;
uniform vec3 uJetskiUp;
uniform vec3 uJetskiFwd3;
uniform float uUnderwaterBlend;
uniform float uUwDepth;
uniform float uStorm;
uniform float uLightningFlash;
uniform vec3 uLightningDir;

varying vec3 vWorldPos;
varying vec2 vFlatXZ;
varying float vWaveHeight;
varying float vWaterDepth;
varying float vSurfBreaker;
varying vec2 vSurfSlope;
varying float vSetEnergy;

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

// Procedural concentric expanding raindrop ripples across storm ocean water.
vec2 rainRippleCell(vec2 p, float t, float seed) {
    vec2 g = floor(p);
    vec2 f = fract(p);
    float h = fract(sin(dot(g + seed, vec2(127.1, 311.7))) * 43758.5453);
    float h2 = fract(sin(dot(g + seed, vec2(269.5, 183.3))) * 43758.5453);
    vec2 center = vec2(0.22 + h * 0.56, 0.22 + h2 * 0.56);
    float age = fract(t * (1.25 + h * 0.65) + h2 * 3.1);
    vec2 d = f - center;
    float r = length(d) + 1e-4;
    float ringR = age * 0.42;
    float ring = sin((r - ringR) * 58.0) * exp(-pow((r - ringR) / 0.065, 2.0)) * (1.0 - age) * (1.0 - smoothstep(0.32, 0.46, r));
    return (d / r) * ring;
}

vec2 rainRippleSlope(vec2 xz, float t) {
    return (rainRippleCell(xz * 0.92, t, 0.0) + rainRippleCell(xz * 1.55 + vec2(4.7, -2.3), t * 1.15, 19.3)) * 0.42;
}

void main() {
    vec3 toCam = view_position - vWorldPos;
    float dist = length(toCam);
    vec3 V = toCam / max(dist, 1e-4);
    vec2 screenUv = gl_FragCoord.xy * screen_size.zw;
    bool uwBack = view_position.y < (uSeaLevel + vWaveHeight + 0.04) && !gl_FrontFacing;
    float uwBackFade = uwBack ? smoothstep(0.0, 0.16, (uSeaLevel + vWaveHeight + 0.04) - view_position.y) : 0.0;
    float uwMask = max(clamp(uUnderwaterBlend, 0.0, 1.0), uwBackFade);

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
    vec2 rainRip = (uStorm > 0.001 && dist < 52.0)
        ? rainRippleSlope(vFlatXZ, uTime) * uStorm * (1.0 - smoothstep(14.0, 52.0, dist))
        : vec2(0.0);
    // --- Compute jetski Kelvin V-wake frame & 3D wave-slope normal perturbation BEFORE shading ---
    // Produces real tilted V-wave crests catching sun/sky reflections + feathered bow-to-stern spray
    // + calm glassy darkened central slipstream matching the reference riverbus wake physics.
    vec2 wakeSlope = vec2(0.0);
    float jetskiFoam = 0.0;
    float wakeCalm = 0.0;
    float jSpeed = abs(uJetskiSpeed);
    if (jSpeed > 0.45 && dist < 110.0) {
        vec2 jDeltaXZ = vWorldPos.xz - uJetskiPos3.xz;
        if (dot(jDeltaXZ, jDeltaXZ) < 38.0 * 38.0) {
            float jDir = uJetskiSpeed >= 0.0 ? 1.0 : -1.0;
            vec3 jFwd3 = normalize(uJetskiFwd3) * jDir;
            vec3 jLeft3 = -normalize(uJetskiRight) * jDir;
            vec3 jUp3 = normalize(uJetskiUp);

            vec3 rel3 = vWorldPos - uJetskiPos3;
            // Origin of bow water-entry where hull slices the surface (+1.18 forward, -1.20 reverse).
            float originOff = jDir > 0.0 ? 1.18 : 1.20;
            float localFwd = dot(rel3, jFwd3);
            float localLat = dot(rel3, jLeft3);
            float localY = dot(rel3, jUp3);
            float behindL = originOff - localFwd;

            vec2 hFwd = normalize(uJetskiFwd + vec2(1e-6, 0.0)) * jDir;
            vec2 hLeft = vec2(-hFwd.y, hFwd.x);
            float transomDist = jDir > 0.0 ? 2.93 : 2.95;
            vec3 transomW = uJetskiPos3 - jFwd3 * (transomDist - originOff) - jUp3 * 0.08;
            vec2 hRel = vWorldPos.xz - transomW.xz;
            float behindH = transomDist - dot(hRel, hFwd);

            // Transition seamlessly from 3D hull frame (bow -> stern) to water-surface XZ frame.
            float aftBlend = smoothstep(2.35, 3.60, behindL);
            float behind = mix(behindL, behindH, aftBlend);

            float spdNorm = clamp(jSpeed / 36.0, 0.0, 1.0);
            float wakeLen = mix(11.0, 32.0, spdNorm);
            if (behind > -0.15 && behind < wakeLen) {
                float aftCurveDist = max(0.0, behind - transomDist);
                float curveGain = mix(0.014, 0.008, uStorm);
                float curveOffset = uJetskiSteer * jDir * aftCurveDist * aftCurveDist * curveGain;
                float latH = dot(hRel, hLeft) - curveOffset;
                float lat = mix(localLat, latH, aftBlend);
                float absLat = abs(lat);
                float latSign = lat >= 0.0 ? 1.0 : -1.0;

                // Smoothly gate hull-side bow spray by water contact; trail wake ramps organically from bow to stern
                // without any hard perpendicular cutoff bar when the hull crests a wave.
                float hullContact = smoothstep(-0.55, -0.05, localY) * (1.0 - smoothstep(0.18, 0.36, localY));
                float contactMask = mix(max(0.45, hullContact), 1.0, smoothstep(0.5, 4.2, behind));
                float spdFactor = smoothstep(0.45, 7.0, jSpeed);
                float distFade = 1.0 - smoothstep(42.0, 110.0, dist);
                float startFade = smoothstep(-0.15, 0.95, behind);
                float waveEndFade = pow(1.0 - smoothstep(wakeLen * 0.14, wakeLen, behind), 1.15);

                // Kelvin diverging V-arm geometry (tight along hull sides, widening steadily aft).
                float spreadSlope = mix(0.22, 0.29, spdNorm);
                float armCenter = 0.56 + max(0.0, behind) * spreadSlope;
                float dArm = absLat - armCenter;

                // 1) Real 3D tilted Kelvin V-wave crests (primary + secondary fanned harmonic ripple train).
                // Moderately anisotropic domain-warped turbulence gives swirling feathery whitewater (zero comb rays or dots).
                vec2 advect = vWorldPos.xz - hFwd * uTime * (1.35 + jSpeed * 0.042);
                vec2 warpVec = vec2(
                    waterFbm(advect * 1.15 + vec2(3.1, -1.7)) - 0.5,
                    waterFbm(advect * 1.15 + vec2(-2.4, 4.3)) - 0.5
                );
                vec2 swirlUv = vec2(dArm * 1.95, behind * 0.92 - uTime * (1.45 + jSpeed * 0.045)) + warpVec * 1.65;
                float wMacro = waterFbm(swirlUv * 0.95 + vec2(1.3, -0.7));
                float wStreak = waterFbm(swirlUv * vec2(1.55, 1.08) + vec2(wMacro * 1.25, -wMacro * 0.9));
                float wLace = waterNoise(advect * 4.8 + warpVec * 2.4 + vec2(uTime * 0.24, -uTime * 0.34));
                float wSpeck = waterNoise(advect * 11.5 - vec2(uTime * 0.18, uTime * 0.26));
                float warp = warpVec.x * (0.14 + max(0.0, behind) * 0.032);

                float armW = 0.28 + max(0.0, behind) * 0.072;
                float uArm = (dArm + warp) / armW;
                // Asymmetric steep ridge slope: bright sky-catching outer face + dark inner trough.
                float primaryWave = (-uArm * exp(-uArm * uArm * 1.35)) * 1.40
                                  + sin(uArm * 2.85) * exp(-uArm * uArm * 0.68) * 0.50;
                // Parallel fanned Kelvin harmonics radiating well outside the foam apron.
                float harmonicEnv = smoothstep(-0.10, 0.72, dArm) * (1.0 - smoothstep(1.8, 6.4, dArm));
                float harmonicWave = sin(dArm * (5.2 - spdNorm * 1.0) - max(0.0, behind) * 0.44 + wMacro * 1.5) * harmonicEnv * 0.66;

                // Turbulent fine churn right behind stern inside the V corridor.
                float innerMask = 1.0 - smoothstep(armCenter * 0.55, armCenter * 1.08, absLat);
                float sternChurnEnv = smoothstep(transomDist - 0.8, transomDist + 1.0, behind) * (1.0 - smoothstep(transomDist + 2.5, wakeLen * 0.52, behind));
                float churnPhase = dot(vWorldPos.xz, hFwd) * 5.2 + uTime * 6.2;
                vec2 churnGrad = vec2(cos(churnPhase + wStreak * 3.0), sin(churnPhase * 0.85 - wMacro * 3.4)) * innerMask * sternChurnEnv * 0.18;

                float waveAmp = mix(0.32, 0.64, spdNorm) * contactMask * spdFactor * distFade * startFade * waveEndFade;
                vec2 armGradDir = hLeft * latSign - hFwd * spreadSlope;
                wakeSlope = armGradDir * ((primaryWave + harmonicWave) * waveAmp) + churnGrad * (spdFactor * distFade * contactMask);

                // Calmed glassy darker central slipstream behind transom (iconic reference contrast).
                wakeCalm = innerMask * smoothstep(transomDist - 0.5, transomDist + 1.2, behind) * (1.0 - smoothstep(wakeLen * 0.36, wakeLen, behind)) * spdFactor * contactMask;

                // 2) Crisp bow-to-stern tight hull contact ribbon + organic swirling Kelvin V foam wings.
                float hullRibbonW = 0.095 + clamp(behind, 0.0, transomDist) * 0.042;
                float hullSideEnv = exp(-pow((dArm + warp * 0.35) / hullRibbonW, 2.0)) * (1.0 - smoothstep(transomDist - 0.3, transomDist + 2.6, behind));
                float bowSpray = hullSideEnv * hullContact * smoothstep(0.20, 0.68, wStreak * 0.58 + wLace * 0.42 + 0.22) * 0.88;

                float foamArmW = 0.18 + max(0.0, behind) * 0.092;
                float foamCore = exp(-pow((dArm + warp) / foamArmW, 2.0));
                float foamApron = exp(-pow((dArm + warp * 1.2 - 0.22) / (foamArmW * 2.1), 2.0)) * 0.50;
                float age = smoothstep(0.8, wakeLen, behind);
                float texSig = wMacro * 0.34 + wStreak * 0.36 + wLace * 0.20 + wSpeck * 0.10;
                float thresh = mix(0.24, 0.82, age);
                float foamBreak = smoothstep(thresh, thresh + 0.36, texSig);
                float endFade = pow(1.0 - smoothstep(wakeLen * 0.16, wakeLen, behind), 1.24);
                float outerV = (foamCore + foamApron * 0.72) * foamBreak * endFade;

                // Sleek tapered stern wash melting softly behind transom (zero blunt edge).
                float sternTaper = smoothstep(transomDist - 0.4, transomDist + 2.2, behind);
                float transomWash = innerMask * sternTaper
                                  * (1.0 - smoothstep(transomDist + 1.2, transomDist + 11.5, behind))
                                  * smoothstep(mix(0.28, 0.80, smoothstep(transomDist, transomDist + 11.5, behind)), 0.98, texSig + 0.10)
                                  * 0.46;

                jetskiFoam = clamp(max(bowSpray, max(outerV, transomWash) * contactMask) * startFade * spdFactor * 0.78, 0.0, 0.74);
            }
        }
    }

    vec2 rawSlope = (dv0.xy + dv1.xy * 0.82) * uAmplitude * shoreSlopeDamp + vSurfSlope + micro + rainRip + wakeSlope;
    float divD = (dv0.z + dv1.z * 0.65) * uAmplitude * shoreSlopeDamp;
    vec2 slope = rawSlope / max(1.0 + divD * uChoppiness * 0.35, 0.35);

    vec3 N = normalize(vec3(-slope.x, 1.0, -slope.y));
    float NdotV = max(dot(N, V), 0.001);

    // Linear scene depth beneath this fragment to measure optical water column thickness.
    float sceneLinDepth = getLinearScreenDepth(screenUv);
    float waterLinDepth = getLinearDepth(vWorldPos);
    float opticalThickness = max(0.0, sceneLinDepth - waterLinDepth);

    // --- Underwater camera branch: adapts from luminous tropical Snell's window to murky storm/night depths ---
    vec3 uwCol = vec3(0.0);
    if (uwMask > 0.001) {
        vec3 Nu = normalize(vec3(slope.x * 0.45, -1.0, slope.y * 0.45));
        float cosTheta = max(dot(Nu, V), 0.0);
        // Critical angle for water->air (n1/n2 = 1.333): sin(theta_c) = 0.75 => cos(theta_c) = 0.661.
        vec3 refrDir = refract(-V, Nu, 1.333);
        float hasTransmission = length(refrDir) > 0.01 ? 1.0 : 0.0;
        vec3 sunnyTrans = sampleAtmosphere(normalize(refrDir)) * uSunIntensity * 0.52;
        vec3 stormTrans = vec3(0.068, 0.092, 0.120) + vec3(0.42, 0.58, 0.85) * uLightningFlash * 0.95;
        vec3 transmittedSky = hasTransmission > 0.5
            ? mix(sunnyTrans, stormTrans, uStorm)
            : vec3(0.0);
        float sunSpec = pow(max(dot(normalize(refrDir), normalize(uSunDir)), 0.0), 42.0) * hasTransmission * (1.0 - uStorm * 0.92);
        float uwSun = mix(0.14, 1.0, smoothstep(-0.14, 0.24, uSunDir.y));
        float uwDepth = max(uUwDepth, max(0.0, -view_position.y));
        float deepT = clamp((uwDepth - 8.0) / 24.0, 0.0, 1.0);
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
        float shimmer = 0.92 + 0.08 * sin(vFlatXZ.x * 0.45 + uTime * 1.4) * cos(vFlatXZ.y * 0.38 - uTime * 1.1);
        vec3 internalRefl = uwFog * shimmer + uShallowColor * 0.18 * max(uSunDir.y, 0.0) * shimmer * (1.0 - uStorm * 0.85);
        float F = 0.04 + 0.96 * pow(1.0 - cosTheta, 3.8);
        uwCol = mix(transmittedSky + uSunColor * sunSpec * 2.2, internalRefl, mix(1.0, F, hasTransmission));
        float uwFogDens = mix(mix(0.036, 0.125, deepT), 0.195, uStorm);
        float fogFactor = 1.0 - exp(-dist * uwFogDens);
        uwCol = mix(uwCol, uwFog, clamp(fogFactor, 0.0, 1.0));
        if (uwMask >= 0.999) {
            gl_FragColor = vec4(uwCol, 1.0);
            return;
        }
    }

    // --- Refracted seabed & submerged limbs with smooth low-freq normals & discontinuity rejection ---
    // Keep refraction gentle and clean so shallow limbs never duplicate ghost legs/arms or shred shoulders.
    vec2 refrSlope = (dv0.xy + dv1.xy * 0.28) * uAmplitude * shoreSlopeDamp + vSurfSlope * 0.45 + wakeSlope * 0.38;
    vec3 refrN = normalize(vec3(-refrSlope.x, 1.0, -refrSlope.y));
    float baseRefr = smoothstep(0.0, 0.22, opticalThickness) * 0.0020;
    float refractAmp = min(baseRefr + opticalThickness * 0.0024, 0.0062);
    vec2 refrOffset = refrN.xz * refractAmp;
    vec2 refrUv = clamp(screenUv + refrOffset, vec2(0.002), vec2(0.998));
    float refrLinDepth = getLinearScreenDepth(refrUv);
    // Reject cross-silhouette taps (sand pulling submerged leg/arm pixels, or limb pulling dry/background pixels).
    float depthJump = abs(refrLinDepth - sceneLinDepth);
    if (refrLinDepth < waterLinDepth - 0.008 || depthJump > 0.30) {
        vec2 midUv = clamp(screenUv + refrOffset * 0.38, vec2(0.002), vec2(0.998));
        float midDepth = getLinearScreenDepth(midUv);
        if (midDepth >= waterLinDepth - 0.006 && abs(midDepth - sceneLinDepth) <= 0.22) {
            refrUv = midUv;
            refrLinDepth = midDepth;
        } else {
            refrUv = screenUv;
            refrLinDepth = sceneLinDepth;
        }
    }
    float edgeSoft = 1.0 - smoothstep(0.10, 0.28, abs(refrLinDepth - sceneLinDepth));
    float thickness = max(0.0, mix(sceneLinDepth, refrLinDepth, edgeSoft) - waterLinDepth);
    vec3 seabedLinear = mix(texture2D(uSceneColorMap, screenUv).rgb, texture2D(uSceneColorMap, refrUv).rgb, edgeSoft);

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
    if (uStorm > 0.001) {
        vec3 stormScatter = mix(vec3(0.015, 0.045, 0.062), vec3(0.004, 0.014, 0.025), smoothstep(1.0, 10.0, thickness));
        waterVolume = mix(waterVolume, stormScatter * (0.45 + uLightningFlash * 0.65), uStorm);
    }

    // Wave-crest subsurface scattering (translucent emerald-cyan glow when backlit).
    vec3 L = normalize(uSunDir);
    float backLight = pow(clamp(dot(V, -L + N * 0.55), 0.0, 1.0), 4.0);
    float crestMask = smoothstep(0.08, 1.15, vWaveHeight + 0.15);
    vec3 sss = uShallowColor * uSunColor * uSunIntensity * 0.14 * backLight * crestMask * (0.35 + 0.65 * (1.0 - NdotV)) * (1.0 - uStorm * 0.72);

    vec3 refracted = mix(waterVolume, seabedLinear, transmittance) + sss;

    // --- Reflection: Atmosphere LUT + optional screen-space rock reflections ---
    vec3 R = reflect(-V, N);
    if (R.y < 0.01) {
        R.y = 0.01;
        R = normalize(R);
    }
    vec3 skyRefl = sampleAtmosphere(R);
    if (uStorm > 0.001) {
        float boltRefl = pow(max(dot(R, normalize(uLightningDir)), 0.0), 4.5);
        vec3 stormSkyRefl = mix(vec3(0.068, 0.092, 0.120), vec3(0.024, 0.036, 0.054), smoothstep(0.02, 0.62, R.y));
        stormSkyRefl += vec3(0.55, 0.72, 1.0) * uLightningFlash * (0.28 + boltRefl * 1.15);
        skyRefl = mix(skyRefl, stormSkyRefl, uStorm);
    }
    vec4 ssr = traceScreenReflection(vWorldPos, R, 85.0);
    // Fade SSR out in very shallow beach water to avoid floating self-reflection artifacts near feet/shorts.
    float ssrDepthMask = smoothstep(0.9, 2.6, vWaterDepth);
    vec3 reflected = mix(skyRefl, ssr.rgb, ssr.a * farFade * ssrDepthMask);

    // GGX specular sun glitter path (dimmed under overcast storm clouds, boosted by lightning strikes).
    vec3 H = normalize(V + L);
    float NdotL = max(dot(N, L), 0.0);
    float NdotH = max(dot(N, H), 0.0);
    float alpha = clamp(uRoughness + (1.0 - farFade) * 0.075, 0.024, 0.32);
    float D = ggxDistribution(NdotH, alpha);
    float G = smithGeometry(NdotV, NdotL, alpha);
    vec3 specSun = uSunColor * uSunIntensity * 0.55 * (D * G * NdotL) / max(4.0 * NdotV * NdotL + 0.001, 0.001) * (1.0 - uStorm * 0.85);
    if (uLightningFlash > 0.005) {
        vec3 BL = normalize(uLightningDir);
        vec3 BH = normalize(V + BL);
        float bNdotL = max(dot(N, BL), 0.0);
        float bNdotH = max(dot(N, BH), 0.0);
        float bD = ggxDistribution(bNdotH, clamp(alpha * 1.35, 0.04, 0.34));
        float bG = smithGeometry(NdotV, bNdotL, alpha);
        specSun += vec3(0.75, 0.88, 1.0) * uLightningFlash * 1.65 * (bD * bG * bNdotL) / max(4.0 * NdotV * bNdotL + 0.001, 0.001);
    }
    specSun = min(specSun, vec3(9.0));

    // Schlick Fresnel for air-water interface (F0 = 0.02).
    float fresnel = 0.02 + 0.98 * pow(1.0 - NdotV, 5.0);
    fresnel = clamp(fresnel, 0.02, 0.95);

    vec3 color = mix(refracted, reflected, fresnel) + specSun * (0.35 + 0.65 * fresnel);
    // Subtle darkened glassy central slipstream right behind the hull, contrasting sharply against bright V-waves.
    color *= 1.0 - wakeCalm * 0.20;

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

    // Leading swash edge varies freely per wave set: weak ripples stop short seaward,
    // strong waves surge far onto the wet sand before receding and dissolving away.
    float edgeDist = mix(thickness, surfDepth, 0.32);
    float scallop = (surfWarp - 0.5) * 0.16 + 0.040 * sin(vFlatXZ.x * 0.38 + vFlatXZ.y * 0.31 + uTime * 0.49);
    float swashReachVar = clamp(0.45 + 0.35 * sin(uTime * 0.27 + surfWarp * 4.2) + 0.28 * sin(uTime * 0.16 - surfWarp * 2.9 + 1.3), 0.04, 1.15);
    float peakFront = mix(mix(0.30, 0.46, windFactor), -0.02, clamp(vSetEnergy * 0.52 + swashReachVar * 0.48, 0.05, 1.0));
    float frontPos = mix(mix(0.32, 0.52, windFactor), peakFront, runup) + scallop;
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
    float stormCrestBoost = mix(1.0, 1.55, uStorm);
    float foamMask = clamp(crestFoam * stormCrestBoost + envFoam + jetskiFoam, 0.0, 0.94);

    float sunFoamVis = smoothstep(-0.04, 0.10, uSunDir.y) * (1.0 - uStorm * 0.85);
    vec3 skyZenith = sampleAtmosphere(vec3(0.0, 1.0, 0.0));
    vec3 skyHoriz = sampleAtmosphere(vec3(normalize(uSunDir).x, 0.16, normalize(uSunDir).z));
    vec3 foamAmb = skyZenith * 0.52 + skyHoriz * 0.38;
    vec3 foamDirect = uSunColor * uSunIntensity * 0.30 * max(uSunDir.y, 0.14) * sunFoamVis;
    vec3 foamLit = foamDirect + foamAmb;
    if (uStorm > 0.001) {
        vec3 stormFoamBase = vec3(0.26, 0.31, 0.36) + vec3(0.65, 0.80, 1.0) * uLightningFlash * 0.85;
        foamLit = mix(foamLit, stormFoamBase, uStorm);
    }
    // Dense aerated wake stays slightly crisper than thin foam while strictly inheriting
    // sun color, sun elevation, and sky ambient (never glowing neon white at dusk or night).
    float wakeLuma = dot(foamLit, vec3(0.2126, 0.7152, 0.0722));
    vec3 wakeLit = mix(foamLit, vec3(wakeLuma), 0.22) * 1.12;
    vec3 finalFoamCol = clamp(mix(foamLit, wakeLit, clamp(jetskiFoam * 2.0, 0.0, 1.0)), vec3(0.0), vec3(1.85));
    color = mix(color, finalFoamCol, foamMask);

    // --- Aerial perspective matching the horizon atmosphere LUT (dense slate mist during storm) ---
    float fogDensity = mix(0.00038 + 0.00032 * uHaze, 0.0036, uStorm);
    float aerial = 1.0 - exp(-dist * fogDensity);
    vec3 horizonSky = sampleAtmosphere(vec3(normalize(-toCam).x, max(normalize(-toCam).y, 0.01), normalize(-toCam).z));
    if (uStorm > 0.001) {
        vec3 stormMist = vec3(0.068, 0.092, 0.120) + vec3(0.45, 0.62, 0.85) * uLightningFlash * 0.42;
        horizonSky = mix(horizonSky, stormMist, uStorm);
    }
    color = mix(color, horizonSky, clamp(aerial * 0.94, 0.0, 1.0));

    // Soft shoreline feather to eliminate any hard triangle edge while keeping frothy swash lip crisp.
    float shoreAlpha = max(
        smoothstep(0.0, 0.10, max(thickness, vWaterDepth * 0.45)),
        foamMask * smoothstep(0.002, 0.024, thickness)
    );
    gl_FragColor = vec4(mix(color, uwCol, uwMask), mix(shoreAlpha, 1.0, uwMask));
}
`;
