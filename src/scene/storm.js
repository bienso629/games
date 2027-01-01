import { bindAudioUnlockListeners, configurePlaybackAudioSession, resumeAudioContext } from './audioSession.js';
import {
    BLEND_ADDITIVE,
    BLEND_NORMAL,
    BUFFER_DYNAMIC,
    CULLFACE_NONE,
    Entity,
    Mesh,
    MeshInstance,
    PRIMITIVE_TRIANGLES,
    SEMANTIC_COLOR,
    SEMANTIC_POSITION,
    SEMANTIC_TEXCOORD0,
    ShaderMaterial,
    TYPE_FLOAT32,
    Vec3,
    VertexBuffer,
    VertexFormat
} from 'playcanvas';

const RAIN_COUNT = 2200;
const RAIN_BOX_XZ = 46.0;
const RAIN_BOX_Y = 23.0;
const RAIN_VERTS_PER_DROP = 6;
const MAX_SPLASHES = 520;
const SPLASH_VERTS = 6;
const BOLT_MAX_SEGS = 2800;
const BOLT_VERTS_PER_SEG = 6;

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
uniform float uOpacity;
uniform float uLightningFlash;
varying vec2 vUv;
varying vec4 vColor;
void main() {
    // vColor.r: <0.5 = horizontal expanding ripple ring, >=0.5 = vertical micro crown splash
    // vColor.g: normalized age (0..1)
    float age = clamp(vColor.g, 0.0, 1.0);
    float alpha = 0.0;
    vec2 d = vUv * 2.0 - 1.0;

    if (vColor.r < 0.5) {
        float r = length(d);
        if (r > 1.0) discard;
        float ringR = mix(0.18, 0.92, age);
        float w = mix(0.085, 0.045, age);
        float ring = exp(-pow((r - ringR) / w, 2.0));
        alpha = ring * (1.0 - age) * (1.0 - age) * vColor.a * uOpacity * 0.55;
    } else {
        // Ultra-fine raindrop bounce crown (no chunky cartoon blobs)
        float x = d.x;
        float y = vUv.y;
        float hArc = sin(age * 3.14159);
        float leftJet = exp(-pow((x + (0.14 + age * 0.52)) * 9.5, 2.0) - pow((y - (0.18 + hArc * 0.58)) * 7.5, 2.0));
        float rightJet = exp(-pow((x - (0.14 + age * 0.52)) * 9.5, 2.0) - pow((y - (0.18 + hArc * 0.58)) * 7.5, 2.0));
        float midDot = exp(-pow((x + (vColor.b - 0.5) * 0.36) * 11.0, 2.0) - pow((y - (0.30 + hArc * 0.56)) * 8.5, 2.0));
        float shape = max(max(leftJet, rightJet), midDot * 0.85);
        alpha = shape * (1.0 - age * age) * vColor.a * uOpacity;
    }

    if (alpha < 0.015) discard;
    vec3 col = mix(vec3(0.62, 0.72, 0.80), vec3(0.95, 0.98, 1.0), clamp(uLightningFlash * 1.3 + 0.18, 0.0, 1.0));
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.75));
}
`;

const RAIN_VS = /* glsl */ `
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

const RAIN_FS = /* glsl */ `
precision highp float;
uniform float uOpacity;
uniform float uLightningFlash;
varying vec2 vUv;
varying vec4 vColor;
void main() {
    float across = abs(vUv.x * 2.0 - 1.0);
    float edge = smoothstep(1.0, 0.15, across);
    float along = smoothstep(0.0, 0.14, vUv.y) * smoothstep(1.0, 0.10, vUv.y);
    float alpha = edge * along * vColor.a * uOpacity;
    if (alpha < 0.004) discard;
    vec3 baseCol = mix(vec3(0.58, 0.67, 0.76), vec3(0.90, 0.96, 1.0), clamp(uLightningFlash * 1.4, 0.0, 1.0));
    gl_FragColor = vec4(baseCol, alpha);
}
`;

const BOLT_VS = /* glsl */ `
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

const BOLT_HALO_VS = /* glsl */ `
attribute vec3 vertex_position;
attribute vec4 vertex_texCoord0;
attribute vec4 vertex_color;
uniform mat4 matrix_viewProjection;
varying vec4 vTex;
varying vec4 vColor;
void main() {
    vTex = vertex_texCoord0;
    vColor = vertex_color;
    gl_Position = matrix_viewProjection * vec4(vertex_position, 1.0);
}
`;

// Exact analytic line-integral of a 2D Gaussian filament along each segment.
// Adjacent segment erf boundary terms cancel identically: zero seams, zero spikes, zero fold-over artifacts.
const BOLT_HALO_FS = /* glsl */ `
precision highp float;
uniform float uBoltAlpha;
varying vec4 vTex;
varying vec4 vColor;

float erfApprox(float x) {
    float s = sign(x);
    float a = abs(x);
    float t = 1.0 + a * (0.278393 + a * (0.230389 + a * (0.000972 + a * 0.078108)));
    float t2 = t * t;
    return s * (1.0 - 1.0 / (t2 * t2));
}

void main() {
    float u = vTex.x;
    float v0 = vTex.y;
    float v1 = vTex.z;
    float a0 = vTex.w;
    float a1 = vColor.a;
    float segLen = max(v0 - v1, 1e-4);
    float t = clamp(v0 / segLen, 0.0, 1.0);
    float alphaV = mix(a0, a1, t);
    float haloBoost = pow(clamp(alphaV, 0.0, 1.0), 1.65);

    float k1 = 0.21;
    float k2 = 0.44;
    float u1 = u / k1;
    float u2 = u / k2;
    float e1 = 0.5 * (erfApprox(v0 / k1) - erfApprox(v1 / k1));
    float e2 = 0.5 * (erfApprox(v0 / k2) - erfApprox(v1 / k2));
    float g1 = exp(-u1 * u1) * e1;
    float g2 = exp(-u2 * u2) * e2;
    float inner = g1 * 0.90;
    float outer = g2 * 0.34;
    float whiteMix = exp(-u1 * u1 * 1.45) * e1;

    vec3 deepTint = vColor.rgb * vec3(0.74, 0.54, 1.0);
    vec3 plasma = mix(deepTint, mix(vColor.rgb, vec3(0.86, 0.88, 1.0), 0.32), clamp(whiteMix * 0.62, 0.0, 0.68));
    float intensity = (inner + outer) * haloBoost * uBoltAlpha;
    if (intensity < 0.004) discard;
    gl_FragColor = vec4(plasma * intensity, 1.0);
}
`;

// Exact analytic line-integral incandescent core matching BOLT_HALO_FS: zero miters, bowties, or corner slits.
const BOLT_FS = /* glsl */ `
precision highp float;
uniform float uBoltAlpha;
varying vec4 vTex;
varying vec4 vColor;

float erfApproxCore(float x) {
    float s = sign(x);
    float a = abs(x);
    float t = 1.0 + a * (0.278393 + a * (0.230389 + a * (0.000972 + a * 0.078108)));
    float t2 = t * t;
    return s * (1.0 - 1.0 / (t2 * t2));
}

