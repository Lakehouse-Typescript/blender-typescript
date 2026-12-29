import test from "node:test"
import { strict as assert } from "node:assert"
import { cube, fromIndexedMesh, meshStats, readOBJ, Scene, toIndexedMesh, writeOBJ } from "blender-typescript"

function splitCube() {
  const { positions, indices } = toIndexedMesh(cube())
  const points = new Float32Array(indices.length * 3)
  for (let i = 0; i < indices.length; i++) {
    points.set(positions.subarray(indices[i] * 3, indices[i] * 3 + 3), i * 3)
  }
  return {
    positions: points,
    indices: Uint32Array.from(indices, (_, i) => i),
    faces: Array.from({ length: 6 }, (_, i) => ({ start: 6 * i, count: 6 })),
  }
}

test("CAD patches share position indices and keep sharp edges between surfaces", () => {
  const raw = splitCube()
  const split = fromIndexedMesh(raw)
  assert.equal(split.vertices.length, 36)
  assert.equal(meshStats(split).volume, null)
  assert.equal(split.smoothingGroups, undefined)
  const mesh = fromIndexedMesh(raw, { weld: true, faceGroups: true })
  assert.equal(mesh.vertices.length, 8)
  assert.ok(Math.abs(meshStats(mesh).volume - 8) < 1e-12)
  assert.deepEqual(mesh.smoothingGroups, [1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6])
  const scene = new Scene()
  scene.addMesh("Cube", mesh)
  const obj = readOBJ(writeOBJ(scene))
  assert.deepEqual(obj.smoothingGroups, mesh.smoothingGroups)
  assert.deepEqual(meshStats(obj), meshStats(mesh))
  raw.positions.fill(0)
  raw.indices.fill(0)
  raw.faces[0].count = 0
  assert.ok(Math.abs(meshStats(mesh).volume - 8) < 1e-12)
  assert.equal(mesh.smoothingGroups[0], 1)
})

test("grid size selects which seams to join and preserves the first coordinate", () => {
  const input = splitCube()
  input.positions[0] += 0.0002
  const x = input.positions[0]
  assert.equal(meshStats(fromIndexedMesh(input, { weld: true })).closed, false)
  const mesh = fromIndexedMesh(input, { weld: 0.001 })
  assert.equal(meshStats(mesh).closed, true)
  assert.equal(mesh.vertices[0][0], x)
  for (const weld of [-1, 0, Infinity, NaN]) assert.throws(() => fromIndexedMesh(input, { weld }), /grid/)
  assert.throws(() => fromIndexedMesh(input, { weld: 10 }), /Repeated/)
  input.indices[1] = 100
  assert.throws(() => fromIndexedMesh(input, { weld: true }), /index/)
  input.positions[1] = NaN
  assert.throws(() => fromIndexedMesh(input, { weld: true }), /finite/)
})

test("pre-welded CAD ranges use index offsets and preserve numbering across empty patches", () => {
  const mesh = toIndexedMesh(cube())
  const read = (faces) => fromIndexedMesh({ ...mesh, faces }, { faceGroups: true })
  const grouped = read([
    { start: 0, count: 3 },
    { start: 3, count: 0 },
    { start: 3, count: 33 },
  ])
  assert.deepEqual(grouped.smoothingGroups, [1, ...Array(11).fill(3)])
  assert.ok(Math.abs(meshStats(grouped).volume - 8) < 1e-12)
  for (const faces of [
    undefined,
    [],
    [{ start: 0, count: 3 }],
    [{ start: 1, count: 36 }],
    [{ start: 0, count: 39 }],
    [
      { start: 0, count: 5 },
      { start: 5, count: 31 },
    ],
    [
      { start: 0, count: 9 },
      { start: 6, count: 30 },
    ],
  ])
    assert.throws(() => read(faces), /face range/)
})
