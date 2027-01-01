"""
Builds a high-detail sculpted 3D giant octopus (Kraken) inspired directly by the
user's turntable reference video (Screencast From 2026-12-29 18-17-46.mp4):
  - Elongated bulbous pear-shaped mantle sac swept upward-back (~30 deg)
  - Thick muscular neck bridging seamlessly into fierce angry V-shaped brow hoods
  - Real sculpted sunken eye sockets, curved eyelids, and glossy reddish-orange eyes
  - 8 unique asymmetric sinuous draping arms ending in tight 300-470 deg spiral curls
  - Concave scalloped interbrachial webbing fused seamlessly via Voxel Remesh + Smooth
  - ~340 plump 3D dual-row cup suckers following each arm's underside right to the tip
  - Seamless 1024x1024 Cycles-baked PBR maps (vivid burnt-orange dorsal skin with deep
    dark-rust Voronoi vein cracks fading smoothly into pale fleshy peach underside!)

Outputs:
  - rigging/octopus.blend
  - public/assets/models/octopus.glb
  - rigging/octopus_meta.json (arm spine curves for live collision parity in JS)
  - .verify/blender/01_front.png .. 05_face.png (when RENDER_VERIFY=1)
"""

import json
import math
import os
import sys
import bpy
import bmesh
from mathutils import Vector, Matrix, Quaternion

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, ".."))
OUT_BLEND = os.path.join(SCRIPT_DIR, "octopus.blend")
OUT_GLB = os.path.join(ROOT_DIR, "public", "assets", "models", "octopus.glb")
OUT_META = os.path.join(SCRIPT_DIR, "octopus_meta.json")
VERIFY_DIR = os.path.join(ROOT_DIR, ".verify", "blender")

# Blender coords: +X = viewer-right (monster-left), -Y = FRONT (facing glTF +Z / camera), +Y = BACK, +Z = UP.
# Every arm originates snugly at the central underside oral hub (~0, 0.3, 0.2), sweeps outward & DOWN,
# and ends in a tight asymmetric spiral curl matching frames t_1.5, t_2.5, t_4.0, t_10.5, t_13.5, t_16.5!
# Exact (Y, Z) curves traced directly off preview/grid_ref.png (Normal_movement 00:02, 1280x720, 50 px/m),
# shifted by origin (Y0=+0.75, Z0=+0.30) so all 8 roots center snugly at (0,0,0) for clean rigging & game parity!
ARM_DEFS = [
    # 0: FR — front-right sweeping open S-arc (~+58° glTF), clear of MFR and FL
    {
        "name": "FR",
        "pts": [
            (0.55, -0.78,  0.00),
            (1.80, -2.35, -0.78),
            (2.85, -4.15, -1.74),
            (3.45, -5.60, -2.22),
            (3.25, -6.50, -1.88),
        ],
        "stem_frac": 0.72, "curl_r": 0.92, "curl_turns": 1.45, "curl_up": True,
        "base_r": 0.74, "tip_r": 0.112, "sucker_roll": 0.0, "curl_axis": (0.92, 0.38, 0.0),
    },
    # 1: FL — long sinuous front-left ribbon (~+104° glTF)
    {
        "name": "FL",
        "pts": [
            (-0.55, -0.78,  0.00),
            (-1.10, -2.72, -0.80),
            (-2.15, -5.05, -1.90),
            (-1.90, -7.45, -2.22),
            (-2.50, -9.55, -1.68),
        ],
        "stem_frac": 0.70, "curl_r": 1.06, "curl_turns": 1.80, "curl_up": True,
        "base_r": 0.72, "tip_r": 0.110, "sucker_roll": 0.0, "curl_axis": (-0.98, 0.18, 0.0),
    },
    # 2: MFR — plush right-flank showpiece fanned cleanly into open right flank (~+12° glTF, clear of MBR!)
    {
        "name": "MFR",
        "pts": [
            (0.76, -0.10, -0.14),
            (2.95, -0.85, -0.82),
            (5.15, -1.65, -1.64),
            (7.05, -1.35, -1.92),
            (8.35, -0.55, -1.40),
        ],
        "stem_frac": 0.68, "curl_r": 1.08, "curl_turns": 1.70, "curl_up": True,
        "base_r": 0.84, "tip_r": 0.122, "sucker_roll": 0.0, "curl_axis": (0.20, 0.98, 0.0),
    },
    # 3: MFL — wide plush left-front S-curve (~+140° glTF, clear of FL and MBL!)
    {
        "name": "MFL",
        "pts": [
            (-0.76, -0.15, -0.08),
            (-2.78, -1.75, -0.78),
            (-4.85, -3.25, -1.68),
            (-5.95, -4.75, -1.82),
            (-6.85, -5.50, -1.18),
        ],
        "stem_frac": 0.69, "curl_r": 1.02, "curl_turns": 1.75, "curl_up": True,
        "base_r": 0.70, "tip_r": 0.112, "sucker_roll": 0.0, "curl_axis": (-0.92, 0.38, 0.0),
    },
    # 4: MBR — right-back graceful S-curve fanned clear of MFR and BR (~-36° glTF)
    {
        "name": "MBR",
        "pts": [
            (0.72,  0.42, -0.14),
            (2.50,  1.55, -0.94),
            (4.25,  2.85, -1.74),
            (5.55,  4.10, -2.02),
            (6.25,  4.90, -1.52),
        ],
        "stem_frac": 0.72, "curl_r": 0.96, "curl_turns": 1.60, "curl_up": True,
        "base_r": 0.70, "tip_r": 0.110, "sucker_roll": 0.0, "curl_axis": (0.76, 0.65, 0.0),
    },
    # 5: MBL — fanned OUT from beneath MFL/FL into wide-open left flank (~-174° glTF, natural depth!)
    {
        "name": "MBL",
        "pts": [
            (-0.72,  0.42, -0.12),
            (-2.75,  0.75, -0.86),
            (-4.85,  1.20, -1.66),
            (-6.60,  0.95, -1.96),
            (-7.75,  0.35, -1.42),
        ],
        "stem_frac": 0.70, "curl_r": 0.96, "curl_turns": 1.65, "curl_up": True,
        "base_r": 0.68, "tip_r": 0.108, "sucker_roll": 0.0, "curl_axis": (-0.22, -0.97, 0.0),
    },
    # 6: BR — rear-right sweeping clear of BOTH MBR and BL (~-78° glTF)
    {
        "name": "BR",
        "pts": [
            (0.54,  0.80, -0.12),
            (0.92,  2.30, -1.04),
            (1.38,  3.95, -1.90),
            (1.58,  5.40, -2.18),
            (1.40,  6.25, -1.70),
        ],
        "stem_frac": 0.72, "curl_r": 0.88, "curl_turns": 1.55, "curl_up": True,
        "base_r": 0.66, "tip_r": 0.108, "sucker_roll": 0.0, "curl_axis": (0.94, -0.34, 0.0),
    },
    # 7: BL — rear-left balancing S-curve fanned clear of MBL and BR (~-126° glTF)
    {
        "name": "BL",
        "pts": [
            (-0.54,  0.80, -0.12),
            (-1.55,  2.15, -0.98),
            (-2.70,  3.55, -1.82),
            (-3.50,  4.75, -2.08),
            (-3.60,  5.65, -1.60),
        ],
        "stem_frac": 0.72, "curl_r": 0.92, "curl_turns": 1.60, "curl_up": True,
        "base_r": 0.66, "tip_r": 0.108, "sucker_roll": 0.0, "curl_axis": (-0.86, -0.50, 0.0),
    },
]


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def clamp01(v):
    return max(0.0, min(1.0, v))


def smoothstep(e0, e1, x):
    t = clamp01((x - e0) / (e1 - e0))
    return t * t * (3.0 - 2.0 * t)


def catmull_rom(a, b, c, d, t):
    t2 = t * t
    t3 = t2 * t
    return 0.5 * ((2.0 * b) + (-a + c) * t + (2.0 * a - 5.0 * b + 4.0 * c - d) * t2 + (-a + 3.0 * b - 3.0 * c + d) * t3)