void main() {
    float u = vTex.x;
    float v0 = vTex.y;
    float v1 = vTex.z;
    float a0 = vTex.w;
    float a1 = vColor.a;
    float segLen = max(v0 - v1, 1e-4);
    float t = clamp(v0 / segLen, 0.0, 1.0);
    float alphaV = mix(a0, a1, t);
    float coreBoost = pow(clamp(alphaV, 0.0, 1.0), 2.10);

    float k1 = 0.19;
    float k2 = 0.44;
    float u1 = u / k1;
    float u2 = u / k2;
    float e1 = 0.5 * (erfApproxCore(v0 / k1) - erfApproxCore(v1 / k1));
    float e2 = 0.5 * (erfApproxCore(v0 / k2) - erfApproxCore(v1 / k2));
    float hotLine = exp(-u1 * u1) * e1;
    float rimGlow = exp(-u2 * u2) * e2;

    vec3 col = mix(vColor.rgb, vec3(1.0, 1.0, 1.0), clamp(hotLine * 1.15 + 0.18, 0.0, 1.0));
    float intensity = (hotLine * 19.5 * coreBoost + rimGlow * 1.35 * alphaV) * uBoltAlpha;
    if (intensity < 0.012) discard;
    gl_FragColor = vec4(col * intensity, 1.0);
}
`;

const CLOUD_GLOW_FS = /* glsl */ `
precision highp float;
uniform float uGlowAlpha;
varying vec2 vUv;
varying vec4 vColor;
void main() {
    vec2 d = vUv * 2.0 - 1.0;
    float r2 = dot(d, d);
    if (r2 > 1.0) discard;
    float core = exp(-r2 * 6.4) * 0.16;
    float haze = exp(-r2 * 2.3) * 0.06;
    float intensity = (core + haze) * vColor.a * uGlowAlpha;
    vec3 deepViolet = vec3(vColor.r * 0.68, vColor.g * 0.48, vColor.b);
    gl_FragColor = vec4(deepViolet * intensity, 1.0);
}
`;

function makeDynamicQuadMesh(app, name, maxVerts, mat, drawOrder) {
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

    const mi = new MeshInstance(mesh, mat);
    mi.cull = false;
    mi.castShadow = false;
    mi.receiveShadow = false;
    mi.drawOrder = drawOrder;

    const entity = new Entity(name);
    entity.addComponent('render', {
        meshInstances: [mi],
        castShadows: false,
        receiveShadows: false
    });
    const worldLayer = app.scene.layers.getLayerByName('World');
    if (worldLayer) entity.render.layers = [worldLayer.id];
    app.root.addChild(entity);
    return { entity, mesh, vb, data, mi };
}

function makeHaloQuadMesh(app, name, maxVerts, mat, drawOrder) {
    const device = app.graphicsDevice;
    const format = new VertexFormat(device, [
        { semantic: SEMANTIC_POSITION, components: 3, type: TYPE_FLOAT32 },
        { semantic: SEMANTIC_TEXCOORD0, components: 4, type: TYPE_FLOAT32 },
        { semantic: SEMANTIC_COLOR, components: 4, type: TYPE_FLOAT32 }
    ]);
    const data = new Float32Array(maxVerts * 11);
    const vb = new VertexBuffer(device, format, maxVerts, { usage: BUFFER_DYNAMIC, data });
    const mesh = new Mesh(device);
    mesh.vertexBuffer = vb;
    mesh.primitive[0].type = PRIMITIVE_TRIANGLES;
    mesh.primitive[0].base = 0;
    mesh.primitive[0].count = 0;
    mesh.primitive[0].indexed = false;

    const mi = new MeshInstance(mesh, mat);
    mi.cull = false;
    mi.castShadow = false;
    mi.receiveShadow = false;
    mi.drawOrder = drawOrder;

    const entity = new Entity(name);
    entity.addComponent('render', {
        meshInstances: [mi],
        castShadows: false,
        receiveShadows: false
    });
    const worldLayer = app.scene.layers.getLayerByName('World');
    if (worldLayer) entity.render.layers = [worldLayer.id];
    app.root.addChild(entity);
    return { entity, mesh, vb, data, mi };
}

function writeHaloVert(arr, off, x, y, z, u, v0, v1, a0, r, g, b, a1) {
    arr[off] = x;
    arr[off + 1] = y;
    arr[off + 2] = z;
    arr[off + 3] = u;
    arr[off + 4] = v0;
    arr[off + 5] = v1;
    arr[off + 6] = a0;
    arr[off + 7] = r;
    arr[off + 8] = g;
    arr[off + 9] = b;
    arr[off + 10] = a1;
    return off + 11;
}

function writeVert(arr, off, x, y, z, u, v, r, g, b, a) {
    arr[off] = x;
    arr[off + 1] = y;
    arr[off + 2] = z;
    arr[off + 3] = u;
    arr[off + 4] = v;
    arr[off + 5] = r;
    arr[off + 6] = g;
    arr[off + 7] = b;
    arr[off + 8] = a;
    return off + 9;
}

function createStormAudio() {
    let ctx = null;
    let masterGain = null;
    let rainGain = null;
    let windFilter = null;
    let windGain = null;
    let noiseBuffer = null;
    let muted = false;
    let active = false;

    const ensure = () => {
        if (ctx) return true;
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return false;
        try {
            configurePlaybackAudioSession();
            ctx = new AudioCtx();
            masterGain = ctx.createGain();
            masterGain.gain.value = 0.0;
            masterGain.connect(ctx.destination);

            // 3s reusable white noise buffer for rain, gale wind, and rolling thunder.
            const sr = ctx.sampleRate;
            const len = sr * 3;
            noiseBuffer = ctx.createBuffer(1, len, sr);
            const ch = noiseBuffer.getChannelData(0);
            let last = 0;
            for (let i = 0; i < len; i++) {
                const w = Math.random() * 2 - 1;
                last = (last + 0.05 * w) / 1.05;
                ch[i] = w * 0.55 + last * 1.45;
            }

            // Heavy pouring rain bed
            const rainSrc = ctx.createBufferSource();
            rainSrc.buffer = noiseBuffer;
            rainSrc.loop = true;
            const rainHp = ctx.createBiquadFilter();
            rainHp.type = 'highpass';
            rainHp.frequency.value = 650;
            const rainBp = ctx.createBiquadFilter();
            rainBp.type = 'bandpass';
            rainBp.frequency.value = 1850;
            rainBp.Q.value = 0.55;
            rainGain = ctx.createGain();
            rainGain.gain.value = 0.36;
            rainSrc.connect(rainHp);
            rainHp.connect(rainBp);
            rainBp.connect(rainGain);
            rainGain.connect(masterGain);
            rainSrc.start();

            // Howling ocean gale wind
            const windSrc = ctx.createBufferSource();
            windSrc.buffer = noiseBuffer;
            windSrc.loop = true;
            windFilter = ctx.createBiquadFilter();
            windFilter.type = 'bandpass';
            windFilter.frequency.value = 260;
            windFilter.Q.value = 1.6;
            windGain = ctx.createGain();
            windGain.gain.value = 0.42;
            windSrc.connect(windFilter);
            windFilter.connect(windGain);
            windGain.connect(masterGain);
            windSrc.start();
            return true;
        } catch {
            return false;
        }
    };

    // Unlock eagerly on the first real touch/pointer/click/key gesture (even before switching to Storm Tempest)
    // so switching scenes with a PS controller on iPadOS produces rain/wind/thunder immediately.
    const unlock = () => {
        if (!ensure()) return;
        if (ctx.state !== 'running') {
            resumeAudioContext(ctx);
        }
    };

    const unbindUnlock = bindAudioUnlockListeners(unlock);

    return {
        setMuted(flag) {
            muted = Boolean(flag);
        },
        update(intensity, t) {
            active = intensity > 0.01;
            if (!ctx || !masterGain) return;
            const target = (muted || !active) ? 0.0 : intensity * 0.45;
            masterGain.gain.setTargetAtTime(target, ctx.currentTime, 0.25);
            if (windFilter) {
                windFilter.frequency.setTargetAtTime(210 + Math.sin(t * 0.37) * 95 + Math.sin(t * 0.14) * 70, ctx.currentTime, 0.2);
            }
        },
        playThunder(delaySec = 0.28, strength = 1.0) {
            if (muted || !active || !ctx || ctx.state !== 'running' || !noiseBuffer) return;
            const start = ctx.currentTime + delaySec;
            const src = ctx.createBufferSource();
            src.buffer = noiseBuffer;
            src.loop = true;
            const lp = ctx.createBiquadFilter();
            lp.type = 'lowpass';
            lp.frequency.setValueAtTime(280, start);
            lp.frequency.exponentialRampToValueAtTime(68, start + 2.8);
            const g = ctx.createGain();
            g.gain.setValueAtTime(0.001, start);
            g.gain.linearRampToValueAtTime(Math.min(1.0, 0.85 * strength), start + 0.08);
            g.gain.exponentialRampToValueAtTime(0.28 * strength, start + 0.65);
            g.gain.exponentialRampToValueAtTime(0.001, start + 3.8);
            src.connect(lp);
            lp.connect(g);
            g.connect(masterGain);
            src.start(start);
            src.stop(start + 3.9);
        },
        destroy() {
            unbindUnlock();
            if (ctx) ctx.close().catch(() => {});
        }
    };
}

/**
 * Asymmetric stepped-leader fractal subdivision (random split t ∈ [0.34..0.66], displaced perpendicular
 * to the actual segment vector) producing organic nervous crackle instead of stiff polygonal rulers.
 */
function subdivideChain3D(p0, p1, disp, rough, depth, rx, rz, rng, outPts) {
    if (depth <= 0) {
        outPts.push({ x: p1.x, y: p1.y, z: p1.z });
        return;
    }
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const dz = p1.z - p0.z;
    const len = Math.hypot(dx, dy, dz) || 1.0;

    // In-plane perpendicular unit vector relative to the sky-facing axis (rx, rz)
    const dirLat = (dx * rx + dz * rz) / len;
    const dirY = dy / len;
    let pLat = -dirY;
    let pY = dirLat;
    const pLen = Math.hypot(pLat, pY) || 1.0;
    pLat /= pLen;
    pY /= pLen;

    // Random split breaks robotic midpoint symmetry; occasional sharp jog gives realistic air-breakdown kinks
    const splitT = 0.34 + rng() * 0.32;
    const spike = rng() < 0.22 ? 1.48 : 1.0;
    const offset = (rng() - 0.5) * disp * spike;
    const depthAmt = (rng() - 0.5) * disp * 0.24;
    const nx = -rz;
    const nz = rx;

    const mid = {
        x: p0.x + dx * splitT + rx * pLat * offset + nx * depthAmt,
        y: p0.y + dy * splitT + pY * offset,
        z: p0.z + dz * splitT + rz * pLat * offset + nz * depthAmt
    };
    const nextDisp = disp * (rough * (0.86 + rng() * 0.24));
    subdivideChain3D(p0, mid, nextDisp, rough, depth - 1, rx, rz, rng, outPts);
    subdivideChain3D(mid, p1, nextDisp, rough, depth - 1, rx, rz, rng, outPts);
}

const LIGHTNING_ARCHETYPES = [
    'twin-split',
    'sweeping-fork',
    'cloud-spider',
    'vertical-kraken',
    'triple-cascade',
    'ribbon-web'
];

const LIGHTNING_PALETTES = [
    [0.44, 0.30, 1.0], // Vivid electric violet-indigo (reference 1798506197518)
    [0.26, 0.44, 1.0], // Electric cobalt-periwinkle
    [0.56, 0.32, 1.0], // Stormy neon lavender-violet
    [0.34, 0.52, 1.0]  // Crisp royal blue-indigo
];

/**
 * Generates one-of-a-kind multi-tier branching storm lightning matching screenshot_1798506197518:
 *   - 6 shuffled archetypes (twin-split, sweeping-fork, cloud-spider, vertical-kraken, triple-cascade, ribbon-web)
 *   - Up to 4 recursive branching tiers (thick white-violet primary leaders -> razor-thin capillary twigs)
 *   - Every strike returns unique shape, direction, width taper, color palette, cloud flash glow & flicker envelope
 */
function generateBoltStrike(origin, rx, rz, archetype, rng = Math.random) {
    const mirror = rng() < 0.5 ? -1.0 : 1.0;
    const rough = 0.52 + rng() * 0.14;
    const trunkScale = 0.72 + rng() * 0.70; // Dramatically different overall girth from bolt to bolt
    const tint = LIGHTNING_PALETTES[Math.floor(rng() * LIGHTNING_PALETTES.length)];
    const polylines = [];
    const glows = [];

    const addPt = (x, y, z) => ({ x, y, z });
    const makePtOff = (lat, y, dep = 0) => addPt(
        origin.x + rx * lat * mirror - rz * dep,
        y,
        origin.z + rz * lat * mirror + rx * dep
    );

    const buildLeader = (p0, p1, wStart, wEnd, alpha, disp, depth, fadeStart = false, fadeEnd = false, rvStart = 0.0, rvSpan = 0.85) => {
        const raw = [p0];
        subdivideChain3D(p0, p1, disp, rough, depth, rx, rz, rng, raw);
        const last = Math.max(1, raw.length - 1);
        const phase = rng() * Math.PI * 2.0;
        const line = raw.map((pt, i) => {
            const t = i / last;
            let endFade = 1.0;
            if (fadeStart && i === 0) endFade = 0.0;
            else if (fadeStart && i === 1) endFade = 0.68;
            if (fadeEnd && i === last) endFade = 0.0;
            else if (fadeEnd && i === last - 1) endFade *= 0.58;

            // Smooth low-frequency plasma brightness & girth variation (avoids spiky per-vertex halo teeth)
            const bead = 0.88 + 0.16 * Math.sin(t * 9.0 + phase);
            const wMod = 0.92 + 0.14 * Math.cos(t * 7.0 + phase * 1.3);
            // Soft veil inside upper thundercloud ceiling so bolts erupt out of dark clouds instead of sticking on top
            const cloudT = Math.max(0.0, Math.min(1.0, (206.0 - pt.y) / 48.0));
            const cloudVeil = 0.62 + 0.38 * (cloudT * cloudT * (3.0 - 2.0 * cloudT));

            return {
                x: pt.x,
                y: pt.y,
                z: pt.z,
                w: (wStart + (wEnd - wStart) * Math.pow(t, 0.78)) * Math.max(0.55, wMod),
                a: Math.min(1.0, alpha * (1.0 - t * 0.24) * endFade * bead * cloudVeil),
                rv: Math.min(1.0, rvStart + t * rvSpan),
                jit: (depth >= 5 ? 0.36 : 0.22) * (1.0 - Math.abs(t - 0.5) * 0.8)
            };
        });
        polylines.push(line);
        return line;
    };

    // Recursive organic fork spawner with true high-frequency micro-crackle at every branching tier
    const spawnForks = (parent, tier, maxTier, count, minFrac, maxFrac, lenMin, lenMax, angleBias, spread) => {
        if (tier > maxTier || parent.length < 5) return;
        for (let b = 0; b < count; b++) {
            const f = minFrac + ((b + rng() * 0.78) / count) * (maxFrac - minFrac);
            const idx = Math.max(1, Math.min(parent.length - 2, Math.floor(f * (parent.length - 1))));
            const o = parent[idx];
            const prev = parent[Math.max(0, idx - 1)];
            const segLat = (o.x - prev.x) * rx + (o.z - prev.z) * rz;
            const segY = o.y - prev.y;
            const baseAng = Math.atan2(segY, segLat * mirror);
            const sideSign = (b % 2 === 0 ? 1 : -1) * (rng() < 0.76 ? 1 : -1);
            const ang = angleBias !== null
                ? angleBias + (rng() - 0.5) * spread
                : baseAng + sideSign * (0.30 + rng() * spread);
            const len = lenMin + rng() * (lenMax - lenMin);
            const endLat = Math.cos(ang) * len * mirror;
            const endY = Math.max(-1.0, o.y + Math.sin(ang) * len);
            const dep = (rng() - 0.5) * len * 0.26;
            const endPt = addPt(o.x + rx * endLat - rz * dep, endY, o.z + rz * endLat + rx * dep);
            const depth = tier === 1 ? 5 : tier === 2 ? 4 : 3;
            const wScale = tier === 1 ? 0.34 : tier === 2 ? 0.48 : 0.56;
            const aScale = tier === 1 ? 0.66 : tier === 2 ? 0.62 : 0.58;
            const wMin = tier === 1 ? 0.48 : tier === 2 ? 0.30 : 0.20;
            const wJitter = 0.72 + rng() * 0.58;
            const w0 = Math.max(wMin, o.w * (wScale + rng() * 0.14) * wJitter);
            const branch = buildLeader(
                { x: o.x, y: o.y, z: o.z },
                endPt,
                w0,
                Math.max(0.16, w0 * 0.36),
                Math.min(0.86, o.a * aScale * (0.85 + rng() * 0.28)),
                len * (0.36 + rng() * 0.20),
                depth,
                false,
                true,
                o.rv ?? 0.2,
                0.28
            );
            if (tier < maxTier && rng() < (tier === 1 ? 0.88 : 0.60)) {
                const subCount = tier === 1 ? (2 + Math.floor(rng() * 2)) : (1 + Math.floor(rng() * 2));
                spawnForks(branch, tier + 1, maxTier, subCount, 0.16, 0.80, len * 0.30, len * 0.56, null, 0.80);
            }
        }
    };

    const topY = origin.y;
    glows.push({ x: origin.x, y: topY - 12.0, z: origin.z, r: 62.0 + rng() * 28.0, a: 0.82 });

    if (archetype === 'twin-split') {
        // Signature twin-leader storm bolt bursting out of a glowing cloud pocket (matches 1798506197518)
        const hub = makePtOff(8 + rng() * 14, topY - 22 - rng() * 18, (rng() - 0.5) * 10);
        const start = makePtOff(-32 - rng() * 22, topY + 24, (rng() - 0.5) * 12);
        const entry = buildLeader(start, hub, 3.3 * trunkScale, 2.9 * trunkScale, 1.0, 26.0, 4, true, false);
        const leftEnd = makePtOff(-18 - rng() * 28, -2.0, (rng() - 0.5) * 26);
        const rightEnd = makePtOff(128 + rng() * 46, -2.0 + rng() * 18.0, (rng() - 0.5) * 28);
        const leftLeg = buildLeader(hub, leftEnd, 3.1 * trunkScale, 1.55 * trunkScale, 1.0, 48.0, 6, false, false, 0.18, 0.72);
        const rightLeg = buildLeader(hub, rightEnd, 2.15 * trunkScale, 0.92 * trunkScale, 0.88, 58.0, 6, false, false, 0.18, 0.75);
        glows.push({ x: hub.x, y: hub.y + 4.0, z: hub.z, r: 78.0, a: 0.90 });
        spawnForks(entry, 1, 2, 2, 0.25, 0.85, 26, 52, null, 0.65);
        spawnForks(leftLeg, 1, 3, 6, 0.08, 0.82, 34, 78, null, 0.72);
        spawnForks(rightLeg, 1, 3, 6, 0.08, 0.84, 28, 72, null, 0.76);
        // Connecting tangled web filaments bridging the open fork gap between both leaders
        const midBridgeA = leftLeg[Math.floor(leftLeg.length * (0.28 + rng() * 0.16))];
        const midBridgeB = rightLeg[Math.floor(rightLeg.length * (0.45 + rng() * 0.18))];
        if (midBridgeA && midBridgeB) {
            const bridge = buildLeader(midBridgeA, midBridgeB, 0.48 * trunkScale, 0.26 * trunkScale, 0.52, 26.0, 4);
            spawnForks(bridge, 2, 3, 2, 0.20, 0.78, 18, 42, -Math.PI * 0.45, 0.85);
        }
    } else if (archetype === 'sweeping-fork') {
        const start = makePtOff(-78 - rng() * 32, topY + 18, (rng() - 0.5) * 18);
        const end = makePtOff(92 + rng() * 44, -2.0, (rng() - 0.5) * 28);
        const main = buildLeader(start, end, 3.2 * trunkScale, 1.15 * trunkScale, 1.0, 64.0, 6, true, false, 0.0, 0.85);
        glows.push({ x: (start.x + end.x) * 0.38 + start.x * 0.24, y: topY - 26, z: origin.z, r: 68.0, a: 0.78 });
        spawnForks(main, 1, 3, 7, 0.12, 0.82, 34, 88, null, 0.78);
    } else if (archetype === 'cloud-spider') {
        // Horizontal-diagonal anvil crawler sprawling across upper dark storm clouds with dangling feelers
        const start = makePtOff(-115 - rng() * 35, topY - 8 + rng() * 24, (rng() - 0.5) * 22);
        const end = makePtOff(125 + rng() * 35, topY - 46 - rng() * 28, (rng() - 0.5) * 24);
        const spine = buildLeader(start, end, 2.85 * trunkScale, 0.80 * trunkScale, 0.96, 56.0, 6, true, true, 0.0, 0.72);
        glows.push({ x: origin.x, y: topY - 22, z: origin.z, r: 84.0, a: 0.82 });
        spawnForks(spine, 1, 3, 8, 0.08, 0.88, 38, 96, -Math.PI * 0.48, 0.95);
        // One dramatic cloud-to-horizon drop from mid-spider
        const dropPt = spine[Math.floor(spine.length * (0.32 + rng() * 0.34))];
        if (dropPt) {
            const drop = buildLeader(dropPt, addPt(dropPt.x + rx * (rng() - 0.5) * 58, -2.0, dropPt.z + rz * (rng() - 0.5) * 42), 2.25 * trunkScale, 1.15 * trunkScale, 0.98, 38.0, 5);
            spawnForks(drop, 1, 3, 4, 0.12, 0.78, 24, 58, null, 0.65);
        }
    } else if (archetype === 'triple-cascade') {
        const apex = makePtOff((rng() - 0.5) * 20, topY + 12, (rng() - 0.5) * 14);
        const hub = makePtOff((rng() - 0.5) * 18, topY - 24 - rng() * 14, (rng() - 0.5) * 14);
        buildLeader(apex, hub, 3.25 * trunkScale, 2.85 * trunkScale, 1.0, 20.0, 3, true, false);
        const spreads = [-96 - rng() * 34, (rng() - 0.5) * 32, 92 + rng() * 38];
        const legMults = [0.62, 1.0, 0.42];
        for (let k = 0; k < 3; k++) {
            const end = makePtOff(spreads[k], k === 1 ? -2.0 : (rng() * 16.0 - 2.0), (rng() - 0.5) * 28);
            const lm = legMults[k] * trunkScale;
            const leg = buildLeader(hub, end, 2.9 * lm, 1.05 * lm, k === 1 ? 1.0 : 0.62 + legMults[k] * 0.35, 44.0, 5);
            spawnForks(leg, 1, 3, 4, 0.12, 0.82, 26, 64, null, 0.72);
        }
    } else if (archetype === 'ribbon-web') {
        // High sweeping intra-cloud sheet lightning arc curling gracefully across the sky
        const start = makePtOff(-98 - rng() * 28, topY - 38 + rng() * 18, (rng() - 0.5) * 20);
        const crest = makePtOff((rng() - 0.5) * 32, topY + 14 + rng() * 14, (rng() - 0.5) * 16);
        const end = makePtOff(104 + rng() * 30, topY - 48 - rng() * 22, (rng() - 0.5) * 22);
        const leftArc = buildLeader(start, crest, 0.82 * trunkScale, 2.65 * trunkScale, 0.84, 34.0, 4, true, false);
        const rightArc = buildLeader(crest, end, 2.65 * trunkScale, 0.72 * trunkScale, 0.96, 38.0, 4, false, true);
        glows.push({ x: crest.x, y: crest.y - 10, z: crest.z, r: 88.0, a: 0.86 });
        spawnForks(leftArc, 1, 3, 4, 0.15, 0.85, 32, 76, -Math.PI * 0.60, 0.85);
        spawnForks(rightArc, 1, 3, 5, 0.12, 0.86, 36, 86, -Math.PI * 0.36, 0.85);
    } else {
        // 'vertical-kraken': dramatic crooked cloud-to-ocean strike with fierce twisting side legs
        const start = makePtOff((rng() - 0.5) * 24, topY + 18, (rng() - 0.5) * 16);
        const end = makePtOff((rng() - 0.5) * 54, -2.0, (rng() - 0.5) * 28);
        const trunk = buildLeader(start, end, 3.45 * trunkScale, 1.45 * trunkScale, 1.0, 56.0, 6, true, false, 0.0, 0.85);
        spawnForks(trunk, 1, 3, 7, 0.08, 0.80, 34, 82, null, 0.78);
    }

    // Unique multi-peak flicker pattern per strike (1..3 rapid natural restrikes)
    const pulses = [];
    const pulseCount = 1 + Math.floor(rng() * 3);
    for (let p = 0; p < pulseCount; p++) {
        pulses.push({
            at: p === 0 ? 0.07 : 0.24 + p * 0.20 + rng() * 0.08,
            w: 0.08 + rng() * 0.07,
            amp: p === 0 ? 1.0 : 0.65 + rng() * 0.32
        });
    }

    return { polylines, glows, tint, pulses, archetype };
}

export function createStormSystem(app, cameraEntity, sources = {}) {
    const rainMat = new ShaderMaterial({
        uniqueName: 'StormRainStreaks_v1',
        attributes: {
            vertex_position: SEMANTIC_POSITION,
            vertex_texCoord0: SEMANTIC_TEXCOORD0,
            vertex_color: SEMANTIC_COLOR
        },
        vertexGLSL: RAIN_VS,
        fragmentGLSL: RAIN_FS
    });
    rainMat.blendType = BLEND_NORMAL;
    rainMat.depthWrite = false;
    rainMat.depthTest = true;
    rainMat.cull = CULLFACE_NONE;
    rainMat.setParameter('uOpacity', 0.0);
    rainMat.setParameter('uLightningFlash', 0.0);

    const splashMat = new ShaderMaterial({
        uniqueName: 'StormRainSplashes_v1',
        attributes: {
            vertex_position: SEMANTIC_POSITION,
            vertex_texCoord0: SEMANTIC_TEXCOORD0,
            vertex_color: SEMANTIC_COLOR
        },
        vertexGLSL: SPLASH_VS,
        fragmentGLSL: SPLASH_FS
    });
    splashMat.blendType = BLEND_NORMAL;
    splashMat.depthWrite = false;
    splashMat.depthTest = true;
    splashMat.cull = CULLFACE_NONE;
    splashMat.setParameter('uOpacity', 0.0);
    splashMat.setParameter('uLightningFlash', 0.0);

    const boltHaloMat = new ShaderMaterial({
        uniqueName: 'StormLightningHalo_v2',
        attributes: {
            vertex_position: SEMANTIC_POSITION,
            vertex_texCoord0: SEMANTIC_TEXCOORD0,
            vertex_color: SEMANTIC_COLOR
        },
        vertexGLSL: BOLT_HALO_VS,
        fragmentGLSL: BOLT_HALO_FS
    });
    boltHaloMat.blendType = BLEND_ADDITIVE;
    boltHaloMat.depthWrite = false;
    boltHaloMat.depthTest = true;
    boltHaloMat.cull = CULLFACE_NONE;
    boltHaloMat.setParameter('uBoltAlpha', 0.0);

    const boltMat = new ShaderMaterial({
        uniqueName: 'StormLightningBolt_v3',
        attributes: {
            vertex_position: SEMANTIC_POSITION,
            vertex_texCoord0: SEMANTIC_TEXCOORD0,
            vertex_color: SEMANTIC_COLOR
        },
        vertexGLSL: BOLT_HALO_VS,
        fragmentGLSL: BOLT_FS
    });
    boltMat.blendType = BLEND_ADDITIVE;
    boltMat.depthWrite = false;
    boltMat.depthTest = true;
    boltMat.cull = CULLFACE_NONE;
    boltMat.setParameter('uBoltAlpha', 0.0);

    const cloudGlowMat = new ShaderMaterial({
        uniqueName: 'StormCloudGlow_v1',
        attributes: {
            vertex_position: SEMANTIC_POSITION,
            vertex_texCoord0: SEMANTIC_TEXCOORD0,
            vertex_color: SEMANTIC_COLOR
        },
        vertexGLSL: BOLT_VS,
        fragmentGLSL: CLOUD_GLOW_FS
    });
    cloudGlowMat.blendType = BLEND_ADDITIVE;
    cloudGlowMat.depthWrite = false;
    cloudGlowMat.depthTest = true;
    cloudGlowMat.cull = CULLFACE_NONE;
    cloudGlowMat.setParameter('uGlowAlpha', 0.0);

    const rain = makeDynamicQuadMesh(app, 'StormRainSystem', RAIN_COUNT * RAIN_VERTS_PER_DROP, rainMat, 16);
    const splashesMesh = makeDynamicQuadMesh(app, 'StormRainSplashes', MAX_SPLASHES * SPLASH_VERTS, splashMat, 17);
    const cloudGlow = makeDynamicQuadMesh(app, 'StormCloudGlow', 4 * 6, cloudGlowMat, 17);
    const boltHalo = makeHaloQuadMesh(app, 'StormLightningHalo', BOLT_MAX_SEGS * BOLT_VERTS_PER_SEG, boltHaloMat, 18);
    const bolt = makeHaloQuadMesh(app, 'StormLightningBolt', BOLT_MAX_SEGS * BOLT_VERTS_PER_SEG, boltMat, 19);

    // Fine airy storm rain needles: energy-preserving ~1.3px AA width keeps streaks continuous yet delicate.
    const drops = Array.from({ length: RAIN_COUNT }, () => ({
        rx: (Math.random() - 0.5) * RAIN_BOX_XZ,
        ry: Math.random() * RAIN_BOX_Y,
        rz: (Math.random() - 0.5) * RAIN_BOX_XZ,
        speed: 28.0 + Math.random() * 14.0,
        len: 0.72 + Math.random() * 0.56,
        width: 0.0040 + Math.random() * 0.0020,
        alpha: 0.24 + Math.random() * 0.14
    }));

    const splashes = [];
    let groundAccum = 0;
    let charAccum = 0;
    let skiAccum = 0;
    let rockAccum = 0;
    let rockCacheTimer = 0;
    let nearRocks = [];
    const tmpPlayerPos = new Vec3();

    const audio = createStormAudio();
    const state = {
        intensity: 0.0,
        targetIntensity: 0.0,
        time: 0.0,
        flash: 0.0,
        boltAlpha: 0.0,
        strikeTimer: 2.2,
        boltAge: 99.0,
        boltDuration: 0.42,
        boltPolylines: [],
        boltGlows: [],
        boltTint: [0.54, 0.44, 1.0],
        boltPulses: [{ at: 0.08, w: 0.12, amp: 1.0 }],
        lastArchetype: '',
        archetypeBag: [],
        strikeDir: [0.35, 0.42, -0.84],
        muted: false
    };

    const pickNextArchetype = () => {
        if (state.archetypeBag.length === 0) {
            state.archetypeBag = [...LIGHTNING_ARCHETYPES];
            for (let i = state.archetypeBag.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                const tmp = state.archetypeBag[i];
                state.archetypeBag[i] = state.archetypeBag[j];
                state.archetypeBag[j] = tmp;
            }
            // Prevent repeating previous strike's style across bag boundaries
            if (state.archetypeBag[state.archetypeBag.length - 1] === state.lastArchetype && state.archetypeBag.length > 1) {
                const tmp = state.archetypeBag[0];
                state.archetypeBag[0] = state.archetypeBag[state.archetypeBag.length - 1];
                state.archetypeBag[state.archetypeBag.length - 1] = tmp;
            }
        }
        return state.archetypeBag.pop();
    };

    const tmpRight = new Vec3();
    const tmpSeg = new Vec3();
    const tmpToCam = new Vec3();

    const triggerLightning = (camPos, camFwd, forcedArchetype = null) => {
        const fwdLen = Math.hypot(camFwd.x, camFwd.z) || 1.0;
        const fx = camFwd.x / fwdLen;
        const fz = camFwd.z / fwdLen;
        const yawBase = Math.atan2(fx, fz);
        const yawOff = (Math.random() - 0.5) * 0.52;
        const strikeYaw = yawBase + yawOff;
        const dist = 165.0 + Math.random() * 115.0;
        const bx = camPos.x + Math.sin(strikeYaw) * dist;
        const bz = camPos.z + Math.cos(strikeYaw) * dist;
        // Camera-facing horizontal axis so wide branching webs always face across the sky dome
        const rx = Math.cos(strikeYaw);
        const rz = -Math.sin(strikeYaw);
        const topY = 175.0 + Math.random() * 38.0;

        const archetype = forcedArchetype || pickNextArchetype();
        const strike = generateBoltStrike({ x: bx, y: topY, z: bz }, rx, rz, archetype);
        state.boltPolylines = strike.polylines;
        state.boltGlows = strike.glows;
        state.boltTint = strike.tint;
        state.boltPulses = strike.pulses;
        state.lastArchetype = strike.archetype;
        state.boltAge = 0.0;
        state.boltDuration = 0.44 + Math.random() * 0.34;
        state.strikeTimer = 2.8 + Math.random() * 3.8;

        const dirX = bx - camPos.x;
        const dirY = topY * 0.55 - camPos.y;
        const dirZ = bz - camPos.z;
        const dLen = Math.hypot(dirX, dirY, dirZ) || 1.0;
        state.strikeDir = [dirX / dLen, dirY / dLen, dirZ / dLen];
        audio.playThunder(0.18 + dist * 0.0022, 0.85 + Math.random() * 0.25);
    };

    const updateRain = (dt, camPos, uwBlend) => {
        const visibleOpacity = state.intensity * Math.max(0.0, 1.0 - uwBlend * 4.5);
        rain.entity.enabled = visibleOpacity > 0.01;
        if (!rain.entity.enabled) return;

        // Slanted heavy gale wind vector
        const windX = 12.0 * state.intensity;
        const windZ = 5.0 * state.intensity;
        const camRight = cameraEntity.right;
        const arr = rain.data;
        let off = 0;
        const halfXZ = RAIN_BOX_XZ * 0.5;

        for (let i = 0; i < RAIN_COUNT; i++) {
            const d = drops[i];
            d.rx += windX * dt;
            d.ry -= d.speed * dt;
            d.rz += windZ * dt;

            if (d.ry < -4.0) {
                d.ry = RAIN_BOX_Y - 2.0 + Math.random() * 4.0;
                d.rx = (Math.random() - 0.5) * RAIN_BOX_XZ;
                d.rz = (Math.random() - 0.5) * RAIN_BOX_XZ;
            }
            if (d.rx > halfXZ) d.rx -= RAIN_BOX_XZ;
            if (d.rx < -halfXZ) d.rx += RAIN_BOX_XZ;
            if (d.rz > halfXZ) d.rz -= RAIN_BOX_XZ;
            if (d.rz < -halfXZ) d.rz += RAIN_BOX_XZ;

            const px = camPos.x + d.rx;
            const py = camPos.y + d.ry - 6.0;
            const pz = camPos.z + d.rz;
            // Push near-camera cull out and softly fade far edges so no thick spears ever slash across the lens.
            const cdx = px - camPos.x;
            const cdy = py - camPos.y;
            const cdz = pz - camPos.z;
            const distSq = cdx * cdx + cdy * cdy + cdz * cdz;
            if (distSq < 14.5) continue;
            const dist = Math.sqrt(distSq);
            const nearFade = Math.min(1.0, (dist - 3.8) / 4.2);
            const farFade = Math.max(0.0, Math.min(1.0, (28.0 - dist) / 10.0));
            if (farFade <= 0.01) continue;
            const effHalfW = Math.max(d.width, dist * 0.00095);
            const aaFade = Math.min(1.0, d.width / effHalfW);

            const vLen = Math.hypot(windX, d.speed, windZ) || 1.0;
            const tx = (-windX / vLen) * d.len;
            const ty = (d.speed / vLen) * d.len;
            const tz = (-windZ / vLen) * d.len;
            const rx = camRight.x * effHalfW;
            const ry = camRight.y * effHalfW;
            const rz = camRight.z * effHalfW;
            const a = d.alpha * nearFade * farFade * aaFade;

            off = writeVert(arr, off, px - rx, py - ry, pz - rz, 0, 0, 1, 1, 1, a);
            off = writeVert(arr, off, px + rx, py + ry, pz + rz, 1, 0, 1, 1, 1, a);
            off = writeVert(arr, off, px + rx + tx, py + ry + ty, pz + rz + tz, 1, 1, 1, 1, 1, a);

            off = writeVert(arr, off, px - rx, py - ry, pz - rz, 0, 0, 1, 1, 1, a);
            off = writeVert(arr, off, px + rx + tx, py + ry + ty, pz + rz + tz, 1, 1, 1, 1, 1, a);
            off = writeVert(arr, off, px - rx + tx, py - ry + ty, pz - rz + tz, 0, 1, 1, 1, 1, a);
        }

        rain.vb.setData(arr);
        rain.mesh.primitive[0].count = off / 9;
        rainMat.setParameter('uOpacity', visibleOpacity);
        rainMat.setParameter('uLightningFlash', state.flash);
    };

    const spawnSplash = (x, y, z, kind, size, life, alpha) => {
        if (splashes.length >= MAX_SPLASHES) return;
        splashes.push({ x, y, z, kind, size, life, age: 0, alpha, seed: Math.random() });
    };

    const updateSplashes = (dt, camPos, uwBlend) => {
        const visibleOpacity = state.intensity * Math.max(0.0, 1.0 - uwBlend * 4.5);
        splashesMesh.entity.enabled = visibleOpacity > 0.01;
        if (!splashesMesh.entity.enabled) {
            splashes.length = 0;
            return;
        }

        const { ocean, getGroundHeight, player, jetski, rockColliders } = sources;
        const rateScale = state.intensity;

        // 1) Ocean & beach ground raindrop impacts around the camera
        if (ocean && getGroundHeight && dt > 0) {
            groundAccum += dt * 320.0 * rateScale;
            while (groundAccum >= 1.0 && splashes.length < MAX_SPLASHES) {
                groundAccum -= 1.0;
                const ang = Math.random() * Math.PI * 2.0;
                const rad = 1.6 + Math.sqrt(Math.random()) * 21.0;
                const sx = camPos.x + Math.cos(ang) * rad;
                const sz = camPos.z + Math.sin(ang) * rad;
                const gY = getGroundHeight(sx, sz);
                const wY = ocean.getHeightAt(sx, sz);
                if (wY > gY + 0.025) {
                    // Water surface: whisper-thin expanding ripple complementing the shader wave rings + delicate crown splash
                    spawnSplash(sx, wY + 0.035, sz, 0.0, 0.10 + Math.random() * 0.08, 0.24 + Math.random() * 0.10, 0.36);
                    if (Math.random() < 0.72) {
                        spawnSplash(sx, wY + 0.022, sz, 1.0, 0.042 + Math.random() * 0.032, 0.15 + Math.random() * 0.06, 0.48);
                    }
                } else {
                    // Wet beach sand: delicate fine bounce droplets (no chunky cartoon ring decals)
                    spawnSplash(sx, gY + 0.015, sz, 1.0, 0.038 + Math.random() * 0.028, 0.14 + Math.random() * 0.06, 0.46);
                }
            }
        }

        // 2) Player head, shoulders & arms micro-splashes
        if (player && !player.state?.isDiving && dt > 0) {
            player.entity.getPosition(tmpPlayerPos);
            const isRiding = player.isRiding;
            const isSwim = !isRiding && player.state?.isSwimming;
            if (Math.hypot(tmpPlayerPos.x - camPos.x, tmpPlayerPos.z - camPos.z) < 28.0) {
                charAccum += dt * 58.0 * rateScale;
                while (charAccum >= 1.0 && splashes.length < MAX_SPLASHES) {
                    charAccum -= 1.0;
                    const spot = Math.random();
                    const sy = isRiding
                        ? (tmpPlayerPos.y + (spot < 0.35 ? 1.48 : 1.15))
                        : isSwim
                            ? (tmpPlayerPos.y + (spot < 0.5 ? 1.55 : 1.25))
                            : (tmpPlayerPos.y + (spot < 0.35 ? 1.80 : spot < 0.8 ? 1.48 : 1.24));
                    const spread = spot < 0.35 ? 0.11 : 0.24;
                    spawnSplash(
                        tmpPlayerPos.x + (Math.random() - 0.5) * spread * 2.0,
                        sy,
                        tmpPlayerPos.z + (Math.random() - 0.5) * spread * 2.0,
                        1.0,
                        0.032 + Math.random() * 0.028,
                        0.13 + Math.random() * 0.05,
                        0.62
                    );
                }
            }
        }

        // 3) Jetski upper deck, yellow diamond hood & saddle splashes
        if (jetski?.state && dt > 0) {
            const st = jetski.state;
            if (Math.hypot(st.x - camPos.x, st.z - camPos.z) < 34.0) {
                const cosY = Math.cos(st.yaw);
                const sinY = Math.sin(st.yaw);
                skiAccum += dt * 72.0 * rateScale;
                while (skiAccum >= 1.0 && splashes.length < MAX_SPLASHES) {
                    skiAccum -= 1.0;
                    const lx = (Math.random() - 0.5) * 0.86;
                    const lz = -1.25 + Math.random() * 2.45;
                    const ly = lz > 0.25 ? 0.56 : (lz > -0.55 ? 0.68 : 0.34);
                    const wx = st.x + lx * cosY + lz * sinY;
                    const wz = st.z - lx * sinY + lz * cosY;
                    spawnSplash(wx, st.y + ly, wz, 1.0, 0.035 + Math.random() * 0.030, 0.14 + Math.random() * 0.05, 0.58);
                }
            }
        }

        // 4) Reef rock outcrop splashes (cached nearby exposed rock cells every 0.35s)
        if (rockColliders && rockColliders.length > 0 && ocean && dt > 0) {
            rockCacheTimer -= dt;
            if (rockCacheTimer <= 0) {
                rockCacheTimer = 0.35;
                nearRocks = [];
                for (let i = 0; i < rockColliders.length; i += 2) {
                    const c = rockColliders[i];
                    if (c.maxY <= 0.05) continue;
                    const dx = c.x - camPos.x;
                    const dz = c.z - camPos.z;
                    if (dx * dx + dz * dz < 34.0 * 34.0) nearRocks.push(c);
                }
            }
            if (nearRocks.length > 0) {
                rockAccum += dt * Math.min(95.0, nearRocks.length * 2.2) * rateScale;
                while (rockAccum >= 1.0 && splashes.length < MAX_SPLASHES) {
                    rockAccum -= 1.0;
                    const rc = nearRocks[Math.floor(Math.random() * nearRocks.length)];
                    spawnSplash(
                        rc.x + (Math.random() - 0.5) * rc.r,
                        rc.maxY + 0.03,
                        rc.z + (Math.random() - 0.5) * rc.r,
                        1.0,
                        0.042 + Math.random() * 0.035,
                        0.15 + Math.random() * 0.06,
                        0.52
                    );
                }
            }
        }

        const camRight = cameraEntity.right;
        const arr = splashesMesh.data;
        let off = 0;
        for (let i = splashes.length - 1; i >= 0; i--) {
            const s = splashes[i];
            s.age += dt;
            if (s.age >= s.life) {
                splashes.splice(i, 1);
                continue;
            }
            const u = s.age / s.life;
            if (s.kind < 0.5) {
                // Horizontal expanding ripple ring on water / wet sand
                const sz = s.size;
                off = writeVert(arr, off, s.x - sz, s.y, s.z - sz, 0, 0, 0.0, u, s.seed, s.alpha);
                off = writeVert(arr, off, s.x + sz, s.y, s.z - sz, 1, 0, 0.0, u, s.seed, s.alpha);
                off = writeVert(arr, off, s.x + sz, s.y, s.z + sz, 1, 1, 0.0, u, s.seed, s.alpha);

                off = writeVert(arr, off, s.x - sz, s.y, s.z - sz, 0, 0, 0.0, u, s.seed, s.alpha);
                off = writeVert(arr, off, s.x + sz, s.y, s.z + sz, 1, 1, 0.0, u, s.seed, s.alpha);
                off = writeVert(arr, off, s.x - sz, s.y, s.z + sz, 0, 1, 0.0, u, s.seed, s.alpha);
            } else {
                // Camera-facing vertical crown splash & bouncing droplets
                const hw = s.size;
                const hh = s.size * 1.15;
                const rx = camRight.x * hw;
                const ry = camRight.y * hw;
                const rz = camRight.z * hw;
                off = writeVert(arr, off, s.x - rx, s.y, s.z - rz, 0, 0, 1.0, u, s.seed, s.alpha);
                off = writeVert(arr, off, s.x + rx, s.y, s.z + rz, 1, 0, 1.0, u, s.seed, s.alpha);
                off = writeVert(arr, off, s.x + rx, s.y + hh, s.z + rz, 1, 1, 1.0, u, s.seed, s.alpha);

                off = writeVert(arr, off, s.x - rx, s.y, s.z - rz, 0, 0, 1.0, u, s.seed, s.alpha);
                off = writeVert(arr, off, s.x + rx, s.y + hh, s.z + rz, 1, 1, 1.0, u, s.seed, s.alpha);
                off = writeVert(arr, off, s.x - rx, s.y + hh, s.z - rz, 0, 1, 1.0, u, s.seed, s.alpha);
            }
        }
        splashesMesh.vb.setData(arr);
        splashesMesh.mesh.primitive[0].count = off / 9;
        splashMat.setParameter('uOpacity', visibleOpacity);
        splashMat.setParameter('uLightningFlash', state.flash);
    };

    const updateBolt = (dt, camPos, uwBlend) => {
        if (state.boltAge >= state.boltDuration || state.boltPolylines.length === 0 || state.intensity < 0.05) {
            state.flash = Math.max(0.0, state.flash * Math.exp(-9.0 * dt));
            state.boltAlpha = 0.0;
            boltHalo.entity.enabled = false;
            bolt.entity.enabled = false;
            cloudGlow.entity.enabled = false;
            return;
        }

        state.boltAge += dt;
        const p = state.boltAge / state.boltDuration;
        // Randomized multi-peak lightning flicker envelope unique to every strike
        let env = 0.0;
        for (let i = 0; i < state.boltPulses.length; i++) {
            const pl = state.boltPulses[i];
            env = Math.max(env, pl.amp * Math.exp(-Math.pow((p - pl.at) / pl.w, 2.0)));
        }
        const fade = 1.0 - Math.min(1.0, Math.pow(p, 2.2));
        env = Math.max(0.0, env * fade);

        state.boltAlpha = env * state.intensity * Math.max(0.0, 1.0 - uwBlend * 1.4);
        // Subtle moody sky flash preserves deep brooding clouds so the blazing violet-white bolts sear across the frame.
        state.flash = Math.min(0.14, env * 0.11 * state.intensity);

        bolt.entity.enabled = state.boltAlpha > 0.01;
        boltHalo.entity.enabled = bolt.entity.enabled;
        cloudGlow.entity.enabled = bolt.entity.enabled && state.boltGlows.length > 0;
        if (!bolt.entity.enabled) return;

        const [tr, tg, tb] = state.boltTint;

        // Render soft electric-violet storm cloud illumination pockets behind the bolt's upper forks
        if (cloudGlow.entity.enabled) {
            const camRight = cameraEntity.right;
            const camUp = cameraEntity.up;
            const gArr = cloudGlow.data;
            let gOff = 0;
            const nGlow = Math.min(4, state.boltGlows.length);
            for (let g = 0; g < nGlow; g++) {
                const gl = state.boltGlows[g];
                const rx = camRight.x * gl.r, ry = camRight.y * gl.r, rz = camRight.z * gl.r;
                const ux = camUp.x * gl.r * 0.68, uy = camUp.y * gl.r * 0.68, uz = camUp.z * gl.r * 0.68;
                gOff = writeVert(gArr, gOff, gl.x - rx - ux, gl.y - ry - uy, gl.z - rz - uz, 0, 0, tr, tg, tb, gl.a);
                gOff = writeVert(gArr, gOff, gl.x + rx - ux, gl.y + ry - uy, gl.z + rz - uz, 1, 0, tr, tg, tb, gl.a);
                gOff = writeVert(gArr, gOff, gl.x + rx + ux, gl.y + ry + uy, gl.z + rz + uz, 1, 1, tr, tg, tb, gl.a);
                gOff = writeVert(gArr, gOff, gl.x - rx - ux, gl.y - ry - uy, gl.z - rz - uz, 0, 0, tr, tg, tb, gl.a);
                gOff = writeVert(gArr, gOff, gl.x + rx + ux, gl.y + ry + uy, gl.z + rz + uz, 1, 1, tr, tg, tb, gl.a);
                gOff = writeVert(gArr, gOff, gl.x - rx + ux, gl.y - ry + uy, gl.z - rz + uz, 0, 1, tr, tg, tb, gl.a);
            }
            cloudGlow.vb.setData(gArr);
            cloudGlow.mesh.primitive[0].count = gOff / 9;
            cloudGlowMat.setParameter('uGlowAlpha', state.boltAlpha * 0.38);
        }

        const maxVerts = BOLT_MAX_SEGS * BOLT_VERTS_PER_SEG;
        const strikeReveal = Math.min(1.0, p / 0.14); // Stepped leader races rapidly from clouds to ocean
        const scratchCX = new Float32Array(256);
        const scratchCY = new Float32Array(256);
        const scratchCZ = new Float32Array(256);

        const hArr = boltHalo.data;
        const cArr = bolt.data;
        let hOff = 0;
        let cOff = 0;
        let hCount = 0;
        let cCount = 0;

        for (let l = 0; l < state.boltPolylines.length; l++) {
            const pts = state.boltPolylines[l];
            const n = Math.min(pts.length, 256);
            if (n < 2) continue;

            // Compute shared animated centerline once so analytic halo and core stay identically locked.
            for (let i = 0; i < n; i++) {
                const cur = pts[i];
                const jitAmt = (cur.jit || 0.2) * Math.sin(state.time * 52.0 + i * 0.45 + l * 9.7);
                tmpToCam.set(camPos.x - cur.x, camPos.y - cur.y, camPos.z - cur.z);
                const pA = pts[Math.max(0, i - 2)];
                const pB = pts[Math.min(n - 1, i + 2)];
                tmpSeg.set(pB.x - pA.x, pB.y - pA.y, pB.z - pA.z);
                tmpRight.cross(tmpSeg, tmpToCam);
                if (tmpRight.lengthSq() < 1e-6) tmpRight.set(1, 0, 0);
                tmpRight.normalize();
                scratchCX[i] = cur.x + tmpRight.x * jitAmt;
                scratchCY[i] = cur.y + tmpRight.y * jitAmt;
                scratchCZ[i] = cur.z + tmpRight.z * jitAmt;
            }

            for (let i = 0; i < n - 1 && cCount + 6 <= maxVerts; i++) {
                const rv0 = pts[i].rv ?? 0.0;
                const rv1 = pts[i + 1].rv ?? 0.0;
                const r0 = rv0 <= strikeReveal ? 1.0 : Math.max(0.0, 1.0 - (rv0 - strikeReveal) * 14.0);
                const r1 = rv1 <= strikeReveal ? 1.0 : Math.max(0.0, 1.0 - (rv1 - strikeReveal) * 14.0);
                if (r0 <= 0.005 && r1 <= 0.005) continue;

                const x0 = scratchCX[i], y0 = scratchCY[i], z0 = scratchCZ[i];
                const x1 = scratchCX[i + 1], y1 = scratchCY[i + 1], z1 = scratchCZ[i + 1];
                const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
                const segLen = Math.hypot(dx, dy, dz);
                if (segLen < 1e-4) continue;

                const invL = 1.0 / segLen;
                const ux = dx * invL, uy = dy * invL, uz = dz * invL;
                tmpSeg.set(ux, uy, uz);
                tmpToCam.set(camPos.x - (x0 + x1) * 0.5, camPos.y - (y0 + y1) * 0.5, camPos.z - (z0 + z1) * 0.5);
                tmpRight.cross(tmpSeg, tmpToCam);
                if (tmpRight.lengthSq() < 1e-6) tmpRight.set(1, 0, 0);
                tmpRight.normalize();

                const a0 = pts[i].a * r0;
                const a1 = pts[i + 1].a * r1;
                const wAvg = 0.5 * (pts[i].w + pts[i + 1].w);

                // Pass 1: exact analytic Gaussian line-integral HDR white core (smooth joints, zero creases/slits)
                const rawCoreR = wAvg * 1.15;
                const coreR = Math.max(0.85, rawCoreR);
                const coreFade = Math.pow(Math.min(1.0, rawCoreR / 0.85), 0.42);
                const ca0 = a0 * coreFade;
                const ca1 = a1 * coreFade;
                const cLenR = segLen / coreR;
                const crx = tmpRight.x * coreR, cry = tmpRight.y * coreR, crz = tmpRight.z * coreR;
                const cpx = ux * coreR, cpy = uy * coreR, cpz = uz * coreR;
                const cs0x = x0 - cpx, cs0y = y0 - cpy, cs0z = z0 - cpz;
                const cs1x = x1 + cpx, cs1y = y1 + cpy, cs1z = z1 + cpz;

                cOff = writeHaloVert(cArr, cOff, cs0x - crx, cs0y - cry, cs0z - crz, -1.0, -1.0, -1.0 - cLenR, ca0, tr, tg, tb, ca1);
                cOff = writeHaloVert(cArr, cOff, cs0x + crx, cs0y + cry, cs0z + crz,  1.0, -1.0, -1.0 - cLenR, ca0, tr, tg, tb, ca1);
                cOff = writeHaloVert(cArr, cOff, cs1x + crx, cs1y + cry, cs1z + crz,  1.0, cLenR + 1.0, 1.0, ca0, tr, tg, tb, ca1);
                cOff = writeHaloVert(cArr, cOff, cs0x - crx, cs0y - cry, cs0z - crz, -1.0, -1.0, -1.0 - cLenR, ca0, tr, tg, tb, ca1);
                cOff = writeHaloVert(cArr, cOff, cs1x + crx, cs1y + cry, cs1z + crz,  1.0, cLenR + 1.0, 1.0, ca0, tr, tg, tb, ca1);
                cOff = writeHaloVert(cArr, cOff, cs1x - crx, cs1y - cry, cs1z - crz, -1.0, cLenR + 1.0, 1.0, ca0, tr, tg, tb, ca1);
                cCount += 6;

                // Pass 2: exact analytic Gaussian line-integral electric-violet atmospheric halo
                if (hCount + 6 > maxVerts) continue;
                const haloR = Math.max(1.25, wAvg * 4.8);
                const hLenR = segLen / haloR;
                const hrx = tmpRight.x * haloR, hry = tmpRight.y * haloR, hrz = tmpRight.z * haloR;
                const hpx = ux * haloR, hpy = uy * haloR, hpz = uz * haloR;
                const hs0x = x0 - hpx, hs0y = y0 - hpy, hs0z = z0 - hpz;
                const hs1x = x1 + hpx, hs1y = y1 + hpy, hs1z = z1 + hpz;

                hOff = writeHaloVert(hArr, hOff, hs0x - hrx, hs0y - hry, hs0z - hrz, -1.0, -1.0, -1.0 - hLenR, a0, tr, tg, tb, a1);
                hOff = writeHaloVert(hArr, hOff, hs0x + hrx, hs0y + hry, hs0z + hrz,  1.0, -1.0, -1.0 - hLenR, a0, tr, tg, tb, a1);
                hOff = writeHaloVert(hArr, hOff, hs1x + hrx, hs1y + hry, hs1z + hrz,  1.0, hLenR + 1.0, 1.0, a0, tr, tg, tb, a1);
                hOff = writeHaloVert(hArr, hOff, hs0x - hrx, hs0y - hry, hs0z - hrz, -1.0, -1.0, -1.0 - hLenR, a0, tr, tg, tb, a1);
                hOff = writeHaloVert(hArr, hOff, hs1x + hrx, hs1y + hry, hs1z + hrz,  1.0, hLenR + 1.0, 1.0, a0, tr, tg, tb, a1);
                hOff = writeHaloVert(hArr, hOff, hs1x - hrx, hs1y - hry, hs1z - hrz, -1.0, hLenR + 1.0, 1.0, a0, tr, tg, tb, a1);
                hCount += 6;
            }
        }

        boltHalo.vb.setData(hArr);
        boltHalo.mesh.primitive[0].count = hCount;
        bolt.vb.setData(cArr);
        bolt.mesh.primitive[0].count = cCount;
        boltHaloMat.setParameter('uBoltAlpha', state.boltAlpha);
        boltMat.setParameter('uBoltAlpha', state.boltAlpha);
    };

    return {
        state,
        setIntensity(val) {
            state.targetIntensity = Math.max(0.0, Math.min(1.0, val));
            if (state.targetIntensity <= 0.01) {
                state.intensity = 0.0;
                state.flash = 0.0;
                state.boltAlpha = 0.0;
                state.boltAge = 99.0;
                splashes.length = 0;
                rain.entity.enabled = false;
                splashesMesh.entity.enabled = false;
                cloudGlow.entity.enabled = false;
                boltHalo.entity.enabled = false;
                bolt.entity.enabled = false;
            }
        },
        setAudioMuted(flag) {
            state.muted = Boolean(flag);
            audio.setMuted(state.muted);
        },
        triggerLightning(camPos = cameraEntity.getPosition(), camFwd = cameraEntity.forward, archetype = null) {
            if (state.targetIntensity < 0.1 && state.intensity < 0.1) return;
            triggerLightning(camPos, camFwd, archetype);
        },
        update(dt, camPos, camFwd, uwBlend = 0.0) {
            state.time += dt;
            state.intensity += (state.targetIntensity - state.intensity) * (1.0 - Math.exp(-3.5 * dt));
            audio.update(state.intensity, state.time);

            if (state.intensity > 0.25 && dt > 0) {
                state.strikeTimer -= dt;
                if (state.strikeTimer <= 0.0) {
                    triggerLightning(camPos, camFwd);
                }
            }

            updateBolt(dt, camPos, uwBlend);
            updateRain(dt, camPos, uwBlend);
            updateSplashes(dt, camPos, uwBlend);
            return {
                intensity: state.intensity,
                time: state.time,
                flash: state.flash,
                strikeDir: state.strikeDir
            };
        },
        destroy() {
            audio.destroy();
            rain.entity.destroy();
            splashesMesh.entity.destroy();
            cloudGlow.entity.destroy();
            boltHalo.entity.destroy();
            bolt.entity.destroy();
        }
    };
}
