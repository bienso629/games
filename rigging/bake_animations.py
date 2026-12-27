"""
Authors and bakes 4 grounded, game-ready humanoid Actions onto the 74-bone
YenaiRig inside Blender 5.0.1:
  - Idle (3.2s seamless loop)
  - Walk (1.0s seamless loop, 2 athletic steps)
  - Run  (0.64s seamless loop, dynamic sprint with springy flight arc)
  - Jump (0.85s non-looping takeoff -> tuck -> hang -> landing)

Saves:
  - rigging/yenai_rigged.blend     (with editable NLA tracks & Actions)
  - public/assets/models/yenai.glb (with skins + 4 embedded glTF 2.0 animations)
  - rigging/verify_anim/*.png      (clay pose frames for every clip)
"""

import os
import math
import bpy
from mathutils import Vector, Quaternion, Matrix

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
SRC_BLEND = os.path.join(ROOT_DIR, 'rigging', 'yenai_rigged.blend')
OUT_GLB = os.path.join(ROOT_DIR, 'public', 'assets', 'models', 'yenai.glb')
VERIFY_DIR = os.path.join(ROOT_DIR, 'rigging', 'verify_anim')
os.makedirs(VERIFY_DIR, exist_ok=True)

FPS = 30


def world_quat(axis_xyz, deg):
    return Quaternion(Vector(axis_xyz).normalized(), math.radians(deg))


def compose_world_rot(rot_list):
    """Compose a sequence of (world_axis, deg) rotations left-to-right (first applied first)."""
    q = Quaternion((1.0, 0.0, 0.0, 0.0))
    for axis, deg in rot_list:
        if abs(deg) > 1e-6:
            q = world_quat(axis, deg) @ q
    return q


def set_world_rot_delta(arm_obj, pb, delta_world_q):
    """
    Apply a world-space rotation delta relative to this bone's rest orientation,
    computed strictly in parent-local quaternion space so bone roll never causes axis bugs!
    """
    # Rest orientation of bone in armature space (3x3)
    bone = pb.bone
    rest_arm_q = bone.matrix_local.to_quaternion()

    if pb.parent:
        parent_pose_q = pb.parent.matrix.to_quaternion()
        parent_rest_q = pb.parent.bone.matrix_local.to_quaternion()
        rel_rest_q = parent_rest_q.inverted() @ rest_arm_q
        desired_arm_q = delta_world_q @ rest_arm_q
        basis_q = rel_rest_q.inverted() @ parent_pose_q.inverted() @ desired_arm_q
    else:
        desired_arm_q = delta_world_q @ rest_arm_q
        basis_q = rest_arm_q.inverted() @ desired_arm_q

    pb.rotation_mode = 'QUATERNION'
    pb.rotation_quaternion = basis_q


def reset_pose(arm_obj):
    for pb in arm_obj.pose.bones:
        pb.rotation_mode = 'QUATERNION'
        pb.rotation_quaternion = Quaternion((1.0, 0.0, 0.0, 0.0))
        pb.location = Vector((0.0, 0.0, 0.0))
        pb.scale = Vector((1.0, 1.0, 1.0))