def eval_arm_spine(arm, n_samples=110):
    """Builds smooth C1 draping curve + tight decaying octopus spiral coil at the tip."""
    pts = [Vector(p) for p in arm["pts"]]
    pm1 = 2.0 * pts[0] - pts[1]
    pp1 = 2.0 * pts[-1] - pts[-2]
    stem_n = int(n_samples * arm.get("stem_frac", 0.72))
    stem = []
    segs = len(pts) - 1
    for i in range(stem_n):
        u = (i / (stem_n - 1)) * segs
        idx = min(segs - 1, int(u))
        t = u - idx
        p0 = pm1 if idx == 0 else pts[idx - 1]
        p1 = pts[idx]
        p2 = pts[idx + 1]
        p3 = pp1 if idx + 2 >= len(pts) else pts[idx + 2]
        stem.append(catmull_rom(p0, p1, p2, p3, t))

    # 12-pass Laplacian fairing along interior stem points eliminates every tight Catmull-Rom elbow
    # while anchoring shoulder root & tip tangent cleanly.
    for _ in range(12):
        smoothed = [stem[0]]
        for i in range(1, len(stem) - 1):
            smoothed.append(stem[i] * 0.40 + (stem[i - 1] + stem[i + 1]) * 0.30)
        smoothed.append(stem[-1])
        stem = smoothed

    # Append tangent-continuous decaying logarithmic-like spiral curl matching frames t_2.5 & t_13.5!
    p_end = stem[-1]
    t_vec = (stem[-1] - stem[-2]).normalized()
    # Lateral curl binormal axis (orthogonal to t_vec)
    side_ref = Vector(arm["curl_axis"]).normalized()
    up_curl = side_ref.cross(t_vec)
    if up_curl.length < 1e-4:
        up_curl = Vector((0, 0, 1)).cross(t_vec)
    up_curl.normalize()
    # Respect per-arm curl direction so bottom sweeping ribbons stay true to grid_ref.png
    if arm.get("curl_up", True) and up_curl.z < 0.0:
        up_curl = -up_curl
    elif not arm.get("curl_up", True) and up_curl.z > 0.0:
        up_curl = -up_curl

    curl_n = n_samples - stem_n
    r0 = arm["curl_r"]
    turns = arm["curl_turns"]
    dtheta = turns / curl_n
    pos = p_end.copy()
    cur_t = t_vec.copy()
    cur_n = up_curl.copy()
    out = list(stem)
    for j in range(1, curl_n + 1):
        frac = j / curl_n
        # Big open airy fern spiral with gentle radius floor (never pinches to a 56 deg/bone pigtail!)
        sr = r0 * math.pow(1.0 - frac * 0.36, 0.90)
        step_len = max(0.11, sr * dtheta)
        theta = dtheta * (0.48 + 0.52 * smoothstep(0.0, 0.65, frac))
        ct, st = math.cos(theta), math.sin(theta)
        next_t = (cur_t * ct + cur_n * st).normalized()
        next_n = (cur_n * ct - cur_t * st).normalized()
        pos = pos + ((cur_t + next_t) * 0.5).normalized() * step_len
        cur_t, cur_n = next_t, next_n
        out.append(pos.copy())

    # Resample uniformly by arc length FIRST, then apply zero-shrinkage Gaussian smoothing directly
    # to the unit tangent field T[i] (sigma=6.5 samples) and re-integrate -> guaranteed C-infinity
    # curvature across stem+curl with ZERO sharp corners, ZERO dead-straight rulers, ZERO shrinkage!
    def resample_uniform(pts_in, count):
        arc = [0.0]
        for i in range(1, len(pts_in)):
            arc.append(arc[-1] + (pts_in[i] - pts_in[i - 1]).length)
        total_len = arc[-1] or 1.0
        res = []
        idx = 0
        for k in range(count):
            target = (k / (count - 1)) * total_len
            while idx < len(pts_in) - 2 and arc[idx + 1] < target:
                idx += 1
            span = max(1e-6, arc[idx + 1] - arc[idx])
            res.append(pts_in[idx].lerp(pts_in[idx + 1], (target - arc[idx]) / span))
        return res, total_len / max(1, count - 1)

    uni, ds = resample_uniform(out, n_samples)
    tang = [(uni[i + 1] - uni[i]).normalized() for i in range(n_samples - 1)]
    sigma = 11.5
    rad = int(sigma * 2.5)
    t_smooth = []
    for i in range(len(tang)):
        acc = Vector((0.0, 0.0, 0.0))
        for dk in range(-rad, rad + 1):
            src_i = max(0, min(len(tang) - 1, i + dk))
            w = math.exp(-0.5 * (dk / sigma) ** 2)
            acc += tang[src_i] * w
        t_smooth.append(acc.normalized())

    rebuilt = [out[0].copy()]
    for tv in t_smooth:
        rebuilt.append(rebuilt[-1] + tv * ds)
    return rebuilt


def arm_radius_at(arm, s):
    """Slender, graceful, long tapered octopus arm with plush unbroken rounded tip (> 2 voxels thick!)."""
    flare = 1.0 + 0.16 * math.pow(1.0 - s, 2.4)
    tip_r = max(0.106, arm["tip_r"])
    base = (arm["base_r"] * math.pow(1.0 - s, 1.16) + tip_r * math.pow(s, 0.85)) * flare
    # Keep last 5% plushly rounded (never pinching below 0.72 * tip_r -> prevents voxel-remesh shredding!)
    tip_round = math.sqrt(max(0.52, 1.0 - math.pow(smoothstep(0.95, 1.0, s), 2.0) * 0.48))
    return base * tip_round


def compute_arm_frames(spine, arm):
    """Continuous twist-free Bishop/parallel-transport frames with bottom-oriented N_under."""
    n = len(spine)
    tangents = []
    for i in range(n):
        p0 = spine[max(0, i - 1)]
        p1 = spine[min(n - 1, i + 1)]
        t = (p1 - p0).normalized()
        tangents.append(t)

    # Initial frame: underside points cleanly straight DOWN (-Z) at the central oral hub (t_16.5!)
    t0 = tangents[0]
    down = Vector((0.0, 0.0, -1.0))
    n0 = (down - t0 * down.dot(t0))
    if n0.length < 1e-4:
        n0 = Vector((0.0, -1.0, 0.0))
    n0.normalize()
    b0 = t0.cross(n0).normalized()

    frames = [(t0, b0, n0)]
    for i in range(1, n):
        tp, bp, np = frames[-1]
        ti = tangents[i]
        axis = tp.cross(ti)
        if axis.length > 1e-6:
            ang = math.acos(max(-1.0, min(1.0, tp.dot(ti))))
            rot = Quaternion(axis.normalized(), ang)
            ni = (rot @ np).normalized()
        else:
            ni = np.copy()
        ni = (ni - ti * ni.dot(ti)).normalized()
        bi = ti.cross(ni).normalized()
        frames.append((ti, bi, ni))

    # Apply subtle outward sucker roll after shoulder so cups read cleanly from front & 3/4!
    rolled = []
    bias = arm.get("sucker_roll", 0.0)
    for i, (ti, bi, ni) in enumerate(frames):
        s = i / (n - 1)
        ang = bias * smoothstep(0.14, 0.50, s)
        ca, sa = math.cos(ang), math.sin(ang)
        nb = (bi * ca + ni * sa).normalized()
        nn = (-bi * sa + ni * ca).normalized()
        rolled.append((ti, nb, nn))
    return rolled


def make_tube_obj(name, spine, frames, arm, radial_segs=18):
    bm = bmesh.new()
    rings = []
    n = len(spine)
    for i in range(n):
        s = i / (n - 1)
        rad = arm_radius_at(arm, s)
        p = spine[i]
        ti, bi, ni = frames[i]
        ring = []
        for j in range(radial_segs):
            a = (j / radial_segs) * math.tau
            ca, sa = math.cos(a), math.sin(a)
            # Broad flat muscular ribbon underside cradling suckers, rounding smoothly to cylindrical near tip!
            w_scale = 1.0 + 0.28 * (1.0 - s * 0.48)
            tip_round_h = 0.72 + 0.20 * smoothstep(0.62, 0.96, s)
            h_scale = tip_round_h if sa > 0.0 else 0.96  # +ni is underside (-Z initially!)
            offset = bi * (ca * rad * w_scale) + ni * (sa * rad * h_scale)
            ring.append(bm.verts.new(p + offset))
        rings.append(ring)

    for i in range(n - 1):
        for j in range(radial_segs):
            jn = (j + 1) % radial_segs
            bm.faces.new((rings[i][j], rings[i][jn], rings[i + 1][jn], rings[i + 1][j]))

    # Cap ends cleanly for watertight voxel remesh!
    c0 = bm.verts.new(spine[0] - frames[0][0] * 0.25)
    c1 = bm.verts.new(spine[-1] + frames[-1][0] * 0.04)
    for j in range(radial_segs):
        jn = (j + 1) % radial_segs
        bm.faces.new((c0, rings[0][jn], rings[0][j]))
        bm.faces.new((c1, rings[-1][j], rings[-1][jn]))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def add_ellipsoid(name, center, radii, rot_euler=(0.0, 0.0, 0.0), segs=32, rings=24):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segs, ring_count=rings, radius=1.0, location=center)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = radii
    obj.rotation_euler = rot_euler
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    return obj


