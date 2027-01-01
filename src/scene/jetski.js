import { getCachedAssetFile } from './assetCache.js';
import {
    Asset,
    BLEND_NORMAL,
    CULLFACE_NONE,
    Entity,
    Mesh,
    MeshInstance,
    PRIMITIVE_TRIANGLES,
    SEMANTIC_POSITION,
    SEMANTIC_TEXCOORD0,
    SEMANTIC_COLOR,
    ShaderMaterial,
    TYPE_FLOAT32,
    Vec3,
    VertexBuffer,
    VertexFormat,
    BUFFER_DYNAMIC
} from 'playcanvas';
import { evalRockVolumeHit, sampleCoastHeight } from './terrain.js';
import { createJetskiAudio } from './jetskiAudio.js';

// Anchor offsets exported by rigging/build_jetski.py (PlayCanvas glTF Y-up: +Z forward, +X left).
export const JETSKI_ANCHORS = {
    seat: [0.0, 0.28, -0.14],
    riderRootOffset: [0.0, 0.231, -0.14], // Seated squarely on SaddleFrontBlack with soles flat on DeckMat_L/R
    bowLeft: [0.46, 0.08, 0.96],
    bowRight: [-0.46, 0.08, 0.96],
    stern: [0.0, 0.08, -1.58]
};

const MAX_SPRAY = 600;
const JET_SEGS = 20;
const JET_SIDES = 10;
const JET_MAX_VERTS = JET_SEGS * JET_SIDES * 6;
const NOZZLE_LOCAL_ORIGIN = new Vec3(0.0, 0.028, -1.65);
const NOZZLE_LOCAL_LIP = new Vec3(0.0, 0.028, -1.75);
const HULL_CLEARANCE = 0.14;
const MAX_WATER_GROUND_Y = 0.08;
const HULL_RADIUS = 0.62;
const HULL_PROBE_OFFSETS = [0.95, 0.0, -0.90];

function resolveObstacleHit(px, pz, fwdX, fwdZ, obstacles) {
    if (!obstacles || obstacles.length === 0) return null;
    let bestPushX = 0;
    let bestPushZ = 0;
    let bestPen = 0;
    let bestNx = 0;
    let bestNz = 0;

    for (let k = 0; k < HULL_PROBE_OFFSETS.length; k++) {
        const s = HULL_PROBE_OFFSETS[k];
        const cx = px + fwdX * s;
        const cz = pz + fwdZ * s;
        for (let i = 0; i < obstacles.length; i++) {
            const ob = obstacles[i];
            if (ob.isRockVolume) {
                const rHit = evalRockVolumeHit(ob, cx, cz, -0.85, 1.2, HULL_RADIUS, -fwdX, -fwdZ);
                if (rHit && rHit.pen > bestPen) {
                    bestPen = rHit.pen;
                    bestNx = rHit.nx;
                    bestNz = rHit.nz;
                    bestPushX = bestNx * bestPen;
                    bestPushZ = bestNz * bestPen;
                }
                continue;
            }
            if (ob.maxY !== undefined && ob.maxY < -0.85) continue;
            let dx, dz, dist, pen;
            if (ob.isBox) {
                const clX = Math.max(ob.x - ob.hx, Math.min(ob.x + ob.hx, cx));
                const clZ = Math.max(ob.z - ob.hz, Math.min(ob.z + ob.hz, cz));
                dx = cx - clX;
                dz = cz - clZ;
                dist = Math.hypot(dx, dz);
                if (dist >= HULL_RADIUS) continue;
                if (dist < 1e-4) {
                    const outX = ob.hx - Math.abs(cx - ob.x);
                    const outZ = ob.hz - Math.abs(cz - ob.z);
                    if (outX < outZ) {
                        dx = cx >= ob.x ? 1 : -1; dz = 0; pen = outX + HULL_RADIUS;
                    } else {
                        dx = 0; dz = cz >= ob.z ? 1 : -1; pen = outZ + HULL_RADIUS;
                    }
                    dist = 1.0;
                } else {
                    pen = HULL_RADIUS - dist;
                }
            } else {
                dx = cx - ob.x;
                dz = cz - ob.z;
                const minDist = ob.r + HULL_RADIUS;
                const distSq = dx * dx + dz * dz;
                if (distSq >= minDist * minDist) continue;
                dist = Math.sqrt(distSq);
                if (dist < 1e-4) { dx = -fwdX; dz = -fwdZ; dist = 1.0; }
                pen = minDist - dist;
            }
            if (pen > bestPen) {
                bestPen = pen;
                bestNx = dx / dist;
                bestNz = dz / dist;
                bestPushX = bestNx * pen;
                bestPushZ = bestNz * pen;
            }
        }
    }
    if (bestPen <= 0) return null;
    return { pushX: bestPushX, pushZ: bestPushZ, nx: bestNx, nz: bestNz, pen: bestPen };
}

const JET_VS = /* glsl */ `
attribute vec3 vertex_position;
attribute vec2 vertex_texCoord0;
attribute vec4 vertex_color;
uniform mat4 matrix_viewProjection;
varying vec2 vUv;
varying vec4 vColor;
varying vec3 vWorldPos;
void main() {
    vUv = vertex_texCoord0;
    vColor = vertex_color;
    vWorldPos = vertex_position;
    gl_Position = matrix_viewProjection * vec4(vertex_position, 1.0);
}
`;

