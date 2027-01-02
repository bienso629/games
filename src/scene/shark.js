import {
    AnimStateGraph,
    Asset,
    Color,
    Entity,
    Quat,
    Vec3
} from 'playcanvas';
import { getCachedAssetFile } from './assetCache.js';
import { sampleCoastHeight } from './terrain.js';

/**
 * Giant Great White Shark (Carcharodon carcharias) haunting Clean Ocean's deep rocky reef canyon.
 * Powered by BabylonJS/MeshesLibrary shark.glb (CC BY 4.0, 2K PBR JPEG-optimized, 31 bones,
 * 51,279 tris, baked 'swimming', 'circling', and 'bite' keyframe clips):
 *  - Always patrols around & through the deep reef canyon [398, -78] (depth -43m..-63m).
 *  - Cycles naturally between surface passes (dorsal fin slicing above waves!) and deep canyon stalks.
 *  - Smoothly curves around solid reef monoliths & gently circles swimmers/jetskis near the reef.
 *  - Plays baked glTF 'swimming' clip during patrol and 'bite' clip during close predatory passes.
 */

export const DEFAULT_SHARK_HOME = [398.0, -78.0];
export const SHARK_SCALE = 0.54; // ~9.0m colossal apex Great White (native GLB length ~16.7m)
export const SHARK_MODEL_URL = './assets/models/shark.glb';
export const BITE_DURATION = 1.0;
export const SHARK_ANIMATIONS = ['swimming', 'circling', 'bite'];
const DIVE_CYCLE_SEC = 42.0;

export const SHARK_BONES = [
    'shark_root.4',
    'Head.5',
    'Jaw.6',
    'L_Eye.7',
    'R_Eye.8',
    'R_upper_Lip.9',
    'Center_upper_Lip.10',
    'L_upper_Lip.11',
    'Upper_Teeth.12',
    'Spine1.13',
    'Spine2.14',
    'Spine3.15',
    'Spine4.16',
    'Spine5.17',
    'Spine6.18',
    'Spine7.19',
    'BackFinT1.20',
    'BackFinT2.21',
    'BackFinT3.22',
    'BackFinB1.23',
    'BackFinB2.24',
    'BackFinB3.25',
    'DorsalFin1.26',
    'DorsalFin2.27',
    'DorsalFin3.28',
    'L_Fin1.29',
    'L_Fin2.30',
    'L_Fin3.31',
    'R_Fin1.32',
    'R_Fin2.33',
    'R_Fin3.34'
];

// Traveling S-wave amplitudes (deg) growing quadratically from steady head to powerful crescent tail.
const SWIM_AMPLITUDE_DEG = {
    Head: 2.2,
    Spine_0: 4.5,
    Spine_1: 8.5,
    Spine_2: 14.5,
    Peduncle: 22.5,
    Tail: 30.0
};

const SWIM_PHASE_LAG = {
    Head: 0.0,
    Spine_0: 0.65,
    Spine_1: 1.32,
    Spine_2: 2.00,
    Peduncle: 2.70,
    Tail: 3.42
};

function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
}

function normalizeAngle(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
}

/**
 * Pure patrol path helper over the rocky reef canyon (exported for unit tests).
 * Generates a graceful meandering loop with alternating surface dorsal-fin cruises and deep stalks.
 */
export function evalSharkPatrolPose(timeSec = 0, homeX = DEFAULT_SHARK_HOME[0], homeZ = DEFAULT_SHARK_HOME[1]) {
    const t = timeSec * 0.095;
    const rx = 88.0;
    const rz = 62.0;
    const x = homeX + Math.sin(t) * rx + Math.sin(t * 2.0 + 0.5) * 18.0;
    const z = homeZ + Math.cos(t) * rz + Math.sin(t * 1.5 - 0.3) * 14.0;

    // Analytic tangent for crisp forward heading (+Z forward in PlayCanvas)
    const dx = Math.cos(t) * rx + Math.cos(t * 2.0 + 0.5) * 36.0;
    const dz = -Math.sin(t) * rz + Math.cos(t * 1.5 - 0.3) * 21.0;
    const yawRad = Math.atan2(dx, dz);

    // Depth cycle: spends ~35% near surface (-1.15m so +1.82m dorsal fin slices waves!) and plunges to -15.5m
    const phase = ((timeSec % DIVE_CYCLE_SEC) + DIVE_CYCLE_SEC) % DIVE_CYCLE_SEC;
    const diveWave = 0.5 - 0.5 * Math.cos((phase / DIVE_CYCLE_SEC) * Math.PI * 2.0);
    const smoothDeep = diveWave * diveWave * (3.0 - 2.0 * diveWave);
    const targetY = -1.12 - smoothDeep * 14.2;

    const groundY = sampleCoastHeight(x, z);
    const safeY = Math.max(groundY + 3.6, Math.min(-1.08, targetY));

    // Estimate gentle pitch from vertical velocity sign
    const dDepth = Math.sin((phase / DIVE_CYCLE_SEC) * Math.PI * 2.0);
    const pitchDeg = clamp(dDepth * 14.0, -16.0, 16.0);

    return {
        x,
        y: safeY,
        z,
        yawRad,
        pitchDeg,
        isSurfacePass: safeY >= -1.70
    };
}

