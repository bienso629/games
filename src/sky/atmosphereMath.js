/**
 * Physical Earth atmosphere constants and analytical helpers based on
 * Bruneton & Neyret (2008), "Precomputed Atmospheric Scattering",
 * and Hillaire (2020), "A Scalable and Production Ready Sky and Atmosphere Rendering Technique".
 */

export const ATMO = Object.freeze({
    groundRadius: 6360000.0,
    topRadius: 6420000.0,
    rayleighScaleHeight: 8000.0,
    mieScaleHeight: 1200.0,
    rayleighScat: Object.freeze([5.802e-6, 13.558e-6, 33.1e-6]),
    mieScatBase: 3.996e-6,
    mieAbsBase: 4.40e-6,
    mieG: 0.8,
    ozoneAbs: Object.freeze([0.650e-6, 1.881e-6, 0.085e-6]),
    groundAlbedo: Object.freeze([0.08, 0.14, 0.22])
});

export function sunDirectionFromAngles(elevationDeg, azimuthDeg) {
    const el = (elevationDeg * Math.PI) / 180.0;
    const az = (azimuthDeg * Math.PI) / 180.0;
    const cosEl = Math.cos(el);
    return [
        cosEl * Math.cos(az),
        Math.sin(el),
        cosEl * Math.sin(az)
    ];
}

/** Distance from altitude `r` (from Earth center) along zenith cosine `mu` to sphere `radius`. */
export function raySphereDistance(r, mu, radius) {
    const disc = r * r * (mu * mu - 1.0) + radius * radius;
    return Math.max(0.0, -r * mu + Math.sqrt(Math.max(0.0, disc)));
}

export function ozoneDensity(altitudeMeters) {
    return Math.max(0.0, 1.0 - Math.abs(altitudeMeters - 25000.0) / 15000.0);
}

/**
 * Integrates RGB optical depth along a ray from sea-level altitude up to the top of the atmosphere.
 */
export function computeOpticalDepthToTop(altitudeMeters, mu, haze = 1.0, steps = 48) {
    const r0 = ATMO.groundRadius + Math.max(0.0, altitudeMeters);
    const maxDist = raySphereDistance(r0, mu, ATMO.topRadius);
    const dx = maxDist / steps;
    const mieExt = (ATMO.mieScatBase + ATMO.mieAbsBase) * Math.max(0.15, haze);

    let tauR = 0.0;
    let tauG = 0.0;
    let tauB = 0.0;

    for (let i = 0; i < steps; i++) {
        const d = (i + 0.5) * dx;
        const r = Math.sqrt(d * d + 2.0 * r0 * mu * d + r0 * r0);
        const h = Math.max(0.0, r - ATMO.groundRadius);
        const dRayleigh = Math.exp(-h / ATMO.rayleighScaleHeight);
        const dMie = Math.exp(-h / ATMO.mieScaleHeight);
        const dOzone = ozoneDensity(h);

        tauR += (ATMO.rayleighScat[0] * dRayleigh + mieExt * dMie + ATMO.ozoneAbs[0] * dOzone) * dx;
        tauG += (ATMO.rayleighScat[1] * dRayleigh + mieExt * dMie + ATMO.ozoneAbs[1] * dOzone) * dx;
        tauB += (ATMO.rayleighScat[2] * dRayleigh + mieExt * dMie + ATMO.ozoneAbs[2] * dOzone) * dx;
    }

    return [tauR, tauG, tauB];
}

/**
 * Returns transmitted solar color (linear RGB, normalized luminance peak) and relative intensity
 * for PlayCanvas directional light synchronization.
 */
export function computeSunLighting(elevationDeg, haze = 1.0) {
    const dir = sunDirectionFromAngles(elevationDeg, 0);
    const mu = dir[1];
    if (mu <= -0.14) {
        return { color: [0.22, 0.30, 0.52], intensity: 0.05 };
    }

    const clampedMu = Math.max(mu, -0.02);
    const tau = computeOpticalDepthToTop(2.0, clampedMu, haze, 48);
    const tr = [Math.exp(-tau[0]), Math.exp(-tau[1]), Math.exp(-tau[2])];

    // Fade smoothly below the geometric horizon (civil twilight glow).
    const horizonFade = Math.max(0.0, Math.min(1.0, (mu + 0.06) / 0.14));
    const smoothFade = horizonFade * horizonFade * (3.0 - 2.0 * horizonFade);

    const maxCh = Math.max(tr[0], tr[1], tr[2], 1e-4);
    const color = [tr[0] / maxCh, tr[1] / maxCh, tr[2] / maxCh];
    const intensity = (0.12 + 3.25 * maxCh) * smoothFade;
    return { color, intensity };
}
