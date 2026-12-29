/**
 * Pure deterministic layout generator for the minimalist sandbar cay:
 *   - Only a sparse poetic cluster of swaying coconut palms on one dune shoulder
 *   - Zero jungle canopy trees, zero shrubs, zero grass
 */

function createRng(seed = 202612) {
    let s = seed >>> 0;
    return () => {
        s = (s + 0x6d2b79f5) >>> 0;
        let t = Math.imul(s ^ (s >>> 15), 1 | s);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

export function buildVegetationLayout(sampleHeight, _sampleNormal, seed = 202612) {
    const rng = createRng(seed);
    // 4 carefully spaced asymmetric hero coconut palms on one gentle dune shoulder.
    const anchors = [
        { x: -148, z: 108, h: 12.6, bend: 3.8, yaw: -1.38 },
        { x: -136, z: 98, h: 9.8, bend: 2.8, yaw: -1.92 },
        { x: -129, z: 112, h: 13.8, bend: 3.1, yaw: -1.04 },
        { x: -158, z: 117, h: 8.6, bend: 2.5, yaw: -2.18 }
    ];

    const palms = [];
    for (const a of anchors) {
        const y = sampleHeight(a.x, a.z);
        if (y < 1.8) continue;
        palms.push({
            x: a.x,
            y: y - 0.22,
            z: a.z,
            height: a.h,
            bend: a.bend,
            leanYaw: a.yaw,
            radius: 0.29 + rng() * 0.05,
            fronds: 18,
            phase: rng() * Math.PI * 2,
            tint: 0.90 + rng() * 0.16
        });
    }

    return { palms, trees: [], shrubs: [], grass: [] };
}

/** Exact centerline & nominal radius of a palm trunk at normalized height t ∈ [0, 1]. */
export function samplePalmTrunkPoint(p, t) {
    const dirX = Math.cos(p.leanYaw);
    const dirZ = Math.sin(p.leanYaw);
    const sideX = -dirZ;
    const sideZ = dirX;
    const forward = p.bend * (Math.pow(t, 1.32) - 0.20 * Math.pow(t, 3.0));
    const swaySide = Math.sin(t * Math.PI * 1.15 + p.phase) * 0.28;
    const flare = Math.exp(-t * 9.2) * 1.28;
    const radius = p.radius * (1.06 - 0.56 * t + flare);
    return {
        x: p.x + dirX * forward + sideX * swaySide,
        y: p.y + p.height * t,
        z: p.z + dirZ * forward + sideZ * swaySide,
        radius
    };
}

/** Builds stacked cylinder colliders hugging each leaning palm trunk from buried roots up past jump height. */
export function buildPalmColliders(palms) {
    const slices = [
        [0.00, 0.07],
        [0.06, 0.14],
        [0.13, 0.23],
        [0.22, 0.34]
    ];
    const colliders = [];
    for (const p of palms) {
        for (let s = 0; s < slices.length; s++) {
            const [t0, t1] = slices[s];
            const mid = samplePalmTrunkPoint(p, (t0 + t1) * 0.5);
            const low = samplePalmTrunkPoint(p, t0);
            const high = samplePalmTrunkPoint(p, t1);
            // Slightly snug (0.90) so Yenai's chest/hands meet the bark naturally without an invisible force field.
            colliders.push({
                x: mid.x,
                z: mid.z,
                r: Math.max(0.24, ((low.radius + mid.radius) * 0.5) * 0.90),
                minY: s === 0 ? p.y - 0.65 : low.y - 0.08,
                maxY: high.y + 0.08,
                noTopStand: true
            });
        }
    }
    return colliders;
}
