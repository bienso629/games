"""
Imports yenai_unrigged_backup.glb into Blender 5.0.1, builds the exact 74-bone
armature from bone_specs.json, binds weights.npz vertex groups, saves
yenai_rigged.blend, exports game-ready rigged public/assets/models/yenai.glb,
and renders skeleton + pose stress-test verification images.
"""

import os
import json
import math
import bpy
import bmesh
from mathutils import Vector, Euler
import numpy as np

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
SRC_GLB = os.path.join(ROOT_DIR, 'rigging', 'yenai_unrigged_backup.glb')
SPECS_JSON = os.path.join(ROOT_DIR, 'rigging', 'bone_specs.json')
WEIGHTS_NPZ = os.path.join(ROOT_DIR, 'rigging', 'weights.npz')
OUT_BLEND = os.path.join(ROOT_DIR, 'rigging', 'yenai_rigged.blend')
OUT_GLB = os.path.join(ROOT_DIR, 'public', 'assets', 'models', 'yenai.glb')
VERIFY_DIR = os.path.join(ROOT_DIR, 'rigging', 'verify')
os.makedirs(VERIFY_DIR, exist_ok=True)


def gltf_to_blender(v, ymin_shift):
    x, y_floor, z = v
    return Vector((x, -z, y_floor + ymin_shift))


def compute_bone_roll(eb, name):
    if name == 'Root':
        eb.align_roll(Vector((0.0, 0.0, 1.0)))
    elif any(k in name for k in ('Spine', 'Hips', 'Chest', 'Neck', 'Head', 'Jaw', 'Eye_')):
        eb.align_roll(Vector((0.0, -1.0, 0.0)))
    elif any(k in name for k in ('UpLeg', 'Leg', 'Foot', 'ToeBase')):
        eb.align_roll(Vector((0.0, -1.0, 0.0)))
    else:
        eb.align_roll(Vector((0.0, 0.0, 1.0)))


