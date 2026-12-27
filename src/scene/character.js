import {
    AnimStateGraph,
    Asset,
    BoundingBox,
    Entity,
    MeshInstance,
    ShaderMaterial,
    SEMANTIC_POSITION,
    SEMANTIC_BLENDWEIGHT,
    SEMANTIC_BLENDINDICES,
    BLEND_MULTIPLICATIVE,
    CULLFACE_NONE,
    FUNC_NOTEQUAL,
    STENCILOP_KEEP,
    STENCILOP_REPLACE,
    StencilParameters,
    Vec3
} from 'playcanvas';
import { sampleCoastMeshHeight, sampleCoastMeshNormal } from './terrain.js';

const FOOT_SINK_M = 0.0; // Rest flip-flop soles cleanly on the exact rendered terrain mesh surface.

const PROJECTED_SHADOW_VS = /* glsl */ `
attribute vec3 vertex_position;
uniform mat4 matrix_model;
uniform mat4 matrix_viewProjection;
uniform vec3 uSunDir;
uniform vec3 uGroundPos;
uniform vec3 uGroundNormal;

#include "skinVS"

varying float vProjY;
varying float vFade;

void main() {
    mat4 skinWorld = matrix_model * getSkinMatrix(vertex_boneIndices, vertex_boneWeights);
    vec3 worldP = (skinWorld * vec4(vertex_position, 1.0)).xyz;

    vec3 L = normalize(uSunDir);
    vec3 N = normalize(uGroundNormal);
    float denom = max(dot(L, N), 0.08);
    float t = clamp(dot(worldP - uGroundPos, N) / denom, 0.0, 18.0);
    // Progressive slight normal lift keeps feet tight to sand while clearing curved beach triangle seams.
    float lift = mix(0.014, 0.065, smoothstep(0.0, 2.5, t));
    vec3 proj = worldP - L * t + N * lift;

    float sunVis = smoothstep(0.02, 0.12, L.y);
    float distFade = 1.0 - smoothstep(8.0, 17.5, t);
    vProjY = proj.y;
    vFade = sunVis * distFade;
    gl_Position = matrix_viewProjection * vec4(proj, 1.0);
}
`;

const PROJECTED_SHADOW_FS = /* glsl */ `
precision highp float;
varying float vProjY;
varying float vFade;
void main() {
    float waterFade = smoothstep(-0.14, 0.12, vProjY);
    float a = clamp(0.48 * vFade * waterFade, 0.0, 0.56);
    if (a < 0.01) discard;
    // Cool sky-filled multiplicative shadow matching the palm shadows across noon, golden hour, and dusk.
    gl_FragColor = vec4(mix(vec3(1.0), vec3(0.36, 0.41, 0.50), a), 1.0);
}
`;

function createProjectedShadow(app, sourceMeshInstance) {
    const mat = new ShaderMaterial({
        uniqueName: 'YenaiProjectedShadow_v4',
        attributes: {
            vertex_position: SEMANTIC_POSITION,
            vertex_boneWeights: SEMANTIC_BLENDWEIGHT,
            vertex_boneIndices: SEMANTIC_BLENDINDICES
        },
        vertexGLSL: PROJECTED_SHADOW_VS,
        fragmentGLSL: PROJECTED_SHADOW_FS
    });
    const stencil = new StencilParameters({
        func: FUNC_NOTEQUAL,
        ref: 1,
        fail: STENCILOP_KEEP,
        zfail: STENCILOP_KEEP,
        zpass: STENCILOP_REPLACE,
        readMask: 0xff,
        writeMask: 0xff
    });
    mat.blendType = BLEND_MULTIPLICATIVE;
    // Stencil guarantees each ground pixel is darkened exactly once (zero overlap speckles or double-darkening).
    mat.stencilFront = stencil;
    mat.stencilBack = stencil;
    mat.depthWrite = false;
    mat.depthTest = true;
    mat.cull = CULLFACE_NONE;
    mat.setParameter('uSunDir', new Float32Array([0.35, 0.55, 0.75]));
    mat.setParameter('uGroundPos', new Float32Array([0, 0, 0]));
    mat.setParameter('uGroundNormal', new Float32Array([0, 1, 0]));

    const shadowMi = new MeshInstance(sourceMeshInstance.mesh, mat, sourceMeshInstance.node);
    shadowMi.skinInstance = sourceMeshInstance.skinInstance;
    shadowMi.castShadows = false;
    shadowMi.receiveShadows = false;
    shadowMi.cull = false;

    const entity = new Entity('YenaiProjectedShadow');
    entity.addComponent('render', {
        meshInstances: [shadowMi],
        castShadows: false,
        receiveShadows: false
    });
    app.root.addChild(entity);
    return { entity, material: mat, meshInstance: shadowMi };
}

