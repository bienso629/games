"""
High-detail Class-A procedural Blender 5.0.1 builder for the angular black/gold-yellow/
silver-white sport jetski matching public/assets/models/ezgif.com-gif-maker-3.gif.

Geometry highlights (spline-lofted smooth panels + explicit sharp automotive creases):
  - Monotonically ordered V-hull loft: mathematically eliminates bow-tip inversion/spikes;
    sculpted flared bow splash-deflector ridges, dual lifting strakes, stepped chine bands,
    wide rub-rail bumper with recessed perimeter deck channel & wide stern swim platform
  - Razor-creased diamond-prow golden-yellow hood (24+ interpolated stations, sharp edges ONLY
    on design creases via use_edge_sharp) with dramatic concave side cheek sculpting, flush
    louvered side intake scoops & integrated teardrop aero mirror pods (with glass faces)
  - Sleek low angular matte-black windshield visor with inset glossy instrument gauge cluster
  - Contoured two-tier saddle with flared knee bolsters, seamless beveled silver-white rear pad,
    swept hollow rear grab spoiler & lower rear boarding handle
  - Detailed stern transom pocket with multi-part jet-pump nozzle, inner bore, steering cone,
    twin vertical skeg guards, curved overhead guard arch & starboard bilge exhaust port
  - Rotatable JetskiSteering bat-wing column with switch cubes, thumb throttle lever, ribbed
    extended rubber handlebar grips, collars & bar ends

Coordinate convention (matching Yenai character):
  - Blender Z-up, bow points toward -Y (exports to PlayCanvas +Z with export_yup=True).
  - Left = +X, Right = -X.
  - Waterline sits at z = 0.00m (keel drops to z = -0.24m).
"""

import os
import json
import math
import bpy
import bmesh
from mathutils import Vector, Matrix

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
OUT_BLEND = os.path.join(ROOT_DIR, 'rigging', 'jetski.blend')
OUT_GLB = os.path.join(ROOT_DIR, 'public', 'assets', 'models', 'jetski.glb')
OUT_ANCHORS = os.path.join(ROOT_DIR, 'rigging', 'jetski_anchors.json')
VERIFY_DIR = os.path.join(ROOT_DIR, 'rigging', 'verify_jetski')
os.makedirs(VERIFY_DIR, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def lerp(a, b, t):
    return a + (b - a) * t


def smoothstep(e0, e1, x):
    t = max(0.0, min(1.0, (x - e0) / max(e1 - e0, 1e-6)))
    return t * t * (3.0 - 2.0 * t)


def catmull_rom_vec(p0, p1, p2, p3, t):
    t2 = t * t
    t3 = t2 * t
    return 0.5 * (
        (2.0 * p1)
        + (-p0 + p2) * t
        + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2
        + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3
    )


def resample_sections(control_sections, samples_per_seg=3):
    """Uniformly Catmull-Rom interpolate a sequence of cross-section rings for silky panels."""
    n = len(control_sections)
    if n < 2 or samples_per_seg <= 1:
        return control_sections
    m = len(control_sections[0])
    out = []
    for i in range(n - 1):
        s0 = control_sections[max(0, i - 1)]
        s1 = control_sections[i]
        s2 = control_sections[i + 1]
        s3 = control_sections[min(n - 1, i + 2)]
        count = samples_per_seg if i < n - 2 else samples_per_seg + 1
        for k in range(count):
            t = k / samples_per_seg
            ring = []
            for j in range(m):
                v = catmull_rom_vec(Vector(s0[j]), Vector(s1[j]), Vector(s2[j]), Vector(s3[j]), t)
                ring.append((v.x, v.y, v.z))
            out.append(ring)
    return out


def resample_points(control_pts, samples_per_seg=4):
    """Catmull-Rom interpolate a 3D spine curve."""
    n = len(control_pts)
    out = []
    for i in range(n - 1):
        p0 = Vector(control_pts[max(0, i - 1)])
        p1 = Vector(control_pts[i])
        p2 = Vector(control_pts[i + 1])
        p3 = Vector(control_pts[min(n - 1, i + 2)])
        count = samples_per_seg if i < n - 2 else samples_per_seg + 1
        for k in range(count):
            out.append(catmull_rom_vec(p0, p1, p2, p3, k / samples_per_seg))
    return out


def make_mat(name, color, roughness=0.36, metallic=0.08, coat=0.0, coat_rough=0.10):
    mat = bpy.data.materials.new(name=name)
    mat.diffuse_color = (*color, 1.0)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = (*color, 1.0)
    bsdf.inputs['Roughness'].default_value = roughness
    bsdf.inputs['Metallic'].default_value = metallic
    if 'Coat Weight' in bsdf.inputs:
        bsdf.inputs['Coat Weight'].default_value = coat
    if 'Coat Roughness' in bsdf.inputs:
        bsdf.inputs['Coat Roughness'].default_value = coat_rough
    return mat


def finalize_mesh(bm, name, mat, parent=None, bevel_width=0.0, split_angle_deg=42.0, use_sharp_only=False):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    if parent is not None:
        obj.parent = parent
    for poly in obj.data.polygons:
        poly.use_smooth = True

    if bevel_width > 0.0:
        bev = obj.modifiers.new('Bevel', 'BEVEL')
        bev.width = bevel_width
        bev.segments = 2
        bev.use_clamp_overlap = True
        bev.limit_method = 'ANGLE'
        bev.angle_limit = math.radians(38.0)
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier=bev.name)

    es = obj.modifiers.new('EdgeSplit', 'EDGE_SPLIT')
    if use_sharp_only:
        es.use_edge_angle = False
        es.use_edge_sharp = True
    else:
        es.use_edge_angle = True
        es.split_angle = math.radians(split_angle_deg)
        es.use_edge_sharp = True
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=es.name)
    return obj


def loft_closed_sections(bm, sections, sharp_cols=(), cap_front=True, cap_back=True, cap_sharp=True):
    """
    Loft a sequence of closed rings (len m each).
    Longitudinal edges along indices in `sharp_cols` are marked sharp so smooth curved
    panels keep crisp automotive design creases without polygonal faceting.
    """
    sharp_set = set(sharp_cols)
    rings = [[bm.verts.new(Vector(p)) for p in sec] for sec in sections]
    m = len(rings[0])
    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for j in range(m):
            jn = (j + 1) % m
            bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))
    bm.edges.ensure_lookup_table()
    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for j in sharp_set:
            if j < m:
                e = bm.edges.get((r0[j], r1[j]))
                if e is not None:
                    e.smooth = False
    if cap_front:
        f = bm.faces.new(rings[0][::-1])
        if cap_sharp:
            for e in f.edges:
                e.smooth = False
    if cap_back:
        f = bm.faces.new(rings[-1])
        if cap_sharp:
            for e in f.edges:
                e.smooth = False
    return rings


