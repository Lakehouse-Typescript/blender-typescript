import { execFileSync } from "node:child_process"
import { strict as a } from "node:assert"
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import * as B from "blender-typescript"
import { blenderExecutable, readBlend, saveBlend, renderCycles } from "blender-typescript/node"

const cases = [
  ["plane", {}, B.plane()],
  ["cube", {}, B.cube()],
  ["cube", { size: 3.75 }, B.cube(3.75)],
  ["cone", {}, B.cone()],
  ["cone", { vertices: 17, radius1: 2, radius2: 0.5, depth: 4 }, B.cone(2, 0.5, 4, 17)],
  ["cylinder", {}, B.cylinder()],
  ["cylinder", { vertices: 14, radius: 2.5, depth: 1 }, B.cylinder(2.5, 1, 14)],
  ["uv_sphere", {}, B.uvSphere()],
  ["uv_sphere", { segments: 19, ring_count: 9, radius: 1.8 }, B.uvSphere(1.8, 19, 9)],
  ["ico_sphere", { subdivisions: 1 }, B.icoSphere(1, 1)],
  ["ico_sphere", {}, B.icoSphere()],
  ["ico_sphere", { subdivisions: 3, radius: 3 }, B.icoSphere(3, 3)],
  ["torus", {}, B.torus()],
  [
    "torus",
    { major_segments: 17, minor_segments: 8, major_radius: 2, minor_radius: 0.5 },
    B.torus(2, 0.5, 17, 8),
  ],
]
const root = mkdtempSync(join(tmpdir(), "blender-parity-"))
const path = (file) => join(root, file)
const frames = [1, 2.5, 4, 5, 8.25, 10, 13, 19.5, 25]
const names = ["Rig", "Orbit", "Pointer", "Camera", "Marker"]
const s = new B.Scene({ width: 160, height: 96, fps: 24, end: 25 })
s.addMaterial("Green", { color: B.rgb("#459978"), roughness: 0.25, metallic: 0.5, emission: [0, 0.1, 0.05] })
s.addEmpty("Rig", { location: [0.1, -0.25, 0.1], rotation: [0.4, 0.03, 0.9] })
s.addEmpty("Orbit", { parent: "Rig", location: [0.25, 0.75, 0.1] })
s.addMesh("Pointer", B.box([0.5, 0.25, 0.25]), {
  location: [0.8, 0, 0.1],
  parent: "Orbit",
  material: "Green",
  modifiers: [{ type: "subdivide", levels: 1 }],
})
s.addMesh(
  "Marker",
  { ...B.cube(0.2), smooth: true, smoothingGroups: [1, 1, 2, 2, 3, 3] },
  { location: [0, 0, 1] },
)
s.addLight("Lamp", { kind: "point", location: [0, 0, 4], energy: 450 })
const eye = [3, -5, 3]
s.addCamera("Camera", { location: eye, rotation: B.lookAt(eye, [0, 0, 0]), lens: 40 })
s.keyframe("Rig", "location", 1, [0.1, -0.25, 0.1]).keyframe("Rig", "location", 25, [-0.2, 0.5, 0.8])
s.keyframe("Orbit", "rotation", 1, [0, 0, 0]).keyframe("Orbit", "rotation", 25, [0, 0, 2 * Math.PI])
s.keyframe("Marker", "scale", 1, [1, 1, 1], "constant").keyframe("Marker", "scale", 5, [1.5, 2, 3])
s.keyframe("Marker", "location", 1, [0, 0, 1], "constant").keyframe("Marker", "location", 5, [0, 0.2, 1])
let n = 0,
  worst = 0