def apply_pose_world(arm_obj, pose_map, hips_offset=(0.0, 0.0, 0.0)):
    """
    Apply world-space delta rotations in strict topological parent->child order
    so child bones compose cleanly on top of posed parents.
    """
    reset_pose(arm_obj)
    # Process bones in hierarchy order (roots first)
    visited = set()

    def process(pb):
        if pb.name in visited:
            return
        if pb.parent and pb.parent.name not in visited:
            process(pb.parent)
        visited.add(pb.name)
        rots = pose_map.get(pb.name)
        if rots:
            dq = compose_world_rot(rots)
            set_world_rot_delta(arm_obj, pb, dq)
        bpy.context.view_layer.update()

    # Fast path: update matrix chain only when setting a bone that has a rotation or ancestor rotation
    for pb in arm_obj.pose.bones:
        pb.rotation_mode = 'QUATERNION'
    # First compute exact desired pose_map in topological order without excessive full updates
    def visit_fast(bone):
        if bone.name in visited:
            return
        if bone.parent:
            visit_fast(bone.parent)
        visited.add(bone.name)
        pb = arm_obj.pose.bones[bone.name]
        rots = pose_map.get(bone.name)
        if rots:
            dq = compose_world_rot(rots)
            rest_arm_q = bone.matrix_local.to_quaternion()
            desired_arm_q = dq @ rest_arm_q
            if bone.parent:
                # Parent world/armature pose quaternion tracked in cache
                parent_pose_q = posed_arm_q[bone.parent.name]
                parent_rest_q = bone.parent.matrix_local.to_quaternion()
                rel_rest_q = parent_rest_q.inverted() @ rest_arm_q
                basis_q = rel_rest_q.inverted() @ parent_pose_q.inverted() @ desired_arm_q
            else:
                basis_q = rest_arm_q.inverted() @ desired_arm_q
            pb.rotation_quaternion = basis_q
            posed_arm_q[bone.name] = desired_arm_q
        else:
            if bone.parent:
                parent_pose_q = posed_arm_q[bone.parent.name]
                parent_rest_q = bone.parent.matrix_local.to_quaternion()
                rel_rest_q = parent_rest_q.inverted() @ bone.matrix_local.to_quaternion()
                posed_arm_q[bone.name] = parent_pose_q @ rel_rest_q
            else:
                posed_arm_q[bone.name] = bone.matrix_local.to_quaternion()

    visited.clear()
    posed_arm_q = {}
    for bone in arm_obj.data.bones:
        visit_fast(bone)

    # Apply hips world-space translation offset converted into Hips local space
    if any(abs(v) > 1e-6 for v in hips_offset):
        hips_pb = arm_obj.pose.bones['Hips']
        rest_3 = hips_pb.bone.matrix_local.to_3x3()
        hips_pb.location = rest_3.inverted() @ Vector(hips_offset)


def add_arm_and_hand(pm, side, drop_deg, swing_deg, elbow_deg, curls, thumb_curl=18.0):
    """
    Sets UpperArm, ForeArm, Hand, and all 5 fingers cleanly in Blender world space:
    - Character faces -Y, Left = +X, Up = +Z.
    - Right-hand rule around +X (Left): +Y -> +Z -> -Y -> -Z -> +Y.
      So for downward limbs (-Z): NEGATIVE X-rot swings FORWARD (-Y), POSITIVE X-rot bends BACK (+Y).
    - Around +Y (Back): +deg drops Left (+X) DOWN to -Z; -deg drops Right (-X) DOWN to -Z.
    """
    s = 1.0 if side == 'L' else -1.0
    arm_base = [((0, 1, 0), s * drop_deg), ((1, 0, 0), swing_deg)]
    fore_base = [((0, 1, 0), s * drop_deg), ((1, 0, 0), swing_deg - elbow_deg)]
    pm[f'UpperArm_{side}'] = arm_base
    pm[f'UpperArmTwist_{side}'] = arm_base
    pm[f'ForeArm_{side}'] = fore_base
    pm[f'ForeArmTwist_{side}'] = fore_base
    pm[f'Hand_{side}'] = fore_base

    c_idx, c_mid, c_rng, c_pnk = curls
    for fname, c1 in [('Index', c_idx), ('Middle', c_mid), ('Ring', c_rng), ('Pinky', c_pnk)]:
        pm[f'{fname}Meta_{side}'] = fore_base
        pm[f'{fname}1_{side}'] = [((0, 1, 0), s * (drop_deg + c1)), ((1, 0, 0), swing_deg - elbow_deg)]
        pm[f'{fname}2_{side}'] = [((0, 1, 0), s * (drop_deg + c1 * 2.05)), ((1, 0, 0), swing_deg - elbow_deg)]
        pm[f'{fname}3_{side}'] = [((0, 1, 0), s * (drop_deg + c1 * 2.65)), ((1, 0, 0), swing_deg - elbow_deg)]
    pm[f'Thumb1_{side}'] = [((0, 1, 0), s * (drop_deg + thumb_curl * 0.7)), ((0, 0, 1), -s * 14.0), ((1, 0, 0), swing_deg - elbow_deg)]
    pm[f'Thumb2_{side}'] = [((0, 1, 0), s * (drop_deg + thumb_curl * 1.4)), ((0, 0, 1), -s * 18.0), ((1, 0, 0), swing_deg - elbow_deg)]
    pm[f'Thumb3_{side}'] = [((0, 1, 0), s * (drop_deg + thumb_curl * 2.0)), ((0, 0, 1), -s * 20.0), ((1, 0, 0), swing_deg - elbow_deg)]