def build_webbing_cone(spines):
    """Drapes continuous concave interbrachial webbing straight from just beneath the eyes (z~3.15m)
    diagonally onto ALL 8 arm dorsal curves (matches ref_normal_side.png: ZERO pipe, ZERO square lip!)."""
    order = sorted(range(len(spines)), key=lambda idx: math.atan2(spines[idx][8].y, spines[idx][8].x))
    objs = []
    for k in range(len(order)):
        ia = order[k]
        ib = order[(k + 1) % len(order)]
        sp_a, arm_a = spines[ia], ARM_DEFS[ia]
        sp_b, arm_b = spines[ib], ARM_DEFS[ib]
        bm = bmesh.new()
        u_segs, s_segs = 14, 16
        top_grid, bot_grid = [], []
        for j in range(s_segs + 1):
            sf = j / s_segs
            row_t, row_b = [], []
            for i in range(u_segs + 1):
                uf = i / u_segs
                arch_sin = math.sin(uf * math.pi)
                scallop = 1.0 - 0.48 * arch_sin
                idx_f = sf * 38.0 * scallop
                idx = min(len(sp_a) - 2, int(idx_f))
                frac = idx_f - idx
                pa = sp_a[idx].lerp(sp_a[idx + 1], frac)
                pb = sp_b[idx].lerp(sp_b[idx + 1], frac)
                rad_a = arm_radius_at(arm_a, idx_f / (len(sp_a) - 1))
                rad_b = arm_radius_at(arm_b, idx_f / (len(sp_b) - 1))
                rad = rad_a * (1.0 - uf) + rad_b * uf
                mid = pa.lerp(pb, uf)
                # Anchor flush on eye-turret/cheek rim and slope diagonally (~40 deg, ref_normal_side.png!)
                # straight out along all 8 arm dorsal backs — ZERO pipe, ZERO boxy shelf, ZERO muffin-top!
                dir_xy = Vector((mid.x, mid.y - 0.25, 0.0))
                if dir_xy.length > 1e-4:
                    dir_xy.normalize()
                neck_pt = Vector((dir_xy.x * 1.14, 0.72 + dir_xy.y * 1.26, 3.04))
                arm_top_z = mid.z + rad * (0.48 * (1.0 - sf * 0.22))
                t_xy = sf
                t_z = 1.0 - math.pow(1.0 - sf, 1.16)
                tx = neck_pt.x * (1.0 - t_xy) + mid.x * t_xy
                ty = neck_pt.y * (1.0 - t_xy) + mid.y * t_xy
                tz = neck_pt.z * (1.0 - t_z) + arm_top_z * t_z
                bot_z = mid.z - rad * (0.46 * (1.0 - sf * 0.52) + 0.06 * (1.0 - arch_sin))
                bx = tx * (0.82 + 0.18 * sf)
                by = ty * (0.82 + 0.18 * sf)
                row_t.append(bm.verts.new(Vector((tx, ty, tz))))
                row_b.append(bm.verts.new(Vector((bx, by, bot_z))))
            top_grid.append(row_t)
            bot_grid.append(row_b)

        for j in range(s_segs):
            for i in range(u_segs):
                bm.faces.new((top_grid[j][i], top_grid[j][i + 1], top_grid[j + 1][i + 1], top_grid[j + 1][i]))
                bm.faces.new((bot_grid[j][i], bot_grid[j + 1][i], bot_grid[j + 1][i + 1], bot_grid[j][i + 1]))
        for i in range(u_segs):
            bm.faces.new((top_grid[-1][i], bot_grid[-1][i], bot_grid[-1][i + 1], top_grid[-1][i + 1]))
            bm.faces.new((top_grid[0][i], top_grid[0][i + 1], bot_grid[0][i + 1], bot_grid[0][i]))
        for j in range(s_segs):
            bm.faces.new((top_grid[j][0], bot_grid[j][0], bot_grid[j + 1][0], top_grid[j + 1][0]))
            bm.faces.new((top_grid[j][-1], top_grid[j + 1][-1], bot_grid[j + 1][-1], bot_grid[j][-1]))

        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        mesh = bpy.data.meshes.new(f"Web_{k}")
        bm.to_mesh(mesh)
        bm.free()
        obj = bpy.data.objects.new(f"Web_{k}", mesh)
        bpy.context.collection.objects.link(obj)
        objs.append(obj)
    return objs


