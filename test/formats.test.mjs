import test from "node:test"
import { strict as a } from "node:assert"
import { gzipSync } from "fflate"
import validator from "gltf-validator"
import * as B from "blender-typescript"

function project() {
  const s = new B.Scene({ start: 10, end: 30, fps: 20 })
  s.addMaterial("blue", { color: [0, 0, 1], emission: [0, 0.25, 2] })
  const m = B.cube()
  m.materials = ["blue", "", "blue", "", "", ""]
  s.addMesh("Two finishes", m, { parent: "Rig", scale: [-1, 1, 1] })
  s.addEmpty("Rig", { location: [1, 0, 0] })
  s.addMesh("Hidden", B.uvSphere(), { hidden: true })
  s.addLight("Sun", { kind: "sun" })
  s.addCamera("Camera", { location: [0, 0, 8] })
  s.keyframe("Rig", "rotation", 10, [0, 0, 0]).keyframe("Rig", "rotation", 30, [0, 0, 2 * Math.PI])
  s.keyframe("Rig", "location", 10, [1, 0, 0], "constant").keyframe("Rig", "location", 20, [2, 0, 0])
  return s
}
test("OBJ supports face attributes, slash references, line continuations and relative indices", () => {
  const mesh = B.readOBJ(
    [
      "# tri",
      "v 0 0 0",
      "v 1 0 0",
      "v 0 1 0",
      "usemtl Red paint",
      "s 1",
      "f -3/1 -2//1 \\",
      " -1 # end",
    ].join("\n"),
  )
  a.deepEqual(mesh.faces, [[0, 1, 2]])
  a.deepEqual(mesh.smooth, [true])
  a.deepEqual(mesh.materials, ["Red paint"])
  a.throws(() => B.readOBJ("v 0 0 0\nf 0 1 1"))
  a.throws(() => B.readOBJ("v 0 0 0\nf 1 2 3"))
  a.throws(() => B.readOBJ("v x 0 0"))
  a.throws(() => B.readOBJ("f 1"))
})
test("OBJ surface groups survive modifiers, scene JSON, OBJ export and GLB normal splitting", async () => {
  const source = [
    "v 0 0 0",
    "v 1 0 0",
    "v 1 1 0",
    "v 0 1 0",
    "v 1 0 1",
    "v 0 0 1",
    "s 7",
    "f 1 2 3 4",
    "s 19",
    "f 2 1 6 5",
    "s off",
    "f 1 4 6",
  ].join("\n")
  const mesh = B.readOBJ(source)
  a.deepEqual(mesh.smooth, [true, true, false])
  a.deepEqual(mesh.smoothingGroups, [7, 19, 0])
  const scene = new B.Scene()
  scene.addMesh("Corner", mesh, { modifiers: [{ type: "triangulate" }] })
  const restored = B.Scene.fromJSON(scene.serialize())
  const copy = B.readOBJ(B.writeOBJ(restored))
  a.deepEqual(copy.smoothingGroups, [7, 7, 19, 19, 0])
  a.deepEqual(copy.faces, B.triangulate(mesh).faces)
  const joined = B.joinMeshes([B.plane(), mesh])
  a.deepEqual(joined.smoothingGroups, [0, 7, 19, 0])
  const glb = B.writeGLB(restored)
  a.deepEqual((await validator.validateBytes(glb)).issues.messages, [])
  const { doc } = parseGLB(glb)
  const { NORMAL } = doc.meshes[0].primitives[0].attributes
  a.equal(doc.accessors[NORMAL].count, 11)
  const hit = () => B.raycast(scene, [0.5, 0.05, 1], [0, 0, -1]).normal
  a.deepEqual(hit(), [0, 0, 1])
  mesh.smoothingGroups[1] = 7
  a.ok(hit()[1] > 0.5)
  a.throws(() => B.validateMesh({ ...mesh, smoothingGroups: [1] }), /smoothing group/)
  a.throws(() => B.readOBJ(source.replace("s 19", "s -1")), /smoothing group/)
})
test("OBJ and MTL export world geometry with object-relative indices rebased", () => {
  const s = project()
  s.addMesh("Box", B.cube(), { location: [5, 0, 0] })
  const obj = B.writeOBJ(s, 20, "model.mtl")
  a.match(obj, /mtllib model.mtl/)
  a.match(obj, /usemtl blue/)
  a.doesNotMatch(obj, /Hidden/)
  const stats = B.meshStats(B.readOBJ(obj))
  a.equal(stats.vertices, 16)
  a.equal(stats.closed, true)
  ;[...stats.bounds.min, ...stats.bounds.max].forEach((v, i) =>
    a.ok(Math.abs(v - [1, -1, -1, 6, 1, 1][i]) < 1e-12),
  )
  a.match(B.writeMTL(s), /newmtl blue\nKd 0 0 1\nKe 0 0.25 2/)
})
test("binary STL uses the exact view offset and welds identical positions", () => {
  const bytes = B.writeSTL(project(), 15)
  a.equal(bytes.length, 84 + 50 * 12)
  const padded = new Uint8Array(bytes.length + 12)
  padded.set(bytes, 6)
  const mesh = B.readSTL(padded.subarray(6, -6))
  a.equal(mesh.vertices.length, 8)
  a.equal(mesh.faces.length, 12)
  a.ok(Math.abs(B.meshStats(mesh).volume - 8) < 1e-5)
  a.throws(() => B.readSTL(bytes.slice(0, -5)), /truncated/)
})
test("ASCII STL reads facets and rejects partial input", () => {
  const stl =
    "solid sample\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid sample"
  a.equal(B.meshStats(B.readSTL(stl)).area, 0.5)
  a.throws(() => B.readSTL(stl.replace("vertex 1 0 0", "")))
  a.throws(() => B.readSTL(stl.replace("endfacet", "")))
})
function parseGLB(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  a.equal(v.getUint32(0, true), 0x46546c67)
  a.equal(v.getUint32(8, true), bytes.length)
  const end = 20 + v.getUint32(12, true)
  return { doc: JSON.parse(new TextDecoder().decode(bytes.slice(20, end))), base: end + 8 }
}
test("smooth faces that meet only at a vertex keep distinct GLB normals and ray hits", async () => {
  const scene = new B.Scene()
  scene.addMesh("Corner", {
    vertices: [
      [0, 0, 0],
      [1, 0, 0],
      [0, 1, 0],
      [0, -1, 0],
      [0, 0, -1],
    ],
    faces: [
      [0, 1, 2],
      [0, 3, 4],
    ],
    smooth: true,
  })
  const bytes = B.writeGLB(scene)
  a.deepEqual((await validator.validateBytes(bytes)).issues.messages, [])
  const { doc, base } = parseGLB(bytes)
  const { NORMAL } = doc.meshes[0].primitives[0].attributes
  const accessor = doc.accessors[NORMAL]
  const normals = new Float32Array(
    bytes.buffer,
    base + doc.bufferViews[accessor.bufferView].byteOffset,
    accessor.count * 3,
  )
  a.equal(accessor.count, 6)
  a.deepEqual([...normals.slice(0, 3)], [0, 0, 1])
  a.deepEqual([...normals.slice(9, 12)], [1, 0, 0])
  a.deepEqual(B.raycast(scene, [0.1, 0.1, 1], [0, 0, -1]).normal, [0, 0, 1])
  a.deepEqual(B.raycast(scene, [1, -0.1, -0.1], [-1, 0, 0]).normal, [1, 0, 0])
})
test("Khronos validates animated and static GLB. Euler full turns survive quaternion conversion", async () => {
  const bytes = B.writeGLB(project())
  for (const glb of [bytes, B.writeGLB(project(), { frame: 20 })]) {
    const result = await validator.validateBytes(glb)
    a.deepEqual(result.issues.messages, [])
  }
  const { doc, base } = parseGLB(bytes)
  a.deepEqual(doc.nodes[2].children, [1])
  a.ok(!doc.nodes.some((n) => n.name === "Hidden"))
  a.equal(doc.meshes[0].primitives.length, 2)
  const anim = doc.animations[0]
  a.equal(anim.samplers[0].interpolation, "STEP")
  const sampler = anim.samplers[1],
    time = doc.accessors[sampler.input]
  a.deepEqual([time.min, time.max], [[0], [1]])
  const accessor = doc.accessors[sampler.output],
    view = doc.bufferViews[accessor.bufferView]
  const quats = new Float32Array(bytes.buffer, base + view.byteOffset, accessor.count * 4)
  a.ok(Math.abs(quats[Math.floor(accessor.count / 2) * 4 + 2] - 1) < 1e-5)
  a.equal(parseGLB(B.writeGLB(project(), { frame: 20 })).doc.animations, undefined)
})
test("GLB selection keeps animated ancestors as transforms and includes visible descendants once", async () => {
  const s = new B.Scene({ end: 11 })
  s.addMesh("Badge", B.cube(), { parent: "Grip", location: [0, 2, 0] })
  s.addMesh("Grip", B.cube(), { parent: "Arm", scale: [1, 2, 1] })
  s.addMesh("Tool", B.cube(), { parent: "Arm" })
  s.addMesh("Arm", B.cube(), { parent: "Key" })
  s.addLight("Key", { kind: "point", parent: "Camera" })
  s.addCamera("Camera")
  s.keyframe("Arm", "location", 1, [3, 0, 0]).keyframe("Arm", "location", 11, [7, 0, 0])
  const before = s.serialize()
  const selection = ["Grip", "Badge", "Grip"]
  const bytes = B.writeGLB(s, { selection })
  a.deepEqual(bytes, B.writeGLB(s, { selection: ["Grip"] }))
  a.deepEqual((await validator.validateBytes(bytes)).issues.messages, [])
  const { doc } = parseGLB(bytes)
  a.deepEqual(
    doc.nodes.map((n) => n.name),
    ["Z up", "Badge", "Grip", "Arm", "Key", "Camera"],
  )
  a.deepEqual(
    doc.nodes.map((n) => n.children),
    [[5], undefined, [1], [2], [3], [4]],
  )
  a.deepEqual(
    doc.meshes.map((m) => m.name),
    ["Badge", "Grip"],
  )
  a.equal(doc.cameras, undefined)
  a.equal(doc.extensions, undefined)
  a.deepEqual(doc.animations[0].channels[0].target, { node: 3, path: "translation" })
  const pose = B.writeGLB(s, { selection, frame: 6 })
  a.deepEqual((await validator.validateBytes(pose)).issues.messages, [])
  const snapshot = parseGLB(pose).doc
  a.deepEqual(snapshot.nodes[3].translation, [5, 0, 0])
  a.deepEqual(snapshot.nodes[2].scale, [1, 2, 1])
  a.deepEqual(snapshot.nodes[1].translation, [0, 2, 0])
  a.equal(snapshot.animations, undefined)
  a.equal(s.serialize(), before)
})
test("GLB selection follows hidden parents, rejects typos and preserves default export order", () => {
  const s = project()
  s.addMesh("Visible child", B.cube(), { parent: "Hidden" })
  const { doc } = parseGLB(B.writeGLB(s, { selection: ["Hidden"] }))
  a.deepEqual(
    doc.nodes.map((n) => n.name),
    ["Z up", "Hidden", "Visible child"],
  )
  a.equal(doc.nodes[1].mesh, undefined)
  a.equal(doc.nodes[2].mesh, 0)
  const selection = s.objects.map((o) => o.name).reverse()
  a.deepEqual(B.writeGLB(s, { selection }), B.writeGLB(s))
  a.throws(() => B.writeGLB(s, { selection: ["Rig", "Rgi"] }), /Unknown object Rgi/)
  for (const bad of [[], "Rig", null]) a.throws(() => B.writeGLB(s, { selection: bad }), /selection/)
})
// Minimal synthetic DNA keeps the binary layout cases independent of a Blender installation.
function fixture(modern, le, ptr) {
  const u32 = (n) => {
    const b = Buffer.alloc(4)
    b[le ? "writeUInt32LE" : "writeUInt32BE"](n)
    return b
  }
  const u16 = (n) => {
    const b = Buffer.alloc(2)
    b[le ? "writeUInt16LE" : "writeUInt16BE"](n)
    return b
  }
  const str = (s) => Buffer.from(s)
  const pad = (b) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)])
  const dna = Buffer.concat([
    str("SDNANAME"),
    u32(2),
    pad(str("*next\0name[66]\0")),
    str("TYPE"),
    u32(2),
    pad(str("char\0ID\0")),
    str("TLEN"),
    u16(1),
    u16(ptr + 66),
    str("STRC"),
    u32(1),
    u16(1),
    u16(2),
    u16(1),
    u16(0),
    u16(0),
    u16(1),
  ])
  const block = (code, data) =>
    Buffer.concat([
      str(code),
      ...(modern
        ? [u32(0), Buffer.alloc(8), u32(data.length), u32(0), u32(1), u32(0)]
        : [u32(data.length), Buffer.alloc(ptr), u32(0), u32(1)]),
      data,
    ])
  const id = Buffer.alloc(ptr + 66)
  id.write("OBLamp", ptr)
  return Buffer.concat([
    str(modern ? "BLENDER17-01v0500" : "BLENDER" + (ptr === 4 ? "_" : "-") + (le ? "v" : "V") + "405"),
    block("REND", Buffer.concat([u32(1), u32(32), str("Room")])),
    block("OB\0\0", id),
    block("DNA1", dna),
    block("ENDB", Buffer.alloc(0)),
  ])
}
test("native .blend inspection decodes legacy, extended, gzip and big-endian headers via SDNA", () => {
  for (const [modern, little, ptr] of [
    [false, false, 4],
    [false, true, 8],
    [true, true, 8],
  ]) {
    const data = fixture(modern, little, ptr)
    for (const bytes of [data, gzipSync(data)]) {
      const info = B.inspectBlend(bytes)
      a.equal(info.pointerSize, ptr)
      a.equal(info.version, modern ? "5.0" : "4.5")
      a.deepEqual(info.dataBlocks, [{ code: "OB", type: "ID", name: "Lamp" }])
      a.deepEqual(info.scenes, [{ start: 1, end: 32, name: "Room" }])
    }
    a.throws(() => B.inspectBlend(data.subarray(0, -6)))
    a.throws(() => B.inspectBlend(data, 7))
    a.throws(() => B.inspectBlend(gzipSync(data), 7))
  }
  a.throws(() => B.inspectBlend(new Uint8Array(16)))
})
test("MTL round-trips named colors, emission, metallic and roughness", () => {
  const scene = project()
  scene.materials.blue.metallic = 0.4
  scene.materials.blue.roughness = 0.25
  const palette = B.readMTL(B.writeMTL(scene))
  a.deepEqual(palette.blue, scene.materials.blue)
  a.deepEqual(B.readMTL("newmtl Paint 2\nKd 0.5 0.2 1 # color\n")["Paint 2"].color, [0.5, 0.2, 1])
  for (const value of ["newmtl", "newmtl A\nKd 1 2", "newmtl B\nPr -1", "newmtl C\nKe NaN 0 0"])
    a.throws(() => B.readMTL(value))
})
