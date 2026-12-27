"""
Computes exact anatomically segmented, geodesic-aware (Dijkstra on welded hand graph),
Laplacian-smoothed vertex skin weights for yenai.glb using system Python + numpy + scipy.

Outputs:
  - rigging/bone_specs.json   (Single source of truth for the 74-bone humanoid rig)
  - rigging/weights.npz       (Top-4 bone indices & normalized weights per glTF vertex)
"""

import os
import json
import struct
import numpy as np
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import dijkstra

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
SRC_GLB = os.path.join(ROOT_DIR, 'rigging', 'yenai_unrigged_backup.glb')
OUT_SPECS = os.path.join(ROOT_DIR, 'rigging', 'bone_specs.json')
OUT_WEIGHTS = os.path.join(ROOT_DIR, 'rigging', 'weights.npz')


def trim_shoulders(pos_floor):
    """
    Gently sculpts the bulky outer deltoid cap inward and rounds the boxy top shoulder shelf
    so arms hanging down form a sleek, natural human silhouette (preserves neck, chest, and UVs).
    Applied identically in compute_weights.py and build_yenai_rig.py.
    """
    p = pos_floor.copy()
    ax = np.abs(p[:, 0])
    sx = np.sign(p[:, 0])
    y = p[:, 1]
    z = p[:, 2]

    # Symmetric Gaussian envelope over outer shoulder/deltoid cap only
    guard = smoothstep(0.118, 0.168, ax)
    env_main = np.exp(-((ax - 0.222) / 0.082) ** 2 - ((y - 1.492) / 0.062) ** 2 - ((z + 0.055) / 0.095) ** 2) * guard
    # Secondary gentle round-off for the sharp top horizontal shelf (y ~ 1.50..1.54)
    env_top = np.exp(-((ax - 0.205) / 0.072) ** 2 - ((y - 1.515) / 0.036) ** 2 - ((z + 0.052) / 0.090) ** 2) * guard

    # Pull bulky outer deltoid smoothly inward (~1.8 cm) and round the top edge down (~1.6 cm)
    p[:, 0] -= sx * (0.018 * env_main + 0.008 * env_top)
    p[:, 1] -= 0.010 * env_main + 0.014 * env_top
    p[:, 2] += (-0.055 - z) * (0.14 * env_main)
    return p


