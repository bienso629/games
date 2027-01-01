/**
 * Persistent Cache API + Service Worker preloader for Clean Ocean models and textures.
 * Tracks exact byte progress across network misses and serves instant local hits on return visits.
 */

export const ASSET_CACHE_NAME = 'clean-ocean-assets-v1';
export const HASH_STORAGE_KEY = 'clean-ocean-asset-hashes-v1';

// Core assets downloaded in parallel before dismissing the loading screen.
export const STARTUP_ASSETS = [
    { url: './assets/textures/coast_sand_01/coast_sand_01_diffuse_2k.jpg', group: 'Địa hình' },
    { url: './assets/textures/coast_sand_01/coast_sand_01_nor_gl_2k.jpg', group: 'Địa hình' },
    { url: './assets/textures/coast_land_rocks_01/coast_land_rocks_01_diffuse_2k.jpg', group: 'Địa hình' },
    { url: './assets/textures/coast_land_rocks_01/coast_land_rocks_01_nor_gl_2k.jpg', group: 'Địa hình' },
    { url: './assets/textures/rock_face_03/rock_face_03_diffuse_2k.jpg', group: 'Địa hình' },
    { url: './assets/textures/rock_face_03/rock_face_03_nor_gl_2k.jpg', group: 'Địa hình' },
    { url: './assets/textures/rock_face_03/rock_face_03_arm_2k.jpg', group: 'Địa hình' },
    { url: './assets/models/boulder_01.glb', group: 'Đá ngầm' },
    { url: './assets/models/sand_rocks_small_01.glb', group: 'Đá ngầm' },
    { url: './assets/models/rock_09.glb', group: 'Đá ngầm' },
    { url: './assets/models/yenai.glb', group: 'Nhân vật' },
    { url: './assets/models/jetski.glb', group: 'Jetski' }
];

const preloadedUrls = new Map();

/**
 * Strips leading `./`, `/` and query strings so `?v=2` aliases share one cache entry.
 */
export function normalizeAssetKey(url = '') {
    const clean = String(url).split('?')[0].split('#')[0];
    const idx = clean.indexOf('assets/');
    if (idx >= 0) return clean.slice(idx);
    return clean.replace(/^\.?\//, '');
}

/**
 * Returns cached asset keys whose content hash changed or vanished in the latest manifest.
 */
export function computeStaleAssetKeys(prevHashes = {}, nextManifest = {}) {
    const stale = [];
    for (const [key, prevHash] of Object.entries(prevHashes || {})) {
        const next = nextManifest[key];
        if (!next || next.hash !== prevHash) {
            stale.push(key);
        }
    }
    return stale;
}

export function formatBytes(bytes = 0) {
    const mb = Math.max(0, bytes) / 1048576;
    if (mb >= 10) return `${mb.toFixed(1)} MB`;
    if (mb >= 0.1) return `${mb.toFixed(2)} MB`;
    return `${Math.round(Math.max(0, bytes) / 1024)} KB`;
}

export function formatSpeed(bytesPerSec = 0) {
    if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 1024) return '';
    const mbps = bytesPerSec / 1048576;
    if (mbps >= 1) return `${mbps.toFixed(1)} MB/s`;
    return `${Math.round(bytesPerSec / 1024)} KB/s`;
}

function getBuildManifest() {
    if (typeof __ASSET_MANIFEST__ !== 'undefined' && __ASSET_MANIFEST__) {
        return __ASSET_MANIFEST__;
    }
    return {};
}

function toCanonicalCacheUrl(relKey) {
    if (typeof window === 'undefined') return relKey;
    return new URL(`./${relKey}`, window.location.href).href;
}

function guessMimeType(relKey) {
    if (relKey.endsWith('.glb')) return 'model/gltf-binary';
    if (relKey.endsWith('.png')) return 'image/png';
    if (relKey.endsWith('.webp')) return 'image/webp';
    return 'image/jpeg';
}

function getFilename(url) {
    const clean = String(url).split('?')[0].split('#')[0];
    const parts = clean.split('/');
    return parts[parts.length - 1] || clean;
}

function loadSavedHashes() {
    try {
        const raw = localStorage.getItem(HASH_STORAGE_KEY);
        return raw ? JSON.parse(raw) : {};
    } catch {
        return {};
    }
}

function saveHashes(hashes) {
    try {
        localStorage.setItem(HASH_STORAGE_KEY, JSON.stringify(hashes));
    } catch {}
}

/**
 * Registers the generated Service Worker in production builds for offline/instant return visits.
 */
export function registerServiceWorker() {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
    if (!import.meta.env?.PROD) return;
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
}

/**
 * Removes outdated cached model/texture entries whenever a file hash changes across deploys.
 */
export async function syncAssetCache(manifest = getBuildManifest()) {
    if (typeof caches === 'undefined') return null;
    let cache;
    try {
        cache = await caches.open(ASSET_CACHE_NAME);
    } catch {
        return null;
    }
    const prevHashes = loadSavedHashes();
    const staleKeys = computeStaleAssetKeys(prevHashes, manifest);
    for (const key of staleKeys) {
        try {
            await cache.delete(toCanonicalCacheUrl(key));
        } catch {}
        delete prevHashes[key];
    }
    saveHashes(prevHashes);
    return cache;
}

async function readStreamWithProgress(response, expectedSize, onChunk) {
    const contentLen = Number(response.headers.get('content-length')) || 0;
    const total = Math.max(expectedSize || 0, contentLen);
    if (!response.body || typeof response.body.getReader !== 'function') {
        const blob = await response.blob();
        onChunk(blob.size, Math.max(total, blob.size));
        return blob;
    }
    const reader = response.body.getReader();
    const chunks = [];
    let received = 0;
    while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        received += value.byteLength;
        onChunk(received, Math.max(total, received));
    }
    return new Blob(chunks, {
        type: response.headers.get('content-type') || 'application/octet-stream'
    });
}