/**
 * Pure pose evaluator for swimming S-wave + jaw snap/breathing (also drives Character Viewer & unit tests).
 */
export function evalSharkBoneAngles(timeSec = 0, mode = 'swim', turnRate = 0, speedRatio = 1.0) {
    const isBite = mode === 'bite';
    const isRest = mode === 'rest';
    if (isRest) {
        return {
            Head: 0,
            Spine_0: 0,
            Spine_1: 0,
            Spine_2: 0,
            Peduncle: 0,
            Tail: 0,
            jawOpenDeg: 0,
            headPitchDeg: 0,
            upperJawDropDeg: 0,
            upperJawProtrude: 0,
            jawSlide: 0,
            pecRollDeg: 0
        };
    }

    const freq = isBite ? 4.4 : (2.6 + clamp(speedRatio, 0.3, 1.8) * 1.15);
    const ampScale = isBite ? 1.28 : (0.78 + clamp(speedRatio, 0.2, 1.6) * 0.28);
    const phase = timeSec * freq;
    const turnBias = clamp(turnRate * 10.0, -1.0, 1.0);

    // Jaw & skull bite biomechanics:
    // - Swim: tight menacing closed cruise frown (NO gaping Halloween pumpkin grin!).
    // - Bite: stalk dip -> explosive head-lift lunge + upper-jaw protrusion
    //         -> deep oval gape (42 deg on compact jaw) -> violent dual-jaw snap -> head-shake recoil -> settle!
    let jawOpenDeg = 0.4 + 1.0 * (0.5 + 0.5 * Math.sin(timeSec * 0.95));
    let headPitchDeg = Math.sin(timeSec * 0.95 - 0.6) * 0.8;
    let headShakeDeg = 0.0;
    let upperJawDropDeg = 0.0;
    let upperJawProtrude = 0.0;
    let jawSlide = 0.0;

    if (isBite) {
        const u = (((timeSec % BITE_DURATION) + BITE_DURATION) % BITE_DURATION) / BITE_DURATION;
        const ss = (t) => {
            const c = clamp(t, 0.0, 1.0);
            return c * c * (3.0 - 2.0 * c);
        };
        if (u < 0.22) {
            const k = ss(u / 0.22);
            jawOpenDeg = 0.8 + k * 2.2;
            headPitchDeg = -2.0 * k;
        } else if (u < 0.46) {
            const k = ss((u - 0.22) / 0.24);
            jawOpenDeg = 3.0 + k * 37.0;
            headPitchDeg = -2.0 + k * 15.0;
            upperJawDropDeg = k * 2.2;
            upperJawProtrude = k;
            jawSlide = 0.0;
        } else if (u < 0.56) {
            const k = (u - 0.46) / 0.10;
            jawOpenDeg = 40.0 + k * 2.0;
            headPitchDeg = 13.0 + Math.sin(k * Math.PI) * 1.5;
            upperJawDropDeg = 2.2 + k * 0.4;
            upperJawProtrude = 1.0;
            jawSlide = 0.0;
        } else if (u < 0.66) {
            // Fast terrifying dual-jaw clamp + head driving down into target
            const k = (u - 0.56) / 0.10;
            const snap = k * k;
            jawOpenDeg = 42.0 * (1.0 - snap) + 1.0 * snap;
            headPitchDeg = 13.0 * (1.0 - snap) - 2.8 * snap;
            upperJawDropDeg = 2.6 * (1.0 - snap);
            upperJawProtrude = 1.0 - snap;
            jawSlide = 0.0;
        } else if (u < 0.86) {
            // Predatory head-shake recoil tearing bite
            const k = (u - 0.66) / 0.20;
            const env = Math.sin(k * Math.PI);
            headShakeDeg = Math.sin(k * Math.PI * 3.0) * 6.5 * env;
            jawOpenDeg = 1.0 + 1.8 * Math.max(0.0, Math.sin(k * Math.PI * 2.0)) * (1.0 - k);
            headPitchDeg = -2.8 * (1.0 - ss(k));
        } else {
            const k = ss((u - 0.86) / 0.14);
            jawOpenDeg = 1.0 - k * 0.4;
            headPitchDeg = 0.0;
        }
    }

    return {
        Head: -Math.sin(phase + SWIM_PHASE_LAG.Head) * SWIM_AMPLITUDE_DEG.Head * ampScale + turnBias * 4.0 + headShakeDeg,
        Spine_0: Math.sin(phase - SWIM_PHASE_LAG.Spine_0) * SWIM_AMPLITUDE_DEG.Spine_0 * ampScale + turnBias * 3.5,
        Spine_1: Math.sin(phase - SWIM_PHASE_LAG.Spine_1) * SWIM_AMPLITUDE_DEG.Spine_1 * ampScale + turnBias * 4.5,
        Spine_2: Math.sin(phase - SWIM_PHASE_LAG.Spine_2) * SWIM_AMPLITUDE_DEG.Spine_2 * ampScale + turnBias * 5.0,
        Peduncle: Math.sin(phase - SWIM_PHASE_LAG.Peduncle) * SWIM_AMPLITUDE_DEG.Peduncle * ampScale,
        Tail: Math.sin(phase - SWIM_PHASE_LAG.Tail) * SWIM_AMPLITUDE_DEG.Tail * ampScale,
        jawOpenDeg: clamp(jawOpenDeg, 0.0, 42.0),
        headPitchDeg: clamp(headPitchDeg, -6.0, 16.0),
        upperJawDropDeg: clamp(upperJawDropDeg, 0.0, 10.0),
        upperJawProtrude: clamp(upperJawProtrude, 0.0, 1.0),
        jawSlide: clamp(jawSlide, 0.0, 0.06),
        pecRollDeg: Math.sin(phase * 0.5) * 4.5 + turnBias * 7.5
    };
}

