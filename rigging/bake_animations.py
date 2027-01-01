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


WRIST_ALIGN = {'L': [], 'R': []}


def add_arm_and_hand(pm, side, drop_deg, swing_deg, elbow_deg, curls, thumb_curl=18.0):
    """
    Sets UpperArm, ForeArm, Hand, and all 5 fingers cleanly in Blender world space:
    - Character faces -Y, Left = +X, Up = +Z.
    - Right-hand rule around +X (Left): +Y -> +Z -> -Y -> -Z -> +Y.
      So for downward limbs (-Z): NEGATIVE X-rot swings FORWARD (-Y), POSITIVE X-rot bends BACK (+Y).
    - Around +Y (Back): +deg drops Left (+X) DOWN to -Z; -deg drops Right (-X) DOWN to -Z.
    - Prepends WRIST_ALIGN[side] on Hand and fingers to remove the 10.4 deg rest-scan ForeArm->Hand kink.
    """
    s = 1.0 if side == 'L' else -1.0
    align = WRIST_ALIGN[side]
    arm_base = [((0, 1, 0), s * drop_deg), ((1, 0, 0), swing_deg)]
    fore_base = [((0, 1, 0), s * drop_deg), ((1, 0, 0), swing_deg - elbow_deg)]
    hand_base = align + fore_base
    pm[f'UpperArm_{side}'] = arm_base
    pm[f'UpperArmTwist_{side}'] = arm_base
    pm[f'ForeArm_{side}'] = fore_base
    pm[f'ForeArmTwist_{side}'] = fore_base
    pm[f'Hand_{side}'] = hand_base

    c_idx, c_mid, c_rng, c_pnk = curls
    for fname, c1 in [('Index', c_idx), ('Middle', c_mid), ('Ring', c_rng), ('Pinky', c_pnk)]:
        pm[f'{fname}Meta_{side}'] = hand_base
        pm[f'{fname}1_{side}'] = align + [((0, 1, 0), s * (drop_deg + c1)), ((1, 0, 0), swing_deg - elbow_deg)]
        pm[f'{fname}2_{side}'] = align + [((0, 1, 0), s * (drop_deg + c1 * 2.05)), ((1, 0, 0), swing_deg - elbow_deg)]
        pm[f'{fname}3_{side}'] = align + [((0, 1, 0), s * (drop_deg + c1 * 2.65)), ((1, 0, 0), swing_deg - elbow_deg)]
    pm[f'Thumb1_{side}'] = align + [((0, 1, 0), s * (drop_deg + thumb_curl * 0.7)), ((0, 0, 1), -s * 14.0), ((1, 0, 0), swing_deg - elbow_deg)]
    pm[f'Thumb2_{side}'] = align + [((0, 1, 0), s * (drop_deg + thumb_curl * 1.4)), ((0, 0, 1), -s * 18.0), ((1, 0, 0), swing_deg - elbow_deg)]
    pm[f'Thumb3_{side}'] = align + [((0, 1, 0), s * (drop_deg + thumb_curl * 2.0)), ((0, 0, 1), -s * 20.0), ((1, 0, 0), swing_deg - elbow_deg)]


def add_foot_and_toe(pm, side, yaw_foot, roll_add, shin_pitch, foot_world, toe_world):
    """Set Foot and ToeBase using ground-relative pitch clamped to natural ankle ROM and synced roll/yaw."""
    s = 1.0 if side == 'R' else -1.0
    ankle_rel = max(-22.0, min(26.0, foot_world - shin_pitch))
    fw = shin_pitch + ankle_rel
    tw = max(-18.0, min(fw + 4.0, toe_world))
    pm[f'Foot_{side}'] = [((0, 0, 1), s * yaw_foot), ((0, 1, 0), -s * roll_add), ((1, 0, 0), fw)]
    pm[f'ToeBase_{side}'] = [((0, 0, 1), s * yaw_foot), ((0, 1, 0), -s * roll_add), ((1, 0, 0), tw)]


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
    # Ground-relative foot/toe pitch avoids inverted 90+ deg ankle breaks on push-off.
    walk_foot_keys = [
        # (u,    foot_w, toe_w)
        (0.00,  -14.0,  -14.0),
        (0.14,    0.0,    0.0),
        (0.25,    0.0,    0.0),
        (0.38,   16.0,    0.0),
        (0.50,   26.0,    4.0),
        (0.65,   22.0,   14.0),
        (0.75,   14.0,   12.0),
        (0.88,   -8.0,   -8.0),
    ]
    foot_wr, toe_wr = sample_periodic_keys(walk_foot_keys, t)
    foot_wl, toe_wl = sample_periodic_keys(walk_foot_keys, t + 0.5)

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

        'UpLeg_L':      [((0, 0, 1), -yaw_up), ((0, 1, 0),  up_add),  ((1, 0, 0), hip_l)],
        'UpLegTwist_L': [((0, 0, 1), -yaw_ut), ((0, 1, 0),  up_add),  ((1, 0, 0), hip_l)],
        'Leg_L':        [((0, 0, 1), -yaw_lg), ((0, 1, 0),  leg_add), ((1, 0, 0), hip_l + knee_l)],
        'LegTwist_L':   [((0, 0, 1), -yaw_lt), ((0, 1, 0),  leg_add), ((1, 0, 0), hip_l + knee_l)],
    }
    add_foot_and_toe(pm, 'R', toe_in, leg_add, hip_r + knee_r, foot_wr, toe_wr)
    add_foot_and_toe(pm, 'L', toe_in, leg_add, hip_l + knee_l, foot_wl, toe_wl)
    # Opposite arm swing: Left arm forward (-deg) when Right leg forward (c=+1)
    add_arm_and_hand(pm, 'L', 77.0, -24.0 * c - 2.0, 20.0 + 12.0 * max(0.0,  c), (22, 28, 34, 38), 18)
    add_arm_and_hand(pm, 'R', 77.0,  24.0 * c - 2.0, 20.0 + 12.0 * max(0.0, -c), (22, 28, 34, 38), 18)
    return pm, 0.0


def sample_periodic_keys(keys, u):
    """Smooth periodic cosine-eased interpolation across (phase, ...values) keyframes in [0, 1)."""
    u = u % 1.0
    n = len(keys)
    seg = n - 1
    for i in range(n - 1):
        if keys[i][0] <= u < keys[i + 1][0]:
            seg = i
            break
    k0 = keys[seg]
    k1 = keys[(seg + 1) % n]
    t0 = k0[0]
    t1 = k1[0] if seg + 1 < n else 1.0
    span = max(t1 - t0, 1e-5)
    f = smooth((u - t0) / span)
    return [lerp(k0[j], k1[j], f) for j in range(1, len(k0))]


