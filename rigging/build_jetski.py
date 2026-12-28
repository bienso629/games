"""
High-detail Class-A procedural Blender 5.0.1 builder for the angular black/gold-yellow/
silver-white sport jetski matching public/assets/models/ezgif.com-gif-maker-3.gif.

Geometry highlights:
  - High-resolution Catmull-Rom lofted V-hull with crisp automotive creases (keel, lifting strake,
    stepped chine, flared bow splash rails, wrap-around rub rail seamlessly tucked into stern lip)
  - Razor-creased diamond-prow golden-yellow hood with deep concave cheek grooves, louvered
    flush side intake scoops, compact teardrop aero mirror pods with inset mirror glass,
    and recessed nose trim bezel
  - Sleek faceted matte-black windshield visor with inset framed LCD instrument gauge
  - Sculpted ergonomic two-tier saddle with thigh bolsters, raised divider seam, seamless
    curved silver-white passenger pad, wide airfoil rear grab spoiler & smooth boarding wing
  - Clean molded stern jet-pump pocket (ZERO stray protruding rods/stubs/hooks): 14 low-profile
    barrel cooling ribs, matte-black thick-walled hollow steering nozzle with internal stator
    vanes, sculpted side shrouds, tight overhead guard arch, flush ride-plate & recessed exhaust bezel
  - Rotatable JetskiSteering bat-wing column (locked grip anchors matching Yenai IK) with
    sculpted switch pods, brushed collars, red kill button, throttle lever & 12-rib rubber grips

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
VERIFY_DIR = os.path.join(ROOT_DIR, '.verify', 'jetski_after')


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
        bev.angle_limit = math.radians(36.0)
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


def loft_tube(bm, spine_pts, cross_offsets, closed_caps=True, sharp_edges=False):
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
    if sharp_edges:
        bm.edges.ensure_lookup_table()
        for i in range(n - 1):
            r0, r1 = rings[i], rings[i + 1]
            for k in range(m):
                e = bm.edges.get((r0[k], r1[k]))
                if e is not None:
                    e.smooth = False
    if closed_caps:
        bm.faces.new(rings[0][::-1])
        bm.faces.new(rings[-1])


def half_width_at(y):
    u = max(0.0, min(1.0, (y + 1.78) / 3.38))
    if u <= 0.0:
        return 0.006
    bow = math.sin(min(1.0, u / 0.35) * math.pi * 0.5) ** 0.76
    mid_swell = 1.0 + 0.048 * math.sin(max(0.0, (u - 0.28) / 0.72) * math.pi)
    stern = 1.0 - 0.052 * max(0.0, (u - 0.76) / 0.24) ** 1.35
    return max(0.006, 0.610 * bow * mid_swell * stern)


def build_hull_and_running_boards(mat_charcoal, mat_trim, mat_grip, parent):
    objs = []
    bm = bmesh.new()
    # Dense longitudinal stations (38 rings) for razor-clean V-hull reflections & flared bow beak.
    us = [
        0.00, 0.008, 0.018, 0.032, 0.048, 0.068, 0.090, 0.115, 0.142, 0.172,
        0.205, 0.240, 0.278, 0.318, 0.360, 0.405, 0.452, 0.500, 0.548, 0.596,
        0.644, 0.692, 0.738, 0.782, 0.822, 0.858, 0.892, 0.922, 0.948, 0.972,
        0.988, 1.00,
    ]
    sections = []
    for u in us:
        y = -1.78 + u * 3.38
        w = half_width_at(y)
        depth_s = smoothstep(0.0, 0.24, u)
        flare_s = smoothstep(0.0, 0.15, u)
        well_s = smoothstep(0.07, 0.25, u)

        bow_sheer = (1.0 - min(1.0, u / 0.34)) ** 1.85
        rail_top_z = 0.258 + 0.045 * bow_sheer
        keel_z = lerp(rail_top_z - 0.016, -0.24, depth_s ** 0.70) + 0.028 * (u ** 2.3)

        def hz(frac):
            return lerp(keel_z, rail_top_z, frac)

        strake_in = hz(0.24)
        strake_out = hz(0.275)
        chine_in = hz(0.50)
        chine_out = hz(0.555)
        side_step = hz(0.68)
        side_wall = hz(0.77)
        rail_bot = hz(0.84)
        rail_mid = hz(0.925)

        flare = 0.070 * flare_s + 0.005
        rw = w + flare

        splash_env = math.exp(-((u - 0.145) / 0.074) ** 2) * smoothstep(0.008, 0.075, u)
        splash_z = 0.046 * splash_env
        lip_w = lerp(w * 0.44, rw * 0.895, flare_s)
        well_w = lerp(w * 0.28, w * 0.865, smoothstep(0.04, 0.26, u))
        well_z = rail_top_z - 0.036 * well_s
        bow_dome = (1.0 - smoothstep(0.06, 0.23, u)) * smoothstep(0.0, 0.048, u)
        center_z = well_z + 0.036 * bow_dome + 0.005 * (1.0 - bow_dome)
        if u == 0.0:
            center_z = rail_top_z + 0.002
            well_z = rail_top_z
            splash_z = 0.0

        pts = [
            (0.0,         y, keel_z),
            (w * 0.40,    y, strake_in),
            (w * 0.55,    y, strake_out),
            (w * 0.78,    y, chine_in),
            (w * 0.89,    y, chine_out),
            (w * 0.935,   y, side_step),
            (w * 0.955,   y, side_wall),
            (rw * 0.972,  y, rail_bot),
            (rw * 1.036,  y, rail_mid),
            (rw * 0.986,  y, rail_top_z + splash_z * 0.24),
            (lip_w,       y, rail_top_z + splash_z * 0.88),
            (well_w,      y, well_z + splash_z * 0.14),
            (0.0,         y, center_z),
            (-well_w,     y, well_z + splash_z * 0.14),
            (-lip_w,      y, rail_top_z + splash_z * 0.88),
            (-rw * 0.986, y, rail_top_z + splash_z * 0.24),
            (-rw * 1.036, y, rail_mid),
            (-rw * 0.972, y, rail_bot),
            (-w * 0.955,  y, side_wall),
            (-w * 0.935,  y, side_step),
            (-w * 0.89,   y, chine_out),
            (-w * 0.78,   y, chine_in),
            (-w * 0.55,   y, strake_out),
            (-w * 0.40,   y, strake_in),
        ]
        sections.append(pts)

    sharp_cols = [0, 2, 4, 5, 7, 9, 10, 11, 13, 14, 15, 17, 19, 20, 22]
    loft_closed_sections(bm, sections, sharp_cols=sharp_cols, cap_front=True, cap_back=True, cap_sharp=True)
    objs.append(finalize_mesh(bm, 'HullDeckBlack', mat_charcoal, parent=parent, bevel_width=0.0, use_sharp_only=True))

    # Sleek continuous dark rub-rail molding wrapping bow-to-stern and tucking cleanly inside SternPlatformLip
    for side, sx in [('L', 1.0), ('R', -1.0)]:
        rail_pts = []
        rail_scales = []
        for idx, u in enumerate(us):
            if u > 0.965:
                continue
            y = -1.78 + u * 3.38
            w = half_width_at(y)
            flare = 0.070 * smoothstep(0.0, 0.15, u) + 0.005
            rw = w + flare
            bow_sheer = (1.0 - min(1.0, u / 0.34)) ** 1.85
            rail_top_z = 0.258 + 0.045 * bow_sheer
            keel_z = lerp(rail_top_z - 0.016, -0.24, smoothstep(0.0, 0.24, u) ** 0.70) + 0.028 * (u ** 2.3)
            z = lerp(keel_z, rail_top_z, 0.925)
            # Taper smoothly into SternPlatformLip so rub-rail ends blend flush with zero stubs
            tail_tuck = 1.0 - 0.042 * smoothstep(0.88, 0.965, u)
            rail_pts.append(Vector((sx * rw * tail_tuck * (1.004 if idx == 0 else 1.028), y, z)))
            rail_scales.append((smoothstep(0.0, 0.07, u) * 0.78 + 0.22) * (1.0 - 0.45 * smoothstep(0.90, 0.965, u)))
        bm = bmesh.new()
        base_cross = [(-0.014, -0.019), (0.017, -0.014), (0.019, 0.014), (-0.014, 0.018)]
        rings = []
        prev_up = Vector((0.0, 0.0, 1.0))
        for i, p in enumerate(rail_pts):
            tan = (rail_pts[1] - p).normalized() if i == 0 else (p - rail_pts[-2]).normalized() if i == len(rail_pts) - 1 else (rail_pts[i + 1] - rail_pts[i - 1]).normalized()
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
        objs.append(finalize_mesh(bm, f'RubRail_{side}', mat_trim, parent=parent, bevel_width=0.0025, split_angle_deg=44.0))

    # Molded wrap-around stern platform bumper lip with crisp bevels seamlessly enveloping rub-rails
    bm = bmesh.new()
    stern_lip = [
        Vector((-0.654, 1.08, 0.244)),
        Vector((-0.648, 1.44, 0.245)),
        Vector((-0.586, 1.592, 0.248)),
        Vector((-0.455, 1.622, 0.250)),
        Vector(( 0.000, 1.630, 0.252)),
        Vector(( 0.455, 1.622, 0.250)),
        Vector(( 0.586, 1.592, 0.248)),
        Vector(( 0.648, 1.44, 0.245)),
        Vector(( 0.654, 1.08, 0.244)),
    ]
    lip_smooth = resample_points(stern_lip, samples_per_seg=5)
    loft_tube(bm, lip_smooth, [(-0.046, -0.056), (0.044, -0.052), (0.050, -0.012), (0.036, 0.024), (-0.036, 0.024)])
    objs.append(finalize_mesh(bm, 'SternPlatformLip', mat_charcoal, parent=parent, bevel_width=0.006, split_angle_deg=40.0))

    # Deep chamfered stern transom recess bezel cleanly framing the pump cavity
    bm = bmesh.new()
    apron_secs = [
        [(-0.565, 1.555, 0.214), ( 0.565, 1.555, 0.214), ( 0.542, 1.555, 0.010), (-0.542, 1.555, 0.010)],
        [(-0.542, 1.608, 0.218), ( 0.542, 1.608, 0.218), ( 0.495, 1.600, 0.036), (-0.495, 1.600, 0.036)],
    ]
    loft_closed_sections(bm, apron_secs, sharp_cols=[0, 1, 2, 3], cap_front=True, cap_back=True)
    objs.append(finalize_mesh(bm, 'SternTransomFrame', mat_charcoal, parent=parent, bevel_width=0.008, split_angle_deg=40.0))

    # Textured anti-slip side deck mats (top surface stays EXACTLY at z=0.231 matching Yenai soles)
    for side, sx in [('L', 1.0), ('R', -1.0)]:
        bm = bmesh.new()
        pts = [
            (sx * 0.33, -0.38, 0.220), (sx * 0.565, -0.38, 0.220),
            (sx * 0.565,  0.96, 0.220), (sx * 0.33,  0.96, 0.220),
        ]
        b = [bm.verts.new(p) for p in (pts if sx > 0 else pts[::-1])]
        t = [bm.verts.new((p[0], p[1], p[2] + 0.011)) for p in (pts if sx > 0 else pts[::-1])]
        bm.faces.new(b[::-1])
        bm.faces.new(t)
        for k in range(4):
            kn = (k + 1) % 4
            bm.faces.new((b[k], b[kn], t[kn], t[k]))
        objs.append(finalize_mesh(bm, f'DeckMat_{side}', mat_grip, parent=parent, bevel_width=0.0035, split_angle_deg=42.0))

        # Subtle molded transverse grip ribs along side running boards
        bm_ribs = bmesh.new()
        for ry in (-0.28, -0.14, 0.00, 0.14, 0.28, 0.42, 0.56, 0.70, 0.84):
            bmesh.ops.create_cube(
                bm_ribs, size=1.0,
                matrix=Matrix.Translation((sx * 0.448, ry, 0.2315)) @ Matrix.Diagonal((0.195, 0.014, 0.003, 1.0))
            )
        objs.append(finalize_mesh(bm_ribs, f'DeckGripRibs_{side}', mat_trim, parent=parent, bevel_width=0.001, split_angle_deg=48.0))

    # Rear swim platform traction mats with crisp step grooves
    for side, sx in [('L', 1.0), ('R', -1.0)]:
        bm = bmesh.new()
        pts = [
            (sx * 0.145, 1.15, 0.220), (sx * 0.495, 1.15, 0.220),
            (sx * 0.472, 1.505, 0.220), (sx * 0.145, 1.505, 0.220),
        ]
        b = [bm.verts.new(p) for p in (pts if sx > 0 else pts[::-1])]
        t = [bm.verts.new((p[0], p[1], p[2] + 0.012)) for p in (pts if sx > 0 else pts[::-1])]
        bm.faces.new(b[::-1])
        bm.faces.new(t)
        for k in range(4):
            kn = (k + 1) % 4
            bm.faces.new((b[k], b[kn], t[kn], t[k]))
        objs.append(finalize_mesh(bm, f'RearDeckMat_{side}', mat_grip, parent=parent, bevel_width=0.0035, split_angle_deg=42.0))

        bm_rribs = bmesh.new()
        for ry in (1.22, 1.31, 1.40, 1.47):
            bmesh.ops.create_cube(
                bm_rribs, size=1.0,
                matrix=Matrix.Translation((sx * 0.315, ry, 0.2325)) @ Matrix.Diagonal((0.285, 0.014, 0.003, 1.0))
            )
        objs.append(finalize_mesh(bm_rribs, f'RearDeckRibs_{side}', mat_trim, parent=parent, bevel_width=0.001, split_angle_deg=48.0))

    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.Translation((0.0, 1.40, 0.226)) @ Matrix.Diagonal((0.24, 0.22, 0.010, 1.0)))
    objs.append(finalize_mesh(bm, 'RearDeckMatCenter', mat_grip, parent=parent, bevel_width=0.003, split_angle_deg=42.0))

    # Sleek tapered hydrodynamic rear sponsons cleanly chamfered into the hull chines
    for side, sx in [('L', 1.0), ('R', -1.0)]:
        bm = bmesh.new()
        sp_secs = [
            [(sx * 0.515, 0.52, -0.012), (sx * 0.535, 0.52, -0.012), (sx * 0.540, 0.52, 0.042), (sx * 0.515, 0.52, 0.046)],
            [(sx * 0.512, 0.88, -0.042), (sx * 0.605, 0.88, -0.042), (sx * 0.616, 0.88, 0.058), (sx * 0.512, 0.88, 0.076)],
            [(sx * 0.495, 1.32, -0.036), (sx * 0.594, 1.32, -0.036), (sx * 0.604, 1.32, 0.062), (sx * 0.495, 1.32, 0.074)],
            [(sx * 0.486, 1.53,  0.004), (sx * 0.526, 1.53,  0.004), (sx * 0.528, 1.53, 0.052), (sx * 0.486, 1.53, 0.056)],
        ]
        s_smooth = resample_sections([[p for p in (s if sx > 0 else s[::-1])] for s in sp_secs], samples_per_seg=3)
        loft_closed_sections(bm, s_smooth, sharp_cols=[0, 1, 2, 3], cap_front=True, cap_back=True)
        objs.append(finalize_mesh(bm, f'RearSponson_{side}', mat_trim, parent=parent, bevel_width=0.005, split_angle_deg=40.0))
    return objs


def build_diamond_yellow_hood(mat_yellow, mat_charcoal, mat_trim, mat_glass, parent):
    objs = []
    # High-resolution sculpted golden-yellow cowling with sharper cheek creases and sleek diamond nose.
    specs = [
        (-1.50,   0.008, 0.010, 0.008, 0.008, 0.006, 0.003,  0.306, 0.309, 0.313, 0.317, 0.321, 0.326),
        (-1.33,   0.162, 0.194, 0.174, 0.206, 0.142, 0.042,  0.292, 0.336, 0.376, 0.418, 0.470, 0.506),
        (-1.10,   0.318, 0.368, 0.326, 0.382, 0.252, 0.084,  0.278, 0.362, 0.436, 0.502, 0.590, 0.640),
        (-0.84,   0.434, 0.482, 0.405, 0.492, 0.322, 0.122,  0.268, 0.380, 0.476, 0.566, 0.684, 0.740),
        (-0.56,   0.468, 0.510, 0.412, 0.510, 0.338, 0.145,  0.264, 0.382, 0.484, 0.586, 0.718, 0.772),
        (-0.34,   0.434, 0.466, 0.388, 0.460, 0.302, 0.140,  0.265, 0.364, 0.454, 0.548, 0.670, 0.714),
        (-0.18,   0.354, 0.380, 0.328, 0.370, 0.244, 0.110,  0.268, 0.340, 0.414, 0.492, 0.590, 0.626),
        (-0.08,   0.294, 0.312, 0.280, 0.302, 0.204, 0.094,  0.272, 0.322, 0.380, 0.442, 0.522, 0.552),
    ]
    ctrl_secs = []
    for idx, (y, wb, wf, wg, wc, ws, wr, zb, zf, zg, zc, zs, zr) in enumerate(specs):
        sw = smoothstep(4, 7, idx) * 0.145
        y0, y1, y2, y3, y4, y5, y6, y7 = (
            y + sw * 0.90, y + sw * 0.80, y + sw * 0.55, y + sw * 0.22,
            y - sw * 0.18, y - sw * 0.50, y - sw * 0.65, y - sw * 0.72,
        )
        ctrl_secs.append([
            ( 0.0, y0, zb), ( wb, y1, zb + 0.008), ( wf, y2, zf), ( wg, y3, zg),
            ( wc, y4, zc), ( ws, y5, zs), ( wr, y6, zr), ( 0.0, y7, zr + 0.017),
            (-wr, y6, zr), (-ws, y5, zs), (-wc, y4, zc), (-wg, y3, zg),
            (-wf, y2, zf), (-wb, y1, zb + 0.008),
        ])
    smooth_secs = resample_sections(ctrl_secs, samples_per_seg=4)
    sharp_cols = [0, 1, 3, 4, 7, 10, 11, 13]
    bm = bmesh.new()
    loft_closed_sections(bm, smooth_secs, sharp_cols=sharp_cols, cap_front=True, cap_back=True, cap_sharp=True)
    objs.append(finalize_mesh(bm, 'HoodYellow', mat_yellow, parent=parent, bevel_width=0.0, use_sharp_only=True))

    # Crisp recessed dark front bow seam bezel tying nose cowling into hull deck
    bm = bmesh.new()
    seam_pts = resample_points([
        (-0.34, -1.04, 0.286),
        (-0.18, -1.32, 0.300),
        ( 0.00, -1.52, 0.312),
        ( 0.18, -1.32, 0.300),
        ( 0.34, -1.04, 0.286),
    ], samples_per_seg=4)
    loft_tube(bm, seam_pts, [(-0.014, -0.008), (0.014, -0.008), (0.012, 0.010), (-0.012, 0.010)])
    objs.append(finalize_mesh(bm, 'HoodNoseTrim', mat_trim, parent=parent, bevel_width=0.002, split_angle_deg=44.0))

    # Flush louvered side intake scoops + sleek teardrop aero mirror pods matching ezgif.com-gif-maker-3.gif
    for side, sx in [('L', 1.0), ('R', -1.0)]:
        # Outer dark intake bezel nestled tightly inside the sculpted yellow cheek groove
        bm = bmesh.new()
        v_ctrl = [
            [(sx * 0.415, -0.94, 0.494), (sx * 0.464, -0.94, 0.502), (sx * 0.452, -0.94, 0.530), (sx * 0.405, -0.94, 0.528)],
            [(sx * 0.422, -0.78, 0.486), (sx * 0.506, -0.78, 0.502), (sx * 0.492, -0.78, 0.562), (sx * 0.406, -0.78, 0.560)],
            [(sx * 0.418, -0.60, 0.484), (sx * 0.500, -0.60, 0.498), (sx * 0.486, -0.60, 0.556), (sx * 0.402, -0.60, 0.554)],
            [(sx * 0.412, -0.45, 0.486), (sx * 0.458, -0.45, 0.494), (sx * 0.448, -0.45, 0.522), (sx * 0.398, -0.45, 0.520)],
        ]
        v_smooth = resample_sections([[p for p in (s if sx > 0 else s[::-1])] for s in v_ctrl], samples_per_seg=3)
        loft_closed_sections(bm, v_smooth, sharp_cols=[1, 2], cap_front=True, cap_back=True)
        objs.append(finalize_mesh(bm, f'SideVent_{side}', mat_trim, parent=parent, bevel_width=0.0, split_angle_deg=40.0))

        # 3 crisp horizontal intake louvers tucked cleanly inside the sculpted scoop opening
        bm_lv = bmesh.new()
        for lz in (0.508, 0.526, 0.544):
            m = (
                Matrix.Translation((sx * 0.482, -0.70, lz))
                @ Matrix.Rotation(math.radians(sx * -2.5), 4, 'Z')
                @ Matrix.Diagonal((0.024, 0.230, 0.005, 1.0))
            )
            bmesh.ops.create_cube(bm_lv, size=1.0, matrix=m)
        objs.append(finalize_mesh(bm_lv, f'SideVentLouvers_{side}', mat_charcoal, parent=parent, bevel_width=0.001, split_angle_deg=42.0))

        # Compact sculpted teardrop aero mirror winglet hugging upper brow (sleeker than old thick puck)
        bm = bmesh.new()
        m_ctrl = [
            [(sx * 0.365, -0.82, 0.620), (sx * 0.445, -0.82, 0.622), (sx * 0.442, -0.82, 0.646), (sx * 0.362, -0.82, 0.644)],
            [(sx * 0.340, -0.70, 0.614), (sx * 0.548, -0.70, 0.620), (sx * 0.542, -0.70, 0.674), (sx * 0.336, -0.70, 0.670)],
            [(sx * 0.336, -0.59, 0.614), (sx * 0.540, -0.59, 0.624), (sx * 0.532, -0.59, 0.672), (sx * 0.332, -0.59, 0.668)],
            [(sx * 0.352, -0.525, 0.620), (sx * 0.486, -0.525, 0.628), (sx * 0.478, -0.525, 0.660), (sx * 0.348, -0.525, 0.656)],
        ]
        m_smooth = resample_sections([[p for p in (s if sx > 0 else s[::-1])] for s in m_ctrl], samples_per_seg=4)
        loft_closed_sections(bm, m_smooth, sharp_cols=[], cap_front=True, cap_back=True, cap_sharp=False)
        objs.append(finalize_mesh(bm, f'MirrorPod_{side}', mat_charcoal, parent=parent, bevel_width=0.0, split_angle_deg=55.0))

        # Glossy dark mirror glass inset cleanly flush inside aft face
        bm = bmesh.new()
        bmesh.ops.create_cube(
            bm, size=1.0,
            matrix=Matrix.Translation((sx * 0.476, -0.562, 0.646)) @ Matrix.Rotation(math.radians(sx * -11), 4, 'Z') @ Matrix.Diagonal((0.088, 0.010, 0.040, 1.0))
        )
        objs.append(finalize_mesh(bm, f'MirrorGlass_{side}', mat_glass, parent=parent, bevel_width=0.002, split_angle_deg=48.0))

    # Sleek faceted matte-black sport windshield visor with crisp brow crease
    bm = bmesh.new()
    visor_ctrl = [
        (-1.04,  0.026, 0.010, 0.638, 0.656),
        (-0.88,  0.114, 0.044, 0.698, 0.764),
        (-0.69,  0.174, 0.076, 0.730, 0.848),
        (-0.49,  0.186, 0.086, 0.716, 0.892),
        (-0.36,  0.168, 0.080, 0.674, 0.860),
        (-0.305, 0.146, 0.068, 0.632, 0.792),
    ]
    v_ctrl = []
    for y, wb, wt, zb, zt in visor_ctrl:
        v_ctrl.append([
            ( 0.0, y, zb), ( wb, y, zb + 0.008), ( wt, y, zt),
            ( 0.0, y, zt + 0.018), (-wt, y, zt), (-wb, y, zb + 0.008),
        ])
    v_smooth = resample_sections(v_ctrl, samples_per_seg=4)
    loft_closed_sections(bm, v_smooth, sharp_cols=[1, 2, 3, 4, 5], cap_front=True, cap_back=True, cap_sharp=True)
    objs.append(finalize_mesh(bm, 'VisorBlack', mat_trim, parent=parent, bevel_width=0.0, use_sharp_only=True))

    # Framed digital instrument cluster bezel + glossy LCD panel facing rider
    bm = bmesh.new()
    bmesh.ops.create_cube(
        bm, size=1.0,
        matrix=Matrix.Translation((0.0, -0.322, 0.788)) @ Matrix.Rotation(math.radians(26), 4, 'X') @ Matrix.Diagonal((0.162, 0.022, 0.082, 1.0))
    )
    objs.append(finalize_mesh(bm, 'GaugeBezel', mat_charcoal, parent=parent, bevel_width=0.004, split_angle_deg=42.0))

    bm = bmesh.new()
    bmesh.ops.create_cube(
        bm, size=1.0,
        matrix=Matrix.Translation((0.0, -0.314, 0.789)) @ Matrix.Rotation(math.radians(26), 4, 'X') @ Matrix.Diagonal((0.136, 0.010, 0.062, 1.0))
    )
    objs.append(finalize_mesh(bm, 'GaugeCluster', mat_glass, parent=parent, bevel_width=0.002, split_angle_deg=45.0))
    return objs


def build_saddle_and_rear_aero(mat_charcoal, mat_seat_blk, mat_silver, mat_trim, parent):
    objs = []
    # Smooth sculpted lower console pedestal flaring cleanly into rear swim platform
    bm = bmesh.new()
    body_ctrl = [
        (-0.34,  0.330, 0.294, 0.194, 0.212, 0.344, 0.494),
        (-0.08,  0.314, 0.268, 0.172, 0.212, 0.334, 0.468),
        ( 0.20,  0.324, 0.284, 0.188, 0.212, 0.354, 0.514),
        ( 0.48,  0.352, 0.316, 0.230, 0.212, 0.392, 0.580),
        ( 0.78,  0.366, 0.330, 0.244, 0.212, 0.412, 0.610),
        ( 1.04,  0.348, 0.304, 0.218, 0.212, 0.380, 0.548),
        ( 1.24,  0.306, 0.256, 0.174, 0.212, 0.316, 0.402),
        ( 1.38,  0.240, 0.190, 0.118, 0.212, 0.256, 0.288),
    ]
    b_ctrl = []
    for y, wb, wm, wt, zb, zm, zt in body_ctrl:
        b_ctrl.append([
            (0.0, y, zb), (wb, y, zb + 0.012), (wm, y, zm), (wt, y, zt), (0.0, y, zt + 0.015),
            (-wt, y, zt), (-wm, y, zm), (-wb, y, zb + 0.012),
        ])
    b_smooth = resample_sections(b_ctrl, samples_per_seg=4)
    loft_closed_sections(bm, b_smooth, sharp_cols=[1, 7], cap_front=True, cap_back=True, cap_sharp=False)
    objs.append(finalize_mesh(bm, 'SeatBaseBlack', mat_charcoal, parent=parent, bevel_width=0.0, split_angle_deg=50.0))

    # Ergonomic contoured front rider saddle with thigh bolsters and clean lumbar contour
    bm = bmesh.new()
    saddle_ctrl = [
        (-0.26, 0.198, 0.445, 0.574),
        (-0.08, 0.170, 0.434, 0.516),
        ( 0.14, 0.174, 0.438, 0.526),
        ( 0.36, 0.200, 0.466, 0.592),
        ( 0.51, 0.214, 0.494, 0.642),
    ]
    s_ctrl = []
    for y, w, zb, zt in saddle_ctrl:
        s_ctrl.append([
            (0.0, y, zb), (w, y, zb + 0.026), (w * 0.87, y, zt - 0.016), (0.0, y, zt + 0.018),
            (-w * 0.87, y, zt - 0.016), (-w, y, zb + 0.026),
        ])
    s_smooth = resample_sections(s_ctrl, samples_per_seg=4)
    loft_closed_sections(bm, s_smooth, sharp_cols=[1, 5], cap_front=True, cap_back=True, cap_sharp=True)
    objs.append(finalize_mesh(bm, 'SaddleFrontBlack', mat_seat_blk, parent=parent, bevel_width=0.0, split_angle_deg=42.0))

    # Raised stitched bolster seam strip separating black front saddle and silver passenger pad
    bm = bmesh.new()
    seam = resample_points([
        (-0.212, 0.485, 0.575),
        (-0.150, 0.500, 0.638),
        ( 0.000, 0.506, 0.656),
        ( 0.150, 0.500, 0.638),
        ( 0.212, 0.485, 0.575),
    ], samples_per_seg=4)
    loft_tube(bm, seam, [(-0.014, -0.008), (0.014, -0.008), (0.012, 0.009), (-0.012, 0.009)])
    objs.append(finalize_mesh(bm, 'SaddleSeamTrim', mat_trim, parent=parent, bevel_width=0.002, split_angle_deg=45.0))

    # Sleek rounded silver-white passenger rear pad flush into saddle cowl (no boxy rear cliff)
    bm = bmesh.new()
    pad_ctrl = [
        (0.47, 0.208, 0.558, 0.650),
        (0.64, 0.230, 0.576, 0.706),
        (0.84, 0.228, 0.592, 0.738),
        (0.98, 0.200, 0.596, 0.728),
        (1.06, 0.172, 0.592, 0.692),
    ]
    p_ctrl = []
    for y, w, zb, zt in pad_ctrl:
        p_ctrl.append([
            (0.0, y, zb), (w, y, zb + 0.016), (w * 0.86, y, zt - 0.014), (0.0, y, zt + 0.018),
            (-w * 0.86, y, zt - 0.014), (-w, y, zb + 0.016),
        ])
    p_smooth = resample_sections(p_ctrl, samples_per_seg=4)
    loft_closed_sections(bm, p_smooth, sharp_cols=[2, 4], cap_front=True, cap_back=True, cap_sharp=False)
    objs.append(finalize_mesh(bm, 'SaddleRearSilver', mat_silver, parent=parent, bevel_width=0.004, split_angle_deg=42.0))

    # Wide airfoil rear grab spoiler curving cleanly around silver rear pad flanks
    bm = bmesh.new()
    sp_pts = resample_points([
        (-0.242, 0.80, 0.568),
        (-0.230, 0.96, 0.692),
        (-0.194, 1.055, 0.778),
        (-0.115, 1.092, 0.814),
        ( 0.000, 1.102, 0.824),
        ( 0.115, 1.092, 0.814),
        ( 0.194, 1.055, 0.778),
        ( 0.230, 0.96, 0.692),
        ( 0.242, 0.80, 0.568),
    ], samples_per_seg=5)
    loft_tube(bm, sp_pts, [(-0.060, -0.018), (0.060, -0.016), (0.050, 0.022), (0.0, 0.028), (-0.050, 0.022)])
    objs.append(finalize_mesh(bm, 'RearGrabSpoiler', mat_charcoal, parent=parent, bevel_width=0.006, split_angle_deg=44.0))

    # Smooth sculpted under-spoiler recess fairing cleanly meeting pedestal & silver pad
    bm = bmesh.new()
    cowl_ctrl = [
        [(-0.206, 0.90, 0.560), ( 0.206, 0.90, 0.560), ( 0.188, 0.90, 0.678), (-0.188, 0.90, 0.678)],
        [(-0.186, 0.99, 0.542), ( 0.186, 0.99, 0.542), ( 0.168, 0.99, 0.654), (-0.168, 0.99, 0.654)],
        [(-0.162, 1.05, 0.526), ( 0.162, 1.05, 0.526), ( 0.142, 1.05, 0.608), (-0.142, 1.05, 0.608)],
    ]
    loft_closed_sections(bm, resample_sections(cowl_ctrl, samples_per_seg=3), sharp_cols=[], cap_front=True, cap_back=True, cap_sharp=False)
    objs.append(finalize_mesh(bm, 'RearSpoilerBackplate', mat_seat_blk, parent=parent, bevel_width=0.006, split_angle_deg=54.0))
    return objs


def build_jet_pump_assembly(mat_charcoal, mat_trim, mat_nozzle, parent):
    """
    Clean molded stern jet-pump showcase matching ezgif.com-gif-maker-3.gif (f004):
      - NO stray protruding steering rods, NO stubby tow-eye hook, NO sticking hex bolts!
      - Recessed dark molded transom plate & barrel with 14 tight radial cooling ribs
      - Thick-walled matte-black hollow tapered steering nozzle with 3 internal stator vanes
      - Sculpted chamfered side shrouds, tight overhead guard arch & flush ride-plate lip
      - Low-profile flush starboard exhaust bezel recessed into transom molding
    """
    objs = []

    # Clean beveled recessed transom mounting plate
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.Translation((0.0, 1.568, 0.032)) @ Matrix.Diagonal((0.52, 0.044, 0.280, 1.0)))
    objs.append(finalize_mesh(bm, 'JetBackingPlate', mat_trim, parent=parent, bevel_width=0.012, split_angle_deg=42.0))

    # Main pump barrel cylinder
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=36, radius1=0.148, radius2=0.132, depth=0.172)
    for v in bm.verts:
        v.co = Matrix.Rotation(math.radians(90), 3, 'X') @ v.co + Vector((0.0, 1.566, 0.028))
    objs.append(finalize_mesh(bm, 'JetPumpHousing', mat_charcoal, parent=parent, split_angle_deg=42.0))

    # 14 tight molded longitudinal cooling/stiffening ribs hugging the pump barrel cleanly
    bm_ribs = bmesh.new()
    for k in range(14):
        ang = (k / 14.0) * math.pi * 2.0 + math.pi * 0.07
        rx = math.cos(ang) * 0.138
        rz = 0.028 + math.sin(ang) * 0.138
        if rz < -0.075:
            continue
        rm = Matrix.Translation((rx, 1.576, rz)) @ Matrix.Rotation(-ang, 4, 'Y') @ Matrix.Diagonal((0.012, 0.142, 0.012, 1.0))
        bmesh.ops.create_cube(bm_ribs, size=1.0, matrix=rm)
    objs.append(finalize_mesh(bm_ribs, 'JetPumpRibs', mat_trim, parent=parent, bevel_width=0.0025, split_angle_deg=42.0))

    # Thick-walled matte-black HOLLOW tapered steering nozzle (exact exit lip y=1.755, z=0.028 matching jetski.js!)
    bm = bmesh.new()
    segs = 36
    profile = [
        (1.592, 0.110),
        (1.665, 0.098),
        (1.745, 0.084),
        (1.755, 0.079),
        (1.755, 0.063),
        (1.745, 0.060),
        (1.665, 0.070),
        (1.592, 0.078),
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
    objs.append(finalize_mesh(bm, 'JetNozzleCone', mat_nozzle, parent=parent, bevel_width=0.0, split_angle_deg=44.0))

    # Subtle matte-black outer lip bezel ring around the nozzle exit for crisp specular edge catch
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=False, cap_tris=False, segments=36, radius1=0.088, radius2=0.084, depth=0.020)
    for v in bm.verts:
        v.co = Matrix.Rotation(math.radians(90), 3, 'X') @ v.co + Vector((0.0, 1.720, 0.028))
    objs.append(finalize_mesh(bm, 'JetNozzleCollar', mat_trim, parent=parent, bevel_width=0.002, split_angle_deg=48.0))

    # Deep recessed dark nozzle bore + central impeller bullet hub + 3 internal stator vanes
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=24, radius1=0.074, radius2=0.074, depth=0.036)
    for v in bm.verts:
        v.co = Matrix.Rotation(math.radians(90), 3, 'X') @ v.co + Vector((0.0, 1.592, 0.028))
    objs.append(finalize_mesh(bm, 'JetNozzleBore', mat_trim, parent=parent, split_angle_deg=50.0))

    bm_hub = bmesh.new()
    bmesh.ops.create_cone(bm_hub, cap_ends=True, cap_tris=False, segments=20, radius1=0.024, radius2=0.008, depth=0.075)
    for v in bm_hub.verts:
        v.co = Matrix.Rotation(math.radians(90), 3, 'X') @ v.co + Vector((0.0, 1.640, 0.028))
    objs.append(finalize_mesh(bm_hub, 'JetStatorHub', mat_nozzle, parent=parent, split_angle_deg=48.0))

    bm_vanes = bmesh.new()
    for k in range(3):
        ang = (k / 3.0) * math.pi * 2.0 + math.pi * 0.5
        vx = math.cos(ang) * 0.042
        vz = 0.028 + math.sin(ang) * 0.042
        vm = Matrix.Translation((vx, 1.630, vz)) @ Matrix.Rotation(-ang, 4, 'Y') @ Matrix.Diagonal((0.048, 0.056, 0.006, 1.0))
        bmesh.ops.create_cube(bm_vanes, size=1.0, matrix=vm)
    objs.append(finalize_mesh(bm_vanes, 'JetStatorVanes', mat_trim, parent=parent, bevel_width=0.001, split_angle_deg=45.0))

    # Sculpted chamfered side shrouds / reverse-gate cheeks flanking the nozzle cleanly
    for side, sx in [('L', 1.0), ('R', -1.0)]:
        bm = bmesh.new()
        br_secs = [
            [(sx * 0.148, 1.545, -0.056), (sx * 0.198, 1.545, -0.056), (sx * 0.198, 1.545, 0.128), (sx * 0.148, 1.545, 0.128)],
            [(sx * 0.142, 1.642, -0.044), (sx * 0.190, 1.642, -0.044), (sx * 0.186, 1.642, 0.116), (sx * 0.142, 1.642, 0.116)],
            [(sx * 0.126, 1.716, -0.018), (sx * 0.162, 1.716, -0.018), (sx * 0.158, 1.716, 0.072), (sx * 0.126, 1.716, 0.072)],
        ]
        loft_closed_sections(bm, [s if sx > 0 else s[::-1] for s in br_secs], sharp_cols=[0, 1, 2, 3], cap_front=True, cap_back=True)
        objs.append(finalize_mesh(bm, f'JetBracket_{side}', mat_charcoal, parent=parent, bevel_width=0.007, split_angle_deg=42.0))

    # Flush lower horizontal ride-plate lip under pump pocket
    bm = bmesh.new()
    rp_secs = [
        [(-0.20, 1.48, -0.080), ( 0.20, 1.48, -0.080), ( 0.20, 1.48, -0.056), (-0.20, 1.48, -0.056)],
        [(-0.18, 1.69, -0.074), ( 0.18, 1.69, -0.074), ( 0.18, 1.69, -0.054), (-0.18, 1.69, -0.054)],
    ]
    loft_closed_sections(bm, rp_secs, sharp_cols=[0, 1, 2, 3], cap_front=True, cap_back=True)
    objs.append(finalize_mesh(bm, 'JetRidePlate', mat_trim, parent=parent, bevel_width=0.005, split_angle_deg=42.0))

    # Tight double-curved overhead guard arch hugging cleanly over the finned pump barrel
    bm = bmesh.new()
    arch_pts = resample_points([
        (-0.198, 1.562, -0.028),
        (-0.190, 1.622, 0.146),
        (-0.105, 1.656, 0.188),
        ( 0.000, 1.664, 0.196),
        ( 0.105, 1.656, 0.188),
        ( 0.190, 1.622, 0.146),
        ( 0.198, 1.562, -0.028),
    ], samples_per_seg=5)
    loft_tube(bm, arch_pts, [(-0.025, -0.021), (0.025, -0.021), (0.022, 0.021), (-0.022, 0.021)])
    objs.append(finalize_mesh(bm, 'JetGuardArch', mat_charcoal, parent=parent, bevel_width=0.006, split_angle_deg=46.0))

    # Flush recessed starboard exhaust bezel (low-profile molded into transom, zero protruding pipe!)
    bm = bmesh.new()
    ex_profile = [(1.556, 0.054), (1.582, 0.050), (1.582, 0.036), (1.556, 0.036)]
    ex_rings = []
    for py, pr in ex_profile:
        ex_rings.append([bm.verts.new(Vector((-0.345 + math.cos(a) * pr, py, 0.056 + math.sin(a) * pr))) for a in [(s / 24.0) * math.pi * 2.0 for s in range(24)]])
    for i in range(len(ex_rings)):
        r0, r1 = ex_rings[i], ex_rings[(i + 1) % len(ex_rings)]
        for s in range(24):
            sn = (s + 1) % 24
            bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
    objs.append(finalize_mesh(bm, 'ExhaustPort', mat_trim, parent=parent, split_angle_deg=44.0))
    return objs


def build_steering_assembly(mat_charcoal, mat_trim, mat_metal, mat_accent, root):
    steer_pivot = Vector((0.0, -0.25, 0.72))
    steer = bpy.data.objects.new('JetskiSteering', None)
    steer.location = steer_pivot
    bpy.context.collection.objects.link(steer)
    steer.parent = root

    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=28, radius1=0.080, radius2=0.062, depth=0.20)
    for v in bm.verts:
        v.co = Matrix.Rotation(math.radians(-40), 3, 'X') @ v.co + Vector((0.0, 0.045, 0.035))
    finalize_mesh(bm, 'SteeringStem', mat_charcoal, parent=steer, split_angle_deg=44.0)

    bm = bmesh.new()
    p_ctrl = [
        (-0.21,  0.072, 0.160, 0.095, 0.145),
        (-0.11,  0.045, 0.156, 0.080, 0.160),
        ( 0.00,  0.036, 0.150, 0.072, 0.168),
        ( 0.11,  0.045, 0.156, 0.080, 0.160),
        ( 0.21,  0.072, 0.160, 0.095, 0.145),
    ]
    p_rings = [[(x, y0, z0), (x, y1, z0), (x, y1 - 0.01, z1), (x, y0 + 0.014, z1)] for x, y0, y1, z0, z1 in p_ctrl]
    loft_closed_sections(bm, resample_sections(p_rings, samples_per_seg=4), sharp_cols=[0, 1, 2, 3], cap_front=True, cap_back=True)
    finalize_mesh(bm, 'SteeringPod', mat_charcoal, parent=steer, bevel_width=0.008, split_angle_deg=38.0)

    # Locked grip anchors matching Yenai two-bone arm IK & wrapped fingers.
    sweep_deg = 9.0
    grip_center_l = Vector(( 0.320, 0.132, 0.118))
    grip_center_r = Vector((-0.320, 0.132, 0.118))
    for side, sx, gc in [('L', 1.0, grip_center_l), ('R', -1.0, grip_center_r)]:
        bm = bmesh.new()
        bmesh.ops.create_cube(
            bm, size=1.0,
            matrix=Matrix.Translation((sx * 0.218, 0.114, 0.121)) @ Matrix.Rotation(math.radians(sx * sweep_deg), 4, 'Z') @ Matrix.Diagonal((0.038, 0.056, 0.058, 1.0))
        )
        finalize_mesh(bm, f'SwitchBlock_{side}', mat_trim, parent=steer, bevel_width=0.006, split_angle_deg=44.0)

        bm = bmesh.new()
        bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=28, radius1=0.031, radius2=0.031, depth=0.020)
        for v in bm.verts:
            v.co = Matrix.Rotation(math.radians(90), 3, 'Y') @ v.co
            v.co = Matrix.Rotation(math.radians(sx * sweep_deg), 3, 'Z') @ v.co
            v.co += Vector((sx * 0.244, 0.119, 0.118))
        finalize_mesh(bm, f'GripCollar_{side}', mat_metal, parent=steer, split_angle_deg=46.0)

        bm = bmesh.new()
        bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=28, radius1=0.022, radius2=0.0225, depth=0.175)
        for v in bm.verts:
            v.co = Matrix.Rotation(math.radians(90), 3, 'Y') @ v.co
            v.co = Matrix.Rotation(math.radians(sx * sweep_deg), 3, 'Z') @ v.co
            v.co += gc
        finalize_mesh(bm, f'HandleGrip_{side}', mat_trim, parent=steer, split_angle_deg=48.0)

        # 12 crisp fine molded rubber grip ribs
        bm_gr = bmesh.new()
        for idx in range(12):
            k = -0.070 + idx * 0.0128
            m = (
                Matrix.Translation(gc + Matrix.Rotation(math.radians(sx * sweep_deg), 3, 'Z') @ Vector((sx * k, 0.0, 0.0)))
                @ Matrix.Rotation(math.radians(sx * sweep_deg), 4, 'Z')
                @ Matrix.Rotation(math.radians(90), 4, 'Y')
            )
            bmesh.ops.create_cone(bm_gr, cap_ends=True, cap_tris=False, segments=22, radius1=0.0238, radius2=0.0238, depth=0.0055, matrix=m)
        finalize_mesh(bm_gr, f'GripRibs_{side}', mat_trim, parent=steer, split_angle_deg=55.0)

        bm = bmesh.new()
        bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=26, radius1=0.026, radius2=0.023, depth=0.018)
        for v in bm.verts:
            v.co = Matrix.Rotation(math.radians(90), 3, 'Y') @ v.co
            v.co = Matrix.Rotation(math.radians(sx * sweep_deg), 3, 'Z') @ v.co
            v.co += gc + Matrix.Rotation(math.radians(sx * sweep_deg), 3, 'Z') @ Vector((sx * 0.094, 0.0, 0.0))
        finalize_mesh(bm, f'BarEnd_{side}', mat_metal, parent=steer, split_angle_deg=46.0)

    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=16, radius1=0.009, radius2=0.009, depth=0.012)
    for v in bm.verts:
        v.co = Matrix.Rotation(math.radians(90), 3, 'X') @ v.co + Vector((0.218, 0.145, 0.130))
    finalize_mesh(bm, 'KillButton', mat_accent, parent=steer, split_angle_deg=50.0)

    bm = bmesh.new()
    bmesh.ops.create_cube(
        bm, size=1.0,
        matrix=Matrix.Translation((-0.268, 0.096, 0.104)) @ Matrix.Rotation(math.radians(18), 4, 'Z') @ Matrix.Diagonal((0.068, 0.012, 0.016, 1.0))
    )
    finalize_mesh(bm, 'ThrottleLever', mat_metal, parent=steer, bevel_width=0.003, split_angle_deg=44.0)

    grip_l = steer_pivot + grip_center_l
    grip_r = steer_pivot + grip_center_r
    return steer, grip_l, grip_r


def render_previews(scene):
    os.makedirs(VERIFY_DIR, exist_ok=True)
    scene.render.engine = 'BLENDER_WORKBENCH'
    scene.display.shading.light = 'STUDIO'
    scene.display.shading.color_type = 'MATERIAL'
    scene.display.shading.show_cavity = True
    scene.display.shading.cavity_type = 'WORLD'
    scene.render.resolution_x = 960
    scene.render.resolution_y = 640
    scene.render.image_settings.file_format = 'PNG'

    cam_d = bpy.data.cameras.new('PreviewCam')
    cam_d.lens = 48
    cam = bpy.data.objects.new('PreviewCam', cam_d)
    scene.collection.objects.link(cam)
    scene.camera = cam

    views = [
        ('a_iso_front.png', (-3.1, -2.5, 1.25), (0.0, -0.05, 0.36)),
        ('a_iso_rear.png',  ( 2.6,  2.7, 1.05), (0.0,  0.30, 0.32)),
        ('a_stern_cu.png',  ( 0.45, 2.55, 0.28), (0.0, 1.52, 0.14)),
        ('a_rear.png',      ( 0.0,  3.1, 0.42), (0.0,  1.50, 0.16)),
        ('a_side.png',      ( 4.2,  0.0, 0.62), (0.0,  0.0,  0.34)),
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

    mat_yellow = make_mat('JetskiYellow', (0.92, 0.69, 0.04), roughness=0.14, metallic=0.18, coat=0.95, coat_rough=0.05)
    mat_charcoal = make_mat('JetskiHullBlack', (0.115, 0.128, 0.150), roughness=0.30, metallic=0.18, coat=0.38, coat_rough=0.18)
    mat_seat_blk = make_mat('JetskiSeatBlack', (0.068, 0.074, 0.084), roughness=0.68, metallic=0.02)
    mat_trim = make_mat('JetskiTrimBlack', (0.046, 0.052, 0.060), roughness=0.58, metallic=0.08)
    mat_nozzle = make_mat('JetskiNozzleBlack', (0.036, 0.040, 0.048), roughness=0.40, metallic=0.22)
    mat_grip = make_mat('JetskiDeckGrip', (0.135, 0.148, 0.168), roughness=0.80, metallic=0.02)
    mat_metal = make_mat('JetskiMetalDark', (0.42, 0.46, 0.50), roughness=0.26, metallic=0.84)
    mat_silver = make_mat('JetskiPadSilver', (0.83, 0.85, 0.88), roughness=0.36, metallic=0.08)
    mat_glass = make_mat('JetskiGlass', (0.035, 0.055, 0.085), roughness=0.05, metallic=0.88, coat=0.98, coat_rough=0.03)
    mat_accent = make_mat('JetskiAccentRed', (0.84, 0.10, 0.08), roughness=0.34, metallic=0.06)

    root = bpy.data.objects.new('JetskiRoot', None)
    bpy.context.collection.objects.link(root)

    build_hull_and_running_boards(mat_charcoal, mat_trim, mat_grip, root)
    build_diamond_yellow_hood(mat_yellow, mat_charcoal, mat_trim, mat_glass, root)
    build_saddle_and_rear_aero(mat_charcoal, mat_seat_blk, mat_silver, mat_trim, root)
    build_jet_pump_assembly(mat_charcoal, mat_trim, mat_nozzle, root)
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
