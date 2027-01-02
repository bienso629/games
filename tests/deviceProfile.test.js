import test from 'node:test';
import assert from 'node:assert/strict';
import {
    isTouchTabletOrMobile,
    isIntegratedOrSoftwareGpu,
    createPerformanceProfile
} from '../src/scene/deviceProfile.js';

test('isTouchTabletOrMobile detects classic iPad, iPadOS desktop UA spoof, and leaves desktop false', () => {
    assert.equal(isTouchTabletOrMobile({ userAgent: 'Mozilla/5.0 (iPad; CPU OS 12_5 like Mac OS X)', platform: 'iPad', maxTouchPoints: 5 }), true);
    assert.equal(isTouchTabletOrMobile({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15', platform: 'MacIntel', maxTouchPoints: 5 }), true);
    assert.equal(isTouchTabletOrMobile({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15', platform: 'MacIntel', maxTouchPoints: 0 }), false);
    assert.equal(isTouchTabletOrMobile({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/130.0', platform: 'Linux x86_64', maxTouchPoints: 0 }), false);
});

test('isIntegratedOrSoftwareGpu distinguishes integrated/software GPUs from discrete cards', () => {
    assert.equal(isIntegratedOrSoftwareGpu('ANGLE (NVIDIA, NVIDIA GeForce GTX 1070 Direct3D11 vs_5_0 ps_5_0)'), false);
    assert.equal(isIntegratedOrSoftwareGpu('ANGLE (AMD, AMD Radeon RX 6700 XT)'), false);
    assert.equal(isIntegratedOrSoftwareGpu('ANGLE (Intel, Intel(R) Arc(TM) A770 Graphics)'), false);

    assert.equal(isIntegratedOrSoftwareGpu('ANGLE (Intel, Intel(R) UHD Graphics 630)'), true);
    assert.equal(isIntegratedOrSoftwareGpu('ANGLE (Intel, Intel(R) Iris(R) Xe Graphics)'), true);
    assert.equal(isIntegratedOrSoftwareGpu('ANGLE (AMD, AMD Radeon(TM) Graphics)'), true);
    assert.equal(isIntegratedOrSoftwareGpu('ANGLE (AMD, AMD Radeon 780M)'), true);
    assert.equal(isIntegratedOrSoftwareGpu('Apple GPU'), true);
    assert.equal(isIntegratedOrSoftwareGpu('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))'), true);
    assert.equal(isIntegratedOrSoftwareGpu(''), false);
});

test('createPerformanceProfile assigns Medium to iPad and integrated GPUs, Ultra to discrete GPUs', () => {
    const ipad = createPerformanceProfile({
        nav: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 5 },
        devicePixelRatio: 2,
        gpuRenderer: 'Apple GPU'
    });
    assert.equal(ipad.tier, 'medium');
    assert.equal(ipad.fftSize, 256);
    assert.equal(ipad.maxPixelRatio, 1.5);
    assert.equal(ipad.msaaSamples, 2);
    assert.equal(ipad.bloomEnabled, false);
    assert.equal(ipad.antialias, true);
    assert.equal(ipad.preserveDrawingBuffer, false);
    assert.equal(ipad.shadowResolution, 2048);
    assert.equal(ipad.oceanRadialSegments, 144);
    assert.equal(ipad.oceanRings, 120);

    const integratedPc = createPerformanceProfile({
        nav: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', platform: 'Win32', maxTouchPoints: 0 },
        devicePixelRatio: 2,
        gpuRenderer: 'ANGLE (Intel, Intel(R) UHD Graphics 620)'
    });
    assert.equal(integratedPc.tier, 'medium');
    assert.equal(integratedPc.fftSize, 256);
    assert.equal(integratedPc.maxPixelRatio, 1.5);
    assert.equal(integratedPc.shadowResolution, 2048);

    const discretePc = createPerformanceProfile({
        nav: { userAgent: 'Mozilla/5.0 (X11; Linux x86_64)', platform: 'Linux x86_64', maxTouchPoints: 0 },
        devicePixelRatio: 2,
        gpuRenderer: 'ANGLE (NVIDIA, NVIDIA GeForce GTX 1070)'
    });
    assert.equal(discretePc.tier, 'ultra');
    assert.equal(discretePc.fftSize, 512);
    assert.equal(discretePc.maxPixelRatio, 2);
    assert.equal(discretePc.msaaSamples, 4);
    assert.equal(discretePc.bloomEnabled, true);
    assert.equal(discretePc.shadowResolution, 4096);
});