def foot_lowest_z(arm_obj, sole_clearances):
    """Evaluate posed armature foot/toe heights relative to rest ground plane."""
    bpy.context.view_layer.update()
    best = 999.0
    for bname, head_off, tail_off in sole_clearances:
        pb = arm_obj.pose.bones[bname]
        best = min(best, (arm_obj.matrix_world @ pb.head).z - head_off)
        best = min(best, (arm_obj.matrix_world @ pb.tail).z - tail_off)
    return best


def sample_idle(t):
    """3.2s seamless breathing idle — relaxed arms beside hips, dead-flat planted feet."""
    w = math.sin(2.0 * math.pi * t)
    w2 = math.sin(2.0 * math.pi * t - 0.6)
    pm = {
        # Positive X-rot leans upward torso (+Z) slightly FORWARD (-Y)
        'Spine':  [((1, 0, 0),  1.0 - 0.7 * w)],
        'Spine1': [((1, 0, 0),  0.5 - 0.8 * w)],
        'Spine2': [((1, 0, 0), -0.4 - 1.0 * w)],
        'Chest':  [((1, 0, 0), -0.8 - 1.1 * w)],
        'Neck':   [((1, 0, 0),  0.5 + 0.6 * w), ((0, 0, 1), 1.0 * math.sin(2.0 * math.pi * t + 0.8))],
        'Head':   [((1, 0, 0),  0.6 + 0.7 * w), ((0, 0, 1), 1.6 * math.sin(2.0 * math.pi * t + 0.4))],
        'Clavicle_L': [((0, 1, 0),  5.0 - 1.0 * w)],
        'Clavicle_R': [((0, 1, 0), -5.0 + 1.0 * w)],
    }
    add_arm_and_hand(pm, 'L', 78.0 + 1.2 * w2, -2.0 - 1.0 * w, 14.0 + 1.5 * w2, (16 + 2 * w2, 22 + 2 * w2, 28 + 2 * w2, 33 + 2 * w2), 14)
    add_arm_and_hand(pm, 'R', 78.0 - 1.2 * w2, -2.0 + 1.0 * w, 14.0 - 1.5 * w2, (16 - 2 * w2, 22 - 2 * w2, 28 - 2 * w2, 33 - 2 * w2), 14)
    return pm, 0.0