def render_verify_views(scene, arm_obj, mesh_obj, poses):
    scene.render.engine = 'BLENDER_WORKBENCH'
    scene.display.shading.light = 'STUDIO'
    scene.display.shading.color_type = 'SINGLE'
    scene.display.shading.single_color = (0.76, 0.72, 0.68)
    scene.display.shading.show_cavity = True
    scene.display.shading.cavity_type = 'WORLD'
    scene.render.resolution_x = 960
    scene.render.resolution_y = 720
    scene.render.image_settings.file_format = 'PNG'

    cam_data = bpy.data.cameras.new('VerifyCam')
    cam_data.lens = 50
    cam_obj = bpy.data.objects.new('VerifyCam', cam_data)
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    def look_at(pos, target):
        cam_obj.location = Vector(pos)
        direction = Vector(target) - cam_obj.location
        cam_obj.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()

    def reset_pose():
        for pb in arm_obj.pose.bones:
            pb.rotation_mode = 'XYZ'
            pb.rotation_euler = (0.0, 0.0, 0.0)
            pb.location = (0.0, 0.0, 0.0)

    def render_with_bones(fname, pos, target):
        reset_pose()
        bpy.context.view_layer.update()
        bm = bmesh.new()
        for pb in arm_obj.pose.bones:
            h = arm_obj.matrix_world @ pb.head
            t = arm_obj.matrix_world @ pb.tail
            vec = t - h
            ln = vec.length
            if ln < 1e-4:
                continue
            r = max(0.0025, min(0.013, ln * 0.11))
            mid = h + vec * 0.25
            up = vec.normalized()
            ref = Vector((0, 0, 1)) if abs(up.z) < 0.9 else Vector((1, 0, 0))
            ax1 = up.cross(ref).normalized() * r
            ax2 = up.cross(ax1).normalized() * r
            vh = bm.verts.new(h)
            vt = bm.verts.new(t)
            ring = [bm.verts.new(mid + ax1), bm.verts.new(mid + ax2), bm.verts.new(mid - ax1), bm.verts.new(mid - ax2)]
            for i in range(4):
                rn = ring[(i + 1) % 4]
                bm.faces.new([vh, rn, ring[i]])
                bm.faces.new([ring[i], rn, vt])
        px_mesh = bpy.data.meshes.new('BoneProxy')
        bm.to_mesh(px_mesh)
        bm.free()
        px_obj = bpy.data.objects.new('BoneProxy', px_mesh)
        mat = bpy.data.materials.new('BoneProxyMat')
        mat.diffuse_color = (0.0, 0.95, 0.68, 1.0)
        px_obj.data.materials.append(mat)
        px_obj.color = (0.0, 0.95, 0.68, 1.0)
        scene.collection.objects.link(px_obj)

        scene.display.shading.color_type = 'OBJECT'
        mesh_obj.color = (0.68, 0.75, 0.84, 0.30)
        scene.display.shading.show_xray = True
        scene.display.shading.xray_alpha = 0.28
        scene.render.filepath = os.path.join(VERIFY_DIR, fname)
        look_at(pos, target)
        bpy.ops.render.render(write_still=True)

        scene.display.shading.show_xray = False
        scene.display.shading.color_type = 'TEXTURE'
        bpy.data.objects.remove(px_obj, do_unlink=True)
        bpy.data.meshes.remove(px_mesh)
        bpy.data.materials.remove(mat)

    render_with_bones('skeleton_front.png', (0.0, -3.2, 0.08), (0.0, 0.0, 0.00))
    render_with_bones('skeleton_side.png', (2.9, 0.0, 0.08), (0.0, 0.0, 0.00))
    render_with_bones('skeleton_hand_left.png', (0.855, 0.045, 0.96), (0.855, 0.045, 0.465))
    render_with_bones('skeleton_head.png', (0.62, -0.35, 0.74), (0.0, -0.02, 0.72))

    # Print bone local axes so pose checks are physically accurate
    print('[RIG] Sample local axes (X/Y/Z in Blender world):')
    for bn in ['Hips', 'UpperArm_L', 'ForeArm_L', 'Hand_L', 'Index1_L', 'Thumb1_L', 'UpLeg_L', 'Leg_L', 'Foot_L', 'Jaw']:
        b = arm_obj.data.bones[bn]
        m = b.matrix_local.to_3x3()
        print(f'  {bn:12s}: X={tuple(round(v,2) for v in m.col[0])}, Y(bone)={tuple(round(v,2) for v in m.col[1])}, Z={tuple(round(v,2) for v in m.col[2])}')

    for pname, pose_dict, cam_pos, cam_tgt in poses:
        reset_pose()
        for bname, rot_deg in pose_dict.items():
            pb = arm_obj.pose.bones.get(bname)
            if pb:
                pb.rotation_mode = 'XYZ'
                pb.rotation_euler = Euler([math.radians(a) for a in rot_deg], 'XYZ')
        bpy.context.view_layer.update()
        scene.display.shading.color_type = 'SINGLE'
        scene.display.shading.single_color = (0.76, 0.72, 0.68)
        scene.render.filepath = os.path.join(VERIFY_DIR, pname)
        look_at(cam_pos, cam_tgt)
        bpy.ops.render.render(write_still=True)

    reset_pose()
    bpy.context.view_layer.update()
    bpy.data.objects.remove(cam_obj, do_unlink=True)
    bpy.data.cameras.remove(cam_data)


