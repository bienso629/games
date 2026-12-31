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
ARM_DEFS = [
    # 0: Front-Right (viewer-right foreground, dramatic forward arch curling cleanly inward-up)
    {
        "name": "FR",
        "pts": [
            (0.45, -0.45,  0.40),
            (1.65, -1.90, -0.35),
            (3.15, -4.05, -0.75),
            (4.35, -5.85, -1.85),
            (4.10, -6.95, -3.55),
        ],
        "curl_r": 1.12, "curl_turns": 6.0, "curl_plane": "up_back",
        "base_r": 1.10, "tip_r": 0.08, "sucker_roll": 0.28, "curl_axis": (0.88, 0.45, 0.0),
    },
    # 1: Front-Left (viewer-left foreground, drapes forward-left-down into a bold tight bottom curl)
    {
        "name": "FL",
        "pts": [
            (-0.45, -0.45,  0.40),
            (-1.55, -2.05, -0.45),
            (-2.85, -4.25, -1.45),
            (-3.45, -5.95, -3.15),
            (-2.65, -6.65, -4.90),
        ],
        "curl_r": 1.18, "curl_turns": 6.2, "curl_plane": "up_in",
        "base_r": 1.12, "tip_r": 0.08, "sucker_roll": -0.32, "curl_axis": (-0.65, 0.72, 0.0),
    },
    # 2: Mid-Front-Right (sweeps wide right in a flowing S-wave plunging low then curling tight inward)
    {
        "name": "MFR",
        "pts": [
            (0.68, -0.10,  0.42),
            (2.45, -0.85, -0.25),
            (4.95, -2.05, -1.05),
            (7.35, -2.75, -2.45),
            (8.85, -2.45, -3.95),
        ],
        "curl_r": 1.32, "curl_turns": 6.1, "curl_plane": "up_in",
        "base_r": 1.14, "tip_r": 0.08, "sucker_roll": 0.42, "curl_axis": (0.18, 0.98, 0.0),
    },
    # 3: Mid-Front-Left (iconic wide arching left drape curving steeply down into prominent tight spiral)
    {
        "name": "MFL",
        "pts": [
            (-0.68, -0.10,  0.42),
            (-2.55, -0.80, -0.15),
            (-5.25, -1.75, -0.75),
            (-7.85, -2.20, -2.15),
            (-9.25, -1.75, -3.65),
        ],
        "curl_r": 1.38, "curl_turns": 6.3, "curl_plane": "up_in",
        "base_r": 1.15, "tip_r": 0.08, "sucker_roll": -0.44, "curl_axis": (-0.18, 0.98, 0.0),
    },
    # 4: Mid-Back-Right (cascades steeply downward-right-back, wavy tail curling tightly upward)
    {
        "name": "MBR",
        "pts": [
            (0.65,  0.48,  0.45),
            (2.25,  1.55, -0.45),
            (4.25,  2.95, -1.85),
            (6.05,  4.05, -3.35),
            (7.45,  4.55, -4.35),
        ],
        "curl_r": 1.25, "curl_turns": 5.9, "curl_plane": "up_in",
        "base_r": 1.08, "tip_r": 0.08, "sucker_roll": 0.36, "curl_axis": (-0.42, 0.90, 0.0),
    },
    # 5: Mid-Back-Left (deep waving curtain draping wide left-back with tight upward spiral hook)
    {
        "name": "MBL",
        "pts": [
            (-0.65,  0.48,  0.45),
            (-2.35,  1.65, -0.35),
            (-4.55,  3.15, -1.55),
            (-6.55,  4.35, -3.05),
            (-8.15,  4.95, -3.85),
        ],
        "curl_r": 1.28, "curl_turns": 6.0, "curl_plane": "up_in",
        "base_r": 1.08, "tip_r": 0.08, "sucker_roll": -0.36, "curl_axis": (0.42, 0.90, 0.0),
    },
    # 6: Back-Right (sweeps far behind the mantle belly then flicks upward in an upturned spiral curl)
    {
        "name": "BR",
        "pts": [
            (0.45,  0.80,  0.50),
            (1.45,  2.85, -0.20),
            (2.85,  5.55, -1.15),
            (3.95,  8.15, -1.75),
            (4.35,  9.95, -1.55),
        ],
        "curl_r": 1.15, "curl_turns": 5.8, "curl_plane": "up_in",
        "base_r": 1.00, "tip_r": 0.08, "sucker_roll": 0.25, "curl_axis": (-0.82, 0.56, 0.0),
    },
    # 7: Back-Left (sweeps behind left flank and curls gracefully up at the end)
    {
        "name": "BL",
        "pts": [
            (-0.45,  0.80,  0.50),
            (-1.55,  2.95, -0.15),
            (-3.05,  5.65, -1.05),
            (-4.25,  8.25, -1.55),
            (-4.75, 10.15, -1.25),
        ],
        "curl_r": 1.15, "curl_turns": 5.9, "curl_plane": "up_in",
        "base_r": 1.00, "tip_r": 0.08, "sucker_roll": -0.25, "curl_axis": (0.82, 0.56, 0.0),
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
    stem_n = int(n_samples * 0.62)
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

    # Append tangent-continuous decaying logarithmic-like spiral curl matching frames t_2.5 & t_13.5!
    p_end = stem[-1]
    t_vec = (stem[-1] - stem[-2]).normalized()
    # Lateral curl binormal axis (orthogonal to t_vec)
    side_ref = Vector(arm["curl_axis"]).normalized()
    up_curl = side_ref.cross(t_vec)
    if up_curl.length < 1e-4:
        up_curl = Vector((0, 0, 1)).cross(t_vec)
    up_curl.normalize()
    # Ensure curl sweeps upward/back like real octopus coils
    if up_curl.z < 0.0:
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
        # Smoothly decaying radius creates a tight iconic snail/fern spiral whip tip!
        sr = r0 * math.pow(1.0 - frac * 0.80, 1.35)
        step_len = max(0.04, sr * dtheta)
        theta = dtheta * (0.12 + 0.88 * smoothstep(0.0, 0.38, frac))
        ct, st = math.cos(theta), math.sin(theta)
        next_t = (cur_t * ct + cur_n * st).normalized()
        next_n = (cur_n * ct - cur_t * st).normalized()
        pos = pos + ((cur_t + next_t) * 0.5).normalized() * step_len
        cur_t, cur_n = next_t, next_n
        out.append(pos.copy())
    return out


def arm_radius_at(arm, s):
    """Broad flared umbrella shoulder tapering smoothly into a slender coiled whip tip."""
    flare = 1.0 + 0.34 * math.pow(1.0 - s, 3.2)
    return (arm["base_r"] * math.pow(1.0 - s, 1.24) + arm["tip_r"] * math.pow(s, 0.82)) * flare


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
            # Slightly flatter wider underside supporting the broad fleshy peach sucker strip!
            w_scale = 1.0 + 0.16 * (1.0 - s * 0.5)
            h_scale = 0.80 if sa > 0.0 else 1.0  # +ni is underside (-Z initially!)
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
    """Sculpts thick concave scalloped interbrachial webbing filling between all 8 arm roots."""
    # Sort arms radially around world Z (atan2(y, x))
    order = sorted(range(len(spines)), key=lambda idx: math.atan2(spines[idx][8].y, spines[idx][8].x))
    objs = []
    for k in range(len(order)):
        sp_a = spines[order[k]]
        sp_b = spines[order[(k + 1) % len(order)]]
        bm = bmesh.new()
        u_segs, s_segs = 10, 8
        top_grid, bot_grid = [], []
        for j in range(s_segs + 1):
            sf = j / s_segs
            row_t, row_b = [], []
            for i in range(u_segs + 1):
                uf = i / u_segs
                scallop = 1.0 - 0.36 * math.sin(uf * math.pi)
                idx = min(len(sp_a) - 1, int(sf * 28 * scallop))
                pa, pb = sp_a[idx], sp_b[idx]
                mid = pa.lerp(pb, uf)
                arch = math.sin(uf * math.pi)
                thick = 0.68 * (1.0 - sf * 0.62) + 0.14
                top = mid + Vector((0, 0, thick * 0.65 + arch * 0.25 * (1.0 - sf)))
                bot = mid + Vector((0, 0, -thick * 0.45 + arch * 0.12))
                row_t.append(bm.verts.new(top))
                row_b.append(bm.verts.new(bot))
            top_grid.append(row_t)
            bot_grid.append(row_b)

        for j in range(s_segs):
            for i in range(u_segs):
                bm.faces.new((top_grid[j][i], top_grid[j][i + 1], top_grid[j + 1][i + 1], top_grid[j + 1][i]))
                bm.faces.new((bot_grid[j][i], bot_grid[j + 1][i], bot_grid[j + 1][i + 1], bot_grid[j][i + 1]))
        # Stitch outer scalloped hem & sides cleanly so Voxel Remesh stays solid/watertight!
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


def build_octopus_body_and_sculpt(spines, frames):
    parts = []
    # 1) Bulbous pear-shaped swept-back mantle sac matching t_10.5 & t_13.5!
    parts.append(add_ellipsoid("MantleRear",   (0.0,  4.45, 5.45), (3.55, 4.95, 3.85), rot_euler=(-0.50, 0.0, 0.0)))
    parts.append(add_ellipsoid("MantleBelly",  (0.0,  2.85, 3.85), (3.25, 3.55, 3.25), rot_euler=(-0.45, 0.0, 0.0)))
    parts.append(add_ellipsoid("MantleCrown",  (0.0,  5.55, 6.35), (3.20, 3.15, 2.95), rot_euler=(-0.35, 0.0, 0.0)))
    # 2) Sleek curved muscular neck & head bridge sloping steeply into the oral hub!
    parts.append(add_ellipsoid("NeckBridge",   (0.0,  0.85, 2.55), (2.55, 2.75, 2.35), rot_euler=(-0.62, 0.0, 0.0)))
    parts.append(add_ellipsoid("SnoutRidge",   (0.0, -0.78, 1.55), (1.85, 1.75, 1.65), rot_euler=(-0.78, 0.0, 0.0)))
    parts.append(add_ellipsoid("OralHub",      (0.0,  0.08, 0.38), (2.15, 2.25, 1.45)))

    # 3) Fierce angry rounded V-shaped brow hoods + thick muscular cheek rims (t_1.5 & t_2.5!)
    for sgn, tag in ((-1.0, "L"), (1.0, "R")):
        # Upper heavy overhanging angled brow hood
        parts.append(add_ellipsoid(
            f"BrowHood_{tag}",
            (sgn * 1.62, -0.58, 3.22),
            (0.92, 1.28, 0.72),
            rot_euler=(0.35, sgn * -0.46, sgn * 0.32),
        ))
        # Cheek/lower orbital cushion cradling the bottom of the eye socket
        parts.append(add_ellipsoid(
            f"Cheek_{tag}",
            (sgn * 1.78, -0.15, 2.02),
            (0.88, 1.12, 0.62),
            rot_euler=(0.15, sgn * 0.10, sgn * 0.42),
        ))
        # Sculpted upper & lower eyelid rings hugging the eye opening smoothly
        parts.append(add_ellipsoid(
            f"RearLid_{tag}",
            (sgn * 1.98, 0.48, 2.56),
            (0.56, 0.56, 0.78),
        ))

    # 4) 8 thick seamless muscular draping tentacles
    for i, arm in enumerate(ARM_DEFS):
        parts.append(make_tube_obj(f"ArmCore_{i}", spines[i], frames[i], arm, radial_segs=20))

    # 5) Thick concave scalloped interbrachial webbing between all 8 adjacent roots
    parts.extend(build_webbing_cone(spines))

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
    rem.voxel_size = 0.12
    rem.use_smooth_shade = True
    bpy.ops.object.modifier_apply(modifier=rem.name)

    # Smooth away any voxel stepping & melt every joint organically!
    sm = body.modifiers.new("Smooth", type='SMOOTH')
    sm.factor = 0.55
    sm.iterations = 14
    bpy.ops.object.modifier_apply(modifier=sm.name)

    # Carve concave eye sockets cleanly under the angry V-shaped brow hoods!
    eye_centers = {}
    for sgn, tag in ((-1.0, "L"), (1.0, "R")):
        cutter = add_ellipsoid(
            f"SocketCut_{tag}",
            (sgn * 2.15, -0.32, 2.52),
            (0.76, 0.74, 0.64),
            rot_euler=(0.0, 0.0, sgn * 0.48),
        )
        bm_mod = body.modifiers.new(f"Cut_{tag}", type='BOOLEAN')
        bm_mod.operation = 'DIFFERENCE'
        bm_mod.object = cutter
        bm_mod.solver = 'FLOAT'
        bpy.context.view_layer.objects.active = body
        bpy.ops.object.modifier_apply(modifier=bm_mod.name)
        bpy.data.objects.remove(cutter, do_unlink=True)
        eye_centers[tag] = Vector((sgn * 1.92, -0.18, 2.52))

    # Gentle frown-furrow + organic mantle muscle wrinkles + soft post-boolean smooth
    sm2 = body.modifiers.new("Smooth2", type='SMOOTH')
    sm2.factor = 0.45
    sm2.iterations = 5
    bpy.ops.object.modifier_apply(modifier=sm2.name)

    # Decimate slightly to sleek game-ready ~48k tris while preserving crisp brows, curls & eye rims
    dec = body.modifiers.new("Decimate", type='DECIMATE')
    dec.ratio = min(1.0, 26000.0 / max(1, len(body.data.polygons)))
    bpy.ops.object.modifier_apply(modifier=dec.name)

    body.data.name = "OctopusBody"
    body.data.validate(verbose=False)
    for p in body.data.polygons:
        p.use_smooth = True

    return body, eye_centers


def build_eyeballs(eye_centers):
    """Builds glossy convex reddish-orange eyes matching t_2.5, t_4.0 & t_13.5!"""
    bm = bmesh.new()
    for sgn, tag in ((-1.0, "L"), (1.0, "R")):
        c = eye_centers[tag]
        # Slightly outward-forward pointing sight direction so eyes read clearly from front & side
        out_dir = Vector((sgn * 0.80, -0.58, 0.08)).normalized()
        rot = Vector((0.0, 0.0, 1.0)).rotation_difference(out_dir).to_matrix().to_4x4()
        mat = Matrix.Translation(c + out_dir * 0.16) @ rot @ Matrix.Diagonal((0.58, 0.50, 0.58, 1.0))
        bmesh.ops.create_uvsphere(bm, u_segments=24, v_segments=16, radius=1.0, matrix=mat)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("OctopusEyes")
    bm.to_mesh(mesh)
    bm.free()
    # UV map centered on forward pupil pole for crisp iris + horizontal slit painting!
    uv_layer = mesh.uv_layers.new(name="UVMap")
    for poly in mesh.polygons:
        poly.use_smooth = True
        for li in poly.loop_indices:
            v = mesh.vertices[mesh.loops[li].vertex_index].co
            sgn = -1.0 if v.x < 0.0 else 1.0
            c = eye_centers["L" if sgn < 0 else "R"]
            out_dir = Vector((sgn * 0.80, -0.58, 0.08)).normalized()
            right = Vector((0.0, 0.0, 1.0)).cross(out_dir).normalized()
            up = out_dir.cross(right).normalized()
            d = (v - (c + out_dir * 0.16)).normalized()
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
    sides = 10
    profile = [
        (0.86, -0.20, 0.35),  # buried root inside arm underside (zero floating gaps!)
        (1.00,  0.14, 0.68),  # plump outer shoulder
        (1.06,  0.34, 1.00),  # wide pale cream-peach rim
        (0.68,  0.35, 0.92),  # inner beveled lip
        (0.46,  0.12, 0.18),  # recessed rosy-brown suction pit
        (0.05,  0.08, 0.05),  # dark throat center
    ]
    color_layer = bm.loops.layers.float_color.new("Col")
    for arm_idx, arm in enumerate(ARM_DEFS):
        sp = spines[arm_idx]
        fr = frames[arm_idx]
        n = len(sp)
        pairs = 20
        for p in range(pairs):
            for row in range(2):
                s = 0.14 + ((p + row * 0.48) / pairs) * 0.81
                if s > 0.96:
                    continue
                idx = min(n - 1, int(s * (n - 1)))
                arm_r = arm_radius_at(arm, s)
                ti, bi, ni = fr[idx]
                side_sgn = -1.0 if row == 0 else 1.0
                cup_n = (ni * 0.92 + bi * (0.38 * side_sgn)).normalized()
                cup_b = (bi - cup_n * bi.dot(cup_n)).normalized()
                cup_t = cup_n.cross(cup_b).normalized()

                center = sp[idx] + ni * (arm_r * 0.72) + bi * (side_sgn * arm_r * 0.44)
                cup_r = max(0.045, arm_r * 0.38)
                cup_h = max(0.04, arm_r * 0.38)

                rings = []
                for rf, hf, ca in profile:
                    ring = []
                    for k in range(sides):
                        ang = (k / sides) * math.tau
                        pt = center + cup_n * (cup_h * hf) + cup_b * (math.cos(ang) * cup_r * rf) + cup_t * (math.sin(ang) * cup_r * rf)
                        ring.append((bm.verts.new(pt), ca))
                        sucker_meta.append((arm_idx, s))
                    rings.append(ring)

                for ri in range(len(rings) - 1):
                    r0, r1 = rings[ri], rings[ri + 1]
                    for k in range(sides):
                        kn = (k + 1) % sides
                        f = bm.faces.new((r0[k][0], r0[kn][0], r1[kn][0], r1[k][0]))
                        f.smooth = True
                        vals = (r0[k][1], r0[kn][1], r1[kn][1], r1[k][1])
                        for loop, val in zip(f.loops, vals):
                            cr = 0.38 + 0.50 * val
                            cg = 0.16 + 0.44 * val
                            cb = 0.12 + 0.34 * val
                            loop[color_layer] = (cr, cg, cb, 1.0)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("OctopusSuckers")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new("OctopusSuckers", mesh)
    bpy.context.collection.objects.link(obj)
    return obj, sucker_meta


def assign_underside_vertex_mask(body, spines, frames):
    """Stores a smooth underside peach-flesh mask in Color Attribute 'Col' matching t_16.5!"""
    mesh = body.data
    col = mesh.color_attributes.new(name="Col", type='FLOAT_COLOR', domain='POINT')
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
        # Strictly restrict pale peach flesh to the ventral arm undersides & oral mouth star (co.z < 1.15)!
        if co.z > 1.15:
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
        oral = smoothstep(2.6, 0.6, oral_d) * smoothstep(0.18, -0.45, no.z) * smoothstep(0.55, -0.25, co.z)
        height_guard = smoothstep(1.15, 0.25, co.z)
        under = max(best * smoothstep(0.32, -0.20, no.z), oral) * height_guard
        col.data[vi].color = (under, under, under, 1.0)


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

    # 3D Object-space Voronoi F2-F1 dark-rust vein cracks matching t_10.5 & t_13.5!
    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    warp_noise = nt.nodes.new("ShaderNodeTexNoise")
    warp_noise.inputs["Scale"].default_value = 1.65
    warp_noise.inputs["Detail"].default_value = 4.0
    nt.links.new(tex_coord.outputs["Object"], warp_noise.inputs["Vector"])

    vec_mix = nt.nodes.new("ShaderNodeMix")
    vec_mix.data_type = 'VECTOR'
    vec_mix.inputs["Factor"].default_value = 0.16
    nt.links.new(tex_coord.outputs["Object"], vec_mix.inputs[4])
    nt.links.new(warp_noise.outputs["Color"], vec_mix.inputs[5])

    vor1 = nt.nodes.new("ShaderNodeTexVoronoi")
    vor1.feature = 'DISTANCE_TO_EDGE'
    vor1.inputs["Scale"].default_value = 1.25
    nt.links.new(vec_mix.outputs[1], vor1.inputs["Vector"])

    vor2 = nt.nodes.new("ShaderNodeTexVoronoi")
    vor2.feature = 'DISTANCE_TO_EDGE'
    vor2.inputs["Scale"].default_value = 2.65
    nt.links.new(vec_mix.outputs[1], vor2.inputs["Vector"])

    fine_noise = nt.nodes.new("ShaderNodeTexNoise")
    fine_noise.inputs["Scale"].default_value = 8.5
    fine_noise.inputs["Detail"].default_value = 5.0
    nt.links.new(tex_coord.outputs["Object"], fine_noise.inputs["Vector"])

    crack_ramp1 = nt.nodes.new("ShaderNodeValToRGB")
    crack_ramp1.color_ramp.elements[0].position = 0.0
    crack_ramp1.color_ramp.elements[0].color = (0.38, 0.072, 0.008, 1.0)  # organic dark-rust vein furrow
    crack_ramp1.color_ramp.elements[1].position = 0.14
    crack_ramp1.color_ramp.elements[1].color = (0.94, 0.275, 0.020, 1.0)  # vivid burnt-orange skin!
    nt.links.new(vor1.outputs["Distance"], crack_ramp1.inputs["Fac"])

    crack_ramp2 = nt.nodes.new("ShaderNodeValToRGB")
    crack_ramp2.color_ramp.elements[0].position = 0.0
    crack_ramp2.color_ramp.elements[0].color = (0.64, 0.145, 0.012, 1.0)
    crack_ramp2.color_ramp.elements[1].position = 0.12
    crack_ramp2.color_ramp.elements[1].color = (1.00, 0.36, 0.035, 1.0)   # warm tangerine crest
    nt.links.new(vor2.outputs["Distance"], crack_ramp2.inputs["Fac"])

    dorsal_mix = nt.nodes.new("ShaderNodeMix")
    dorsal_mix.data_type = 'RGBA'
    dorsal_mix.blend_type = 'MULTIPLY'
    dorsal_mix.inputs["Factor"].default_value = 0.36
    nt.links.new(crack_ramp1.outputs["Color"], dorsal_mix.inputs[6])
    nt.links.new(crack_ramp2.outputs["Color"], dorsal_mix.inputs[7])

    # Soft blotchy variation across mantle & arms
    mottle_ramp = nt.nodes.new("ShaderNodeValToRGB")
    mottle_ramp.color_ramp.elements[0].position = 0.28
    mottle_ramp.color_ramp.elements[0].color = (0.76, 0.72, 0.68, 1.0)
    mottle_ramp.color_ramp.elements[1].position = 0.74
    mottle_ramp.color_ramp.elements[1].color = (1.12, 1.05, 0.96, 1.0)
    nt.links.new(fine_noise.outputs["Fac"], mottle_ramp.inputs["Fac"])

    dorsal_fin = nt.nodes.new("ShaderNodeMix")
    dorsal_fin.data_type = 'RGBA'
    dorsal_fin.blend_type = 'MULTIPLY'
    dorsal_fin.inputs["Factor"].default_value = 0.65
    nt.links.new(dorsal_mix.outputs[2], dorsal_fin.inputs[6])
    nt.links.new(mottle_ramp.outputs["Color"], dorsal_fin.inputs[7])

    # Blend seamlessly into soft fleshy peach-tan underside using vertex color mask 'Col'!
    vcol = nt.nodes.new("ShaderNodeVertexColor")
    vcol.layer_name = "Col"

    under_col = nt.nodes.new("ShaderNodeValToRGB")
    under_col.color_ramp.elements[0].position = 0.25
    under_col.color_ramp.elements[0].color = (0.68, 0.34, 0.22, 1.0)
    under_col.color_ramp.elements[1].position = 0.78
    under_col.color_ramp.elements[1].color = (0.86, 0.56, 0.42, 1.0)
    nt.links.new(fine_noise.outputs["Fac"], under_col.inputs["Fac"])

    skin_mix = nt.nodes.new("ShaderNodeMix")
    skin_mix.data_type = 'RGBA'
    nt.links.new(vcol.outputs["Color"], skin_mix.inputs["Factor"])
    nt.links.new(dorsal_fin.outputs[2], skin_mix.inputs[6])
    nt.links.new(under_col.outputs["Color"], skin_mix.inputs[7])

    nt.links.new(skin_mix.outputs[2], bsdf.inputs["Base Color"])

    # Tactile Voronoi crack + papillae bump!
    bump_comb = nt.nodes.new("ShaderNodeMath")
    bump_comb.operation = 'MULTIPLY_ADD'
    bump_comb.inputs[1].default_value = 0.72
    nt.links.new(vor1.outputs["Distance"], bump_comb.inputs[0])
    nt.links.new(vor2.outputs["Distance"], bump_comb.inputs[2])

    bump_comb2 = nt.nodes.new("ShaderNodeMath")
    bump_comb2.operation = 'MULTIPLY_ADD'
    bump_comb2.inputs[1].default_value = 0.28
    nt.links.new(fine_noise.outputs["Fac"], bump_comb2.inputs[0])
    nt.links.new(bump_comb.outputs["Value"], bump_comb2.inputs[2])

    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.46
    bump.inputs["Distance"].default_value = 0.12
    nt.links.new(bump_comb2.outputs["Value"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

    body.data.materials.append(mat)

    # Bake 1024x1024 Base Color (via temporary emit!) + Normal map in fast Cycles CPU (samples=1!)
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = 1
    scene.render.bake.margin = 6

    res = 1024
    col_img = bpy.data.images.new("octopus_albedo", width=res, height=res, alpha=False)
    nrm_img = bpy.data.images.new("octopus_normal", width=res, height=res, alpha=False)
    nrm_img.colorspace_settings.name = 'Non-Color'

    bake_tex = nt.nodes.new("ShaderNodeTexImage")
    bake_tex.select = True
    nt.nodes.active = bake_tex

    # 1) Emit-bake exact unlit Base Color
    emit = nt.nodes.new("ShaderNodeEmission")
    nt.links.new(skin_mix.outputs[2], emit.inputs["Color"])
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
    """Paints glossy tangerine-orange textured iris with a round pitch-black pupil (screenshot_1798546578243.png)."""
    res = 256
    img = bpy.data.images.new("octopus_eye", width=res, height=res, alpha=False)
    px = []
    for y in range(res):
        v = (y / (res - 1)) * 2.0 - 1.0
        for x in range(res):
            u = (x / (res - 1)) * 2.0 - 1.0
            r = math.hypot(u * 1.04, v * 0.96)
            ang = math.atan2(v, u)

            # Subtle organic radial iris striations + mottled speckling matching reference close-up
            fib = 0.5 + 0.5 * math.sin(ang * 17.0 + r * 9.0) * 0.55 + 0.5 * math.sin(ang * 29.0 - r * 14.0) * 0.45
            mottle = 0.88 + 0.22 * (0.5 + 0.5 * math.sin(u * 23.0 + v * 19.0) * math.cos(v * 31.0 - u * 13.0))
            iris_t = clamp01(1.0 - r / 0.72)

            cr = (0.56 + 0.42 * iris_t) * (0.90 + 0.14 * fib) * mottle
            cg = (0.12 + 0.24 * iris_t) * (0.86 + 0.18 * fib) * mottle
            cb = (0.02 + 0.04 * iris_t) * (0.88 + 0.12 * fib)

            # Soft dark burnt-crimson outer rim cradling the iris edge inside the eyelids
            rim = smoothstep(0.46, 0.76, r)
            cr = cr * (1.0 - rim * 0.62)
            cg = cg * (1.0 - rim * 0.74)
            cb = cb * (1.0 - rim * 0.74)

            # Crisp round pitch-black pupil centered in the orange iris!
            pupil_mask = 1.0 - smoothstep(0.18, 0.23, r)
            # Subtle dark inner halo right around the pupil edge
            pupil_halo = (1.0 - smoothstep(0.22, 0.28, r)) * 0.35
            cr = cr * (1.0 - pupil_halo)
            cg = cg * (1.0 - pupil_halo)
            cb = cb * (1.0 - pupil_halo)

            cr = cr * (1.0 - pupil_mask) + 0.012 * pupil_mask
            cg = cg * (1.0 - pupil_mask) + 0.008 * pupil_mask
            cb = cb * (1.0 - pupil_mask) + 0.008 * pupil_mask

            px.extend((clamp01(cr), clamp01(cg), clamp01(cb), 1.0))
    img.pixels.foreach_set(px)
    img.pack()

    mat = bpy.data.materials.new("OctopusEyeMat")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = 0.08
    bsdf.inputs["Specular IOR Level"].default_value = 0.85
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


# 14 smooth joints per arm (7 dedicated strictly to the coiled spiral tip!) -> 113 bones total.
BONE_STOPS = [0.0, 0.08, 0.16, 0.24, 0.32, 0.40, 0.48, 0.56, 0.64, 0.71, 0.78, 0.84, 0.90, 0.95, 1.0]


def gaussian_arm_chain_weights(arm_idx, s_val, n_bones):
    """Smooth Gaussian weights strictly across adjacent bones j-1..j+1 of ONE arm chain."""
    mids = [(BONE_STOPS[j] + BONE_STOPS[j + 1]) * 0.5 for j in range(n_bones)]
    sigma = 0.068
    scored = []
    for j, sm in enumerate(mids):
        d = (s_val - sm) / sigma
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
    root_bone.head = Vector((0.0, 0.35, 0.40))
    root_bone.tail = Vector((0.0, 0.35, 2.20))

    n_bones = len(BONE_STOPS) - 1
    arm_bone_names = []
    for ai, sp in enumerate(spines):
        n = len(sp)
        parent = root_bone
        for j in range(n_bones):
            i0 = min(n - 1, int(BONE_STOPS[j] * (n - 1)))
            i1 = min(n - 1, int(BONE_STOPS[j + 1] * (n - 1)))
            h = sp[i0].copy()
            t = sp[i1].copy()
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

    # 2) Suckers: exact creation-time (arm_idx, s) guarantees ZERO cross-coil distortion!
    s_vgs = {name: suckers.vertex_groups.new(name=name) for name in (["Root"] + arm_bone_names)}
    for vi, (ai, sv) in enumerate(sucker_meta):
        arm_w = gaussian_arm_chain_weights(ai, sv, n_bones)
        wsum = sum(w for w, _n in arm_w) or 1.0
        for w, bname in arm_w:
            nw = w / wsum
            if nw > 0.004:
                s_vgs[bname].add([vi], nw, 'REPLACE')

    # 3) Body: pre-sample dense spine curves with (arm_idx, s, radius) so every vertex binds cleanly
    #    to its winning arm's local Gaussian chain (plus smooth Root anchor on oral hub & head!).
    spine_samples = []
    for ai, (arm, sp) in enumerate(zip(ARM_DEFS, spines)):
        n = len(sp)
        for i in range(0, n, 2):
            sv = i / (n - 1)
            spine_samples.append((ai, sv, sp[i], max(0.18, arm_radius_at(arm, sv))))

    b_vgs = {name: body.vertex_groups.new(name=name) for name in (["Root"] + arm_bone_names)}
    for vi, v in enumerate(body.data.vertices):
        co = v.co
        oral_r = math.hypot(co.x, co.y)
        # Keep colossal head, brows, neck & bulbous mantle 100% rigid on Root (never capture rear arm tips at y > 8!).
        if co.z > 1.35 or (abs(co.x) < 3.8 and 1.15 < co.y < 6.4 and co.z > 0.35):
            b_vgs["Root"].add([vi], 1.0, 'REPLACE')
            continue

        # Find nearest arm by radius-normalized distance (so tight thin tips never lose to thick stems!)
        best_score = 1e9
        best_ai = 0
        best_s = 0.0
        for ai, sv, pt, rad in spine_samples:
            d = (co - pt).length
            score = d / (rad + 0.14)
            if score < best_score:
                best_score = score
                best_ai = ai
                best_s = sv

        arm_blend = smoothstep(0.65, 2.25, oral_r) * max(smoothstep(1.35, 0.35, co.z), smoothstep(5.5, 7.0, oral_r))
        root_w = 1.0 - arm_blend

        top = gaussian_arm_chain_weights(best_ai, best_s, n_bones)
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
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = 16
    scene.cycles.use_denoising = False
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
