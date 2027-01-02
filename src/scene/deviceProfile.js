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
    return {
        isMobile,
        label: isMobile ? 'Mobile/iPad (Ultra)' : 'Desktop',
        fftSize: 512,
        maxPixelRatio: Math.min(devicePixelRatio || 1, 3),
        msaaSamples: 4,
        bloomEnabled: true,
        antialias: true,
        preserveDrawingBuffer: !isMobile,
        oceanRadialSegments: 180,
        oceanRings: 150,
        shadowResolution: 4096
    };
}