/**
 * Applies smooth carangiform swimming rotations to a loaded shark.glb bone map.
 */
export function createSharkAnimator(modelEntity) {
    const bones = new Map();
    for (const name of SHARK_BONES) {
        const node = modelEntity.findByName(name);
        if (!node || !node.parent) continue;
        bones.set(name, {
            entity: node,
            parent: node.parent,
            qRest: node.getLocalRotation().clone(),
            pRest: node.getLocalPosition().clone()
        });
    }

    const qYaw = new Quat();
    const qPitch = new Quat();
    const qParentInv = new Quat();
    const qDeltaLocal = new Quat();
    const qDeltaPitch = new Quat();
    const qFinal = new Quat();
    const vUp = new Vec3(0, 1, 0);
    const vRight = new Vec3(1, 0, 0);
    const vFwd = new Vec3(0, 0, 1);
    const vTmpAxis = new Vec3();
    const vTmpAxis2 = new Vec3();
    const vShiftWorld = new Vec3();
    const vShiftLocal = new Vec3();
    const vOutPos = new Vec3();
    const vParentScale = new Vec3();
    const vModelScale = new Vec3();

    const applyWorldAxisAngle = (entry, axisWorld, angleDeg) => {
        if (!entry || Math.abs(angleDeg) < 1e-4) {
            if (entry) entry.entity.setLocalRotation(entry.qRest);
            return;
        }
        qParentInv.copy(entry.parent.getRotation()).invert();
        qParentInv.transformVector(axisWorld, vTmpAxis);
        qDeltaLocal.setFromAxisAngle(vTmpAxis, angleDeg);
        qFinal.copy(qDeltaLocal).mul(entry.qRest);
        entry.entity.setLocalRotation(qFinal);
    };

    const applyWorldTranslation = (entry, offsetWorld) => {
        if (!entry) return;
        if (offsetWorld.lengthSq() < 1e-8) {
            entry.entity.setLocalPosition(entry.pRest);
            return;
        }
        entry.parent.getWorldTransform().getScale(vParentScale);
        qParentInv.copy(entry.parent.getRotation()).invert();
        qParentInv.transformVector(offsetWorld, vShiftLocal);
        vShiftLocal.x /= Math.max(1e-4, Math.abs(vParentScale.x));
        vShiftLocal.y /= Math.max(1e-4, Math.abs(vParentScale.y));
        vShiftLocal.z /= Math.max(1e-4, Math.abs(vParentScale.z));
        vOutPos.copy(entry.pRest).add(vShiftLocal);
        entry.entity.setLocalPosition(vOutPos);
    };

    return {
        bones,
        update(timeSec, mode = 'swim', turnRate = 0, speedRatio = 1.0) {
            const ang = evalSharkBoneAngles(timeSec, mode, turnRate, speedRatio);
            const rootUp = modelEntity.up || vUp;
            for (const name of ['Spine_0', 'Spine_1', 'Spine_2', 'Peduncle', 'Tail']) {
                const entry = bones.get(name);
                if (!entry) continue;
                applyWorldAxisAngle(entry, rootUp, ang[name] || 0);
            }

            // Head combines lateral S-wave / shake yaw WITH organic upward lunge pitch!
            const head = bones.get('Head');
            if (head) {
                const headRight = head.parent.right || modelEntity.right || vRight;
                qParentInv.copy(head.parent.getRotation()).invert();
                qParentInv.transformVector(rootUp, vTmpAxis);
                qParentInv.transformVector(headRight, vTmpAxis2);
                qDeltaLocal.setFromAxisAngle(vTmpAxis, ang.Head || 0);
                qDeltaPitch.setFromAxisAngle(vTmpAxis2, -(ang.headPitchDeg || 0));
                qFinal.copy(qDeltaPitch).mul(qDeltaLocal).mul(head.qRest);
                head.entity.setLocalRotation(qFinal);
            }

            // Forward nose axis (+Z in glTF exported Y-up -> opposite PlayCanvas -Z entity.forward)
            const snoutDir = vFwd.copy(modelEntity.forward).mulScalar(-1);
            const headRightLive = (head?.entity?.right) || modelEntity.right || vRight;
            modelEntity.getWorldTransform().getScale(vModelScale);
            const sc = Math.max(1e-4, Math.abs(vModelScale.x));

            // UpperJaw cartilaginous palatoquadrate protrusion: rolls inner upper lip, scalloped gum ridge & blades
            // forward + downward beneath the lifted snout (now skinned directly into SharkBody's upper lip cuff!).
            const upperJaw = bones.get('UpperJaw');
            if (upperJaw) {
                applyWorldAxisAngle(upperJaw, headRightLive, +(ang.upperJawDropDeg || 0));
                const pr = ang.upperJawProtrude || 0;
                vShiftWorld.set(
                    (snoutDir.x * 0.032 - rootUp.x * 0.024) * pr * sc,
                    (snoutDir.y * 0.032 - rootUp.y * 0.024) * pr * sc,
                    (snoutDir.z * 0.032 - rootUp.z * 0.024) * pr * sc
                );
                applyWorldTranslation(upperJaw, vShiftWorld);
            }

            // Lower jaw drops downward AND slides slightly forward during peak lunge (zero stiff car-hood hinge!)
            const jaw = bones.get('Jaw');
            if (jaw) {
                const jawRight = jaw.parent.right || headRightLive;
                applyWorldAxisAngle(jaw, jawRight, ang.jawOpenDeg);
                const sl = ang.jawSlide || 0;
                vShiftWorld.set(snoutDir.x * sl * sc, snoutDir.y * sl * sc, snoutDir.z * sl * sc);
                applyWorldTranslation(jaw, vShiftWorld);
            }

            // Subtle hydrodynamic pectoral wing pitch/trim aligned with Head's forward axis
            const pecL = bones.get('Pec_L');
            const pecR = bones.get('Pec_R');
            if (pecL) applyWorldAxisAngle(pecL, pecL.parent.forward || modelEntity.forward || vUp, ang.pecRollDeg);
            if (pecR) applyWorldAxisAngle(pecR, pecR.parent.forward || modelEntity.forward || vUp, ang.pecRollDeg);
            return ang;
        },
        reset() {
            for (const entry of bones.values()) {
                entry.entity.setLocalRotation(entry.qRest);
                entry.entity.setLocalPosition(entry.pRest);
            }
        }
    };
}

