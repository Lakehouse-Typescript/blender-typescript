import test from "node:test"
import { strict as a } from "node:assert"
import { execFileSync, spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { resolve, join } from "node:path"
import { Scene, cube, inspectScene } from "blender-typescript"
import { readScene, saveBlend, readBlend, renderCycles } from "blender-typescript/node"

const cli = resolve("dist/cli.js")
function workspace(t) {
  const cwd = mkdtempSync(join(tmpdir(), "studio space-"))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const s = new Scene({ width: 32, height: 24, end: 5 })
  s.addMesh("Cube", cube(), { location: [0, 0, -3] })
  s.addCamera("Camera")
  writeFileSync(join(cwd, "sample.json"), s.serialize())
  return {
    cwd,
    path: (name) => join(cwd, name),
    run: (...args) => execFileSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8" }),
  }
}
test("CLI inspection, OBJ material sidecar, STL, GLB, JSON and auto-framed mesh rendering", async (t) => {
  const { run, path } = workspace(t)
  a.match(run("--help"), /render/)
  const info = JSON.parse(run("inspect", "sample.json"))
  a.equal(info.objects.length, 2)
  a.equal(info.totals.vertices, 8)
  run("convert", "sample.json", "result/a.obj")
  a.match(readFileSync(path("result/a.obj"), "utf8"), /mtllib a.mtl/)
  a.match(readFileSync(path("result/a.mtl"), "utf8"), /newmtl/)
  run("convert", "result/a.obj", "result/b.stl")
  run("convert", "result/b.stl", "result/c.json", "--fit")
  run("convert", "result/c.json", "result/d.glb")
  a.equal(readFileSync(path("result/d.glb")).toString("utf8", 0, 4), "glTF")
  a.equal(inspectScene(await readScene(path("result/b.stl"))).totals.triangles, 12)
  run("render", "result/b.stl", "out.png", "--width", "40", "--height", "30")
  const png = readFileSync(path("out.png"))
  a.equal(png.readUInt32BE(16), 40)
  a.equal(png.readUInt32BE(20), 30)
})
test("CLI animation ranges include the last frame, support padding and use a positive step", (t) => {
  const { run, path } = workspace(t)
  run("-b", "sample.json", "-s", "1", "-e", "5", "-j", "2", "-o", "anim/image-###", "-a")
  a.deepEqual(readdirSync(path("anim")), ["image-001.png", "image-003.png", "image-005.png"])
  run("render", "sample.json", "nested/frame.png", "--animation", "--start", "2", "--end", "3")
  a.deepEqual(readdirSync(path("nested")), ["frame0002.png", "frame0003.png"])
})
test("CLI reports invalid combinations and preserves the source", (t) => {
  const { cwd, path } = workspace(t)
  const before = readFileSync(path("sample.json"))
  for (const args of [
    ["render", "sample.json", "sample.json"],
    ["convert", "sample.json", "x.bad"],
    ["render", "sample.json", "a.png", "-j", "0", "-a"],
    ["render", "sample.json", "a.png", "--engine", "dummy"],
    ["render", "sample.json", "a.png", "--width", "x"],
    ["convert", "sample.json", "a.glb", "-a"],
    ["render", "sample.json", "a.png", "-a", "-f", "3"],
    ["inspect", "sample.json", "--no-such-flag"],
  ]) {
    const r = spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8" })
    a.equal(r.status, 1, args.join(" "))
    a.match(r.stderr, /blender-ts:/)
  }
  a.deepEqual(readFileSync(path("sample.json")), before)
})
test("Blender is optional and an unavailable executable produces an actionable error", async (t) => {
  const { path } = workspace(t)
  const options = { executable: path("missing") }
  await a.rejects(readBlend("file.blend", options), /BLENDER_BIN/)
  await a.rejects(renderCycles(new Scene(), options), /BLENDER_BIN/)
  await a.rejects(saveBlend(new Scene(), path("file.glb"), options), /blend/)
  await a.rejects(readScene("file.mp4"), /Expected/)
})
test("reading an exported OBJ restores its matching MTL, and tolerates an absent library", async (t) => {
  const { path, run } = workspace(t)
  const s = new Scene()
  s.addMaterial("Ice blue", {
    color: [0.3, 0.5, 1],
    roughness: 0.22,
    metallic: 0.7,
    emission: [0.1, 0.2, 0.3],
  })
  s.addMesh("Cube", cube(), { material: "Ice blue" })
  writeFileSync(path("paint.json"), s.serialize())
  run("convert", "paint.json", "painted shape.obj")
  const obj = path("painted shape.obj")
  a.deepEqual((await readScene(obj)).materials["Ice blue"], s.materials["Ice blue"])
  rmSync(path("painted shape.mtl"))
  a.deepEqual((await readScene(obj)).materials["Ice blue"].color, [0.8, 0.8, 0.8])
})
