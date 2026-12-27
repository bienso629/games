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