def build_bone_specs():
    bones = []

    def add(name, parent, head, tail, connected=False):
        bones.append({
            'name': name,
            'parent': parent,
            'head': list(head),
            'tail': list(tail),
            'connected': connected,
        })

    # Core root + 5-segment spine + 2-segment neck + head + facial pivots (12 bones)
    add('Root',   None,     (0.0, 0.000,  0.000), (0.0, 0.000,  0.220))
    add('Hips',   'Root',   (0.0, 0.900, -0.010), (0.0, 1.005,  0.004))
    add('Spine',  'Hips',   (0.0, 1.005,  0.004), (0.0, 1.135,  0.005), connected=True)
    add('Spine1', 'Spine',  (0.0, 1.135,  0.005), (0.0, 1.275,  0.000), connected=True)
    add('Spine2', 'Spine1', (0.0, 1.275,  0.000), (0.0, 1.405, -0.012), connected=True)
    add('Chest',  'Spine2', (0.0, 1.405, -0.012), (0.0, 1.535, -0.014), connected=True)
    add('Neck',   'Chest',  (0.0, 1.535, -0.014), (0.0, 1.600,  0.002), connected=True)
    add('Neck1',  'Neck',   (0.0, 1.600,  0.002), (0.0, 1.662,  0.008), connected=True)
    add('Head',   'Neck1',  (0.0, 1.662,  0.008), (0.0, 1.885,  0.005), connected=True)
    add('Jaw',    'Head',   (0.0, 1.682,  0.025), (0.0, 1.605,  0.118))
    add('Eye_L',  'Head',   ( 0.032, 1.742, 0.098), ( 0.032, 1.742, 0.130))
    add('Eye_R',  'Head',   (-0.032, 1.742, 0.098), (-0.032, 1.742, 0.130))

    def mirror(pt, s):
        return (s * pt[0], pt[1], pt[2])

    for s, tag in [(1.0, 'L'), (-1.0, 'R')]:
        clav_h = mirror((0.035, 1.493,  0.015), s)
        shld   = mirror((0.194, 1.448, -0.055), s)
        u_mid  = mirror((0.340, 1.440, -0.075), s)
        elbow  = mirror((0.480, 1.433, -0.095), s)
        f_mid  = mirror((0.610, 1.428, -0.072), s)
        wrist  = mirror((0.740, 1.422, -0.048), s)
        palm_e = mirror((0.818, 1.415, -0.048), s)

        # Arm chain with upper/forearm twist helpers (6 bones/side)
        add(f'Clavicle_{tag}',      'Chest',                clav_h, shld)
        add(f'UpperArm_{tag}',      f'Clavicle_{tag}',      shld,   u_mid, connected=True)
        add(f'UpperArmTwist_{tag}', f'UpperArm_{tag}',      u_mid,  elbow, connected=True)
        add(f'ForeArm_{tag}',       f'UpperArmTwist_{tag}', elbow,  f_mid, connected=True)
        add(f'ForeArmTwist_{tag}',  f'ForeArm_{tag}',       f_mid,  wrist, connected=True)
        add(f'Hand_{tag}',          f'ForeArmTwist_{tag}',  wrist,  palm_e, connected=True)

        # Thumb (3 phalanges)
        th = [
            mirror((0.768, 1.408, -0.012), s),
            mirror((0.808, 1.394,  0.004), s),
            mirror((0.835, 1.382,  0.012), s),
            mirror((0.861, 1.372,  0.018), s),
        ]
        add(f'Thumb1_{tag}', f'Hand_{tag}',   th[0], th[1])
        add(f'Thumb2_{tag}', f'Thumb1_{tag}', th[1], th[2], connected=True)
        add(f'Thumb3_{tag}', f'Thumb2_{tag}', th[2], th[3], connected=True)

        # 4 Fingers: Metacarpal + Proximal + Intermediate + Distal (16 bones/side)
        fingers = {
            'Index': [
                (0.766, 1.422, -0.025),
                (0.840, 1.414, -0.024),
                (0.874, 1.409, -0.024),
                (0.905, 1.404, -0.025),
                (0.936, 1.398, -0.024),
            ],
            'Middle': [
                (0.766, 1.422, -0.045),
                (0.844, 1.414, -0.048),
                (0.880, 1.411, -0.048),
                (0.913, 1.406, -0.048),
                (0.947, 1.401, -0.048),
            ],
            'Ring': [
                (0.766, 1.421, -0.062),
                (0.838, 1.411, -0.071),
                (0.872, 1.409, -0.071),
                (0.904, 1.405, -0.071),
                (0.937, 1.401, -0.072),
            ],
            'Pinky': [
                (0.766, 1.419, -0.076),
                (0.832, 1.408, -0.092),
                (0.859, 1.406, -0.092),
                (0.886, 1.404, -0.092),
                (0.913, 1.401, -0.092),
            ],
        }
        for fname, pts in fingers.items():
            mp = [mirror(pt, s) for pt in pts]
            add(f'{fname}Meta_{tag}', f'Hand_{tag}',        mp[0], mp[1])
            add(f'{fname}1_{tag}',    f'{fname}Meta_{tag}', mp[1], mp[2], connected=True)
            add(f'{fname}2_{tag}',    f'{fname}1_{tag}',    mp[2], mp[3], connected=True)
            add(f'{fname}3_{tag}',    f'{fname}2_{tag}',    mp[3], mp[4], connected=True)

        # Leg chain with thigh/shin twist helpers + foot + toe base (6 bones/side)
        hip   = mirror((0.103, 0.900, -0.009), s)
        t_mid = mirror((0.105, 0.705, -0.012), s)
        knee  = mirror((0.103, 0.510, -0.017), s)
        s_mid = mirror((0.119, 0.295, -0.050), s)
        ankle = mirror((0.134, 0.082, -0.082), s)
        ball  = mirror((0.184, 0.028,  0.082), s)
        toe_t = mirror((0.198, 0.026,  0.148), s)

        add(f'UpLeg_{tag}',      'Hips',              hip,   t_mid)
        add(f'UpLegTwist_{tag}', f'UpLeg_{tag}',      t_mid, knee, connected=True)
        add(f'Leg_{tag}',        f'UpLegTwist_{tag}', knee,  s_mid, connected=True)
        add(f'LegTwist_{tag}',   f'Leg_{tag}',        s_mid, ankle, connected=True)
        add(f'Foot_{tag}',       f'LegTwist_{tag}',   ankle, ball, connected=True)
        add(f'ToeBase_{tag}',    f'Foot_{tag}',       ball,  toe_t, connected=True)

    return bones