def loft_tube(bm, spine_pts, cross_offsets, closed_caps=True):
    """Sweep a symmetric 2D cross-section around a 3D curve using parallel transport frames."""
    rings = []
    n = len(spine_pts)
    prev_up = Vector((0.0, 0.0, 1.0))
    for i, p in enumerate(spine_pts):
        if i == 0:
            tan = (spine_pts[1] - p).normalized()
        elif i == n - 1:
            tan = (p - spine_pts[-2]).normalized()
        else:
            tan = (spine_pts[i + 1] - spine_pts[i - 1]).normalized()
        side = tan.cross(prev_up)
        if side.length < 1e-4:
            side = tan.cross(Vector((1.0, 0.0, 0.0)))
        side.normalize()
        up = side.cross(tan).normalized()
        prev_up = up
        ring = [bm.verts.new(p + side * ox + up * oz) for ox, oz in cross_offsets]
        rings.append(ring)
    m = len(cross_offsets)
    for i in range(n - 1):
        r0, r1 = rings[i], rings[i + 1]
        for k in range(m):
            kn = (k + 1) % m
            bm.faces.new((r0[k], r0[kn], r1[kn], r1[k]))
    if closed_caps:
        bm.faces.new(rings[0][::-1])
        bm.faces.new(rings[-1])


def half_width_at(y):
    """Sporty beam matching ezgif.com-gif-maker-3.gif: sharp beak y=-1.78 -> 0.61m midship -> 0.585m stern."""
    u = max(0.0, min(1.0, (y + 1.78) / 3.38))
    if u <= 0.0:
        return 0.008
    bow = math.sin(min(1.0, u / 0.36) * math.pi * 0.5) ** 0.78
    mid_swell = 1.0 + 0.045 * math.sin(max(0.0, (u - 0.30) / 0.70) * math.pi)
    stern = 1.0 - 0.05 * max(0.0, (u - 0.76) / 0.24) ** 1.35
    return max(0.008, 0.608 * bow * mid_swell * stern)