function loadSharkContainer(app, url) {
    return new Promise((resolve, reject) => {
        const asset = new Asset('reef-great-white-shark', 'container', getCachedAssetFile(url));
        asset.once('load', () => resolve(asset.resource));
        asset.once('error', (err) => reject(new Error(`Failed to load ${url}: ${err}`)));
        app.assets.add(asset);
        app.assets.load(asset);
    });
}

function polishSharkMaterials(rootEntity) {
    const renders = rootEntity.findComponents('render');
    for (const r of renders) {
        for (const mi of r.meshInstances) {
            mi.cull = false;
            const mat = mi.material;
            if (!mat) continue;
            // Preserve the 2K baked PBR albedo/normal/AO maps verbatim (no vertex-color override!).
            mat.diffuseVertexColor = false;
            mat.useMetalness = true;
            mat.metalness = 0.04;
            mat.gloss = 0.56;
            mat.update();
        }
    }
}

function attachSharkAnimations(modelEntity, container) {
    const tracks = (container.animations || []).map((a) => a?.resource).filter((t) => t?.name);
    if (tracks.length === 0) return null;
    modelEntity.addComponent('anim', { activate: true });
    const states = [{ name: 'START', speed: 1 }];
    tracks.forEach((tr, idx) => {
        states.push({ name: tr.name, speed: 1, loop: true, defaultState: tr.name === 'swimming' || idx === 0 });
    });
    const startState = tracks.some((t) => t.name === 'swimming') ? 'swimming' : tracks[0].name;
    modelEntity.anim.loadStateGraph(new AnimStateGraph({
        layers: [{
            name: 'Base',
            states,
            transitions: [{ from: 'START', to: startState }]
        }],
        parameters: {}
    }));
    for (const tr of tracks) {
        modelEntity.anim.baseLayer.assignAnimation(tr.name, tr);
    }
    modelEntity.anim.playing = true;
    return modelEntity.anim;
}

