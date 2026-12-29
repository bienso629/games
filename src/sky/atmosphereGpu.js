/**
 * Clean-room GPU shaders implementing Bruneton/Hillaire atmospheric scattering LUTs,
 * dynamic equirectangular sky bake for PlayCanvas PBR environment lighting,
 * and solar disc / sky dome rendering.
 */

export const ATMO_FULLSCREEN_VS = /* glsl */ `
attribute vec2 aPosition;
varying vec2 vUv;
void main() {
    vUv = aPosition * 0.5 + 0.5;
    gl_Position = vec4(aPosition, 0.0, 1.0);
}
`;

const ATMO_COMMON_GLSL = /* glsl */ `
const float PI = 3.14159265359;
const float R_GROUND = 6360.0; // km
const float R_ATMO   = 6420.0; // km
const float H_RAYLEIGH = 8.0;
const float H_MIE = 1.2;

const vec3 BETA_R = vec3(5.802e-3, 14.5e-3, 36.5e-3);       // km^-1 (crisp Rayleigh blue)
const float BETA_M_SCAT_BASE = 1.45e-3;
const float BETA_M_EXT_BASE  = 1.85e-3;
const vec3 BETA_OZONE = vec3(0.650e-3, 1.881e-3, 0.085e-3); // km^-1
const float MIE_G = 0.84;

float raySphereIntersect(float r, float mu, float radius) {
    float disc = r * r * (mu * mu - 1.0) + radius * radius;
    return max(0.0, -r * mu + sqrt(max(0.0, disc)));
}

bool hitsGround(float r, float mu) {
    return mu < 0.0 && (r * r * (mu * mu - 1.0) + R_GROUND * R_GROUND) >= 0.0;
}

float ozoneDensity(float h) {
    return max(0.0, 1.0 - abs(h - 25.0) / 15.0);
}

// Bruneton (2008) horizon-preserving mapping between (r, mu) and transmittance LUT UV.
vec2 transUvFromRMu(float r, float mu) {
    float H = sqrt(max(0.0, R_ATMO * R_ATMO - R_GROUND * R_GROUND));
    float rho = sqrt(max(0.0, r * r - R_GROUND * R_GROUND));
    float d = raySphereIntersect(r, mu, R_ATMO);
    float dMin = R_ATMO - r;
    float dMax = rho + H;
    float xMu = clamp((d - dMin) / max(dMax - dMin, 1e-5), 0.0, 1.0);
    float xR = clamp(rho / max(H, 1e-5), 0.0, 1.0);
    return vec2(xMu, xR);
}

void rMuFromTransUv(vec2 uv, out float r, out float mu) {
    float H = sqrt(max(0.0, R_ATMO * R_ATMO - R_GROUND * R_GROUND));
    float rho = H * uv.y;
    r = sqrt(rho * rho + R_GROUND * R_GROUND);
    float dMin = R_ATMO - r;
    float dMax = rho + H;
    float d = dMin + uv.x * (dMax - dMin);
    mu = d == 0.0 ? 1.0 : (H * H - rho * rho - d * d) / (2.0 * r * d);
    mu = clamp(mu, -1.0, 1.0);
}

float rayleighPhase(float cosTheta) {
    return (3.0 / (16.0 * PI)) * (1.0 + cosTheta * cosTheta);
}

float miePhase(float cosTheta) {
    float g2 = MIE_G * MIE_G;
    float denom = pow(max(1.0 + g2 - 2.0 * MIE_G * cosTheta, 0.001), 1.5);
    return (3.0 / (8.0 * PI)) * ((1.0 - g2) * (1.0 + cosTheta * cosTheta)) / ((2.0 + g2) * denom);
}

vec3 sampleSkyViewDir(vec3 dir, sampler2D skyLut) {
    vec3 d = normalize(dir);
    float az = atan(d.z, d.x);
    float u = fract(az / (2.0 * PI) + 0.5);
    float elev = asin(clamp(d.y, -1.0, 1.0));
    float signE = elev >= 0.0 ? 1.0 : -1.0;
    float v = 0.5 + 0.5 * signE * sqrt(abs(elev) / (0.5 * PI));
    return texture2D(skyLut, vec2(u, clamp(v, 0.002, 0.998))).rgb;
}
`;

export const TRANSMITTANCE_LUT_FS = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform float uHaze;

${ATMO_COMMON_GLSL}