def build_hull_and_running_boards(mat_charcoal, mat_trim, mat_grip, parent):
    """
    Monotonically layered V-hull (ZERO bow-cap inversion):
    keel -> lifting strake -> stepped chine -> flared rub-rail bumper -> recessed deck channel.
    """
    objs = []
    bm = bmesh.new()
    us = [
        0.00, 0.012, 0.028, 0.05, 0.075, 0.105, 0.14, 0.18, 0.225, 0.28,
        0.34, 0.41, 0.49, 0.57, 0.65, 0.73, 0.80, 0.86, 0.915, 0.96, 1.00,
    ]
    sections = []
    for u in us:
        y = -1.78 + u * 3.38
        w = half_width_at(y)
        depth_s = smoothstep(0.0, 0.24, u)
        flare_s = smoothstep(0.0, 0.16, u)
        well_s = smoothstep(0.08, 0.26, u)

        # Smooth sheer line rising gently toward the sharp bow beak
        bow_sheer = (1.0 - min(1.0, u / 0.34)) ** 1.9
        rail_top_z = 0.258 + 0.042 * bow_sheer
        # Keel rises smoothly to meet beak tip just under rail_top_z (strictly keel_z <= rail_top_z!)
        keel_z = lerp(rail_top_z - 0.018, -0.24, depth_s ** 0.72) + 0.028 * (u ** 2.3)

        # Strict monotonic fractional heights between keel and bumper rail (impossible to invert!)
        def hz(frac):
            return lerp(keel_z, rail_top_z, frac)

        strake_in = hz(0.24)
        strake_out = hz(0.27)
        chine_in = hz(0.51)
        chine_out = hz(0.56)
        side_wall = hz(0.76)
        rail_bot = hz(0.84)
        rail_mid = hz(0.925)

        flare = 0.068 * flare_s + 0.006
        rw = w + flare

        # Sculpted bow deck flare & raised outer splash ridges matching f001/f002
        splash_env = math.exp(-((u - 0.15) / 0.078) ** 2) * smoothstep(0.01, 0.08, u)
        splash_z = 0.042 * splash_env
        lip_w = lerp(w * 0.45, rw * 0.89, flare_s)
        well_w = lerp(w * 0.28, w * 0.86, smoothstep(0.04, 0.28, u))
        well_z = rail_top_z - 0.036 * well_s
        # Subtle bow deck crest converging down neatly right at the beak nose
        bow_dome = (1.0 - smoothstep(0.06, 0.24, u)) * smoothstep(0.0, 0.05, u)
        center_z = well_z + 0.034 * bow_dome + 0.006 * (1.0 - bow_dome)
        # Beak tip right at u=0 lies horizontally crisp
        if u == 0.0:
            center_z = rail_top_z + 0.002
            well_z = rail_top_z
            splash_z = 0.0

        pts = [
            (0.0,         y, keel_z),
            (w * 0.40,    y, strake_in),
            (w * 0.54,    y, strake_out),
            (w * 0.78,    y, chine_in),
            (w * 0.88,    y, chine_out),
            (w * 0.95,    y, side_wall),
            (rw * 0.97,   y, rail_bot),
            (rw * 1.035,  y, rail_mid),
            (rw * 0.985,  y, rail_top_z + splash_z * 0.25),
            (lip_w,       y, rail_top_z + splash_z * 0.85),
            (well_w,      y, well_z + splash_z * 0.15),
            (0.0,         y, center_z),
            (-well_w,     y, well_z + splash_z * 0.15),
            (-lip_w,      y, rail_top_z + splash_z * 0.85),
            (-rw * 0.985, y, rail_top_z + splash_z * 0.25),
            (-rw * 1.035, y, rail_mid),
            (-rw * 0.97,  y, rail_bot),
            (-w * 0.95,   y, side_wall),
            (-w * 0.88,   y, chine_out),
            (-w * 0.78,   y, chine_in),
            (-w * 0.54,   y, strake_out),
            (-w * 0.40,   y, strake_in),
        ]
        sections.append(pts)

    # Mark longitudinal design lines sharp (keel, lifting strake, chine step, bumper edges, deck rim)
    sharp_cols = [0, 2, 4, 6, 8, 9, 10, 12, 13, 14, 16, 18, 20]
    loft_closed_sections(bm, sections, sharp_cols=sharp_cols, cap_front=True, cap_back=True, cap_sharp=True)
    objs.append(finalize_mesh(bm, 'HullDeckBlack', mat_charcoal, parent=parent, bevel_width=0.0, use_sharp_only=True))

    # Crisp dark rub-rail molding band wrapping around the stern & tapering cleanly to bow beak
    for side, sx in [('L', 1.0), ('R', -1.0)]:
        rail_pts = []
        rail_scales = []
        for idx, u in enumerate(us):
            y = -1.78 + u * 3.38
            w = half_width_at(y)
            flare = 0.068 * smoothstep(0.0, 0.16, u) + 0.006
            rw = w + flare
            bow_sheer = (1.0 - min(1.0, u / 0.34)) ** 1.9
            rail_top_z = 0.258 + 0.042 * bow_sheer
            keel_z = lerp(rail_top_z - 0.018, -0.24, smoothstep(0.0, 0.24, u) ** 0.72) + 0.028 * (u ** 2.3)
            z = lerp(keel_z, rail_top_z, 0.925)
            rail_pts.append(Vector((sx * rw * (1.005 if idx == 0 else 1.032), y, z)))
            rail_scales.append(smoothstep(0.0, 0.08, u) * 0.78 + 0.22)
        bm = bmesh.new()
        base_cross = [(-0.014, -0.020), (0.018, -0.015), (0.020, 0.015), (-0.014, 0.019)]
        rings = []
        prev_up = Vector((0.0, 0.0, 1.0))
        for i, p in enumerate(rail_pts):
            if i == 0:
                tan = (rail_pts[1] - p).normalized()
            elif i == len(rail_pts) - 1:
                tan = (p - rail_pts[-2]).normalized()
            else:
                tan = (rail_pts[i + 1] - rail_pts[i - 1]).normalized()
            sd = tan.cross(prev_up).normalized()
            up = sd.cross(tan).normalized()
            prev_up = up
            sc = rail_scales[i]
            rings.append([bm.verts.new(p + sd * (ox * sc) + up * (oz * sc)) for ox, oz in base_cross])
        for i in range(len(rings) - 1):
            r0, r1 = rings[i], rings[i + 1]
            for k in range(4):
                kn = (k + 1) % 4
                bm.faces.new((r0[k], r0[kn], r1[kn], r1[k]))
        bm.faces.new(rings[0][::-1])
        bm.faces.new(rings[-1])
        objs.append(finalize_mesh(bm, f'RubRail_{side}', mat_trim, parent=parent, bevel_width=0.002, split_angle_deg=48.0))

    # Broad sculpted stern transom wrap-around bumper lip cleanly encasing RubRail tail ends
    bm = bmesh.new()
    stern_lip = [
        Vector((-0.658, 1.04, 0.244)),
        Vector((-0.648, 1.48, 0.245)),
        Vector((-0.578, 1.598, 0.248)),
        Vector((-0.448, 1.622, 0.250)),
        Vector(( 0.000, 1.628, 0.252)),
        Vector(( 0.448, 1.622, 0.250)),
        Vector(( 0.578, 1.598, 0.248)),
        Vector(( 0.648, 1.48, 0.245)),
        Vector(( 0.658, 1.04, 0.244)),
    ]
    lip_smooth = resample_points(stern_lip, samples_per_seg=4)
    loft_tube(bm, lip_smooth, [(-0.044, -0.056), (0.044, -0.052), (0.048, -0.012), (0.034, 0.024), (-0.034, 0.024)])
    objs.append(finalize_mesh(bm, 'SternPlatformLip', mat_charcoal, parent=parent, bevel_width=0.006, split_angle_deg=45.0))

    # Lower sculpted stern bumper apron framing the transom pump pocket cleanly
    bm = bmesh.new()
    apron_secs = [
        [(-0.56, 1.56, 0.215), ( 0.56, 1.56, 0.215), ( 0.54, 1.56, 0.015), (-0.54, 1.56, 0.015)],
        [(-0.54, 1.61, 0.220), ( 0.54, 1.61, 0.220), ( 0.49, 1.60, 0.040), (-0.49, 1.60, 0.040)],
    ]
    loft_closed_sections(bm, apron_secs, sharp_cols=[0, 1, 2, 3], cap_front=True, cap_back=True)
    objs.append(finalize_mesh(bm, 'SternTransomFrame', mat_charcoal, parent=parent, bevel_width=0.008, split_angle_deg=42.0))

    # Anti-slip textured deck mats on running boards (recessed cleanly inside lip)
    for side, sx in [('L', 1.0), ('R', -1.0)]:
        bm = bmesh.new()
        pts = [
            (sx * 0.33, -0.38, 0.220), (sx * 0.56, -0.38, 0.220),
            (sx * 0.56,  0.96, 0.220), (sx * 0.33,  0.96, 0.220),
        ]
        b = [bm.verts.new(p) for p in (pts if sx > 0 else pts[::-1])]
        t = [bm.verts.new((p[0], p[1], p[2] + 0.011)) for p in (pts if sx > 0 else pts[::-1])]
        bm.faces.new(b[::-1])
        bm.faces.new(t)
        for k in range(4):
            kn = (k + 1) % 4
            bm.faces.new((b[k], b[kn], t[kn], t[k]))
        objs.append(finalize_mesh(bm, f'DeckMat_{side}', mat_grip, parent=parent, bevel_width=0.004, split_angle_deg=45.0))

    # Sculpted twin-zone rear swim platform traction mats with central boarding step groove
    for side, sx in [('L', 1.0), ('R', -1.0)]:
        bm = bmesh.new()
        pts = [
            (sx * 0.14, 1.15, 0.220), (sx * 0.49, 1.15, 0.220),
            (sx * 0.47, 1.50, 0.220), (sx * 0.14, 1.50, 0.220),
        ]
        b = [bm.verts.new(p) for p in (pts if sx > 0 else pts[::-1])]
        t = [bm.verts.new((p[0], p[1], p[2] + 0.012)) for p in (pts if sx > 0 else pts[::-1])]
        bm.faces.new(b[::-1])
        bm.faces.new(t)
        for k in range(4):
            kn = (k + 1) % 4
            bm.faces.new((b[k], b[kn], t[kn], t[k]))
        objs.append(finalize_mesh(bm, f'RearDeckMat_{side}', mat_grip, parent=parent, bevel_width=0.004, split_angle_deg=45.0))

    # Central grooved rear step bridge
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.Translation((0.0, 1.40, 0.226)) @ Matrix.Diagonal((0.24, 0.22, 0.010, 1.0)))
    objs.append(finalize_mesh(bm, 'RearDeckMatCenter', mat_grip, parent=parent, bevel_width=0.003, split_angle_deg=45.0))

    # Twin sculpted rear lateral hull sponsons + lower rear transom stabilizer fins
    for side, sx in [('L', 1.0), ('R', -1.0)]:
        bm = bmesh.new()
        sp_secs = [
            [(sx * 0.52, 0.58, -0.02), (sx * 0.555, 0.58, -0.02), (sx * 0.565, 0.58, 0.055), (sx * 0.52, 0.58, 0.055)],
            [(sx * 0.515, 0.96, -0.045), (sx * 0.610, 0.96, -0.045), (sx * 0.620, 0.96, 0.065), (sx * 0.515, 0.96, 0.078)],
            [(sx * 0.495, 1.38, -0.032), (sx * 0.588, 1.38, -0.032), (sx * 0.598, 1.38, 0.068), (sx * 0.495, 1.38, 0.072)],
            [(sx * 0.485, 1.54,  0.000), (sx * 0.530, 1.54,  0.000), (sx * 0.532, 1.54, 0.055), (sx * 0.485, 1.54, 0.058)],
        ]
        loft_closed_sections(bm, [s if sx > 0 else s[::-1] for s in sp_secs])
        objs.append(finalize_mesh(bm, f'RearSponson_{side}', mat_trim, parent=parent, bevel_width=0.007, split_angle_deg=42.0))
    return objs


