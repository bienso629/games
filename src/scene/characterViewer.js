import {
    AnimStateGraph,
    Application,
    Asset,
    BLEND_NONE,
    BLEND_NORMAL,
    BUFFER_DYNAMIC,
    BoundingBox,
    CULLFACE_NONE,
    Color,
    Entity,
    FILLMODE_NONE,
    Mesh,
    MeshInstance,
    PRIMITIVE_LINES,
    Quat,
    RESOLUTION_AUTO,
    SEMANTIC_COLOR,
    SEMANTIC_POSITION,
    ShaderMaterial,
    TONEMAP_ACES2,
    TYPE_FLOAT32,
    Vec3,
    VertexBuffer,
    VertexFormat,
    createGraphicsDevice
} from 'playcanvas';
import {
    ARM_SPECS,
    BONES_PER_ARM,
    KRAKEN_SCALE,
    SLAM_DURATION,
    createKrakenArmAnimator,
    createOctopusEyeBlinker,
    evalOctopusBreathPose
} from './kraken.js';
import {
    BITE_DURATION as SHARK_BITE_DURATION,
    SHARK_SCALE,
    createSharkAnimator
} from './shark.js';

export const CHARACTER_CATALOG = [
    {
        id: 'yenai',
        name: 'Yenai',
        subtitle: 'Nhân vật chính (người chơi)',
        url: './assets/models/yenai.glb',
        gameHeightM: 1.88,
        gameScaleLabel: 'Chuẩn hóa cao 1.88 m',
        fitHeightM: 1.92,
        defaultYawDeg: 18,
        defaultPitchDeg: 10,
        animMode: 'embedded',
        stats: [
            ['Vai trò', 'Người chơi (đi bộ / bơi / lặn / lái mô tô)'],
            ['Tốc độ đi / chạy', '5.6 m/s · 11.5 m/s'],
            ['Tốc độ bơi / tăng tốc', '4.2 m/s · 9.5 m/s (giữ Shift)'],
            ['Lực nhảy', '6.2 m/s (trọng lực 17.5 m/s²)'],
            ['Chạy nhanh / nghỉ', 'Giữ Shift để chạy / nghỉ 5s sau 60s chạy']
        ]
    },
    {
        id: 'kraken',
        name: 'Bạch tuộc Kraken',
        subtitle: 'Quái vật biển giông bão',
        url: './assets/models/octopus.glb',
        gameScale: KRAKEN_SCALE,
        gameScaleLabel: `×${KRAKEN_SCALE.toFixed(2)} (đỉnh +27.2 m trên mặt biển)`,
        fitHeightM: 2.35,
        defaultYawDeg: 26,
        defaultPitchDeg: 18,
        animMode: 'procedural',
        proceduralActions: [
            { id: 'swim-idle', label: 'Bơi tuần tra', desc: '8 xúc tua uốn lượn liên tục (C²)', duration: 12.0, loop: true },
            { id: 'slam', label: 'Quật xúc tua', desc: 'Giơ cao 2 xúc tua bên rồi đập mạnh', duration: SLAM_DURATION, loop: true },
            { id: 'rest', label: 'Tư thế gốc (Rest)', desc: 'Giữ nguyên bind pose để soi khung xương', duration: 0.0, loop: false }
        ],
        stats: [
            ['Vai trò', 'Sinh vật biển khơi (chỉ hiện trong bão)'],
            ['Vị trí tuần tra', '(-410, -680) · quỹ đạo 220 m × 88 m'],
            ['Số xúc tua / xương', '8 xúc tua × 14 đốt + 1 gốc (113 khớp)'],
            ['Chu kỳ lặn / nổi', '36 s (lặn sâu -29.2 m dưới sóng)'],
            ['Hoạt ảnh', 'Procedural C² + lò xo giảm chấn tới hạn']
        ]
    },
    {
        id: 'jetski',
        name: 'Mô tô nước (Jetski)',
        subtitle: 'Phương tiện mặt biển',
        url: './assets/models/jetski.glb',
        gameScaleLabel: '1.00× (kích thước thật)',
        fitHeightM: 1.45,
        defaultYawDeg: 38,
        defaultPitchDeg: 18,
        animMode: 'static',
        stats: [
            ['Vai trò', 'Phương tiện lái trên mặt biển'],
            ['Tốc độ tiến / tăng tốc', '25.5 m/s · 38.0 m/s (giữ Shift)'],
            ['Tốc độ lùi', '11.0 m/s'],
            ['Bán kính va chạm thân', '0.62 m (3 điểm dò dọc mũi–đuôi)'],
            ['Điểm ngồi lái', 'seat (0.00, 0.28, -0.14)']
        ]
    },
    {
        id: 'shark',
        name: 'Cá mập trắng',
        subtitle: 'Sát thủ bãi đá ngầm',
        url: './assets/models/shark.glb',
        gameScale: SHARK_SCALE,
        gameScaleLabel: '0.54× (dài ~9.0 m · 31 xương · 51,279 tris)',
        fitHeightM: 2.35,
        defaultYawDeg: 32,
        defaultPitchDeg: 14,
        animMode: 'embedded',
        stats: [
            ['Vai trò', 'Tuần tra quanh bãi đá ngầm sâu [398, -78]'],
            ['Nguồn mô hình', 'BabylonJS/MeshesLibrary (CC BY 4.0)'],
            ['Kích thước', 'Dài ~9.0 m · 2K PBR albedo / normal / occlusion'],
            ['Số khớp xương', '31 khớp (kèm Jaw, Upper_Teeth, 3 xương môi trên, mắt L/R)'],
            ['Hoạt ảnh gắn sẵn', 'swimming · circling · bite (keyframe thực)']
        ]
    }
];

const ACTION_LABELS = {
    Idle: 'Đứng yên (Idle)',
    Walk: 'Đi bộ (Walk)',
    Run: 'Chạy (Run)',
    Jump: 'Nhảy (Jump)',
    Exhausted: 'Mệt / thở dốc (Exhausted)',
    Ride: 'Lái mô tô nước (Ride)',
    SwimIdle: 'Nổi chờ (SwimIdle)',
    Swim: 'Bơi sải (Swim)',
    swimming: 'Bơi tuần tra (swimming)',
    circling: 'Bơi lượn vòng (circling)',
    bite: 'Đớp mồi (bite)'
};

const BONE_COLORS = {
    core: [0.498, 0.831, 0.796, 1.0],  // #7fd4cb Clean Ocean teal
    left: [0.345, 0.722, 1.0, 1.0],    // #58b8ff sky blue
    right: [1.0, 0.690, 0.400, 1.0],   // #ffb066 amber coral
    joint: [1.0, 0.953, 0.812, 1.0]    // #fff3cf warm white-gold
};