def main():
    with open(SPECS_JSON, 'r', encoding='utf-8') as f:
        specs = json.load(f)
    ymin = float(specs['ymin'])
    bone_specs = specs['bones']

    wz = np.load(WEIGHTS_NPZ)
    w_idx = wz['indices']
    w_val = wz['weights']

    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=SRC_GLB)

    mesh_obj = [o for o in bpy.data.objects if o.type == 'MESH'][0]
    mesh_obj.name = 'YenaiMesh'
    mesh_obj.data.name = 'YenaiMeshData'

    bpy.ops.object.select_all(action='DESELECT')
    mesh_obj.select_set(True)
    bpy.context.view_layer.objects.active = mesh_obj
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    n_verts = len(mesh_obj.data.vertices)
    print(f'[RIG] Blender mesh verts: {n_verts}, NPZ verts: {len(w_idx)}, bones: {len(bone_specs)}')
    if n_verts != len(w_idx):
        raise RuntimeError(f'Vertex count mismatch! Blender={n_verts} vs GLB={len(w_idx)}')

    # Apply the exact same sleek shoulder/deltoid sculpt used when computing weights.npz
    coords_b = np.empty(n_verts * 3, dtype=np.float32)
    mesh_obj.data.vertices.foreach_get('co', coords_b)
    coords_b = coords_b.reshape(-1, 3)
    # Blender (x, y, z) -> floor-normalized glTF (x, z - ymin, -y)
    px = coords_b[:, 0]
    py = coords_b[:, 2] - ymin
    pz = -coords_b[:, 1]
    ax = np.abs(px)
    sx = np.sign(px)
    def ss(e0, e1, v):
        t = np.clip((v - e0) / max(e1 - e0, 1e-8), 0.0, 1.0)
        return t * t * (3.0 - 2.0 * t)
    guard = ss(0.118, 0.168, ax)
    env_main = np.exp(-((ax - 0.222) / 0.082) ** 2 - ((py - 1.492) / 0.062) ** 2 - ((pz + 0.055) / 0.095) ** 2) * guard
    env_top = np.exp(-((ax - 0.205) / 0.072) ** 2 - ((py - 1.515) / 0.036) ** 2 - ((pz + 0.052) / 0.090) ** 2) * guard
    px = px - sx * (0.018 * env_main + 0.008 * env_top)
    py = py - (0.010 * env_main + 0.014 * env_top)
    pz = pz + (-0.055 - pz) * (0.14 * env_main)
    coords_b[:, 0] = px
    coords_b[:, 1] = -pz
    coords_b[:, 2] = py + ymin
    mesh_obj.data.vertices.foreach_set('co', coords_b.ravel())
    mesh_obj.data.update()

    arm_data = bpy.data.armatures.new('YenaiArmature')
    arm_obj = bpy.data.objects.new('YenaiRig', arm_data)
    bpy.context.scene.collection.objects.link(arm_obj)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode='EDIT')

    edit_bones = arm_data.edit_bones
    created = {}
    for spec in bone_specs:
        eb = edit_bones.new(spec['name'])
        eb.head = gltf_to_blender(spec['head'], ymin)
        eb.tail = gltf_to_blender(spec['tail'], ymin)
        compute_bone_roll(eb, spec['name'])
        if spec['parent']:
            eb.parent = created[spec['parent']]
            eb.use_connect = bool(spec['connected'])
        created[spec['name']] = eb

    bpy.ops.object.mode_set(mode='OBJECT')

    mesh_obj.parent = arm_obj
    mod = mesh_obj.modifiers.new(name='Armature', type='ARMATURE')
    mod.object = arm_obj
    mod.use_vertex_groups = True

    # Create all vertex groups first, then fill cleanly
    vgs = [mesh_obj.vertex_groups.new(name=s['name']) for s in bone_specs]
    for vi in range(n_verts):
        js = w_idx[vi]
        ws = w_val[vi]
        for k in range(4):
            wk = float(ws[k])
            if wk > 0.004:
                vgs[int(js[k])].add([vi], wk, 'REPLACE')

    bpy.context.view_layer.objects.active = mesh_obj
    bpy.ops.object.vertex_group_limit_total(group_select_mode='ALL', limit=4)
    bpy.ops.object.vertex_group_normalize_all(group_select_mode='ALL', lock_active=False)

    # Save editable .blend
    bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND)
    print(f'[RIG] Saved {OUT_BLEND}')

    # Export game-ready glTF 2.0 GLB
    bpy.ops.object.select_all(action='DESELECT')
    arm_obj.select_set(True)
    mesh_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB,
        export_format='GLB',
        use_selection=True,
        export_yup=True,
        export_skins=True,
        export_all_influences=False,
        export_def_bones=False,
        export_texcoords=True,
        export_normals=True,
        export_tangents=True,
        export_materials='EXPORT',
        export_image_format='AUTO',
        export_animations=False,
    )
    print(f'[RIG] Exported {OUT_GLB} ({os.path.getsize(OUT_GLB) / (1024 * 1024):.2f} MB)')

    # Corrected anatomical bend signs verified from pose renders:
    # - Both Left (+X) & Right (-X) arms: local X points forward (-Y), so -72 deg lowers BOTH arms down!
    # - Left fingers (+X): -75..-88 deg curls DOWN into palm!
    # - Jaw is pivot-only (0 skin weight) to protect the sealed closed-mouth scan mesh.
    poses = [
        ('pose_arms_down.png', {
            'UpperArm_L': (-72, 0, 0), 'ForeArm_L': (0, 0, 18),
            'UpperArm_R': (-72, 0, 0), 'ForeArm_R': (0, 0, -18),
            'Head': (0, 12, 0),
        }, (0.0, -3.1, 0.08), (0.0, 0.0, 0.02)),
        ('pose_stride.png', {
            'Hips': (4, 10, 0), 'Spine': (-3, -6, 0), 'Chest': (0, -8, 0),
            'UpperArm_L': (-68, 0, 24),  'ForeArm_L': (0, 0, 42),
            'UpperArm_R': (-68, 0, -28), 'ForeArm_R': (0, 0, -48),
            'UpLeg_L': (-38, 0, 0), 'Leg_L': (52, 0, 0), 'Foot_L': (-12, 0, 0),
            'UpLeg_R': (26, 0, 0), 'Leg_R': (18, 0, 0), 'Foot_R': (18, 0, 0), 'ToeBase_R': (-28, 0, 0),
        }, (2.6, -1.6, 0.12), (0.0, 0.0, 0.02)),
        ('pose_fist_left.png', {
            'Thumb1_L': (-28, 0, 16), 'Thumb2_L': (-32, 0, 18), 'Thumb3_L': (-38, 0, 12),
            'Index1_L': (-75, 0, 0), 'Index2_L': (-85, 0, 0), 'Index3_L': (-55, 0, 0),
            'Middle1_L': (-78, 0, 0), 'Middle2_L': (-88, 0, 0), 'Middle3_L': (-58, 0, 0),
            'Ring1_L': (-80, 0, 0), 'Ring2_L': (-88, 0, 0), 'Ring3_L': (-58, 0, 0),
            'Pinky1_L': (-82, 0, 0), 'Pinky2_L': (-88, 0, 0), 'Pinky3_L': (-58, 0, 0),
        }, (0.86, -0.34, 0.42), (0.85, 0.045, 0.465)),
        ('pose_index_point_left.png', {
            'Thumb1_L': (-22, 0, 14), 'Thumb2_L': (-26, 0, 14), 'Thumb3_L': (-28, 0, 10),
            'Middle1_L': (-78, 0, 0), 'Middle2_L': (-88, 0, 0), 'Middle3_L': (-58, 0, 0),
            'Ring1_L': (-80, 0, 0), 'Ring2_L': (-88, 0, 0), 'Ring3_L': (-58, 0, 0),
            'Pinky1_L': (-82, 0, 0), 'Pinky2_L': (-88, 0, 0), 'Pinky3_L': (-58, 0, 0),
        }, (0.86, -0.34, 0.45), (0.86, 0.045, 0.465)),
        ('pose_head_jaw.png', {
            'Neck': (6, 14, 0), 'Head': (4, 18, -4), 'Jaw': (-12, 0, 0),
        }, (0.32, -0.78, 0.74), (0.0, -0.02, 0.72)),
    ]
    render_verify_views(bpy.context.scene, arm_obj, mesh_obj, poses)
    print('[RIG] All verification renders complete!')


if __name__ == '__main__':
    main()