def build_diamond_yellow_hood(mat_yellow, mat_charcoal, mat_trim, mat_glass, parent):
    """
    Class-A smooth-curved yet razor-creased golden-yellow cowling matching f000/f001/f002/f005:
      - Dramatic sculpted concave cheek groove along the flank
      - Sharp prow arrowhead ridge climbing cleanly up to the black visor
      - Integrated flush teardrop aero mirror pods with dark mirror glass faces (NO thin stalks!)
      - Flush recessed side air-intake vents nestled tightly into the cheek pocket
    """
    objs = []
    # 8 master profile control stations -> Catmull-Rom resampled to 22 smooth stations!
    # Columns: 0=bot_center, 1=bot_out, 2=lower_flank, 3=concave_groove, 4=cheek_crest,
    #          5=shoulder, 6=brow_ridge, 7=top_center, then mirrored left/right.
    specs = [
        # (y,     w_bot, w_flk, w_grv, w_chk, w_shd, w_rge,  z_bot, z_flk, z_grv, z_chk, z_shd, z_rge)
        (-1.49,   0.012, 0.014, 0.012, 0.010, 0.008, 0.004,  0.305, 0.308, 0.312, 0.316, 0.320, 0.326),
        (-1.32,   0.165, 0.195, 0.180, 0.205, 0.145, 0.045,  0.292, 0.335, 0.375, 0.415, 0.468, 0.502),
        (-1.10,   0.320, 0.365, 0.335, 0.375, 0.255, 0.088,  0.278, 0.362, 0.435, 0.495, 0.585, 0.635),
        (-0.84,   0.435, 0.478, 0.418, 0.485, 0.325, 0.125,  0.268, 0.382, 0.475, 0.558, 0.680, 0.735),
        (-0.56,   0.468, 0.505, 0.425, 0.502, 0.340, 0.148,  0.264, 0.385, 0.485, 0.580, 0.715, 0.768),
        (-0.34,   0.435, 0.462, 0.398, 0.455, 0.305, 0.142,  0.265, 0.365, 0.455, 0.545, 0.668, 0.712),
        (-0.18,   0.355, 0.378, 0.335, 0.368, 0.245, 0.112,  0.268, 0.340, 0.415, 0.490, 0.588, 0.625),
        (-0.08,   0.295, 0.310, 0.285, 0.300, 0.205, 0.095,  0.272, 0.322, 0.382, 0.440, 0.520, 0.550),
    ]
    ctrl_secs = []
    for idx, (y, wb, wf, wg, wc, ws, wr, zb, zf, zg, zc, zs, zr) in enumerate(specs):
        # Sweep the trailing rear edge of the yellow cowling diagonally back at the knee bolsters (f000/f002/f005)
        sw = smoothstep(4, 7, idx) * 0.14
        y0, y1, y2, y3, y4, y5, y6, y7 = (
            y + sw * 0.90, y + sw * 0.80, y + sw * 0.55, y + sw * 0.22,
            y - sw * 0.18, y - sw * 0.50, y - sw * 0.65, y - sw * 0.72,
        )
        ctrl_secs.append([
            ( 0.0, y0, zb),
            ( wb,  y1, zb + 0.008),
            ( wf,  y2, zf),
            ( wg,  y3, zg),
            ( wc,  y4, zc),
            ( ws,  y5, zs),
            ( wr,  y6, zr),
            ( 0.0, y7, zr + 0.015),
            (-wr,  y6, zr),
            (-ws,  y5, zs),
            (-wc,  y4, zc),
            (-wg,  y3, zg),
            (-wf,  y2, zf),
            (-wb,  y1, zb + 0.008),
        ])
    smooth_secs = resample_sections(ctrl_secs, samples_per_seg=3)
    # Sharp creases ONLY along lower skirt, dramatic concave side crease, cheek crest, and center prow spine!
    sharp_cols = [0, 1, 3, 4, 7, 10, 11, 13]
    bm = bmesh.new()
    loft_closed_sections(bm, smooth_secs, sharp_cols=sharp_cols, cap_front=True, cap_back=True, cap_sharp=True)
    objs.append(finalize_mesh(bm, 'HoodYellow', mat_yellow, parent=parent, bevel_width=0.0, use_sharp_only=True))

    # Crisp angular matte-black side intake scoops tucked sharply into the yellow cheek groove (f000/f002/f005)
    for side, sx in [('L', 1.0), ('R', -1.0)]:
        bm = bmesh.new()
        v_ctrl = [
            [(sx * 0.425, -0.90, 0.510), (sx * 0.482, -0.90, 0.520), (sx * 0.468, -0.90, 0.548), (sx * 0.415, -0.90, 0.544)],
            [(sx * 0.435, -0.75, 0.506), (sx * 0.545, -0.75, 0.522), (sx * 0.528, -0.75, 0.586), (sx * 0.418, -0.75, 0.585)],
            [(sx * 0.432, -0.58, 0.504), (sx * 0.535, -0.58, 0.518), (sx * 0.518, -0.58, 0.576), (sx * 0.414, -0.58, 0.572)],
            [(sx * 0.425, -0.46, 0.500), (sx * 0.478, -0.46, 0.508), (sx * 0.466, -0.46, 0.538), (sx * 0.410, -0.46, 0.535)],
        ]
        v_smooth = resample_sections([[p for p in (s if sx > 0 else s[::-1])] for s in v_ctrl], samples_per_seg=2)
        loft_closed_sections(bm, v_smooth, sharp_cols=[1, 2], cap_front=True, cap_back=True)
        objs.append(finalize_mesh(bm, f'SideVent_{side}', mat_trim, parent=parent, bevel_width=0.0, split_angle_deg=44.0))

        # Integrated teardrop aero mirror pod seated cleanly ABOVE/OUTBOARD of yellow shoulder (f001/f002/f005)
        bm = bmesh.new()
        m_ctrl = [
            [(sx * 0.398, -0.83, 0.614), (sx * 0.472, -0.83, 0.618), (sx * 0.468, -0.83, 0.646), (sx * 0.394, -0.83, 0.646)],
            [(sx * 0.370, -0.71, 0.606), (sx * 0.588, -0.71, 0.616), (sx * 0.580, -0.71, 0.684), (sx * 0.365, -0.71, 0.680)],
            [(sx * 0.362, -0.59, 0.608), (sx * 0.572, -0.59, 0.620), (sx * 0.562, -0.59, 0.680), (sx * 0.356, -0.59, 0.674)],
            [(sx * 0.382, -0.52, 0.618), (sx * 0.498, -0.52, 0.626), (sx * 0.490, -0.52, 0.664), (sx * 0.376, -0.52, 0.660)],
        ]
        m_smooth = resample_sections([[p for p in (s if sx > 0 else s[::-1])] for s in m_ctrl], samples_per_seg=3)
        loft_closed_sections(bm, m_smooth, sharp_cols=[], cap_front=True, cap_back=True, cap_sharp=False)
        objs.append(finalize_mesh(bm, f'MirrorPod_{side}', mat_charcoal, parent=parent, bevel_width=0.0, split_angle_deg=55.0))

        # Subtle glossy mirror glass inset facing aft (+Y)
        bm = bmesh.new()
        bmesh.ops.create_cube(
            bm, size=1.0,
            matrix=Matrix.Translation((sx * 0.506, -0.570, 0.648)) @ Matrix.Rotation(math.radians(sx * -10), 4, 'Z') @ Matrix.Diagonal((0.095, 0.012, 0.048, 1.0))
        )
        objs.append(finalize_mesh(bm, f'MirrorGlass_{side}', mat_glass, parent=parent, bevel_width=0.002, split_angle_deg=50.0))

    # Sleek smooth angular matte-black windshield / gauge visor sweeping seamlessly into yellow hood
    bm = bmesh.new()
    visor_ctrl = [
        # (y,     w_b,   w_t,   z_b,   z_t)
        (-1.02,  0.032, 0.012, 0.640, 0.662),
        (-0.88,  0.115, 0.046, 0.695, 0.758),
        (-0.70,  0.172, 0.078, 0.728, 0.840),
        (-0.50,  0.184, 0.088, 0.715, 0.882),
        (-0.36,  0.168, 0.082, 0.675, 0.855),
        (-0.31,  0.145, 0.068, 0.635, 0.790),
    ]
    v_ctrl = []
    for y, wb, wt, zb, zt in visor_ctrl:
        v_ctrl.append([
            ( 0.0, y, zb),
            ( wb,  y, zb + 0.008),
            ( wt,  y, zt),
            ( 0.0, y, zt + 0.016),
            (-wt,  y, zt),
            (-wb,  y, zb + 0.008),
        ])
    v_smooth = resample_sections(v_ctrl, samples_per_seg=3)
    loft_closed_sections(bm, v_smooth, sharp_cols=[1, 2, 3, 4, 5], cap_front=True, cap_back=True, cap_sharp=True)
    objs.append(finalize_mesh(bm, 'VisorBlack', mat_trim, parent=parent, bevel_width=0.0, use_sharp_only=True))

    # Glossy recessed digital instrument screen bezel on rear face of visor
    bm = bmesh.new()
    bmesh.ops.create_cube(
        bm, size=1.0,
        matrix=Matrix.Translation((0.0, -0.325, 0.785)) @ Matrix.Rotation(math.radians(26), 4, 'X') @ Matrix.Diagonal((0.145, 0.018, 0.072, 1.0))
    )
    objs.append(finalize_mesh(bm, 'GaugeCluster', mat_glass, parent=parent, bevel_width=0.004, split_angle_deg=45.0))
    return objs