def sample_run(t):
    """0.60s powerful athletic sprint (matched to reference): ~15 deg straight lean, tight core, triple extension, 90 deg arm drive."""
    p = 2.0 * math.pi * t
    s = math.sin(p)
    c = math.cos(p)

    # Periodic leg cycle (right leg at u=t, left leg at u=t+0.5):
    #   u=0.00: explosive reach/strike (hip -56, knee 34, dorsiflexed foot -10) | trail lockout (hip +48, knee 10)
    #   u=0.25: strong mid-stance under hip (hip -2, knee 18, foot 0) | high heel recovery (knee 118)
    #   u=0.88: peak high-knee power drive matching reference photo (hip -68, knee 104, dorsiflexed ankle)
    leg_keys = [
        # (u,    hip,  knee,  foot_w, toe_w)
        (0.00,  -68.0,  46.0,  -10.0,  -8.0),
        (0.14,  -26.0,  28.0,    0.0,   0.0),
        (0.25,   -4.0,  18.0,    0.0,   0.0),
        (0.38,   34.0,  10.0,   30.0,   4.0),
        (0.50,   48.0,  10.0,   44.0,  32.0),
        (0.62,   26.0,  86.0,   54.0,  46.0),
        (0.75,  -24.0, 120.0,   74.0,  70.0),
        (0.88,  -86.0, 104.0,   10.0,   8.0),
    ]
    # Periodic arm cycle (left arm at u=t opposite right leg, right arm at u=t+0.5):
    #   u=0.00/0.88: crisp horizontal front drive (swing -24..-20, elbow 78 -> forearm ~-102 slightly upward)
    #   u=0.38/0.50: powerful rear elbow piston (swing +48..+54, elbow 70..72 -> fist sits right at hip pocket!)
    arm_keys = [
        # (u,   swing, elbow)
        (0.00,  -24.0,  78.0),
        (0.14,   -8.0,  82.0),
        (0.25,   12.0,  84.0),
        (0.38,   48.0,  72.0),
        (0.50,   54.0,  70.0),
        (0.62,   34.0,  78.0),
        (0.75,    6.0,  86.0),
        (0.88,  -20.0,  78.0),
    ]

    hip_r, knee_r, foot_wr, toe_wr = sample_periodic_keys(leg_keys, t)
    hip_l, knee_l, foot_wl, toe_wl = sample_periodic_keys(leg_keys, t + 0.5)
    swing_l, elbow_l = sample_periodic_keys(arm_keys, t)
    swing_r, elbow_r = sample_periodic_keys(arm_keys, t + 0.5)

    # Distribute internal rotation gradually down the leg to keep feet parallel without shorts shear.
    yaw_up = 4.0
    yaw_ut = 8.0
    yaw_lg = 11.0
    yaw_lt = 12.5
    toe_in = 13.5
    up_add = 2.8
    leg_add = 5.8

    # Engaged sprint lean with natural counter-rotating pelvis/ribcage and staggered front-back shoulders.
    # Clavicles inherit Chest's exact 14 deg forward lean so the tank-top back straps never shear or crack!
    pm = {
        'Hips':       [((0, 0, 1),   5.8 * c), ((0, 1, 0), 1.8 * s), ((1, 0, 0), 12.5)],
        'Spine':      [((0, 0, 1),   1.5 * c), ((1, 0, 0), 13.0)],
        'Spine1':     [((0, 0, 1),  -2.0 * c), ((1, 0, 0), 13.5)],
        'Spine2':     [((0, 0, 1),  -5.5 * c), ((1, 0, 0), 14.0)],
        'Chest':      [((0, 0, 1),  -9.0 * c), ((1, 0, 0), 14.0)],
        'Neck':       [((0, 0, 1),  -6.0 * c), ((1, 0, 0),  8.5)],
        'Head':       [((0, 0, 1),  -1.5 * c), ((1, 0, 0),  1.5)],
        'Clavicle_L': [((0, 0, 1), -12.0 * c), ((0, 1, 0),  3.0 - 2.0 * c), ((1, 0, 0), 14.0)],
        'Clavicle_R': [((0, 0, 1), -12.0 * c), ((0, 1, 0), -3.0 - 2.0 * c), ((1, 0, 0), 14.0)],

        'UpLeg_R':      [((0, 0, 1),  yaw_up), ((0, 1, 0), -up_add),  ((1, 0, 0), hip_r)],
        'UpLegTwist_R': [((0, 0, 1),  yaw_ut), ((0, 1, 0), -up_add),  ((1, 0, 0), hip_r)],
        'Leg_R':        [((0, 0, 1),  yaw_lg), ((0, 1, 0), -leg_add), ((1, 0, 0), hip_r + knee_r)],
        'LegTwist_R':   [((0, 0, 1),  yaw_lt), ((0, 1, 0), -leg_add), ((1, 0, 0), hip_r + knee_r)],

        'UpLeg_L':      [((0, 0, 1), -yaw_up), ((0, 1, 0),  up_add),  ((1, 0, 0), hip_l)],
        'UpLegTwist_L': [((0, 0, 1), -yaw_ut), ((0, 1, 0),  up_add),  ((1, 0, 0), hip_l)],
        'Leg_L':        [((0, 0, 1), -yaw_lg), ((0, 1, 0),  leg_add), ((1, 0, 0), hip_l + knee_l)],
        'LegTwist_L':   [((0, 0, 1), -yaw_lt), ((0, 1, 0),  leg_add), ((1, 0, 0), hip_l + knee_l)],
    }
    add_foot_and_toe(pm, 'R', toe_in, leg_add, hip_r + knee_r, foot_wr, toe_wr)
    add_foot_and_toe(pm, 'L', toe_in, leg_add, hip_l + knee_l, foot_wl, toe_wl)
    add_arm_and_hand(pm, 'L', 82.5, swing_l, elbow_l, (1, 2, 2, 3), 2)
    add_arm_and_hand(pm, 'R', 82.5, swing_r, elbow_r, (1, 2, 2, 3), 2)
    # Grounded stance/push-off with crisp explosive aerial stride peaks around u=0.0/0.5.
    flight_keys = [(0.00, 0.056), (0.12, 0.000), (0.25, 0.000), (0.36, 0.000), (0.50, 0.056), (0.62, 0.000), (0.75, 0.000), (0.86, 0.000)]
    [flight] = sample_periodic_keys(flight_keys, t)
    return pm, flight


def add_brace_arm(pm, side, drop_u, swing_u, drop_f, swing_f, palm_yaw, curls, thumb_curl=14.0):
    """Independent upper/forearm world rotations with natural forearm pronation to rest palms atop knees/thighs."""
    s = 1.0 if side == 'L' else -1.0
    arm_base = [((0, 1, 0), s * drop_u), ((1, 0, 0), swing_u)]
    fore_yaw = -s * palm_yaw * 0.55
    hand_yaw = -s * palm_yaw
    fore_base = [((0, 1, 0), s * drop_f), ((1, 0, 0), swing_f), ((0, 0, 1), fore_yaw)]
    hand_base = [((0, 1, 0), s * (drop_f + 3.0)), ((1, 0, 0), swing_f - 12.0), ((0, 0, 1), hand_yaw)]
    pm[f'UpperArm_{side}'] = arm_base
    pm[f'UpperArmTwist_{side}'] = [((0, 1, 0), s * drop_u), ((1, 0, 0), swing_u), ((0, 0, 1), fore_yaw * 0.35)]
    pm[f'ForeArm_{side}'] = fore_base
    pm[f'ForeArmTwist_{side}'] = [((0, 1, 0), s * drop_f), ((1, 0, 0), swing_f), ((0, 0, 1), hand_yaw * 0.8)]
    pm[f'Hand_{side}'] = hand_base

    c_idx, c_mid, c_rng, c_pnk = curls
    for fname, c1 in [('Index', c_idx), ('Middle', c_mid), ('Ring', c_rng), ('Pinky', c_pnk)]:
        pm[f'{fname}Meta_{side}'] = hand_base
        pm[f'{fname}1_{side}'] = [((0, 1, 0), s * (drop_f + 3.0)), ((1, 0, 0), swing_f - 12.0 + c1 * 0.8), ((0, 0, 1), hand_yaw)]
        pm[f'{fname}2_{side}'] = [((0, 1, 0), s * (drop_f + 3.0)), ((1, 0, 0), swing_f - 12.0 + c1 * 1.5), ((0, 0, 1), hand_yaw)]
        pm[f'{fname}3_{side}'] = [((0, 1, 0), s * (drop_f + 3.0)), ((1, 0, 0), swing_f - 12.0 + c1 * 1.9), ((0, 0, 1), hand_yaw)]
    pm[f'Thumb1_{side}'] = [((0, 1, 0), s * (drop_f + 3.0)), ((1, 0, 0), swing_f - 12.0 + thumb_curl * 0.6), ((0, 0, 1), hand_yaw - s * 16.0)]
    pm[f'Thumb2_{side}'] = [((0, 1, 0), s * (drop_f + 3.0)), ((1, 0, 0), swing_f - 12.0 + thumb_curl * 1.1), ((0, 0, 1), hand_yaw - s * 22.0)]
    pm[f'Thumb3_{side}'] = [((0, 1, 0), s * (drop_f + 3.0)), ((1, 0, 0), swing_f - 12.0 + thumb_curl * 1.5), ((0, 0, 1), hand_yaw - s * 26.0)]