void main() {
    float r, mu;
    rMuFromTransUv(vUv, r, mu);
    float dist = raySphereIntersect(r, mu, R_ATMO);
    const int STEPS = 40;
    float dt = dist / float(STEPS);
    float mieExt = BETA_M_EXT_BASE * max(0.2, uHaze);
    vec3 tau = vec3(0.0);

    for (int i = 0; i < STEPS; i++) {
        float t = (float(i) + 0.5) * dt;
        float ri = sqrt(t * t + 2.0 * r * mu * t + r * r);
        float h = max(0.0, ri - R_GROUND);
        float dR = exp(-h / H_RAYLEIGH);
        float dM = exp(-h / H_MIE);
        float dO = ozoneDensity(h);
        tau += (BETA_R * dR + mieExt * dM + BETA_OZONE * dO) * dt;
    }

    gl_FragColor = vec4(exp(-tau), 1.0);
}
`;

export const SKY_VIEW_LUT_FS = /* glsl */ `
precision highp float;
varying vec2 vUv;

uniform sampler2D uTransmittanceLut;
uniform vec3 uSunDir;
uniform float uHaze;
uniform float uSunIntensity;

${ATMO_COMMON_GLSL}

void main() {
    // Inverse horizon-biased latitude mapping matching sampleSkyViewDir.
    float azimuth = (vUv.x - 0.5) * 2.0 * PI;
    float yNorm = (vUv.y - 0.5) * 2.0;
    float signE = yNorm >= 0.0 ? 1.0 : -1.0;
    float elev = signE * (yNorm * yNorm) * (0.5 * PI);

    vec3 dir = vec3(
        cos(elev) * cos(azimuth),
        sin(elev),
        cos(elev) * sin(azimuth)
    );

    float r0 = R_GROUND + 0.05; // 50m observer elevation
    vec3 pos = vec3(0.0, r0, 0.0);
    vec3 sunDir = normalize(uSunDir);

    float mu = dir.y;
    bool hitEarth = hitsGround(r0, mu);
    float rayLen = hitEarth
        ? raySphereIntersect(r0, mu, R_GROUND)
        : raySphereIntersect(r0, mu, R_ATMO);

    const int STEPS = 32;
    float dt = rayLen / float(STEPS);
    float cosTheta = dot(dir, sunDir);
    float pR = rayleighPhase(cosTheta);
    float pM = miePhase(cosTheta);
    float mieScat = BETA_M_SCAT_BASE * max(0.2, uHaze);
    float mieExt  = BETA_M_EXT_BASE  * max(0.2, uHaze);

    vec3 throughput = vec3(1.0);
    vec3 radiance = vec3(0.0);

    for (int i = 0; i < STEPS; i++) {
        float t = (float(i) + 0.5) * dt;
        vec3 p = pos + dir * t;
        float ri = length(p);
        float h = max(0.0, ri - R_GROUND);

        vec3 up = p / ri;
        float sunMu = dot(up, sunDir);
        float shadow = hitsGround(ri, sunMu) ? 0.0 : 1.0;
        vec3 tSun = texture2D(uTransmittanceLut, transUvFromRMu(ri, sunMu)).rgb * shadow;

        float dR = exp(-h / H_RAYLEIGH);
        float dM = exp(-h / H_MIE);
        float dO = ozoneDensity(h);

        vec3 sigmaS_R = BETA_R * dR;
        vec3 sigmaS_M = vec3(mieScat * dM);
        vec3 sigmaT = sigmaS_R + vec3(mieExt * dM) + BETA_OZONE * dO;

        // Approximate isotropic multi-scattering contribution for luminous horizon & twilight.
        float msTerm = clamp(0.05 + 0.06 * max(sunDir.y, 0.0), 0.015, 0.11);
        vec3 msLight = tSun * (sigmaS_R + sigmaS_M) * msTerm * 0.22;

        vec3 single = tSun * (sigmaS_R * pR + sigmaS_M * pM);
        vec3 S = (single + msLight) * uSunIntensity;

        vec3 stepTrans = exp(-sigmaT * dt);
        vec3 integ = (S - S * stepTrans) / max(sigmaT, vec3(1e-6));
        radiance += throughput * integ;
        throughput *= stepTrans;
    }

    // Crisp vibrant tropical cerulean zenith tapering cleanly into luminous pale-azure horizon.
    float dayFactor = smoothstep(-0.02, 0.24, sunDir.y);
    float upFade = smoothstep(-0.01, 0.36, dir.y);
    vec3 azureDome = mix(vec3(0.45, 0.78, 1.12), vec3(0.05, 0.28, 0.96), upFade);
    radiance = mix(radiance, radiance * vec3(0.58, 0.88, 1.56) + azureDome * 0.78, dayFactor * (1.0 - 0.35 * clamp(uHaze - 0.3, 0.0, 1.2)));

    // Rich indigo-violet zenith fading into rose-amber horizon during twilight/afterglow.
    float twilightFactor = smoothstep(-0.22, 0.08, sunDir.y);
    float horizonBand = exp(-abs(dir.y) * 9.5);
    float sunSide = pow(max(dot(normalize(vec3(dir.x, 0.0, dir.z)), normalize(vec3(sunDir.x, 0.0, sunDir.z))), 0.0), 4.0);
    vec3 nightZenith = vec3(0.014, 0.028, 0.072);
    vec3 duskHorizon = mix(vec3(0.055, 0.068, 0.135), vec3(0.65, 0.22, 0.13), sunSide * smoothstep(-0.16, 0.02, sunDir.y));
    vec3 twilightSky = mix(nightZenith, duskHorizon, horizonBand);
    radiance = max(radiance, vec3(0.0)) + twilightSky * (1.0 - twilightFactor * 0.94);

    if (hitEarth) {
        // Reflect soft ocean-blue horizon ground color below y = 0.
        vec3 horizonT = texture2D(uTransmittanceLut, transUvFromRMu(r0, max(sunDir.y, 0.0))).rgb;
        vec3 groundTint = vec3(0.025, 0.055, 0.085) * (horizonT * max(sunDir.y, 0.05) * 0.55 + 0.12);
        radiance = radiance + throughput * groundTint;
    }

    gl_FragColor = vec4(radiance, 1.0);
}
`;

export const EQUIRECT_SKY_FS = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D uSkyViewLut;
uniform vec3 view_position;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunIntensity;

${ATMO_COMMON_GLSL}

void main() {
    float phi = (vUv.x - 0.5) * 2.0 * PI;
    float theta = (vUv.y - 0.5) * PI;
    vec3 dir = vec3(cos(theta) * cos(phi), sin(theta), cos(theta) * sin(phi));
    vec3 col = sampleSkyViewDir(dir, uSkyViewLut);
    float cosS = dot(dir, normalize(uSunDir));
    float aureole = pow(max(cosS, 0.0), 180.0) * 1.4;
    col += uSunColor * aureole * max(uSunDir.y * 2.0 + 0.2, 0.0) * (uSunIntensity * 0.06);
    gl_FragColor = vec4(min(col, vec3(12.0)), 1.0);
}
`;