def sample_walk(t):
    """1.0s seamless athletic beach walk — parallel narrow tracks, aligned pelvis/torso counter-twist, clean heel-strike."""
    p = 2.0 * math.pi * t
    s = math.sin(p)
    c = math.cos(p)

    # Rest scan feet splay outward ~15.5 deg (ankles +-0.134m, shins flare +4.1 deg outward).
    # Distribute internal rotation gradually down the leg so shorts/pockets avoid excess shear
    # while knees and feet track parallel on narrow walking lines (~+-0.085m) with level soles.
    yaw_up = 4.0
    yaw_ut = 8.0
    yaw_lg = 11.0
    yaw_lt = 12.5
    toe_in = 13.5
    up_add = 2.6
    leg_add = 5.6

    # Downward limb convention: NEGATIVE X = forward swing (-Y), POSITIVE X on knee = bend back (+Y).
    # t=0 (c=+1): Right leg forward (contact), Left leg back (push-off).
    hip_r = -26.0 * c - 2.0
    hip_l =  26.0 * c - 2.0
    # Knee bends backward (+deg) most during forward swing (s<0 for R, s>0 for L)
    knee_r = 6.0 + 44.0 * max(0.0, -s) ** 1.3 + 12.0 * max(0.0, -c)
    knee_l = 6.0 + 44.0 * max(0.0,  s) ** 1.3 + 12.0 * max(0.0,  c)
    # Foot/ankle: +deg lifts toes UP (dorsiflex heel strike), -deg points toes DOWN (plantarflex push-off)
    foot_r =  10.0 * c - 14.0 * max(0.0, -c)
    foot_l = -10.0 * c - 14.0 * max(0.0,  c)
    toe_r = 22.0 * max(0.0, -c)
    toe_l = 22.0 * max(0.0,  c)

    # Blender Z-up (Front=-Y, Left=+X, Up=+Z):
    # +Z rotates Right (-X) forward (-Y) when Right leg leads (c=+1).
    # -Z rotates Left (+X) forward (-Y) when Left arm swings forward (c=+1).
    pelvis_yaw = 4.0 * c
    pelvis_roll = 2.2 * s

    pm = {
        'Hips':       [((0, 0, 1), pelvis_yaw), ((0, 1, 0), pelvis_roll), ((1, 0, 0),  2.0)],
        'Spine':      [((0, 0, 1),  1.5 * c), ((1, 0, 0),  1.5)],
        'Spine1':     [((0, 0, 1), -0.6 * c), ((1, 0, 0),  1.0)],
        'Spine2':     [((0, 0, 1), -2.5 * c), ((1, 0, 0),  0.5)],
        'Chest':      [((0, 0, 1), -4.0 * c)],
        'Neck':       [((0, 0, 1), -1.6 * c), ((1, 0, 0), -1.2)],
        'Head':       [((0, 0, 1),  0.0),     ((1, 0, 0), -1.2)],
        'Clavicle_L': [((0, 1, 0),  4.5),     ((0, 0, 1), -4.0 * c)],
        'Clavicle_R': [((0, 1, 0), -4.5),     ((0, 0, 1), -4.0 * c)],

        'UpLeg_R':      [((0, 0, 1),  yaw_up), ((0, 1, 0), -up_add),  ((1, 0, 0), hip_r)],
        'UpLegTwist_R': [((0, 0, 1),  yaw_ut), ((0, 1, 0), -up_add),  ((1, 0, 0), hip_r)],
        'Leg_R':        [((0, 0, 1),  yaw_lg), ((0, 1, 0), -leg_add), ((1, 0, 0), hip_r + knee_r)],
        'LegTwist_R':   [((0, 0, 1),  yaw_lt), ((0, 1, 0), -leg_add), ((1, 0, 0), hip_r + knee_r)],
        'Foot_R':       [((0, 0, 1),  toe_in), ((1, 0, 0), hip_r + knee_r - foot_r)],
        'ToeBase_R':    [((0, 0, 1),  toe_in), ((1, 0, 0), hip_r + knee_r - foot_r - toe_r)],

        'UpLeg_L':      [((0, 0, 1), -yaw_up), ((0, 1, 0),  up_add),  ((1, 0, 0), hip_l)],
        'UpLegTwist_L': [((0, 0, 1), -yaw_ut), ((0, 1, 0),  up_add),  ((1, 0, 0), hip_l)],
        'Leg_L':        [((0, 0, 1), -yaw_lg), ((0, 1, 0),  leg_add), ((1, 0, 0), hip_l + knee_l)],
        'LegTwist_L':   [((0, 0, 1), -yaw_lt), ((0, 1, 0),  leg_add), ((1, 0, 0), hip_l + knee_l)],
        'Foot_L':       [((0, 0, 1), -toe_in), ((1, 0, 0), hip_l + knee_l - foot_l)],
        'ToeBase_L':    [((0, 0, 1), -toe_in), ((1, 0, 0), hip_l + knee_l - foot_l - toe_l)],
    }
    # Opposite arm swing: Left arm forward (-deg) when Right leg forward (c=+1)
    add_arm_and_hand(pm, 'L', 77.0, -24.0 * c - 2.0, 20.0 + 12.0 * max(0.0,  c), (22, 28, 34, 38), 18)
    add_arm_and_hand(pm, 'R', 77.0,  24.0 * c - 2.0, 20.0 + 12.0 * max(0.0, -c), (22, 28, 34, 38), 18)
    return pm, 0.0