/**
 * Pure predator target evaluator (exported for unit tests).
 * Triggers whenever the player enters the ocean (swimming, diving, or riding jetski), regardless of distance!
 */
export function evalSharkThreatMode({ isRiding = false, isSwimming = false, isDiving = false, distToPlayer = Infinity, recoilTimer = 0 }) {
    const inOcean = Boolean(isRiding || isSwimming || isDiving);
    if (!inOcean) {
        return { mode: 'patrol', hunting: false, attacking: false, speed: 6.4 };
    }
    if (recoilTimer > 0) {
        return { mode: 'recoil', hunting: true, attacking: false, speed: 11.2 };
    }
    if (distToPlayer <= 16.0) {
        return { mode: 'attack', hunting: true, attacking: true, speed: 13.0 };
    }
    // High intercept speed from afar so the shark rushes in quickly when you drop into the sea!
    const interceptSpeed = distToPlayer > 50.0 ? 15.5 : 11.5;
    return { mode: 'hunt', hunting: true, attacking: false, speed: interceptSpeed };
}

export function createShark(app, options = {}) {
    const homeX = options.x ?? DEFAULT_SHARK_HOME[0];
    const homeZ = options.z ?? DEFAULT_SHARK_HOME[1];
    const rockVolumes = Array.isArray(options.rockVolumes) ? options.rockVolumes : [];

    const root = new Entity('ReefGreatWhiteShark');
    const initPose = evalSharkPatrolPose(0, homeX, homeZ);
    root.setPosition(initPose.x, initPose.y, initPose.z);
    root.setLocalScale(SHARK_SCALE, SHARK_SCALE, SHARK_SCALE);
    app.root.addChild(root);

    let animComp = null;
    let activeClip = 'swimming';
    let modelEntity = null;
    let loaded = false;

    let curX = initPose.x;
    let curY = initPose.y;
    let curZ = initPose.z;
    let curYaw = initPose.yawRad;
    let curPitch = initPose.pitchDeg;
    let curRoll = 0.0;
    let curTime = 0.0;
    let surfacePass = initPose.isSurfacePass;
    let hunting = false;
    let attacking = false;
    let biteCooldown = 0.0;
    let recoilTimer = 0.0;
    let recoilSide = 1.0;

    loadSharkContainer(app, SHARK_MODEL_URL)
        .then((container) => {
            modelEntity = container.instantiateRenderEntity({
                castShadows: false,
                receiveShadows: true
            });
            polishSharkMaterials(modelEntity);
            // Center vertical spine at shark root (native mesh spans -0.64m..+5.38m after RootNode 0.01 scale)
            modelEntity.setLocalPosition(0, -2.0, 0);
            root.addChild(modelEntity);
            animComp = attachSharkAnimations(modelEntity, container);
            loaded = true;
        })
        .catch((err) => {
            console.error('[shark] Failed to load shark.glb:', err);
        });

    const steerAwayFromRocks = (tx, tz, ty) => {
        let rx = 0;
        let rz = 0;
        for (let i = 0; i < rockVolumes.length; i++) {
            const v = rockVolumes[i];
            if (!v || ty > (v.maxY ?? 20) + 1.5 || ty < (v.minY ?? -80) - 2.0) continue;
            const dx = tx - v.cx;
            const dz = tz - v.cz;
            const minSafe = (v.rMax ?? 10) + 9.5;
            const dist = Math.hypot(dx, dz);
            if (dist < minSafe && dist > 1e-3) {
                const push = ((minSafe - dist) / minSafe) * 26.0;
                rx += (dx / dist) * push;
                rz += (dz / dist) * push;
            }
        }
        return [tx + rx, tz + rz];
    };

    const obsOut = [];
    const getObstaclesNear = (px, pz) => {
        obsOut.length = 0;
        if (!loaded) return obsOut;
        const d = Math.hypot(px - curX, pz - curZ);
        if (d > 10.0) return obsOut;
        obsOut.push({
            x: curX,
            z: curZ,
            r: 1.55,
            minY: curY - 1.1,
            maxY: curY + 1.85
        });
        return obsOut;
    };

    const resetToHome = () => {
        const pose = evalSharkPatrolPose(curTime, homeX, homeZ);
        curX = pose.x;
        curY = pose.y;
        curZ = pose.z;
        curYaw = pose.yawRad;
        curPitch = pose.pitchDeg;
        curRoll = 0.0;
        surfacePass = pose.isSurfacePass;
        hunting = false;
        attacking = false;
        biteCooldown = 0.0;
        recoilTimer = 0.0;
        root.setPosition(curX, curY, curZ);
        root.setEulerAngles(curPitch, (curYaw * 180.0) / Math.PI, curRoll);
        if (animComp?.baseLayer && activeClip !== 'swimming') {
            animComp.baseLayer.transition('swimming', 0.2);
            activeClip = 'swimming';
        }
    };

    return {
        entity: root,
        get isLoaded() { return loaded; },
        get currentPosition() { return [curX, curY, curZ]; },
        get currentYaw() { return curYaw; },
        get isSurfacePass() { return surfacePass; },
        get isHunting() { return hunting; },
        get isAttacking() { return attacking; },
        resetToHome,
        getObstaclesNear,
        update(dt, timeSec, player = null, jetski = null, onBite = null) {
            if (dt <= 0 && loaded) {
                return;
            }
            curTime = typeof timeSec === 'number' ? timeSec : (curTime + dt);
            biteCooldown = Math.max(0.0, biteCooldown - dt);
            recoilTimer = Math.max(0.0, recoilTimer - dt);
            const patrol = evalSharkPatrolPose(curTime, homeX, homeZ);

            // As soon as player jumps into the sea (swimming/diving) OR rides jetski on water, shark locks on from afar!
            let targetX = patrol.x;
            let targetY = patrol.y;
            let targetZ = patrol.z;
            const isRiding = Boolean(player?.isRiding && jetski?.state);
            const isSwimming = Boolean(player?.state?.isSwimming);
            const isDiving = Boolean(player?.state?.isDiving);
            const focus = isRiding ? jetski.state : player?.state;
            const dist3D = focus
                ? Math.hypot(curX - focus.x, (curY - (focus.y ?? -1.0)) * 0.85, curZ - focus.z)
                : Infinity;
            const threat = evalSharkThreatMode({ isRiding, isSwimming, isDiving, distToPlayer: dist3D, recoilTimer });
            hunting = threat.hunting;
            attacking = threat.attacking;

            if (hunting && focus) {
                const focusY = focus.y ?? -1.2;
                if (threat.mode === 'recoil') {
                    // Brief banking sweep past victim after landing a bite before circling back!
                    const sideYaw = curYaw + recoilSide * 1.15;
                    targetX = focus.x + Math.sin(sideYaw) * 18.0;
                    targetZ = focus.z + Math.cos(sideYaw) * 18.0;
                    targetY = Math.min(-1.05, Math.max(sampleCoastHeight(targetX, targetZ) + 2.2, focusY - 0.8));
                } else {
                    targetX = focus.x;
                    targetZ = focus.z;
                    targetY = Math.min(-0.98, Math.max(sampleCoastHeight(targetX, targetZ) + 1.9, focusY - (isRiding ? 0.35 : 0.15)));
                }

                // Trigger bite damage when jaws reach the swimmer or jetski rider!
                const hitRadius = isRiding ? 5.2 : 4.2;
                if (threat.mode !== 'recoil' && biteCooldown <= 0.0 && dist3D <= hitRadius) {
                    biteCooldown = 2.6;
                    recoilTimer = 1.65;
                    recoilSide = -recoilSide;
                    attacking = true;
                    if (typeof onBite === 'function') {
                        onBite({ isRiding, x: curX, y: curY, z: curZ });
                    }
                }
            }

            [targetX, targetZ] = steerAwayFromRocks(targetX, targetZ, targetY);
            const groundHere = sampleCoastHeight(targetX, targetZ);
            const minTargetClear = hunting ? 1.8 : 3.6;
            targetY = Math.max(groundHere + minTargetClear, Math.min(-0.95, targetY));

            const toX = targetX - curX;
            const toZ = targetZ - curZ;
            const distToTarget = Math.hypot(toX, toZ);
            const cruiseSpeed = threat.speed;

            let desiredYaw = curYaw;
            if (distToTarget > 0.8) {
                desiredYaw = Math.atan2(toX, toZ);
            }
            const yawErr = normalizeAngle(desiredYaw - curYaw);
            const maxTurn = (hunting ? 2.15 : 1.15) * dt;
            const yawStep = clamp(yawErr, -maxTurn, maxTurn);
            curYaw = normalizeAngle(curYaw + yawStep);
            const turnRate = dt > 1e-4 ? yawStep / dt : 0;

            const moveDist = Math.min(cruiseSpeed * dt, Math.max(0.0, distToTarget));
            curX += Math.sin(curYaw) * (distToTarget > 0.4 ? cruiseSpeed * dt : moveDist);
            curZ += Math.cos(curYaw) * (distToTarget > 0.4 ? cruiseSpeed * dt : moveDist);

            // Hard floor guard above seabed (shallow enough to chase swimmers right to waist depth, never beaching!)
            const minSafeY = sampleCoastHeight(curX, curZ) + (hunting ? 1.6 : 3.3);
            const desiredY = Math.max(minSafeY, targetY);
            const prevY = curY;
            curY += (desiredY - curY) * (1.0 - Math.exp(-(hunting ? 2.6 : 1.6) * dt));
            surfacePass = curY >= -1.72;

            const vy = dt > 1e-4 ? (curY - prevY) / dt : 0;
            const desiredPitch = clamp(-vy * 4.8, -20.0, 20.0);
            curPitch += (desiredPitch - curPitch) * (1.0 - Math.exp(-3.0 * dt));

            const desiredRoll = clamp(-turnRate * 16.0, -24.0, 24.0);
            curRoll += (desiredRoll - curRoll) * (1.0 - Math.exp(-3.5 * dt));

            root.setPosition(curX, curY, curZ);
            root.setEulerAngles(curPitch, (curYaw * 180.0) / Math.PI, curRoll);

            if (animComp?.baseLayer && loaded) {
                const desiredClip = attacking ? 'bite' : 'swimming';
                if (desiredClip !== activeClip) {
                    animComp.baseLayer.transition(desiredClip, 0.22);
                    activeClip = desiredClip;
                }
                animComp.speed = attacking ? 1.05 : Math.max(0.80, Math.min(1.85, cruiseSpeed / 6.4));
            }
        },
        destroy() {
            root.destroy();
        }
    };
}
