import test from "node:test"
import { strict as a } from "node:assert"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { execFileSync } from "node:child_process"
import { gzipSync } from "fflate"
import { meshStats, readBlendMeshes } from "blender-typescript"
import { readScene } from "blender-typescript/node"

// A tiny file with two ID blocks deliberately reusing local DATA addresses.
function triangles({ end = 3, last = 2, missing = false } = {}) {
  const concat = (...xs) => Buffer.concat(xs)
  const u16 = (n) => {
    const b = Buffer.alloc(2)
    b.writeUInt16LE(n)
    return b
  }
  const u32 = (n) => {
    const b = Buffer.alloc(4)
    b.writeUInt32LE(n)
    return b
  }
  const ptr = (n) => concat(u32(n), u32(0))
  const str = (s, len = s.length) => {
    const b = Buffer.alloc(len)
    b.write(s)
    return b
  }
  const strings = (ss) => {
    const raw = Buffer.from(ss.join("\0") + "\0")
    return concat(u32(ss.length), raw, Buffer.alloc((4 - (raw.length % 4)) % 4))
  }
  const types = ["char", "int", "ID", "CustomData", "CustomDataLayer", "Mesh"]
  const names = [
    "name[16]",
    "*layers",
    "totlayer",
    "*data",
    "id",
    "totvert",
    "totpoly",
    "totloop",
    "*poly_offset_indices",
    "vdata",
    "ldata",
    "pdata",
  ]
  const struct = (t, ...fields) =>
    concat(u16(t), u16(fields.length), ...fields.flatMap(([type, name]) => [u16(type), u16(name)]))
  const dna = concat(
    str("SDNANAME"),
    strings(names),
    str("TYPE"),
    strings(types),
    str("TLEN"),
    ...[1, 4, 16, 12, 24, 72].map(u16),
    str("STRC"),
    u32(4),
    struct(2, [0, 0]),
    struct(3, [4, 1], [1, 2]),
    struct(4, [0, 0], [0, 3]),
    struct(5, [2, 4], [1, 5], [1, 6], [1, 7], [1, 8], [3, 9], [3, 10], [3, 11]),
  )
  const block = (code, data, addr = 0, type = 0) =>
    concat(str(code, 4), u32(data.length), ptr(addr), u32(type), u32(1), data)
  const data = (id, bytes) => block("DATA", bytes, id)
  const mesh = (name, width) =>
    concat(
      block(
        "ME",
        concat(
          str("ME" + name, 16),
          u32(3),
          u32(1),
          u32(3),
          ptr(4),
          ptr(1),
          u32(1),
          ptr(2),
          u32(1),
          ptr(3),
          u32(1),
        ),
        30 + width,
        3,
      ),
      data(1, concat(str("position", 16), ptr(missing ? 100 : 5))),
      data(2, concat(str(".corner_vert", 16), ptr(6))),
      data(3, concat(str("sharp_face", 16), ptr(7))),
      data(4, concat(u32(0), u32(end))),
      data(5, Buffer.from(new Float32Array([0, 0, 0, width, 0, 0, 0, 1, 0]).buffer)),
      data(6, concat(u32(0), u32(1), u32(last))),
      data(7, Buffer.of(1)),
    )
  return concat(
    str("BLENDER-v405"),
    mesh("Small", 1),
    mesh("Large", 3),
    block("DNA1", dna),
    block("ENDB", Buffer.alloc(0)),
  )
}
test("mesh data addresses are scoped to each Blender ID", () => {
  for (const data of [triangles(), gzipSync(triangles())]) {
    const all = readBlendMeshes(data)
    a.equal(all.size, 2)
    a.equal(meshStats(all.get("Small")).area, 0.5)
    a.equal(meshStats(all.get("Large")).area, 1.5)
    a.deepEqual(all.get("Large").smooth, [false])
    a.deepEqual([...readBlendMeshes(data, { name: "Large" }).keys()], ["Large"])
  }
})
test("native extraction detects broken references, ranges, and unknown mesh names", () => {
  a.throws(() => readBlendMeshes(triangles({ missing: true })), /position/)
  a.throws(() => readBlendMeshes(triangles({ end: 100 })), /offset/)
  a.throws(() => readBlendMeshes(triangles({ last: 10 })), /index/)
  a.throws(() => readBlendMeshes(triangles(), { name: "Other" }), /Unknown/)
})
test("CLI lists and reads local mesh geometry with the Blender executable absent", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "blend-mesh-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, "triangles.blend")
  writeFileSync(path, triangles())
  const run = (args) =>
    JSON.parse(
      execFileSync(process.execPath, ["dist/cli.js", ...args], {
        encoding: "utf8",
        env: { ...process.env, BLENDER_BIN: join(dir, "missing") },
      }),
    )
  a.equal(run(["list", path]).dataBlocks.length, 2)
  a.equal(run(["inspect", path, "--mesh", "Large"]).objects[0].geometry.area, 1.5)
  a.equal((await readScene(path, { mesh: "Small" })).objects.length, 1)
  await a.rejects(readScene("scene.obj", { mesh: "Triangle" }), /blend/)
})
