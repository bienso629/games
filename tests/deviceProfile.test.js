import test from 'node:test';
import assert from 'node:assert/strict';
import { isTouchTabletOrMobile, createPerformanceProfile } from '../src/scene/deviceProfile.js';

test('isTouchTabletOrMobile detects classic iPad, iPadOS desktop UA spoof, and leaves desktop false', () => {
    assert.equal(isTouchTabletOrMobile({ userAgent: 'Mozilla/5.0 (iPad; CPU OS 12_5 like Mac OS X)', platform: 'iPad', maxTouchPoints: 5 }), true);
    assert.equal(isTouchTabletOrMobile({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15', platform: 'MacIntel', maxTouchPoints: 5 }), true);
    assert.equal(isTouchTabletOrMobile({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15', platform: 'MacIntel', maxTouchPoints: 0 }), false);
    assert.equal(isTouchTabletOrMobile({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/130.0', platform: 'Linux x86_64', maxTouchPoints: 0 }), false);
});

test('createPerformanceProfile uses max-sharpness Ultra defaults on both iPad and desktop', () => {
    const ipad = createPerformanceProfile({
        nav: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 5 },
        devicePixelRatio: 2
    });
    assert.equal(ipad.isMobile, true);
    assert.equal(ipad.fftSize, 512);
    assert.equal(ipad.maxPixelRatio, 2);
    assert.equal(ipad.msaaSamples, 4);
    assert.equal(ipad.bloomEnabled, true);
    assert.equal(ipad.antialias, true);
    assert.equal(ipad.preserveDrawingBuffer, false);
    assert.equal(ipad.shadowResolution, 4096);
    assert.equal(ipad.oceanRadialSegments, 180);
    assert.equal(ipad.oceanRings, 150);

    const desktop = createPerformanceProfile({
        nav: { userAgent: 'Mozilla/5.0 (X11; Linux x86_64)', platform: 'Linux x86_64', maxTouchPoints: 0 },
        devicePixelRatio: 2
    });
    assert.equal(desktop.isMobile, false);
    assert.equal(desktop.fftSize, 512);
    assert.equal(desktop.maxPixelRatio, 2);
    assert.equal(desktop.msaaSamples, 4);
    assert.equal(desktop.bloomEnabled, true);
    assert.equal(desktop.preserveDrawingBuffer, true);
    assert.equal(desktop.shadowResolution, 4096);
});
