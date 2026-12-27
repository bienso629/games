import {
    Texture,
    PIXELFORMAT_RGBA8,
    FILTER_LINEAR,
    FILTER_LINEAR_MIPMAP_LINEAR,
    ADDRESS_REPEAT
} from 'playcanvas';

/**
 * Generates a seamless tiling cellular (Worley) bubble foam texture on the CPU.
 * Channels:
 *   R: coarse web of large foam filaments
 *   G: medium bubble clusters
 *   B: fine lacy cell edges
 *   A: broad soft breakup mask
 */

function latticeHash(ix, iy, period, seed) {
    const x = ((ix % period) + period) % period;
    const y = ((iy % period) + period) % period;
    let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
    h = (h ^ (h >>> 13)) >>> 0;
    h = Math.imul(h, 1274126177) >>> 0;
    const a = ((h ^ (h >>> 16)) >>> 0) / 4294967296;
    h = Math.imul(h ^ 0x9e3779b9, 2246822519) >>> 0;
    const b = ((h ^ (h >>> 15)) >>> 0) / 4294967296;
    return [a, b];
}

function worleyEdge(u, v, cells, seed) {
    const px = u * cells;
    const py = v * cells;
    const cx = Math.floor(px);
    const cy = Math.floor(py);

    let d1 = 999.0;
    let d2 = 999.0;
    for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
            const gx = cx + ox;
            const gy = cy + oy;
            const [jx, jy] = latticeHash(gx, gy, cells, seed);
            const dx = gx + 0.15 + 0.7 * jx - px;
            const dy = gy + 0.15 + 0.7 * jy - py;
            const dist = Math.sqrt(dx * dx + dy * dy);
            if (dist < d1) {
                d2 = d1;
                d1 = dist;
            } else if (dist < d2) {
                d2 = dist;
            }
        }
    }
    const edge = Math.max(0, Math.min(1, 1.0 - (d2 - d1) * 3.8));
    return { edge, cell: Math.max(0, Math.min(1, d1)) };
}

export function createFoamTexture(device, size = 256) {
    const data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
        const v = y / size;
        for (let x = 0; x < size; x++) {
            const u = x / size;
            const c0 = worleyEdge(u, v, 8, 11);
            const c1 = worleyEdge(u, v, 18, 37);
            const c2 = worleyEdge(u, v, 36, 73);
            const c3 = worleyEdge(u, v, 5, 109);

            const coarse = Math.pow(c0.edge, 1.6);
            const medium = Math.pow(c1.edge, 1.35) * 0.75 + (1.0 - c1.cell) * 0.25;
            const fine = Math.pow(c2.edge, 1.2);
            const breakup = Math.max(0, Math.min(1, 1.0 - c3.cell * 0.95));

            const i = (y * size + x) * 4;
            data[i] = Math.round(coarse * 255);
            data[i + 1] = Math.round(Math.min(1, medium) * 255);
            data[i + 2] = Math.round(fine * 255);
            data[i + 3] = Math.round(breakup * 255);
        }
    }

    const texture = new Texture(device, {
        name: 'ProceduralFoamTex',
        width: size,
        height: size,
        format: PIXELFORMAT_RGBA8,
        mipmaps: true,
        minFilter: FILTER_LINEAR_MIPMAP_LINEAR,
        magFilter: FILTER_LINEAR,
        addressU: ADDRESS_REPEAT,
        addressV: ADDRESS_REPEAT
    });
    texture.lock().set(data);
    texture.unlock();
    return texture;
}
