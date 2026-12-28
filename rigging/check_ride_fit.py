"""
Combined Blender verification & measurement script:
Loads YenaiRig + YenaiMesh (evaluated on Ride action) together with JetskiRoot
at the exact rider_stand offset, prints palm-to-HandleGrip errors + foot-to-DeckMat
clearance, and renders 6 close-up & full-body combined shots.
"""

import os
import json
import bpy
from mathutils import Vector

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
YENAI_BLEND = os.path.join(ROOT_DIR, 'rigging', 'yenai_rigged.blend')
JETSKI_BLEND = os.path.join(ROOT_DIR, 'rigging', 'jetski.blend')
ANCHORS_JSON = os.path.join(ROOT_DIR, 'rigging', 'jetski_anchors.json')
OUT_DIR = os.path.join(ROOT_DIR, 'rigging', 'verify_combo')
os.makedirs(OUT_DIR, exist_ok=True)


def mesh_bounds(obj):
    deps = bpy.context.evaluated_depsgraph_get()
    em = obj.evaluated_get(deps)
    me = em.to_mesh()
    mw = em.matrix_world
    pts = [mw @ v.co for v in me.vertices]
    em.to_mesh_clear()
    xs = [p.x for p in pts]
    ys = [p.y for p in pts]
    zs = [p.z for p in pts]
    return Vector((min(xs), min(ys), min(zs))), Vector((max(xs), max(ys), max(zs)))