def build_saddle_and_rear_aero(mat_charcoal, mat_seat_blk, mat_silver, parent):
    """Smooth sculpted two-tier straddle saddle, seamless silver rear pad, hollow spoiler & boarding loop."""
    objs = []
    # Main sculpted lower console body flaring smoothly into the recessed swim platform (f003/f004)
    bm = bmesh.new()
    body_ctrl = [
        # (y,    w_bot, w_mid, w_top, z_bot, z_mid, z_top)
        (-0.34,  0.33,  0.295, 0.195, 0.212, 0.345, 0.495),
        (-0.08,  0.315, 0.270, 0.175, 0.212, 0.335, 0.468),
        ( 0.20,  0.325, 0.285, 0.190, 0.212, 0.355, 0.515),
        ( 0.48,  0.352, 0.318, 0.232, 0.212, 0.392, 0.580),
        ( 0.78,  0.365, 0.332, 0.246, 0.212, 0.412, 0.610),
        ( 1.04,  0.350, 0.305, 0.220, 0.212, 0.382, 0.550),
        ( 1.24,  0.308, 0.258, 0.175, 0.212, 0.318, 0.405),
        ( 1.38,  0.242, 0.192, 0.120, 0.212, 0.258, 0.290),
    ]
    b_ctrl = []
    for y, wb, wm, wt, zb, zm, zt in body_ctrl:
        b_ctrl.append([
            (0.0, y, zb), (wb, y, zb + 0.012), (wm, y, zm), (wt, y, zt), (0.0, y, zt + 0.015),
            (-wt, y, zt), (-wm, y, zm), (-wb, y, zb + 0.012),
        ])
    b_smooth = resample_sections(b_ctrl, samples_per_seg=3)
    loft_closed_sections(bm, b_smooth, sharp_cols=[1, 7], cap_front=True, cap_back=True, cap_sharp=False)
    objs.append(finalize_mesh(bm, 'SeatBaseBlack', mat_charcoal, parent=parent, bevel_width=0.0, split_angle_deg=52.0))

    # Front contoured matte-black rider saddle with pronounced rider dip & lumbar divider
    bm = bmesh.new()
    saddle_ctrl = [
        (-0.26, 0.198, 0.445, 0.572),
        (-0.08, 0.172, 0.435, 0.518),
        ( 0.14, 0.176, 0.440, 0.526),
        ( 0.36, 0.200, 0.468, 0.592),
        ( 0.51, 0.214, 0.495, 0.642),
    ]
    s_ctrl = []
    for y, w, zb, zt in saddle_ctrl:
        s_ctrl.append([
            (0.0, y, zb), (w, y, zb + 0.026), (w * 0.88, y, zt - 0.018), (0.0, y, zt + 0.016),
            (-w * 0.88, y, zt - 0.018), (-w, y, zb + 0.026),
        ])
    s_smooth = resample_sections(s_ctrl, samples_per_seg=3)
    loft_closed_sections(bm, s_smooth, sharp_cols=[1, 5], cap_front=True, cap_back=True, cap_sharp=True)
    objs.append(finalize_mesh(bm, 'SaddleFrontBlack', mat_seat_blk, parent=parent, bevel_width=0.0, split_angle_deg=44.0))

    # Crisp beveled silver-white passenger rear pad flush atop saddle step (matching f000/f003/f004/f005)
    bm = bmesh.new()
    pad_ctrl = [
        (0.47, 0.208, 0.558, 0.648),
        (0.64, 0.232, 0.575, 0.702),
        (0.84, 0.230, 0.592, 0.734),
        (0.99, 0.204, 0.602, 0.728),
        (1.06, 0.184, 0.605, 0.702),
    ]
    p_ctrl = []
    for y, w, zb, zt in pad_ctrl:
        p_ctrl.append([
            (0.0, y, zb), (w, y, zb + 0.014), (w * 0.88, y, zt - 0.012), (0.0, y, zt + 0.016),
            (-w * 0.88, y, zt - 0.012), (-w, y, zb + 0.014),
        ])
    p_smooth = resample_sections(p_ctrl, samples_per_seg=3)
    loft_closed_sections(bm, p_smooth, sharp_cols=[2, 4], cap_front=True, cap_back=True, cap_sharp=True)
    objs.append(finalize_mesh(bm, 'SaddleRearSilver', mat_silver, parent=parent, bevel_width=0.0, split_angle_deg=40.0))

    # Bold wide hollow airfoil grab spoiler arch curving smoothly out of seat flanks (f003/f004)
    bm = bmesh.new()
    sp_pts = resample_points([
        (-0.242, 0.82, 0.572),
        (-0.228, 0.96, 0.695),
        (-0.195, 1.05, 0.778),
        (-0.115, 1.088, 0.812),
        ( 0.000, 1.098, 0.822),
        ( 0.115, 1.088, 0.812),
        ( 0.195, 1.05, 0.778),
        ( 0.228, 0.96, 0.695),
        ( 0.242, 0.82, 0.572),
    ], samples_per_seg=4)
    loft_tube(bm, sp_pts, [(-0.056, -0.018), (0.056, -0.016), (0.048, 0.020), (0.0, 0.026), (-0.048, 0.020)])
    objs.append(finalize_mesh(bm, 'RearGrabSpoiler', mat_charcoal, parent=parent, bevel_width=0.006, split_angle_deg=45.0))

    # Sculpted rounded under-spoiler recess tucked cleanly beneath SaddleRearSilver (no boxy brick!)
    bm = bmesh.new()
    cowl_ctrl = [
        [(-0.205, 0.90, 0.560), ( 0.205, 0.90, 0.560), ( 0.188, 0.90, 0.680), (-0.188, 0.90, 0.680)],
        [(-0.186, 0.99, 0.545), ( 0.186, 0.99, 0.628), ( 0.168, 0.99, 0.658), (-0.168, 0.99, 0.658)],
        [(-0.165, 1.045, 0.530), ( 0.165, 1.045, 0.530), ( 0.145, 1.045, 0.612), (-0.145, 1.045, 0.612)],
    ]
    # Keep symmetric left/right height cleanly
    cowl_ctrl[1] = [(-0.186, 0.99, 0.545), ( 0.186, 0.99, 0.545), ( 0.168, 0.99, 0.658), (-0.168, 0.99, 0.658)]
    loft_closed_sections(bm, resample_sections(cowl_ctrl, samples_per_seg=2), sharp_cols=[], cap_front=True, cap_back=True, cap_sharp=False)
    objs.append(finalize_mesh(bm, 'RearSpoilerBackplate', mat_seat_blk, parent=parent, bevel_width=0.006, split_angle_deg=54.0))

    # Broad sculpted ducktail lower boarding wing sweeping smoothly out of rear pedestal (f003/f004)
    bm = bmesh.new()
    bl_pts = resample_points([
        (-0.270, 1.08, 0.408),
        (-0.242, 1.24, 0.418),
        (-0.175, 1.335, 0.436),
        ( 0.000, 1.365, 0.445),
        ( 0.175, 1.335, 0.436),
        ( 0.242, 1.24, 0.418),
        ( 0.270, 1.08, 0.408),
    ], samples_per_seg=4)
    loft_tube(bm, bl_pts, [(-0.044, -0.016), (0.044, -0.014), (0.036, 0.018), (0.0, 0.022), (-0.036, 0.018)])
    objs.append(finalize_mesh(bm, 'BoardingLoopBlack', mat_charcoal, parent=parent, bevel_width=0.005, split_angle_deg=46.0))
    return objs