def sample_exhausted(t):
    """5.0s non-looping fatigued rest: deep bend -> palms braced atop bent knees panting -> push upright."""
    bend_in = smooth(t / 0.14)
    stand_up = smooth((t - 0.84) / 0.16)
    e = bend_in * (1.0 - stand_up)

    # 5 heavy panting breaths across the 5s rest (clear chest heave + head nod + subtle shoulder rise).
    breath_amp = e * (1.0 - 0.30 * smooth((t - 0.58) / 0.34))
    breath = math.sin(2.0 * math.pi * 5.0 * t) * breath_amp
    sway = math.sin(2.0 * math.pi * 1.2 * t) * 1.2 * e

    hip_f = -33.0 * e
    knee_b = 50.0 * e
    foot_p = 0.0

    # Keep Clavicle forward pitch aligned smoothly with Chest to eliminate shoulder strap creasing.
    chest_p = 66.0 * e - 6.5 * breath
    clav_p = chest_p * 0.86
    pm = {
        'Hips':       [((1, 0, 0), 33.0 * e), ((0, 0, 1), sway)],
        'Spine':      [((1, 0, 0), 44.0 * e - 1.8 * breath), ((0, 0, 1), sway * 0.5)],
        'Spine1':     [((1, 0, 0), 53.0 * e - 3.4 * breath)],
        'Spine2':     [((1, 0, 0), 60.0 * e - 5.0 * breath)],
        'Chest':      [((1, 0, 0), chest_p)],
        'Neck':       [((1, 0, 0), 44.0 * e - 5.0 * breath)],
        'Head':       [((1, 0, 0), 31.0 * e - 7.5 * breath), ((0, 0, 1), sway * 0.4)],
        'Clavicle_L': [((0, 1, 0),  4.5 - 4.5 * breath), ((1, 0, 0), clav_p)],
        'Clavicle_R': [((0, 1, 0), -4.5 + 4.5 * breath), ((1, 0, 0), clav_p)],

        'UpLeg_L':      [((1, 0, 0), hip_f)],
        'UpLegTwist_L': [((1, 0, 0), hip_f)],
        'Leg_L':        [((1, 0, 0), hip_f + knee_b)],
        'LegTwist_L':   [((1, 0, 0), hip_f + knee_b)],
        'Foot_L':       [((1, 0, 0), foot_p)],
        'ToeBase_L':    [((1, 0, 0), foot_p)],

        'UpLeg_R':      [((1, 0, 0), hip_f)],
        'UpLegTwist_R': [((1, 0, 0), hip_f)],
        'Leg_R':        [((1, 0, 0), hip_f + knee_b)],
        'LegTwist_R':   [((1, 0, 0), hip_f + knee_b)],
        'Foot_R':       [((1, 0, 0), foot_p)],
        'ToeBase_R':    [((1, 0, 0), foot_p)],
    }
    # Keep forearms aligned cleanly over each knee (never crossing inward) with palms pronated onto lower thighs.
    drop_u = lerp(78.0, 88.5, e) - 1.0 * breath
    swing_u = lerp(-2.0, 12.0, e) + 1.5 * breath
    drop_f = lerp(78.0, 91.5, e) + 0.8 * breath
    swing_f = lerp(-16.0, -1.0, e) - 1.5 * breath
    palm_yaw = 68.0 * e
    curls = (
        lerp(16, 12, e),
        lerp(22, 16, e),
        lerp(28, 20, e),
        lerp(33, 24, e),
    )
    add_brace_arm(pm, 'L', drop_u, swing_u, drop_f, swing_f, palm_yaw, curls, 12)
    add_brace_arm(pm, 'R', drop_u, swing_u, drop_f, swing_f, palm_yaw, curls, 12)
    return pm, 0.0


def set_pose_bone_world_quat(arm_obj, bone_name, desired_arm_q):
    """Set pose bone rotation_quaternion directly so its armature-space orientation equals desired_arm_q."""
    pb = arm_obj.pose.bones[bone_name]
    bone = pb.bone
    rest_arm_q = bone.matrix_local.to_quaternion()
    if bone.parent:
        parent_pose_q = pb.parent.matrix.to_quaternion()
        parent_rest_q = bone.parent.matrix_local.to_quaternion()
        rel_rest_q = parent_rest_q.inverted() @ rest_arm_q
        basis_q = rel_rest_q.inverted() @ parent_pose_q.inverted() @ desired_arm_q
    else:
        basis_q = rest_arm_q.inverted() @ desired_arm_q
    pb.rotation_mode = 'QUATERNION'
    pb.rotation_quaternion = basis_q


def mat_from_basis(x_ax, y_ax, z_ax):
    m = Matrix((
        (x_ax.x, y_ax.x, z_ax.x),
        (x_ax.y, y_ax.y, z_ax.y),
        (x_ax.z, y_ax.z, z_ax.z),
    ))
    return m.to_quaternion()