def main():
    with open(ANCHORS_JSON, 'r', encoding='utf-8') as f:
        anchors = json.load(f)['blender']
    rider_off = Vector(anchors['rider_stand'])

    bpy.ops.wm.open_mainfile(filepath=YENAI_BLEND)
    scene = bpy.context.scene
    arm = bpy.data.objects['YenaiRig']
    ymesh = bpy.data.objects['YenaiMesh']

    # Compute exact rest floor offset of YenaiMesh (reset pose bones explicitly so unmuted NLA never pollutes rest!)
    if arm.animation_data:
        arm.animation_data.action = None
        for tr in arm.animation_data.nla_tracks:
            tr.mute = True
    for pb in arm.pose.bones:
        pb.rotation_mode = 'QUATERNION'
        pb.rotation_quaternion = (1.0, 0.0, 0.0, 0.0)
        pb.location = (0.0, 0.0, 0.0)
        pb.scale = (1.0, 1.0, 1.0)
    bpy.context.view_layer.update()
    rest_bmin, _ = mesh_bounds(ymesh)
    print(f'[FIT] Yenai rest sole bottom z={rest_bmin.z:.4f}')

    # Append Jetski collection objects
    with bpy.data.libraries.load(JETSKI_BLEND, link=False) as (data_from, data_to):
        data_to.objects = data_from.objects
    for obj in data_to.objects:
        if obj is not None:
            scene.collection.objects.link(obj)

    # Position Yenai root so soles sit right on DeckMat top (z=rider_off.z) — matches PlayCanvas glTF placement
    arm.location = Vector((rider_off.x, rider_off.y, rider_off.z - rest_bmin.z))
    ymesh_z_shift = arm.location.z
    print(f'[FIT] Placed YenaiRig at {tuple(round(v, 4) for v in arm.location)} (shift={ymesh_z_shift:.4f})')

    # Play Ride action at frame 0 (and mid-cycle check)
    ride_act = bpy.data.actions.get('Ride')
    if ride_act is None:
        raise RuntimeError('Ride action missing from yenai_rigged.blend')
    arm.animation_data.action = ride_act
    scene.frame_set(0)
    bpy.context.view_layer.update()

    # Exact HandleGrip centers from actual Blender object bounding boxes
    for side in ('L', 'R'):
        grip = bpy.data.objects[f'HandleGrip_{side}']
        gbmin, gbmax = mesh_bounds(grip)
        gc = (gbmin + gbmax) * 0.5
        pb_hand = arm.pose.bones[f'Hand_{side}']
        pb_mid1 = arm.pose.bones[f'Middle1_{side}']
        pb_mid2 = arm.pose.bones[f'Middle2_{side}']
        pb_mid3 = arm.pose.bones[f'Middle3_{side}']
        pb_thb2 = arm.pose.bones[f'Thumb2_{side}']
        mw = arm.matrix_world
        wrist_w = mw @ pb_hand.head
        mid1_w = mw @ pb_mid1.head
        palm_w = (wrist_w + mid1_w) * 0.5
        err = (palm_w - gc).length
        diff = palm_w - gc
        print(
            f'[FIT] {side}: grip=({gc.x:+.4f},{gc.y:+.4f},{gc.z:+.4f}) '
            f'wrist=({wrist_w.x:+.4f},{wrist_w.y:+.4f},{wrist_w.z:+.4f}) '
            f'palm=({palm_w.x:+.4f},{palm_w.y:+.4f},{palm_w.z:+.4f}) '
            f'delta=({diff.x:+.4f},{diff.y:+.4f},{diff.z:+.4f}) dist={err*100:.2f}cm'
        )
        print(
            f'      mid2=({(mw@pb_mid2.head).x:+.4f},{(mw@pb_mid2.head).y:+.4f},{(mw@pb_mid2.head).z:+.4f}) '
            f'mid3=({(mw@pb_mid3.tail).x:+.4f},{(mw@pb_mid3.tail).y:+.4f},{(mw@pb_mid3.tail).z:+.4f}) '
            f'thumb2=({(mw@pb_thb2.head).x:+.4f},{(mw@pb_thb2.head).y:+.4f},{(mw@pb_thb2.head).z:+.4f})'
        )
        for bn in (f'Index1_{side}', f'Index2_{side}', f'Index3_{side}', f'Thumb1_{side}', f'Thumb2_{side}', f'Thumb3_{side}'):
            pb = arm.pose.bones[bn]
            dh = (mw @ pb.head) - gc
            dt = (mw @ pb.tail) - gc
            rh = (dh.y ** 2 + dh.z ** 2) ** 0.5 * 100.0
            rt = (dt.y ** 2 + dt.z ** 2) ** 0.5 * 100.0
            print(f'      {bn:10s} r_yz head={rh:.2f}cm tail={rt:.2f}cm')

    # Foot, pelvis-to-saddle & deck mat height check
    deps = bpy.context.evaluated_depsgraph_get()
    em = ymesh.evaluated_get(deps)
    me = em.to_mesh()
    mw = em.matrix_world
    all_pts = [mw @ v.co for v in me.vertices]
    em.to_mesh_clear()
    foot_pts = [p for p in all_pts if p.z < rider_off.z + 0.14]
    saddle_pts = [p for p in all_pts if abs(p.x) < 0.16 and -0.05 < p.y < 0.30 and 0.40 < p.z < 0.65]
    if saddle_pts:
        sd = bpy.data.objects['SaddleFrontBlack']
        _, smax = mesh_bounds(sd)
        butt_min = min(p.z for p in saddle_pts)
        print(f'[FIT] Butt/Shorts low z={butt_min:.4f} (Saddle dip top~0.522, max={smax.z:.4f}, gap={(butt_min-0.522)*100:+.2f}cm)')
    for side, sgn in (('L', 1), ('R', -1)):
        dm = bpy.data.objects[f'DeckMat_{side}']
        dmin, dmax = mesh_bounds(dm)
        side_pts = [p for p in foot_pts if p.x * sgn > 0.05]
        if side_pts:
            min_z = min(p.z for p in side_pts)
            avg_x = sum(p.x for p in side_pts) / len(side_pts)
            avg_y = sum(p.y for p in side_pts) / len(side_pts)
            print(
                f'[FIT] Foot_{side}: min_z={min_z:.4f} (DeckMat top={dmax.z:.4f}, gap={(min_z-dmax.z)*100:+.2f}cm) '
                f'center=({avg_x:+.3f},{avg_y:+.3f}) mat_x=[{dmin.x:+.3f},{dmax.x:+.3f}]'
            )

    # Render combined shots
    scene.render.engine = 'BLENDER_WORKBENCH'
    scene.display.shading.light = 'STUDIO'
    scene.display.shading.color_type = 'MATERIAL'
    scene.display.shading.show_cavity = True
    scene.display.shading.cavity_type = 'WORLD'
    scene.render.resolution_x = 960
    scene.render.resolution_y = 640
    scene.render.image_settings.file_format = 'PNG'

    cam_d = bpy.data.cameras.new('ComboCam')
    cam_d.lens = 50
    cam = bpy.data.objects.new('ComboCam', cam_d)
    scene.collection.objects.link(cam)
    scene.camera = cam

    g_l = sum(mesh_bounds(bpy.data.objects['HandleGrip_L']), Vector()) * 0.5
    g_r = sum(mesh_bounds(bpy.data.objects['HandleGrip_R']), Vector()) * 0.5

    views = [
        ('combo_side.png',         ( 3.6,  0.15, 0.90), (0.0,  0.00, 0.72)),
        ('combo_iso_front.png',    (-2.8, -2.5,  1.45), (0.0, -0.05, 0.70)),
        ('combo_iso_rear.png',     ( 2.8,  2.8,  1.45), (0.0,  0.05, 0.70)),
        ('combo_front.png',        ( 0.0, -3.5,  1.25), (0.0, -0.05, 0.74)),
        ('cu_combo_grip_L.png',     (g_l.x + 0.34, g_l.y - 0.18, g_l.z + 0.14), g_l),
        ('cu_combo_grip_R.png',     (g_r.x - 0.34, g_r.y + 0.24, g_r.z + 0.14), g_r),
        ('cu_combo_thumb_rear.png', (g_l.x - 0.16, g_l.y + 0.34, g_l.z + 0.28), (g_l.x - 0.02, g_l.y, g_l.z + 0.01)),
        ('cu_combo_front_right.png',(-0.62, -0.58, 1.38), (g_r.x + 0.08, g_r.y + 0.04, g_r.z)),
        ('cu_combo_thumb_front.png',(g_l.x - 0.22, g_l.y - 0.30, g_l.z - 0.08), (g_l.x, g_l.y, g_l.z - 0.01)),
    ]
    for fname, pos, tgt in views:
        cam.location = Vector(pos)
        cam.rotation_euler = (Vector(tgt) - cam.location).to_track_quat('-Z', 'Y').to_euler()
        scene.render.filepath = os.path.join(OUT_DIR, fname)
        bpy.ops.render.render(write_still=True)


if __name__ == '__main__':
    main()