def make_flared_body_cone(name="FlaredBodyUmbrella"):
    """Compact inner body core buried strictly inside the concave webbing tent so the outer
    silhouette is 100% driven by the natural sloping eye-to-arm webbing."""
    rings_spec = [
        ( 3.35,  0.98, 1.18, 1.32, 0.00, 0.00, 0.00),
        ( 2.86,  0.86, 1.18, 1.32, 0.00, 0.00, 0.00),
        ( 2.34,  0.70, 1.24, 1.36, 0.00, 0.00, 0.00),
        ( 1.80,  0.52, 1.30, 1.40, 0.00, 0.00, 0.00),
        ( 1.26,  0.34, 1.36, 1.42, 0.00, 0.00, 0.00),
        ( 0.72,  0.18, 1.36, 1.40, 0.00, 0.00, 0.00),
        ( 0.22,  0.04, 1.32, 1.34, 0.00, 0.00, 0.00),
        (-0.24,  0.00, 1.14, 1.14, 0.00, 0.00, 0.00),
    ]
    segs = 48
    bm = bmesh.new()
    rings = []
    arm_angles = [math.atan2(a["pts"][0][1], a["pts"][0][0]) for a in ARM_DEFS]
    for cz, cy, rx, ry, flute, trough, arch_lift in rings_spec:
        ring = []
        for j in range(segs):
            ang = (j / segs) * math.tau
            best = 0.0
            for aa in arm_angles:
                diff = math.atan2(math.sin(ang - aa), math.cos(ang - aa))
                best = max(best, math.exp(-((diff / 0.30) ** 2)))
            rib = flute * best + trough * (1.0 - best)
            dz = arch_lift * (1.0 - best)
            sx = math.cos(ang) * rx * (1.0 + rib)
            sy = cy + math.sin(ang) * ry * (1.0 + rib)
            ring.append(bm.verts.new(Vector((sx, sy, cz + dz))))
        rings.append(ring)

    for i in range(len(rings) - 1):
        for j in range(segs):
            jn = (j + 1) % segs
            bm.faces.new((rings[i][j], rings[i][jn], rings[i + 1][jn], rings[i + 1][j]))

    top_c = bm.verts.new(Vector((0.0, rings_spec[0][1], rings_spec[0][0] + 0.12)))
    bot_c = bm.verts.new(Vector((0.0, rings_spec[-1][1], rings_spec[-1][0] - 0.12)))
    for j in range(segs):
        jn = (j + 1) % segs
        bm.faces.new((top_c, rings[0][jn], rings[0][j]))
        bm.faces.new((bot_c, rings[-1][j], rings[-1][jn]))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def build_octopus_body_and_sculpt(spines, frames):
    parts = []
    # 1) Exact smooth horizontal egg mantle traced against overlay_check.png (Normal_movement 00:02)!
    parts.append(add_ellipsoid("MantleEgg",  (0.0,  3.62, 2.62), (2.10, 2.66, 1.66), rot_euler=(-0.18, 0.0, 0.0)))
    parts.append(add_ellipsoid("HeadBridge", (0.0,  1.28, 3.08), (1.66, 1.60, 1.24), rot_euler=(-0.26, 0.0, 0.0)))
    parts.append(add_ellipsoid("BrowBridge", (0.0,  0.80, 3.62), (1.42, 1.05, 0.66), rot_euler=(-0.20, 0.0, 0.0)))

    # Raised alert eye hoods with concentric circular skin rims matching screenshot_1798795593230.png
    for sgn, tag in ((-1.0, "L"), (1.0, "R")):
        out_dir = Vector((sgn * 0.86, -0.50, 0.04)).normalized()
        eye_c = Vector((sgn * 1.34, 0.86, 3.72))
        rot_eye = Vector((0.0, 0.0, 1.0)).rotation_difference(out_dir).to_matrix().to_4x4()
        parts.append(add_ellipsoid(
            f"EyeTurret_{tag}",
            (sgn * 1.18, 0.90, 3.74),
            (0.60, 0.78, 0.62),
            rot_euler=(0.12, sgn * -0.18, sgn * 0.14),
        ))
        # Continuous raised circular eyelid collar ringing the wide-awake eye!
        bm_r = bmesh.new()
        segs_u, segs_v = 28, 12
        ring_r, tube_r = 0.49, 0.115
        for iu in range(segs_u):
            au = (iu / segs_u) * math.tau
            cu, su = math.cos(au), math.sin(au)
            for iv in range(segs_v):
                av = (iv / segs_v) * math.tau
                cv, sv = math.cos(av), math.sin(av)
                rr = ring_r + tube_r * cv
                bm_r.verts.new(Vector((rr * cu, rr * su * 0.94, tube_r * sv * 1.15)))
        bm_r.verts.ensure_lookup_table()
        for iu in range(segs_u):
            iun = (iu + 1) % segs_u
            for iv in range(segs_v):
                ivn = (iv + 1) % segs_v
                v00 = bm_r.verts[iu * segs_v + iv]
                v10 = bm_r.verts[iun * segs_v + iv]
                v11 = bm_r.verts[iun * segs_v + ivn]
                v01 = bm_r.verts[iu * segs_v + ivn]
                bm_r.faces.new((v00, v10, v11, v01)).smooth = True
        bmesh.ops.transform(bm_r, matrix=Matrix.Translation(eye_c + out_dir * 0.16) @ rot_eye, verts=bm_r.verts)
        m_r = bpy.data.meshes.new(f"EyeRing_{tag}")
        bm_r.to_mesh(m_r)
        bm_r.free()
        o_r = bpy.data.objects.new(f"EyeRing_{tag}", m_r)
        bpy.context.collection.objects.link(o_r)
        parts.append(o_r)
        parts.append(add_ellipsoid(
            f"SiphonCollar_{tag}",
            (sgn * 1.58, 2.15, 2.34),
            (0.42, 0.54, 0.54),
            rot_euler=(0.24, 0.0, sgn * -0.22),
        ))

    # 2) Concave trumpet neck + scalloped diagonal interbrachial webbing melting right onto all 8 arms
    parts.append(make_flared_body_cone("FlaredBodyUmbrella"))
    parts.extend(build_webbing_cone(spines))
    parts.append(add_ellipsoid("OralHub", (0.0, -0.02, -0.02), (1.54, 1.56, 0.72)))

    # 3) 8 exact sweeping S-curve tentacles traced from grid_ref.png!
    for i, arm in enumerate(ARM_DEFS):
        parts.append(make_tube_obj(f"ArmCore_{i}", spines[i], frames[i], arm, radial_segs=22))

    # Join all body parts -> Voxel Remesh into ONE continuous organic ZBrush-like mesh!
    bpy.ops.object.select_all(action='DESELECT')
    for o in parts:
        o.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    body = bpy.context.active_object
    body.name = "OctopusBody"
    # Snap origin to world (0,0,0) so local vertex coords match world arm/oral coordinates 1:1!
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    rem = body.modifiers.new("Remesh", type='REMESH')
    rem.mode = 'VOXEL'
    rem.voxel_size = 0.082
    rem.use_smooth_shade = True
    bpy.ops.object.modifier_apply(modifier=rem.name)

    # Gentle smooth passes melt voxel steps & neck-to-web slope organically without shrinking tips!
    sm = body.modifiers.new("Smooth", type='SMOOTH')
    sm.factor = 0.48
    sm.iterations = 10
    bpy.ops.object.modifier_apply(modifier=sm.name)

    # Carve wide-awake round-oval eye sockets inside the concentric raised rims!
    eye_centers = {}
    for sgn, tag in ((-1.0, "L"), (1.0, "R")):
        out_dir = Vector((sgn * 0.86, -0.50, 0.04)).normalized()
        eye_c = Vector((sgn * 1.34, 0.86, 3.72))
        yaw_z = math.atan2(out_dir.y, out_dir.x)
        cutter = add_ellipsoid(
            f"SocketCut_{tag}",
            tuple(eye_c + out_dir * 0.26),
            (0.42, 0.46, 0.43),
            rot_euler=(0.0, 0.0, yaw_z),
        )
        bm_mod = body.modifiers.new(f"Cut_{tag}", type='BOOLEAN')
        bm_mod.operation = 'DIFFERENCE'
        bm_mod.object = cutter
        bm_mod.solver = 'FLOAT'
        bpy.context.view_layer.objects.active = body
        bpy.ops.object.modifier_apply(modifier=bm_mod.name)
        bpy.data.objects.remove(cutter, do_unlink=True)
        eye_centers[tag] = eye_c

    # Carve a gentle recessed central mouth/beak star dimple on the underside hub
    beak_cut = add_ellipsoid("BeakCut", (0.0, -0.05, -0.68), (0.38, 0.38, 0.22))
    bm_beak = body.modifiers.new("Cut_Beak", type='BOOLEAN')
    bm_beak.operation = 'DIFFERENCE'
    bm_beak.object = beak_cut
    bm_beak.solver = 'FLOAT'
    bpy.context.view_layer.objects.active = body
    bpy.ops.object.modifier_apply(modifier=bm_beak.name)
    bpy.data.objects.remove(beak_cut, do_unlink=True)

    # Gentle post-boolean smooth pass preserves plush rounded tips & crisp brows
    sm2 = body.modifiers.new("Smooth2", type='SMOOTH')
    sm2.factor = 0.40
    sm2.iterations = 4
    bpy.ops.object.modifier_apply(modifier=sm2.name)

    # Decimate slightly to sleek game-ready ~64k tris while preserving plush unbroken tips
    dec = body.modifiers.new("Decimate", type='DECIMATE')
    dec.ratio = min(1.0, 34000.0 / max(1, len(body.data.polygons)))
    bpy.ops.object.modifier_apply(modifier=dec.name)

    body.data.name = "OctopusBody"
    body.data.validate(verbose=False)
    for p in body.data.polygons:
        p.use_smooth = True

    return body, eye_centers