def build_jet_pump_assembly(mat_charcoal, mat_trim, mat_metal, parent):
    """
    Detailed realistic stern jet-pump showcase matching f004.png:
      - Beveled transom backing plate + 6 stainless flange bolts
      - Ribbed finned pump housing barrel (10 longitudinal stator/cooling ribs)
      - Thick-walled hollow tapered steering nozzle (real recessed inner jet bore!)
      - Sculpted side reverse-bucket brackets, steering pushrod linkage & lower ride-plate lip
      - Flanged starboard exhaust port (hollow bore) & port stainless tow-eye hook
    """
    objs = []

    # Recessed dark transom backing plate + outer chamfered frame
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.Translation((0.0, 1.568, 0.032)) @ Matrix.Diagonal((0.52, 0.042, 0.275, 1.0)))
    objs.append(finalize_mesh(bm, 'JetBackingPlate', mat_trim, parent=parent, bevel_width=0.010, split_angle_deg=42.0))

    # 6 stainless mounting flange bolts clearly visible outboard of side brackets
    bm_bolts = bmesh.new()
    for bx in (-0.224, 0.224):
        for bz in (-0.068, 0.032, 0.132):
            m = Matrix.Translation((bx, 1.594, bz)) @ Matrix.Rotation(math.radians(90), 4, 'X')
            bmesh.ops.create_cone(bm_bolts, cap_ends=True, cap_tris=False, segments=6, radius1=0.012, radius2=0.012, depth=0.018, matrix=m)
    objs.append(finalize_mesh(bm_bolts, 'JetFlangeBolts', mat_metal, parent=parent, bevel_width=0.001, split_angle_deg=40.0))

    # Main pump barrel cylinder
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=28, radius1=0.146, radius2=0.130, depth=0.175)
    for v in bm.verts:
        v.co = Matrix.Rotation(math.radians(90), 3, 'X') @ v.co + Vector((0.0, 1.568, 0.028))
    objs.append(finalize_mesh(bm, 'JetPumpHousing', mat_charcoal, parent=parent, split_angle_deg=44.0))

    # 10 longitudinal cooling/stiffening ribs around the pump barrel (matching f004.png texture!)
    bm_ribs = bmesh.new()
    for k in range(10):
        ang = (k / 10.0) * math.pi * 2.0 + math.pi * 0.1
        rx = math.cos(ang) * 0.138
        rz = 0.028 + math.sin(ang) * 0.138
        if rz < -0.08:
            continue
        rm = Matrix.Translation((rx, 1.576, rz)) @ Matrix.Rotation(ang, 4, 'Y') @ Matrix.Diagonal((0.018, 0.145, 0.014, 1.0))
        bmesh.ops.create_cube(bm_ribs, size=1.0, matrix=rm)
    objs.append(finalize_mesh(bm_ribs, 'JetPumpRibs', mat_trim, parent=parent, bevel_width=0.003, split_angle_deg=42.0))

    # Thick-walled HOLLOW tapered steering nozzle (real open circular jet outlet!)
    bm = bmesh.new()
    segs = 28
    # Station order: outer front -> outer back -> inner back -> inner front (closed hollow tube!)
    profile = [
        (1.595, 0.106),
        (1.665, 0.095),
        (1.755, 0.080),
        (1.755, 0.062),
        (1.665, 0.072),
        (1.595, 0.078),
    ]
    noz_rings = []
    for py, pr in profile:
        ring = []
        for s in range(segs):
            ang = (s / segs) * math.pi * 2.0
            ring.append(bm.verts.new(Vector((math.cos(ang) * pr, py, 0.028 + math.sin(ang) * pr))))
        noz_rings.append(ring)
    n_p = len(noz_rings)
    for i in range(n_p):
        r0, r1 = noz_rings[i], noz_rings[(i + 1) % n_p]
        for s in range(segs):
            sn = (s + 1) % segs
            bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
    objs.append(finalize_mesh(bm, 'JetNozzleCone', mat_metal, parent=parent, bevel_width=0.0, split_angle_deg=46.0))

    # Recessed dark jet bore cap deep inside the hollow nozzle for rich depth shadow
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=20, radius1=0.072, radius2=0.072, depth=0.04)
    for v in bm.verts:
        v.co = Matrix.Rotation(math.radians(90), 3, 'X') @ v.co + Vector((0.0, 1.590, 0.028))
    objs.append(finalize_mesh(bm, 'JetNozzleBore', mat_trim, parent=parent, split_angle_deg=50.0))

    # Twin sculpted curved side brackets / reverse-bucket arms flanking the nozzle
    for side, sx in [('L', 1.0), ('R', -1.0)]:
        bm = bmesh.new()
        br_secs = [
            [(sx * 0.150, 1.54, -0.055), (sx * 0.196, 1.54, -0.055), (sx * 0.196, 1.54, 0.128), (sx * 0.150, 1.54, 0.128)],
            [(sx * 0.145, 1.64, -0.042), (sx * 0.192, 1.64, -0.042), (sx * 0.188, 1.64, 0.118), (sx * 0.145, 1.64, 0.118)],
            [(sx * 0.132, 1.72, -0.015), (sx * 0.168, 1.72, -0.015), (sx * 0.164, 1.72, 0.072), (sx * 0.132, 1.72, 0.072)],
        ]
        loft_closed_sections(bm, [s if sx > 0 else s[::-1] for s in br_secs], sharp_cols=[0, 1, 2, 3], cap_front=True, cap_back=True)
        objs.append(finalize_mesh(bm, f'JetBracket_{side}', mat_charcoal, parent=parent, bevel_width=0.006, split_angle_deg=42.0))

    # Lower horizontal ride-plate guard tongue underneath nozzle
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.Translation((0.0, 1.61, -0.068)) @ Matrix.Diagonal((0.36, 0.22, 0.024, 1.0)))
    objs.append(finalize_mesh(bm, 'JetRidePlate', mat_trim, parent=parent, bevel_width=0.005, split_angle_deg=42.0))

    # Sculpted overhead double-curved jet-pump guard arch matching f004.png
    bm = bmesh.new()
    arch_pts = resample_points([
        (-0.195, 1.56, -0.030),
        (-0.190, 1.628, 0.148),
        (-0.105, 1.662, 0.190),
        ( 0.000, 1.670, 0.198),
        ( 0.105, 1.662, 0.190),
        ( 0.190, 1.628, 0.148),
        ( 0.195, 1.56, -0.030),
    ], samples_per_seg=4)
    loft_tube(bm, arch_pts, [(-0.024, -0.022), (0.024, -0.022), (0.022, 0.022), (-0.022, 0.022)])
    objs.append(finalize_mesh(bm, 'JetGuardArch', mat_charcoal, parent=parent, bevel_width=0.006, split_angle_deg=46.0))

    # Port-side metallic steering pushrod cylinder & nozzle clevis arm
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=14, radius1=0.011, radius2=0.011, depth=0.145)
    for v in bm.verts:
        v.co = Matrix.Rotation(math.radians(90), 3, 'X') @ v.co + Vector((0.118, 1.655, 0.092))
    objs.append(finalize_mesh(bm, 'JetSteeringRod', mat_metal, parent=parent, split_angle_deg=48.0))

    # Starboard hollow flanged exhaust port matching f004.png right of pump
    bm = bmesh.new()
    ex_profile = [(1.555, 0.056), (1.608, 0.052), (1.608, 0.036), (1.565, 0.038)]
    ex_rings = []
    for py, pr in ex_profile:
        ex_rings.append([bm.verts.new(Vector((-0.345 + math.cos(a) * pr, py, 0.056 + math.sin(a) * pr))) for a in [(s / 20.0) * math.pi * 2.0 for s in range(20)]])
    for i in range(len(ex_rings)):
        r0, r1 = ex_rings[i], ex_rings[(i + 1) % len(ex_rings)]
        for s in range(20):
            sn = (s + 1) % 20
            bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
    objs.append(finalize_mesh(bm, 'ExhaustPort', mat_trim, parent=parent, split_angle_deg=46.0))

    # Port-side stainless stern tow-eye loop
    bm = bmesh.new()
    tow_pts = resample_points([
        (0.325, 1.568, 0.135),
        (0.325, 1.622, 0.125),
        (0.325, 1.628, 0.098),
        (0.325, 1.568, 0.088),
    ], samples_per_seg=3)
    loft_tube(bm, tow_pts, [(-0.009, -0.009), (0.009, -0.009), (0.009, 0.009), (-0.009, 0.009)])
    objs.append(finalize_mesh(bm, 'SternTowEye', mat_metal, parent=parent, bevel_width=0.002, split_angle_deg=50.0))
    return objs