function loadGlbContainer(app, url) {
    return new Promise((resolve, reject) => {
        const asset = new Asset('yenai-character', 'container', { url });
        asset.once('load', () => resolve(asset.resource));
        asset.once('error', (err) => reject(new Error(`Failed to load ${url}: ${err}`)));
        app.assets.add(asset);
        app.assets.load(asset);
    });
}

function normalizeAngleRad(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
}

/**
 * Pure movement step helper (exported for unit tests).
 * Converts camera-relative input into clamped world position over walkable sandbar depth.
 */
export function stepCharacterPhysics(state, input, dt, getGroundHeight = sampleCoastMeshHeight) {
    const walkSpeed = input.sprint ? 11.5 : 5.6;
    const mag = Math.hypot(input.right, input.forward);
    const nx = mag > 1e-4 ? input.right / Math.max(mag, 1.0) : 0;
    const nz = mag > 1e-4 ? input.forward / Math.max(mag, 1.0) : 0;

    // Derive world movement vector from camera horizontal yaw (degrees).
    const yawRad = (input.cameraYawDeg * Math.PI) / 180.0;
    const fwdX = -Math.sin(yawRad);
    const fwdZ = -Math.cos(yawRad);
    const rightX = Math.cos(yawRad);
    const rightZ = -Math.sin(yawRad);

    const targetVx = (fwdX * nz + rightX * nx) * walkSpeed;
    const targetVz = (fwdZ * nz + rightZ * nx) * walkSpeed;

    const accel = mag > 1e-4 ? 12.0 : 10.0;
    const blend = 1.0 - Math.exp(-accel * dt);
    state.vx += (targetVx - state.vx) * blend;
    state.vz += (targetVz - state.vz) * blend;

    const nextX = state.x + state.vx * dt;
    const nextZ = state.z + state.vz * dt;
    const nextGround = getGroundHeight(nextX, nextZ);

    // Allow walking across the entire sandbar and wading into shallow turquoise water (down to -0.85m).
    if (nextGround >= -0.85) {
        state.x = nextX;
        state.z = nextZ;
    } else {
        state.vx *= 0.2;
        state.vz *= 0.2;
    }

    const groundY = getGroundHeight(state.x, state.z);
    if (input.jump && state.grounded) {
        state.vy = 6.2;
        state.grounded = false;
    }

    state.vy -= 17.5 * dt;
    state.jumpHeight += state.vy * dt;
    if (state.jumpHeight <= 0) {
        state.jumpHeight = 0;
        state.vy = 0;
        state.grounded = true;
    }

    state.y = groundY + state.jumpHeight;

    const speed = Math.hypot(state.vx, state.vz);
    state.speed = speed;
    if (speed > 0.25) {
        // Face movement direction cleanly (+Z or -Z model forward handled by modelYawOffset).
        const desiredYaw = Math.atan2(state.vx, state.vz);
        const diff = normalizeAngleRad(desiredYaw - state.yaw);
        state.yaw = normalizeAngleRad(state.yaw + diff * (1.0 - Math.exp(-12.0 * dt)));
        state.walkCycle += dt * (2.6 + speed * 1.15);
    } else {
        state.idleTime += dt;
    }

    return { groundY, speed };
}