def solve_arm_grip_ik(arm_obj, side, grip_center, grip_out_axis, elbow_pole_dir, hand_fwd_slope=0.58):
    """
    Exact analytical 2-bone arm IK + orthonormal palms-down hand orientation + concentric
    finger/thumb wrap around the actual cylindrical jetski handlebar grip.
    grip_center & grip_out_axis are in YenaiRig armature space (matching jetski.blend shifted by rider_stand).
    """
    s = 1.0 if side == 'L' else -1.0
    u_bar = grip_out_axis.normalized()  # Points outward from switch block toward bar-end (toward Pinky!)

    # Target hand basis in armature space:
    #   d_hand: wrist -> knuckles sloping forward (-Y) and down (-Z) over the grip crown
    #   v_across: Index/Thumb -> Pinky running parallel to the handlebar tube (u_bar)
    #   n_palm: inward normal from dorsal/bone plane toward the grip cylinder center (down & back!)
    raw_fwd = Vector((-u_bar.y, u_bar.x, 0.0)) if side == 'L' else Vector((u_bar.y, -u_bar.x, 0.0))
    if raw_fwd.y > 0.0:
        raw_fwd = -raw_fwd
    raw_fwd.normalize()
    d_hand = (raw_fwd * math.cos(hand_fwd_slope) + Vector((0.0, 0.0, -math.sin(hand_fwd_slope)))).normalized()
    v_across = (u_bar - d_hand * u_bar.dot(d_hand)).normalized()
    # Check handedness: L rest (v_hand=+X, v_across=+Y) -> dorsal=+Z=v_hand x v_across -> palm=-d_hand x v_across
    #                   R rest (v_hand=-X, v_across=+Y) -> dorsal=+Z=v_across x v_hand -> palm= d_hand x v_across
    n_palm = (-d_hand.cross(v_across) if side == 'L' else d_hand.cross(v_across)).normalized()
    d_hand = (n_palm.cross(v_across) if side == 'L' else v_across.cross(n_palm)).normalized()

    # Exact rest hand frame vectors so desired_arm_q maps rest T-pose Hand directly to target basis
    hb = arm_obj.data.bones[f'Hand_{side}']
    r_hand = (hb.tail_local - hb.head_local).normalized()
    r_across = Vector((0.0, 1.0, 0.0))  # Index (-Y) -> Pinky (+Y) in Yenai rest T-pose!
    r_across = (r_across - r_hand * r_across.dot(r_hand)).normalized()
    r_palm = (-r_hand.cross(r_across) if side == 'L' else r_hand.cross(r_across)).normalized()

    m_rest_frame = Matrix((
        (r_hand.x, r_across.x, r_palm.x),
        (r_hand.y, r_across.y, r_palm.y),
        (r_hand.z, r_across.z, r_palm.z),
    ))
    m_targ_frame = Matrix((
        (d_hand.x, v_across.x, n_palm.x),
        (d_hand.y, v_across.y, n_palm.y),
        (d_hand.z, v_across.z, n_palm.z),
    ))
    delta_hand_q = (m_targ_frame @ m_rest_frame.inverted()).to_quaternion()
    desired_hand_q = delta_hand_q @ hb.matrix_local.to_quaternion()

    # Position wrist so palm arch sits directly atop/behind the 2.2cm rubber grip cylinder
    # (palm center ~0.068m distal from Hand.head; bone plane sits ~0.048m radially outside grip axis
    # so zero thumb/palm skin vertices pierce the 2.4cm rubber rings!)
    palm_offset_distal = 0.068
    grip_plus_palm_r = 0.043
    target_wrist = grip_center - d_hand * palm_offset_distal - n_palm * grip_plus_palm_r

    # Read exact posed shoulder joint position & limb lengths from YenaiRig
    bpy.context.view_layer.update()
    ub = arm_obj.data.bones[f'UpperArm_{side}']
    fb = arm_obj.data.bones[f'ForeArm_{side}']
    shoulder = arm_obj.pose.bones[f'UpperArm_{side}'].head.copy()
    L1 = (fb.head_local - ub.head_local).length
    L2 = (hb.head_local - fb.head_local).length

    to_t = target_wrist - shoulder
    dist = max(0.08, min(L1 + L2 - 0.004, to_t.length))
    dir_st = to_t.normalized()
    # Law of cosines for shoulder angle toward elbow pole
    cos_a = max(-1.0, min(1.0, (L1 * L1 + dist * dist - L2 * L2) / (2.0 * L1 * dist)))
    sin_a = math.sqrt(max(0.0, 1.0 - cos_a * cos_a))
    pole = (elbow_pole_dir - dir_st * elbow_pole_dir.dot(dir_st)).normalized()
    elbow = shoulder + (dir_st * cos_a + pole * sin_a) * L1
    wrist_reached = shoulder + dir_st * dist

    # Orient UpperArm & ForeArm strictly toward solved IK elbow & wrist vectors
    u_dir = (elbow - shoulder).normalized()
    u_rest = (fb.head_local - ub.head_local).normalized()
    u_q = u_rest.rotation_difference(u_dir) @ ub.matrix_local.to_quaternion()
    set_pose_bone_world_quat(arm_obj, f'UpperArm_{side}', u_q)
    bpy.context.view_layer.update()

    ut_pb = arm_obj.data.bones[f'UpperArmTwist_{side}']
    set_pose_bone_world_quat(arm_obj, f'UpperArmTwist_{side}', u_rest.rotation_difference(u_dir) @ ut_pb.matrix_local.to_quaternion())
    bpy.context.view_layer.update()

    f_dir = (wrist_reached - arm_obj.pose.bones[f'ForeArm_{side}'].head).normalized()
    f_rest = (hb.head_local - fb.head_local).normalized()
    f_base_q = f_rest.rotation_difference(f_dir) @ fb.matrix_local.to_quaternion()
    set_pose_bone_world_quat(arm_obj, f'ForeArm_{side}', f_base_q)
    bpy.context.view_layer.update()

    # Distribute natural pronation twist smoothly across ForeArm -> ForeArmTwist -> Hand (zero candy-wrapper pinch!)
    ft_b = arm_obj.data.bones[f'ForeArmTwist_{side}']
    ft_base_q = f_rest.rotation_difference(f_dir) @ ft_b.matrix_local.to_quaternion()
    cur_f_palm = (f_base_q @ fb.matrix_local.to_quaternion().inverted()) @ r_palm
    cur_f_p = (cur_f_palm - f_dir * cur_f_palm.dot(f_dir))
    tgt_f_p = (n_palm - f_dir * n_palm.dot(f_dir))
    if cur_f_p.length > 1e-4 and tgt_f_p.length > 1e-4:
        q_twist = cur_f_p.normalized().rotation_difference(tgt_f_p.normalized())
        ax_t, ang_t = q_twist.to_axis_angle()
        if f_dir.dot(ax_t) < 0:
            ang_t = -ang_t
        while ang_t > math.pi:
            ang_t -= 2.0 * math.pi
        while ang_t < -math.pi:
            ang_t += 2.0 * math.pi
        # Progressive twist distribution around forearm bone axis (leaves wrist joint coordinates unchanged!)
        set_pose_bone_world_quat(arm_obj, f'ForeArm_{side}', Quaternion(f_dir, ang_t * 0.40) @ f_base_q)
        bpy.context.view_layer.update()
        set_pose_bone_world_quat(arm_obj, f'ForeArmTwist_{side}', Quaternion(f_dir, ang_t * 0.85) @ ft_base_q)
        bpy.context.view_layer.update()
    else:
        set_pose_bone_world_quat(arm_obj, f'ForeArmTwist_{side}', ft_base_q)
        bpy.context.view_layer.update()

    # Exact palms-down Hand orientation
    set_pose_bone_world_quat(arm_obj, f'Hand_{side}', desired_hand_q)
    bpy.context.view_layer.update()

    # Wrap all 4 fingers smoothly & monotonically around the grip cylinder (tight natural clasp!)
    curl_axis = d_hand.cross(n_palm).normalized()  # Strictly parallel to grip tube!
    for fname, c1, c2, c3 in [
        ('Index',  54.0, 110.0, 152.0),
        ('Middle', 56.0, 112.0, 154.0),
        ('Ring',   58.0, 114.0, 156.0),
        ('Pinky',  54.0, 108.0, 150.0),
    ]:
        mb = arm_obj.data.bones[f'{fname}Meta_{side}']
        set_pose_bone_world_quat(arm_obj, f'{fname}Meta_{side}', delta_hand_q @ mb.matrix_local.to_quaternion())
        bpy.context.view_layer.update()
        for idx, ang_deg in ((1, c1), (2, c2), (3, c3)):
            pb_b = arm_obj.data.bones[f'{fname}{idx}_{side}']
            q_curl = Quaternion(curl_axis, math.radians(ang_deg))
            set_pose_bone_world_quat(arm_obj, f'{fname}{idx}_{side}', q_curl @ delta_hand_q @ pb_b.matrix_local.to_quaternion())
            bpy.context.view_layer.update()

    # Wrap thumb smoothly relative to Hand's natural rest roll (delta_hand_q) so thumb-web skin
    # flows seamlessly without folding, while hugging the outer rear-bottom-front of the grip tube!
    #   Thumb1: mild palmar curl (+18) + outward abduction (-s*26 around n_palm) clears the 2.4cm tube
    #   Thumb2: moderate wrap (+52) hugging the rear-bottom surface
    #   Thumb3: tip curls forward-up (+88) opposing the index/middle fingertips visibly from front!
    def thumb_target_q(tb, curl_deg, abd_deg):
        # Compute desired delta strictly from Hand frame: abduct across palm first, then curl around grip axis
        q_abd = Quaternion(n_palm, math.radians(-s * abd_deg))
        q_curl = Quaternion(curl_axis, math.radians(curl_deg))
        return q_curl @ q_abd @ delta_hand_q @ tb.matrix_local.to_quaternion()

    # Snug thumb hug right onto the black ribbed rubber grip + gently slim bulky scan base/mid joints
    for idx, (c_deg, a_deg, rad_s) in ((1, (80.0, 18.0, 0.78)), (2, (34.0, 26.0, 0.84)), (3, (-4.0, 32.0, 0.90))):
        tb = arm_obj.data.bones[f'Thumb{idx}_{side}']
        q_base = thumb_target_q(tb, c_deg, a_deg)
        set_pose_bone_world_quat(arm_obj, f'Thumb{idx}_{side}', q_base)
        arm_obj.pose.bones[f'Thumb{idx}_{side}'].scale = Vector((rad_s, 1.0, rad_s))
        bpy.context.view_layer.update()


def solve_leg_seat_ik(arm_obj, side, target_ankle, knee_pole_dir, foot_yaw_deg=6.0):
    """
    Exact 2-bone analytical leg IK for seated jetski riding:
    anchors Foot ankle directly above DeckMat_L/R with flat sole while bending knee cleanly
    outward around the saddle bolsters.
    """
    s = 1.0 if side == 'L' else -1.0
    bpy.context.view_layer.update()
    ub = arm_obj.data.bones[f'UpLeg_{side}']
    lb = arm_obj.data.bones[f'Leg_{side}']
    fb = arm_obj.data.bones[f'Foot_{side}']
    tb = arm_obj.data.bones[f'ToeBase_{side}']
    hip = arm_obj.pose.bones[f'UpLeg_{side}'].head.copy()
    L1 = (lb.head_local - ub.head_local).length
    L2 = (fb.head_local - lb.head_local).length

    to_t = target_ankle - hip
    dist = max(0.12, min(L1 + L2 - 0.004, to_t.length))
    dir_ht = to_t.normalized()
    cos_a = max(-1.0, min(1.0, (L1 * L1 + dist * dist - L2 * L2) / (2.0 * L1 * dist)))
    sin_a = math.sqrt(max(0.0, 1.0 - cos_a * cos_a))
    pole = (knee_pole_dir - dir_ht * knee_pole_dir.dot(dir_ht)).normalized()
    knee = hip + (dir_ht * cos_a + pole * sin_a) * L1
    ankle_reached = hip + dir_ht * dist

    # Orient thigh & shin along solved vectors keeping knee facing cleanly forward
    # (update view_layer after every parent bone so child twist bones never read stale matrices!)
    u_dir = (knee - hip).normalized()
    u_rest = (lb.head_local - ub.head_local).normalized()
    u_base_q = u_rest.rotation_difference(u_dir) @ ub.matrix_local.to_quaternion()
    set_pose_bone_world_quat(arm_obj, f'UpLeg_{side}', u_base_q)
    bpy.context.view_layer.update()
    ut_b = arm_obj.data.bones[f'UpLegTwist_{side}']
    set_pose_bone_world_quat(arm_obj, f'UpLegTwist_{side}', u_rest.rotation_difference(u_dir) @ ut_b.matrix_local.to_quaternion())
    bpy.context.view_layer.update()

    l_dir = (ankle_reached - arm_obj.pose.bones[f'Leg_{side}'].head).normalized()
    l_rest = (fb.head_local - lb.head_local).normalized()
    l_base_q = l_rest.rotation_difference(l_dir) @ lb.matrix_local.to_quaternion()
    set_pose_bone_world_quat(arm_obj, f'Leg_{side}', l_base_q)
    bpy.context.view_layer.update()
    lt_b = arm_obj.data.bones[f'LegTwist_{side}']
    set_pose_bone_world_quat(arm_obj, f'LegTwist_{side}', l_rest.rotation_difference(l_dir) @ lt_b.matrix_local.to_quaternion())
    bpy.context.view_layer.update()

    # Keep flip-flop sole dead flat on DeckMat pointing forward (-Y) with slight outward natural toe angle
    foot_q = compose_world_rot([((0, 0, 1), -s * foot_yaw_deg)]) @ fb.matrix_local.to_quaternion()
    set_pose_bone_world_quat(arm_obj, f'Foot_{side}', foot_q)
    bpy.context.view_layer.update()
    toe_q = compose_world_rot([((0, 0, 1), -s * foot_yaw_deg)]) @ tb.matrix_local.to_quaternion()
    set_pose_bone_world_quat(arm_obj, f'ToeBase_{side}', toe_q)
    bpy.context.view_layer.update()