def build_steering_assembly(mat_charcoal, mat_trim, mat_metal, mat_accent, root):
    """Rotatable crisp bat-wing steering column with switch cubes, throttle lever & ribbed rubber grips."""
    steer_pivot = Vector((0.0, -0.25, 0.72))
    steer = bpy.data.objects.new('JetskiSteering', None)
    steer.location = steer_pivot
    bpy.context.collection.objects.link(steer)
    steer.parent = root

    # Swept steering stem rising cleanly behind the visor
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=20, radius1=0.080, radius2=0.062, depth=0.20)
    for v in bm.verts:
        v.co = Matrix.Rotation(math.radians(-40), 3, 'X') @ v.co + Vector((0.0, 0.045, 0.035))
    finalize_mesh(bm, 'SteeringStem', mat_charcoal, parent=steer, split_angle_deg=44.0)

    # Smooth sculpted bat-wing handlebar shroud
    bm = bmesh.new()
    p_ctrl = [
        # (x,      y0,    y1,    z0,    z1)
        (-0.21,  0.072, 0.160, 0.095, 0.145),
        (-0.11,  0.045, 0.156, 0.080, 0.160),
        ( 0.00,  0.036, 0.150, 0.072, 0.168),
        ( 0.11,  0.045, 0.156, 0.080, 0.160),
        ( 0.21,  0.072, 0.160, 0.095, 0.145),
    ]
    p_rings = [[(x, y0, z0), (x, y1, z0), (x, y1 - 0.01, z1), (x, y0 + 0.014, z1)] for x, y0, y1, z0, z1 in p_ctrl]
    loft_closed_sections(bm, resample_sections(p_rings, samples_per_seg=3), sharp_cols=[0, 1, 2, 3], cap_front=True, cap_back=True)
    finalize_mesh(bm, 'SteeringPod', mat_charcoal, parent=steer, bevel_width=0.008, split_angle_deg=38.0)

    # Wide protruding exposed matte-black rubber grips (+ switch housing, collars, bar ends, throttle lever)
    sweep_deg = 9.0
    grip_center_l = Vector(( 0.320, 0.132, 0.118))
    grip_center_r = Vector((-0.320, 0.132, 0.118))
    for side, sx, gc in [('L', 1.0, grip_center_l), ('R', -1.0, grip_center_r)]:
        # Switch block cube inboard of grip (start/stop / trim controls)
        bm = bmesh.new()
        bmesh.ops.create_cube(
            bm, size=1.0,
            matrix=Matrix.Translation((sx * 0.218, 0.114, 0.121)) @ Matrix.Rotation(math.radians(sx * sweep_deg), 4, 'Z') @ Matrix.Diagonal((0.038, 0.056, 0.058, 1.0))
        )
        finalize_mesh(bm, f'SwitchBlock_{side}', mat_trim, parent=steer, bevel_width=0.006, split_angle_deg=45.0)

        # Metallic collar flange
        bm = bmesh.new()
        bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=20, radius1=0.031, radius2=0.031, depth=0.020)
        for v in bm.verts:
            v.co = Matrix.Rotation(math.radians(90), 3, 'Y') @ v.co
            v.co = Matrix.Rotation(math.radians(sx * sweep_deg), 3, 'Z') @ v.co
            v.co += Vector((sx * 0.244, 0.119, 0.118))
        finalize_mesh(bm, f'GripCollar_{side}', mat_metal, parent=steer, split_angle_deg=48.0)

        # Main rubber handlebar grip tube (0.175m long, 2.2cm radius — clean palm wrap target!)
        bm = bmesh.new()
        bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=22, radius1=0.022, radius2=0.0225, depth=0.175)
        for v in bm.verts:
            v.co = Matrix.Rotation(math.radians(90), 3, 'Y') @ v.co
            v.co = Matrix.Rotation(math.radians(sx * sweep_deg), 3, 'Z') @ v.co
            v.co += gc
        finalize_mesh(bm, f'HandleGrip_{side}', mat_trim, parent=steer, split_angle_deg=50.0)

        # Subtle molded rubber grip rings for crisp close-up detail
        for k in (-0.055, -0.025, 0.005, 0.035, 0.065):
            bm = bmesh.new()
            bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=18, radius1=0.024, radius2=0.024, depth=0.008)
            for v in bm.verts:
                v.co = Matrix.Rotation(math.radians(90), 3, 'Y') @ v.co
                v.co = Matrix.Rotation(math.radians(sx * sweep_deg), 3, 'Z') @ v.co
                v.co += gc + Matrix.Rotation(math.radians(sx * sweep_deg), 3, 'Z') @ Vector((sx * k, 0.0, 0.0))
            finalize_mesh(bm, f'GripRing_{side}_{int((k + 0.1) * 100)}', mat_trim, parent=steer, split_angle_deg=55.0)

        # Outer metallic bar-end cap
        bm = bmesh.new()
        bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=20, radius1=0.026, radius2=0.023, depth=0.018)
        for v in bm.verts:
            v.co = Matrix.Rotation(math.radians(90), 3, 'Y') @ v.co
            v.co = Matrix.Rotation(math.radians(sx * sweep_deg), 3, 'Z') @ v.co
            v.co += gc + Matrix.Rotation(math.radians(sx * sweep_deg), 3, 'Z') @ Vector((sx * 0.094, 0.0, 0.0))
        finalize_mesh(bm, f'BarEnd_{side}', mat_metal, parent=steer, split_angle_deg=48.0)

    # Small red stop/kill button on left switch block & finger throttle lever on right grip
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=12, radius1=0.009, radius2=0.009, depth=0.012)
    for v in bm.verts:
        v.co = Matrix.Rotation(math.radians(90), 3, 'X') @ v.co + Vector((0.218, 0.145, 0.130))
    finalize_mesh(bm, 'KillButton', mat_accent, parent=steer, split_angle_deg=50.0)

    bm = bmesh.new()
    bmesh.ops.create_cube(
        bm, size=1.0,
        matrix=Matrix.Translation((-0.268, 0.096, 0.104)) @ Matrix.Rotation(math.radians(18), 4, 'Z') @ Matrix.Diagonal((0.068, 0.012, 0.016, 1.0))
    )
    finalize_mesh(bm, 'ThrottleLever', mat_metal, parent=steer, bevel_width=0.003, split_angle_deg=45.0)

    grip_l = steer_pivot + grip_center_l
    grip_r = steer_pivot + grip_center_r
    return steer, grip_l, grip_r