export async function createPlayerCharacter(app, options = {}) {
    const url = options.url ?? './assets/models/yenai.glb';
    const spawnX = options.x ?? -118.0;
    const spawnZ = options.z ?? 86.0;
    const targetHeight = options.height ?? 1.88;
    const modelYawOffsetDeg = options.modelYawOffsetDeg ?? 0;

    const container = await loadGlbContainer(app, url);
    const modelEntity = container.instantiateRenderEntity({
        castShadows: true,
        receiveShadows: true
    });

    // Compute exact bounding box to ground feet accurately on sand regardless of GLB pivot.
    const box = new BoundingBox();
    let initialized = false;
    for (const mi of modelEntity.findComponents('render').flatMap((r) => r.meshInstances)) {
        if (!initialized) {
            box.copy(mi.aabb);
            initialized = true;
        } else {
            box.add(mi.aabb);
        }
    }

    const rawHeight = initialized ? Math.max(box.halfExtents.y * 2.0, 0.1) : 1.88;
    const scale = targetHeight / rawHeight;
    const minY = initialized ? box.center.y - box.halfExtents.y : -0.94;

    modelEntity.setLocalScale(scale, scale, scale);
    modelEntity.setLocalPosition(0, -minY * scale - FOOT_SINK_M, 0);
    modelEntity.setLocalEulerAngles(0, modelYawOffsetDeg, 0);

    const root = new Entity('YenaiPlayer');
    root.addChild(modelEntity);
    app.root.addChild(root);

    // Wire embedded glTF animation clips (Idle, Walk, Run, Jump) through PlayCanvas AnimComponent.
    const animClips = new Map();
    for (const animAsset of (container.animations || [])) {
        const track = animAsset?.resource;
        if (track?.name) animClips.set(track.name, track);
    }

    let currentAnim = 'Idle';
    const hasAnims = animClips.has('Idle');
    if (hasAnims) {
        modelEntity.addComponent('anim', { activate: true });
        modelEntity.anim.loadStateGraph(new AnimStateGraph({
            layers: [
                {
                    name: 'Base',
                    states: [
                        { name: 'START', speed: 1 },
                        { name: 'Idle', speed: 1, loop: true, defaultState: true },
                        { name: 'Walk', speed: 1, loop: true },
                        { name: 'Run', speed: 1, loop: true },
                        { name: 'Jump', speed: 1.15, loop: false }
                    ],
                    transitions: [
                        { from: 'START', to: 'Idle' }
                    ]
                }
            ],
            parameters: {}
        }));
        for (const clipName of ['Idle', 'Walk', 'Run', 'Jump']) {
            const clip = animClips.get(clipName);
            if (clip) {
                modelEntity.anim.baseLayer.assignAnimation(clipName, clip);
            }
        }
        modelEntity.anim.playing = true;
    }

    function syncAnimation() {
        if (!hasAnims || !modelEntity.anim?.baseLayer) return;
        let desired = 'Idle';
        if (!state.grounded && animClips.has('Jump')) {
            desired = 'Jump';
        } else if (state.speed > 7.8 && animClips.has('Run')) {
            desired = 'Run';
        } else if (state.speed > 0.35 && animClips.has('Walk')) {
            desired = 'Walk';
        }

        if (desired !== currentAnim) {
            const blend = desired === 'Jump' ? 0.10 : currentAnim === 'Jump' ? 0.16 : 0.22;
            modelEntity.anim.baseLayer.transition(desired, blend);
            currentAnim = desired;
        }

        if (currentAnim === 'Walk') {
            modelEntity.anim.speed = Math.max(0.75, Math.min(1.45, state.speed / 4.8));
        } else if (currentAnim === 'Run') {
            modelEntity.anim.speed = Math.max(0.82, Math.min(1.30, state.speed / 10.5));
        } else if (currentAnim === 'Jump') {
            // Sync jump clip directly to vertical velocity so pose matches the parabola at any FPS.
            const jumpClip = animClips.get('Jump');
            if (jumpClip) {
                const u = Math.max(0.0, Math.min(0.90, (6.2 - state.vy) / 12.4));
                modelEntity.anim.speed = 1.0;
                modelEntity.anim.baseLayer.activeStateCurrentTime = u * jumpClip.duration;
            }
        } else {
            modelEntity.anim.speed = 1.0;
        }
    }

    const sourceMeshInstances = modelEntity.findComponents('render').flatMap((r) => r.meshInstances);
    const projectedShadow = sourceMeshInstances[0]?.skinInstance
        ? createProjectedShadow(app, sourceMeshInstances[0])
        : null;
    const groundPosVec = new Float32Array(3);
    const groundNormVec = new Float32Array([0, 1, 0]);
    const sunDirVec = new Float32Array([0.35, 0.55, 0.75]);

    const state = {
        x: spawnX,
        z: spawnZ,
        y: sampleCoastMeshHeight(spawnX, spawnZ),
        vx: 0,
        vz: 0,
        vy: 0,
        jumpHeight: 0,
        grounded: true,
        yaw: Math.PI, // Face outward toward the turquoise ocean on spawn
        speed: 0,
        walkCycle: 0,
        idleTime: 0
    };

    const keys = new Set();
    let jumpQueued = false;
    let enabled = true;

    const onKeyDown = (e) => {
        if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
        keys.add(e.code);
        if (enabled && e.code === 'Space') {
            jumpQueued = true;
        }
    };
    const onKeyUp = (e) => {
        keys.delete(e.code);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    function applyVisualTransform() {
        // Keep the rigid character mesh firmly planted on the sand with zero idle/walk bobbing or rocking.
        // Vertical offset only changes when jumping (state.jumpHeight > 0).
        root.setPosition(state.x, state.y, state.z);
        root.setEulerAngles(0, (state.yaw * 180.0) / Math.PI, 0);

        if (projectedShadow) {
            const groundY = sampleCoastMeshHeight(state.x, state.z);
            const [nx, ny, nz] = sampleCoastMeshNormal(state.x, state.z);
            groundPosVec[0] = state.x;
            groundPosVec[1] = groundY;
            groundPosVec[2] = state.z;
            groundNormVec[0] = nx;
            groundNormVec[1] = ny;
            groundNormVec[2] = nz;
            projectedShadow.material.setParameter('uGroundPos', groundPosVec);
            projectedShadow.material.setParameter('uGroundNormal', groundNormVec);
        }
    }

    applyVisualTransform();

    return {
        entity: root,
        modelEntity,
        state,
        bounds: {
            rawMinY: minY,
            rawHeight,
            scale,
            halfExtents: [box.halfExtents.x, box.halfExtents.y, box.halfExtents.z]
        },
        animations: Array.from(animClips.keys()),
        get currentAnim() {
            return currentAnim;
        },
        syncSky(skySystem) {
            if (!projectedShadow || !skySystem?.sunDirectionArray) return;
            const sd = skySystem.sunDirectionArray;
            sunDirVec[0] = sd[0];
            sunDirVec[1] = sd[1];
            sunDirVec[2] = sd[2];
            projectedShadow.material.setParameter('uSunDir', sunDirVec);
        },
        setEnabled(flag) {
            enabled = Boolean(flag);
        },
        getFocusPosition(out = new Vec3()) {
            return out.set(state.x, state.y + targetHeight * 0.58, state.z);
        },
        teleport(x, z, yawRad = state.yaw) {
            state.x = x;
            state.z = z;
            state.vx = 0;
            state.vz = 0;
            state.vy = 0;
            state.jumpHeight = 0;
            state.grounded = true;
            state.yaw = yawRad;
            state.y = sampleCoastMeshHeight(x, z);
            if (hasAnims && modelEntity.anim?.baseLayer && currentAnim !== 'Idle') {
                modelEntity.anim.baseLayer.transition('Idle', 0.0);
                currentAnim = 'Idle';
                modelEntity.anim.speed = 1.0;
            }
            applyVisualTransform();
        },
        update(dt, cameraYawDeg) {
            let forward = 0;
            let right = 0;
            if (enabled) {
                if (keys.has('KeyW') || keys.has('ArrowUp')) forward += 1;
                if (keys.has('KeyS') || keys.has('ArrowDown')) forward -= 1;
                if (keys.has('KeyD') || keys.has('ArrowRight')) right += 1;
                if (keys.has('KeyA') || keys.has('ArrowLeft')) right -= 1;
            }
            const sprint = enabled && (keys.has('ShiftLeft') || keys.has('ShiftRight'));
            const jump = jumpQueued;
            jumpQueued = false;

            stepCharacterPhysics(state, { forward, right, sprint, jump, cameraYawDeg }, dt);
            syncAnimation();
            applyVisualTransform();
        },
        destroy() {
            window.removeEventListener('keydown', onKeyDown);
            window.removeEventListener('keyup', onKeyUp);
            projectedShadow?.entity.destroy();
            root.destroy();
        }
    };
}