/**
 * Classifies a bone name into left / right / core for intuitive rig color coding.
 */
export function classifyBoneSide(name = '') {
    const n = String(name);
    if (/(?:_L\b|Left|\.L\b|Arm_[1357]_)/i.test(n)) return 'left';
    if (/(?:_R\b|Right|\.R\b|Arm_[0246]_)/i.test(n)) return 'right';
    return 'core';
}

/**
 * Extracts parent-child bone edges and unique joint nodes from a PlayCanvas render hierarchy
 * or plain node graph (used both by the live skeleton overlay and unit tests).
 */
export function buildBoneEdges(bones) {
    const jointSet = new Set();
    const joints = [];
    for (let i = 0; i < bones.length; i++) {
        const b = bones[i];
        if (!b || jointSet.has(b)) continue;
        jointSet.add(b);
        joints.push(b);
    }
    const edges = [];
    for (let i = 0; i < joints.length; i++) {
        const child = joints[i];
        const parent = child.parent;
        if (parent && jointSet.has(parent)) {
            edges.push({
                parent,
                child,
                side: classifyBoneSide(child.name || '')
            });
        }
    }
    return { joints, edges };
}

/**
 * Computes exact mesh/vertex/triangle/material/joint counts from PlayCanvas meshInstances.
 */
export function collectModelStats(meshInstances = []) {
    const seenMeshes = new Set();
    const seenMats = new Map();
    const seenSkins = new Set();
    const boneSet = new Set();
    let vertices = 0;
    let triangles = 0;

    for (let i = 0; i < meshInstances.length; i++) {
        const mi = meshInstances[i];
        const mesh = mi?.mesh;
        if (mesh && !seenMeshes.has(mesh)) {
            seenMeshes.add(mesh);
            vertices += mesh.vertexBuffer?.numVertices ?? 0;
            const prims = mesh.primitive || [];
            for (let p = 0; p < prims.length; p++) {
                const prim = prims[p];
                if (prim?.count) {
                    triangles += prim.count / 3;
                }
            }
        }
        const mat = mi?.material;
        if (mat) {
            const key = mat.name || `Material_${seenMats.size + 1}`;
            if (!seenMats.has(key)) {
                seenMats.set(key, {
                    name: key,
                    hasDiffuseMap: Boolean(mat.diffuseMap),
                    hasNormalMap: Boolean(mat.normalMap)
                });
            }
        }
        if (mi?.skinInstance?.bones?.length) {
            const skinKey = mi.skinInstance.skin || mi.skinInstance;
            seenSkins.add(skinKey);
            for (const b of mi.skinInstance.bones) {
                if (b) boneSet.add(b);
            }
        }
    }

    return {
        meshes: seenMeshes.size,
        vertices,
        triangles: Math.round(triangles),
        skins: seenSkins.size,
        joints: boneSet.size,
        bones: Array.from(boneSet),
        materials: Array.from(seenMats.values())
    };
}

const LINE_VS = /* glsl */ `
attribute vec3 vertex_position;
attribute vec4 vertex_color;
uniform mat4 matrix_viewProjection;
varying vec4 vColor;
void main() {
    vColor = vertex_color;
    gl_Position = matrix_viewProjection * vec4(vertex_position, 1.0);
}
`;

const LINE_FS = /* glsl */ `
precision highp float;
varying vec4 vColor;
void main() {
    gl_FragColor = vColor;
}
`;

function createFloorGrid(app, halfSize = 2.6, step = 0.325) {
    const device = app.graphicsDevice;
    const data = [];
    const pushPt = (x, y, z, r, g, b, a) => {
        data.push(x, y, z, r, g, b, a);
    };
    const count = Math.round(halfSize / step);
    for (let i = -count; i <= count; i++) {
        const pos = i * step;
        const isAxis = i === 0;
        const r = isAxis ? 0.30 : 0.16;
        const g = isAxis ? 0.56 : 0.28;
        const b = isAxis ? 0.62 : 0.36;
        const a = isAxis ? 0.72 : 0.36;
        pushPt(-halfSize, 0, pos, r, g, b, a);
        pushPt(halfSize, 0, pos, r, g, b, a);
        pushPt(pos, 0, -halfSize, r, g, b, a);
        pushPt(pos, 0, halfSize, r, g, b, a);
    }
    const vertCount = data.length / 7;
    const vf = new VertexFormat(device, [
        { semantic: SEMANTIC_POSITION, components: 3, type: TYPE_FLOAT32 },
        { semantic: SEMANTIC_COLOR, components: 4, type: TYPE_FLOAT32 }
    ]);
    const vb = new VertexBuffer(device, vf, vertCount, { data: new Float32Array(data) });
    const mesh = new Mesh(device);
    mesh.vertexBuffer = vb;
    mesh.primitive[0].type = PRIMITIVE_LINES;
    mesh.primitive[0].base = 0;
    mesh.primitive[0].count = vertCount;
    mesh.primitive[0].indexed = false;
    mesh.aabb = new BoundingBox(new Vec3(0, 0, 0), new Vec3(halfSize + 1, 0.2, halfSize + 1));

    const mat = new ShaderMaterial({
        uniqueName: 'CharViewerFloorGrid_v1',
        attributes: {
            vertex_position: SEMANTIC_POSITION,
            vertex_color: SEMANTIC_COLOR
        },
        vertexGLSL: LINE_VS,
        fragmentGLSL: LINE_FS
    });
    mat.blendType = BLEND_NORMAL;
    mat.depthTest = true;
    mat.depthWrite = false;
    mat.cull = CULLFACE_NONE;

    const mi = new MeshInstance(mesh, mat);
    mi.cull = false;
    const ent = new Entity('ViewerFloorGrid');
    ent.addComponent('render', { meshInstances: [mi], castShadows: false, receiveShadows: false });
    app.root.addChild(ent);
    return ent;
}