def render_previews(scene):
    scene.render.engine = 'BLENDER_WORKBENCH'
    scene.display.shading.light = 'STUDIO'
    scene.display.shading.color_type = 'MATERIAL'
    scene.display.shading.show_cavity = True
    scene.display.shading.cavity_type = 'WORLD'
    scene.render.resolution_x = 960
    scene.render.resolution_y = 640
    scene.render.image_settings.file_format = 'PNG'

    cam_d = bpy.data.cameras.new('PreviewCam')
    cam_d.lens = 45
    cam = bpy.data.objects.new('PreviewCam', cam_d)
    scene.collection.objects.link(cam)
    scene.camera = cam

    views = [
        ('jetski_iso_front.png', (-3.2, -2.7, 1.35), (0.0, -0.05, 0.36)),
        ('jetski_front.png',     ( 0.0, -4.3, 1.05), (0.0, -0.10, 0.36)),
        ('jetski_side.png',      ( 4.3,  0.0, 0.62), (0.0,  0.0,  0.34)),
        ('jetski_iso_rear.png',  ( 2.8,  2.8, 1.15), (0.0,  0.22, 0.34)),
        ('jetski_rear.png',      ( 0.0,  3.7, 0.78), (0.0,  0.30, 0.30)),
        ('jetski_stern_cu.png',  ( 0.55, 2.75, 0.30), (0.0, 1.48, 0.22)),
        ('jetski_top.png',       ( 0.0,  0.02, 4.7), (0.0,  0.0,  0.30)),
    ]
    for fname, pos, tgt in views:
        cam.location = Vector(pos)
        cam.rotation_euler = (Vector(tgt) - cam.location).to_track_quat('-Z', 'Y').to_euler()
        scene.render.filepath = os.path.join(VERIFY_DIR, fname)
        bpy.ops.render.render(write_still=True)

    bpy.data.objects.remove(cam, do_unlink=True)
    bpy.data.cameras.remove(cam_d)


def main():
    clear_scene()
    scene = bpy.context.scene

    mat_yellow = make_mat('JetskiYellow', (0.90, 0.68, 0.04), roughness=0.16, metallic=0.14, coat=0.92, coat_rough=0.06)
    mat_charcoal = make_mat('JetskiHullBlack', (0.125, 0.138, 0.158), roughness=0.32, metallic=0.14, coat=0.32, coat_rough=0.20)
    mat_seat_blk = make_mat('JetskiSeatBlack', (0.072, 0.078, 0.088), roughness=0.66, metallic=0.02)
    mat_trim = make_mat('JetskiTrimBlack', (0.052, 0.058, 0.065), roughness=0.60, metallic=0.05)
    mat_grip = make_mat('JetskiDeckGrip', (0.145, 0.158, 0.178), roughness=0.78, metallic=0.02)
    mat_metal = make_mat('JetskiMetalDark', (0.34, 0.37, 0.41), roughness=0.30, metallic=0.74)
    mat_silver = make_mat('JetskiPadSilver', (0.81, 0.83, 0.86), roughness=0.38, metallic=0.06)
    mat_glass = make_mat('JetskiGlass', (0.04, 0.06, 0.09), roughness=0.06, metallic=0.82, coat=0.95, coat_rough=0.04)
    mat_accent = make_mat('JetskiAccentRed', (0.82, 0.10, 0.08), roughness=0.35, metallic=0.05)

    root = bpy.data.objects.new('JetskiRoot', None)
    bpy.context.collection.objects.link(root)

    build_hull_and_running_boards(mat_charcoal, mat_trim, mat_grip, root)
    build_diamond_yellow_hood(mat_yellow, mat_charcoal, mat_trim, mat_glass, root)
    build_saddle_and_rear_aero(mat_charcoal, mat_seat_blk, mat_silver, root)
    build_jet_pump_assembly(mat_charcoal, mat_trim, mat_metal, root)
    _, grip_l, grip_r = build_steering_assembly(mat_charcoal, mat_trim, mat_metal, mat_accent, root)

    anchors = {
        'blender': {
            'rider_stand': [0.0, 0.14, 0.231],
            'grip_l': [round(c, 4) for c in grip_l],
            'grip_r': [round(c, 4) for c in grip_r],
            'foot_l': [0.435, -0.055, 0.231],
            'foot_r': [-0.435, -0.055, 0.231],
        },
        'playcanvas': {
            'rider_stand': [0.0, 0.231, -0.14],
            'grip_l': [round(grip_l.x, 4), round(grip_l.z, 4), round(-grip_l.y, 4)],
            'grip_r': [round(grip_r.x, 4), round(grip_r.z, 4), round(-grip_r.y, 4)],
            'foot_l': [0.435, 0.231, 0.055],
            'foot_r': [-0.435, 0.231, 0.055],
        }
    }
    with open(OUT_ANCHORS, 'w', encoding='utf-8') as f:
        json.dump(anchors, f, indent=2)

    render_previews(scene)

    bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND)
    print(f'[JETSKI] Saved {OUT_BLEND}')

    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB,
        export_format='GLB',
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials='EXPORT',
    )
    print(f'[JETSKI] Exported {OUT_GLB} ({os.path.getsize(OUT_GLB) / 1024:.1f} KB)')
    print(f'[JETSKI] Anchors: {json.dumps(anchors["playcanvas"])}')


if __name__ == '__main__':
    main()