export const SKY_DOME_VS = /* glsl */ `
attribute vec3 vertex_position;
uniform mat4 matrix_viewProjection;
uniform vec3 view_position;
varying vec3 vWorldDir;
#ifdef PREPASS_PASS
varying float vLinearDepth;
#endif

void main() {
    vWorldDir = vertex_position;
    vec3 worldPos = vertex_position * 2600.0 + view_position;
    vec4 clip = matrix_viewProjection * vec4(worldPos, 1.0);
    #ifdef PREPASS_PASS
    vLinearDepth = clip.w;
    #endif
    gl_Position = clip;
}
`;

export const SKY_DOME_FS = /* glsl */ `
precision highp float;
varying vec3 vWorldDir;
#ifdef PREPASS_PASS
#include "floatAsUintPS"
varying float vLinearDepth;
#endif

uniform sampler2D uSkyViewLut;
uniform vec3 view_position;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunIntensity;
uniform float uUnderwaterBlend;
uniform float uUwDepth;
uniform float uStorm;
uniform float uTime;
uniform float uLightningFlash;
uniform vec3 uLightningDir;

${ATMO_COMMON_GLSL}

float skyHash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float skyNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
        mix(skyHash(i), skyHash(i + vec2(1.0, 0.0)), f.x),
        mix(skyHash(i + vec2(0.0, 1.0)), skyHash(i + vec2(1.0, 1.0)), f.x),
        f.y
    );
}

float skyFbm(vec2 p) {
    float v = 0.0;
    float a = 0.52;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 5; i++) {
        v += a * skyNoise(p);
        p = rot * p * 2.07 + vec2(4.1, -2.7);
        a *= 0.48;
    }
    return v;
}

void main() {
    #ifdef PREPASS_PASS
    gl_FragColor = float2vec4(vLinearDepth);
    return;
    #endif

    vec3 dir = normalize(vWorldDir);
    vec3 sky = sampleSkyViewDir(dir, uSkyViewLut);

    // Crisp solar disc (~0.53 deg apparent angular radius) with soft Mie aureole.
    vec3 sunD = normalize(uSunDir);
    float cosAngle = dot(dir, sunD);
    float disc = smoothstep(0.99982, 0.99993, cosAngle);
    float limb = smoothstep(0.99982, 0.99999, cosAngle);
    float halo = pow(max(cosAngle, 0.0), 640.0) * 1.8 + pow(max(cosAngle, 0.0), 48.0) * 0.09;
    float sunVis = smoothstep(-0.025, 0.03, dir.y) * smoothstep(-0.04, 0.02, sunD.y) * (1.0 - uStorm);

    sky += uSunColor * (disc * (6.0 + 10.0 * limb) + halo * uSunIntensity * 0.09) * sunVis;

    if (uStorm > 0.001) {
        // Brooding layered overcast storm cloud deck with backlit silver-slate rifts and sheet lightning.
        float up = max(dir.y, 0.0);
        vec2 cuv = dir.xz / (up + 0.16);
        vec2 driftA = vec2(uTime * 0.034, uTime * 0.015);
        vec2 driftB = vec2(uTime * 0.058, -uTime * 0.022);
        float cMacro = skyFbm(cuv * 0.72 + driftA);
        float cDetail = skyFbm(cuv * 1.85 + driftB + cMacro * 0.55);
        float density = clamp(cMacro * 0.62 + cDetail * 0.52 - 0.08, 0.0, 1.0);
        float cloudBase = smoothstep(0.28, 0.84, density);
        float rift = 1.0 - smoothstep(0.18, 0.68, cMacro * 0.75 + cDetail * 0.25);

        vec3 darkBelly = vec3(0.016, 0.025, 0.040);
        vec3 stormMid = vec3(0.048, 0.068, 0.094);
        vec3 silverRift = vec3(0.175, 0.228, 0.285);
        vec3 stormCol = mix(stormMid, darkBelly, cloudBase);
        stormCol = mix(stormCol, silverRift, rift * smoothstep(0.02, 0.45, up) * 0.90);

        // Dense slate-grey sea-spray horizon mist swallowing the distant ocean edge.
        float horizonMist = exp(-up * 7.2);
        vec3 mistCol = vec3(0.068, 0.092, 0.120);
        stormCol = mix(stormCol, mistCol, horizonMist * 0.88);

        // Internal cloud-base sheet lightning illuminating storm seams near strike azimuth.
        float boltGlow = pow(max(dot(dir, normalize(uLightningDir)), 0.0), 4.2);
        float broadGlow = 0.14 + 0.86 * boltGlow;
        vec3 flashTint = vec3(0.46, 0.62, 0.92) * uLightningFlash * broadGlow * (0.48 + rift * 0.85);
        stormCol += flashTint;

        sky = mix(sky * 0.32, stormCol, uStorm);
    }

    if (uUnderwaterBlend > 0.001) {
        float uwSun = mix(0.14, 1.0, smoothstep(-0.14, 0.24, sunD.y));
        float uwDepth = max(uUwDepth, max(0.0, -view_position.y));
        float deepT = clamp((uwDepth - 8.0) / 24.0, 0.0, 1.0);
        float camDL = exp(-max(0.0, uwDepth - 8.0) * 0.042);
        vec3 abyssCol = mix(vec3(0.012, 0.165, 0.268), vec3(0.001, 0.018, 0.072), deepT) * camDL;
        vec3 horizonCol = mix(vec3(0.026, 0.275, 0.390), vec3(0.004, 0.056, 0.155), deepT) * camDL;
        vec3 zenithCol = mix(vec3(0.088, 0.515, 0.640), vec3(0.018, 0.215, 0.365), deepT) * camDL;
        vec3 sunnyUwFog = mix(
            mix(abyssCol, horizonCol, smoothstep(-0.48, 0.08, dir.y)),
            zenithCol,
            smoothstep(0.08, 0.78, dir.y)
        ) * uwSun * (0.45 + 0.55 * uSunColor);
        vec3 stormUwFog = vec3(0.006, 0.018, 0.028) + vec3(0.028, 0.056, 0.084) * uLightningFlash;
        vec3 uwFog = mix(sunnyUwFog, stormUwFog, uStorm);
        // Perceptual HDR-safe fade so bright sky radiance matches ACES2-tonemapped underwater color without a top strip.
        float skyUw = 1.0 - pow(1.0 - clamp(uUnderwaterBlend, 0.0, 1.0), 4.0);
        sky = mix(sky, uwFog, skyUw);
    }
    gl_FragColor = vec4(sky, 1.0);
}
`;