function createSkeletonOverlay(app, maxEdges = 220, maxJoints = 220) {
    const device = app.graphicsDevice;
    // Each octahedral bone edge uses 12 lines (24 verts); each joint marker uses 3 lines (6 verts)
    const maxVerts = maxEdges * 24 + maxJoints * 6;
    const floatsPerVert = 7;
    const buf = new Float32Array(maxVerts * floatsPerVert);
    const vf = new VertexFormat(device, [
        { semantic: SEMANTIC_POSITION, components: 3, type: TYPE_FLOAT32 },
        { semantic: SEMANTIC_COLOR, components: 4, type: TYPE_FLOAT32 }
    ]);
    const vb = new VertexBuffer(device, vf, maxVerts, { usage: BUFFER_DYNAMIC, data: buf });
    const mesh = new Mesh(device);
    mesh.vertexBuffer = vb;
    mesh.primitive[0].type = PRIMITIVE_LINES;
    mesh.primitive[0].base = 0;
    mesh.primitive[0].count = 0;
    mesh.primitive[0].indexed = false;
    mesh.aabb = new BoundingBox(new Vec3(0, 1, 0), new Vec3(10, 10, 10));

    const mat = new ShaderMaterial({
        uniqueName: 'CharViewerSkeleton_v1',
        attributes: {
            vertex_position: SEMANTIC_POSITION,
            vertex_color: SEMANTIC_COLOR
        },
        vertexGLSL: LINE_VS,
        fragmentGLSL: LINE_FS
    });
    mat.blendType = BLEND_NORMAL;
    mat.depthTest = false;
    mat.depthWrite = false;
    mat.cull = CULLFACE_NONE;

    const mi = new MeshInstance(mesh, mat);
    mi.cull = false;
    const ent = new Entity('ViewerSkeletonOverlay');
    ent.addComponent('render', { meshInstances: [mi], castShadows: false, receiveShadows: false });
    const immLayer = app.scene.layers.getLayerByName('Immediate');
    if (immLayer) ent.render.layers = [immLayer.id];
    ent.enabled = false;
    app.root.addChild(ent);

    const p0 = new Vec3(), p1 = new Vec3(), dir = new Vec3(), ref = new Vec3();
    const uAx = new Vec3(), vAx = new Vec3(), mid = new Vec3();
    const r0 = new Vec3(), r1 = new Vec3(), r2 = new Vec3(), r3 = new Vec3();

    const update = (rig, jointMarkerSize = 0.018) => {
        if (!rig || !ent.enabled) {
            mesh.primitive[0].count = 0;
            return;
        }
        let ptr = 0;
        let vCount = 0;
        const pushVert = (vx, vy, vz, col) => {
            if (vCount >= maxVerts) return;
            buf[ptr++] = vx; buf[ptr++] = vy; buf[ptr++] = vz;
            buf[ptr++] = col[0]; buf[ptr++] = col[1]; buf[ptr++] = col[2]; buf[ptr++] = col[3];
            vCount += 1;
        };
        const pushSeg = (ax, ay, az, bx, by, bz, col) => {
            if (vCount + 2 > maxVerts) return;
            pushVert(ax, ay, az, col);
            pushVert(bx, by, bz, col);
        };

        for (let i = 0; i < rig.edges.length; i++) {
            const e = rig.edges[i];
            p0.copy(e.parent.getPosition());
            p1.copy(e.child.getPosition());
            dir.sub2(p1, p0);
            const len = dir.length();
            if (len < 1e-4) continue;
            dir.mulScalar(1.0 / len);
            if (Math.abs(dir.y) < 0.85) ref.set(0, 1, 0);
            else ref.set(1, 0, 0);
            uAx.cross(dir, ref).normalize();
            vAx.cross(dir, uAx).normalize();

            const rad = Math.max(0.008, Math.min(0.045, len * 0.14));
            mid.set(p0.x + dir.x * len * 0.16, p0.y + dir.y * len * 0.16, p0.z + dir.z * len * 0.16);
            r0.set(mid.x + uAx.x * rad, mid.y + uAx.y * rad, mid.z + uAx.z * rad);
            r1.set(mid.x + vAx.x * rad, mid.y + vAx.y * rad, mid.z + vAx.z * rad);
            r2.set(mid.x - uAx.x * rad, mid.y - uAx.y * rad, mid.z - uAx.z * rad);
            r3.set(mid.x - vAx.x * rad, mid.y - vAx.y * rad, mid.z - vAx.z * rad);

            const col = BONE_COLORS[e.side] || BONE_COLORS.core;
            // Base diamond pyramid
            pushSeg(p0.x, p0.y, p0.z, r0.x, r0.y, r0.z, col);
            pushSeg(p0.x, p0.y, p0.z, r1.x, r1.y, r1.z, col);
            pushSeg(p0.x, p0.y, p0.z, r2.x, r2.y, r2.z, col);
            pushSeg(p0.x, p0.y, p0.z, r3.x, r3.y, r3.z, col);
            // Mid ring
            pushSeg(r0.x, r0.y, r0.z, r1.x, r1.y, r1.z, col);
            pushSeg(r1.x, r1.y, r1.z, r2.x, r2.y, r2.z, col);
            pushSeg(r2.x, r2.y, r2.z, r3.x, r3.y, r3.z, col);
            pushSeg(r3.x, r3.y, r3.z, r0.x, r0.y, r0.z, col);
            // Tip taper
            pushSeg(r0.x, r0.y, r0.z, p1.x, p1.y, p1.z, col);
            pushSeg(r1.x, r1.y, r1.z, p1.x, p1.y, p1.z, col);
            pushSeg(r2.x, r2.y, r2.z, p1.x, p1.y, p1.z, col);
            pushSeg(r3.x, r3.y, r3.z, p1.x, p1.y, p1.z, col);
        }

        const jCol = BONE_COLORS.joint;
        const js = jointMarkerSize;
        for (let i = 0; i < rig.joints.length; i++) {
            const jp = rig.joints[i].getPosition();
            pushSeg(jp.x - js, jp.y, jp.z, jp.x + js, jp.y, jp.z, jCol);
            pushSeg(jp.x, jp.y - js, jp.z, jp.x, jp.y + js, jp.z, jCol);
            pushSeg(jp.x, jp.y, jp.z - js, jp.x, jp.y, jp.z + js, jCol);
        }

        mesh.primitive[0].count = vCount;
        if (vCount > 0) vb.setData(buf);
    };

    return { entity: ent, update };
}

