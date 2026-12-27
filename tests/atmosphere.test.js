import test from 'node:test';
import assert from 'node:assert/strict';
import {
    ATMO,
    sunDirectionFromAngles,
    raySphereDistance,
    computeOpticalDepthToTop,
    computeSunLighting
} from '../src/sky/atmosphereMath.js';

test('sunDirectionFromAngles produces unit vector matching elevation/azimuth', () => {
    const d = sunDirectionFromAngles(30, -45);
    const len = Math.hypot(d[0], d[1], d[2]);
    assert.ok(Math.abs(len - 1.0) < 1e-12);
    assert.ok(Math.abs(d[1] - 0.5) < 1e-12);
});

test('raySphereDistance gives atmosphere thickness straight up', () => {
    const thickness = raySphereDistance(ATMO.groundRadius, 1.0, ATMO.topRadius);
    assert.ok(Math.abs(thickness - (ATMO.topRadius - ATMO.groundRadius)) < 1e-6);
});

test('optical depth increases toward horizon and scatters blue stronger than red', () => {
    const zenith = computeOpticalDepthToTop(0, 1.0, 1.0);
    const horizon = computeOpticalDepthToTop(0, 0.05, 1.0);
    assert.ok(horizon[0] > zenith[0]);
    assert.ok(horizon[2] > zenith[2]);
    // Rayleigh scattering makes blue optical depth significantly larger than red
    assert.ok(zenith[2] > zenith[0] * 1.5);
});

test('sun lighting shifts warmer from noon to golden hour and dims after sunset', () => {
    const noon = computeSunLighting(60, 1.0);
    const sunset = computeSunLighting(2.5, 1.2);
    const night = computeSunLighting(-15, 1.0);

    assert.ok(noon.intensity > sunset.intensity);
    assert.ok(sunset.intensity > night.intensity);
    const noonRedBlueRatio = noon.color[0] / noon.color[2];
    const sunsetRedBlueRatio = sunset.color[0] / sunset.color[2];
    assert.ok(sunsetRedBlueRatio > noonRedBlueRatio * 1.5);
});
