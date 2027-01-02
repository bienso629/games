import { getCachedAssetFile } from './assetCache.js';
import {
    EXHAUST_REST_SEC,
    MANA_IDLE_RECOVER_PER_SEC,
    MANA_RUN_DRAIN_PER_SEC,
    MANA_SWIM_DRAIN_PER_SEC,
    MANA_SWIM_SPRINT_DRAIN_PER_SEC,
    MANA_WALK_RECOVER_PER_SEC,
    MAX_HEALTH,
    MAX_MANA,
    MAX_OXYGEN,
    HEALTH_REGEN_DELAY_SEC
} from './survival.js';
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
    Quat,
    Vec3
} from 'playcanvas';
import { evalRockVolumeHit, sampleCoastMeshHeight, sampleCoastMeshNormal, sampleRockVolumeTopY } from './terrain.js';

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
        const asset = new Asset('yenai-character', 'container', getCachedAssetFile(url));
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

const MAX_RUN_SEC = 60.0;

/**
 * Pure movement step helper (exported for unit tests).
 * Converts camera-relative input into clamped world position over walkable sandbar depth.
 * Holding Shift sprints fast; releasing Shift returns smoothly to walking (or idle when movement stops).
 * 60s of running triggers a 5s tired rest.
 */
function resolveCharacterObstacles(x, z, vx, vz, charMinY, charMaxY, radius, obstacles) {
    if (!obstacles || obstacles.length === 0) return { x, z, vx, vz };
    let px = x;
    let pz = z;
    let nvx = vx;
    let nvz = vz;

    for (let iter = 0; iter < 6; iter++) {
        let bestPen = 0;
        let bestNx = 0;
        let bestNz = 0;
        for (let i = 0; i < obstacles.length; i++) {
            const ob = obstacles[i];
            if (ob.isRockVolume) {
                const vLen = Math.hypot(nvx, nvz);
                const rHit = evalRockVolumeHit(
                    ob, px, pz, charMinY, charMaxY, radius,
                    vLen > 1e-4 ? -nvx / vLen : 1,
                    vLen > 1e-4 ? -nvz / vLen : 0
                );
                if (rHit && rHit.pen > bestPen) {
                    bestPen = rHit.pen;
                    bestNx = rHit.nx;
                    bestNz = rHit.nz;
                }
                continue;
            }
            const obMinY = ob.minY ?? -20.0;
            const obMaxY = ob.maxY ?? 20.0;
            if (charMaxY < obMinY || charMinY > obMaxY) continue;

            let dx, dz, dist, pen;
            if (ob.isBox) {
                const clX = Math.max(ob.x - ob.hx, Math.min(ob.x + ob.hx, px));
                const clZ = Math.max(ob.z - ob.hz, Math.min(ob.z + ob.hz, pz));
                dx = px - clX;
                dz = pz - clZ;
                dist = Math.hypot(dx, dz);
                if (dist >= radius) continue;
                if (dist < 1e-4) {
                    const outX = ob.hx - Math.abs(px - ob.x);
                    const outZ = ob.hz - Math.abs(pz - ob.z);
                    if (outX < outZ) { dx = px >= ob.x ? 1 : -1; dz = 0; pen = outX + radius; }
                    else { dx = 0; dz = pz >= ob.z ? 1 : -1; pen = outZ + radius; }
                    dist = 1.0;
                } else {
                    pen = radius - dist;
                }
            } else {
                dx = px - ob.x;
                dz = pz - ob.z;
                const minDist = ob.r + radius;
                const distSq = dx * dx + dz * dz;
                if (distSq >= minDist * minDist) continue;
                dist = Math.sqrt(distSq);
                if (dist < 1e-4) {
                    const vLen = Math.hypot(nvx, nvz);
                    dx = vLen > 1e-4 ? -nvx / vLen : 1;
                    dz = vLen > 1e-4 ? -nvz / vLen : 0;
                    dist = 1.0;
                }
                pen = minDist - dist;
            }
            if (pen > bestPen) {
                bestPen = pen;
                bestNx = dx / dist;
                bestNz = dz / dist;
            }
        }
        if (bestPen <= 0) break;
        px += bestNx * (bestPen + 1e-3);
        pz += bestNz * (bestPen + 1e-3);
        const vn = nvx * bestNx + nvz * bestNz;
        if (vn < 0) {
            nvx -= bestNx * vn;
            nvz -= bestNz * vn;
        }
    }
    return { x: px, z: pz, vx: nvx, vz: nvz };
}

function getSolidRockFloorY(x, z, charBodyY, radius, obstacles) {
    if (!obstacles || obstacles.length === 0) return -Infinity;
    let floorY = -Infinity;
    for (let i = 0; i < obstacles.length; i++) {
        const ob = obstacles[i];
        if (ob.isRockVolume) {
            const topY = sampleRockVolumeTopY(ob, x, z, charBodyY, radius);
            if (topY > floorY) floorY = topY;
            continue;
        }
        if (ob.maxY === undefined || ob.noTopStand) continue;
        const r = ob.r * 0.90 + radius * 0.25;
        const dx = x - ob.x;
        const dz = z - ob.z;
        if (dx * dx + dz * dz > r * r) continue;
        if (charBodyY >= ob.maxY - 0.50 && ob.maxY > floorY) {
            floorY = ob.maxY;
        }
    }
    return floorY;
}