function buildOverlayDOM() {
    const overlay = document.createElement('div');
    overlay.id = 'char-viewer-overlay';
    overlay.hidden = true;
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'Trình xem mô hình nhân vật GLB');

    overlay.innerHTML = `
        <div class="cv-dialog">
            <header class="cv-header">
                <div class="cv-title-group">
                    <div class="cv-title">Trình xem nhân vật 3D (GLB)</div>
                    <div class="cv-subtitle" id="cv-active-subtitle">Chưa tải mô hình</div>
                </div>
                <div class="cv-header-actions">
                    <div class="cv-segmented" role="group" aria-label="Chế độ hiển thị khung xương">
                        <button type="button" data-viewmode="mesh" class="active">Mô hình</button>
                        <button type="button" data-viewmode="xray">X-Ray xương</button>
                        <button type="button" data-viewmode="skeleton">Khung xương</button>
                    </div>
                    <button type="button" class="cv-btn" id="cv-btn-reset">Đặt lại góc</button>
                    <button type="button" class="cv-btn cv-btn-close" id="cv-btn-close">Đóng (Esc)</button>
                </div>
            </header>
            <div class="cv-body">
                <aside class="cv-sidebar" aria-label="Danh sách nhân vật">
                    <div class="cv-section-label">Nhân vật</div>
                    <div id="cv-char-list" class="cv-char-list"></div>
                </aside>
                <div class="cv-stage">
                    <canvas id="cv-canvas" aria-label="Khung xoay xem GLB"></canvas>
                    <div id="cv-loading" class="cv-loading" hidden>Đang tải mô hình GLB...</div>
                    <div class="cv-stage-hint">Kéo trái: xoay · Cuộn: phóng to/thu nhỏ · Shift+kéo: dịch chuyển</div>
                </div>
                <aside class="cv-inspector" aria-label="Thuộc tính và hành động">
                    <section class="cv-section">
                        <div class="cv-section-label">Hành động</div>
                        <div id="cv-action-list" class="cv-action-list"></div>
                        <div class="cv-playback">
                            <button type="button" class="cv-btn cv-btn-small" id="cv-btn-play">Tạm dừng</button>
                            <span id="cv-time-readout" class="cv-time">0.00 / 0.00s</span>
                        </div>
                        <input id="cv-scrub" class="cv-range" type="range" min="0" max="1" step="0.01" value="0" aria-label="Tua thời gian hành động" />
                        <div class="cv-speed-row">
                            <label for="cv-speed">Tốc độ</label>
                            <input id="cv-speed" class="cv-range" type="range" min="0.25" max="2.0" step="0.05" value="1.0" />
                            <output id="cv-speed-out">1.00×</output>
                        </div>
                    </section>
                    <section class="cv-section">
                        <div class="cv-section-label">Thuộc tính</div>
                        <dl id="cv-props" class="cv-props"></dl>
                    </section>
                    <section class="cv-section">
                        <div class="cv-section-label">Khung xương</div>
                        <div class="cv-legend">
                            <span><i style="background:#7fd4cb"></i>Xương trục</span>
                            <span><i style="background:#58b8ff"></i>Trái</span>
                            <span><i style="background:#ffb066"></i>Phải</span>
                            <span><i style="background:#fff3cf"></i>Khớp</span>
                        </div>
                        <details class="cv-bone-details">
                            <summary id="cv-bone-summary">Danh sách khớp xương</summary>
                            <div id="cv-bone-list" class="cv-bone-list"></div>
                        </details>
                    </section>
                </aside>
            </div>
        </div>
    `;
    document.body.appendChild(overlay);
    return overlay;
}

function fmtNum(n) {
    return Number(n || 0).toLocaleString('en-US');
}

function applyOctopusMaterialPolish(inst) {
    const renders = inst.findComponents('render');
    for (const r of renders) {
        for (const mi of r.meshInstances) {
            mi.cull = false;
            const mat = mi.material;
            if (!mat) continue;
            const mName = (mat.name || '').toLowerCase();
            if (mName.includes('eye')) {
                mat.gloss = 0.96;
                mat.useMetalness = true;
                mat.metalness = 0.24;
                mat.specular = new Color(0.98, 0.95, 0.88);
                if (mat.diffuseMap) mat.emissiveMap = mat.diffuseMap;
                mat.emissive = new Color(0.84, 0.70, 0.44);
                mat.emissiveIntensity = 0.05;
                mat.update();
            } else if (mName.includes('sucker')) {
                mat.diffuseVertexColor = true;
                mat.gloss = 0.42;
                mat.specular = new Color(0.38, 0.24, 0.18);
                mat.emissive = new Color(0.09, 0.04, 0.02);
                mat.emissiveIntensity = 0.08;
                mat.update();
            } else {
                mat.diffuse = new Color(0.94, 0.84, 0.76);
                mat.gloss = 0.26;
                mat.bumpiness = 0.55;
                mat.useMetalness = true;
                mat.metalness = 0.04;
                if (mat.diffuseMap) mat.emissiveMap = mat.diffuseMap;
                mat.emissive = new Color(0.96, 0.72, 0.54);
                mat.emissiveIntensity = 0.03;
                mat.update();
            }
        }
    }
}

