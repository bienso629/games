import { sampleCoastHeight } from './terrain.js';

const MAP_BOUNDS = {
    xMin: -390,
    xMax: 640,
    zMin: -310,
    zMax: 310
};

/**
 * Resolves the live world coordinate displayed as the player marker on the minimap.
 * While riding the jetski, player.state stays frozen at the mount point on shore,
 * so follow mode must track jetski.state instead (keeping surface y >= 0 so wave
 * troughs do not show a bogus underwater depth readout).
 */
export function resolveMinimapFocus(mode, player, jetski, camPos) {
    if (mode === 'follow') {
        if (player?.isRiding && jetski?.state) {
            return {
                x: jetski.state.x,
                y: Math.max(0, jetski.state.y),
                z: jetski.state.z
            };
        }
        return {
            x: player.state.x,
            y: player.state.y,
            z: player.state.z
        };
    }
    return {
        x: camPos.x,
        y: camPos.y,
        z: camPos.z
    };
}

/**
 * Lightweight nautical bathymetry minimap pinned top-left:
 * pre-renders exact sampleCoastHeight terrain + rocky reef footprints once onto an offscreen
 * canvas, then composites live player/camera heading, jetski, distance to the reef canyon, and depth.
 */
export function createMinimap(canvas, { rockPlacements = [], emergentPeaks = [], reefCenter = [398, -78], coralCenter = [-114, -185], krakenCenter = [-410, -680], readoutEl = null } = {}) {
    if (!canvas) return { update() {}, destroy() {} };

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssW = 204;
    const cssH = 148;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;

    const ctx = canvas.getContext('2d');
    const bgCanvas = document.createElement('canvas');
    bgCanvas.width = canvas.width;
    bgCanvas.height = canvas.height;
    const bctx = bgCanvas.getContext('2d');

    const worldW = MAP_BOUNDS.xMax - MAP_BOUNDS.xMin;
    const worldH = MAP_BOUNDS.zMax - MAP_BOUNDS.zMin;
    const toMapX = (wx) => ((wx - MAP_BOUNDS.xMin) / worldW) * canvas.width;
    const toMapY = (wz) => ((wz - MAP_BOUNDS.zMin) / worldH) * canvas.height;

    // 1) Pre-bake nautical bathymetry image matching terrain.js / shaders.js 1:1
    const img = bctx.createImageData(canvas.width, canvas.height);
    const px = img.data;
    for (let y = 0; y < canvas.height; y++) {
        const wz = MAP_BOUNDS.zMin + (y / Math.max(1, canvas.height - 1)) * worldH;
        for (let x = 0; x < canvas.width; x++) {
            const wx = MAP_BOUNDS.xMin + (x / Math.max(1, canvas.width - 1)) * worldW;
            const h = sampleCoastHeight(wx, wz);
            let r, g, b;
            if (h >= 0.0) {
                // Dry golden sandbar cay & dunes
                const t = Math.min(1, h / 6.0);
                r = Math.round(196 + t * 34);
                g = Math.round(176 + t * 24);
                b = Math.round(122 + t * 14);
            } else if (h >= -4.2) {
                // Shallow sunlit turquoise shelf
                const t = (h + 4.2) / 4.2;
                r = Math.round(28 + t * 56);
                g = Math.round(118 + t * 62);
                b = Math.round(142 + t * 38);
            } else if (h >= -10.5) {
                // Mid-depth reef plateau & canyon ridges (highlights rocky shoal clearly!)
                const t = (h + 10.5) / 6.3;
                r = Math.round(13 + t * 16);
                g = Math.round(58 + t * 56);
                b = Math.round(92 + t * 48);
            } else {
                // Deep abyssal trenches & colossal reef gorges (-10.5m down to -68m)
                const t = Math.max(0, Math.min(1, (h + 68.0) / 57.5));
                r = Math.round(2 + t * 11);
                g = Math.round(12 + t * 44);
                b = Math.round(30 + t * 62);
            }
            // Subtle shoreline & -10m depth contour highlight
            if (Math.abs(h) < 0.28) { r = 228; g = 232; b = 216; }
            else if (Math.abs(h + 10.0) < 0.22) { r += 16; g += 26; b += 24; }
            const i = (y * canvas.width + x) * 4;
            px[i] = Math.min(255, r);
            px[i + 1] = Math.min(255, g);
            px[i + 2] = Math.min(255, b);
            px[i + 3] = 255;
        }
    }
    bctx.putImageData(img, 0, 0);

    // Subtle nautical grid lines
    bctx.strokeStyle = 'rgba(200, 238, 240, 0.08)';
    bctx.lineWidth = Math.max(1, dpr * 0.75);
    for (let wx = -300; wx <= 500; wx += 100) {
        const mx = toMapX(wx);
        bctx.beginPath(); bctx.moveTo(mx, 0); bctx.lineTo(mx, canvas.height); bctx.stroke();
    }
    for (let wz = -200; wz <= 200; wz += 100) {
        const my = toMapY(wz);
        bctx.beginPath(); bctx.moveTo(0, my); bctx.lineTo(canvas.width, my); bctx.stroke();
    }

    // Plot exact rocky reef footprints: bright warm peak dot for emergent sea stacks, amber for towering monoliths
    for (let i = 0; i < rockPlacements.length; i++) {
        const p = rockPlacements[i];
        const mx = toMapX(p.x);
        const my = toMapY(p.z);
        const isSpire = p.model === 'coast_rocks_01.glb' || p.model === 'coast_rocks_03.glb';
        const isLarge = isSpire || p.model === 'coast_rocks_05.glb';
        const rad = (isLarge ? 2.6 : (p.model === 'boulder_01.glb' ? 1.5 : 0.8)) * dpr;
        bctx.fillStyle = isLarge ? 'rgba(206, 134, 72, 0.86)' : 'rgba(176, 154, 128, 0.52)';
        bctx.beginPath();
        bctx.arc(mx, my, rad, 0, Math.PI * 2);
        bctx.fill();
        if (emergentPeaks.length === 0 && isSpire && typeof p.y === 'number' && p.y >= -4.4) {
            bctx.fillStyle = '#fff0cb';
            bctx.beginPath();
            bctx.arc(mx, my, 1.0 * dpr, 0, Math.PI * 2);
            bctx.fill();
        }
    }
    for (let i = 0; i < emergentPeaks.length; i++) {
        const pk = emergentPeaks[i];
        const mx = toMapX(pk.x);
        const my = toMapY(pk.z);
        bctx.fillStyle = '#fff0cb';
        bctx.beginPath();
        bctx.arc(mx, my, 1.25 * dpr, 0, Math.PI * 2);
        bctx.fill();
    }

    // Subtle cartographic labels (static)
    bctx.font = `700 ${Math.round(8.2 * dpr)}px system-ui, -apple-system, sans-serif`;
    bctx.textBaseline = 'middle';
    const drawTag = (wx, wz, text, color, offY = 0) => {
        const x = toMapX(wx);
        const y = toMapY(wz) + offY * dpr;
        bctx.textAlign = 'center';
        bctx.fillStyle = 'rgba(4, 10, 16, 0.72)';
        bctx.fillText(text, x + dpr * 0.6, y + dpr * 0.8);
        bctx.fillStyle = color;
        bctx.fillText(text, x, y);
    };
    drawTag(-110, 108, 'SAND', '#f7ecd0', 1);
    drawTag(coralCenter[0], coralCenter[1], 'CORAL', '#7fd4cb', -11);
    drawTag(reefCenter[0], reefCenter[1], 'REEF', '#ffd18b', -38);

    // Subtle compass rose (N=up=-Z) pinned top-right clear of NW off-map Kraken marker
    bctx.fillStyle = 'rgba(236, 245, 245, 0.78)';
    bctx.font = `700 ${Math.round(7.5 * dpr)}px system-ui, sans-serif`;
    bctx.textAlign = 'right';
    bctx.fillText('N', canvas.width - 7 * dpr, 9 * dpr);

    // Ring highlight around coral oasis & rocky reef canyon
    bctx.strokeStyle = 'rgba(127, 212, 203, 0.45)';
    bctx.lineWidth = 1.1 * dpr;
    bctx.setLineDash([3 * dpr, 3 * dpr]);
    bctx.beginPath();
    bctx.arc(toMapX(coralCenter[0]), toMapY(coralCenter[1]), 11 * dpr, 0, Math.PI * 2);
    bctx.stroke();
    bctx.strokeStyle = 'rgba(255, 196, 118, 0.75)';
    bctx.beginPath();
    bctx.arc(toMapX(reefCenter[0]), toMapY(reefCenter[1]), 26 * dpr, 0, Math.PI * 2);
    bctx.stroke();
    bctx.setLineDash([]);

    const compassDir = (dx, dz) => {
        // Screen up is -Z (North), right is +X (East)
        const ang = (Math.atan2(dx, -dz) * 180) / Math.PI;
        const idx = Math.round(((ang + 360) % 360) / 45) % 8;
        return ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][idx];
    };

    const update = ({ x, y, z, fwdX = 0, fwdZ = -1, jetskiX = null, jetskiZ = null, krakenX = null, krakenZ = null, krakenDiveT = 0, sharkX = null, sharkZ = null, sharkYaw = 0, sharkSurface = false, sharkHunting = false, storm = 0, time = 0 }) => {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(bgCanvas, 0, 0);

        // Reef beacon pulse so user spots the rocky canyon instantly
        const pulse = 0.5 + 0.5 * Math.sin(time * 2.8);
        const rx = toMapX(reefCenter[0]);
        const ry = toMapY(reefCenter[1]);
        ctx.strokeStyle = `rgba(255, 209, 139, ${(0.22 + 0.35 * pulse).toFixed(2)})`;
        ctx.lineWidth = 1.2 * dpr;
        ctx.beginPath();
        ctx.arc(rx, ry, (24 + pulse * 6) * dpr, 0, Math.PI * 2);
        ctx.stroke();

        let krakenReadout = '';
        // Live Kraken offshore patrol marker (crimson when breaching surface, violet-cyan when diving underwater);
        // when far beyond the chart bounds, pin an outward directional chevron + compact distance to the edge.
        if (storm > 0.25) {
            const kwx = typeof krakenX === 'number' ? krakenX : krakenCenter[0];
            const kwz = typeof krakenZ === 'number' ? krakenZ : krakenCenter[1];
            const kDist = Math.round(Math.hypot(kwx - x, kwz - z));
            krakenReadout = ` · Kraken ${kDist}m`;
            const rawKx = toMapX(kwx);
            const rawKy = toMapY(kwz);
            const sub = Math.max(0, Math.min(1, krakenDiveT));
            const rC = Math.round(255 - sub * 115);
            const gC = Math.round(110 + sub * 86);
            const bC = Math.round(128 + sub * 118);
            const strokeAlpha = (0.50 + 0.35 * pulse).toFixed(2);
            const pad = 8 * dpr;
            const offMap = rawKx < pad || rawKx > canvas.width - pad || rawKy < pad || rawKy > canvas.height - pad;
            if (!offMap) {
                ctx.strokeStyle = `rgba(${rC}, ${gC}, ${bC}, ${strokeAlpha})`;
                ctx.lineWidth = 1.3 * dpr;
                ctx.beginPath();
                ctx.arc(rawKx, rawKy, (6 + pulse * 4) * dpr, 0, Math.PI * 2);
                ctx.stroke();
            } else {
                const cx = Math.max(pad, Math.min(canvas.width - pad, rawKx));
                const cy = Math.max(pad, Math.min(canvas.height - pad, rawKy));
                const ang = Math.atan2(rawKy - cy, rawKx - cx);
                ctx.save();
                ctx.translate(cx, cy);
                ctx.rotate(ang);
                ctx.fillStyle = `rgba(${rC}, ${gC}, ${bC}, ${(0.76 + 0.22 * pulse).toFixed(2)})`;
                ctx.beginPath();
                ctx.moveTo(5.5 * dpr, 0);
                ctx.lineTo(-3.2 * dpr, 3.8 * dpr);
                ctx.lineTo(-1.2 * dpr, 0);
                ctx.lineTo(-3.2 * dpr, -3.8 * dpr);
                ctx.closePath();
                ctx.fill();
                ctx.restore();

                const label = `${kDist}m`;
                ctx.font = `700 ${Math.round(7.4 * dpr)}px system-ui, -apple-system, sans-serif`;
                ctx.textBaseline = 'middle';
                const alignRight = cx > canvas.width * 0.65;
                const tx = alignRight ? cx - 7 * dpr : cx + 7 * dpr;
                const ty = Math.max(8.5 * dpr, Math.min(canvas.height - 9 * dpr, cy));
                ctx.textAlign = alignRight ? 'right' : 'left';
                ctx.fillStyle = 'rgba(4, 10, 16, 0.80)';
                ctx.fillText(label, tx + dpr * 0.6, ty + dpr * 0.7);
                ctx.fillStyle = `rgb(${rC}, ${gC}, ${bC})`;
                ctx.fillText(label, tx, ty);
            }
        }

        // Great White Shark live patrol marker orbiting the deep rocky reef canyon
        let sharkReadout = '';
        if (typeof sharkX === 'number' && typeof sharkZ === 'number') {
            const sx = toMapX(sharkX);
            const sy = toMapY(sharkZ);
            const sDist = Math.round(Math.hypot(sharkX - x, sharkZ - z));
            if (sDist < 420 || sharkHunting) {
                sharkReadout = sharkHunting ? ` · Shark ${sDist}m!` : ` · Shark ${sDist}m`;
            }
            if (sharkSurface || sharkHunting) {
                ctx.strokeStyle = sharkHunting
                    ? `rgba(255, 92, 82, ${(0.42 + 0.48 * pulse).toFixed(2)})`
                    : `rgba(210, 238, 255, ${(0.28 + 0.36 * pulse).toFixed(2)})`;
                ctx.lineWidth = (sharkHunting ? 1.4 : 1.0) * dpr;
                ctx.beginPath();
                ctx.arc(sx, sy, (4.8 + pulse * (sharkHunting ? 4.4 : 3.2)) * dpr, 0, Math.PI * 2);
                ctx.stroke();
            }
            // PlayCanvas yaw: 0=+Z (map down), +PI/2=+X (map right) -> canvas angle atan2(cos(yaw), sin(yaw))
            const sAng = Math.atan2(Math.cos(sharkYaw), Math.sin(sharkYaw));
            ctx.save();
            ctx.translate(sx, sy);
            ctx.rotate(sAng);
            ctx.fillStyle = sharkHunting ? '#ff5a52' : (sharkSurface ? '#f2fbff' : '#8fd2f0');
            ctx.strokeStyle = '#071018';
            ctx.lineWidth = 1.0 * dpr;
            ctx.beginPath();
            ctx.moveTo(4.8 * dpr, 0);
            ctx.lineTo(-3.2 * dpr, 2.7 * dpr);
            ctx.lineTo(-1.4 * dpr, 0);
            ctx.lineTo(-3.2 * dpr, -2.7 * dpr);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
            ctx.restore();
        }

        // Jetski marker (small cyan-gold diamond)
        if (typeof jetskiX === 'number' && typeof jetskiZ === 'number') {
            const jx = toMapX(jetskiX);
            const jy = toMapY(jetskiZ);
            ctx.fillStyle = '#ffe17d';
            ctx.strokeStyle = '#071018';
            ctx.lineWidth = 1 * dpr;
            ctx.beginPath();
            ctx.moveTo(jx, jy - 3.6 * dpr);
            ctx.lineTo(jx + 3.2 * dpr, jy);
            ctx.lineTo(jx, jy + 3.6 * dpr);
            ctx.lineTo(jx - 3.2 * dpr, jy);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
        }

        // Player / camera cone + crisp directional arrow
        const px = Math.max(4 * dpr, Math.min(canvas.width - 4 * dpr, toMapX(x)));
        const py = Math.max(4 * dpr, Math.min(canvas.height - 4 * dpr, toMapY(z)));
        const heading = Math.atan2(fwdZ, fwdX);

        ctx.fillStyle = 'rgba(127, 212, 203, 0.22)';
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.arc(px, py, 16 * dpr, heading - 0.48, heading + 0.48);
        ctx.closePath();
        ctx.fill();

        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(heading);
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#071018';
        ctx.lineWidth = 1.2 * dpr;
        ctx.beginPath();
        ctx.moveTo(5.6 * dpr, 0);
        ctx.lineTo(-4.0 * dpr, 3.6 * dpr);
        ctx.lineTo(-2.0 * dpr, 0);
        ctx.lineTo(-4.0 * dpr, -3.6 * dpr);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();

        if (readoutEl) {
            const dx = reefCenter[0] - x;
            const dz = reefCenter[1] - z;
            const dist = Math.round(Math.hypot(dx, dz));
            const depthStr = y < -0.2 ? ` · ${y.toFixed(1)}m` : '';
            readoutEl.textContent = dist > 55
                ? `Reef ${dist}m ${compassDir(dx, dz)}${sharkReadout}${krakenReadout}${depthStr}`
                : `At Reef Canyon${sharkReadout}${krakenReadout}${depthStr}`;
        }
    };

    return {
        update,
        destroy() {
            ctx.clearRect(0, 0, canvas.width, canvas.height);
        }
    };
}