export function stepCharacterPhysics(
    state,
    input,
    dt,
    getGroundHeight = sampleCoastMeshHeight,
    getWaterHeight = null,
    obstacles = null
) {
    state.moveHoldTime = state.moveHoldTime ?? 0;
    state.runTimer = state.runTimer ?? 0;
    state.exhaustTimer = state.exhaustTimer ?? 0;
    state.health = state.health ?? MAX_HEALTH;
    state.oxygen = state.oxygen ?? MAX_OXYGEN;
    state.mana = state.mana ?? MAX_MANA;
    state.sinceDamageSec = state.sinceDamageSec ?? HEALTH_REGEN_DELAY_SEC;
    state.hitFlash = state.hitFlash ?? 0;
    state.isRunning = state.isRunning ?? false;
    state.isSwimming = state.isSwimming ?? false;
    state.swimBlend = state.swimBlend ?? 0;
    state.isDiving = state.isDiving ?? false;
    state.shiftDiving = state.shiftDiving ?? false;
    state.diveDepth = state.diveDepth ?? 0;
    state.diveTargetDepth = state.diveTargetDepth ?? 0;
    state.divePitchDeg = state.divePitchDeg ?? 0;
    state.swimVy = state.swimVy ?? 0;

    const mag = Math.hypot(input.right, input.forward);
    const nx = mag > 1e-4 ? input.right / Math.max(mag, 1.0) : 0;
    const nz = mag > 1e-4 ? input.forward / Math.max(mag, 1.0) : 0;

    const curGround = getGroundHeight(state.x, state.z);
    const canSwim = typeof getWaterHeight === 'function';
    const curWaterY = canSwim ? getWaterHeight(state.x, state.z) : -999.0;
    const curDepth = curWaterY - curGround;
    if (canSwim) {
        // Hysteresis prevents rapid walk <-> swim flicker right along chest-deep sandbars.
        if (!state.isSwimming && curDepth > 1.05) {
            state.isSwimming = true;
            state.grounded = true;
            state.vy = 0;
            state.jumpHeight = 0;
            state.isRunning = false;
        } else if (state.isSwimming && !state.isDiving && curDepth < 0.78) {
            state.isSwimming = false;
            state.moveHoldTime = 0;
        }
        // Automatically surface back to swimming/walking if swimmer dives onto a shallow sandbar.
        if (state.isDiving && curDepth < 0.90) {
            state.isDiving = false;
            state.shiftDiving = false;
            state.diveTargetDepth = 0;
        }
        if (state.isDiving) {
            state.isSwimming = true;
        }
    }

    let canMove = true;
    if (state.exhaustTimer > 0) {
        // Stand still panting on land OR tread water in place at sea while mana refills to 100.
        state.exhaustTimer = Math.max(0, state.exhaustTimer - dt);
        state.isRunning = false;
        state.moveHoldTime = 0;
        state.mana = Math.min(MAX_MANA, state.mana + (MAX_MANA / EXHAUST_REST_SEC) * dt);
        state.runTimer = Math.max(0, state.runTimer - dt * 4.0);
        if (state.exhaustTimer <= 0) {
            state.mana = MAX_MANA;
            state.runTimer = 0;
        }
        canMove = false;
    } else if (state.isSwimming) {
        state.moveHoldTime = 0;
        if (mag > 1e-4) {
            state.isRunning = Boolean(input.sprint);
            const drain = state.isRunning ? MANA_SWIM_SPRINT_DRAIN_PER_SEC : MANA_SWIM_DRAIN_PER_SEC;
            state.mana = Math.max(0, state.mana - drain * dt);
            state.runTimer = Math.max(0, state.runTimer - dt * 2.5);
            if (state.mana <= 0) {
                state.isRunning = false;
                state.exhaustTimer = EXHAUST_REST_SEC;
                canMove = false;
            }
        } else {
            state.isRunning = false;
            state.mana = Math.min(MAX_MANA, state.mana + MANA_IDLE_RECOVER_PER_SEC * dt);
            state.runTimer = Math.max(0, state.runTimer - dt * 2.5);
        }
    } else if (mag > 1e-4) {
        state.moveHoldTime += dt;
        const wantRun = Boolean(input.sprint);
        state.isRunning = wantRun;
        if (wantRun) {
            state.runTimer += dt;
            state.mana = Math.max(0, state.mana - MANA_RUN_DRAIN_PER_SEC * dt);
            if (state.mana <= 0 || state.runTimer >= MAX_RUN_SEC) {
                state.runTimer = 0;
                state.mana = 0;
                state.moveHoldTime = 0;
                state.isRunning = false;
                state.exhaustTimer = EXHAUST_REST_SEC;
                canMove = false;
            }
        } else {
            state.runTimer = Math.max(0, state.runTimer - dt * 1.5);
            state.mana = Math.min(MAX_MANA, state.mana + MANA_WALK_RECOVER_PER_SEC * dt);
        }
    } else {
        state.moveHoldTime = 0;
        state.isRunning = false;
        state.runTimer = Math.max(0, state.runTimer - dt * 2.0);
        state.mana = Math.min(MAX_MANA, state.mana + MANA_IDLE_RECOVER_PER_SEC * dt);
    }

    const moveSpeed = !canMove
        ? 0.0
        : state.isSwimming
            ? (state.isRunning ? 9.5 : 4.2)
            : (state.isRunning ? 11.5 : 5.6);

    // Derive world 3D movement vector from camera yaw & (when diving) left-mouse camera pitch angle.
    // Positive cameraPitchDeg = elevated orbit camera looking DOWN -> vertical component is -sin(pitch).
    const yawRad = (input.cameraYawDeg * Math.PI) / 180.0;
    const fwdX = -Math.sin(yawRad);
    const fwdZ = -Math.cos(yawRad);
    const rightX = Math.cos(yawRad);
    const rightZ = -Math.sin(yawRad);

    let targetVx = 0.0;
    let targetVz = 0.0;
    let targetVy = 0.0;
    if (canMove) {
        if (state.isDiving && typeof input.cameraPitchDeg === 'number') {
            const pitchRad = (Math.max(-65.0, Math.min(72.0, input.cameraPitchDeg)) * Math.PI) / 180.0;
            const cosP = Math.cos(pitchRad);
            const sinP = Math.sin(pitchRad);
            const mx = (fwdX * cosP) * input.forward + rightX * input.right;
            const mz = (fwdZ * cosP) * input.forward + rightZ * input.right;
            const my = (-sinP) * input.forward;
            const len3 = Math.hypot(mx, my, mz);
            const scale = len3 > 1e-4 ? (moveSpeed / Math.max(len3, 1.0)) : 0.0;
            targetVx = mx * scale;
            targetVz = mz * scale;
            targetVy = my * scale;
        } else {
            targetVx = (fwdX * nz + rightX * nx) * moveSpeed;
            targetVz = (fwdZ * nz + rightZ * nx) * moveSpeed;
        }
    }

    const accel = state.isSwimming
        ? (mag > 1e-4 ? (state.isRunning ? 8.5 : 6.0) : 4.2)
        : (canMove && mag > 1e-4 ? (state.isRunning ? 18.0 : 12.0) : 10.0);
    const blend = 1.0 - Math.exp(-accel * dt);
    state.vx += (targetVx - state.vx) * blend;
    state.vz += (targetVz - state.vz) * blend;
    state.swimVy += ((state.isDiving ? targetVy : 0.0) - state.swimVy) * (1.0 - Math.exp(-5.8 * dt));
    if (!state.isDiving && Math.abs(state.swimVy) < 0.01) state.swimVy = 0.0;

    const nextX = state.x + state.vx * dt;
    const nextZ = state.z + state.vz * dt;
    const nextGround = getGroundHeight(nextX, nextZ);

    // When swimming callback is supplied, character freely enters deep water to swim!
    if (canSwim || nextGround >= -0.85) {
        state.x = nextX;
        state.z = nextZ;
    } else {
        state.vx *= 0.2;
        state.vz *= 0.2;
    }

    // Prevent walking, running, swimming, or diving through solid reef rock colliders.
    if (obstacles && obstacles.length > 0) {
        const charMinY = state.isSwimming ? state.y + 0.55 : state.y + 0.08;
        const charMaxY = state.isSwimming ? state.y + 1.58 : state.y + 1.85;
        const charRad = state.isSwimming ? 0.62 : 0.48;
        const hit = resolveCharacterObstacles(state.x, state.z, state.vx, state.vz, charMinY, charMaxY, charRad, obstacles);
        state.x = hit.x;
        state.z = hit.z;
        state.vx = hit.vx;
        state.vz = hit.vz;
    }

    const groundY = getGroundHeight(state.x, state.z);
    const speed = Math.hypot(state.vx, state.vz);
    state.speed = speed;

    if (state.isSwimming) {
        const waterY = getWaterHeight(state.x, state.z);
        const depthNow = Math.max(0, waterY - groundY);
        const targetBlend = (speed > 0.35 || state.isDiving || state.diveDepth > 0.12) ? 1.0 : 0.0;
        state.swimBlend += (targetBlend - state.swimBlend) * (1.0 - Math.exp(-4.0 * dt));
        // Measured heights from yenai.glb: SwimIdle chest=1.40m head=1.66m; Swim chest=0.97m head=1.07m.
        const surfaceOff = -1.46 + state.swimBlend * 0.52;
        // Allow diving deep enough to reach seabed level using swimming offset even from a standstill.
        const maxDive = Math.max(0.85, depthNow - 0.94 + 0.15);
        if (input.toggleDive) {
            if ((!state.isDiving || state.diveTargetDepth <= 0.05) && depthNow > 1.05) {
                state.isDiving = true;
                state.shiftDiving = false;
                state.diveTargetDepth = Math.min(maxDive, Math.max(1.85, state.diveDepth));
            } else if (state.isDiving) {
                state.shiftDiving = false;
                state.diveTargetDepth = 0;
            }
        }

        if (state.isDiving) {
            const gazeSteering = typeof input.cameraPitchDeg === 'number' && Math.abs(input.forward) > 1e-4;
            if (input.descend) {
                const base = state.diveTargetDepth > 0.05 ? state.diveTargetDepth : state.diveDepth;
                state.diveTargetDepth = base + 4.2 * dt;
            }
            if (input.ascend) {
                state.diveTargetDepth = Math.max(0, state.diveTargetDepth - 4.2 * dt);
            }
            if (gazeSteering && !input.descend && !input.ascend) {
                // Left-mouse gaze steers vertical/diagonal depth smoothly along the camera look vector.
                const nextDepth = state.diveDepth - state.swimVy * dt;
                if (nextDepth <= 0.03 && targetVy > 0.35) {
                    state.diveDepth = 0;
                    state.diveTargetDepth = 0;
                    state.swimVy = 0;
                    state.isDiving = false;
                } else {
                    state.diveDepth = Math.max(0.0, Math.min(maxDive, nextDepth));
                    state.diveTargetDepth = state.diveDepth;
                }
            } else if (state.diveTargetDepth > 0) {
                state.diveTargetDepth = Math.max(0.0, Math.min(maxDive, state.diveTargetDepth));
                if (!gazeSteering && Math.abs(state.swimVy) > 0.05) {
                    state.diveDepth = Math.max(0.0, Math.min(maxDive, state.diveDepth - state.swimVy * dt));
                    state.diveTargetDepth = state.diveDepth;
                } else {
                    state.diveDepth += (state.diveTargetDepth - state.diveDepth) * (1.0 - Math.exp(-5.2 * dt));
                }
            } else {
                // Buoyant rise to surface after toggling Shift off (or ascending all the way up).
                state.diveDepth += (0.0 - state.diveDepth) * (1.0 - Math.exp(-2.8 * dt));
                if (state.diveDepth < 0.04) {
                    state.diveDepth = 0;
                    state.isDiving = false;
                }
            }
            // Positive pitch tilts swimmer nose DOWN (+Z downward); negative pitch tilts nose UP.
            let targetPitch = 0.0;
            if (state.isDiving) {
                if (Math.abs(state.swimVy) > 0.14) {
                    targetPitch = Math.max(-34.0, Math.min(34.0, -state.swimVy * 9.5));
                } else {
                    targetPitch = Math.max(-28.0, Math.min(30.0, (state.diveTargetDepth - state.diveDepth) * 16.0));
                }
            }
            state.divePitchDeg += (targetPitch - state.divePitchDeg) * (1.0 - Math.exp(-5.0 * dt));
        } else {
            state.diveTargetDepth = 0;
            state.swimVy = 0;
            state.diveDepth += (0.0 - state.diveDepth) * (1.0 - Math.exp(-3.5 * dt));
            if (state.diveDepth < 0.01) state.diveDepth = 0;
            state.divePitchDeg += (0.0 - state.divePitchDeg) * (1.0 - Math.exp(-4.5 * dt));
            if (Math.abs(state.divePitchDeg) < 0.05) state.divePitchDeg = 0;
        }
        const rockTopY = obstacles
            ? getSolidRockFloorY(state.x, state.z, state.y + 0.55, 0.62, obstacles)
            : -Infinity;
        const minSwimY = Math.max(groundY, Number.isFinite(rockTopY) ? rockTopY - 0.52 : -Infinity);
        const targetY = Math.max(minSwimY, waterY + surfaceOff - state.diveDepth);
        state.y += (targetY - state.y) * (1.0 - Math.exp(-7.5 * dt));
        state.jumpHeight = 0;
        state.vy = 0;
        state.grounded = true;
    } else {
        state.swimBlend = 0;
        state.isDiving = false;
        state.diveDepth = 0;
        state.diveTargetDepth = 0;
        state.divePitchDeg = 0;
        if (canMove && input.jump && state.grounded) {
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
    }

    if (speed > 0.25) {
        const desiredYaw = Math.atan2(state.vx, state.vz);
        const diff = normalizeAngleRad(desiredYaw - state.yaw);
        const turnRate = state.isSwimming ? 7.5 : 12.0;
        state.yaw = normalizeAngleRad(state.yaw + diff * (1.0 - Math.exp(-turnRate * dt)));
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
    const getWaterHeight = options.getWaterHeight ?? null;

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

    // Wire embedded glTF animation clips (Idle, Walk, Run, Jump, Exhausted) through PlayCanvas AnimComponent.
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
                        { name: 'Jump', speed: 1.15, loop: false },
                        { name: 'Exhausted', speed: 1, loop: false },
                        { name: 'Ride', speed: 1, loop: true },
                        { name: 'SwimIdle', speed: 1, loop: true },
                        { name: 'Swim', speed: 1, loop: true }
                    ],
                    transitions: [
                        { from: 'START', to: 'Idle' }
                    ]
                }
            ],
            parameters: {}
        }));
        for (const clipName of ['Idle', 'Walk', 'Run', 'Jump', 'Exhausted', 'Ride', 'SwimIdle', 'Swim']) {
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
        if (state.isSwimming) {
            const wantSwim = state.exhaustTimer <= 0 && (state.speed > 0.35 || state.isDiving || state.diveDepth > 0.12);
            desired = (wantSwim && animClips.has('Swim')) ? 'Swim' : (animClips.has('SwimIdle') ? 'SwimIdle' : 'Idle');
        } else if (state.exhaustTimer > 0 && animClips.has('Exhausted')) {
            desired = 'Exhausted';
        } else if (!state.grounded && animClips.has('Jump')) {
            desired = 'Jump';
        } else if ((state.isRunning || state.speed > 7.8) && state.speed > 0.35 && animClips.has('Run')) {
            desired = 'Run';
        } else if (state.speed > 0.35 && animClips.has('Walk')) {
            desired = 'Walk';
        }

        if (desired !== currentAnim) {
            const blend = desired === 'Jump' ? 0.10 : currentAnim === 'Jump' ? 0.16 : (desired.startsWith('Swim') || currentAnim.startsWith('Swim')) ? 0.42 : 0.22;
            modelEntity.anim.baseLayer.transition(desired, blend);
            currentAnim = desired;
        }

        if (projectedShadow) {
            projectedShadow.entity.enabled = !riding && !state.isSwimming && !state.isDiving;
        }

        if (currentAnim === 'Walk') {
            modelEntity.anim.speed = Math.max(0.75, Math.min(1.45, state.speed / 4.8));
        } else if (currentAnim === 'Run') {
            modelEntity.anim.speed = Math.max(0.88, Math.min(1.30, state.speed / 10.5));
        } else if (currentAnim === 'Swim') {
            modelEntity.anim.speed = Math.max(0.80, Math.min(2.05, state.speed / 4.4));
        } else if (currentAnim === 'Exhausted') {
            // Keep the 5s panting clip synced directly to the remaining rest countdown at any FPS.
            const exhClip = animClips.get('Exhausted');
            if (exhClip) {
                const u = Math.max(0.0, Math.min(1.0, (EXHAUST_REST_SEC - state.exhaustTimer) / EXHAUST_REST_SEC));
                modelEntity.anim.speed = 1.0;
                modelEntity.anim.baseLayer.activeStateCurrentTime = u * exhClip.duration;
            }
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

    const armBones = {
        L: {
            upper: modelEntity.findByName('UpperArm_L'),
            fore: modelEntity.findByName('ForeArm_L'),
            hand: modelEntity.findByName('Hand_L'),
            gripLocal: new Vec3(0.3378, 0.118, -0.1348)
        },
        R: {
            upper: modelEntity.findByName('UpperArm_R'),
            fore: modelEntity.findByName('ForeArm_R'),
            hand: modelEntity.findByName('Hand_R'),
            gripLocal: new Vec3(-0.3378, 0.118, -0.1348)
        }
    };
    const _vA = new Vec3(), _vB = new Vec3(), _vC = new Vec3(), _vD = new Vec3();
    const _vS = new Vec3(), _vE = new Vec3(), _vW = new Vec3(), _vT = new Vec3();
    const _vPole = new Vec3(), _vDir = new Vec3(), _vOldDir = new Vec3(), _vNewDir = new Vec3();
    const _qDelta = new Quat(), _qCur = new Quat(), _qHand = new Quat();

    function applyTwoBoneArmSteer(sideKey, steeringNode, steerAngleDeg) {
        const b = armBones[sideKey];
        if (!b.upper || !b.fore || !b.hand || !steeringNode?.parent) return;

        const rad = (steerAngleDeg * Math.PI) / 180.0;
        const gx = b.gripLocal.x, gy = b.gripLocal.y, gz = b.gripLocal.z;
        // Exact rotated grip delta around steeringNode Y-axis in parent (jetski) space.
        const piv = steeringNode.getLocalPosition();
        _vA.set(piv.x + gx, piv.y + gy, piv.z + gz);
        const rx = gx * Math.cos(rad) + gz * Math.sin(rad);
        const rz = -gx * Math.sin(rad) + gz * Math.cos(rad);
        _vB.set(piv.x + rx, piv.y + gy, piv.z + rz);
        const parentWt = steeringNode.parent.getWorldTransform();
        parentWt.transformPoint(_vA, _vC);
        parentWt.transformPoint(_vB, _vD);
        _vT.sub2(_vD, _vC); // world delta from neutral grip -> rotated grip

        _vS.copy(b.upper.getPosition());
        _vE.copy(b.fore.getPosition());
        _vW.copy(b.hand.getPosition());
        _qHand.setFromAxisAngle(steeringNode.up, steerAngleDeg);
        _qCur.copy(b.hand.getRotation());
        const targetHandRot = _qHand.clone().mul(_qCur);
        _vT.add(_vW); // target wrist world position

        const l1 = _vS.distance(_vE);
        const l2 = _vE.distance(_vW);
        if (l1 < 0.02 || l2 < 0.02) return;

        _vDir.sub2(_vT, _vS);
        const dist = Math.max(0.08, Math.min(l1 + l2 - 0.002, _vDir.length()));
        _vDir.normalize();

        // Preserve current elbow bend plane so the elbow shifts naturally without popping.
        _vOldDir.sub2(_vE, _vS);
        _vPole.copy(_vOldDir).sub(_vA.copy(_vDir).mulScalar(_vOldDir.dot(_vDir)));
        if (_vPole.lengthSq() < 1e-6) _vPole.set(sideKey === 'L' ? 1 : -1, -0.3, -0.5);
        _vPole.normalize();

        const cosA = Math.max(-1.0, Math.min(1.0, (l1 * l1 + dist * dist - l2 * l2) / (2.0 * l1 * dist)));
        const sinA = Math.sqrt(Math.max(0.0, 1.0 - cosA * cosA));
        // Desired new elbow world position
        _vNewDir.copy(_vDir).mulScalar(cosA).add(_vPole.mulScalar(sinA)).normalize();
        _vOldDir.normalize();
        _qDelta.setFromDirections(_vOldDir, _vNewDir);
        _qCur.copy(b.upper.getRotation());
        b.upper.setRotation(_qDelta.mul(_qCur));

        // Update forearm toward target wrist from newly rotated elbow position.
        _vE.copy(b.fore.getPosition());
        _vW.copy(b.hand.getPosition());
        _vOldDir.sub2(_vW, _vE).normalize();
        _vNewDir.sub2(_vT, _vE).normalize();
        _qDelta.setFromDirections(_vOldDir, _vNewDir);
        _qCur.copy(b.fore.getRotation());
        b.fore.setRotation(_qDelta.mul(_qCur));

        // Lock hand & all wrapped fingers/thumb precisely to the rotated handlebar yaw.
        b.hand.setRotation(targetHandRot);
    }

    const coreBoneNames = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Chest', 'Neck'];
    const coreBones = coreBoneNames.map((name) => ({
        name,
        node: modelEntity.findByName(name),
        savedRot: new Quat()
    })).filter((b) => Boolean(b.node));
    const _qFlex = new Quat(), _qLat = new Quat(), _qTwist = new Quat(), _qCoreCur = new Quat();
    const _axisRight = new Vec3(), _axisUp = new Vec3(), _axisFwd = new Vec3();
    let coreWaveApplied = false;

    function applyCoreBellyWave(timeSec) {
        if (riding || !state.isSwimming || state.swimBlend < 0.02 || coreBones.length === 0) return;
        const moveFac = 0.45 + 0.55 * Math.min(1.0, state.speed / 3.8);
        const amp = state.swimBlend * moveFac;
        const p = timeSec * 5.236; // matches 1.2s Swim freestyle loop cleanly
        const diveNorm = Math.max(-1.0, Math.min(1.0, state.divePitchDeg / 28.0));

        // Save exact anim-evaluated local rotations so postrender restores cleanly with zero drift.
        for (let i = 0; i < coreBones.length; i++) {
            coreBones[i].savedRot.copy(coreBones[i].node.getLocalRotation());
        }
        coreWaveApplied = true;

        _axisRight.copy(root.right);
        _axisUp.copy(root.up);
        _axisFwd.copy(root.forward);

        // Zero-sum freestyle core/belly suppleness: the abdomen subtly arches, sways laterally,
        // and twists while Hips/Spine2/Chest cancel net pitch & yaw so the head and chest glide
        // dead-steady on a straight line (zero bobbing/nodding up and down).
        const s1 = Math.sin(p);
        const s2 = Math.sin(2.0 * p);
        const cfg = {
            Hips:   { fx:  0.0 * s2, lat:  1.8 * s1, tw:  2.0 * s1, curve:  0.0 },
            Spine:  { fx:  2.2 * s2, lat:  2.6 * s1, tw:  3.2 * s1, curve:  5.5 },
            Spine1: { fx:  1.0 * s2, lat: -1.2 * s1, tw:  1.4 * s1, curve:  5.0 },
            Spine2: { fx: -1.8 * s2, lat: -2.0 * s1, tw: -3.0 * s1, curve:  2.5 },
            Chest:  { fx: -1.4 * s2, lat: -1.2 * s1, tw: -3.6 * s1, curve:  1.0 },
            Neck:   { fx:  0.0,      lat:  0.0,      tw:  0.0,      curve: -6.5 }
        };

        for (let i = 0; i < coreBones.length; i++) {
            const b = coreBones[i];
            const c = cfg[b.name];
            if (!c) continue;
            // Positive diveNorm (diving down) arches belly/spine subtly downward; negative (rising) arches upward.
            const flexDeg = c.fx * amp + c.curve * diveNorm * state.swimBlend;
            const latDeg = c.lat * amp;
            const twDeg = c.tw * amp;
            _qFlex.setFromAxisAngle(_axisRight, flexDeg);
            _qLat.setFromAxisAngle(_axisUp, latDeg);
            _qTwist.setFromAxisAngle(_axisFwd, twDeg);
            _qCoreCur.copy(b.node.getRotation());
            b.node.setRotation(_qFlex.mul(_qLat).mul(_qTwist).mul(_qCoreCur));
        }
    }

    function restoreCoreBellyWave() {
        if (!coreWaveApplied) return;
        for (let i = 0; i < coreBones.length; i++) {
            coreBones[i].node.setLocalRotation(coreBones[i].savedRot);
        }
        coreWaveApplied = false;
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
        idleTime: 0,
        moveHoldTime: 0,
        runTimer: 0,
        exhaustTimer: 0,
        health: MAX_HEALTH,
        oxygen: MAX_OXYGEN,
        mana: MAX_MANA,
        sinceDamageSec: HEALTH_REGEN_DELAY_SEC,
        hitFlash: 0,
        isRunning: false,
        isSwimming: false,
        swimBlend: 0,
        isDiving: false,
        shiftDiving: false,
        diveDepth: 0,
        diveTargetDepth: 0,
        divePitchDeg: 0,
        swimVy: 0
    };

    const keys = new Set();
    let jumpQueued = false;
    let diveToggleQueued = false;
    let shiftDownAtMs = null;
    let enabled = true;
    let riding = false;

    const isShiftEvent = (e) => e.code === 'ShiftLeft' || e.code === 'ShiftRight' || e.key === 'Shift';
    const onKeyDown = (e) => {
        if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
        keys.add(e.code);
        if (enabled && !riding && (e.code.startsWith('Arrow') || e.code === 'Space')) {
            e.preventDefault();
        }
        if (enabled && !riding && !e.repeat && e.code === 'Space') {
            jumpQueued = true;
        }
        if (enabled && !riding && !e.repeat && isShiftEvent(e)) {
            shiftDownAtMs = performance.now();
        }
    };
    const onKeyUp = (e) => {
        if (enabled && !riding && state.isSwimming && isShiftEvent(e) && shiftDownAtMs !== null) {
            // Quick tap (< 260ms) toggles dive mode; holding Shift boosts swim speed without toggling dive.
            if (performance.now() - shiftDownAtMs < 260) {
                diveToggleQueued = true;
            }
            shiftDownAtMs = null;
        } else if (isShiftEvent(e)) {
            shiftDownAtMs = null;
        }
        keys.delete(e.code);
    };
    const onWindowBlur = () => {
        keys.clear();
        jumpQueued = false;
        diveToggleQueued = false;
        shiftDownAtMs = null;
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onWindowBlur);

    let lastDiveDrop = 0.0;

    function applyVisualTransform() {
        // When diving, lower the horizontal Swim pose smoothly so chest skims ~0.50m above the sand
        // (hands reach ~0.18-0.28m off seabed for pickup) while feet/shins stay cleanly above sand even when pitched.
        let diveFloorDrop = 0.0;
        let effPitchDeg = state.divePitchDeg;
        if (state.isDiving && state.swimBlend > 0.05) {
            const groundY = sampleCoastMeshHeight(state.x, state.z);
            // Level out swimmer pitch gracefully right above the sand so legs never dip underground.
            const levelScale = Math.max(0.0, Math.min(1.0, (state.y - groundY - 0.05) / 0.85));
            effPitchDeg = state.divePitchDeg * levelScale;
            const pitchMargin = Math.abs(Math.sin((effPitchDeg * Math.PI) / 180.0)) * 0.42;
            const desiredDrop = Math.min(0.46, Math.max(0.0, state.diveDepth - 0.35) * 0.40);
            const maxSafeDrop = Math.max(0.0, (state.y + 0.97) - (groundY + 0.50 + pitchMargin));
            diveFloorDrop = Math.min(desiredDrop, maxSafeDrop) * state.swimBlend;
        }
        lastDiveDrop = diveFloorDrop;
        root.setPosition(state.x, state.y - diveFloorDrop, state.z);
        root.setEulerAngles(effPitchDeg, (state.yaw * 180.0) / Math.PI, 0);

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

    let obstacles = [];
    let getDynamicObstacles = null;

    return {
        entity: root,
        modelEntity,
        state,
        setObstacles(list) {
            obstacles = Array.isArray(list) ? list : [];
        },
        setDynamicObstacles(fn) {
            getDynamicObstacles = typeof fn === 'function' ? fn : null;
        },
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
        get isRiding() {
            return riding;
        },
        mountVehicle(vehicleEntity, localOffset) {
            riding = true;
            state.vx = 0; state.vz = 0; state.vy = 0; state.speed = 0;
            state.moveHoldTime = 0; state.runTimer = 0; state.exhaustTimer = 0; state.isRunning = false;
            state.grounded = true; state.jumpHeight = 0;
            root.reparent(vehicleEntity);
            root.setLocalPosition(localOffset[0], localOffset[1], localOffset[2]);
            root.setLocalEulerAngles(0, 0, 0);
            if (projectedShadow) projectedShadow.entity.enabled = false;
            if (hasAnims && modelEntity.anim?.baseLayer && animClips.has('Ride')) {
                modelEntity.anim.baseLayer.transition('Ride', 0.14);
                currentAnim = 'Ride';
                modelEntity.anim.speed = 1.0;
            }
        },
        dismountVehicle(exitX, exitZ, exitYaw) {
            riding = false;
            root.reparent(app.root);
            if (projectedShadow) projectedShadow.entity.enabled = true;
            state.x = exitX;
            state.z = exitZ;
            state.vx = 0; state.vz = 0; state.vy = 0; state.speed = 0;
            state.jumpHeight = 0; state.grounded = true;
            state.yaw = exitYaw;
            state.y = sampleCoastMeshHeight(exitX, exitZ);
            state.moveHoldTime = 0; state.runTimer = 0; state.exhaustTimer = 0; state.isRunning = false;
            if (hasAnims && modelEntity.anim?.baseLayer && currentAnim !== 'Idle') {
                modelEntity.anim.baseLayer.transition('Idle', 0.14);
                currentAnim = 'Idle';
                modelEntity.anim.speed = 1.0;
            }
            applyVisualTransform();
        },
        getFocusPosition(out = new Vec3()) {
            return out.set(state.x, state.y - lastDiveDrop + targetHeight * 0.58, state.z);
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
            const gY = sampleCoastMeshHeight(x, z);
            const wY = getWaterHeight ? getWaterHeight(x, z) : -999.0;
            const overDeep = Boolean(getWaterHeight && wY - gY > 1.05);
            // Start at the swimming surface (not deep seabed) so diving moves smoothly downward.
            state.y = overDeep ? (wY - 0.94) : gY;
            state.moveHoldTime = 0;
            state.runTimer = 0;
            state.exhaustTimer = 0;
            state.isRunning = false;
            state.isSwimming = overDeep;
            state.swimBlend = overDeep ? 1.0 : 0;
            state.isDiving = false;
            state.shiftDiving = false;
            state.diveDepth = 0;
            state.diveTargetDepth = 0;
            state.divePitchDeg = 0;
            state.swimVy = 0;
            diveToggleQueued = false;
            if (hasAnims && modelEntity.anim?.baseLayer && currentAnim !== 'Idle') {
                modelEntity.anim.baseLayer.transition('Idle', 0.0);
                currentAnim = 'Idle';
                modelEntity.anim.speed = 1.0;
            }
            applyVisualTransform();
        },
        setDiving(flag) {
            if (!getWaterHeight) return false;
            const next = Boolean(flag);
            if (!next) {
                state.isDiving = false;
                state.shiftDiving = false;
                state.diveTargetDepth = 0;
                return false;
            }
            const gY = sampleCoastMeshHeight(state.x, state.z);
            const wY = getWaterHeight(state.x, state.z);
            const depth = wY - gY;
            if (depth <= 1.05) return false;
            state.isSwimming = true;
            state.swimBlend = 1.0;
            state.isDiving = true;
            state.shiftDiving = false;
            state.grounded = true;
            state.vy = 0;
            state.jumpHeight = 0;
            state.isRunning = false;
            state.exhaustTimer = 0;
            const maxDive = Math.max(0.85, depth - 0.94 + 0.15);
            state.diveTargetDepth = Math.min(1.85, maxDive);
            return true;
        },
        update(dt, cameraYawDeg, cameraPitchDeg = 0, extInput = null) {
            if (riding) return;
            let kbForward = 0;
            let kbRight = 0;
            if (enabled) {
                if (keys.has('KeyW') || keys.has('ArrowUp')) kbForward += 1;
                if (keys.has('KeyS') || keys.has('ArrowDown')) kbForward -= 1;
                if (keys.has('KeyD') || keys.has('ArrowRight')) kbRight += 1;
                if (keys.has('KeyA') || keys.has('ArrowLeft')) kbRight -= 1;
            }
            const forward = enabled ? Math.max(-1, Math.min(1, kbForward + (extInput?.forward ?? 0))) : 0;
            const right = enabled ? Math.max(-1, Math.min(1, kbRight + (extInput?.right ?? 0))) : 0;
            const shiftHeld = enabled && (keys.has('ShiftLeft') || keys.has('ShiftRight'));
            const sprint = shiftHeld || Boolean(enabled && extInput?.sprint);
            const toggleDive = enabled && state.isSwimming && (diveToggleQueued || Boolean(extInput?.toggleDive));
            diveToggleQueued = false;
            const jump = (state.isDiving || state.isSwimming) ? false : (jumpQueued || Boolean(enabled && extInput?.jump));
            jumpQueued = false;

            const dyn = getDynamicObstacles && state.isSwimming ? getDynamicObstacles(state.x, state.z) : null;
            const activeObstacles = (dyn && dyn.length > 0) ? obstacles.concat(dyn) : obstacles;
            stepCharacterPhysics(
                state,
                { forward, right, sprint, toggleDive, jump, cameraYawDeg, cameraPitchDeg },
                dt,
                sampleCoastMeshHeight,
                getWaterHeight,
                activeObstacles
            );
            syncAnimation();
            applyVisualTransform();
        },
        applySwimCoreMotion(timeSec) {
            applyCoreBellyWave(timeSec);
        },
        restoreSwimCoreMotion() {
            restoreCoreBellyWave();
        },
        syncSteeringHands(steeringNode, steerAngleDeg) {
            if (!riding || !steeringNode || Math.abs(steerAngleDeg) < 0.05) return;
            applyTwoBoneArmSteer('L', steeringNode, steerAngleDeg);
            applyTwoBoneArmSteer('R', steeringNode, steerAngleDeg);
        },
        destroy() {
            window.removeEventListener('keydown', onKeyDown);
            window.removeEventListener('keyup', onKeyUp);
            window.removeEventListener('blur', onWindowBlur);
            projectedShadow?.entity.destroy();
            root.destroy();
        }
    };
}