def bake_ride_action(arm_obj, mesh_obj, foot_vids, rest_min_z, name='Ride', n_frames=72):
    """
    2.4s seated sport jetski riding loop:
      - Pelvis/shorts seated solidly ON SaddleFrontBlack (z~0.52m, zero hovering gap!)
      - Knees bent comfortably outward hugging saddle flanks via exact 2-bone leg IK
      - Flip-flop soles dead flat on DeckMat_L/R (z=0.231m)
      - Palms clamped tightly onto HandleGrip_L/R with anatomically tucked thumbs via 2-bone arm IK
    """
    import json
    anchors_path = os.path.join(ROOT_DIR, 'rigging', 'jetski_anchors.json')
    with open(anchors_path, 'r', encoding='utf-8') as f:
        anc = json.load(f)['blender']
    rider_off = Vector(anc['rider_stand'])
    arm_shift = Vector((rider_off.x, rider_off.y, rider_off.z - rest_min_z))
    sweep_rad = math.radians(9.0)
    axis_l = Vector(( math.cos(sweep_rad), math.sin(sweep_rad), 0.0))
    axis_r = Vector((-math.cos(sweep_rad), math.sin(sweep_rad), 0.0))
    # Shift hand grip point slightly outboard so the whole palm sits cleanly over the ribbed rubber tube
    grip_l = Vector(anc['grip_l']) - arm_shift + axis_l * 0.018
    grip_r = Vector(anc['grip_r']) - arm_shift + axis_r * 0.018

    # Seated target ankle positions in armature space (flat flip-flops centered on DeckMat_L/R!)
    ankle_z_jetski = 0.231 + 0.082
    ankle_l = Vector(( 0.435, -0.055, ankle_z_jetski)) - arm_shift
    ankle_r = Vector((-0.435, -0.055, ankle_z_jetski)) - arm_shift

    # Target Hips vertical height in jetski space so shorts seat kisses SaddleFrontBlack dip (z=0.518..0.526m)
    hips_rest_z = arm_obj.data.bones['Hips'].head_local.z
    hips_target_jetski_z = 0.630  # Pelvis bone head ~10.8cm above bottom skin of seated shorts
    hips_dz = (hips_target_jetski_z - arm_shift.z) - hips_rest_z

    action = bpy.data.actions.new(name=name)
    action.use_fake_user = True
    arm_obj.animation_data_create()
    for tr in arm_obj.animation_data.nla_tracks:
        tr.mute = True

    for f in range(n_frames + 1):
        t = f / n_frames
        w = math.sin(2.0 * math.pi * t)
        # Comfortable athletic seated forward lean (~30 deg, NOT hunched over standing!)
        chest_p = 30.0 + 1.2 * w
        pm = {
            'Hips':       [((1, 0, 0), 10.0)],
            'Spine':      [((1, 0, 0), chest_p * 0.56)],
            'Spine1':     [((1, 0, 0), chest_p * 0.72)],
            'Spine2':     [((1, 0, 0), chest_p * 0.88)],
            'Chest':      [((1, 0, 0), chest_p)],
            'Neck':       [((1, 0, 0), 12.0 - 1.0 * w)],
            'Head':       [((1, 0, 0),  2.0 - 1.0 * w)],
            'Clavicle_L': [((0, 1, 0),  4.0), ((1, 0, 0), chest_p * 0.82)],
            'Clavicle_R': [((0, 1, 0), -4.0), ((1, 0, 0), chest_p * 0.82)],
        }
        arm_obj.animation_data.action = None
        apply_pose_world(arm_obj, pm, (0.0, 0.0, hips_dz))
        bpy.context.view_layer.update()

        # Exact 2-bone seated leg IK: knees flare outward around saddle bolsters, soles flat on DeckMat
        solve_leg_seat_ik(arm_obj, 'L', ankle_l, Vector(( 0.68, -0.78, 0.30)), foot_yaw_deg=10.0)
        solve_leg_seat_ik(arm_obj, 'R', ankle_r, Vector((-0.68, -0.78, 0.30)), foot_yaw_deg=10.0)

        # Solve exact 2-bone IK + palms-down concentric grip wrap + anatomical thumb tuck
        solve_arm_grip_ik(arm_obj, 'L', grip_l, axis_l, Vector(( 0.72, 0.45, -0.45)), hand_fwd_slope=math.radians(36.0))
        solve_arm_grip_ik(arm_obj, 'R', grip_r, axis_r, Vector((-0.72, 0.45, -0.45)), hand_fwd_slope=math.radians(36.0))

        arm_obj.animation_data.action = action
        for pb in arm_obj.pose.bones:
            pb.keyframe_insert(data_path='rotation_quaternion', frame=f)
            if pb.name.startswith('Thumb'):
                pb.keyframe_insert(data_path='scale', frame=f)
        arm_obj.pose.bones['Hips'].keyframe_insert(data_path='location', frame=f)

    if hasattr(action, 'fcurves'):
        for fc in action.fcurves:
            for kp in fc.keyframe_points:
                kp.interpolation = 'LINEAR'

    track = arm_obj.animation_data.nla_tracks.new()
    track.name = name
    track.mute = True
    strip = track.strips.new(name, 0, action)
    strip.name = name
    arm_obj.animation_data.action = None
    print(f'[ANIM] Baked "{name}" (SEATED IK + tucked thumbs): {n_frames} frames ({n_frames / FPS:.2f}s)')
    return action


def compute_clavicle_delta(chest_q, sx, up_dir, elev_scale=22.0, protr_scale=16.0):
    """Natural scapulohumeral rhythm in Chest frame: clavicle shrugs & protracts/retracts smoothly with arm."""
    u_local = chest_q.inverted() @ up_dir.normalized()
    elev_deg = max(-6.0, min(24.0, elev_scale * u_local.z))
    protr_deg = max(-16.0, min(18.0, protr_scale * (-u_local.y)))
    return chest_q @ compose_world_rot([
        ((0, 0, 1), -sx * protr_deg),
        ((0, 1, 0), -sx * elev_deg),
    ])


