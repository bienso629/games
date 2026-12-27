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
    CULLFACE_NONE,
    CULLFACE_BACK,
    ADDRESS_CLAMP_TO_EDGE,
    ADDRESS_REPEAT,
    FILTER_LINEAR_MIPMAP_LINEAR,
    FILTER_LINEAR,
    BoundingBox,
    Vec3
} from 'playcanvas';
import { sampleCoastHeight, sampleCoastNormal } from './terrain.js';
import { buildVegetationLayout } from './vegetationPlan.js';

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
    tex.setSource(canvas);
    return tex;
}

/** Procedural weathered ringed coconut palm bark texture with leaf scars and vertical cracks. */
function createPalmBarkTexture(device) {
    return createCanvasTexture(device, 256, 512, (ctx, w, h) => {
        ctx.fillStyle = '#8b7b66';
        ctx.fillRect(0, 0, w, h);

        let s = 314159;
        const rng = () => {
            s = (s * 1664525 + 1013904223) >>> 0;
            return s / 4294967296;
        };

        // Subtle vertical fibrous bark grain
        for (let i = 0; i < 420; i++) {
            const x = rng() * w;
            const y = rng() * h;
            const len = 18 + rng() * 55;
            const shade = Math.floor(85 + rng() * 58);
            ctx.strokeStyle = `rgba(${shade}, ${shade - 14}, ${shade - 28}, ${0.18 + rng() * 0.25})`;
            ctx.lineWidth = 1 + rng() * 1.8;
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.lineTo(x + (rng() - 0.5) * 3, y + len);
            ctx.stroke();
        }

        // Overlapping horizontal coconut palm leaf-scar rings
        const rings = 34;
        for (let r = 0; r < rings; r++) {
            const y0 = (r / rings) * h;
            const bandH = h / rings;
            // Warm sunlit lip
            ctx.strokeStyle = `rgba(174, 158, 134, ${0.42 + rng() * 0.22})`;
            ctx.lineWidth = 2.4;
            ctx.beginPath();
            for (let x = 0; x <= w; x += 16) {
                const wy = y0 + Math.sin((x / w) * Math.PI * 2 + r * 0.9) * 2.1;
                if (x === 0) ctx.moveTo(x, wy);
                else ctx.lineTo(x, wy);
            }
            ctx.stroke();

            // Dark ring crevice underneath
            ctx.strokeStyle = `rgba(54, 44, 34, ${0.55 + rng() * 0.28})`;
            ctx.lineWidth = 3.2;
            ctx.beginPath();
            for (let x = 0; x <= w; x += 16) {
                const wy = y0 + bandH * 0.24 + Math.sin((x / w) * Math.PI * 2 + r * 0.9) * 2.3;
                if (x === 0) ctx.moveTo(x, wy);
                else ctx.lineTo(x, wy);
            }
            ctx.stroke();
        }
    }, 'ProceduralPalmBarkTex', true);
}

