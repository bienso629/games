import { Mesh, BoundingBox, Vec3 } from 'playcanvas';

/**
 * Generates an adaptive polar-ring ocean mesh centered at the origin.
 * Ring spacing expands exponentially so near-field waves remain finely tessellated
 * while the outer skirt extends smoothly to the horizon (~2000 m).
 */
export function createAdaptiveOceanMesh(device, options = {}) {
    const radialSegments = options.radialSegments ?? 180;
    const rings = options.rings ?? 160;
    const innerRadius = options.innerRadius ?? 0.35;
    const outerRadius = options.outerRadius ?? 2200.0;
    const growth = Math.pow(outerRadius / innerRadius, 1.0 / (rings - 1));

    const positions = [];
    const indices = [];

    // Center vertex
    positions.push(0, 0, 0);

    for (let r = 0; r < rings; r++) {
        const radius = innerRadius * Math.pow(growth, r);
        for (let a = 0; a < radialSegments; a++) {
            const theta = (a / radialSegments) * Math.PI * 2;
            positions.push(Math.cos(theta) * radius, 0, Math.sin(theta) * radius);
        }
    }

    // Center fan
    for (let a = 0; a < radialSegments; a++) {
        const next = (a + 1) % radialSegments;
        indices.push(0, 1 + next, 1 + a);
    }

    // Concentric rings
    for (let r = 0; r < rings - 1; r++) {
        const row0 = 1 + r * radialSegments;
        const row1 = row0 + radialSegments;
        for (let a = 0; a < radialSegments; a++) {
            const next = (a + 1) % radialSegments;
            const i00 = row0 + a;
            const i01 = row0 + next;
            const i10 = row1 + a;
            const i11 = row1 + next;
            indices.push(i00, i01, i11);
            indices.push(i00, i11, i10);
        }
    }

    const mesh = new Mesh(device);
    mesh.setPositions(positions);
    mesh.setIndices(indices);
    mesh.update();
    // Large static AABB so camera-relative vertex recentering never frustum-culls the sea.
    mesh.aabb = new BoundingBox(new Vec3(0, 0, 0), new Vec3(outerRadius * 1.5, 40, outerRadius * 1.5));
    return mesh;
}
