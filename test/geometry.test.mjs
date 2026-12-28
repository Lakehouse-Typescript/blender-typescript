import test from "node:test"
import { strict as a } from "node:assert"
import * as B from "blender-typescript"

const near = (v, w, tol = 1e-9) => a.ok(Math.abs(v - w) < tol, v + " != " + w)
const vec = (v, w) => v.forEach((x, i) => near(x, w[i]))
test("indexed triangles preserve winding, dimensions and buffer ownership", () => {
  const mesh = B.cube()
  const packed = B.toIndexedMesh(mesh)
  a.equal(packed.positions.length, 24)
  a.equal(packed.indices.length, 36)
  const copy = B.fromIndexedMesh(packed)
  packed.positions.fill(0)
  packed.indices.fill(0)
  a.deepEqual(copy.vertices, mesh.vertices)
  a.deepEqual(copy.faces, B.triangulate(mesh).faces)
  a.equal(B.meshStats(copy).closed, true)
  a.throws(() => B.fromIndexedMesh(packed), /Repeated/)
  a.throws(() => B.fromIndexedMesh({ ...packed, indices: Uint32Array.of(0, 1, 10) }), /index/)
  a.throws(() => B.fromIndexedMesh({ ...packed, positions: new Float32Array(4) }), /integer/)
  mesh.vertices[0][1] = 1e50
  a.throws(() => B.toIndexedMesh(mesh), /Float32/)
})
test("XYZ rotations compose parent-first with translation and nonuniform scale", () => {
  const p = B.compose({ location: [10, 1, 0], rotation: [0, 0, Math.PI / 2], scale: [2, 3, 4] })
  const c = B.compose({ location: [1, 2, 3], rotation: [Math.PI / 2, 0, 0] })
  vec(B.point(B.multiply(p, c), [1, 2, 3]), [13, 5, 20])
  vec(B.direction(p, [1, 2, 3]), [-6, 2, 12])
  near(B.determinant(p), 24)
  vec(B.quaternion([0, 0, Math.PI]), [0, 0, 1, 0])
})
test("camera local -Z hits the target, including both poles", () => {
  for (const target of [
    [1, 2, 3],
    [-4, -3, 0],
    [0, 0, 1],
    [0, 0, -1],
    [0, 2, 0],
  ]) {
    const matrix = B.compose({ rotation: B.lookAt([0, 0, 0], target) })
    vec(B.direction(matrix, [0, 0, -1]), B.unit(target))
  }
  a.throws(() => B.lookAt([0, 0, 0], [0, 0, 0]), /distinct/)
})
for (const [name, mesh, V, E, F] of [
  ["cube", B.cube(), 8, 12, 6],
  ["plane", B.plane(), 4, 4, 1],
  ["grid", B.grid(3, 4), 12, 17, 6],
  ["cone", B.cone(), 33, 64, 33],
  ["cone with two rings", B.cone(2, 1, 3, 12), 24, 36, 14],
  ["cylinder", B.cylinder(), 64, 96, 34],
  ["uv sphere", B.uvSphere(), 482, 992, 512],
  ["icosphere", B.icoSphere(), 42, 120, 80],
  ["torus", B.torus(), 576, 1152, 576],
]) {
  test(name + " topology and outward winding", () => {
    const stats = B.meshStats(mesh)
    a.deepEqual([stats.vertices, stats.edges, stats.faces], [V, E, F])
    a.equal(stats.closed, !["grid", "plane"].includes(name))
    a.equal(stats.inconsistentEdges, 0)
    a.equal(stats.nonManifoldEdges, 0)
    let signed = 0
    for (const { indices } of B.triangles(mesh)) {
      const [x, y, z] = indices.map((i) => mesh.vertices[i])
      signed += B.dot(x, B.cross(y, z)) / 6
    }
    if (stats.closed) near(signed, stats.volume)
    else a.equal(stats.volume, null)
  })
}
test("box rounds edges without changing outer bounds or duplicating seams", () => {
  for (const r of [0, 0.1, 0.5])
    for (const n of [1, 2, 5]) {
      const m = B.box([1, 1, 2], r, n),
        stats = B.meshStats(m)
      a.equal(stats.closed, true)
      a.deepEqual(stats.bounds, { min: [-0.5, -0.5, -1], max: [0.5, 0.5, 1] })
      a.equal(new Set(m.vertices.map((v) => v.join())).size, m.vertices.length)
      a.ok(stats.volume <= 2 + 1e-9)
    }
})
test("angle-weighted normals are stable on a cube, mirrored geometry retains winding", () => {
  const m = B.cube()
  B.vertexNormals(m).forEach((v, i) => vec(v, B.unit(m.vertices[i])))
  const other = B.transformMesh(m, B.compose({ scale: [2, -3, 4] }))
  near(B.meshStats(other).volume, 192)
  for (const f of other.faces) a.ok(B.dot(B.faceNormal(other.vertices, f), other.vertices[f[0]]) > 0)
})
test("concave extrusion and triangulation work with either winding and preserve attributes", () => {
  const outline = [
    [0, 0],
    [2, 0],
    [2, 2],
    [1, 1],
    [0, 2],
  ]
  for (const p of [outline, outline.slice().reverse()]) {
    const m = B.extrude(p, 3)
    m.materials = m.faces.map((_, i) => "Face " + i)
    m.smooth = m.faces.map((_, i) => !!(i % 2))
    const tri = B.triangulate(m)
    near(B.meshStats(tri).volume, 9)
    a.equal(tri.faces.length, 16)
    a.deepEqual(tri.materials.slice(0, 4), ["Face 0", "Face 0", "Face 0", "Face 1"])
    a.deepEqual(tri.smooth.slice(0, 4), [false, false, false, true])
  }
})
test("extrusion preserves small translated outlines and rejects crossings and contacts", () => {
  const square = [
    [0, 0],
    [0.5, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ]
  for (const points of [square, square.slice().reverse()]) {
    const mesh = B.extrude(
      points.map(([x, y]) => [x + 1e9, y - 1e9]),
      2,
    )
    const stats = B.meshStats(mesh)
    near(stats.area, 10)
    near(stats.volume, 2)
    vec(B.faceNormal(mesh.vertices, mesh.faces[1]), [0, 0, 1])
  }
  for (const outline of [
    [
      [0, 0],
      [4, 0],
      [0, 2],
      [2, 2],
    ],
    [
      [0, 0],
      [2, 0],
      [2, 2],
      [1, 0],
      [0, 2],
    ],
    [
      [0, 0],
      [3, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
    [
      [0, 0],
      [3, 0],
      [3, 3],
      [1, 3],
      [1, 0],
      [2, 0],
      [2, 2],
      [0, 2],
    ],
  ])
    a.throws(() => B.extrude(outline), /intersect/)
})
test("array copies match translated geometry and keep face attributes independent", () => {
  const source = {
    ...B.cube(),
    materials: ["A", "B", "C", "A", "B", "C"],
    smooth: [true, false, true, false, true, false],
  }
  const offset = [4, -3, 2]
  const copies = Array.from({ length: 3 }, (_, i) =>
    B.transformMesh(source, B.compose({ location: B.mul(offset, i) })),
  )
  const result = B.applyModifiers(source, [{ type: "array", offset, count: 3 }])
  a.deepEqual(result, B.joinMeshes(copies))
  copies[0].materials[0] = "Changed"
  copies[0].smooth[0] = false
  result.vertices[0][0] = 42
  a.equal(source.materials[0], "A")
  a.equal(source.smooth[0], true)
  a.equal(copies[1].materials[0], "A")
  a.notEqual(source.vertices[0][0], 42)
})
test("Catmull-Clark cube and boundary weights match analytic positions", () => {
  const cube = B.cube(),
    before = structuredClone(cube)
  const m = B.applyModifiers(cube, [{ type: "subdivide" }])
  a.equal(m.vertices.length, 26)
  a.equal(m.faces.length, 24)
  for (const x of m.vertices[0]) near(Math.abs(x), 5 / 9)
  vec(B.applyModifiers(B.plane(), [{ type: "subdivide" }]).vertices[0], [-0.75, -0.75, 0])
  const simple = B.applyModifiers(cube, [{ type: "subdivide", simple: true, levels: 2 }])
  near(B.meshStats(simple).volume, 8)
  a.deepEqual(cube, before)
})
test("mirror merges seams and solidify closes the open boundary before array", () => {
  const half = B.transformMesh(B.plane(1), B.compose({ location: [0.5, 0, 0] }))
  const out = B.applyModifiers(half, [
    { type: "mirror", axis: "x" },
    { type: "solidify", thickness: 0.5 },
    { type: "array", offset: [3, 0, 0], count: 3 },
    { type: "triangulate" },
  ])
  const stats = B.meshStats(out)
  a.equal(stats.vertices, 36)
  a.equal(stats.closed, true)
  near(stats.volume, 3)
  a.deepEqual(stats.bounds, { min: [-1, -0.5, -0.5], max: [7, 0.5, 0] })
})
test("malformed meshes and excessive tessellation fail before expansion", () => {
  const m = B.cube()
  for (const action of [
    () => B.grid(4096, 4096),
    () => B.uvSphere(0),
    () => B.torus(1, 1),
    () => B.box([1, 1, 1], 2),
    () => B.icoSphere(1, 9),
    () =>
      B.lathe([
        [0, 0],
        [0, 2],
      ]),
    () =>
      B.extrude([
        [0, 0],
        [0, 1],
        [0, 2],
      ]),
    () => B.applyModifiers(m, [{ type: "array", count: 1e10, offset: [1, 0, 0] }]),
    () => B.applyModifiers(m, [{ type: "mirror", axis: "w" }]),
    () => B.applyModifiers(m, [{ type: "foo" }]),
    () => B.validateMesh({ ...m, faces: [[0, 1, 200]] }),
    () => B.validateMesh({ ...m, faces: [[0, 1, 1]] }),
    () => B.validateMesh({ ...m, vertices: [[2, Infinity, 1]] }),
    () => B.validateMesh({ ...m, smooth: [true] }),
    () => B.validateMesh({ ...m, materials: ["bad"] }),
  ])
    a.throws(action, String(action))
})