def sample_run(t):
    """0.67s dynamic sprint loop — forward lean, strong knee drive, tight pumping elbows, springy lift."""
    p = 2.0 * math.pi * t
    s = math.sin(p)
    c = math.cos(p)

    hip_r = -44.0 * c - 6.0
    hip_l =  44.0 * c - 6.0
    knee_r = 12.0 + 68.0 * max(0.0, -s) ** 1.15 + 18.0 * max(0.0, -c)
    knee_l = 12.0 + 68.0 * max(0.0,  s) ** 1.15 + 18.0 * max(0.0,  c)
    foot_r =  14.0 * c - 18.0 * max(0.0, -c)
    foot_l = -14.0 * c - 18.0 * max(0.0,  c)
    toe_r = 28.0 * max(0.0, -c)
    toe_l = 28.0 * max(0.0,  c)

    pm = {
        'Hips':       [((0, 0, 1), -12.0 * c), ((0, 1, 0), 3.5 * s), ((1, 0, 0),  8.0)],
        'Spine':      [((0, 0, 1),  6.0 * c), ((1, 0, 0),  4.0)],
        'Spine1':     [((0, 0, 1),  5.0 * c), ((1, 0, 0),  3.0)],
        'Spine2':     [((0, 0, 1),  4.0 * c), ((1, 0, 0),  2.0)],
        'Chest':      [((0, 0, 1),  6.0 * c), ((1, 0, 0),  2.0)],
        'Neck':       [((0, 0, 1), -5.0 * c), ((1, 0, 0), -6.5)],
        'Head':       [((0, 0, 1), -7.0 * c), ((1, 0, 0), -7.0)],
        'Clavicle_L': [((0, 1, 0),  4.0), ((0, 0, 1),  6.0 * c)],
        'Clavicle_R': [((0, 1, 0), -4.0), ((0, 0, 1),  6.0 * c)],

        'UpLeg_R':    [((1, 0, 0), hip_r)],
        'UpLegTwist_R':[((1, 0, 0), hip_r)],
        'Leg_R':      [((1, 0, 0), hip_r + knee_r)],
        'LegTwist_R': [((1, 0, 0), hip_r + knee_r)],
        'Foot_R':     [((1, 0, 0), hip_r + knee_r - foot_r)],
        'ToeBase_R':  [((1, 0, 0), hip_r + knee_r - foot_r - toe_r)],

        'UpLeg_L':    [((1, 0, 0), hip_l)],
        'UpLegTwist_L':[((1, 0, 0), hip_l)],
        'Leg_L':      [((1, 0, 0), hip_l + knee_l)],
        'LegTwist_L': [((1, 0, 0), hip_l + knee_l)],
        'Foot_L':     [((1, 0, 0), hip_l + knee_l - foot_l)],
        'ToeBase_L':  [((1, 0, 0), hip_l + knee_l - foot_l - toe_l)],
    }
    add_arm_and_hand(pm, 'L', 74.0, -40.0 * c - 4.0, 82.0 + 12.0 * c, (42, 46, 50, 52), 26)
    add_arm_and_hand(pm, 'R', 74.0,  40.0 * c - 4.0, 82.0 - 12.0 * c, (42, 46, 50, 52), 26)
    flight = max(0.0, 1.0 - abs(c) * 1.9) ** 1.4 * 0.042
    return pm, flight


def lerp(a, b, t):
    return a + (b - a) * t


def smooth(t):
    t = max(0.0, min(1.0, t))
    return t * t * (3.0 - 2.0 * t)


def sample_jump(t):
    """0.87s non-looping jump pose clip: takeoff -> asymmetric tuck -> hang -> landing cushion."""
    # NOTE: hip/armFwd NEG = forward (-Y), knee POS = bend back (+Y), foot POS = toes up
    keys = [
        # (t, hipL, kneeL, footL, hipR, kneeR, footR, armOut, armFwdL, armFwdR, elbow, spineFwd, hipDrop)
        (0.00,  -8, 16, -16, -12, 20, -14, 68, -42, -36, 36,   8, -0.04),
        (0.24, -48, 74, -18,  10, 30, -20, 48, -66, -54, 54,   4,  0.00),
        (0.56, -24, 42, -10, -16, 32, -12, 36, -30, -24, 30,   6,  0.00),
        (0.84, -26, 52, -16, -24, 48, -16, 60, -34, -34, 34,  14, -0.08),
        (1.00,  -4,  8,  -4,  -4,  8,  -4, 72, -10, -10, 18,   2,  0.00),
    ]
    seg = 0
    for i in range(len(keys) - 1):
        if t <= keys[i + 1][0]:
            seg = i
            break
    k0, k1 = keys[seg], keys[seg + 1]
    u = smooth((t - k0[0]) / max(k1[0] - k0[0], 1e-5))
    vals = [lerp(k0[i], k1[i], u) for i in range(1, len(k0))]
    hipL, kneeL, footL, hipR, kneeR, footR, armOut, armFwdL, armFwdR, elbow, spineFwd, hipDrop = vals

    pm = {
        'Spine':      [((1, 0, 0), spineFwd * 0.45)],
        'Spine1':     [((1, 0, 0), spineFwd * 0.35)],
        'Chest':      [((1, 0, 0), spineFwd * 0.20)],
        'Neck':       [((1, 0, 0), -spineFwd * 0.45)],
        'Head':       [((1, 0, 0), -spineFwd * 0.45)],

        'UpLeg_L':    [((1, 0, 0), hipL)],
        'UpLegTwist_L':[((1, 0, 0), hipL)],
        'Leg_L':      [((1, 0, 0), hipL + kneeL)],
        'LegTwist_L': [((1, 0, 0), hipL + kneeL)],
        'Foot_L':     [((1, 0, 0), hipL + kneeL - footL)],

        'UpLeg_R':    [((1, 0, 0), hipR)],
        'UpLegTwist_R':[((1, 0, 0), hipR)],
        'Leg_R':      [((1, 0, 0), hipR + kneeR)],
        'LegTwist_R': [((1, 0, 0), hipR + kneeR)],
        'Foot_R':     [((1, 0, 0), hipR + kneeR - footR)],
    }
    add_arm_and_hand(pm, 'L', armOut, armFwdL, elbow, (22, 26, 30, 34), 18)
    add_arm_and_hand(pm, 'R', armOut, armFwdR, elbow, (22, 26, 30, 34), 18)
    return pm, hipDrop