def orient_bone_chain(arm_obj, side, up_dir, fore_dir, hand_dir, parent_delta=None, finger_curl=10.0):
    """
    Hierarchical swing transport: Clavicle -> UpperArm -> UpperArmTwist -> ForeArm -> ForeArmTwist -> Hand.
    Prevents sudden shortest-arc roll flips and distributes humeral/forearm twist smoothly so shoulders stay clean.
    """
    ub = arm_obj.data.bones[f'UpperArm_{side}']
    ut = arm_obj.data.bones[f'UpperArmTwist_{side}']
    fb = arm_obj.data.bones[f'ForeArm_{side}']
    ft = arm_obj.data.bones[f'ForeArmTwist_{side}']
    hb = arm_obj.data.bones[f'Hand_{side}']

    u_dir = up_dir.normalized()
    f_dir = fore_dir.normalized()
    h_dir = hand_dir.normalized()

    base_q = parent_delta if parent_delta is not None else Quaternion((1.0, 0.0, 0.0, 0.0))
    u_rest = (fb.head_local - ub.head_local).normalized()
    f_rest = (hb.head_local - fb.head_local).normalized()
    h_rest = (hb.tail_local - hb.head_local).normalized()

    # Carry shoulder frame roll smoothly into UpperArm via minimal swing from parent-posed rest axis.
    u_ref = base_q @ u_rest
    u_q = u_ref.rotation_difference(u_dir) @ base_q
    # Soften axial twist across the deltoid: UpperArm takes partial swing from Clavicle,
    # UpperArmTwist transitions smoothly toward full humeral/forearm alignment.
    u_mid_q = base_q.slerp(u_q, 0.72)
    u_mid_dir = u_mid_q @ u_rest
    u_arm_q = u_mid_dir.rotation_difference(u_dir) @ u_mid_q
    set_pose_bone_world_quat(arm_obj, f'UpperArm_{side}', u_arm_q @ ub.matrix_local.to_quaternion())
    bpy.context.view_layer.update()

    # Compute forearm alignment relative to UpperArm's carried frame (zero twist pop at elbow).
    f_ref = u_q @ f_rest
    f_q = f_ref.rotation_difference(f_dir) @ u_q

    # Blend axial twist gently onto UpperArmTwist without bending the bone off-axis.
    u_twist_q = u_arm_q.slerp(u_q, 0.75)
    u_tw_dir = u_twist_q @ u_rest
    u_tw_final = u_tw_dir.rotation_difference(u_dir) @ u_twist_q
    set_pose_bone_world_quat(arm_obj, f'UpperArmTwist_{side}', u_tw_final @ ut.matrix_local.to_quaternion())
    bpy.context.view_layer.update()

    set_pose_bone_world_quat(arm_obj, f'ForeArm_{side}', f_q @ fb.matrix_local.to_quaternion())
    bpy.context.view_layer.update()
    set_pose_bone_world_quat(arm_obj, f'ForeArmTwist_{side}', f_q @ ft.matrix_local.to_quaternion())
    bpy.context.view_layer.update()

    h_ref = f_q @ h_rest
    h_q = h_ref.rotation_difference(h_dir) @ f_q
    set_pose_bone_world_quat(arm_obj, f'Hand_{side}', h_q @ hb.matrix_local.to_quaternion())
    bpy.context.view_layer.update()

    for fname in ('Index', 'Middle', 'Ring', 'Pinky'):
        mb = arm_obj.data.bones[f'{fname}Meta_{side}']
        set_pose_bone_world_quat(arm_obj, f'{fname}Meta_{side}', h_q @ mb.matrix_local.to_quaternion())
        bpy.context.view_layer.update()
        for idx in (1, 2, 3):
            pb_b = arm_obj.data.bones[f'{fname}{idx}_{side}']
            set_pose_bone_world_quat(arm_obj, f'{fname}{idx}_{side}', h_q @ pb_b.matrix_local.to_quaternion())
            bpy.context.view_layer.update()
    for idx in (1, 2, 3):
        tb = arm_obj.data.bones[f'Thumb{idx}_{side}']
        set_pose_bone_world_quat(arm_obj, f'Thumb{idx}_{side}', h_q @ tb.matrix_local.to_quaternion())
        bpy.context.view_layer.update()


def orient_leg_chain(arm_obj, side, thigh_dir, shin_dir, plantar_deg=42.0):
    """Orient UpLeg -> Leg strictly by world vectors; plantarflex Foot/ToeBase cleanly around X (never flip sole!)."""
    ub = arm_obj.data.bones[f'UpLeg_{side}']
    ut = arm_obj.data.bones[f'UpLegTwist_{side}']
    lb = arm_obj.data.bones[f'Leg_{side}']
    lt = arm_obj.data.bones[f'LegTwist_{side}']
    fb = arm_obj.data.bones[f'Foot_{side}']
    tb = arm_obj.data.bones[f'ToeBase_{side}']

    u_rest = (lb.head_local - ub.head_local).normalized()
    l_rest = (fb.head_local - lb.head_local).normalized()

    u_q = u_rest.rotation_difference(thigh_dir.normalized())
    set_pose_bone_world_quat(arm_obj, f'UpLeg_{side}', u_q @ ub.matrix_local.to_quaternion())
    bpy.context.view_layer.update()
    set_pose_bone_world_quat(arm_obj, f'UpLegTwist_{side}', u_q @ ut.matrix_local.to_quaternion())
    bpy.context.view_layer.update()

    l_q = l_rest.rotation_difference(shin_dir.normalized())
    set_pose_bone_world_quat(arm_obj, f'Leg_{side}', l_q @ lb.matrix_local.to_quaternion())
    bpy.context.view_layer.update()
    set_pose_bone_world_quat(arm_obj, f'LegTwist_{side}', l_q @ lt.matrix_local.to_quaternion())
    bpy.context.view_layer.update()

    # Keep sole facing cleanly straight down/back relative to shin with pointed toes (NO 180-deg flip!).
    f_delta = l_q @ compose_world_rot([((1, 0, 0), plantar_deg)])
    set_pose_bone_world_quat(arm_obj, f'Foot_{side}', f_delta @ fb.matrix_local.to_quaternion())
    bpy.context.view_layer.update()
    set_pose_bone_world_quat(arm_obj, f'ToeBase_{side}', f_delta @ tb.matrix_local.to_quaternion())
    bpy.context.view_layer.update()


def bake_swim_idle_action(arm_obj, name='SwimIdle', n_frames=60):
    """2.0s upright treading-water loop: sculling hands near chest, gentle alternating kicks, buoyant bob."""
    action = bpy.data.actions.new(name=name)
    action.use_fake_user = True
    arm_obj.animation_data_create()
    for tr in arm_obj.animation_data.nla_tracks:
        tr.mute = True

    for f in range(n_frames + 1):
        t = f / n_frames
        p = 2.0 * math.pi * t
        s = math.sin(p)
        c = math.cos(p)
        bob = 0.032 * s
        pm = {
            'Hips':       [((1, 0, 0), 6.0 + 1.8 * c)],
            'Spine':      [((1, 0, 0), 4.0 + 1.2 * c)],
            'Spine1':     [((1, 0, 0), 2.0)],
            'Spine2':     [((1, 0, 0), 0.0)],
            'Chest':      [((1, 0, 0), -2.0 - 1.5 * s)],
            'Neck':       [((1, 0, 0), -8.0)],
            'Head':       [((1, 0, 0), -12.0 - 1.2 * s)],
            'Clavicle_L': [((0, 1, 0),  2.0)],
            'Clavicle_R': [((0, 1, 0), -2.0)],
        }
        arm_obj.animation_data.action = None
        apply_pose_world(arm_obj, pm, (0.0, 0.0, bob))
        bpy.context.view_layer.update()

        # Symmetrical horizontal breaststroke sculling with dynamic clavicle follow
        chest_q = compose_world_rot(pm['Chest'])
        for side, sx in (('L', 1.0), ('R', -1.0)):
            up_d = Vector((sx * (0.76 + 0.12 * s), -0.46 - 0.16 * c, -0.44 + 0.10 * s))
            fo_d = Vector((sx * (0.44 - 0.30 * s), -0.82 - 0.10 * c, -0.18 + 0.14 * c))
            ha_d = Vector((sx * (0.30 - 0.34 * s), -0.90, -0.12 + 0.12 * c))
            cb = arm_obj.data.bones[f'Clavicle_{side}']
            clav_q = compute_clavicle_delta(chest_q, sx, up_d, elev_scale=16.0, protr_scale=12.0)
            set_pose_bone_world_quat(arm_obj, f'Clavicle_{side}', clav_q @ cb.matrix_local.to_quaternion())
            bpy.context.view_layer.update()
            orient_bone_chain(arm_obj, side, up_d, fo_d, ha_d, parent_delta=clav_q)

        # Gentle alternating eggbeater/tread kicks below the hips
        leg_s_l = math.sin(p)
        leg_s_r = -leg_s_l
        for side, sx, ls in (('L', 1.0, leg_s_l), ('R', -1.0, leg_s_r)):
            th_d = Vector((sx * 0.16, -0.26 * ls - 0.10, -0.95))
            sh_d = Vector((sx * 0.12,  0.34 * max(0.0, ls) + 0.16, -0.92))
            orient_leg_chain(arm_obj, side, th_d, sh_d, plantar_deg=32.0 + 10.0 * max(0.0, ls))

        arm_obj.animation_data.action = action
        for pb in arm_obj.pose.bones:
            pb.keyframe_insert(data_path='rotation_quaternion', frame=f)
        arm_obj.pose.bones['Hips'].keyframe_insert(data_path='location', frame=f)

    if hasattr(action, 'fcurves'):
        for fc in action.fcurves:
            for kp in fc.keyframe_points:
                kp.interpolation = 'LINEAR'

    track = arm_obj.animation_data.nla_tracks.new()
    track.name = name
    track.mute = True
    strip = track.strips.new(name, 0, action)
    strip.name = name
    arm_obj.animation_data.action = None
    print(f'[ANIM] Baked "{name}" (treading water): {n_frames} frames ({n_frames / FPS:.2f}s)')
    return action


