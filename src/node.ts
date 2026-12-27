import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdtemp, readFile, rm, writeFile, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, extname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { finite, integer } from "./math.js"
import { prepare, Scene, type SceneData } from "./scene.js"
import { readBlendMeshes } from "./blend.js"
import { readOBJ, readSTL, readMTL } from "./formats.js"

const execute = promisify(execFile)
const bridge = fileURLToPath(new URL("./bridge.py", import.meta.url))
/** Resolve the optional runtime relative to this package, independent of the caller's working directory. */
export function blenderExecutable(): string {
  const local = fileURLToPath(new URL("../build/reference/blender", import.meta.url))
  return process.env.BLENDER_BIN ?? (existsSync(local) ? local : "blender")
}
export interface BlenderOptions {
  /** Defaults to blenderExecutable(). */
  executable?: string
  frame?: number
  timeoutMs?: number
  signal?: AbortSignal
  threads?: number
}
export interface CyclesOptions extends BlenderOptions {
  width?: number
  height?: number
  samples?: number
  transparent?: boolean
  denoise?: boolean
}
async function run(
  op: "read" | "save" | "render",
  source: SceneData | string,
  options: CyclesOptions,
  destination?: string,
) {
  const executable = options.executable ?? blenderExecutable()
  const frame = options.frame === undefined ? undefined : finite(options.frame, "frame", -1048574, 1048574)
  const input = typeof source === "string" ? { input: resolve(source) } : { scene: prepare(source) }
  const job = {
    op,
    ...input,
    frame,
    width: options.width === undefined ? undefined : integer(options.width, "width", 4, 16384),
    height: options.height === undefined ? undefined : integer(options.height, "height", 4, 16384),
    samples: integer(options.samples ?? 32, "samples", 1, 1048576),
    transparent: options.transparent,
    denoise: options.denoise,
  }
  const temp = await mkdtemp(join(tmpdir(), "blender-typescript-"))
  try {
    const request = join(temp, "request.json"),
      output = destination ?? join(temp, op === "render" ? "render.png" : "scene.json")
    await writeFile(request, JSON.stringify({ ...job, output }))
    const args = [
      "--background",
      "--factory-startup",
      "--disable-autoexec",
      "--threads",
      String(integer(options.threads ?? 0, "threads", 0, 1024)),
      "--python-exit-code",
      "1",
      "--python",
      bridge,
      "--",
      request,
    ]
    try {
      await execute(executable, args, {
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024,
        timeout: integer(options.timeoutMs ?? 600000, "timeoutMs", 1, 2147483647),
        signal: options.signal,
      })
    } catch (e) {
      const error = e as Error & { code?: string; stdout?: string; stderr?: string; killed?: boolean }
      if (error.code === "ENOENT")
        throw new Error("Blender executable not found. Set BLENDER_BIN or pass executable.", { cause: e })
      if (error.name === "AbortError") throw e
      const message = [error.stdout, error.stderr].filter(Boolean).join("\n").trim().slice(-2400)
      throw new Error(
        "Blender " + op + (error.killed ? " timed out" : " failed") + "\n" + (message || error.message),
        { cause: e },
      )
    }
    if (destination) {
      if (!(await stat(output)).size) throw new Error("Empty Blender project")
      return new Uint8Array()
    }
    return new Uint8Array(await readFile(output))
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}
/** Write an editable project. Mesh modifiers are evaluated locally, parenting and keyframes remain live. */
export async function saveBlend(scene: SceneData, path: string, options: BlenderOptions = {}): Promise<void> {
  if (extname(path).toLowerCase() !== ".blend") throw new Error("Expected a .blend destination")
  await run("save", scene, options, resolve(path))
}
/** Read evaluated geometry at the requested frame, flattening object parenting and constraints. */
export async function readBlend(path: string, options: BlenderOptions = {}): Promise<Scene> {
  return Scene.fromJSON(new TextDecoder().decode(await run("read", path, options)))
}
/** Render a scene or an existing .blend file with Blender's CPU Cycles engine. */
export async function renderCycles(
  source: SceneData | string,
  options: CyclesOptions = {},
): Promise<Uint8Array> {
  return run("render", source, options)
}
export async function readScene(
  path: string,
  options: BlenderOptions & { mesh?: string } = {},
): Promise<Scene> {
  const ext = extname(path).toLowerCase()
  if (options.mesh !== undefined) {
    if (ext !== ".blend") throw new Error("Select a named mesh from a .blend file")
    const scene = new Scene()
    const meshes = readBlendMeshes(await readFile(path), { name: options.mesh })
    scene.addMesh(options.mesh, meshes.get(options.mesh)!)
    return scene
  }
  if (ext === ".blend") return readBlend(path, options)
  if (ext === ".json") return Scene.fromJSON(await readFile(path, "utf8"))
  if (ext !== ".obj" && ext !== ".stl") throw new Error("Expected a .json, .obj, .stl or .blend scene")
  const text = ext === ".obj" ? await readFile(path, "utf8") : undefined
  const mesh = text === undefined ? readSTL(await readFile(path)) : readOBJ(text)
  // Auto-load only a same-stem sibling. Other material libraries can be supplied to readMTL directly.
  const sibling = path.slice(0, -4) + ".mtl"
  let palette: ReturnType<typeof readMTL> | undefined
  if (text?.split(/\r?\n/).some((line) => line.trim().match(/^mtllib\s+(.+)$/)?.[1] === basename(sibling))) {
    try {
      palette = readMTL(await readFile(sibling, "utf8"))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    }
  }
  const scene = new Scene()
  for (const name of new Set(mesh.materials))
    if (name) scene.addMaterial(name, palette?.[name] ?? { color: [0.8, 0.8, 0.8] })
  scene.addMesh("Mesh", mesh)
  return scene
}
