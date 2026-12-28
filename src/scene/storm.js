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

const RAIN_COUNT = 3400;
const RAIN_BOX_XZ = 42.0;
const RAIN_BOX_Y = 22.0;
const RAIN_VERTS_PER_DROP = 6;
const MAX_SPLASHES = 520;
const SPLASH_VERTS = 6;
const BOLT_MAX_SEGS = 240;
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
    float edge = pow(max(0.0, 1.0 - across), 1.45);
    float along = smoothstep(0.0, 0.16, vUv.y) * smoothstep(1.0, 0.08, vUv.y);
    float alpha = edge * along * vColor.a * uOpacity;
    if (alpha < 0.015) discard;
    vec3 baseCol = mix(vec3(0.56, 0.65, 0.74), vec3(0.90, 0.96, 1.0), clamp(uLightningFlash * 1.4, 0.0, 1.0));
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

const BOLT_FS = /* glsl */ `
precision highp float;
uniform float uBoltAlpha;
varying vec2 vUv;
varying vec4 vColor;
void main() {
    float dist = abs(vUv.x * 2.0 - 1.0);
    // Razor-sharp incandescent core filament + tight electric cyan-blue corona + subtle outer aura.
    float filament = smoothstep(0.24, 0.04, dist);
    float core = exp(-dist * dist * 92.0);
    float innerGlow = exp(-dist * dist * 14.0) * 0.88;
    float outerHalo = exp(-dist * dist * 3.8) * 0.28;
    vec3 auraCol = mix(vec3(0.32, 0.56, 1.0), vec3(0.84, 0.93, 1.0), clamp(innerGlow * 1.15, 0.0, 1.0));
    vec3 col = mix(auraCol, vec3(1.0, 1.0, 1.0), clamp(filament + core * 0.85, 0.0, 1.0));
    float intensity = (filament * 3.2 + core * 2.4 + innerGlow * 0.90 + outerHalo) * vColor.a * uBoltAlpha;
    if (intensity < 0.015) discard;
    gl_FragColor = vec4(col * intensity, 1.0);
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

    const unlock = () => {
        if (!active) return;
        if (!ensure()) return;
        if (ctx.state === 'suspended') {
            ctx.resume().catch(() => {});
        }
    };

    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);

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
            window.removeEventListener('pointerdown', unlock);
            window.removeEventListener('keydown', unlock);
            if (ctx) ctx.close().catch(() => {});
        }
    };
}

/**
 * Recursive midpoint-displacement helper producing crisp natural fractal lightning polylines.
 */
function subdivideChain(x0, y0, z0, x1, y1, z1, disp, depth, rng, outPts) {
    if (depth <= 0) {
        outPts.push({ x: x1, y: y1, z: z1 });
        return;
    }
    const mx = (x0 + x1) * 0.5 + (rng() - 0.5) * disp;
    const my = (y0 + y1) * 0.5 + (rng() - 0.5) * disp * 0.18;
    const mz = (z0 + z1) * 0.5 + (rng() - 0.5) * disp;
    subdivideChain(x0, y0, z0, mx, my, mz, disp * 0.56, depth - 1, rng, outPts);
    subdivideChain(mx, my, mz, x1, y1, z1, disp * 0.56, depth - 1, rng, outPts);
}

/**
 * Generates connected continuous lightning polylines (main trunk + welded secondary & tertiary forks)
 * so every bend shares miter-joined vertices with zero gaps or double-bright additive knots.
 */
function generateBoltPolylines(baseX, topY, baseZ, height, rng = Math.random) {
    const endX = baseX + (rng() - 0.5) * 18.0;
    const endZ = baseZ + (rng() - 0.5) * 18.0;
    const mainPts = [{ x: baseX, y: topY, z: baseZ }];
    subdivideChain(baseX, topY, baseZ, endX, topY - height, endZ, 38.0, 5, rng, mainPts);
    const trunk = mainPts.map((pt, i) => {
        const t = i / Math.max(1, mainPts.length - 1);
        return { x: pt.x, y: pt.y, z: pt.z, w: Math.max(1.15, 2.05 * (1.0 - t * 0.36)), a: 1.0 };
    });

    const polylines = [trunk];
    const branchCount = 4 + Math.floor(rng() * 2);
    for (let b = 0; b < branchCount; b++) {
        const startIdx = 4 + Math.floor(((b + rng() * 0.65) / branchCount) * (trunk.length - 12));
        if (startIdx >= trunk.length - 4) continue;
        const origin = trunk[startIdx];
        const frac = startIdx / trunk.length;
        const bLenY = height * (0.18 + rng() * 0.24) * (1.0 - frac * 0.35);
        const sideAng = rng() * Math.PI * 2.0;
        const sideR = bLenY * (0.42 + rng() * 0.48);
        const bEndX = origin.x + Math.cos(sideAng) * sideR;
        const bEndY = Math.max(-2.0, origin.y - bLenY);
        const bEndZ = origin.z + Math.sin(sideAng) * sideR;

        const pts = [{ x: origin.x, y: origin.y, z: origin.z }];
        subdivideChain(origin.x, origin.y, origin.z, bEndX, bEndY, bEndZ, 18.0, 3, rng, pts);
        const branch = pts.map((pt, i) => {
            const t = i / Math.max(1, pts.length - 1);
            return { x: pt.x, y: pt.y, z: pt.z, w: Math.max(0.75, origin.w * 0.68 * (1.0 - t * 0.38)), a: 0.90 * (1.0 - t * 0.38) };
        });
        polylines.push(branch);

        // Occasional fine tertiary twig welded straight onto the secondary fork
        if (rng() < 0.65 && branch.length >= 5) {
            const tIdx = 2 + Math.floor(rng() * (branch.length - 4));
            const tOrigin = branch[tIdx];
            const tAng = sideAng + (rng() - 0.5) * 1.4;
            const tLen = bLenY * (0.35 + rng() * 0.25);
            const tPts = [{ x: tOrigin.x, y: tOrigin.y, z: tOrigin.z }];
            subdivideChain(
                tOrigin.x, tOrigin.y, tOrigin.z,
                tOrigin.x + Math.cos(tAng) * tLen * 0.85,
                Math.max(-2.0, tOrigin.y - tLen),
                tOrigin.z + Math.sin(tAng) * tLen * 0.85,
                9.5, 2, rng, tPts
            );
            polylines.push(tPts.map((pt, i) => {
                const t = i / Math.max(1, tPts.length - 1);
                return { x: pt.x, y: pt.y, z: pt.z, w: Math.max(0.55, tOrigin.w * 0.72 * (1.0 - t * 0.35)), a: 0.74 * (1.0 - t * 0.42) };
            }));
        }
    }
    return polylines;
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

    const boltMat = new ShaderMaterial({
        uniqueName: 'StormLightningBolt_v1',
        attributes: {
            vertex_position: SEMANTIC_POSITION,
            vertex_texCoord0: SEMANTIC_TEXCOORD0,
            vertex_color: SEMANTIC_COLOR
        },
        vertexGLSL: BOLT_VS,
        fragmentGLSL: BOLT_FS
    });
    boltMat.blendType = BLEND_ADDITIVE;
    boltMat.depthWrite = false;
    boltMat.depthTest = true;
    boltMat.cull = CULLFACE_NONE;
    boltMat.setParameter('uBoltAlpha', 0.0);

    const rain = makeDynamicQuadMesh(app, 'StormRainSystem', RAIN_COUNT * RAIN_VERTS_PER_DROP, rainMat, 16);
    const splashesMesh = makeDynamicQuadMesh(app, 'StormRainSplashes', MAX_SPLASHES * SPLASH_VERTS, splashMat, 17);
    const bolt = makeDynamicQuadMesh(app, 'StormLightningBolt', BOLT_MAX_SEGS * BOLT_VERTS_PER_SEG, boltMat, 18);

    // Sweet-spot silky rain threads: ~2.6x thinner than heavy rods yet solid enough to avoid dotted aliasing.
    const drops = Array.from({ length: RAIN_COUNT }, () => ({
        rx: (Math.random() - 0.5) * RAIN_BOX_XZ,
        ry: Math.random() * RAIN_BOX_Y,
        rz: (Math.random() - 0.5) * RAIN_BOX_XZ,
        speed: 28.0 + Math.random() * 14.0,
        len: 0.92 + Math.random() * 0.78,
        width: 0.0095 + Math.random() * 0.0050,
        alpha: 0.22 + Math.random() * 0.16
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
        strikeDir: [0.35, 0.42, -0.84],
        muted: false
    };

    const tmpRight = new Vec3();
    const tmpRightNext = new Vec3();
    const tmpMiter = new Vec3();
    const tmpSeg = new Vec3();
    const tmpToCam = new Vec3();

    const triggerLightning = (camPos, camFwd) => {
        const fwdLen = Math.hypot(camFwd.x, camFwd.z) || 1.0;
        const fx = camFwd.x / fwdLen;
        const fz = camFwd.z / fwdLen;
        const yawBase = Math.atan2(fx, fz);
        const yawOff = (Math.random() - 0.5) * 0.68;
        const dist = 120.0 + Math.random() * 95.0;
        const bx = camPos.x + Math.sin(yawBase + yawOff) * dist;
        const bz = camPos.z + Math.cos(yawBase + yawOff) * dist;
        const topY = 185.0 + Math.random() * 35.0;

        state.boltPolylines = generateBoltPolylines(bx, topY, bz, topY + 3.0);
        state.boltAge = 0.0;
        state.boltDuration = 0.52 + Math.random() * 0.20;
        state.strikeTimer = 3.2 + Math.random() * 4.0;

        const dirX = bx - camPos.x;
        const dirY = topY * 0.42 - camPos.y;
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
            // Smoothly fade raindrops near the camera lens so no streak ever slashes harshly across view.
            const cdx = px - camPos.x;
            const cdy = py - camPos.y;
            const cdz = pz - camPos.z;
            const distSq = cdx * cdx + cdy * cdy + cdz * cdz;
            if (distSq < 4.8) continue;
            const nearFade = Math.min(1.0, (Math.sqrt(distSq) - 2.2) / 3.2);

            const vLen = Math.hypot(windX, d.speed, windZ) || 1.0;
            const tx = (-windX / vLen) * d.len;
            const ty = (d.speed / vLen) * d.len;
            const tz = (-windZ / vLen) * d.len;
            const rx = camRight.x * d.width;
            const ry = camRight.y * d.width;
            const rz = camRight.z * d.width;
            const a = d.alpha * nearFade;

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
            bolt.entity.enabled = false;
            return;
        }

        state.boltAge += dt;
        const p = state.boltAge / state.boltDuration;
        // Double-pulse natural lightning flicker envelope (bright strike -> dip -> restrike -> decay).
        const pulse1 = Math.exp(-Math.pow((p - 0.08) / 0.12, 2.0));
        const pulse2 = 0.92 * Math.exp(-Math.pow((p - 0.38) / 0.16, 2.0));
        const fade = 1.0 - Math.min(1.0, Math.pow(p, 2.0));
        const env = Math.max(0.0, Math.max(pulse1, pulse2) * fade);

        state.boltAlpha = env * state.intensity * Math.max(0.0, 1.0 - uwBlend * 1.4);
        state.flash = Math.min(1.25, env * 1.15 * state.intensity);

        bolt.entity.enabled = state.boltAlpha > 0.01;
        if (!bolt.entity.enabled) return;

        const arr = bolt.data;
        let off = 0;
        let vCount = 0;
        const maxVerts = BOLT_MAX_SEGS * BOLT_VERTS_PER_SEG;

        // Emit continuous miter-joined ribbons where consecutive segments share exact left/right vertices.
        for (let l = 0; l < state.boltPolylines.length; l++) {
            const pts = state.boltPolylines[l];
            if (pts.length < 2) continue;
            const leftX = new Float32Array(pts.length);
            const leftY = new Float32Array(pts.length);
            const leftZ = new Float32Array(pts.length);
            const rightX = new Float32Array(pts.length);
            const rightY = new Float32Array(pts.length);
            const rightZ = new Float32Array(pts.length);

            for (let i = 0; i < pts.length; i++) {
                const cur = pts[i];
                tmpToCam.set(camPos.x - cur.x, camPos.y - cur.y, camPos.z - cur.z);

                const hasPrev = i > 0;
                const hasNext = i < pts.length - 1;
                if (hasPrev) {
                    const prev = pts[i - 1];
                    tmpSeg.set(cur.x - prev.x, cur.y - prev.y, cur.z - prev.z);
                    tmpRight.cross(tmpSeg, tmpToCam);
                    if (tmpRight.lengthSq() < 1e-6) tmpRight.set(1, 0, 0);
                    tmpRight.normalize();
                }
                if (hasNext) {
                    const next = pts[i + 1];
                    tmpSeg.set(next.x - cur.x, next.y - cur.y, next.z - cur.z);
                    tmpRightNext.cross(tmpSeg, tmpToCam);
                    if (tmpRightNext.lengthSq() < 1e-6) tmpRightNext.set(1, 0, 0);
                    tmpRightNext.normalize();
                }

                let miterLen = cur.w;
                if (hasPrev && hasNext) {
                    tmpMiter.add2(tmpRight, tmpRightNext);
                    if (tmpMiter.lengthSq() < 1e-5) {
                        tmpMiter.copy(tmpRightNext);
                    } else {
                        tmpMiter.normalize();
                        const proj = Math.max(0.48, tmpMiter.dot(tmpRightNext));
                        miterLen = Math.min(cur.w * 1.85, cur.w / proj);
                    }
                } else {
                    tmpMiter.copy(hasNext ? tmpRightNext : tmpRight);
                }

                const ox = tmpMiter.x * miterLen;
                const oy = tmpMiter.y * miterLen;
                const oz = tmpMiter.z * miterLen;
                leftX[i] = cur.x - ox; leftY[i] = cur.y - oy; leftZ[i] = cur.z - oz;
                rightX[i] = cur.x + ox; rightY[i] = cur.y + oy; rightZ[i] = cur.z + oz;
            }

            for (let i = 0; i < pts.length - 1 && vCount + 6 <= maxVerts; i++) {
                const a0 = pts[i].a;
                const a1 = pts[i + 1].a;
                off = writeVert(arr, off, leftX[i], leftY[i], leftZ[i], 0, 0, 1, 1, 1, a0);
                off = writeVert(arr, off, rightX[i], rightY[i], rightZ[i], 1, 0, 1, 1, 1, a0);
                off = writeVert(arr, off, rightX[i + 1], rightY[i + 1], rightZ[i + 1], 1, 1, 1, 1, 1, a1);

                off = writeVert(arr, off, leftX[i], leftY[i], leftZ[i], 0, 0, 1, 1, 1, a0);
                off = writeVert(arr, off, rightX[i + 1], rightY[i + 1], rightZ[i + 1], 1, 1, 1, 1, 1, a1);
                off = writeVert(arr, off, leftX[i + 1], leftY[i + 1], leftZ[i + 1], 0, 1, 1, 1, 1, a1);
                vCount += 6;
            }
        }
        bolt.vb.setData(arr);
        bolt.mesh.primitive[0].count = vCount;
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
                bolt.entity.enabled = false;
            }
        },
        setAudioMuted(flag) {
            state.muted = Boolean(flag);
            audio.setMuted(state.muted);
        },
        triggerLightning(camPos = cameraEntity.getPosition(), camFwd = cameraEntity.forward) {
            if (state.targetIntensity < 0.1 && state.intensity < 0.1) return;
            triggerLightning(camPos, camFwd);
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
            bolt.entity.destroy();
        }
    };
}