def bake_action(arm_obj, name, n_frames, sampler, sole_clearances, ground_lock=True):
    action = bpy.data.actions.new(name=name)
    action.use_fake_user = True
    arm_obj.animation_data_create()
    arm_obj.animation_data.action = action

    min_rest_z = foot_lowest_z(arm_obj, sole_clearances) if ground_lock else 0.0
    # Wait: compute rest foot Z in neutral pose first!
    if ground_lock:
        reset_pose(arm_obj)
        min_rest_z = foot_lowest_z(arm_obj, sole_clearances)

    for f in range(n_frames + 1):
        t = f / n_frames
        pm, extra_z = sampler(t)
        apply_pose_world(arm_obj, pm, (0.0, 0.0, 0.0 if ground_lock else extra_z))
        if ground_lock:
            cur_z = foot_lowest_z(arm_obj, sole_clearances)
            dz = (min_rest_z - cur_z) + extra_z
            hips_pb = arm_obj.pose.bones['Hips']
            hips_pb.location = hips_pb.bone.matrix_local.to_3x3().inverted() @ Vector((0.0, 0.0, dz))
        bpy.context.view_layer.update()

        # Keyframe every pose bone rotation + Hips location (keeps clip rock-solid in glTF!)
        for pb in arm_obj.pose.bones:
            pb.keyframe_insert(data_path='rotation_quaternion', frame=f)
        arm_obj.pose.bones['Hips'].keyframe_insert(data_path='location', frame=f)

    # Set linear/auto clamping smoothly on action fcurves
    if hasattr(action, 'fcurves'):
        for fc in action.fcurves:
            for kp in fc.keyframe_points:
                kp.interpolation = 'LINEAR'

    # Push action to its own muted NLA track so glTF exports ALL 4 clips cleanly!
    track = arm_obj.animation_data.nla_tracks.new()
    track.name = name
    strip = track.strips.new(name, 0, action)
    strip.name = name
    arm_obj.animation_data.action = None
    print(f'[ANIM] Baked "{name}": {n_frames} frames ({n_frames / FPS:.2f}s)')
    return action


def render_anim_checks(scene, arm_obj, actions_to_check):
    scene.render.engine = 'BLENDER_WORKBENCH'
    scene.display.shading.light = 'STUDIO'
    scene.display.shading.color_type = 'SINGLE'
    scene.display.shading.single_color = (0.76, 0.72, 0.68)
    scene.display.shading.show_cavity = True
    scene.display.shading.cavity_type = 'WORLD'
    scene.render.resolution_x = 800
    scene.render.resolution_y = 640
    scene.render.image_settings.file_format = 'PNG'

    cam_data = bpy.data.cameras.new('AnimCam')
    cam_data.lens = 50
    cam_obj = bpy.data.objects.new('AnimCam', cam_data)
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    def look_at(pos, tgt):
        cam_obj.location = Vector(pos)
        cam_obj.rotation_euler = (Vector(tgt) - cam_obj.location).to_track_quat('-Z', 'Y').to_euler()

    # Clear NLA mute interference during direct action preview
    for tr in arm_obj.animation_data.nla_tracks:
        tr.mute = True

    for tag, act, frames, cam_pos, cam_tgt in actions_to_check:
        arm_obj.animation_data.action = act
        for f in frames:
            scene.frame_set(f)
            bpy.context.view_layer.update()
            look_at(cam_pos, cam_tgt)
            scene.render.filepath = os.path.join(VERIFY_DIR, f'{tag}_f{f:02d}.png')
            bpy.ops.render.render(write_still=True)

    arm_obj.animation_data.action = None
    for tr in arm_obj.animation_data.nla_tracks:
        tr.mute = False
    bpy.data.objects.remove(cam_obj, do_unlink=True)
    bpy.data.cameras.remove(cam_data)