const JET_FS = /* glsl */ `
precision highp float;
uniform sampler2D uSkyViewLut;
uniform float uTime;
uniform float uSpeed;
uniform vec3 uCamPos;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunIntensity;
varying vec2 vUv;
varying vec4 vColor;
varying vec3 vWorldPos;

vec3 jtSampleAtmo(vec3 dir) {
    vec3 d = normalize(dir);
    float az = atan(d.z, d.x);
    float u = fract(az / 6.2831853 + 0.5);
    float elev = asin(clamp(d.y, -1.0, 1.0));
    float signE = elev >= 0.0 ? 1.0 : -1.0;
    float v = 0.5 + 0.5 * signE * sqrt(abs(elev) / 1.5707963);
    return texture2D(uSkyViewLut, vec2(u, clamp(v, 0.002, 0.998))).rgb;
}

float jtHash(vec2 p) {
    p = fract(p * vec2(0.1031, 0.1030));
    p += dot(p, p.yx + 33.33);
    return fract((p.x + p.y) * p.x);
}

float jtNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
        mix(jtHash(i), jtHash(i + vec2(1.0, 0.0)), u.x),
        mix(jtHash(i + vec2(0.0, 1.0)), jtHash(i + vec2(1.0, 1.0)), u.x),
        u.y
    );
}

float jtFbm(vec2 p) {
    float v = 0.0;
    float a = 0.55;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 3; i++) {
        v += a * jtNoise(p);
        p = rot * p * 2.13;
        a *= 0.45;
    }
    return v;
}

void main() {
    // Seamless wrap around circumference: narrow stretched longitudinal water fibers rushing rapidly aft.
    float ang = vUv.x * 6.2831853;
    float flow = vUv.y * 2.4 - uTime * (12.0 + uSpeed * 0.35);
    vec2 st1 = vec2(cos(ang) * 5.2 + sin(ang) * 2.3, flow);
    vec2 st2 = vec2(sin(ang) * 8.4 - cos(ang) * 3.1, flow * 1.45 + 2.3);
    float streak = jtFbm(st1) * 0.60 + jtFbm(st2) * 0.50;
    float body = smoothstep(0.36, 0.80, streak + (1.0 - vUv.y) * 0.14);

    // Packed world normal in vColor.rgb softens cylinder silhouette edges so it reads like pressurized aerated water.
    vec3 n = normalize(vColor.rgb * 2.0 - 1.0);
    vec3 v = normalize(uCamPos - vWorldPos);
    float ndv = abs(dot(n, v));
    float edge = pow(clamp(ndv, 0.0, 1.0), 1.45);

    float tailFade = 1.0 - smoothstep(0.45, 0.96, vUv.y);
    float alpha = clamp(vColor.a * edge * mix(0.14, 1.0, body) * tailFade, 0.0, 0.62);
    if (alpha < 0.02) discard;

    // Match ocean wake time-of-day sun/sky irradiance so the exhaust stream never glows at dusk/night.
    float sunVis = smoothstep(-0.04, 0.10, uSunDir.y);
    vec3 sunHorizDir = vec3(normalize(uSunDir).x, 0.16, normalize(uSunDir).z);
    vec3 foamLit = uSunColor * uSunIntensity * 0.30 * max(uSunDir.y, 0.14) * sunVis
        + jtSampleAtmo(vec3(0.0, 1.0, 0.0)) * 0.52
        + jtSampleAtmo(sunHorizDir) * 0.38;
    float luma = dot(foamLit, vec3(0.2126, 0.7152, 0.0722));
    vec3 lit = clamp(mix(foamLit, vec3(luma), 0.22) * 1.10, vec3(0.0), vec3(1.65));

    vec3 deepTint = mix(vec3(0.82, 0.93, 0.98), vec3(0.58, 0.85, 0.95), smoothstep(0.12, 0.82, vUv.y));
    vec3 tint = mix(deepTint, vec3(0.98, 0.99, 1.0), clamp(body * 0.82 * edge, 0.0, 1.0));
    gl_FragColor = vec4(tint * lit, alpha);
}
`;

const SPRAY_VS = /* glsl */ `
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

const SPRAY_FS = /* glsl */ `
precision highp float;
uniform sampler2D uSkyViewLut;
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunIntensity;
varying vec2 vUv;
varying vec4 vColor;

vec3 spSampleAtmo(vec3 dir) {
    vec3 d = normalize(dir);
    float az = atan(d.z, d.x);
    float u = fract(az / 6.2831853 + 0.5);
    float elev = asin(clamp(d.y, -1.0, 1.0));
    float signE = elev >= 0.0 ? 1.0 : -1.0;
    float v = 0.5 + 0.5 * signE * sqrt(abs(elev) / 1.5707963);
    return texture2D(uSkyViewLut, vec2(u, clamp(v, 0.002, 0.998))).rgb;
}

// Smooth procedural organic noise (ZERO Worley hex webs!) for feathery splashing water.
float spHash(vec2 p) {
    p = fract(p * vec2(0.1031, 0.1030));
    p += dot(p, p.yx + 33.33);
    return fract((p.x + p.y) * p.x);
}

float spNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
        mix(spHash(i), spHash(i + vec2(1.0, 0.0)), u.x),
        mix(spHash(i + vec2(0.0, 1.0)), spHash(i + vec2(1.0, 1.0)), u.x),
        u.y
    );
}

float spFbm(vec2 p) {
    float v = 0.0;
    float a = 0.55;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 3; i++) {
        v += a * spNoise(p);
        p = rot * p * 2.13;
        a *= 0.45;
    }
    return v;
}

