#!/usr/bin/env node
import { createRequire } from "node:module"
import { mkdir, writeFile, readFile } from "node:fs/promises"
import { basename, dirname, extname, resolve } from "node:path"
import { parseArgs } from "node:util"
import { inspectBlend } from "./blend.js"
import { writeGLB } from "./glb.js"
import { writeMTL, writeOBJ, writeSTL } from "./formats.js"
import { frameScene, inspectScene } from "./inspect.js"
import { finite, integer } from "./math.js"
import { readScene, renderCycles, saveBlend } from "./node.js"
import { renderPNG, type RenderOptions } from "./render.js"
import type { Scene } from "./scene.js"

const invokedName = process.argv[1]?.split(/[\\/]/).pop()
const cliName = invokedName === "blender-typescript" ? invokedName : "blender-ts"

const usage = `${cliName}: model exchange and rendering

Usage:
  ${cliName} list project.blend
  ${cliName} inspect INPUT [--frame N]
  ${cliName} convert INPUT OUTPUT [--frame N]
  ${cliName} render INPUT OUTPUT.png [--frame N]

Example:
  ${cliName} -b project.blend -o frame-####.png -s 1 -e 24 -j 2 -a

Read .json, .obj, .stl and .blend. Convert to .json, .obj + .mtl, .stl, .glb or .blend.
Use --frame for a static GLB. Animated GLB is the default.

  -b, --background FILE   Render a scene
  -o, --output PATH       Destination or numbered template
  -f, --frame N           Frame or subframe
  -a, --animation         Render the inclusive frame range
  -s, --start N           First frame
  -e, --end N             Last frame
  -j, --step N            Frame step
  -E, --engine NAME       native or cycles
      --width W           Override width
      --height H          Override height
      --samples N         Samples per pixel
      --transparent       Use a transparent background
      --pass NAME         Native beauty, normal or depth
      --occlusion N       Native shadow radius
      --bounces N         Native reflection bounces
      --exposure N        Native exposure in stops
      --mesh NAME         Extract a local .blend mesh in TypeScript
      --fit               Frame visible geometry and light unlit models
      --blender FILE      Blender executable (also BLENDER_BIN)
  -h, --help              Show this help
      --version           Print the installed version`