export function createCharacterViewer({ mainApp = null, onVisibilityChange = null } = {}) {
    const overlay = buildOverlayDOM();
    const canvas = overlay.querySelector('#cv-canvas');
    const loadingEl = overlay.querySelector('#cv-loading');
    const subtitleEl = overlay.querySelector('#cv-active-subtitle');
    const charListEl = overlay.querySelector('#cv-char-list');
    const actionListEl = overlay.querySelector('#cv-action-list');
    const propsEl = overlay.querySelector('#cv-props');
    const boneSummaryEl = overlay.querySelector('#cv-bone-summary');
    const boneListEl = overlay.querySelector('#cv-bone-list');
    const playBtn = overlay.querySelector('#cv-btn-play');
    const scrubEl = overlay.querySelector('#cv-scrub');
    const timeEl = overlay.querySelector('#cv-time-readout');
    const speedEl = overlay.querySelector('#cv-speed');
    const speedOut = overlay.querySelector('#cv-speed-out');
    const resetBtn = overlay.querySelector('#cv-btn-reset');
    const closeBtn = overlay.querySelector('#cv-btn-close');
    const viewModeBtns = Array.from(overlay.querySelectorAll('[data-viewmode]'));

    let viewerApp = null;
    let camEntity = null;
    let skeletonOverlay = null;
    let resizeObserver = null;
    let openState = false;
    let viewMode = 'mesh'; // 'mesh' | 'xray' | 'skeleton'
    let playing = true;
    let playSpeed = 1.0;
    let activeId = CHARACTER_CATALOG[0].id;
    let activeAction = null;
    let procClock = 0.0;
    let animClock = 0.0; // Unbounded clock so swim-idle wanders organically without repeating loops!
    let isScrubbing = false;
    let loadToken = 0;
    const armAnimator = createKrakenArmAnimator();

    const loadedCache = new Map(); // id -> entry
    const fileSizeCache = new Map();

    // Camera orbit state
    const orbit = {
        yawDeg: 18,
        pitchDeg: 10,
        distance: 3.4,
        targetX: 0,
        targetY: 0.96,
        targetZ: 0,
        defaultYaw: 18,
        defaultPitch: 10,
        defaultDist: 3.4,
        defaultTargetY: 0.96
    };

    const syncCamera = () => {
        if (!camEntity) return;
        const yawRad = (orbit.yawDeg * Math.PI) / 180.0;
        const pitchRad = (orbit.pitchDeg * Math.PI) / 180.0;
        const cp = Math.cos(pitchRad);
        const cx = orbit.targetX + Math.sin(yawRad) * cp * orbit.distance;
        const cy = orbit.targetY + Math.sin(pitchRad) * orbit.distance;
        const cz = orbit.targetZ + Math.cos(yawRad) * cp * orbit.distance;
        camEntity.setLocalPosition(cx, cy, cz);
        camEntity.lookAt(orbit.targetX, orbit.targetY, orbit.targetZ);
    };

    const fetchFileSizeMB = async (url) => {
        if (fileSizeCache.has(url)) return fileSizeCache.get(url);
        try {
            const res = await fetch(url, { method: 'HEAD' });
            const len = Number(res.headers.get('content-length') || 0);
            const mb = len > 0 ? `${(len / (1024 * 1024)).toFixed(2)} MB` : 'N/A';
            fileSizeCache.set(url, mb);
            return mb;
        } catch {
            return 'N/A';
        }
    };

    const resizeViewer = () => {
        if (!viewerApp || !canvas) return;
        const rect = canvas.parentElement?.getBoundingClientRect();
        if (!rect || rect.width < 10 || rect.height < 10) return;
        viewerApp.resizeCanvas(Math.round(rect.width), Math.round(rect.height));
    };

    const ensureViewerApp = async () => {
        if (viewerApp) return viewerApp;
        const device = await createGraphicsDevice(canvas, {
            deviceTypes: ['webgl2'],
            antialias: true,
            alpha: false,
            depth: true,
            stencil: false,
            preserveDrawingBuffer: true
        });
        viewerApp = new Application(canvas, { graphicsDevice: device });
        viewerApp.setCanvasFillMode(FILLMODE_NONE);
        viewerApp.setCanvasResolution(RESOLUTION_AUTO);
        viewerApp.graphicsDevice.maxPixelRatio = Math.min(window.devicePixelRatio || 1, 2);

        camEntity = new Entity('ViewerCamera');
        camEntity.addComponent('camera', {
            nearClip: 0.05,
            farClip: 100,
            fov: 42,
            clearColor: new Color(0.039, 0.075, 0.114),
            toneMapping: TONEMAP_ACES2
        });
        viewerApp.root.addChild(camEntity);

        // Clean 3-point studio lighting rig
        const keyLight = new Entity('ViewerKeyLight');
        keyLight.addComponent('light', {
            type: 'directional',
            color: new Color(1.0, 0.96, 0.90),
            intensity: 2.1,
            castShadows: false
        });
        keyLight.setLocalEulerAngles(36, 32, 0);
        viewerApp.root.addChild(keyLight);

        const fillLight = new Entity('ViewerFillLight');
        fillLight.addComponent('light', {
            type: 'directional',
            color: new Color(0.62, 0.78, 1.0),
            intensity: 0.95,
            castShadows: false
        });
        fillLight.setLocalEulerAngles(18, -135, 0);
        viewerApp.root.addChild(fillLight);

        const rimLight = new Entity('ViewerRimLight');
        rimLight.addComponent('light', {
            type: 'directional',
            color: new Color(0.55, 0.92, 0.90),
            intensity: 1.15,
            castShadows: false
        });
        rimLight.setLocalEulerAngles(-24, 180, 0);
        viewerApp.root.addChild(rimLight);

        const underLight = new Entity('ViewerUnderBounce');
        underLight.addComponent('light', {
            type: 'directional',
            color: new Color(1.0, 0.90, 0.78),
            intensity: 1.15,
            castShadows: false
        });
        underLight.setLocalEulerAngles(-80, 12, 0);
        viewerApp.root.addChild(underLight);

        viewerApp.scene.ambientLight = new Color(0.34, 0.36, 0.40);
        createFloorGrid(viewerApp);
        skeletonOverlay = createSkeletonOverlay(viewerApp, 240, 240);

        const qYaw = new Quat(), qLift = new Quat(), qTwist = new Quat();
        const qDelta = new Quat(), qTmp = new Quat(), qOut = new Quat();
        const qParent = new Quat(), qParentInv = new Quat(), qLocal = new Quat();
        const tmpDirLocal = new Vec3(), tmpLiftLocal = new Vec3();
        const tmpYawWorld = new Vec3(), tmpLiftWorld = new Vec3(), tmpSideWorld = new Vec3();

        viewerApp.on('update', (dt) => {
            if (!openState) return;
            const entry = loadedCache.get(activeId);
            if (!entry) return;
            const safeDt = Math.min(dt, 0.05);

            if (entry.spec.animMode === 'embedded' && entry.modelEntity?.anim?.baseLayer) {
                const layer = entry.modelEntity.anim.baseLayer;
                entry.modelEntity.anim.playing = playing && !isScrubbing;
                entry.modelEntity.anim.speed = playSpeed;
                const dur = entry.actionDurations.get(activeAction) || 0;
                const cur = Math.max(0, Math.min(dur || 1, layer.activeStateCurrentTime || 0));
                if (!isScrubbing && dur > 0) {
                    scrubEl.value = String(cur);
                    timeEl.textContent = `${cur.toFixed(2)} / ${dur.toFixed(2)}s`;
                }
            } else if (entry.spec.animMode === 'procedural' && entry.sharkAnimator) {
                const actionDef = entry.spec.proceduralActions.find((a) => a.id === activeAction) || entry.spec.proceduralActions[0];
                const dur = actionDef.duration || 0;
                if (playing && !isScrubbing && dur > 0) {
                    procClock = (procClock + safeDt * playSpeed) % dur;
                }
                if (!isScrubbing) {
                    scrubEl.value = String(dur > 0 ? procClock : 0);
                    timeEl.textContent = dur > 0 ? `${procClock.toFixed(2)} / ${dur.toFixed(2)}s` : 'Tư thế gốc';
                }
                entry.modelPivot.setLocalPosition(0, 0, 0);
                entry.modelPivot.setLocalEulerAngles(0, 0, 0);
                entry.modelPivot.setLocalScale(1, 1, 1);
                entry.sharkAnimator.update(procClock, actionDef.id, 0, actionDef.id === 'bite' ? 1.35 : 1.0);
            } else if (entry.spec.animMode === 'procedural' && entry.armChains) {
                const actionDef = entry.spec.proceduralActions.find((a) => a.id === activeAction) || entry.spec.proceduralActions[0];
                const dur = actionDef.duration || 0;
                if (playing && !isScrubbing && dur > 0) {
                    procClock = (procClock + safeDt * playSpeed) % dur;
                }
                if (!isScrubbing) {
                    scrubEl.value = String(dur > 0 ? procClock : 0);
                    timeEl.textContent = dur > 0 ? `${procClock.toFixed(2)} / ${dur.toFixed(2)}s` : 'Tư thế gốc';
                }

                // Drive octopus mantle breath + arm rig directly using shared non-periodic C2 springs & anti-crossing repulsion!
                if (playing && !isScrubbing && dur > 0) {
                    animClock += safeDt * playSpeed;
                }
                const useClock = (actionDef.id === 'swim-idle' && playing && !isScrubbing) ? animClock : procClock;
                if (actionDef.id === 'rest') {
                    entry.modelPivot.setLocalPosition(0, 0, 0);
                    entry.modelPivot.setLocalEulerAngles(0, 0, 0);
                    entry.modelPivot.setLocalScale(1, 1, 1);
                } else {
                    const breath = evalOctopusBreathPose(useClock);
                    entry.modelPivot.setLocalPosition(0, breath.heaveNorm * 0.45, 0);
                    entry.modelPivot.setLocalEulerAngles(breath.pitchDeg * 0.75, 0, breath.rollDeg * 0.75);
                    entry.modelPivot.setLocalScale(breath.scaleXZ, breath.scaleY, breath.scaleXZ);
                }
                entry.eyeBlinker?.update(useClock, actionDef.id === 'rest');
                armAnimator.update({
                    armChains: entry.armChains,
                    modelPivot: entry.modelPivot,
                    time: useClock,
                    dt: playing && !isScrubbing ? safeDt * playSpeed : 0.0,
                    slamAction: actionDef.id === 'slam',
                    slamDur: dur || SLAM_DURATION,
                    rest: actionDef.id === 'rest',
                    snap: isScrubbing || !playing
                });
            }

            if (skeletonOverlay) {
                skeletonOverlay.entity.enabled = viewMode !== 'mesh';
                if (skeletonOverlay.entity.enabled) {
                    skeletonOverlay.update(entry.rig, entry.jointMarkerSize);
                }
            }
        });

        resizeViewer();
        viewerApp.start();
        resizeObserver = new ResizeObserver(() => resizeViewer());
        resizeObserver.observe(canvas.parentElement);
        return viewerApp;
    };

    const applyViewModeToEntry = (entry) => {
        if (!entry) return;
        const showMesh = viewMode !== 'skeleton';
        const isXray = viewMode === 'xray';
        for (const r of entry.renderComponents) {
            r.enabled = showMesh;
        }
        for (const saved of entry.savedMaterials) {
            const { mat, blendType, opacity, depthWrite } = saved;
            if (isXray) {
                mat.blendType = BLEND_NORMAL;
                mat.opacity = 0.48;
                mat.depthWrite = true;
            } else {
                mat.blendType = blendType;
                mat.opacity = opacity;
                mat.depthWrite = depthWrite;
            }
            mat.update();
        }
        if (skeletonOverlay) {
            skeletonOverlay.entity.enabled = viewMode !== 'mesh';
            if (skeletonOverlay.entity.enabled) {
                skeletonOverlay.update(entry.rig, entry.jointMarkerSize);
            }
        }
        viewModeBtns.forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.viewmode === viewMode);
        });
    };

    const loadCharacterEntry = async (spec) => {
        if (loadedCache.has(spec.id)) return loadedCache.get(spec.id);
        const app = await ensureViewerApp();
        const sizeMB = await fetchFileSizeMB(spec.url);

        const container = await new Promise((resolve, reject) => {
            const asset = new Asset(`cv-${spec.id}`, 'container', { url: spec.url });
            asset.once('load', () => resolve(asset.resource));
            asset.once('error', (err) => reject(new Error(`Không tải được ${spec.url}: ${err}`)));
            app.assets.add(asset);
            app.assets.load(asset);
        });

        const root = new Entity(`CV_${spec.id}`);
        app.root.addChild(root);

        const modelPivot = new Entity(`CV_Pivot_${spec.id}`);
        root.addChild(modelPivot);

        const modelEntity = container.instantiateRenderEntity({
            castShadows: false,
            receiveShadows: false
        });
        modelPivot.addChild(modelEntity);

        if (spec.id === 'kraken') {
            applyOctopusMaterialPolish(modelEntity);
        }

        const renderComponents = modelEntity.findComponents('render');
        const meshInstances = renderComponents.flatMap((r) => r.meshInstances);
        for (const mi of meshInstances) mi.cull = false;

        modelEntity.setLocalPosition(0, 0, 0);
        modelEntity.setLocalScale(1, 1, 1);
        modelEntity.syncHierarchy();

        // Compute raw bounding box for grounding and auto framing (supports cm-scaled glTF skinned roots)
        const rawBox = new BoundingBox();
        const tmpBox = new BoundingBox();
        let hasBox = false;
        for (const mi of meshInstances) {
            if (mi.skinInstance && mi.mesh?.aabb && mi.node) {
                tmpBox.setFromTransformedAabb(mi.mesh.aabb, mi.node.getWorldTransform());
            } else {
                tmpBox.copy(mi.aabb);
            }
            if (!hasBox) { rawBox.copy(tmpBox); hasBox = true; }
            else rawBox.add(tmpBox);
        }
        const rawW = hasBox ? rawBox.halfExtents.x * 2 : 1;
        const rawH = hasBox ? rawBox.halfExtents.y * 2 : 1;
        const rawD = hasBox ? rawBox.halfExtents.z * 2 : 1;
        const rawMinY = hasBox ? rawBox.center.y - rawBox.halfExtents.y : 0;

        const maxDim = Math.max(rawH, Math.max(rawW, rawD) * 0.72, 0.1);
        const fitScale = spec.fitHeightM / maxDim;
        modelEntity.setLocalScale(fitScale, fitScale, fitScale);
        modelEntity.setLocalPosition(
            hasBox ? -rawBox.center.x * fitScale : 0,
            -rawMinY * fitScale,
            hasBox ? -rawBox.center.z * fitScale : 0
        );

        const stats = collectModelStats(meshInstances);
        const rig = buildBoneEdges(stats.bones);
        const actionDurations = new Map();
        const actions = [];

        let armChains = null;
        let eyeBlinker = null;
        let sharkAnimator = null;
        if (spec.animMode === 'embedded') {
            const animTracks = (container.animations || []).map((a) => a?.resource).filter((t) => t?.name);
            if (animTracks.length > 0) {
                modelEntity.addComponent('anim', { activate: true });
                const states = [{ name: 'START', speed: 1 }];
                animTracks.forEach((tr, idx) => {
                    states.push({ name: tr.name, speed: 1, loop: true, defaultState: idx === 0 });
                    actionDurations.set(tr.name, tr.duration || 0);
                    actions.push({
                        id: tr.name,
                        label: ACTION_LABELS[tr.name] || tr.name,
                        desc: `${(tr.duration || 0).toFixed(2)} s`,
                        duration: tr.duration || 0
                    });
                });
                modelEntity.anim.loadStateGraph(new AnimStateGraph({
                    layers: [{
                        name: 'Base',
                        states,
                        transitions: [{ from: 'START', to: animTracks[0].name }]
                    }],
                    parameters: {}
                }));
                for (const tr of animTracks) {
                    modelEntity.anim.baseLayer.assignAnimation(tr.name, tr);
                }
                modelEntity.anim.playing = true;
            }
        } else if (spec.animMode === 'procedural' && spec.id === 'shark') {
            sharkAnimator = createSharkAnimator(modelEntity);
            for (const pa of spec.proceduralActions) {
                actionDurations.set(pa.id, pa.duration);
                actions.push({ id: pa.id, label: pa.label, desc: pa.desc, duration: pa.duration });
            }
        } else if (spec.animMode === 'procedural') {
            const chains = [];
            for (let i = 0; i < ARM_SPECS.length; i++) {
                const chain = [];
                for (let j = 0; j < BONES_PER_ARM; j++) {
                    const b = modelEntity.findByName(`Arm_${i}_${j}`);
                    if (!b || !b.parent) break;
                    chain.push({
                        entity: b,
                        parent: b.parent,
                        qRest: b.getLocalRotation().clone()
                    });
                }
                chains.push(chain);
            }
            armChains = chains;
            eyeBlinker = createOctopusEyeBlinker(viewerApp.graphicsDevice, modelEntity);
            for (const pa of spec.proceduralActions) {
                actionDurations.set(pa.id, pa.duration);
                actions.push({ id: pa.id, label: pa.label, desc: pa.desc, duration: pa.duration });
            }
        } else if (spec.animMode === 'static') {
            actionDurations.set('static', 0.0);
            actions.push({ id: 'static', label: 'Mô hình tĩnh', desc: 'Không có hoạt ảnh gắn sẵn', duration: 0.0 });
        }

        // Preserve original material settings so X-Ray <-> Mesh toggles cleanly without drift
        const seenMatObjs = new Set();
        const savedMaterials = [];
        for (const mi of meshInstances) {
            const mat = mi.material;
            if (!mat || seenMatObjs.has(mat)) continue;
            seenMatObjs.add(mat);
            savedMaterials.push({
                mat,
                blendType: mat.blendType,
                opacity: mat.opacity,
                depthWrite: mat.depthWrite
            });
        }

        const fitW = rawW * fitScale;
        const fitH = rawH * fitScale;
        const fitD = rawD * fitScale;
        const radius = Math.max(0.6, Math.hypot(fitW, fitH, fitD) * 0.5);
        const defaultTargetY = fitH * 0.48;
        const defaultDist = Math.max(2.6, (radius / Math.sin((42 * Math.PI) / 360)) * 0.92);

        const entry = {
            spec,
            sizeMB,
            root,
            modelPivot,
            modelEntity,
            renderComponents,
            savedMaterials,
            stats,
            rig,
            armChains,
            eyeBlinker,
            sharkAnimator,
            actions,
            actionDurations,
            rawDims: [rawW, rawH, rawD],
            jointMarkerSize: spec.id === 'kraken' ? 0.028 : 0.016,
            defaultTargetY,
            defaultDist
        };
        root.enabled = false;
        loadedCache.set(spec.id, entry);
        return entry;
    };

    const setAction = (actionId) => {
        const entry = loadedCache.get(activeId);
        if (!entry) return;
        activeAction = actionId;
        procClock = 0.0;
        const dur = entry.actionDurations.get(actionId) || 0;
        scrubEl.max = String(Math.max(dur, 0.01));
        scrubEl.value = '0';
        scrubEl.disabled = dur <= 0;
        timeEl.textContent = dur > 0 ? `0.00 / ${dur.toFixed(2)}s` : 'Tư thế gốc';

        if (entry.spec.animMode === 'embedded' && entry.modelEntity?.anim?.baseLayer) {
            entry.modelEntity.anim.baseLayer.transition(actionId, 0.14);
            entry.modelEntity.anim.baseLayer.activeStateCurrentTime = 0;
            entry.modelEntity.anim.playing = playing;
        }
        actionListEl.querySelectorAll('button').forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.action === actionId);
        });
    };

    const renderInspector = (entry) => {
        subtitleEl.textContent = `${entry.spec.name} · ${entry.spec.url.split('/').pop()} (${entry.sizeMB})`;

        actionListEl.innerHTML = '';
        entry.actions.forEach((act) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'cv-action-btn';
            btn.dataset.action = act.id;
            btn.innerHTML = `<span class="cv-action-name">${act.label}</span><span class="cv-action-meta">${act.desc}</span>`;
            btn.addEventListener('click', () => setAction(act.id));
            actionListEl.appendChild(btn);
        });
        if (entry.actions.length > 0) setAction(entry.actions[0].id);

        const [rw, rh, rd] = entry.rawDims;
        const matNames = entry.stats.materials.map((m) => m.name).join(', ') || 'Không có';
        const rows = [
            ['Tệp GLB', entry.spec.url.split('/').pop()],
            ['Dung lượng', entry.sizeMB],
            ['Kích thước gốc (R×C×S)', `${rw.toFixed(2)} × ${rh.toFixed(2)} × ${rd.toFixed(2)} m`],
            ['Tỉ lệ trong game', entry.spec.gameScaleLabel],
            ['Mesh / Vật liệu', `${entry.stats.meshes} mesh · ${entry.stats.materials.length} vật liệu`],
            ['Đỉnh / Tam giác', `${fmtNum(entry.stats.vertices)} / ${fmtNum(entry.stats.triangles)}`],
            ['Khung xương', `${entry.stats.skins} skin · ${entry.stats.joints} khớp`],
            ['Tên vật liệu', matNames],
            ...entry.spec.stats
        ];
        propsEl.innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');

        boneSummaryEl.textContent = `Danh sách khớp xương (${entry.rig.joints.length} khớp · ${entry.rig.edges.length} liên kết)`;
        boneListEl.innerHTML = entry.rig.joints.length > 0
            ? entry.rig.joints.map((b) => {
                const side = classifyBoneSide(b.name || '');
                return `<span class="cv-bone-chip cv-side-${side}">${b.name || 'Bone'}</span>`;
            }).join('')
            : '<span class="cv-bone-chip cv-side-core">Không có khung xương (GLB tĩnh)</span>';
    };

    const resetOrbit = (entry = loadedCache.get(activeId)) => {
        if (!entry) return;
        orbit.defaultYaw = entry.spec.defaultYawDeg;
        orbit.defaultPitch = entry.spec.defaultPitchDeg;
        orbit.defaultTargetY = entry.defaultTargetY;
        orbit.defaultDist = entry.defaultDist;
        orbit.yawDeg = orbit.defaultYaw;
        orbit.pitchDeg = orbit.defaultPitch;
        orbit.targetX = 0;
        orbit.targetY = orbit.defaultTargetY;
        orbit.targetZ = 0;
        orbit.distance = orbit.defaultDist;
        syncCamera();
    };

    const selectCharacter = async (id) => {
        const spec = CHARACTER_CATALOG.find((c) => c.id === id);
        if (!spec) return;
        activeId = id;
        const myToken = ++loadToken;
        charListEl.querySelectorAll('button').forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.char === id);
        });
        for (const cached of loadedCache.values()) cached.root.enabled = false;
        loadingEl.hidden = false;
        loadingEl.textContent = `Đang tải ${spec.url.split('/').pop()}...`;

        try {
            const entry = await loadCharacterEntry(spec);
            if (myToken !== loadToken) return;
            for (const cached of loadedCache.values()) cached.root.enabled = false;
            entry.root.enabled = true;
            loadingEl.hidden = true;
            resetOrbit(entry);
            renderInspector(entry);
            applyViewModeToEntry(entry);
            resizeViewer();
        } catch (err) {
            if (myToken !== loadToken) return;
            loadingEl.hidden = false;
            loadingEl.textContent = String(err?.message || err);
        }
    };

    // Build static character list cards
    CHARACTER_CATALOG.forEach((spec) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'cv-char-card';
        btn.dataset.char = spec.id;
        btn.innerHTML = `<div class="cv-char-name">${spec.name}</div><div class="cv-char-sub">${spec.subtitle}</div><div class="cv-char-file">${spec.url.split('/').pop()}</div>`;
        btn.addEventListener('click', () => selectCharacter(spec.id));
        charListEl.appendChild(btn);
    });

    // Pointer orbit / Shift-drag pan / wheel zoom inside studio canvas
    let dragMode = null; // 'orbit' | 'pan'
    let lastX = 0, lastY = 0;
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        canvas.setPointerCapture?.(e.pointerId);
        dragMode = (e.button === 2 || e.shiftKey) ? 'pan' : 'orbit';
        lastX = e.clientX;
        lastY = e.clientY;
    });
    canvas.addEventListener('pointermove', (e) => {
        if (!dragMode) return;
        const dx = e.clientX - lastX;
        const dy = e.clientY - lastY;
        lastX = e.clientX;
        lastY = e.clientY;
        if (dragMode === 'orbit') {
            orbit.yawDeg -= dx * 0.45;
            orbit.pitchDeg = Math.max(-84, Math.min(78, orbit.pitchDeg + dy * 0.35));
        } else {
            orbit.targetY = Math.max(-1.0, Math.min(4.0, orbit.targetY + dy * 0.005 * orbit.distance));
        }
        syncCamera();
    });
    const endDrag = () => { dragMode = null; };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
    canvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        e.stopPropagation();
        orbit.distance = Math.max(0.9, Math.min(12.0, orbit.distance * Math.exp(e.deltaY * 0.0012)));
        syncCamera();
    }, { passive: false });

    const setPlaying = (next) => {
        playing = Boolean(next);
        playBtn.textContent = playing ? 'Tạm dừng' : 'Phát';
    };

    const setViewMode = (mode) => {
        viewMode = mode;
        applyViewModeToEntry(loadedCache.get(activeId));
    };

    viewModeBtns.forEach((btn) => {
        btn.addEventListener('click', () => setViewMode(btn.dataset.viewmode));
    });
    playBtn.addEventListener('click', () => setPlaying(!playing));
    scrubEl.addEventListener('pointerdown', () => { isScrubbing = true; });
    window.addEventListener('pointerup', () => { isScrubbing = false; });
    scrubEl.addEventListener('input', () => {
        const entry = loadedCache.get(activeId);
        if (!entry) return;
        const t = Number(scrubEl.value);
        const dur = entry.actionDurations.get(activeAction) || 0;
        timeEl.textContent = `${t.toFixed(2)} / ${dur.toFixed(2)}s`;
        if (entry.spec.animMode === 'embedded' && entry.modelEntity?.anim?.baseLayer) {
            const anim = entry.modelEntity.anim;
            const layer = anim.baseLayer;
            anim.playing = false;
            layer.activeStateCurrentTime = t;
            if (typeof layer.update === 'function') {
                layer.update(0, true);
            }
        } else {
            procClock = t;
            animClock = t;
        }
    });
    speedEl.addEventListener('input', () => {
        playSpeed = Number(speedEl.value);
        speedOut.textContent = `${playSpeed.toFixed(2)}×`;
    });
    resetBtn.addEventListener('click', () => resetOrbit());
    closeBtn.addEventListener('click', () => close());
    overlay.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        if (e.target === overlay) close();
    });

    const onModalKey = (e) => {
        if (!openState) return;
        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            close();
            return;
        }
        if (e.code === 'Space' && e.target.tagName !== 'BUTTON') {
            e.preventDefault();
            e.stopPropagation();
            setPlaying(!playing);
            return;
        }
        e.stopPropagation();
    };

    const open = (initialCharId = activeId) => {
        if (openState) return;
        openState = true;
        overlay.hidden = false;
        window.addEventListener('keydown', onModalKey, true);
        if (mainApp) mainApp.autoRender = false;
        onVisibilityChange?.(true);
        selectCharacter(initialCharId);
    };

    const close = () => {
        if (!openState) return;
        openState = false;
        overlay.hidden = true;
        window.removeEventListener('keydown', onModalKey, true);
        if (mainApp) mainApp.autoRender = true;
        onVisibilityChange?.(false);
    };

    const destroy = () => {
        close();
        resizeObserver?.disconnect();
        if (viewerApp) {
            viewerApp.destroy();
            viewerApp = null;
        }
        overlay.remove();
    };

    return {
        open,
        close,
        destroy,
        isOpen: () => openState,
        selectCharacter,
        setAction,
        setViewMode,
        setPlaying,
        getActiveState: () => {
            const entry = loadedCache.get(activeId);
            return {
                open: openState,
                characterId: activeId,
                action: activeAction,
                viewMode,
                playing,
                loaded: Boolean(entry),
                joints: entry?.rig?.joints?.length ?? 0,
                edges: entry?.rig?.edges?.length ?? 0,
                triangles: entry?.stats?.triangles ?? 0
            };
        }
    };
}