/**
 * Preloads all startup models and textures into Cache API (or reads directly from Cache API on hit)
 * and prepares blob object URLs so PlayCanvas parses each asset with zero duplicate network fetches.
 */
export async function preloadStartupAssets(onProgress = null, assetList = STARTUP_ASSETS) {
    const manifest = getBuildManifest();
    const cache = await syncAssetCache(manifest);
    const savedHashes = loadSavedHashes();

    const state = new Map();
    const groupTotals = new Map();
    const groupLoaded = new Map();
    let totalBytes = 0;
    let cacheHits = 0;
    let networkDone = 0;
    const startedAt = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    let networkBytes = 0;

    for (const item of assetList) {
        const key = normalizeAssetKey(item.url);
        const expected = manifest[key]?.size || 0;
        state.set(key, {
            item,
            key,
            expected,
            loaded: 0,
            total: expected,
            done: false,
            source: 'pending'
        });
        totalBytes += expected;
        groupTotals.set(item.group, (groupTotals.get(item.group) || 0) + 1);
        groupLoaded.set(item.group, 0);
    }

    const emit = () => {
        if (!onProgress) return;
        let loadedSum = 0;
        let totalSum = 0;
        let doneCount = 0;
        for (const e of state.values()) {
            loadedSum += e.loaded;
            totalSum += e.total;
            if (e.done) doneCount += 1;
        }
        const elapsedSec = Math.max(0.05, ((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt) / 1000);
        const pct = totalSum > 0
            ? Math.min(100, Math.round((loadedSum / totalSum) * 100))
            : Math.round((doneCount / Math.max(1, state.size)) * 100);
        const groups = Array.from(groupTotals.keys()).map((name) => ({
            name,
            done: groupLoaded.get(name) >= groupTotals.get(name),
            loaded: groupLoaded.get(name),
            total: groupTotals.get(name)
        }));
        onProgress({
            pct,
            doneCount,
            totalCount: state.size,
            loadedBytes: loadedSum,
            totalBytes: Math.max(totalSum, totalBytes),
            speedBps: networkBytes > 0 ? networkBytes / elapsedSec : 0,
            cacheHits,
            networkDone,
            allFromCache: doneCount === state.size && cacheHits === state.size,
            groups
        });
    };

    emit();

    await Promise.all(assetList.map(async (item) => {
        const key = normalizeAssetKey(item.url);
        const entry = state.get(key);
        const cacheUrl = toCanonicalCacheUrl(key);
        const meta = manifest[key];
        let blob = null;
        let fromCache = false;

        if (cache) {
            try {
                const hit = await cache.match(cacheUrl);
                if (hit && (!meta?.hash || savedHashes[key] === meta.hash || !savedHashes[key])) {
                    blob = await hit.blob();
                    if (blob && blob.size > 0 && (!meta?.size || blob.size === meta.size)) {
                        fromCache = true;
                        entry.source = 'cache';
                        entry.total = Math.max(entry.total, blob.size);
                        entry.loaded = blob.size;
                        cacheHits += 1;
                    } else {
                        blob = null;
                    }
                }
            } catch {
                blob = null;
            }
        }

        if (!blob) {
            const res = await fetch(item.url);
            if (!res.ok) {
                throw new Error(`Không tải được ${item.url} (HTTP ${res.status})`);
            }
            const before = entry.loaded;
            blob = await readStreamWithProgress(res, entry.expected, (received, total) => {
                const delta = Math.max(0, received - entry.loaded);
                entry.loaded = received;
                entry.total = Math.max(entry.total, total);
                networkBytes += delta;
                emit();
            });
            if (entry.loaded === before) {
                entry.loaded = blob.size;
                entry.total = Math.max(entry.total, blob.size);
                networkBytes += blob.size;
            }
            entry.source = 'network';
            networkDone += 1;

            if (cache && blob.size > 0) {
                const cacheHeaders = { 'Content-Type': res.headers.get('content-type') || guessMimeType(key) };
                try {
                    await cache.put(cacheUrl, new Response(blob, { status: 200, headers: cacheHeaders }));
                    if (meta?.hash) {
                        savedHashes[key] = meta.hash;
                        saveHashes(savedHashes);
                    }
                } catch {
                    // Quota exceeded or private mode; play cleanly from memory without crashing.
                }
            }
        }

        if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
            const prevUrl = preloadedUrls.get(key);
            if (prevUrl) URL.revokeObjectURL(prevUrl);
            preloadedUrls.set(key, URL.createObjectURL(blob));
        }
        entry.done = true;
        groupLoaded.set(item.group, (groupLoaded.get(item.group) || 0) + 1);
        emit();
    }));

    return { cacheHits, networkDone, totalCount: state.size, totalBytes };
}

/**
 * Returns `{ url: blobUrl, filename }` for preloaded assets so PlayCanvas parses cached blobs directly,
 * falling back to `{ url }` for uncached or lazy assets.
 */
export function getCachedAssetFile(url) {
    const key = normalizeAssetKey(url);
    const blobUrl = preloadedUrls.get(key);
    if (blobUrl) {
        return { url: blobUrl, filename: getFilename(url) };
    }
    return { url };
}

export function revokePreloadedBlobUrls() {
    if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        for (const blobUrl of preloadedUrls.values()) {
            URL.revokeObjectURL(blobUrl);
        }
    }
    preloadedUrls.clear();
}
