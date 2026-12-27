import { Asset, Entity } from 'playcanvas';
import { sampleCoastHeight } from './terrain.js';

/**
 * Curated coastal placements using exclusively the six verbatim CC0 Poly Haven GLB scans.
 * Each entry embeds slightly below the analytical terrain height so bases never float.
 */
export const ROCK_PLACEMENTS = [
    // Completely separate rocky reef & sea-stack shoal around (340, -78),
    // across a wide deep ocean channel from the massive sandbar cay at (-110, 108).
    { model: 'coast_rocks_01.glb', x: 332, z: -74, y: -1.75, scale: [0.76, 1.45, 0.68], yaw: 24 },
    { model: 'coast_rocks_01.glb', x: 362, z: -88, y: -1.55, scale: [0.64, 1.35, 0.58], yaw: 148 },

    // Rugged sea stacks rising out of the separate reef shoal
    { model: 'coast_rocks_03.glb', x: 326, z: -80, y: -1.1, scale: [1.35, 2.25, 1.25], yaw: 32 },
    { model: 'coast_rocks_03.glb', x: 358, z: -68, y: -1.2, scale: [1.25, 2.0, 1.15], yaw: -54 },
    { model: 'coast_rocks_03.glb', x: 344, z: -96, y: -1.3, scale: [1.3, 2.1, 1.2], yaw: 118 },

    // Reef outcrops clustered strictly on the rocky shoal
    { model: 'coast_rocks_05.glb', x: 318, z: -64, y: -0.8, scale: [3.6, 4.0, 3.3], yaw: 20 },
    { model: 'coast_rocks_05.glb', x: 350, z: -82, y: -0.9, scale: [3.4, 3.7, 3.2], yaw: 128 },
    { model: 'coast_rocks_05.glb', x: 368, z: -74, y: -1.0, scale: [3.5, 3.8, 3.2], yaw: 215 },

    // Surf boulders around the rocky shoal perimeter
    { model: 'boulder_01.glb', x: 314, z: -84, y: -0.95, scale: [4.6, 4.0, 4.3], yaw: 42 },
    { model: 'boulder_01.glb', x: 338, z: -60, y: -0.9, scale: [3.9, 3.4, 3.7], yaw: 158 },
    { model: 'boulder_01.glb', x: 354, z: -58, y: -1.0, scale: [4.1, 3.5, 3.8], yaw: 274 },
    { model: 'boulder_01.glb', x: 372, z: -86, y: -1.05, scale: [4.4, 3.8, 4.2], yaw: 92 },

    // Low reef rock clusters
    { model: 'sand_rocks_small_01.glb', x: 324, z: -58, y: -0.4, scale: [2.5, 2.4, 2.3], yaw: 14 },
    { model: 'sand_rocks_small_01.glb', x: 348, z: -66, y: -0.5, scale: [2.4, 2.3, 2.2], yaw: 194 },

    // Scattered stones on the reef shelf
    { model: 'rock_09.glb', x: 330, z: -62, y: -0.3, scale: [16, 14, 15], yaw: 15 },
    { model: 'rock_09.glb', x: 342, z: -70, y: -0.32, scale: [15, 13, 14], yaw: 132 }
];

function loadContainer(app, url) {
    return new Promise((resolve, reject) => {
        const asset = new Asset(url, 'container', { url });
        asset.once('load', () => resolve(asset.resource));
        asset.once('error', (err) => reject(new Error(`Failed to load ${url}: ${err}`)));
        app.assets.add(asset);
        app.assets.load(asset);
    });
}

export async function loadCoastRocks(app) {
    const uniqueModels = [...new Set(ROCK_PLACEMENTS.map((p) => p.model))];
    const resources = new Map();

    await Promise.all(uniqueModels.map(async (name) => {
        const container = await loadContainer(app, `./assets/models/${name}`);
        resources.set(name, container);
    }));

    const root = new Entity('CoastRocks');
    app.root.addChild(root);

    for (const p of ROCK_PLACEMENTS) {
        const container = resources.get(p.model);
        const inst = container.instantiateRenderEntity({
            castShadows: true,
            receiveShadows: true
        });
        const groundY = sampleCoastHeight(p.x, p.z);
        const posY = typeof p.y === 'number' ? p.y : groundY + (p.yOffset ?? 0);
        inst.setPosition(p.x, posY, p.z);
        inst.setEulerAngles(0, p.yaw, 0);
        inst.setLocalScale(p.scale[0], p.scale[1], p.scale[2]);
        root.addChild(inst);
    }

    return root;
}
