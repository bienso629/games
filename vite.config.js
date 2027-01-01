import { defineConfig } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

function scanAssetManifest(publicDir) {
    const assets = {};
    const walk = (dir, allowedExts) => {
        if (!fs.existsSync(dir)) return;
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                walk(full, allowedExts);
                continue;
            }
            const ext = path.extname(entry.name).toLowerCase();
            if (!allowedExts.has(ext)) continue;
            const rel = path.relative(publicDir, full).replace(/\\/g, '/');
            const buf = fs.readFileSync(full);
            const hash = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 12);
            assets[rel] = { size: buf.length, hash };
        }
    };
    walk(path.join(publicDir, 'assets/models'), new Set(['.glb']));
    walk(path.join(publicDir, 'assets/textures'), new Set(['.jpg', '.jpeg', '.png', '.webp']));
    return assets;
}

function buildServiceWorkerSource(buildId, manifestJson) {
    return `/* Clean Ocean Service Worker — generated at build time (${buildId}) */
const SHELL_CACHE = 'clean-ocean-shell-${buildId}';
const ASSET_CACHE = 'clean-ocean-assets-v1';
const META_KEY = '/__clean_ocean_asset_hashes__';
const ASSET_MANIFEST = ${manifestJson};

function isCacheableGameAsset(url) {
    return url.pathname.includes('/assets/models/') && url.pathname.endsWith('.glb')
        || url.pathname.includes('/assets/textures/') && /\\.(jpg|jpeg|png|webp)$/i.test(url.pathname);
}

function isHashedBundle(url) {
    return /\\/assets\\/index-[^/]+\\.(js|css)$/i.test(url.pathname);
}

function canonicalAssetUrl(url) {
    return url.origin + url.pathname;
}

async function pruneStaleAssets() {
    let assetCache;
    try {
        assetCache = await caches.open(ASSET_CACHE);
    } catch {
        return;
    }
    let prev = {};
    try {
        const metaRes = await assetCache.match(META_KEY);
        if (metaRes) prev = await metaRes.json();
    } catch {
        prev = {};
    }
    const keys = await assetCache.keys();
    for (const req of keys) {
        const u = new URL(req.url);
        if (u.pathname === META_KEY) continue;
        const idx = u.pathname.indexOf('/assets/');
        if (idx < 0) continue;
        const rel = u.pathname.slice(idx + 1);
        const expected = ASSET_MANIFEST[rel];
        if (!expected || (prev[rel] && prev[rel] !== expected.hash)) {
            await assetCache.delete(req);
        }
    }
    const nextHashes = {};
    for (const [rel, meta] of Object.entries(ASSET_MANIFEST)) {
        nextHashes[rel] = meta.hash;
    }
    try {
        await assetCache.put(META_KEY, new Response(JSON.stringify(nextHashes), {
            headers: { 'Content-Type': 'application/json' }
        }));
    } catch {}
}

self.addEventListener('install', (event) => {
    event.waitUntil((async () => {
        try {
            const shell = await caches.open(SHELL_CACHE);
            await shell.addAll(['./', './index.html']);
        } catch {}
        await self.skipWaiting();
    })());
});

self.addEventListener('activate', (event) => {
    event.waitUntil((async () => {
        const names = await caches.keys();
        await Promise.all(
            names
                .filter((n) => n.startsWith('clean-ocean-shell-') && n !== SHELL_CACHE)
                .map((n) => caches.delete(n))
        );
        await pruneStaleAssets();
        await self.clients.claim();
    })());
});

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;
    if (req.headers.has('range')) return;
    const url = new URL(req.url);
    if (url.origin !== self.location.origin) return;

    // App shell HTML: network-first so deploys show up immediately, offline falls back to cache.
    if (req.mode === 'navigate' || url.pathname === '/' || url.pathname.endsWith('/index.html')) {
        event.respondWith((async () => {
            try {
                const res = await fetch(req);
                if (res && res.ok && res.status === 200) {
                    const shell = await caches.open(SHELL_CACHE);
                    shell.put('./index.html', res.clone()).catch(() => {});
                }
                return res;
            } catch {
                const shell = await caches.open(SHELL_CACHE);
                return (await shell.match('./index.html')) || (await shell.match('./')) || Response.error();
            }
        })());
        return;
    }

    // Hashed JS/CSS bundle: cache-first immutable.
    if (isHashedBundle(url)) {
        event.respondWith((async () => {
            const shell = await caches.open(SHELL_CACHE);
            const hit = await shell.match(req);
            if (hit) return hit;
            const res = await fetch(req);
            if (res && res.ok && res.status === 200) {
                shell.put(req, res.clone()).catch(() => {});
            }
            return res;
        })());
        return;
    }

    // Game models & textures: cache-first persistent across builds (hash-pruned on activate).
    if (isCacheableGameAsset(url)) {
        const key = canonicalAssetUrl(url);
        event.respondWith((async () => {
            let assetCache = null;
            try {
                assetCache = await caches.open(ASSET_CACHE);
                const hit = await assetCache.match(key);
                if (hit) return hit;
            } catch {}
            const res = await fetch(req);
            if (assetCache && res && res.ok && res.status === 200) {
                assetCache.put(key, res.clone()).catch(() => {});
            }
            return res;
        })());
    }
});
`;
}

function cleanOceanCachePlugin() {
    const publicDir = path.resolve('public');
    const assets = scanAssetManifest(publicDir);
    const buildId = crypto
        .createHash('sha256')
        .update(JSON.stringify(assets))
        .update(String(Date.now()))
        .digest('hex')
        .slice(0, 10);

    return {
        name: 'clean-ocean-cache-manifest',
        config() {
            return {
                define: {
                    __ASSET_MANIFEST__: JSON.stringify(assets),
                    __BUILD_ID__: JSON.stringify(buildId)
                }
            };
        },
        generateBundle() {
            const manifestJson = JSON.stringify(assets);
            this.emitFile({
                type: 'asset',
                fileName: 'asset-manifest.json',
                source: JSON.stringify({ buildId, assets }, null, 2)
            });
            this.emitFile({
                type: 'asset',
                fileName: 'sw.js',
                source: buildServiceWorkerSource(buildId, manifestJson)
            });
        }
    };
}

export default defineConfig({
    base: './',
    plugins: [cleanOceanCachePlugin()],
    build: {
        outDir: 'dist',
        emptyOutDir: true,
        target: 'es2022',
        chunkSizeWarningLimit: 2500
    },
    server: {
        port: 5178
    }
});
