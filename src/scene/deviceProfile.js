/**
 * Detects touch tablets/mobile devices (including iPadOS 13+ desktop UA spoofing)
 * and integrated/software GPUs so iPads and computers without a discrete GPU default
 * to a balanced Medium graphics profile while discrete GPUs keep Ultra.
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

/**
 * Reads the WebGL unmasked GPU renderer string safely (falls back to gl.RENDERER).
 */
export function getGpuRendererString(device) {
    const gl = device?.gl;
    if (!gl || typeof gl.getParameter !== 'function') return '';
    try {
        const ext = typeof gl.getExtension === 'function'
            ? gl.getExtension('WEBGL_debug_renderer_info')
            : null;
        if (ext && ext.UNMASKED_RENDERER_WEBGL) {
            const unmasked = gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
            if (unmasked) return String(unmasked);
        }
        return String(gl.getParameter(gl.RENDERER) || '');
    } catch {
        return '';
    }
}

/**
 * Returns true for software renderers and integrated GPUs (no dedicated graphics card).
 */
export function isIntegratedOrSoftwareGpu(renderer = '') {
    const r = String(renderer || '').toLowerCase();
    if (!r) return false;

    // Software fallback renderers
    if (/swiftshader|llvmpipe|softpipe|basic render driver|software/i.test(r)) return true;

    // Known dedicated/discrete GPUs (keep Ultra)
    if (/\b(nvidia|geforce|rtx|gtx|quadro|tesla|titan)\b/i.test(r)) return false;
    if (/\bintel\b.*\barc(?:\(tm\)|™|\s)+[ab]\d{3}/i.test(r)) return false;
    if (/\b(radeon\s+rx\b|radeon\s+pro\b|radeon\s+r[579]\b|firepro|vega\s*(56|64)|radeon\s+vii)\b/i.test(r)) return false;

    // Integrated GPUs / Apple SoC GPUs
    if (/\bintel\b/i.test(r) && /\b(hd|uhd|iris|xe|gma|graphics)\b/i.test(r)) return true;
    if (/\b(amd|ati|radeon)\b/i.test(r) && /\b(graphics|vega\s*(3|6|7|8|9|10|11)\b|610m|660m|680m|740m|760m|780m|880m|890m|r[234]\b)/i.test(r)) return true;
    if (/\b(apple gpu|apple m\d|adreno|mali|powervr|imgtec|videocore)\b/i.test(r)) return true;

    return false;
}

export function createPerformanceProfile({
    nav = (typeof navigator !== 'undefined' ? navigator : null),
    devicePixelRatio = (typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1),
    gpuRenderer = ''
} = {}) {
    const isMobile = isTouchTabletOrMobile(nav);
    const hasNoDiscreteGpu = isIntegratedOrSoftwareGpu(gpuRenderer);
    const useMedium = isMobile || hasNoDiscreteGpu;
    const dpr = devicePixelRatio || 1;

    if (useMedium) {
        return {
            tier: 'medium',
            isMobile,
            hasNoDiscreteGpu,
            gpuRenderer: String(gpuRenderer || ''),
            label: isMobile ? 'iPad/Mobile (Medium)' : 'Integrated GPU (Medium)',
            fftSize: 256,
            maxPixelRatio: Math.min(dpr, 1.5),
            msaaSamples: 2,
            bloomEnabled: false,
            antialias: true,
            preserveDrawingBuffer: !isMobile,
            oceanRadialSegments: 144,
            oceanRings: 120,
            shadowResolution: 2048
        };
    }

    return {
        tier: 'ultra',
        isMobile: false,
        hasNoDiscreteGpu: false,
        gpuRenderer: String(gpuRenderer || ''),
        label: 'Discrete GPU (Ultra)',
        fftSize: 512,
        maxPixelRatio: Math.min(dpr, 3),
        msaaSamples: 4,
        bloomEnabled: true,
        antialias: true,
        preserveDrawingBuffer: true,
        oceanRadialSegments: 180,
        oceanRings: 150,
        shadowResolution: 4096
    };
}