def orient_swim_arm_top_shoulder(arm_obj, side, sx, up_dir, fore_dir, hand_dir, chest_q):
    """
    Explicit orthonormal shoulder-locked arm frame for freestyle swimming:
    keeps the shoulder cap/back surface continuously facing UP on top (aligned to rolled chest_back)
    so the arm revolves smoothly around a steady upward-facing shoulder axle with ZERO 360-deg twist.
    """
    ub = arm_obj.data.bones[f'UpperArm_{side}']
    ut = arm_obj.data.bones[f'UpperArmTwist_{side}']
    fb = arm_obj.data.bones[f'ForeArm_{side}']
    ft = arm_obj.data.bones[f'ForeArmTwist_{side}']
    hb = arm_obj.data.bones[f'Hand_{side}']

    u_dir = up_dir.normalized()
    f_dir = fore_dir.normalized()
    h_dir = hand_dir.normalized()

    # T-pose rest orthonormal basis: r_axis along bone, r_back along +Y (sky/dorsal when prone), r_top = r_axis x r_back.
    r_axis = (fb.head_local - ub.head_local).normalized()
    r_back = Vector((0.0, 1.0, 0.0))
    r_back = (r_back - r_axis * r_back.dot(r_axis)).normalized()
    r_top = r_axis.cross(r_back).normalized()

    # Lock dorsal/shoulder top reference smoothly to rolled Chest back (+Z skyward), never spinning 360 deg.
    ref_back = (chest_q @ Vector((0.0, 1.0, 0.0)) * 0.78 + Vector((0.0, 0.0, 1.0)) * 0.22).normalized()
    e_back = ref_back - u_dir * ref_back.dot(u_dir)
    if e_back.length < 1e-4:
        e_back = chest_q @ Vector((sx, 0.0, 0.0))
        e_back = e_back - u_dir * e_back.dot(u_dir)
    e_back.normalize()
    e_top = u_dir.cross(e_back).normalized()

    m_rest = Matrix((
        (r_axis.x, r_back.x, r_top.x),
        (r_axis.y, r_back.y, r_top.y),
        (r_axis.z, r_back.z, r_top.z),
    ))
    m_targ = Matrix((
        (u_dir.x, e_back.x, e_top.x),
        (u_dir.y, e_back.y, e_top.y),
        (u_dir.z, e_back.z, e_top.z),
    ))
    u_q = (m_targ @ m_rest.inverted()).to_quaternion()

    set_pose_bone_world_quat(arm_obj, f'UpperArm_{side}', u_q @ ub.matrix_local.to_quaternion())
    bpy.context.view_layer.update()
    set_pose_bone_world_quat(arm_obj, f'UpperArmTwist_{side}', u_q @ ut.matrix_local.to_quaternion())
    bpy.context.view_layer.update()

    # ForeArm bends cleanly as an anatomical hinge relative to the steady UpperArm frame.
    f_rest = (hb.head_local - fb.head_local).normalized()
    f_ref = u_q @ f_rest
    f_q = f_ref.rotation_difference(f_dir) @ u_q
    set_pose_bone_world_quat(arm_obj, f'ForeArm_{side}', f_q @ fb.matrix_local.to_quaternion())
    bpy.context.view_layer.update()
    set_pose_bone_world_quat(arm_obj, f'ForeArmTwist_{side}', f_q @ ft.matrix_local.to_quaternion())
    bpy.context.view_layer.update()

    h_rest = (hb.tail_local - hb.head_local).normalized()
    h_ref = f_q @ h_rest
    h_q = h_ref.rotation_difference(h_dir) @ f_q
    set_pose_bone_world_quat(arm_obj, f'Hand_{side}', h_q @ hb.matrix_local.to_quaternion())
    bpy.context.view_layer.update()

    for fname in ('Index', 'Middle', 'Ring', 'Pinky'):
        mb = arm_obj.data.bones[f'{fname}Meta_{side}']
        set_pose_bone_world_quat(arm_obj, f'{fname}Meta_{side}', h_q @ mb.matrix_local.to_quaternion())
        bpy.context.view_layer.update()
        for idx in (1, 2, 3):
            pb_b = arm_obj.data.bones[f'{fname}{idx}_{side}']
            set_pose_bone_world_quat(arm_obj, f'{fname}{idx}_{side}', h_q @ pb_b.matrix_local.to_quaternion())
            bpy.context.view_layer.update()
    for idx in (1, 2, 3):
        tb = arm_obj.data.bones[f'Thumb{idx}_{side}']
        set_pose_bone_world_quat(arm_obj, f'Thumb{idx}_{side}', h_q @ tb.matrix_local.to_quaternion())
        bpy.context.view_layer.update()


def bake_swim_action(arm_obj, name='Swim', n_frames=36):
    """
    1.2s horizontal freestyle / front-crawl loop:
      - Authentic torso body roll (+-32 deg on Chest, tapering to +-14 deg at Hips) so each
        recovering shoulder stays lifted UP on top of the body while the opposite shoulder dives to pull
      - Arm swings smoothly in a relaxed lateral high-elbow cone around the upward-facing shoulder axle
      - Crisp 6-beat flutter kick (3 cycles per arm stroke) with pointed ankles
    """
    action = bpy.data.actions.new(name=name)
    action.use_fake_user = True
    arm_obj.animation_data_create()
    for tr in arm_obj.animation_data.nla_tracks:
        tr.mute = True

    def freestyle_arm_dirs(phase, sx):
        # Fully smooth C-inf periodic arm cycle orbiting an abducted high-elbow cone (NO windmill overhead!).
        ph = phase % (2.0 * math.pi)
        s = math.sin(ph)
        c = math.cos(ph)

        u_y = -c
        u_z = -0.62 * s + 0.04
        # Keep humerus abducted outward on pull & widest on recovery so shoulder never collapses or flips.
        u_x = sx * (0.44 + 0.30 * (s * s) - 0.08 * s - 0.06 * c)
        up_d = Vector((u_x, u_y, u_z)).normalized()

        # Early vertical forearm on underwater pull (f_x inward, f_z deep down);
        # relaxed horizontal-trailing forearm beneath the high elbow on over-water recovery!
        f_y = -math.cos(ph - 0.25)
        f_z = -0.40 * s - 0.34
        f_x = sx * (0.31 - 0.14 * s)
        fo_d = Vector((f_x, f_y, f_z)).normalized()
        ha_d = (fo_d + Vector((0.0, -0.18, -0.12))).normalized()
        return up_d, fo_d, ha_d

    for f in range(n_frames + 1):
        t = f / n_frames
        p = 2.0 * math.pi * t
        # +roll around +Y drops Left (+X) down & lifts Right (-X) UP on top during Right recovery (sin(p) > 0)!
        roll = 32.0 * math.sin(p)
        bob = 0.024 * math.sin(2.0 * p)
        pitch = 82.0
        pm = {
            'Hips':       [((1, 0, 0), pitch), ((0, 1, 0), roll * 0.45)],
            'Spine':      [((1, 0, 0), pitch), ((0, 1, 0), roll * 0.65)],
            'Spine1':     [((1, 0, 0), pitch), ((0, 1, 0), roll * 0.80)],
            'Spine2':     [((1, 0, 0), pitch), ((0, 1, 0), roll * 0.92)],
            'Chest':      [((1, 0, 0), pitch), ((0, 1, 0), roll)],
            # Stabilize head looking ahead above water with subtle side breathing turn
            'Neck':       [((1, 0, 0), 50.0), ((0, 1, 0), roll * 0.38)],
            'Head':       [((1, 0, 0), 22.0), ((0, 1, 0), roll * 0.12), ((0, 0, 1), 16.0 * max(0.0, math.sin(p)))],
        }
        arm_obj.animation_data.action = None
        apply_pose_world(arm_obj, pm, (0.0, 0.0, bob))
        bpy.context.view_layer.update()

        chest_q = compose_world_rot(pm['Chest'])
        # Opposite alternating freestyle arm strokes pivoting beneath steady upward-facing shoulders
        for side, sx, ph in (('L', 1.0, p), ('R', -1.0, p + math.pi)):
            up_d, fo_d, ha_d = freestyle_arm_dirs(ph, sx)
            cb = arm_obj.data.bones[f'Clavicle_{side}']
            clav_q = compute_clavicle_delta(chest_q, sx, up_d, elev_scale=14.0, protr_scale=10.0)
            set_pose_bone_world_quat(arm_obj, f'Clavicle_{side}', clav_q @ cb.matrix_local.to_quaternion())
            bpy.context.view_layer.update()
            orient_swim_arm_top_shoulder(arm_obj, side, sx, up_d, fo_d, ha_d, chest_q)

        # Crisp 6-beat flutter kick along +Y behind swimmer with pointed toes
        kick_l = math.sin(3.0 * p)
        kick_r = -kick_l
        for side, sx, k in (('L', 1.0, kick_l), ('R', -1.0, kick_r)):
            th_d = Vector((sx * 0.05, 0.96, 0.24 * k - 0.08))
            sh_d = Vector((sx * 0.03, 0.95, 0.36 * k - 0.14 - 0.12 * max(0.0, k)))
            orient_leg_chain(arm_obj, side, th_d, sh_d, plantar_deg=48.0 + 8.0 * k)

        arm_obj.animation_data.action = action
        for pb in arm_obj.pose.bones:
            pb.keyframe_insert(data_path='rotation_quaternion', frame=f)
        arm_obj.pose.bones['Hips'].keyframe_insert(data_path='location', frame=f)

    if hasattr(action, 'fcurves'):
        for fc in action.fcurves:
            for kp in fc.keyframe_points:
                kp.interpolation = 'LINEAR'

    track = arm_obj.animation_data.nla_tracks.new()
    track.name = name
    track.mute = True
    strip = track.strips.new(name, 0, action)
    strip.name = name
    arm_obj.animation_data.action = None
    print(f'[ANIM] Baked "{name}" (freestyle crawl): {n_frames} frames ({n_frames / FPS:.2f}s)')
    return action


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