function near(label, x, y, eps = 1e-5) {
  const e = Math.abs(x - y) / (1 + Math.abs(y))
  a.ok(e < eps, label + " expected " + y + " but got " + x + " (scaled difference " + e + ")")
  worst = Math.max(worst, e)
  n++
}
try {
  const blend = path("project.blend")
  writeFileSync(
    path("cases.json"),
    JSON.stringify({ frames, names, primitives: cases.map(([k, o]) => [k, o]) }),
  )
  writeFileSync(path("project.glb"), B.writeGLB(s))
  await saveBlend(s, blend)
  execFileSync(
    blenderExecutable(),
    [
      "--background",
      "--factory-startup",
      "--disable-autoexec",
      "--threads",
      "2",
      "--python-exit-code",
      "1",
      "--python",
      resolve("scripts/reference.py"),
      "--",
      root,
    ],
    { stdio: ["ignore", "pipe", "inherit"] },
  )
  const ref = JSON.parse(readFileSync(path("reference.json")))
  for (const [i, [name, , mesh]] of cases.entries()) {
    const m = B.meshStats(mesh),
      expected = ref.primitives[i]
    for (const key of ["vertices", "edges", "faces", "triangles"])
      a.equal(m[key], expected[key], name + " " + key)
    near(name + " area", m.area, expected.area, 3e-5)
    near(name + " volume", m.volume ?? 0, expected.volume, 3e-5)
  }
  const cylinder = B.cylinder(),
    mixed = new B.Scene()
  cylinder.smooth = cylinder.faces.map((f) => f.length === 4)
  mixed.addMesh("Cylinder", cylinder)
  const wall = B.raycast(mixed, [2, 0, 0.99], [-1, 0, 0])
  const cap = B.raycast(mixed, [0.99, 0, 2], [0, 0, -1])
  for (const [name, hit] of Object.entries({ wall, cap }))
    hit.normal.forEach((x, j) => near("cylinder " + name, x, ref.cylinderNormals[name][j]))
  for (const [i, f] of frames.entries()) {
    const evaluated = s.evaluate(f)
    for (const name of names) {
      const obj = evaluated.objects.find((o) => o.object.name === name)
      obj.matrix.forEach((v, j) => near("blend " + f + " " + name + " " + j, v, ref.blend[i][name][j]))
      B.origin(obj.matrix).forEach((v, j) =>
        near("glb " + f + " " + name + " " + j, v, ref.glb[i][name][j], 5e-5),
      )
    }
    const { matrix, object } = evaluated.camera
    const v = B.sub([1, 0, 0], B.origin(matrix))
    const [x, y, z] = [0, 4, 8].map((k) => B.dot(matrix.slice(k, k + 3), v))
    const span = B.cameraSpan(object, s.width / s.height)
    const actual = [0.5 - x / (z * span.width), 0.5 - y / (z * span.height), -z]
    actual.forEach((v, j) => near("camera " + j, v, ref.blend[i].view[j]))
  }
  const raw = B.inspectBlend(readFileSync(blend))
  const compressed = B.inspectBlend(readFileSync(path("compressed.blend")))
  a.equal(compressed.compression, "zstd")
  for (const info of [raw, compressed]) {
    a.deepEqual(info.scenes, [{ name: "Scene", start: 1, end: 25 }])
    a.deepEqual(
      info.dataBlocks
        .filter((b) => b.code === "OB")
        .map((b) => b.name)
        .sort(),
      s.objects.map((o) => o.name).sort(),
    )
  }
  for (const file of [blend, path("compressed.blend")]) {
    const meshes = B.readBlendMeshes(readFileSync(file))
    a.deepEqual([...meshes.keys()].sort(), ["Marker", "Pointer"])
    const local = B.prepare(s).objects.find((o) => o.name === "Pointer").mesh
    const extracted = meshes.get("Pointer")
    a.deepEqual(extracted.faces, local.faces)
    extracted.vertices.forEach((v, i) => v.forEach((x, k) => near("raw vertex", x, local.vertices[i][k])))
    a.throws(() => B.readBlendMeshes(readFileSync(file), { name: "Absent" }), /Unknown/)
  }
  const imported = await readBlend(path("compressed.blend"), { frame: 8.25 })
  const marker = imported.object("Marker").mesh
  a.ok(marker.smooth.every(Boolean))
  a.equal(new Set(marker.smoothingGroups).size, 6)
  const expected = s.evaluate(8.25).objects.find((o) => o.object.name === "Pointer")
  const other = imported.evaluate().objects.find((o) => o.object.name === "Pointer")
  a.equal(other.mesh.faces.length, 24)
  other.mesh.vertices.forEach((p, i) =>
    p.forEach((x, j) => near("imported mesh " + i, x, expected.mesh.vertices[i][j])),
  )
  near("roughness", imported.materials.Green.roughness, 0.25)
  const bytes = await renderCycles(blend, {
    width: 64,
    height: 48,
    frame: 5,
    samples: 2,
    denoise: false,
    threads: 2,
  })
  const png = new DataView(bytes.buffer, bytes.byteOffset)
  a.equal(png.getUint32(0), 0x89504e47)
  a.equal(png.getUint32(16), 64)
  a.equal(png.getUint32(20), 48)
  console.log(
    "Blender",
    ref.version,
    "verified",
    cases.length,
    "primitives,",
    frames.length,
    "frames,",
    n,
    "numeric comparisons. Largest scaled difference",
    worst.toExponential(3),
  )
  console.log("Verified native block inspection, compressed snapshots, GLB import, and a Cycles render.")
} finally {
  rmSync(root, { recursive: true, force: true })
}