def smoothstep(edge0, edge1, x):
    t = np.clip((x - edge0) / max(edge1 - edge0, 1e-8), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def point_to_segment_dist(pts, a, b):
    ab = b - a
    denom = max(np.dot(ab, ab), 1e-10)
    t = np.clip(((pts - a) @ ab) / denom, 0.0, 1.0)
    proj = a[None, :] + t[:, None] * ab[None, :]
    return np.linalg.norm(pts - proj, axis=1), t


def read_glb_mesh(path):
    with open(path, 'rb') as f:
        data = f.read()
    json_len = struct.unpack('<I', data[12:16])[0]
    gltf = json.loads(data[20:20 + json_len].decode('utf-8'))
    bin_start = 28 + json_len

    def read_acc(idx):
        acc = gltf['accessors'][idx]
        bv = gltf['bufferViews'][acc['bufferView']]
        off = bin_start + bv.get('byteOffset', 0) + acc.get('byteOffset', 0)
        dt = np.float32 if acc['componentType'] == 5126 else (np.uint32 if acc['componentType'] == 5125 else np.uint16)
        dims = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[acc['type']]
        arr = np.frombuffer(data, dtype=dt, count=acc['count'] * dims, offset=off)
        return arr.reshape(acc['count'], dims) if dims > 1 else arr

    prim = gltf['meshes'][0]['primitives'][0]
    pos = read_acc(prim['attributes']['POSITION']).astype(np.float64)
    faces = read_acc(prim['indices']).reshape(-1, 3).astype(np.int32)
    return pos, faces


def main():
    pos_gltf, faces = read_glb_mesh(SRC_GLB)
    ymin = float(pos_gltf[:, 1].min())
    pos_floor = pos_gltf.copy()
    pos_floor[:, 1] -= ymin
    pos_floor = trim_shoulders(pos_floor)

    bone_specs = build_bone_specs()
    bidx = {b['name']: i for i, b in enumerate(bone_specs)}
    n_bones = len(bone_specs)
    bone_map = {b['name']: (np.array(b['head'], dtype=np.float64), np.array(b['tail'], dtype=np.float64)) for b in bone_specs}

    # Weld coincident positions so UV/normal seam splits get identical weights.
    keys = np.round(pos_floor * 1e4).astype(np.int64)
    _, unique_idx, inv = np.unique(keys, axis=0, return_index=True, return_inverse=True)
    p = pos_floor[unique_idx]
    nw = len(p)
    tw = inv[faces]

    e_a = np.concatenate([tw[:, 0], tw[:, 1], tw[:, 2]])
    e_b = np.concatenate([tw[:, 1], tw[:, 2], tw[:, 0]])
    elens = np.linalg.norm(p[e_a] - p[e_b], axis=1) + 1e-6
    rows = np.concatenate([e_a, e_b])
    cols = np.concatenate([e_b, e_a])

    adj_bin = csr_matrix((np.ones(len(rows), dtype=np.float64), (rows, cols)), shape=(nw, nw))
    adj_bin.sum_duplicates()
    adj_bin.data[:] = 1.0
    deg_bin = np.maximum(np.asarray(adj_bin.sum(axis=1)).ravel(), 1.0)
    norm_adj = csr_matrix(adj_bin.multiply((1.0 / deg_bin)[:, None]))

    W = np.zeros((nw, n_bones), dtype=np.float64)
    x, y, z = p[:, 0], p[:, 1], p[:, 2]
    ax = np.abs(x)

    def assign_chain(mask, chain_names, s_coord, s_knots, blend_widths):
        if not np.any(mask):
            return
        s = s_coord[mask]
        k = len(chain_names)
        cw = np.zeros((len(s), k), dtype=np.float64)
        for i in range(k):
            lo = 1.0 if i == 0 else smoothstep(s_knots[i - 1] - blend_widths[i - 1], s_knots[i - 1] + blend_widths[i - 1], s)
            hi = 1.0 if i == k - 1 else 1.0 - smoothstep(s_knots[i] - blend_widths[i], s_knots[i] + blend_widths[i], s)
            cw[:, i] = lo * hi
        cw /= np.maximum(cw.sum(axis=1, keepdims=True), 1e-8)
        for i, bn in enumerate(chain_names):
            W[mask, bidx[bn]] += cw[:, i]

    # Arms + Hands + 5 Geodesically Isolated Fingers per side
    for s, tag in [(1.0, 'L'), (-1.0, 'R')]:
        side_arm = (x * s > 0.15) & (y > 1.32) & (y < 1.56)
        sx = x * s
        m_shaft = side_arm & (sx <= 0.768)
        if np.any(m_shaft):
            arm_chain = [f'Clavicle_{tag}', f'UpperArm_{tag}', f'UpperArmTwist_{tag}', f'ForeArm_{tag}', f'ForeArmTwist_{tag}', f'Hand_{tag}']
            knots = [0.194, 0.340, 0.480, 0.610, 0.740]
            widths = [0.052, 0.048, 0.036, 0.045, 0.022]
            chest_leak = 1.0 - smoothstep(0.135, 0.220, sx[m_shaft])
            arm_scale = 1.0 - chest_leak
            W[m_shaft, bidx['Chest']] += chest_leak
            sub_w = np.zeros((m_shaft.sum(), len(arm_chain)), dtype=np.float64)
            smx = sx[m_shaft]
            for i in range(len(arm_chain)):
                lo = 1.0 if i == 0 else smoothstep(knots[i - 1] - widths[i - 1], knots[i - 1] + widths[i - 1], smx)
                hi = 1.0 if i == len(arm_chain) - 1 else 1.0 - smoothstep(knots[i] - widths[i], knots[i] + widths[i], smx)
                sub_w[:, i] = lo * hi
            sub_w /= np.maximum(sub_w.sum(axis=1, keepdims=True), 1e-8)
            for i, bn in enumerate(arm_chain):
                W[m_shaft, bidx[bn]] += sub_w[:, i] * arm_scale

        m_hand = side_arm & (sx > 0.768)
        if np.any(m_hand):
            hand_ids = np.where(m_hand)[0]
            sub_local = {gid: lid for lid, gid in enumerate(hand_ids)}
            in_hand = np.zeros(nw, dtype=bool)
            in_hand[hand_ids] = True
            em = in_hand[e_a] & in_hand[e_b]
            la = np.array([sub_local[v] for v in e_a[em]], dtype=np.int32)
            lb = np.array([sub_local[v] for v in e_b[em]], dtype=np.int32)
            ld = elens[em]
            h_graph = csr_matrix(
                (np.concatenate([ld, ld]), (np.concatenate([la, lb]), np.concatenate([lb, la]))),
                shape=(len(hand_ids), len(hand_ids))
            )
            hp = p[hand_ids]
            hx = hp[:, 0] * s

            finger_defs = [
                ('Thumb',  [f'Thumb1_{tag}', f'Thumb2_{tag}', f'Thumb3_{tag}'], [0.768, 0.808, 0.835, 0.861]),
                ('Index',  [f'IndexMeta_{tag}', f'Index1_{tag}', f'Index2_{tag}', f'Index3_{tag}'], [0.766, 0.840, 0.874, 0.905, 0.936]),
                ('Middle', [f'MiddleMeta_{tag}', f'Middle1_{tag}', f'Middle2_{tag}', f'Middle3_{tag}'], [0.766, 0.844, 0.880, 0.913, 0.947]),
                ('Ring',   [f'RingMeta_{tag}', f'Ring1_{tag}', f'Ring2_{tag}', f'Ring3_{tag}'], [0.766, 0.838, 0.872, 0.904, 0.937]),
                ('Pinky',  [f'PinkyMeta_{tag}', f'Pinky1_{tag}', f'Pinky2_{tag}', f'Pinky3_{tag}'], [0.766, 0.832, 0.859, 0.886, 0.913]),
            ]
            f_dists = np.zeros((5, len(hand_ids)), dtype=np.float64)
            axis_d = np.zeros((5, len(hand_ids)), dtype=np.float64)
            for fi, (fname, fbones, fxs) in enumerate(finger_defs):
                tip = bone_map[fbones[-1]][1]
                d_tip = np.linalg.norm(hp - tip[None, :], axis=1)
                seeds = np.argsort(d_tip)[:6]
                gd = dijkstra(h_graph, directed=False, indices=seeds, min_only=True)
                f_dists[fi] = np.where(np.isfinite(gd), gd, 9.0)
                dmin = np.full(len(hand_ids), 9.0)
                for bn in fbones:
                    dd, _ = point_to_segment_dist(hp, *bone_map[bn])
                    dmin = np.minimum(dmin, dd)
                axis_d[fi] = dmin

            # Geodesic path walks around air gaps so adjacent fingers NEVER bleed at free digits!
            # Soften ownership strictly inside the webbing zone (hx < 0.858) via Laplacian smoothing later.
            owner = np.argmin(axis_d * 2.2 + f_dists * 0.55, axis=0)
            palm_to_finger = smoothstep(0.766, 0.808, hx)

            for lid, gid in enumerate(hand_ids):
                fi = int(owner[lid])
                fname, fbones, fxs = finger_defs[fi]
                if fname == 'Thumb':
                    a0 = bone_map[fbones[0]][0]
                    b0 = bone_map[fbones[-1]][1]
                    t = float(np.clip(np.dot(hp[lid] - a0, b0 - a0) / max(np.dot(b0 - a0, b0 - a0), 1e-8), 0.0, 1.0))
                    knots, wds, s_val = [0.42, 0.72], [0.10, 0.09], t
                    to_f = smoothstep(0.02, 0.24, t)
                else:
                    # Smooth knuckle transition at MCP/PIP/DIP so webbing never tears across 1 hard edge
                    knots, wds, s_val = fxs[1:-1], [0.015, 0.010, 0.009], hx[lid]
                    to_f = palm_to_finger[lid]

                klen = len(fbones)
                fw = np.zeros(klen, dtype=np.float64)
                for i in range(klen):
                    lo = 1.0 if i == 0 else smoothstep(knots[i - 1] - wds[i - 1], knots[i - 1] + wds[i - 1], s_val)
                    hi = 1.0 if i == klen - 1 else 1.0 - smoothstep(knots[i] - wds[i], knots[i] + wds[i], s_val)
                    fw[i] = lo * hi
                fw /= max(fw.sum(), 1e-8)

                W[gid, bidx[f'Hand_{tag}']] += 1.0 - to_f
                for i, bn in enumerate(fbones):
                    W[gid, bidx[bn]] += fw[i] * to_f

    # Torso, Spine, Neck, Head (Jaw stays pivot-only to protect welded closed lips)
    m_t = (y >= 0.80) & ~((ax > 0.15) & (y > 1.32) & (y < 1.56))
    if np.any(m_t):
        spine_chain = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Chest', 'Neck', 'Neck1', 'Head']
        # Keep Neck1->Head blend well below the chin/mouth so the entire face rotates rigidly as one skull!
        knots = [0.96, 1.08, 1.22, 1.35, 1.525, 1.568, 1.608]
        widths = [0.055, 0.065, 0.068, 0.070, 0.032, 0.020, 0.018]
        assign_chain(m_t, spine_chain, y, knots, widths)

        # Lock front face & chin (above y=1.595, z>0.015) cleanly to Head so neck twists never distort lips/chin.
        m_face = m_t & (y > 1.590) & (z > 0.005)
        if np.any(m_face):
            ff = smoothstep(1.590, 1.612, y[m_face]) * smoothstep(0.005, 0.040, z[m_face])
            W[m_face, :] *= (1.0 - ff)[:, None]
            W[m_face, bidx['Head']] += ff

        m_hip_blend = m_t & (y < 0.96)
        for s, tag in [(1.0, 'L'), (-1.0, 'R')]:
            ms = m_hip_blend & (x * s > 0.015)
            if np.any(ms):
                leg_inf = (1.0 - smoothstep(0.84, 0.955, y[ms])) * smoothstep(0.015, 0.095, ax[ms]) * 0.85
                W[ms, :] *= (1.0 - leg_inf)[:, None]
                W[ms, bidx[f'UpLeg_{tag}']] += leg_inf

        m_trap = m_t & (y > 1.46) & (y < 1.58) & (ax > 0.06)
        for s, tag in [(1.0, 'L'), (-1.0, 'R')]:
            ms = m_trap & (x * s > 0.06)
            if np.any(ms):
                cf = smoothstep(0.06, 0.15, ax[ms]) * (1.0 - smoothstep(1.535, 1.575, y[ms])) * 0.55
                W[ms, :] *= (1.0 - cf)[:, None]
                W[ms, bidx[f'Clavicle_{tag}']] += cf

        # Jaw stays as a clean pivot-only bone (0 skin weight) because yenai.glb is a sealed
        # watertight scan with welded closed lips and no interior mouth cavity/teeth.

    # Legs, Twists, Feet, ToeBase
    for s, tag in [(1.0, 'L'), (-1.0, 'R')]:
        m_leg = (y < 0.80) & (x * s >= 0.0) & (ax < 0.30)
        m_shaft = m_leg & (y >= 0.115)
        if np.any(m_shaft):
            leg_chain = ['Hips', f'UpLeg_{tag}', f'UpLegTwist_{tag}', f'Leg_{tag}', f'LegTwist_{tag}', f'Foot_{tag}']
            # Negate Y so knots run strictly ascending from Hips down to Ankle.
            knots = [-0.815, -0.705, -0.510, -0.295, -0.095]
            widths = [0.055, 0.075, 0.052, 0.065, 0.030]
            assign_chain(m_shaft, leg_chain, -y, knots, widths)

            m_crotch = m_shaft & (y > 0.72) & (ax < 0.06)
            if np.any(m_crotch):
                hf = smoothstep(0.72, 0.80, y[m_crotch]) * (1.0 - smoothstep(0.0, 0.06, ax[m_crotch])) * 0.45
                W[m_crotch, :] *= (1.0 - hf)[:, None]
                W[m_crotch, bidx['Hips']] += hf

        m_foot = m_leg & (y < 0.115)
        if np.any(m_foot):
            ankle = bone_map[f'Foot_{tag}'][0]
            ball = bone_map[f'Foot_{tag}'][1]
            fwd = ball - ankle
            fwd[1] = 0.0
            fwd /= np.linalg.norm(fwd)
            s_ball = (p[m_foot, 0] - ball[0]) * fwd[0] + (p[m_foot, 2] - ball[2]) * fwd[2]
            to_toe = smoothstep(-0.020, 0.022, s_ball) * (1.0 - smoothstep(0.055, 0.095, y[m_foot]))
            to_leg = smoothstep(0.058, 0.112, y[m_foot])
            W[m_foot, bidx[f'LegTwist_{tag}']] += to_leg
            W[m_foot, bidx[f'Foot_{tag}']] += (1.0 - to_leg) * (1.0 - to_toe)
            W[m_foot, bidx[f'ToeBase_{tag}']] += (1.0 - to_leg) * to_toe

    # Fallback check for any unassigned vertex
    bad = np.where(W.sum(axis=1) < 1e-6)[0]
    for gid in bad:
        best_b, best_d = 0, 999.0
        for i, b in enumerate(bone_specs):
            if b['name'] in ('Root', 'Eye_L', 'Eye_R'):
                continue
            d, _ = point_to_segment_dist(p[gid:gid + 1], *bone_map[b['name']])
            if d[0] < best_d:
                best_d, best_b = d[0], i
        W[gid, best_b] = 1.0

    # Smooth edge-based Laplacian pass across all joints and fused finger inter-digital creases.
    # Lock separated thumb distal tip + mid-face above chin (y > 1.630, z > 0.035) so mouth/eyes stay rigid
    # while the underside of the chin blends smoothly into the neck.
    locked = ((ax > 0.805) & (z > 0.002) & (y < 1.398)) | ((y > 1.630) & (z > 0.035))
    W_orig = W.copy()
    for _ in range(5):
        W_sm = norm_adj @ W
        W[~locked] = 0.52 * W[~locked] + 0.48 * W_sm[~locked]
        W[locked] = W_orig[locked]

    # Top-4 influence prune & exact sum-to-1 normalization
    top_idx = np.argpartition(-W, 4, axis=1)[:, :4]
    rows_ar = np.arange(nw)[:, None]
    vals_top = np.maximum(W[rows_ar, top_idx], 0.0)
    vals_top = np.where(vals_top >= 0.005, vals_top, 0.0)
    vals_top /= np.maximum(vals_top.sum(axis=1, keepdims=True), 1e-8)

    # Sort descending per vertex for cleaner glTF packing
    order = np.argsort(-vals_top, axis=1)
    top_idx = np.take_along_axis(top_idx, order, axis=1).astype(np.uint16)
    vals_top = np.take_along_axis(vals_top, order, axis=1).astype(np.float32)

    # Map welded weights back to all original glTF vertices
    full_idx = top_idx[inv]
    full_w = vals_top[inv]

    with open(OUT_SPECS, 'w', encoding='utf-8') as f:
        json.dump({'ymin': ymin, 'bones': bone_specs}, f, indent=2)
    np.savez_compressed(OUT_WEIGHTS, indices=full_idx, weights=full_w)

    # Sanity stats
    nz_per_vert = (full_w > 0).sum(axis=1)
    print(f'Bones: {n_bones} | Verts: {len(full_w)} | Fallback assigned: {len(bad)}')
    print(f'Weight sum min/max: {full_w.sum(axis=1).min():.6f} / {full_w.sum(axis=1).max():.6f}')
    print(f'Influences/vert avg={nz_per_vert.mean():.2f}, max={nz_per_vert.max()}')
    for bi, b in enumerate(bone_specs):
        cnt = int(((full_idx == bi) & (full_w > 0.005)).any(axis=1).sum())
        if cnt == 0:
            print(f'  [pivot-only] {b["name"]} (0 skin verts, ready for attachment)')
    # Check finger isolation: no vertex should carry weights from 2 different non-meta digits
    digit_groups = {}
    for bi, b in enumerate(bone_specs):
        for tag in ('L', 'R'):
            for fn in ('Thumb', 'Index', 'Middle', 'Ring', 'Pinky'):
                if b['name'].startswith(fn) and b['name'].endswith(f'_{tag}') and 'Meta' not in b['name']:
                    digit_groups[bi] = (tag, fn)
    cross = 0
    for vi in range(0, len(full_idx), 1):
        gs = {digit_groups[int(j)] for j, w in zip(full_idx[vi], full_w[vi]) if w > 0.05 and int(j) in digit_groups}
        if len(gs) > 1:
            cross += 1
    print(f'Finger cross-bleed verts (>0.05 on 2+ phalanx digits): {cross}')
    print(f'Saved {OUT_SPECS} and {OUT_WEIGHTS}')


if __name__ == '__main__':
    main()
