/**
 * Detects touch tablets / mobile devices (including iPadOS 13+ Safari spoofing Macintosh UA)
 * and computes a GPU/RAM-friendly rendering profile so older iPads (e.g. 2018 A10 Fusion)
 * maintain smooth frame rates without degrading desktop defaults.
 */

export function isTouchTabletOrMobile(nav = (typeof navigator !== 'undefined' ? navigator : null)) {
    if (!nav) return false;
    const ua = String(nav.userAgent || '');
    const platform = String(nav.platform || '');
    const maxTouch = Number(nav.maxTouchPoints || 0);
    if (/iPad|iPhone|iPod|Android|Mobile/i.test(ua)) return true;
    // iPadOS 13+ reports desktop "Macintosh" UA alongside multi-touch pointer capability.
    if ((/Macintosh/i.test(ua) || /MacIntel/i.test(platform)) && maxTouch > 1) return true;
    return false;
}

export function createPerformanceProfile({
    nav = (typeof navigator !== 'undefined' ? navigator : null),
    devicePixelRatio = (typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1)
} = {}) {
    const isMobile = isTouchTabletOrMobile(nav);
    if (isMobile) {
        return {
            isMobile: true,
            label: 'Mobile/iPad',
            fftSize: 128,
            maxPixelRatio: 1.0,
            msaaSamples: 1,
            bloomEnabled: false,
            antialias: false,
            preserveDrawingBuffer: false,
            oceanRadialSegments: 108,
            oceanRings: 96,
            shadowResolution: 1024
        };
    }
    return {
        isMobile: false,
        label: 'Desktop',
        fftSize: 512,
        maxPixelRatio: Math.min(devicePixelRatio || 1, 3),
        msaaSamples: 4,
        bloomEnabled: true,
        antialias: true,
        preserveDrawingBuffer: true,
        oceanRadialSegments: 180,
        oceanRings: 150,
        shadowResolution: 4096
    };
}