def build_eyeballs(eye_centers):
    """Builds wide-awake glossy round-oval octopus eyes cradled inside concentric skin rings
    matching screenshot_1798795593230.png."""
    bm = bmesh.new()
    for sgn, tag in ((-1.0, "L"), (1.0, "R")):
        c = eye_centers[tag]
        out_dir = Vector((sgn * 0.86, -0.50, 0.04)).normalized()
        rot = Vector((0.0, 0.0, 1.0)).rotation_difference(out_dir).to_matrix().to_4x4()
        mat = Matrix.Translation(c + out_dir * 0.08) @ rot @ Matrix.Diagonal((0.49, 0.46, 0.49, 1.0))
        bmesh.ops.create_uvsphere(bm, u_segments=28, v_segments=18, radius=1.0, matrix=mat)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("OctopusEyes")
    bm.to_mesh(mesh)
    bm.free()
    uv_layer = mesh.uv_layers.new(name="UVMap")
    for poly in mesh.polygons:
        poly.use_smooth = True
        for li in poly.loop_indices:
            v = mesh.vertices[mesh.loops[li].vertex_index].co
            sgn = -1.0 if v.x < 0.0 else 1.0
            c = eye_centers["L" if sgn < 0 else "R"]
            out_dir = Vector((sgn * 0.86, -0.50, 0.04)).normalized()
            right = Vector((0.0, 0.0, 1.0)).cross(out_dir).normalized()
            up = out_dir.cross(right).normalized()
            d = (v - (c + out_dir * 0.08)).normalized()
            u = 0.5 + d.dot(right) * 0.5
            w = 0.5 + d.dot(up) * 0.5
            uv_layer.data[li].uv = (u, w)
    obj = bpy.data.objects.new("OctopusEyes", mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def build_suckers(spines, frames):
    """Builds ~320 thick-rimmed fleshy 3D cup suckers pressed flush onto the underside of all 8 arms.
    Returns (suckers_obj, sucker_meta) where sucker_meta maps each vertex index to exact (arm_idx, s)
    so skinning NEVER leaks across tight spiral coil turns!"""
    bm = bmesh.new()
    sucker_meta = []  # parallel to vertex creation order
    sides = 14
    profile = [
        (0.78, -0.45, 0.36),  # deeply buried root inside arm underside (zero floating tip dots!)
        (1.04,  0.06, 0.78),  # plump wide outer shoulder
        (1.10,  0.22, 1.00),  # broad flat fleshy ivory-cream rim (matching Normal_movement 00:02!)
        (0.66,  0.23, 0.96),  # wide soft beveled inner lip
        (0.42,  0.05, 0.18),  # shallow rosy-amber suction pit
        (0.05,  0.03, 0.06),  # center throat
    ]
    color_layer = bm.loops.layers.float_color.new("Col")
    for arm_idx, arm in enumerate(ARM_DEFS):
        sp = spines[arm_idx]
        fr = frames[arm_idx]
        n = len(sp)
        pairs = 18
        for p in range(pairs):
            for row in range(2):
                # 18 plump alternating pairs tucked cleanly inside arm tips (s = 0.08..0.86)!
                s = 0.08 + ((p + row * 0.48) / pairs) * 0.78
                if s > 0.86:
                    continue
                idx = min(n - 1, int(s * (n - 1)))
                arm_r = arm_radius_at(arm, s)
                ti, bi, ni = fr[idx]
                side_sgn = -1.0 if row == 0 else 1.0
                cup_n = (ni * 0.96 + bi * (0.24 * side_sgn)).normalized()
                cup_b = (bi - cup_n * bi.dot(cup_n)).normalized()
                cup_t = cup_n.cross(cup_b).normalized()

                inner_taper = 0.62 + 0.38 * smoothstep(0.06, 0.17, s)
                tip_taper = 1.0 - 0.48 * smoothstep(0.66, 0.86, s)
                bury_frac = 0.68 - 0.10 * smoothstep(0.60, 0.86, s)
                center = sp[idx] + ni * (arm_r * bury_frac) + bi * (side_sgn * arm_r * 0.40)
                cup_boost = 0.54 if arm["name"] == "MFR" else 0.48
                cup_r = max(0.032, arm_r * cup_boost * inner_taper * tip_taper)
                cup_h = max(0.018, arm_r * 0.24 * inner_taper * tip_taper)

                rings = []
                for rf, hf, ca in profile:
                    ring = []
                    for k in range(sides):
                        ang = (k / sides) * math.tau
                        pt = center + cup_n * (cup_h * hf) + cup_b * (math.cos(ang) * cup_r * rf) + cup_t * (math.sin(ang) * cup_r * rf)
                        ring.append((bm.verts.new(pt), ca))
                        sucker_meta.append((arm_idx, s, pt.copy()))
                    rings.append(ring)

                for ri in range(len(rings) - 1):
                    r0, r1 = rings[ri], rings[ri + 1]
                    for k in range(sides):
                        kn = (k + 1) % sides
                        f = bm.faces.new((r0[k][0], r0[kn][0], r1[kn][0], r1[k][0]))
                        f.smooth = True
                        vals = (r0[k][1], r0[kn][1], r1[kn][1], r1[k][1])
                        for loop, val in zip(f.loops, vals):
                            # Bright creamy ivory-peach rims contrasting against rich terracotta skin (00:02!)
                            cr = 0.42 + 0.56 * val
                            cg = 0.24 + 0.54 * val
                            cb = 0.15 + 0.45 * val
                            loop[color_layer] = (cr, cg, cb, 1.0)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("OctopusSuckers")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new("OctopusSuckers", mesh)
    bpy.context.collection.objects.link(obj)
    return obj, sucker_meta


def assign_underside_vertex_mask(body, spines, frames):
    """Stores smooth underside peach-flesh mask 'Col' and beak-pit occlusion 'MouthAO' (18-17-46.mp4 00:16)."""
    mesh = body.data
    col = mesh.color_attributes.new(name="Col", type='FLOAT_COLOR', domain='POINT')
    mao = mesh.color_attributes.new(name="MouthAO", type='FLOAT_COLOR', domain='POINT')
    # Sample arm underside centers for smooth exact blending across all arms + central oral star!
    arm_pts = []
    for ai, arm in enumerate(ARM_DEFS):
        sp = spines[ai]
        fr = frames[ai]
        for i in range(0, len(sp), 3):
            s = i / (len(sp) - 1)
            r = arm_radius_at(arm, s)
            arm_pts.append((sp[i], fr[i][2], r))

    for vi, v in enumerate(mesh.vertices):
        co = v.co
        no = v.normal
        # Recessed beak/mouth dimple darkening right at BeakCut (0.0, -0.05, -0.68)
        mouth_d = math.hypot(co.x, co.y + 0.05)
        pit = 1.0 - 0.78 * smoothstep(0.55, 0.14, mouth_d) * smoothstep(-0.15, -0.68, co.z)
        mao.data[vi].color = (pit, pit, pit, 1.0)
        # Keep peach underside strictly on ventral arm strips & oral star (co.z < 1.05)
        if co.z > 1.05:
            col.data[vi].color = (0.0, 0.0, 0.0, 1.0)
            continue
        best = 0.0
        for p, ni, r in arm_pts:
            dv = co - p
            d2 = dv.length_squared
            if d2 > (r * 1.48) ** 2:
                continue
            proj = dv.normalized().dot(ni) if d2 > 1e-6 else 0.0
            m = smoothstep(0.28, 0.78, proj) * smoothstep(r * 1.48, r * 0.90, math.sqrt(d2))
            if m > best:
                best = m
        oral_d = math.hypot(co.x, co.y)
        oral = smoothstep(4.4, 0.8, oral_d) * smoothstep(0.28, -0.25, no.z) * smoothstep(0.60, -0.25, co.z)
        height_guard = smoothstep(1.05, 0.15, co.z)
        under = max(best * smoothstep(0.36, -0.18, no.z), oral) * height_guard
        col.data[vi].color = (under, under, under, 1.0)


def configure_gpu_cycles(scene, fallback_threads=4):
    """Enables Cycles GPU (OptiX/CUDA/HIP/oneAPI) whenever Blender ships GPU kernels.
    If the distro Blender build exposes only CPU devices, caps CPU threads so baking
    cannot saturate all cores and trip CPU thermal limits."""
    scene.render.engine = 'CYCLES'
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        for dev_type in ("CUDA", "OPTIX", "HIP", "ONEAPI"):
            try:
                prefs.compute_device_type = dev_type
                prefs.refresh_devices()
            except Exception:
                continue
            gpu_devices = [d for d in prefs.devices if d.type == dev_type]
            if gpu_devices:
                for d in prefs.devices:
                    d.use = (d.type == dev_type)
                scene.cycles.device = 'GPU'
                print(f"CYCLES_DEVICE: GPU ({dev_type}: {[d.name for d in gpu_devices]})")
                return True
    except Exception as exc:
        print(f"CYCLES_GPU_PROBE_ERR: {exc}")

    scene.cycles.device = 'CPU'
    scene.render.threads_mode = 'FIXED'
    scene.render.threads = fallback_threads
    print(f"CYCLES_DEVICE: CPU fallback (no GPU kernels in this Blender build; capped at {fallback_threads} threads)")
    return False


def build_body_material_and_bake(body):
    """Builds vivid burnt-orange Voronoi-cracked octopus shader & bakes 1024x1024 PBR maps."""
    # Fast Smart UV Project for seamless baking into glTF!
    bpy.ops.object.select_all(action='DESELECT')
    body.select_set(True)
    bpy.context.view_layer.objects.active = body
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(66.0), island_margin=0.008)
    bpy.ops.object.mode_set(mode='OBJECT')

    mat = bpy.data.materials.new("OctopusSkinMat")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = 0.42
    bsdf.inputs["Specular IOR Level"].default_value = 0.48
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    # Organic mottled reddish-chestnut & golden-sand octopus skin matching Normal_movement (00:02) — NO hard Voronoi lava tiles!
    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    macro_noise = nt.nodes.new("ShaderNodeTexNoise")
    macro_noise.inputs["Scale"].default_value = 1.15
    macro_noise.inputs["Detail"].default_value = 6.0
    macro_noise.inputs["Roughness"].default_value = 0.62
    nt.links.new(tex_coord.outputs["Object"], macro_noise.inputs["Vector"])

    vor1 = nt.nodes.new("ShaderNodeTexVoronoi")
    vor1.feature = 'F1'
    vor1.inputs["Scale"].default_value = 3.2
    nt.links.new(tex_coord.outputs["Object"], vor1.inputs["Vector"])

    vor2 = nt.nodes.new("ShaderNodeTexNoise")
    vor2.inputs["Scale"].default_value = 6.5
    vor2.inputs["Detail"].default_value = 6.0
    vor2.inputs["Roughness"].default_value = 0.58
    nt.links.new(tex_coord.outputs["Object"], vor2.inputs["Vector"])

    fine_noise = nt.nodes.new("ShaderNodeTexNoise")
    fine_noise.inputs["Scale"].default_value = 14.0
    fine_noise.inputs["Detail"].default_value = 6.0
    nt.links.new(tex_coord.outputs["Object"], fine_noise.inputs["Vector"])

    crack_ramp1 = nt.nodes.new("ShaderNodeValToRGB")
    crack_ramp1.color_ramp.elements[0].position = 0.28
    crack_ramp1.color_ramp.elements[0].color = (0.20, 0.042, 0.014, 1.0)  # deep rich russet-mahogany shadows
    crack_ramp1.color_ramp.elements[1].position = 0.72
    crack_ramp1.color_ramp.elements[1].color = (0.62, 0.155, 0.042, 1.0)  # saturated terracotta-amber octopus flesh
    nt.links.new(macro_noise.outputs["Fac"], crack_ramp1.inputs["Fac"])

    crack_ramp2 = nt.nodes.new("ShaderNodeValToRGB")
    crack_ramp2.color_ramp.elements[0].position = 0.26
    crack_ramp2.color_ramp.elements[0].color = (0.48, 0.118, 0.032, 1.0)
    crack_ramp2.color_ramp.elements[1].position = 0.78
    crack_ramp2.color_ramp.elements[1].color = (0.94, 0.50, 0.24, 1.0)    # warm copper-cream speckled mottling (00:02!)
    nt.links.new(vor2.outputs["Fac"], crack_ramp2.inputs["Fac"])

    dorsal_mix = nt.nodes.new("ShaderNodeMix")
    dorsal_mix.data_type = 'RGBA'
    dorsal_mix.blend_type = 'MIX'
    dorsal_mix.inputs["Factor"].default_value = 0.42
    nt.links.new(crack_ramp1.outputs["Color"], dorsal_mix.inputs[6])
    nt.links.new(crack_ramp2.outputs["Color"], dorsal_mix.inputs[7])

    # Delicate pale-ivory mantle mottling & organic skin papillae texture
    speck_ramp = nt.nodes.new("ShaderNodeValToRGB")
    speck_ramp.color_ramp.elements[0].position = 0.08
    speck_ramp.color_ramp.elements[0].color = (0.98, 0.84, 0.72, 1.0)
    speck_ramp.color_ramp.elements[1].position = 0.42
    speck_ramp.color_ramp.elements[1].color = (0.0, 0.0, 0.0, 1.0)
    nt.links.new(vor1.outputs["Distance"], speck_ramp.inputs["Fac"])

    mottle_ramp = nt.nodes.new("ShaderNodeValToRGB")
    mottle_ramp.color_ramp.elements[0].position = 0.28
    mottle_ramp.color_ramp.elements[0].color = (0.72, 0.64, 0.58, 1.0)
    mottle_ramp.color_ramp.elements[1].position = 0.76
    mottle_ramp.color_ramp.elements[1].color = (1.16, 1.08, 0.98, 1.0)
    nt.links.new(fine_noise.outputs["Fac"], mottle_ramp.inputs["Fac"])

    dorsal_fin = nt.nodes.new("ShaderNodeMix")
    dorsal_fin.data_type = 'RGBA'
    dorsal_fin.blend_type = 'MULTIPLY'
    dorsal_fin.inputs["Factor"].default_value = 0.72
    nt.links.new(dorsal_mix.outputs[2], dorsal_fin.inputs[6])
    nt.links.new(mottle_ramp.outputs["Color"], dorsal_fin.inputs[7])

    dorsal_spec = nt.nodes.new("ShaderNodeMix")
    dorsal_spec.data_type = 'RGBA'
    dorsal_spec.blend_type = 'SCREEN'
    dorsal_spec.inputs["Factor"].default_value = 0.16
    nt.links.new(dorsal_fin.outputs[2], dorsal_spec.inputs[6])
    nt.links.new(speck_ramp.outputs["Color"], dorsal_spec.inputs[7])

    # Blend seamlessly into soft fleshy peach-tan underside using vertex color mask 'Col'!
    vcol = nt.nodes.new("ShaderNodeVertexColor")
    vcol.layer_name = "Col"

    under_col = nt.nodes.new("ShaderNodeValToRGB")
    under_col.color_ramp.elements[0].position = 0.22
    under_col.color_ramp.elements[0].color = (0.74, 0.42, 0.26, 1.0)
    under_col.color_ramp.elements[1].position = 0.78
    under_col.color_ramp.elements[1].color = (0.92, 0.64, 0.44, 1.0)
    nt.links.new(fine_noise.outputs["Fac"], under_col.inputs["Fac"])

    skin_mix = nt.nodes.new("ShaderNodeMix")
    skin_mix.data_type = 'RGBA'
    nt.links.new(vcol.outputs["Color"], skin_mix.inputs["Factor"])
    nt.links.new(dorsal_spec.outputs[2], skin_mix.inputs[6])
    nt.links.new(under_col.outputs["Color"], skin_mix.inputs[7])

    mao_col = nt.nodes.new("ShaderNodeVertexColor")
    mao_col.layer_name = "MouthAO"
    ao_mul = nt.nodes.new("ShaderNodeMix")
    ao_mul.data_type = 'RGBA'
    ao_mul.blend_type = 'MULTIPLY'
    ao_mul.inputs["Factor"].default_value = 1.0
    nt.links.new(skin_mix.outputs[2], ao_mul.inputs[6])
    nt.links.new(mao_col.outputs["Color"], ao_mul.inputs[7])

    nt.links.new(ao_mul.outputs[2], bsdf.inputs["Base Color"])

    # Tactile Voronoi crack + papillae bump!
    bump_comb = nt.nodes.new("ShaderNodeMath")
    bump_comb.operation = 'MULTIPLY_ADD'
    bump_comb.inputs[1].default_value = 0.45
    nt.links.new(vor1.outputs["Distance"], bump_comb.inputs[0])
    nt.links.new(vor2.outputs["Fac"], bump_comb.inputs[2])

    bump_comb2 = nt.nodes.new("ShaderNodeMath")
    bump_comb2.operation = 'MULTIPLY_ADD'
    bump_comb2.inputs[1].default_value = 0.25
    nt.links.new(fine_noise.outputs["Fac"], bump_comb2.inputs[0])
    nt.links.new(bump_comb.outputs["Value"], bump_comb2.inputs[2])

    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.42
    bump.inputs["Distance"].default_value = 0.09
    nt.links.new(bump_comb2.outputs["Value"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

    body.data.materials.append(mat)

    # Bake 1024x1024 Base Color (via temporary emit!) + Normal map.
    # bpy.ops.object.bake requires Cycles; auto-select GPU when available, else cap CPU threads.
    scene = bpy.context.scene
    configure_gpu_cycles(scene, fallback_threads=4)
    scene.cycles.samples = 1
    scene.render.bake.margin = 6

    res = 1024
    col_img = bpy.data.images.new("octopus_albedo", width=res, height=res, alpha=False)
    nrm_img = bpy.data.images.new("octopus_normal", width=res, height=res, alpha=False)
    nrm_img.colorspace_settings.name = 'Non-Color'

    bake_tex = nt.nodes.new("ShaderNodeTexImage")
    bake_tex.select = True
    nt.nodes.active = bake_tex

    # 1) Emit-bake exact unlit Base Color (including ventral peach star + MouthAO beak pit!)
    emit = nt.nodes.new("ShaderNodeEmission")
    nt.links.new(ao_mul.outputs[2], emit.inputs["Color"])
    nt.links.new(emit.outputs["Emission"], out.inputs["Surface"])
    bake_tex.image = col_img
    bpy.ops.object.bake(type='EMIT')

    # 2) Restore Principled BSDF & bake tangent Normal map
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    bake_tex.image = nrm_img
    bpy.ops.object.bake(type='NORMAL', normal_space='TANGENT')

    # Pack baked images straight into the material for clean self-contained GLB export!
    col_img.pack()
    nrm_img.pack()

    # Replace procedural graph with clean glTF-native Principled BSDF + baked textures
    nt.nodes.clear()
    out2 = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf2 = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf2.inputs["Roughness"].default_value = 0.40
    bsdf2.inputs["Specular IOR Level"].default_value = 0.50
    t_col = nt.nodes.new("ShaderNodeTexImage")
    t_col.image = col_img
    t_nrm = nt.nodes.new("ShaderNodeTexImage")
    t_nrm.image = nrm_img
    nrm_node = nt.nodes.new("ShaderNodeNormalMap")
    nrm_node.inputs["Strength"].default_value = 1.0
    nt.links.new(t_col.outputs["Color"], bsdf2.inputs["Base Color"])
    nt.links.new(t_nrm.outputs["Color"], nrm_node.inputs["Color"])
    nt.links.new(nrm_node.outputs["Normal"], bsdf2.inputs["Normal"])
    nt.links.new(bsdf2.outputs["BSDF"], out2.inputs["Surface"])


def build_sucker_material(suckers):
    mat = bpy.data.materials.new("OctopusSuckersMat")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = 0.36
    vcol = nt.nodes.new("ShaderNodeVertexColor")
    vcol.layer_name = "Col"
    nt.links.new(vcol.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    suckers.data.materials.append(mat)


def build_eye_material(eyes):
    """Paints wide-awake alert octopus eye with big glossy round-oval pitch-black pupil,
    crisp pale-gold concentric iris ring, warm amber-bronze striations, and dark outer rim
    matching screenshot_1798795593230.png."""
    res = 512
    img = bpy.data.images.new("octopus_eye", width=res, height=res, alpha=False)
    px = []
    for y in range(res):
        v = (y / (res - 1)) * 2.0 - 1.0
        for x in range(res):
            u = (x / (res - 1)) * 2.0 - 1.0
            r = math.hypot(u * 1.0, v * 1.04)
            ang = math.atan2(v, u)

            # Fine organic radial iris striations + subtle mottling
            fib = (0.5 + 0.5 * math.sin(ang * 26.0 + r * 8.0) * 0.45
                       + 0.5 * math.sin(ang * 52.0 - r * 14.0) * 0.35
                       + 0.5 * math.sin(u * 34.0 + math.sin(v * 24.0) * 1.2) * 0.20)
            mottle = 0.88 + 0.18 * (0.5 + 0.5 * math.sin(u * 21.0 + v * 17.0) * math.cos(v * 29.0 - u * 15.0))

            # Wide-awake warm amber-bronze iris (zero sleepy upper droop shadow!)
            iris_t = clamp01(1.0 - r / 0.72)
            cr = (0.48 + 0.26 * iris_t) * (0.86 + 0.18 * fib) * mottle
            cg = (0.35 + 0.22 * iris_t) * (0.84 + 0.20 * fib) * mottle
            cb = (0.17 + 0.13 * iris_t) * (0.82 + 0.18 * fib) * mottle

            # Crisp bright ivory-gold concentric ring framing the big alert black pupil
            bright_ring = math.exp(-((r - 0.33) / 0.085) ** 2) * 0.44
            cr = clamp01(cr + bright_ring * 0.86)
            cg = clamp01(cg + bright_ring * 0.78)
            cb = clamp01(cb + bright_ring * 0.56)

            # Dark concentric mid-outer iris crease + espresso outer sclera rim
            outer_ring = smoothstep(0.45, 0.72, r)
            cr = cr * (1.0 - outer_ring * 0.80) + 0.06 * (outer_ring * 0.80)
            cg = cg * (1.0 - outer_ring * 0.82) + 0.04 * (outer_ring * 0.82)
            cb = cb * (1.0 - outer_ring * 0.84) + 0.03 * (outer_ring * 0.84)

            # Thin subtle bright outer halo matching concentric engraved ring look
            halo_ring = math.exp(-((r - 0.62) / 0.045) ** 2) * 0.18
            cr = clamp01(cr + halo_ring * 0.72)
            cg = clamp01(cg + halo_ring * 0.58)
            cb = clamp01(cb + halo_ring * 0.36)

            # Big wide-awake glossy pitch-black round-oval pupil (NOT a sleepy narrow slit!)
            pr = math.hypot(u / 0.255, v / 0.235)
            pupil_mask = 1.0 - smoothstep(0.92, 1.04, pr)
            cr = cr * (1.0 - pupil_mask) + 0.008 * pupil_mask
            cg = cg * (1.0 - pupil_mask) + 0.010 * pupil_mask
            cb = cb * (1.0 - pupil_mask) + 0.016 * pupil_mask

            px.extend((clamp01(cr), clamp01(cg), clamp01(cb), 1.0))
    img.pixels.foreach_set(px)
    img.pack()

    mat = bpy.data.materials.new("OctopusEyeMat")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = 0.06
    bsdf.inputs["Metallic"].default_value = 0.24
    bsdf.inputs["Specular IOR Level"].default_value = 0.92
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    eyes.data.materials.append(mat)


def dist_to_segment(p, a, b):
    ab = b - a
    denom = ab.length_squared
    if denom < 1e-8:
        return (p - a).length
    t = max(0.0, min(1.0, (p - a).dot(ab) / denom))
    proj = a + ab * t
    return (p - proj).length


# 14 evenly spaced smooth joints per arm (eliminates curvature jump where bone length dropped abruptly at s=0.64) -> 113 bones total.
BONE_STOPS = [round(i / 14.0, 4) for i in range(15)]


def compute_arm_bone_stops(sp, n_bones=14):
    """Places 14 EQUAL arc-length joints along the faired tentacle spine so animation curvature
    (deg/meter) stays strictly uniform — zero tiny mid-arm bone clusters creating hockey-stick knees!"""
    n = len(sp)
    cum = [0.0]
    for i in range(1, n):
        cum.append(cum[-1] + (sp[i] - sp[i - 1]).length)
    total = cum[-1] or 1.0
    stops = [0.0]
    for k in range(1, n_bones):
        target = (k / n_bones) * total
        idx = 0
        while idx < n - 2 and cum[idx + 1] < target:
            idx += 1
        span = max(1e-6, cum[idx + 1] - cum[idx])
        frac = (target - cum[idx]) / span
        stops.append((idx + frac) / (n - 1))
    stops.append(1.0)
    return stops


def gaussian_arm_chain_weights(arm_idx, s_val, bone_stops):
    """Wide silky Gaussian weights across equal-length bones (sigma=1.15 bones) so every bend
    deforms continuously like boneless muscle with zero hinge creases."""
    n_bones = len(bone_stops) - 1
    # Map parametric s_val smoothly into continuous bone coordinate u in [0, n_bones]
    u = 0.0
    for j in range(n_bones):
        s0, s1 = bone_stops[j], bone_stops[j + 1]
        if s_val <= s1 or j == n_bones - 1:
            u = j + clamp01((s_val - s0) / max(1e-6, s1 - s0))
            break
    sigma_j = 1.15
    scored = []
    for j in range(n_bones):
        d = (u - (j + 0.5)) / sigma_j
        w = math.exp(-0.5 * d * d)
        scored.append((w, f"Arm_{arm_idx}_{j}"))
    scored.sort(key=lambda kv: kv[0], reverse=True)
    return scored[:4]


def build_rig_and_weights(body, eyes, suckers, sucker_meta, spines):
    """Creates Root + 8x14 tentacle bone chains (113 bones) with strict per-arm parametric skinning
    so coiled spiral tips bend silky smooth with zero tearing, kinking, or cross-coil bleed."""
    arm_data = bpy.data.armatures.new("OctopusRigData")
    rig = bpy.data.objects.new("OctopusRig", arm_data)
    bpy.context.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode='EDIT')

    eb = arm_data.edit_bones
    root_bone = eb.new("Root")
    root_bone.head = Vector((0.0, 0.25, 0.40))
    root_bone.tail = Vector((0.0, 1.05, 4.20))

    def sample_spine(sp, sv):
        f = clamp01(sv) * (len(sp) - 1)
        i0 = min(len(sp) - 1, int(f))
        i1 = min(len(sp) - 1, i0 + 1)
        return sp[i0].lerp(sp[i1], f - i0)

    n_bones = len(BONE_STOPS) - 1
    arm_stops = [compute_arm_bone_stops(sp, n_bones) for sp in spines]
    arm_bone_names = []
    for ai, sp in enumerate(spines):
        stops = arm_stops[ai]
        parent = root_bone
        for j in range(n_bones):
            h = sample_spine(sp, stops[j])
            t = sample_spine(sp, stops[j + 1])
            if (t - h).length < 0.04:
                t = h + Vector((0.0, 0.0, -0.06))
            bname = f"Arm_{ai}_{j}"
            bone = eb.new(bname)
            bone.head = h
            bone.tail = t
            bone.parent = parent
            bone.use_connect = (j > 0)
            parent = bone
            arm_bone_names.append(bname)

    bpy.ops.object.mode_set(mode='OBJECT')

    for obj in (body, eyes, suckers):
        obj.parent = rig
        mod = obj.modifiers.new("Armature", type='ARMATURE')
        mod.object = rig

    # 1) Eyes strictly rigid on Root
    vg_eye = eyes.vertex_groups.new(name="Root")
    vg_eye.add(list(range(len(eyes.data.vertices))), 1.0, 'REPLACE')

    # 2) Suckers: exact creation-time (arm_idx, s, pt) guarantees ZERO cross-coil distortion AND
    #    uses the IDENTICAL oral_r collar_blend + s_blend formula as the body skin directly underneath
    #    so inner cups NEVER detach or slice through stretched flesh when an arm whips overhead!
    s_vgs = {name: suckers.vertex_groups.new(name=name) for name in (["Root"] + arm_bone_names)}
    for vi, (ai, sv, pt) in enumerate(sucker_meta):
        # Use 3D distance from oral hub so coiled tips curling back underneath (e.g. FR at Z=-2.7m)
        # never get nailed rigidly to Root!
        oral_d = pt.length
        collar_blend = 1.0 if sv > 0.24 else smoothstep(0.85, 2.45, oral_d)
        s_blend = smoothstep(0.05, 0.16, sv)
        arm_blend_s = collar_blend * s_blend
        root_ws = 1.0 - arm_blend_s
        arm_w = gaussian_arm_chain_weights(ai, sv, arm_stops[ai])
        if root_ws > 0.008:
            arm_w = arm_w[:3]
            s_vgs["Root"].add([vi], root_ws, 'REPLACE')
        wsum = sum(w for w, _n in arm_w) or 1.0
        for w, bname in arm_w:
            nw = (w / wsum) * arm_blend_s
            if nw > 0.004:
                s_vgs[bname].add([vi], nw, 'REPLACE')

    # 3) Body: pre-sample dense spine curves with (arm_idx, s, radius) so every vertex binds cleanly
    #    to its winning arm's local Gaussian chain (wide gentle blend prevents sharp robotic elbow kinks!).
    spine_samples = []
    for ai, (arm, sp) in enumerate(zip(ARM_DEFS, spines)):
        n = len(sp)
        for i in range(n):
            sv = i / (n - 1)
            spine_samples.append((ai, sv, sp[i], max(0.14, arm_radius_at(arm, sv))))

    b_vgs = {name: body.vertex_groups.new(name=name) for name in (["Root"] + arm_bone_names)}
    for vi, v in enumerate(body.data.vertices):
        co = v.co
        oral_r = math.hypot(co.x, co.y)
        oral_d = co.length
        # Hard-lock ONLY the upper head/mantle/eyes footprint and 3D central oral hub straight to Root
        # (NEVER nail soaring/curled outer arm tips rising above Z=2.10m like MFR to Root!)
        in_head_footprint = abs(co.x) < 2.65 and -1.2 < co.y < 6.85
        if (co.z > 2.10 and in_head_footprint) or oral_d < 0.85:
            b_vgs["Root"].add([vi], 1.0, 'REPLACE')
            continue

        # Track BOTH nearest arm AND 2nd-nearest arm so thin scalloped arches between adjacent arms
        # remain anchored to Root instead of stretching like glue when one arm lifts!
        best_score = 1e9
        second_score = 1e9
        best_ai = -1
        best_s = 0.0
        for ai, sv, pt, rad in spine_samples:
            d = (co - pt).length
            score = d / (rad + 0.14)
            if score < best_score:
                if ai != best_ai:
                    second_score = best_score
                best_score = score
                best_ai = ai
                best_s = sv
            elif ai != best_ai and score < second_score:
                second_score = score

        # Protect coiled upper tips (like MFR curling up to Z=1.55m beside the mantle!) from being
        # nailed rigidly to Root while the rest of the arm swings or slams overhead!
        is_outer_arm = best_s > 0.24 and best_score < 1.55
        in_mantle_belly = abs(co.x) < 2.45 and 1.1 < co.y < 6.65 and co.z > 0.72
        if (co.z > 1.05 or in_mantle_belly) and not is_outer_arm:
            b_vgs["Root"].add([vi], 1.0, 'REPLACE')
            continue

        ratio = best_score / max(1e-4, second_score)
        cleft_guard = smoothstep(0.86, 0.56, ratio) if (oral_r < 4.2 and best_s < 0.32) else 1.0
        collar_blend = 1.0 if is_outer_arm else smoothstep(0.85, 2.45, oral_d)
        s_blend = smoothstep(0.05, 0.16, best_s)
        z_fade = 1.0 if is_outer_arm else smoothstep(1.05, 0.10, co.z)
        arm_blend = collar_blend * s_blend * z_fade * cleft_guard
        root_w = 1.0 - arm_blend

        top = gaussian_arm_chain_weights(best_ai, best_s, arm_stops[best_ai])
        if root_w > 0.008:
            top = top[:3]
            wsum = sum(w for w, _n in top) or 1.0
            b_vgs["Root"].add([vi], root_w, 'REPLACE')
            for w, bname in top:
                nw = (w / wsum) * arm_blend
                if nw > 0.004:
                    b_vgs[bname].add([vi], nw, 'REPLACE')
        else:
            wsum = sum(w for w, _n in top) or 1.0
            for w, bname in top:
                nw = w / wsum
                if nw > 0.004:
                    b_vgs[bname].add([vi], nw, 'REPLACE')

    return rig


def save_arm_meta(spines):
    """Exports exact glTF-space (x, z, -y) spine samples + horizontal arm direction for JS animation & collision."""
    arms = []
    for ai, (arm, sp) in enumerate(zip(ARM_DEFS, spines)):
        samples = []
        for idx in (0, 18, 36, 54, 72, 90, len(sp) - 1):
            p = sp[idx]
            s = idx / (len(sp) - 1)
            samples.append({
                "s": round(s, 3),
                "x": round(p.x, 3),
                "y": round(p.z, 3),
                "z": round(-p.y, 3),
                "r": round(arm_radius_at(arm, s), 3),
            })
        # Outward horizontal vector in glTF space (x, 0, -y) computed from shoulder -> mid arm
        p_out = sp[40] - sp[0]
        hx, hz = p_out.x, -p_out.y
        hlen = math.hypot(hx, hz) or 1.0
        arms.append({
            "name": arm["name"],
            "index": ai,
            "dir": [round(hx / hlen, 4), 0.0, round(hz / hlen, 4)],
            "samples": samples,
        })
    with open(OUT_META, "w", encoding="utf-8") as f:
        json.dump({"arms": arms}, f, indent=2)


def render_verify_views():
    os.makedirs(VERIFY_DIR, exist_ok=True)
    scene = bpy.context.scene
    scene.render.engine = 'BLENDER_EEVEE'
    scene.eevee.taa_render_samples = 16
    scene.render.resolution_x = 960
    scene.render.resolution_y = 640
    scene.render.image_settings.file_format = 'PNG'

    # Moody studio dark slate background matching turntable frames!
    world = bpy.data.worlds.new("VerifyWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.045, 0.052, 0.068, 1.0)
        bg.inputs["Strength"].default_value = 1.0

    # Key + fill + rim studio lights
    def add_area(name, loc, target, energy, color, size):
        bpy.ops.object.light_add(type='AREA', location=loc)
        l = bpy.context.active_object
        l.name = name
        l.data.energy = energy
        l.data.color = color
        l.data.size = size
        d = Vector(target) - Vector(loc)
        l.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()

    add_area("Key",  (-9, -16, 14), (0, 1.5, 1.5), 1400, (1.0, 0.94, 0.88), 8)
    add_area("Fill", (12, -10,  4), (0, 1.5, 1.0),  550, (0.76, 0.86, 1.0), 10)
    add_area("Rim",  ( 4,  18, 12), (0, 2.5, 3.0), 1200, (1.0, 0.92, 0.86), 9)
    add_area("Under",( 0,  -2, -14),(0, 0.5, 0.0),  850, (1.0, 0.95, 0.90), 12)

    bpy.ops.object.camera_add()
    cam = bpy.context.active_object
    scene.camera = cam
    cam.data.lens = 38.0

    views = [
        ("01_front.png",  (  0.0, -32.0,   5.5), (0.0, 0.8,  1.2)),
        ("02_3q.png",     (-25.0, -23.0,   8.0), (0.0, 1.2,  1.2)),
        ("03_side.png",   (-34.0,   2.0,   3.0), (0.0, 2.0,  1.2)),
        ("04_under.png",  (  0.0,  -1.5, -26.0), (0.0, 0.5,  0.0)),
        ("05_face.png",   ( -6.2,  -9.5,   4.0), (0.0, 0.5,  2.4)),
    ]
    for fname, loc, tgt in views:
        cam.location = Vector(loc)
        d = Vector(tgt) - Vector(loc)
        cam.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
        scene.render.filepath = os.path.join(VERIFY_DIR, fname)
        bpy.ops.render.render(write_still=True)


def main():
    clear_scene()
    spines = [eval_arm_spine(a, 108) for a in ARM_DEFS]
    frames = [compute_arm_frames(sp, a) for sp, a in zip(spines, ARM_DEFS)]

    body, eye_centers = build_octopus_body_and_sculpt(spines, frames)
    eyes = build_eyeballs(eye_centers)
    suckers, sucker_meta = build_suckers(spines, frames)

    assign_underside_vertex_mask(body, spines, frames)
    build_body_material_and_bake(body)
    build_sucker_material(suckers)
    build_eye_material(eyes)

    build_rig_and_weights(body, eyes, suckers, sucker_meta, spines)

    save_arm_meta(spines)
    bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND)

    os.makedirs(os.path.dirname(OUT_GLB), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB,
        export_format='GLB',
        export_yup=True,
        export_apply=False,
        export_skins=True,
        export_all_influences=False,
        export_texcoords=True,
        export_normals=True,
        export_attributes=True,
        export_materials='EXPORT',
    )
    print(f"EXPORTED: {OUT_GLB} ({os.path.getsize(OUT_GLB)} bytes), body_tris={sum(len(p.vertices)-2 for p in body.data.polygons)}")

    if os.environ.get("RENDER_VERIFY", "1") == "1":
        render_verify_views()


if __name__ == "__main__":
    main()
