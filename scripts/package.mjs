import { strict as assert } from "node:assert"
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { runInNewContext } from "node:vm"
import { buildSync } from "esbuild"

const cwd = mkdtempSync(join(tmpdir(), "blender-typescript-consumer-"))
const run = (bin, args) =>
  execFileSync(bin, args, { cwd, encoding: "utf8", env: { ...process.env, BLENDER_BIN: "missing-blender" } })
try {
  const [tar] = JSON.parse(
    execFileSync("npm", ["pack", "--silent", "--json", "--pack-destination", cwd], { encoding: "utf8" }),
  )
  const files = tar.files.map((f) => f.path)
  for (const path of [
    "dist/index.js",
    "dist/index.d.ts",
    "dist/node.js",
    "dist/node.d.ts",
    "dist/bridge.py",
    "dist/cli.js",
    "examples/robot.mjs",
    "examples/studio.mjs",
    "README.md",
    "GUIDE.md",
    "FEATURES.md",
    "LICENSE",
  ])
    assert.ok(files.includes(path), path)
  assert.ok(files.every((f) => !/^(src|build|scripts|test|node_modules)\//.test(f)))
  writeFileSync(join(cwd, "package.json"), JSON.stringify({ private: true, type: "module" }))
  run("npm", [
    "install",
    "--ignore-scripts",
    "--prefer-offline",
    "--no-audit",
    "--no-fund",
    join(cwd, tar.filename),
  ])
  writeFileSync(join(cwd, "consumer.ts"), readFileSync("test/api.ts"))
  run(resolve("node_modules/.bin/tsc"), [
    "--strict",
    "--noEmit",
    "--module",
    "nodenext",
    "--target",
    "es2022",
    "consumer.ts",
  ])
  const bin = (name) => join(cwd, "node_modules/.bin", name)
  const consumer = `
 import {Scene,frameScene,cube,renderPNG,writeGLB} from "blender-typescript"
 import {readScene} from "blender-typescript/node"
 import {writeFile} from "node:fs/promises"
 const s=new Scene({width:40,height:32})
 s.addMesh("Box",cube())
 frameScene(s)
 await writeFile("box.json",s.serialize())
 const obj=await readScene("box.json")
 console.log(renderPNG(obj).length>64,writeGLB(obj).length>100)
 `
  assert.equal(run(process.execPath, ["--input-type=module", "-e", consumer]).trim(), "true true")
  const report = JSON.parse(run(bin("blender-ts"), ["inspect", "box.json"]))
  assert.equal(report.totals.triangles, 12)
  run(bin("blender-typescript"), ["render", "box.json", "box.png"])
  assert.equal(readFileSync(join(cwd, "box.png")).readUInt32BE(16), 40)
  const bundle = buildSync({
    absWorkingDir: cwd,
    entryPoints: ["blender-typescript"],
    platform: "browser",
    format: "iife",
    globalName: "Studio",
    bundle: true,
    write: false,
  })
  const result = runInNewContext(
    bundle.outputFiles[0].text +
      `
 const scene=new Studio.Scene({width:32,height:32})
 scene.addMesh("Sphere",Studio.uvSphere(1,16,8))
 Studio.frameScene(scene)
 const image=Studio.renderPNG(scene)
 const glb=Studio.writeGLB(scene)
 JSON.stringify([image[0],image[1],glb[0],glb[1],Studio.inspectScene(scene).totals.faces])`,
    { TextEncoder, TextDecoder },
  )
  assert.deepEqual(JSON.parse(result), [137, 80, 103, 108, 128])
  console.log(
    "Installed",
    tar.filename,
    "(" + tar.size + " bytes). Verified types, both CLI names, Node and an isolated browser bundle.",
  )
} finally {
  rmSync(cwd, { recursive: true, force: true })
}