def mesh_lowest_z(mesh_obj, foot_vids):
    """Exact lowest deformed sole/flip-flop vertex Z using Blender's evaluated depsgraph."""
    bpy.context.view_layer.update()
    deps = bpy.context.evaluated_depsgraph_get()
    em = mesh_obj.evaluated_get(deps)
    me = em.to_mesh()
    mw = em.matrix_world
    z_min = min((mw @ me.vertices[i].co).z for i in foot_vids)
    em.to_mesh_clear()
    return z_min


def bake_action(arm_obj, mesh_obj, foot_vids, rest_min_z, name, n_frames, sampler, ground_lock=True):
    action = bpy.data.actions.new(name=name)
    action.use_fake_user = True
    arm_obj.animation_data_create()
    # Keep all NLA tracks muted and detach active action while evaluating poses/ground-lock
    # so Blender never overwrites frame 0 (or any frame) with prior actions/NLA strips!
    for tr in arm_obj.animation_data.nla_tracks:
        tr.mute = True

    for f in range(n_frames + 1):
        t = f / n_frames
        pm, extra_z = sampler(t)
        arm_obj.animation_data.action = None
        apply_pose_world(arm_obj, pm, (0.0, 0.0, 0.0 if ground_lock else extra_z))
        if ground_lock:
            cur_z = mesh_lowest_z(mesh_obj, foot_vids)
            dz = (rest_min_z - cur_z) + extra_z
            hips_pb = arm_obj.pose.bones['Hips']
            hips_pb.location = hips_pb.bone.matrix_local.to_3x3().inverted() @ Vector((0.0, 0.0, dz))
        bpy.context.view_layer.update()

        # Keyframe every pose bone rotation + Hips location into the target action cleanly
        arm_obj.animation_data.action = action
        for pb in arm_obj.pose.bones:
            pb.keyframe_insert(data_path='rotation_quaternion', frame=f)
            if pb.name.startswith('Thumb'):
                pb.keyframe_insert(data_path='scale', frame=f)
        arm_obj.pose.bones['Hips'].keyframe_insert(data_path='location', frame=f)

    # Set linear clamping smoothly on action fcurves
    if hasattr(action, 'fcurves'):
        for fc in action.fcurves:
            for kp in fc.keyframe_points:
                kp.interpolation = 'LINEAR'

    # Push action to its own muted NLA track so subsequent bakes stay completely isolated.
    track = arm_obj.animation_data.nla_tracks.new()
    track.name = name
    track.mute = True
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
            scene.frame_set(f + 1 if f == 0 else 0)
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

    # Compute exact ForeArm -> Hand rest alignment quaternions so wrists form straight natural lines.
    for side in ('L', 'R'):
        fa = arm_obj.data.bones[f'ForeArm_{side}']
        hd = arm_obj.data.bones[f'Hand_{side}']
        v_fa = (fa.tail_local - fa.head_local).normalized()
        v_hd = (hd.tail_local - hd.head_local).normalized()
        q_align = v_hd.rotation_difference(v_fa)
        ax, ang = q_align.to_axis_angle()
        WRIST_ALIGN[side] = [((ax.x, ax.y, ax.z), math.degrees(ang))] if abs(ang) > 1e-4 else []
        print(f'[ANIM] Wrist align {side}: {math.degrees(ang):.2f} deg')

    # Measure exact rest floor Z and collect sole/foot vertex indices for sub-millimeter ground locking.
    reset_pose(arm_obj)
    bpy.context.view_layer.update()
    deps = bpy.context.evaluated_depsgraph_get()
    em = mesh_obj.evaluated_get(deps)
    mw = em.matrix_world
    rest_min_z = min((mw @ v.co).z for v in em.data.vertices)
    foot_vids = [v.index for v in em.data.vertices if (mw @ v.co).z < rest_min_z + 0.16]
    print(f'[ANIM] Exact rest mesh min_z={rest_min_z:.4f}, locked foot_vids={len(foot_vids)}')

    a_idle = bake_action(arm_obj, mesh_obj, foot_vids, rest_min_z, 'Idle', 96, sample_idle, ground_lock=True)
    a_walk = bake_action(arm_obj, mesh_obj, foot_vids, rest_min_z, 'Walk', 30, sample_walk, ground_lock=True)
    a_run  = bake_action(arm_obj, mesh_obj, foot_vids, rest_min_z, 'Run',  18, sample_run,  ground_lock=True)
    a_jump = bake_action(arm_obj, mesh_obj, foot_vids, rest_min_z, 'Jump', 26, sample_jump, ground_lock=False)
    a_exh  = bake_action(arm_obj, mesh_obj, foot_vids, rest_min_z, 'Exhausted', 150, sample_exhausted, ground_lock=True)
    a_ride = bake_ride_action(arm_obj, mesh_obj, foot_vids, rest_min_z, 'Ride', 72)
    a_swim_idle = bake_swim_idle_action(arm_obj, 'SwimIdle', 60)
    a_swim = bake_swim_action(arm_obj, 'Swim', 36)

    # Verify visual frames before export (include front/back views for Walk/Run, Exhausted, and Swim!)
    render_anim_checks(scene, arm_obj, [
        ('idle',       a_idle, [0, 48],        (0.0, -3.2, 0.05), (0.0, 0.0, 0.0)),
        ('walk',       a_walk, [0, 8, 15],     (2.7, -1.6, 0.08), (0.0, 0.0, 0.0)),
        ('walk_front', a_walk, [0, 8, 15, 22], (0.0, -3.1, -0.05), (0.0, 0.0, -0.15)),
        ('walk_back',  a_walk, [0, 8, 15, 22], (0.0,  3.1, -0.05), (0.0, 0.0, -0.15)),
        ('run',        a_run,  [0, 4, 7, 9, 13, 16], (3.4, -0.3, 0.04), (0.0, 0.0, -0.05)),
        ('run_front',  a_run,  [0, 4, 9, 16],        (0.0, -3.5, -0.05), (0.0, 0.0, -0.10)),
        ('run_back',   a_run,  [0, 4, 9, 16],        (0.0,  3.5, -0.05), (0.0, 0.0, -0.10)),
        ('jump',       a_jump, [6, 15, 22],    (2.8, -1.5, 0.12), (0.0, 0.0, 0.0)),
        ('exh_side',   a_exh,  [38, 52, 68, 149], (2.8, -1.5, 0.05), (0.0, 0.0, -0.10)),
        ('exh_front',  a_exh,  [38, 52],          (0.0, -3.1, -0.05), (0.0, 0.0, -0.10)),
        ('ride_side',  a_ride, [0, 36],           (2.8, -0.5, 0.12), (0.0, -0.15, 0.05)),
        ('ride_front', a_ride, [0],               (0.0, -2.9, 0.25), (0.0, 0.0, 0.05)),
        ('swim_idle',  a_swim_idle, [0, 15, 30],  (2.4, -1.8, 0.35), (0.0, 0.0, 0.0)),
        ('swim_idle_back', a_swim_idle, [0, 15],  (0.0,  1.65, 0.85), (0.0, 0.0, 0.45)),
        ('swim_side',  a_swim,      [0, 9, 18, 27], (3.2, -0.1, 0.15), (0.0, 0.0, 0.0)),
        ('swim_front', a_swim,      [0, 9, 18, 27], (0.0, -3.1, 0.45), (0.0, 0.0, 0.0)),
        ('swim_top',   a_swim,      [0, 9],       (0.0,  0.02, 3.6), (0.0, 0.0, 0.0)),
        ('swim_shld',  a_swim,      [0, 4, 9, 13, 18, 22, 27, 31], (0.0, 0.55, 1.65), (0.0, -0.35, 0.05)),
    ])

    # Reset pose cleanly, unmute all NLA tracks for glTF export, and save editable .blend
    reset_pose(arm_obj)
    for tr in arm_obj.animation_data.nla_tracks:
        tr.mute = False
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