async function convert(scene: Scene, path: string, frame?: number, executable?: string) {
  const ext = extname(path).toLowerCase()
  switch (ext) {
    case ".json":
      return writeFile(path, scene.serialize() + "\n")
    case ".blend":
      return saveBlend(scene, path, { executable, frame })
    case ".obj": {
      const mtl = path.slice(0, -4) + ".mtl",
        obj = writeOBJ(scene, frame, basename(mtl))
      await writeFile(mtl, writeMTL(scene))
      return writeFile(path, obj)
    }
    case ".stl":
      return writeFile(path, writeSTL(scene, frame))
    case ".glb":
      return writeFile(path, writeGLB(scene, { frame }))
    default:
      throw new Error("Expected .json, .blend, .obj, .stl or .glb output")
  }
}
async function main() {
  if (process.argv.length === 3 && process.argv[2] === "--version") {
    const { version } = createRequire(import.meta.url)("../package.json") as { version: string }
    console.log(version)
    return
  }
  const { values: v, positionals: p } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      background: { type: "string", short: "b" },
      output: { type: "string", short: "o" },
      frame: { type: "string", short: "f" },
      animation: { type: "boolean", short: "a" },
      start: { type: "string", short: "s" },
      end: { type: "string", short: "e" },
      step: { type: "string", short: "j" },
      engine: { type: "string", short: "E" },
      width: { type: "string" },
      height: { type: "string" },
      samples: { type: "string" },
      transparent: { type: "boolean" },
      fit: { type: "boolean" },
      mesh: { type: "string" },
      occlusion: { type: "string" },
      bounces: { type: "string" },
      exposure: { type: "string" },
      pass: { type: "string" },
      blender: { type: "string" },
    },
  })
  if (v.help || (!p.length && !v.background)) {
    console.log(usage)
    return
  }
  const [cmd, input, output, ...extra] = v.background
    ? ["render", v.background, v.output, ...p]
    : [p[0], p[1], v.output ?? p[2], ...p.slice(v.output ? 2 : 3)]
  if (cmd === "list" && input && !output && !extra.length) {
    console.log(JSON.stringify(inspectBlend(await readFile(input)), null, 2))
    return
  }
  if (
    !cmd ||
    !["inspect", "convert", "render"].includes(cmd) ||
    !input ||
    extra.length ||
    (cmd === "inspect") !== !output
  )
    throw new Error("Expected a command and file paths. See --help")
  if (output && resolve(output) === resolve(input)) throw new Error("Choose a different output path")
  const number = (s: string | undefined, name: string) =>
    s === undefined ? undefined : finite(s.trim() ? Number(s) : NaN, name)
  const frame = number(v.frame, "frame"),
    executable = v.blender
  if (v.animation && frame !== undefined) throw new Error("Choose a single frame or an animation")
  if (!v.animation && (v.start || v.end || v.step)) throw new Error("Use --animation with frame ranges")
  if (
    cmd !== "render" &&
    (v.animation ||
      v.engine ||
      v.width ||
      v.height ||
      v.samples ||
      v.transparent ||
      v.pass ||
      v.occlusion ||
      v.bounces ||
      v.exposure)
  )
    throw new Error("Rendering options require the render command")
  const blend = extname(input).toLowerCase() === ".blend" && v.mesh === undefined
  const engine = v.engine?.toLowerCase() ?? (blend ? "cycles" : "native")
  if (!["native", "cycles"].includes(engine)) throw new Error("Expected native or cycles engine")
  const scene =
    cmd === "render" && blend && engine === "cycles" && !v.animation && !v.fit
      ? undefined
      : await readScene(input, { frame, executable, mesh: v.mesh })
  if (cmd === "inspect") {
    console.log(JSON.stringify(inspectScene(scene!, frame), null, 2))
    return
  }
  if (!output) throw new Error("Expected a destination")
  await mkdir(dirname(output), { recursive: true })
  if (cmd === "convert") {
    if (v.fit) frameScene(scene!, frame)
    return convert(scene!, output, frame, executable)
  }
  if (engine === "cycles" && (v.pass || v.occlusion || v.bounces || v.exposure))
    throw new Error("Native rendering options require --engine native")
  const width = number(v.width, "width"),
    height = number(v.height, "height"),
    samples = number(v.samples, "samples")
  const opts = { width, height, samples, transparent: v.transparent }
  const first = v.animation ? integer(number(v.start, "start") ?? scene!.start, "start", 0, 1048574) : frame
  const last = v.animation ? integer(number(v.end, "end") ?? scene!.end, "end", first!, 1048574) : first
  const step = integer(number(v.step, "step") ?? 1, "step", 1, 1048574)
  let template = output
  if (!extname(template)) template += ".png"
  if (extname(template).toLowerCase() !== ".png") throw new Error("Expected PNG output")
  if (v.animation && !template.includes("#")) template = template.slice(0, -4) + "####.png"
  const length = v.animation ? Math.floor((last! - first!) / step) + 1 : 1
  for (let i = 0; i < length; i++) {
    const f = first === undefined ? undefined : first + i * step
    const path = template.replace(/#+/g, (m) => String(f ?? scene?.start ?? 1).padStart(m.length, "0"))
    const direct = blend && engine === "cycles" && !v.fit
    const current = direct
      ? undefined
      : blend && v.animation
        ? await readScene(input, { executable, frame: f })
        : scene
    if (
      current &&
      ((v.fit && i === 0) ||
        (v.fit && blend) ||
        (!current.camera &&
          (v.mesh !== undefined || [".obj", ".stl"].includes(extname(input).toLowerCase()))))
    )
      frameScene(current, f, (width ?? current.width) / (height ?? current.height))
    const png =
      engine === "cycles"
        ? await renderCycles(direct ? input : current!, { ...opts, frame: f, executable })
        : renderPNG(current!, {
            ...opts,
            frame: f,
            pass: v.pass as RenderOptions["pass"],
            occlusion: number(v.occlusion, "occlusion"),
            bounces: number(v.bounces, "bounces"),
            exposure: number(v.exposure, "exposure"),
          })
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, png)
    console.log(path)
  }
}
main().catch((e: unknown) => {
  if (e instanceof Error && "code" in e && e.code === "ERR_PARSE_ARGS_UNKNOWN_OPTION") {
    e.message = e.message.split(". To specify a positional argument")[0] + `\nRun ${cliName} --help for usage.`
  }
  console.error(`${cliName}: ` + (e instanceof Error ? e.message : String(e)))
  process.exitCode = 1
})