def main():
    bpy.ops.wm.open_mainfile(filepath=SRC_BLEND)
    arm_obj = bpy.data.objects['YenaiRig']
    mesh_obj = bpy.data.objects['YenaiMesh']
    scene = bpy.context.scene
    scene.render.fps = FPS

    # Clear any old actions/tracks so re-running stays clean & idempotent
    if arm_obj.animation_data:
        arm_obj.animation_data.action = None
        for tr in list(arm_obj.animation_data.nla_tracks):
            arm_obj.animation_data.nla_tracks.remove(tr)
    for act in list(bpy.data.actions):
        bpy.data.actions.remove(act)

    # Measure exact vertical clearance from each foot/toe landmark to mesh sole bottom in rest pose
    reset_pose(arm_obj)
    bpy.context.view_layer.update()
    bbox_ws = [mesh_obj.matrix_world @ Vector(c) for c in mesh_obj.bound_box]
    floor_z = min(v.z for v in bbox_ws)
    sole_clearances = []
    for side in ('L', 'R'):
        for bname in (f'Foot_{side}', f'ToeBase_{side}'):
            pb = arm_obj.pose.bones[bname]
            hz = (arm_obj.matrix_world @ pb.head).z
            tz = (arm_obj.matrix_world @ pb.tail).z
            # Foot head is ankle (high above sole), so clamp clearance to actual sole thickness at toe/ball!
            h_off = (hz - floor_z) if 'ToeBase' in bname else 0.082
            t_off = (tz - floor_z)
            sole_clearances.append((bname, h_off, t_off))
    print(f'[ANIM] Rest floor_z={floor_z:.4f}, sole clearances={[(n, round(h,3), round(t,3)) for n,h,t in sole_clearances]}')

    a_idle = bake_action(arm_obj, 'Idle', 96, sample_idle, sole_clearances, ground_lock=True)
    a_walk = bake_action(arm_obj, 'Walk', 30, sample_walk, sole_clearances, ground_lock=True)
    a_run  = bake_action(arm_obj, 'Run',  20, sample_run,  sole_clearances, ground_lock=True)
    a_jump = bake_action(arm_obj, 'Jump', 26, sample_jump, sole_clearances, ground_lock=False)

    # Verify visual frames before export (include front/back views for Walk!)
    render_anim_checks(scene, arm_obj, [
        ('idle',       a_idle, [0, 48],        (0.0, -3.2, 0.05), (0.0, 0.0, 0.0)),
        ('walk',       a_walk, [0, 8, 15],     (2.7, -1.6, 0.08), (0.0, 0.0, 0.0)),
        ('walk_front', a_walk, [0, 8, 15, 22], (0.0, -3.1, -0.05), (0.0, 0.0, -0.15)),
        ('walk_back',  a_walk, [0, 8, 15, 22], (0.0,  3.1, -0.05), (0.0, 0.0, -0.15)),
        ('run',        a_run,  [0, 5, 10],     (2.7, -1.5, 0.08), (0.0, 0.0, 0.0)),
        ('jump',       a_jump, [6, 15, 22],    (2.8, -1.5, 0.12), (0.0, 0.0, 0.0)),
    ])

    # Reset pose cleanly and save editable .blend
    reset_pose(arm_obj)
    scene.frame_set(0)
    bpy.ops.wm.save_as_mainfile(filepath=SRC_BLEND)
    print(f'[ANIM] Saved {SRC_BLEND}')

    # Export glTF 2.0 GLB with all 4 embedded animations!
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
        export_animations=True,
        export_animation_mode='NLA_TRACKS',
        export_bake_animation=True,
        export_force_sampling=True,
        export_nla_strips=True,
    )
    print(f'[ANIM] Exported {OUT_GLB} ({os.path.getsize(OUT_GLB) / (1024 * 1024):.2f} MB)')


if __name__ == '__main__':
    main()