/** High-resolution airy pinnate coconut palm frond texture (sky slices naturally through pinnae). */
function createPalmFrondTexture(device) {
    return createCanvasTexture(device, 1024, 512, (ctx, w, h) => {
        const midY = h * 0.5;
        let s = 77123;
        const rng = () => {
            s = (s * 1664525 + 1013904223) >>> 0;
            return s / 4294967296;
        };

        // Fibrous woody rachis (midrib) tapering from thick olive-ochre petiole to thin tip
        for (let seg = 0; seg < 64; seg++) {
            const t = seg / 63;
            const x0 = seg * (w / 63);
            const x1 = (seg + 1) * (w / 63);
            ctx.strokeStyle = `rgb(${Math.floor(108 + t * 18)}, ${Math.floor(114 + t * 20)}, ${Math.floor(48 + t * 6)})`;
            ctx.lineWidth = 14 * (1 - t * 0.82);
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(x0, midY);
            ctx.lineTo(x1, midY);
            ctx.stroke();
        }

        // 44 pairs of slender tapering leaflets with crisp sunlit air gaps between them
        const pairs = 44;
        for (let i = 0; i < pairs; i++) {
            const t = i / (pairs - 1);
            const xBase = 92 + t * (w - 104); // Bare woody petiole stalk near base (authentic!)
            const envelope = Math.sin(Math.pow(t, 0.65) * Math.PI);
            const baseLen = (h * 0.47) * (0.24 + 0.76 * envelope);

            for (const side of [-1, 1]) {
                const len = baseLen * (0.86 + rng() * 0.24);
                const sweep = 42 + t * 72 + (rng() - 0.5) * 18;
                const width = 4.2 + (1 - t * 0.45) * 4.0;
                const jitterX = (rng() - 0.5) * 4.0;

                const r = Math.floor(66 + t * 38 + (rng() - 0.5) * 18);
                const g = Math.floor(104 + t * 44 + (rng() - 0.5) * 20);
                const b = Math.floor(34 + (1 - t) * 16);

                const grad = ctx.createLinearGradient(xBase, midY, xBase + sweep, midY + side * len);
                grad.addColorStop(0, `rgb(${r - 12}, ${g - 14}, ${b - 6})`);
                grad.addColorStop(0.6, `rgb(${r + 8}, ${g + 10}, ${b})`);
                grad.addColorStop(1, `rgb(${r + 22}, ${g + 18}, ${b + 2})`);

                ctx.fillStyle = grad;
                ctx.beginPath();
                ctx.moveTo(xBase + jitterX - width * 0.5, midY);
                ctx.quadraticCurveTo(
                    xBase + sweep * 0.42,
                    midY + side * len * 0.56,
                    xBase + sweep,
                    midY + side * len
                );
                ctx.quadraticCurveTo(
                    xBase + sweep * 0.34 + width * 1.1,
                    midY + side * len * 0.48,
                    xBase + jitterX + width * 0.75,
                    midY
                );
                ctx.closePath();
                ctx.fill();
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

    vec3 N = normalize(vWorldNormal);
    vec3 L = normalize(uSunDir);
    vec3 V = normalize(view_position - vWorldPos);

    vec3 barkSample = pow(max(texture2D(uBarkTex, vUv).rgb, vec3(0.0)), vec3(2.2));
    // Sand-dusted weathered base fading into darker damp fibers near crownshaft.
    float baseAO = mix(0.68, 1.0, smoothstep(0.0, 0.14, vColor.a));
    vec3 albedo = barkSample * vColor.rgb * baseAO;

    float sunVis = smoothstep(-0.02, 0.09, L.y);
    float NdotL = max(dot(N, L), 0.0);
    // Warm sunlit bark rim & soft shadow side filled by sky dome + sand bounce!
    vec3 direct = (albedo / PI) * uSunColor * uSunIntensity * 0.85 * NdotL * sunVis;
    vec3 skyAmb = sampleSkyAmb(vec3(N.x, max(N.y, 0.2), N.z)) * 0.72;
    vec3 sandBounce = vec3(0.24, 0.20, 0.14) * max(-N.y * 0.5 + 0.5, 0.0) * 0.65 * sunVis;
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
    float flex = vertex_color.a; // 0 = stiff crown petiole, 1 = flexible drooping leaflet tip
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
    // Keep slender leaflets airy close-up while preventing mip collapse at far view.
    float distCam = length(view_position - vWorldPos);
    float alphaBoost = 1.0 + clamp((distCam - 45.0) * 0.008, 0.0, 0.72);
    if (tex.a * alphaBoost < 0.34) discard;

    #ifdef PREPASS_PASS
    gl_FragColor = float2vec4(vLinearDepth);
    return;
    #endif

    vec3 N = normalize(gl_FrontFacing ? vWorldNormal : -vWorldNormal);
    vec3 L = normalize(uSunDir);
    vec3 V = normalize(view_position - vWorldPos);

    vec3 albedo = pow(max(tex.rgb, vec3(0.0)), vec3(2.2)) * vColor.rgb;
    float sunVis = smoothstep(-0.02, 0.09, L.y);
    float wrapNdotL = clamp((dot(N, L) + 0.34) / 1.34, 0.0, 1.0);
    // Translucent golden-green glow when backlit through slender palm pinnae.
    float sss = pow(clamp(dot(V, -L), 0.0, 1.0), 2.5) * 0.72;
    vec3 sunLit = (albedo / PI) * uSunColor * uSunIntensity * (0.88 * wrapNdotL + sss) * sunVis;

    float crownAo = mix(0.55, 1.0, smoothstep(0.0, 0.35, vUv.x));
    vec3 skyAmb = sampleSkyAmb(vec3(N.x, max(N.y, 0.18), N.z)) * 0.85 * crownAo;
    vec3 sandBounce = vec3(0.16, 0.15, 0.10) * 0.45 * sunVis;
    vec3 color = sunLit + albedo * (skyAmb + sandBounce);

    float aerial = 1.0 - exp(-distCam * (0.00032 + 0.00028 * uHaze));
    vec3 horizon = sampleSkyAmb(normalize(vec3(-V.x, max(-V.y, 0.015), -V.z)));
    color = mix(color, horizon, clamp(aerial * 0.86, 0.0, 1.0));
    gl_FragColor = vec4(color, 1.0);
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
        mesh.aabb = new BoundingBox(new Vec3(-140, 12, 108), new Vec3(120, 40, 120));
        return mesh;
    }
}

function appendRingedTrunk(builder, points, radii, radialSegs, colBase, colTop, uvVScale = 1.0) {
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
        for (let a = 0; a <= radialSegs; a++) {
            const ang = (a / radialSegs) * Math.PI * 2;
            const ca = Math.cos(ang), sa = Math.sin(ang);
            const nx = rx * ca + bx * sa;
            const ny = ry * ca + by * sa;
            const nz = rz * ca + bz * sa;
            ring.push(builder.pushVertex(
                p[0] + nx * rad, p[1] + ny * rad, p[2] + nz * rad,
                nx, ny, nz, r, g, b, t, a / radialSegs, t * uvVScale
            ));
        }
        baseIndices.push(ring);
    }

    for (let i = 0; i < ringCount - 1; i++) {
        const r0 = baseIndices[i];
        const r1 = baseIndices[i + 1];
        for (let a = 0; a < radialSegs; a++) {
            builder.pushTri(r0[a], r1[a], r1[a + 1]);
            builder.pushTri(r0[a], r1[a + 1], r0[a + 1]);
        }
    }
}

function appendCoconut(builder, cx, cy, cz, radius, color) {
    const pts = [
        [cx, cy - radius * 1.18, cz],
        [cx, cy - radius * 0.45, cz],
        [cx, cy + radius * 0.45, cz],
        [cx, cy + radius * 1.18, cz]
    ];
    const rads = [radius * 0.25, radius * 0.96, radius * 0.92, radius * 0.22];
    appendRingedTrunk(builder, pts, rads, 7, color, color, 0.3);
}

function seededRng(seed) {
    let s = seed >>> 0;
    return () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 4294967296;
    };
}

/**
 * Generates an organic multi-age asymmetric coconut palm crown:
 *  - 3 upright bright olive-green young spear fronds
 *  - 11 windswept mature arching fronds with axial twist & gravity tip droop
 *  - 4 hanging sun-dried ochre-brown lower senescent fronds (breaks plastic umbrella look!)
 */
function appendRealisticPalmCrown(builder, cx, cy, cz, seed, scale) {
    const rng = seededRng(Math.floor(seed * 10000) + 17);
    const golden = 2.399963229728653;

    const specs = [];
    // Young upright spears
    for (let i = 0; i < 3; i++) {
        specs.push({
            az: i * 2.1 + rng() * 0.8 + seed,
            len: (3.2 + rng() * 0.9) * scale,
            hw: (1.05 + rng() * 0.22) * scale,
            lift: 0.95 + rng() * 0.35,
            droop: 0.65 + rng() * 0.35,
            twist: (rng() - 0.5) * 0.45,
            col: [1.02, 1.08, 0.64]
        });
    }
    // Mature arching windswept fronds
    for (let i = 0; i < 11; i++) {
        specs.push({
            az: i * golden + (rng() - 0.5) * 0.38 + seed,
            len: (4.4 + rng() * 1.5) * scale,
            hw: (1.35 + rng() * 0.35) * scale,
            lift: 0.22 + rng() * 0.34,
            droop: 2.35 + rng() * 0.95,
            twist: (rng() - 0.5) * 0.72,
            col: [0.80 + rng() * 0.24, 0.94 + rng() * 0.18, 0.60 + rng() * 0.16]
        });
    }
    // Older dry drooping lower fronds hanging down around the trunk
    for (let i = 0; i < 4; i++) {
        specs.push({
            az: i * 1.57 + (rng() - 0.5) * 0.65 + seed * 0.7,
            len: (3.6 + rng() * 1.1) * scale,
            hw: (1.02 + rng() * 0.25) * scale,
            lift: -0.18 - rng() * 0.22,
            droop: 3.1 + rng() * 0.85,
            twist: (rng() - 0.5) * 0.55,
            col: [1.18, 0.84, 0.42]
        });
    }

    for (const f of specs) {
        const dirX = Math.cos(f.az);
        const dirZ = Math.sin(f.az);
        const baseSideX = -dirZ;
        const baseSideZ = dirX;
        const segs = 8;
        const rows = [];

        for (let s = 0; s <= segs; s++) {
            const u = s / segs;
            const along = u * f.len;
            const yArch = f.lift * f.len * u - f.droop * Math.pow(u, 1.85);
            const midX = cx + dirX * along;
            const midY = cy + yArch;
            const midZ = cz + dirZ * along;

            // Gentle axial twist along the frond blade so profiles read 3D from every angle
            const tw = f.twist * (0.25 + 0.75 * u);
            const ct = Math.cos(tw), st = Math.sin(tw);
            const sx = baseSideX * ct;
            const sy = st;
            const sz = baseSideZ * ct;
            const vFold = -0.34 * f.hw * (0.2 + 0.8 * u);
            const flex = 0.08 + 0.92 * u * u;
            const shade = 0.78 + 0.28 * u;

            const vLeft = builder.pushVertex(
                midX - sx * f.hw, midY - sy * f.hw + vFold, midZ - sz * f.hw,
                dirX * 0.15 - baseSideX * 0.3, 0.88, dirZ * 0.15 - baseSideZ * 0.3,
                f.col[0] * shade, f.col[1] * shade, f.col[2] * shade, flex, u, 0.0
            );
            const vMid = builder.pushVertex(
                midX, midY + 0.06, midZ,
                dirX * 0.15, 0.98, dirZ * 0.15,
                f.col[0] * shade * 1.04, f.col[1] * shade * 1.04, f.col[2] * shade * 1.04, flex * 0.85, u, 0.5
            );
            const vRight = builder.pushVertex(
                midX + sx * f.hw, midY + sy * f.hw + vFold, midZ + sz * f.hw,
                dirX * 0.15 + baseSideX * 0.3, 0.88, dirZ * 0.15 + baseSideZ * 0.3,
                f.col[0] * shade, f.col[1] * shade, f.col[2] * shade, flex, u, 1.0
            );
            rows.push([vLeft, vMid, vRight]);
        }

        for (let s = 0; s < segs; s++) {
            const a = rows[s];
            const b = rows[s + 1];
            builder.pushTri(a[0], b[0], b[1]);
            builder.pushTri(a[0], b[1], a[1]);
            builder.pushTri(a[1], b[1], b[2]);
            builder.pushTri(a[1], b[2], a[2]);
        }
    }
}

export function createIslandVegetation(app) {
    const device = app.graphicsDevice;
    const layout = buildVegetationLayout(sampleCoastHeight, sampleCoastNormal);

    const barkTex = createPalmBarkTexture(device);
    const frondTex = createPalmFrondTexture(device);

    const barkBuilder = new MeshBuilder();
    const frondBuilder = new MeshBuilder();

    for (const p of layout.palms) {
        const segs = 24;
        const pts = [];
        const rads = [];
        const dirX = Math.cos(p.leanYaw);
        const dirZ = Math.sin(p.leanYaw);
        const sideX = -dirZ;
        const sideZ = dirX;

        for (let i = 0; i <= segs; i++) {
            const t = i / segs;
            // Graceful organic S-curve: sweeps outward, then curves softly skyward near the crown.
            const forward = p.bend * (Math.pow(t, 1.35) - 0.18 * Math.pow(t, 3.0));
            const swaySide = Math.sin(t * Math.PI * 1.15 + p.phase) * 0.24;
            pts.push([
                p.x + dirX * forward + sideX * swaySide,
                p.y + p.height * t,
                p.z + dirZ * forward + sideZ * swaySide
            ]);
            // Flared sandy base + authentic subtle bumpy horizontal leaf-scar rings
            const flare = Math.exp(-t * 10.5) * 0.62;
            const ringBump = 1.0 + 0.062 * Math.sin(t * 98.0);
            rads.push(p.radius * (1.0 - 0.56 * t + flare) * ringBump);
        }

        appendRingedTrunk(barkBuilder, pts, rads, 12, [0.85, 0.79, 0.70], [1.05, 0.99, 0.90], 2.2);

        const tip = pts[segs];
        // Modest realistic cluster of 6 small olive-brown coconuts tucked neatly under crown stalks
        for (let c = 0; c < 6; c++) {
            const ca = p.phase + (c / 6) * Math.PI * 2;
            const off = 0.22 + (c % 2) * 0.05;
            const col = c % 2 === 0 ? [0.46, 0.34, 0.14] : [0.36, 0.38, 0.16];
            appendCoconut(
                barkBuilder,
                tip[0] + Math.cos(ca) * off,
                tip[1] - 0.34 - (c % 2) * 0.08,
                tip[2] + Math.sin(ca) * off,
                0.115,
                col
            );
        }

        appendRealisticPalmCrown(frondBuilder, tip[0], tip[1], tip[2], p.phase, p.tint);
    }

    const barkMat = new ShaderMaterial({
        uniqueName: 'CleanPalmBark_v2',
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

    const frondMat = new ShaderMaterial({
        uniqueName: 'CleanPalmFronds_v2',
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

    const meshInstances = [];
    if (barkBuilder.idx.length > 0) meshInstances.push(new MeshInstance(barkBuilder.toMesh(device), barkMat));
    if (frondBuilder.idx.length > 0) meshInstances.push(new MeshInstance(frondBuilder.toMesh(device), frondMat));

    const entity = new Entity('IslandVegetation');
    entity.addComponent('render', {
        meshInstances,
        castShadows: false,
        receiveShadows: false
    });
    app.root.addChild(entity);

    const allMats = [barkMat, frondMat];
    let elapsed = 0;

    return {
        entity,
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
        },
        update(dt) {
            elapsed += dt;
            for (const m of allMats) {
                m.setParameter('uTime', elapsed);
            }
        }
    };
}