void main() {
    vec2 d = vUv * 2.0 - 1.0;
    float r = dot(d, d);
    if (r > 1.0) discard;
    // vColor.r encodes style: 1.0 = feathery aerated water shard, 0.5 = crisp sunlit droplet streak.
    bool isDroplet = vColor.r < 0.75;
    float seed = vColor.g * 17.3;
    float n = spFbm(vUv * (isDroplet ? 3.8 : 5.6) + vec2(seed, uTime * 0.85));
    float fall = isDroplet
        ? pow(1.0 - r, 1.85) * (0.72 + 0.45 * n)
        : pow(1.0 - r, 2.15) * smoothstep(0.38, 0.86, n + (1.0 - r) * 0.22);
    float maxA = isDroplet ? 0.66 : 0.34;
    float alpha = clamp(fall * vColor.a, 0.0, maxA);
    if (alpha < 0.025) discard;
    // Match ocean wake time-of-day sun/sky irradiance so droplets tint warm at sunset and dim at night.
    float sunVis = smoothstep(-0.04, 0.10, uSunDir.y);
    vec3 sunHorizDir = vec3(normalize(uSunDir).x, 0.16, normalize(uSunDir).z);
    vec3 foamLit = uSunColor * uSunIntensity * 0.30 * max(uSunDir.y, 0.14) * sunVis
        + spSampleAtmo(vec3(0.0, 1.0, 0.0)) * 0.52
        + spSampleAtmo(sunHorizDir) * 0.38;
    float luma = dot(foamLit, vec3(0.2126, 0.7152, 0.0722));
    vec3 lit = clamp(mix(foamLit, vec3(luma), 0.22) * 1.12, vec3(0.0), vec3(1.75));
    vec3 tint = isDroplet ? vec3(0.95, 0.99, 1.0) : vec3(0.88, 0.96, 1.0);
    vec3 col = mix(tint, vec3(1.0), clamp(fall * 1.18, 0.0, 1.0)) * lit;
    gl_FragColor = vec4(col, alpha);
}
`;

/**
 * Pure jetski physics step (exported for unit tests).
 * Supports forward throttle (+Shift boost), braking/reverse, left/right steering with
 * reverse inversion, bank roll, pitch trim, and shoreline shallow-water clamping.
 */
export function stepJetskiPhysics(
    state,
    input,
    dt,
    getGroundHeight = sampleCoastHeight,
    getWaterHeight = () => 0.0,
    probeHeights = null,
    obstacles = null
) {
    state.time = (state.time ?? 0) + dt;
    const throttle = input.forward ?? 0; // -1..+1
    const steerIn = input.right ?? 0;    // -1 left, +1 right
    const boost = Boolean(input.sprint);

    const maxFwd = boost ? 38.0 : 25.5;
    const maxRev = -11.0;
    const targetSpeed = throttle > 0 ? throttle * maxFwd : throttle < 0 ? Math.abs(throttle) * maxRev : 0.0;
    const accel = throttle > 0 ? (boost ? 16.5 : 11.5) : throttle < 0 ? 11.0 : 2.8;
    state.speed += (targetSpeed - state.speed) * (1.0 - Math.exp(-accel * dt));
    if (Math.abs(state.speed) < 0.04 && throttle === 0) state.speed = 0.0;

    // PlayCanvas yaw around +Y with bow facing +Z: +yaw turns LEFT (+X), -yaw turns RIGHT (-X).
    const targetSteer = -steerIn;
    state.steer += (targetSteer - state.steer) * (1.0 - Math.exp(-10.0 * dt));

    const speedRatio = Math.min(1.0, Math.abs(state.speed) / 10.0);
    const reverseSign = state.speed < -0.45 ? -1.0 : 1.0;
    // Jet-nozzle steering works briskly at speed and allows gentle pivot maneuvering near rest.
    const yawRate = state.steer * reverseSign * (0.95 + 1.45 * speedRatio);
    state.yaw += yawRate * dt;
    while (state.yaw > Math.PI) state.yaw -= Math.PI * 2;
    while (state.yaw < -Math.PI) state.yaw += Math.PI * 2;

    const fwdX = Math.sin(state.yaw);
    const fwdZ = Math.cos(state.yaw);
    // Sub-step horizontal motion so high-speed Shift boosts (38 m/s) can never tunnel through reef rocks.
    const moveDist = Math.abs(state.speed * dt);
    const subSteps = Math.max(1, Math.min(8, Math.ceil(moveDist / 0.35)));
    const subDt = dt / subSteps;
    for (let s = 0; s < subSteps; s++) {
        const nextX = state.x + fwdX * state.speed * subDt;
        const nextZ = state.z + fwdZ * state.speed * subDt;
        const nextGround = getGroundHeight(nextX, nextZ);
        // Check bow tip ground too so the nose stops right before riding up onto shallow rock ridges/beaches.
        const bowDir = state.speed >= 0 ? 1.0 : -1.0;
        const bowGround = getGroundHeight(nextX + fwdX * 1.1 * bowDir, nextZ + fwdZ * 1.1 * bowDir);

        if (nextGround <= MAX_WATER_GROUND_Y && bowGround <= MAX_WATER_GROUND_Y) {
            state.x = nextX;
            state.z = nextZ;
        } else {
            state.speed *= Math.exp(-14.0 * subDt);
            if (Math.abs(state.speed) < 0.25) state.speed = 0.0;
            break;
        }

        const hit = resolveObstacleHit(state.x, state.z, fwdX, fwdZ, obstacles);
        if (hit) {
            state.x += hit.pushX;
            state.z += hit.pushZ;
            const travelDir = state.speed >= 0 ? 1.0 : -1.0;
            const vn = (fwdX * travelDir) * hit.nx + (fwdZ * travelDir) * hit.nz;
            if (vn < 0) {
                // Soft rebound/stop on head-on impacts; gentle damping on glancing rock scrapes.
                const impact = Math.min(1.0, -vn);
                state.speed *= Math.max(0.0, 1.0 - impact * 1.15);
                if (impact > 0.55) state.speed = -travelDir * Math.min(2.4, Math.abs(state.speed) + 0.8);
                if (Math.abs(state.speed) < 0.2) state.speed = 0.0;
            }
        }
    }

    const groundY = getGroundHeight(state.x, state.z);
    const leftX = Math.cos(state.yaw);
    const leftZ = -Math.sin(state.yaw);
    const cpuC = getWaterHeight(state.x, state.z);
    const cpuBow = getWaterHeight(state.x + fwdX * 1.35, state.z + fwdZ * 1.35);
    const cpuStern = getWaterHeight(state.x - fwdX * 1.25, state.z - fwdZ * 1.25);
    // Blend synchronous CPU wave height floor so 1-2 frame GPU PBO readback lag never lets steep storm waves swallow the hull.
    const waterY = probeHeights ? Math.max(probeHeights.center, cpuC - 0.08) : cpuC;
    const bowW = probeHeights ? Math.max(probeHeights.bow, cpuBow - 0.08) : cpuBow;
    const sternW = probeHeights ? Math.max(probeHeights.stern, cpuStern - 0.08) : cpuStern;
    const portW = probeHeights ? probeHeights.port : getWaterHeight(state.x + leftX * 0.55, state.z + leftZ * 0.55);
    const stbdW = probeHeights ? probeHeights.stbd : getWaterHeight(state.x - leftX * 0.55, state.z - leftZ * 0.55);

    // Buoyant riding height: include side wave wall support so steep storm swells never bury the hull sideways!
    const sideSupport = Math.max(portW, stbdW) * 0.42 + ((portW + stbdW) * 0.5) * 0.58;
    const hullSupportW = Math.max(waterY, (bowW + sternW) * 0.5, sideSupport);
    const idleBob = Math.sin(state.time * 1.8) * 0.018;
    const targetY = Math.max(groundY + HULL_CLEARANCE, hullSupportW + 0.08 + idleBob);
    const buoyRate = targetY > state.y ? 38.0 : 12.0;
    state.y += (targetY - state.y) * (1.0 - Math.exp(-buoyRate * dt));
    const minWaterFloor = Math.max(groundY + HULL_CLEARANCE, Math.max(waterY, hullSupportW - 0.06) + 0.02);
    if (state.y < minWaterFloor) state.y = minWaterFloor;

    const wavePitchDeg = Math.max(-24.0, Math.min(24.0, Math.atan2(sternW - bowW, 2.6) * (180.0 / Math.PI) * 0.85));
    const throttlePitchDeg = throttle > 0 ? -Math.min(6.5, (Math.abs(state.speed) / 18.0) * 6.5) : throttle < 0 ? 2.5 : 0.0;
    const targetPitch = wavePitchDeg + throttlePitchDeg;
    state.pitch += (targetPitch - state.pitch) * (1.0 - Math.exp(-12.0 * dt));

    const waveRollDeg = Math.max(-20.0, Math.min(20.0, Math.atan2(stbdW - portW, 1.1) * (180.0 / Math.PI) * 0.65));
    // Lean inward into the turn (+steer turns left -> negative roll around +Z axis drops left side).
    const bankDeg = -state.steer * reverseSign * Math.min(1.0, Math.abs(state.speed) / 13.0) * 18.5;
    const targetRoll = waveRollDeg + bankDeg;
    state.roll += (targetRoll - state.roll) * (1.0 - Math.exp(-11.0 * dt));

    return { groundY, waterY, fwdX, fwdZ };
}

function loadJetskiContainer(app, url) {
    return new Promise((resolve, reject) => {
        const asset = new Asset('jetski-water-bike', 'container', getCachedAssetFile(url));
        asset.once('load', () => resolve(asset.resource));
        asset.once('error', (err) => reject(new Error(`Failed to load ${url}: ${err}`)));
        app.assets.add(asset);
        app.assets.load(asset);
    });
}

function createDynamicMesh(app, name, maxVerts, maxIndices, material) {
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
    mesh.primitive[0] = { type: PRIMITIVE_TRIANGLES, base: 0, count: 0, indexed: false };

    const mi = new MeshInstance(mesh, material);
    mi.castShadow = false;
    mi.receiveShadow = false;
    mi.cull = false;
    // Draw spray strictly after the ocean surface (transparent drawOrder 0) so ocean never overwrites it.
    mi.drawOrder = 10;

    const entity = new Entity(name);
    entity.addComponent('render', {
        meshInstances: [mi],
        castShadows: false,
        receiveShadows: false
    });
    const worldLayer = app.scene.layers.getLayerByName('World');
    if (worldLayer) entity.render.layers = [worldLayer.id];
    app.root.addChild(entity);

    return { entity, mesh, vb, data, maxVerts, material };
}

export async function createJetski(app, ocean, options = {}) {
    const url = options.url ?? './assets/models/jetski.glb?v=2';
    const spawnX = options.x ?? -114.0;
    const spawnZ = options.z ?? 29.0;
    const spawnYaw = options.yaw ?? Math.PI; // Facing seaward (-Z)
    let obstacles = options.obstacles ?? [];

    const container = await loadJetskiContainer(app, url);
    const modelEntity = container.instantiateRenderEntity({
        castShadows: true,
        receiveShadows: true
    });

    // Refine rich marine PBR shading matching ezgif.com-gif-maker-3.gif (no UVs on procedural mesh -> clean solid PBR).
    for (const r of modelEntity.findComponents('render')) {
        for (const mi of r.meshInstances) {
            const mat = mi.material;
            if (!mat?.name) continue;
            if (mat.name.includes('HullBlack')) {
                mat.diffuse.set(0.11, 0.125, 0.148);
                mat.gloss = 0.66;
                mat.metalness = 0.24;
                mat.update();
            } else if (mat.name.includes('SeatBlack')) {
                mat.diffuse.set(0.052, 0.056, 0.065);
                mat.gloss = 0.28;
                mat.metalness = 0.04;
                mat.update();
            } else if (mat.name.includes('TrimBlack')) {
                mat.diffuse.set(0.045, 0.052, 0.062);
                mat.gloss = 0.36;
                mat.metalness = 0.10;
                mat.update();
            } else if (mat.name.includes('DeckGrip')) {
                mat.diffuse.set(0.095, 0.108, 0.124);
                mat.gloss = 0.20;
                mat.metalness = 0.03;
                mat.update();
            } else if (mat.name.includes('NozzleBlack')) {
                mat.diffuse.set(0.036, 0.040, 0.048);
                mat.gloss = 0.48;
                mat.metalness = 0.24;
                mat.update();
            } else if (mat.name.includes('MetalDark')) {
                if (mi.node?.name?.includes('JetNozzleCone')) {
                    const nozzleMat = mat.clone();
                    nozzleMat.diffuse.set(0.042, 0.046, 0.055);
                    nozzleMat.gloss = 0.42;
                    nozzleMat.metalness = 0.16;
                    nozzleMat.update();
                    mi.material = nozzleMat;
                } else {
                    mat.diffuse.set(0.46, 0.50, 0.55);
                    mat.gloss = 0.80;
                    mat.metalness = 0.88;
                    mat.update();
                }
            } else if (mat.name.includes('JetskiYellow')) {
                mat.diffuse.set(0.95, 0.72, 0.04);
                mat.gloss = 0.88;
                mat.metalness = 0.18;
                mat.update();
            } else if (mat.name.includes('PadSilver')) {
                mat.diffuse.set(0.84, 0.86, 0.89);
                mat.gloss = 0.50;
                mat.metalness = 0.08;
                mat.update();
            } else if (mat.name.includes('JetskiGlass')) {
                mat.diffuse.set(0.04, 0.06, 0.09);
                mat.gloss = 0.96;
                mat.metalness = 0.88;
                mat.update();
            } else if (mat.name.includes('AccentRed')) {
                mat.diffuse.set(0.88, 0.12, 0.09);
                mat.gloss = 0.68;
                mat.metalness = 0.06;
                mat.update();
            }
        }
    }

    const steeringNode = modelEntity.findByName('JetskiSteering');
    const root = new Entity('JetskiWaterBike');
    root.addChild(modelEntity);
    app.root.addChild(root);

    const state = {
        x: spawnX,
        z: spawnZ,
        y: Math.max(sampleCoastHeight(spawnX, spawnZ) + HULL_CLEARANCE, ocean.getHeightAt(spawnX, spawnZ) - 0.04),
        yaw: spawnYaw,
        speed: 0,
        steer: 0,
        roll: 0,
        pitch: 0,
        mounted: false,
        time: 0
    };

    // Side spray billboard particle stream bursting outward on both port & starboard sides.
    const sprayMat = new ShaderMaterial({
        uniqueName: 'JetskiSideSpray_v2',
        attributes: {
            vertex_position: SEMANTIC_POSITION,
            vertex_texCoord0: SEMANTIC_TEXCOORD0,
            vertex_color: SEMANTIC_COLOR
        },
        vertexGLSL: SPRAY_VS,
        fragmentGLSL: SPRAY_FS
    });
    sprayMat.blendType = BLEND_NORMAL;
    sprayMat.depthWrite = false;
    sprayMat.depthTest = true;
    sprayMat.cull = CULLFACE_NONE;
    sprayMat.setParameter('uTime', 0.0);
    sprayMat.setParameter('uSunDir', [0.35, 0.55, 0.75]);
    sprayMat.setParameter('uSunColor', [1.0, 0.96, 0.9]);
    sprayMat.setParameter('uSunIntensity', 2.6);

    const spray = createDynamicMesh(app, 'JetskiSprayParticles', MAX_SPRAY * 6, MAX_SPRAY * 6, sprayMat);

    // Compact continuous aerated water column shooting directly out of the black JetNozzleCone bore down beneath the water surface.
    const jetMat = new ShaderMaterial({
        uniqueName: 'JetskiExhaustJet_v1',
        attributes: {
            vertex_position: SEMANTIC_POSITION,
            vertex_texCoord0: SEMANTIC_TEXCOORD0,
            vertex_color: SEMANTIC_COLOR
        },
        vertexGLSL: JET_VS,
        fragmentGLSL: JET_FS
    });
    jetMat.blendType = BLEND_NORMAL;
    jetMat.depthWrite = false;
    jetMat.depthTest = true;
    jetMat.cull = CULLFACE_NONE;
    jetMat.setParameter('uTime', 0.0);
    jetMat.setParameter('uSpeed', 0.0);
    jetMat.setParameter('uCamPos', [0.0, 2.0, 5.0]);
    jetMat.setParameter('uSunDir', [0.35, 0.55, 0.75]);
    jetMat.setParameter('uSunColor', [1.0, 0.96, 0.9]);
    jetMat.setParameter('uSunIntensity', 2.6);
    const jet = createDynamicMesh(app, 'JetskiExhaustJet', JET_MAX_VERTS, JET_MAX_VERTS, jetMat);

    const tmpNozOrigin = new Vec3();
    const tmpNozLip = new Vec3();
    const tmpNozDir = new Vec3();
    const tmpLocalDir = new Vec3();
    const tmpSide = new Vec3();
    const tmpUp = new Vec3();
    const tmpTan = new Vec3();
    const tmpWorldUp = new Vec3(0, 1, 0);
    const ringCenters = Array.from({ length: JET_SEGS + 1 }, () => new Vec3());
    const ringRadii = new Float32Array(JET_SEGS + 1);
    const ringSides = Array.from({ length: JET_SEGS + 1 }, () => new Vec3());
    const ringUps = Array.from({ length: JET_SEGS + 1 }, () => new Vec3());

    const engineAudio = createJetskiAudio();
    const particles = [];
    let roosterAccum = 0;
    let prevPosX = spawnX;
    let prevPosZ = spawnZ;

    const keys = new Set();
    const onKeyDown = (e) => {
        if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
        keys.add(e.code);
        if (state.mounted || e.code === 'KeyE' || e.code === 'KeyF') {
            engineAudio.unlock();
        }
    };
    const onKeyUp = (e) => keys.delete(e.code);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    function applyTransform() {
        root.setPosition(state.x, state.y, state.z);
        root.setEulerAngles(state.pitch, (state.yaw * 180.0) / Math.PI, state.roll);
        if (steeringNode) {
            steeringNode.setLocalEulerAngles(0, state.steer * 14.0, 0);
        }
    }

    function writeVert(arr, offset, x, y, z, u, v, r, g, b, a) {
        arr[offset] = x; arr[offset + 1] = y; arr[offset + 2] = z;
        arr[offset + 3] = u; arr[offset + 4] = v;
        arr[offset + 5] = r; arr[offset + 6] = g; arr[offset + 7] = b; arr[offset + 8] = a;
        return offset + 9;
    }

    function updateOceanWake() {
        const fwdX = Math.sin(state.yaw);
        const fwdZ = Math.cos(state.yaw);
        root.syncHierarchy();
        const wt = root.getWorldTransform();
        const rx = wt.data[0], ry = wt.data[1], rz = wt.data[2];
        const ux = wt.data[4], uy = wt.data[5], uz = wt.data[6];
        const fx = wt.data[8], fy = wt.data[9], fz = wt.data[10];
        const rLen = Math.hypot(rx, ry, rz) || 1.0;
        const uLen = Math.hypot(ux, uy, uz) || 1.0;
        const fLen = Math.hypot(fx, fy, fz) || 1.0;
        ocean.setJetskiWake(state.x, state.z, fwdX, fwdZ, state.speed, state.steer, state.y, state.pitch, {
            pos: [state.x, state.y, state.z],
            right: [rx / rLen, ry / rLen, rz / rLen],
            up: [ux / uLen, uy / uLen, uz / uLen],
            fwd: [fx / fLen, fy / fLen, fz / fLen]
        });
    }

    function updateOceanProbe() {
        if (typeof ocean.setJetskiProbePoints !== 'function') return null;
        const fwdX = Math.sin(state.yaw);
        const fwdZ = Math.cos(state.yaw);
        const leftX = Math.cos(state.yaw);
        const leftZ = -Math.sin(state.yaw);
        // Velocity lead compensates 1-2 frame async GPU PBO latency during fast storm riding.
        const leadSec = 0.055;
        const cx = state.x + fwdX * state.speed * leadSec;
        const cz = state.z + fwdZ * state.speed * leadSec;
        ocean.setJetskiProbePoints(
            [cx, cz],
            [cx + fwdX * 1.35, cz + fwdZ * 1.35],
            [cx - fwdX * 1.25, cz - fwdZ * 1.25],
            [cx + leftX * 0.55, cz + leftZ * 0.55],
            [cx - leftX * 0.55, cz - leftZ * 0.55]
        );
        return typeof ocean.getJetskiSurfaceHeights === 'function' ? ocean.getJetskiSurfaceHeights() : null;
    }

    function updateSpray(dt, cameraEntity) {
        const speedMag = Math.abs(state.speed);
        const liveWater = typeof ocean.getJetskiSurfaceHeights === 'function' ? ocean.getJetskiSurfaceHeights() : null;
        const baseWaterY = liveWater ? liveWater.center : ocean.getHeightAt(state.x, state.z);
        const sternWaterY = liveWater ? liveWater.stern : baseWaterY;
        const spdNorm = Math.min(1.0, speedMag / 34.0);
        const startX = prevPosX;
        const startZ = prevPosZ;
        prevPosX = state.x;
        prevPosZ = state.z;
        const stepDX = state.x - startX;
        const stepDZ = state.z - startZ;
        const validStep = Math.hypot(stepDX, stepDZ) < 5.0;

        // Compute EXACT world-space exhaust nozzle origin, lip, and jet vector from the hull transform.
        root.syncHierarchy();
        const wt = root.getWorldTransform();
        wt.transformPoint(NOZZLE_LOCAL_ORIGIN, tmpNozOrigin);
        wt.transformPoint(NOZZLE_LOCAL_LIP, tmpNozLip);
        const steerAng = state.steer * 0.22;
        tmpLocalDir.set(Math.sin(steerAng), -0.05, -Math.cos(steerAng));
        wt.transformVector(tmpLocalDir, tmpNozDir);
        tmpNozDir.normalize();

        // Update sleek compact tubular water column plunging smoothly beneath the water surface.
        if (state.speed > 1.2) {
            const strength = Math.min(1.0, Math.max(0.0, (state.speed - 1.2) / 4.5));
            const len = 0.90 + spdNorm * 1.45;
            const dropH = Math.max(0.08, tmpNozOrigin.y - sternWaterY) + 0.65;

            tmpSide.cross(tmpNozDir, tmpWorldUp);
            if (tmpSide.lengthSq() < 1e-4) tmpSide.set(1, 0, 0);
            tmpSide.normalize();

            for (let i = 0; i <= JET_SEGS; i++) {
                const s = i / JET_SEGS;
                const wobble = Math.sin(s * 13.0 - state.time * 38.0) * 0.014 * s * s;
                const c = ringCenters[i];
                c.set(
                    tmpNozOrigin.x + tmpNozDir.x * len * s + tmpSide.x * wobble,
                    tmpNozOrigin.y + tmpNozDir.y * len * s - dropH * s * s,
                    tmpNozOrigin.z + tmpNozDir.z * len * s + tmpSide.z * wobble
                );
                // Compact nozzle-sized core (inner bore 0.062m) staying slender as it merges underwater.
                ringRadii[i] = 0.042 + s * 0.016 + s * s * 0.018;
            }
            for (let i = 0; i <= JET_SEGS; i++) {
                const prev = ringCenters[Math.max(0, i - 1)];
                const next = ringCenters[Math.min(JET_SEGS, i + 1)];
                tmpTan.sub2(next, prev).normalize();
                ringSides[i].cross(tmpTan, tmpWorldUp);
                if (ringSides[i].lengthSq() < 1e-4) ringSides[i].copy(tmpSide);
                ringSides[i].normalize();
                ringUps[i].cross(ringSides[i], tmpTan).normalize();
            }

            const jArr = jet.data;
            let jOff = 0;
            const alphaBase = 0.36 + strength * 0.30;
            for (let i = 0; i < JET_SEGS; i++) {
                const s0 = i / JET_SEGS;
                const s1 = (i + 1) / JET_SEGS;
                const c0 = ringCenters[i];
                const c1 = ringCenters[i + 1];
                const r0 = ringRadii[i];
                const r1 = ringRadii[i + 1];
                const sd0 = ringSides[i];
                const sd1 = ringSides[i + 1];
                const up0 = ringUps[i];
                const up1 = ringUps[i + 1];
                const a0 = alphaBase * (1.0 - s0 * 0.25);
                const a1 = alphaBase * (1.0 - s1 * 0.25);

                for (let j = 0; j < JET_SIDES; j++) {
                    const u0 = j / JET_SIDES;
                    const u1 = (j + 1) / JET_SIDES;
                    const ang0 = u0 * Math.PI * 2.0;
                    const ang1 = u1 * Math.PI * 2.0;
                    const ca0 = Math.cos(ang0), sa0 = Math.sin(ang0);
                    const ca1 = Math.cos(ang1), sa1 = Math.sin(ang1);

                    const n00x = sd0.x * ca0 + up0.x * sa0;
                    const n00y = sd0.y * ca0 + up0.y * sa0;
                    const n00z = sd0.z * ca0 + up0.z * sa0;
                    const n01x = sd0.x * ca1 + up0.x * sa1;
                    const n01y = sd0.y * ca1 + up0.y * sa1;
                    const n01z = sd0.z * ca1 + up0.z * sa1;
                    const n10x = sd1.x * ca0 + up1.x * sa0;
                    const n10y = sd1.y * ca0 + up1.y * sa0;
                    const n10z = sd1.z * ca0 + up1.z * sa0;
                    const n11x = sd1.x * ca1 + up1.x * sa1;
                    const n11y = sd1.y * ca1 + up1.y * sa1;
                    const n11z = sd1.z * ca1 + up1.z * sa1;

                    jOff = writeVert(jArr, jOff, c0.x + n00x * r0, c0.y + n00y * r0, c0.z + n00z * r0, u0, s0, n00x * 0.5 + 0.5, n00y * 0.5 + 0.5, n00z * 0.5 + 0.5, a0);
                    jOff = writeVert(jArr, jOff, c0.x + n01x * r0, c0.y + n01y * r0, c0.z + n01z * r0, u1, s0, n01x * 0.5 + 0.5, n01y * 0.5 + 0.5, n01z * 0.5 + 0.5, a0);
                    jOff = writeVert(jArr, jOff, c1.x + n11x * r1, c1.y + n11y * r1, c1.z + n11z * r1, u1, s1, n11x * 0.5 + 0.5, n11y * 0.5 + 0.5, n11z * 0.5 + 0.5, a1);

                    jOff = writeVert(jArr, jOff, c0.x + n00x * r0, c0.y + n00y * r0, c0.z + n00z * r0, u0, s0, n00x * 0.5 + 0.5, n00y * 0.5 + 0.5, n00z * 0.5 + 0.5, a0);
                    jOff = writeVert(jArr, jOff, c1.x + n11x * r1, c1.y + n11y * r1, c1.z + n11z * r1, u1, s1, n11x * 0.5 + 0.5, n11y * 0.5 + 0.5, n11z * 0.5 + 0.5, a1);
                    jOff = writeVert(jArr, jOff, c1.x + n10x * r1, c1.y + n10y * r1, c1.z + n10z * r1, u0, s1, n10x * 0.5 + 0.5, n10y * 0.5 + 0.5, n10z * 0.5 + 0.5, a1);
                }
            }
            jet.vb.setData(jArr);
            jet.mesh.primitive[0].count = JET_MAX_VERTS;
            jet.material.setParameter('uTime', state.time);
            jet.material.setParameter('uSpeed', speedMag);
            if (cameraEntity) {
                const cp = cameraEntity.getPosition();
                jet.material.setParameter('uCamPos', [cp.x, cp.y, cp.z]);
            }
        } else {
            jet.mesh.primitive[0].count = 0;
        }

        // Shift existing fine companion streaks with the hull displacement so they stay glued to the nozzle jet.
        const followScale = validStep && state.speed > 0.5 ? 0.96 : 0.0;
        for (let i = particles.length - 1; i >= 0; i--) {
            const p = particles[i];
            p.age += dt;
            if (p.age >= p.life) {
                particles.splice(i, 1);
                continue;
            }
            p.vy -= 9.8 * dt;
            if (p.followHull && followScale > 0) {
                p.x += stepDX * followScale;
                p.z += stepDZ * followScale;
            }
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            p.z += p.vz * dt;
            if (p.y < sternWaterY - 0.50) {
                particles.splice(i, 1);
                continue;
            }
            p.vx *= Math.exp(-1.4 * dt);
            p.vz *= Math.exp(-1.4 * dt);
        }

        // Delicate tight spray streaks clinging closely around the exhaust jet stream as it arcs down into the water.
        if (state.speed > 1.2) {
            tmpSide.cross(tmpNozDir, tmpWorldUp);
            if (tmpSide.lengthSq() < 1e-4) tmpSide.set(1, 0, 0);
            tmpSide.normalize();
            tmpUp.cross(tmpSide, tmpNozDir).normalize();

            roosterAccum += dt * (110.0 + spdNorm * 230.0);
            while (roosterAccum >= 1.0 && particles.length < MAX_SPRAY) {
                roosterAccum -= 1.0;
                const t0 = Math.random() * dt;
                const isDroplet = Math.random() < 0.82;
                const ang = Math.random() * Math.PI * 2.0;
                const rad = Math.random() * 0.042;
                const spreadLat = (Math.random() - 0.5) * (isDroplet ? 0.52 : 0.36);
                const spreadUp = (Math.random() - 0.5) * 0.38 - 0.15;
                const relBack = (isDroplet ? 5.2 : 4.0) + speedMag * (isDroplet ? 0.12 : 0.09) + Math.random() * 1.4;
                const vx = tmpNozDir.x * relBack + tmpSide.x * spreadLat;
                const vy = tmpNozDir.y * relBack + spreadUp;
                const vz = tmpNozDir.z * relBack + tmpSide.z * spreadLat;
                const ox = tmpNozLip.x + (tmpSide.x * Math.cos(ang) + tmpUp.x * Math.sin(ang)) * rad;
                const oy = tmpNozLip.y + (tmpSide.y * Math.cos(ang) + tmpUp.y * Math.sin(ang)) * rad;
                const oz = tmpNozLip.z + (tmpSide.z * Math.cos(ang) + tmpUp.z * Math.sin(ang)) * rad;
                particles.push({
                    x: ox + vx * t0,
                    y: oy + vy * t0 - 4.9 * t0 * t0,
                    z: oz + vz * t0,
                    vx, vy: vy - 9.8 * t0, vz,
                    followHull: true,
                    age: t0,
                    life: isDroplet ? (0.14 + Math.random() * 0.08) : (0.12 + Math.random() * 0.06),
                    size: isDroplet ? (0.012 + Math.random() * 0.006) : (0.020 + spdNorm * 0.007 + Math.random() * 0.008),
                    alpha: isDroplet ? (0.34 + spdNorm * 0.16) : (0.15 + spdNorm * 0.09),
                    kind: isDroplet ? 0.5 : 1.0,
                    seed: Math.random(),
                    stretch: isDroplet ? (2.6 + Math.random() * 0.8) : (1.6 + Math.random() * 0.3)
                });
            }
        }

        const camRight = cameraEntity ? cameraEntity.right : Vec3.RIGHT;
        const camUp = cameraEntity ? cameraEntity.up : Vec3.UP;
        const arr = spray.data;
        let off = 0;
        let vCount = 0;

        for (let i = 0; i < particles.length; i++) {
            const p = particles[i];
            const u = p.age / p.life;
            const grow = p.kind < 0.75 ? (0.90 - u * 0.35) : (0.85 + u * 0.20);
            const sz = p.size * grow;
            const alpha = p.alpha * (1.0 - u) * Math.min(1.0, u * 6.0 + 0.30);

            // Velocity-aligned streak basis for crisp realistic flying water droplets & splash arcs.
            const vr = p.vx * camRight.x + p.vy * camRight.y + p.vz * camRight.z;
            const vu = p.vx * camUp.x + p.vy * camUp.y + p.vz * camUp.z;
            const vLen = Math.hypot(vr, vu);
            let ux, uy, uz, rx, ry, rz;
            if (vLen > 0.35) {
                const nr = vr / vLen;
                const nu = vu / vLen;
                const st = sz * p.stretch;
                ux = (camRight.x * nr + camUp.x * nu) * st;
                uy = (camRight.y * nr + camUp.y * nu) * st;
                uz = (camRight.z * nr + camUp.z * nu) * st;
                rx = (camRight.x * nu - camUp.x * nr) * sz;
                ry = (camRight.y * nu - camUp.y * nr) * sz;
                rz = (camRight.z * nu - camUp.z * nr) * sz;
            } else {
                rx = camRight.x * sz; ry = camRight.y * sz; rz = camRight.z * sz;
                ux = camUp.x * sz; uy = camUp.y * sz; uz = camUp.z * sz;
            }

            const k = p.kind;
            const sd = p.seed ?? 0.5;
            off = writeVert(arr, off, p.x - rx - ux, p.y - ry - uy, p.z - rz - uz, 0, 0, k, sd, 1, alpha);
            off = writeVert(arr, off, p.x + rx - ux, p.y + ry - uy, p.z + rz - uz, 1, 0, k, sd, 1, alpha);
            off = writeVert(arr, off, p.x + rx + ux, p.y + ry + uy, p.z + rz + uz, 1, 1, k, sd, 1, alpha);

            off = writeVert(arr, off, p.x - rx - ux, p.y - ry - uy, p.z - rz - uz, 0, 0, k, sd, 1, alpha);
            off = writeVert(arr, off, p.x + rx + ux, p.y + ry + uy, p.z + rz + uz, 1, 1, k, sd, 1, alpha);
            off = writeVert(arr, off, p.x - rx + ux, p.y - ry + uy, p.z - rz + uz, 0, 1, k, sd, 1, alpha);
            vCount += 6;
        }
        spray.vb.setData(arr);
        spray.mesh.primitive[0].count = vCount;
        spray.material.setParameter('uTime', state.time);
    }

    applyTransform();

    return {
        entity: root,
        modelEntity,
        steeringNode,
        state,
        get sprayCount() {
            return particles.length;
        },
        syncSky(skySystem) {
            if (!skySystem) return;
            for (const m of [sprayMat, jetMat]) {
                if (skySystem.skyViewTexture) m.setParameter('uSkyViewLut', skySystem.skyViewTexture);
                m.setParameter('uSunDir', skySystem.sunDirectionArray);
                m.setParameter('uSunColor', skySystem.sunColorArray);
                m.setParameter('uSunIntensity', skySystem.sunIntensity);
            }
        },
        distanceTo(x, z) {
            return Math.hypot(x - state.x, z - state.z);
        },
        getFocusPosition(out = new Vec3()) {
            return out.set(state.x, state.y + 0.95, state.z);
        },
        getDismountPoint() {
            const leftX = Math.cos(state.yaw);
            const leftZ = -Math.sin(state.yaw);
            const candLeft = { x: state.x + leftX * 1.45, z: state.z + leftZ * 1.45 };
            const candRight = { x: state.x - leftX * 1.45, z: state.z - leftZ * 1.45 };
            const candStern = { x: state.x - Math.sin(state.yaw) * 1.85, z: state.z - Math.cos(state.yaw) * 1.85 };
            for (const c of [candLeft, candRight, candStern]) {
                if (sampleCoastHeight(c.x, c.z) >= -0.85) return c;
            }
            return candLeft;
        },
        setMounted(flag) {
            state.mounted = Boolean(flag);
            if (state.mounted) engineAudio.unlock();
        },
        teleport(x, z, yaw = state.yaw) {
            state.x = x;
            state.z = z;
            state.yaw = yaw;
            state.speed = 0;
            state.steer = 0;
            state.roll = 0;
            state.pitch = 0;
            state.y = Math.max(sampleCoastHeight(x, z) + HULL_CLEARANCE, ocean.getHeightAt(x, z) - 0.04);
            particles.length = 0;
            jet.mesh.primitive[0].count = 0;
            prevPosX = x;
            prevPosZ = z;
            applyTransform();
            updateOceanWake();
        },
        update(dt, cameraEntity, extInput = null) {
            let forward = 0;
            let right = 0;
            let sprint = false;
            if (state.mounted) {
                if (keys.has('KeyW') || keys.has('ArrowUp')) forward += 1;
                if (keys.has('KeyS') || keys.has('ArrowDown')) forward -= 1;
                if (keys.has('KeyD') || keys.has('ArrowRight')) right += 1;
                if (keys.has('KeyA') || keys.has('ArrowLeft')) right -= 1;
                forward = Math.max(-1, Math.min(1, forward + (extInput?.forward ?? 0)));
                right = Math.max(-1, Math.min(1, right + (extInput?.right ?? 0)));
                sprint = keys.has('ShiftLeft') || keys.has('ShiftRight') || Boolean(extInput?.sprint);
            }
            const probeHeights = updateOceanProbe();
            stepJetskiPhysics(
                state,
                { forward, right, sprint },
                dt,
                sampleCoastHeight,
                (x, z) => ocean.getHeightAt(x, z),
                probeHeights,
                obstacles
            );
            applyTransform();
            updateOceanWake();
            updateSpray(dt, cameraEntity);
            engineAudio.update(state.mounted, state.speed, forward, sprint, state.steer);
        },
        setObstacles(list) {
            obstacles = Array.isArray(list) ? list : [];
        },
        setAudioMuted(flag) {
            engineAudio.setMuted(flag);
        },
        destroy() {
            window.removeEventListener('keydown', onKeyDown);
            window.removeEventListener('keyup', onKeyUp);
            engineAudio.destroy();
            jet.entity.destroy();
            spray.entity.destroy();
            root.destroy();
        }
    };
}
