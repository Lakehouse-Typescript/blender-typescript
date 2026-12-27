import {
  compose,
  finite,
  integer,
  mix,
  multiply,
  vector,
  type Mat4,
  type Vec3,
  type Transform,
} from "./math.js"
import { applyModifiers, type Modifier } from "./modifiers.js"
import { transformMesh, type Mesh } from "./mesh.js"

/** Colors in scene data are scene-linear RGB. */
export function rgb(hex: string): Vec3 {
  if (!/^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(hex)) throw new TypeError("Expected #RGB or #RRGGBB")
  const s =
    hex.length === 4
      ? hex
          .slice(1)
          .split("")
          .map((c) => c + c)
          .join("")
      : hex.slice(1)
  return [0, 2, 4].map((i) => {
    const u = parseInt(s.slice(i, i + 2), 16) / 255
    return u <= 0.04045 ? u / 12.92 : ((u + 0.055) / 1.055) ** 2.4
  }) as Vec3
}
export interface Material {
  color: Vec3
  metallic?: number
  roughness?: number
  emission?: Vec3
}
export const defaultMaterial: Material = { color: [0.8, 0.8, 0.8] }
export const channels = ["location", "rotation", "scale"] as const
export type Channel = (typeof channels)[number]
export interface Keyframe {
  frame: number
  value: Vec3
}
export interface Track {
  keys: Keyframe[]
  interpolation?: "linear" | "constant"
}
export interface ObjectOptions extends Transform {
  parent?: string
  hidden?: boolean
  animation?: Partial<Record<Channel, Track>>
}
export interface MeshOptions extends ObjectOptions {
  material?: string
  modifiers?: Modifier[]
}
export interface CameraOptions extends ObjectOptions {
  projection?: "perspective" | "orthographic"
  /** Focal length and sensor width in millimeters. Blender AUTO fit. */
  lens?: number
  sensorWidth?: number
  orthoScale?: number
  near?: number
  far?: number
}
export interface LightOptions extends ObjectOptions {
  kind: "sun" | "point" | "area"
  energy?: number
  color?: Vec3
  size?: number
}
export type MeshObject = MeshOptions & { name: string; type: "mesh"; mesh: Mesh }
export type CameraObject = CameraOptions & { name: string; type: "camera" }
export type LightObject = LightOptions & { name: string; type: "light" }
export type EmptyObject = ObjectOptions & { name: string; type: "empty" }
export type SceneObject = MeshObject | CameraObject | LightObject | EmptyObject
export interface SceneSettings {
  width: number
  height: number
  fps: number
  start: number
  end: number
  background: Vec3
  ambient: number
}
export interface SceneData extends SceneSettings {
  version: 1
  camera?: string
  objects: SceneObject[]
  materials: Record<string, Material>
}
const settings: SceneSettings = {
  width: 640,
  height: 360,
  fps: 24,
  start: 1,
  end: 250,
  background: [0.05, 0.05, 0.05],
  ambient: 0.18,
}

function checkName(name: string, what: string) {
  if (typeof name !== "string" || !name.trim() || /[\x00-\x1f\x7f]/.test(name))
    throw new Error("Invalid " + what + " name")
}
function color(v: Vec3, name: string, max = Infinity) {
  for (const x of vector(v, name)) finite(x, name, 0, max)
}
function record(o: unknown, name: string) {
  if (!o || typeof o !== "object" || Array.isArray(o)) throw new Error("Expected " + name + " object")
}
function checkTracks(o: SceneObject) {
  for (const c of channels) if (o[c] !== undefined) vector(o[c]!, o.name + " " + c)
  if (o.animation === undefined) return
  record(o.animation, "animation")
  for (const [path, track] of Object.entries(o.animation)) {
    if (!channels.includes(path as Channel) || !track || !Array.isArray(track.keys) || !track.keys.length)
      throw new Error("Invalid animation track " + path)
    if (track.interpolation !== undefined && !["constant", "linear"].includes(track.interpolation))
      throw new Error("Unknown interpolation for " + path)
    let prev = -Infinity
    for (const { frame, value } of track.keys) {
      finite(frame, "keyframe", -1048574, 1048574)
      if (frame <= prev) throw new Error("Keyframes must increase strictly on " + path)
      vector(value, path + " keyframe")
      prev = frame
    }
  }
}
export function sampleTrack(track: Track, frame: number): Vec3 {
  const { keys } = track
  finite(frame, "frame")
  if (!keys.length) throw new Error("Empty animation track")
  if (frame <= keys[0].frame) return [...keys[0].value]
  let lo = 0,
    hi = keys.length
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1
    if (keys[mid].frame <= frame) lo = mid
    else hi = mid
  }
  const a = keys[lo],
    b = keys[hi]
  return !b || track.interpolation === "constant"
    ? [...a.value]
    : mix(a.value, b.value, (frame - a.frame) / (b.frame - a.frame))
}
export function transformAt(o: ObjectOptions, frame: number): Required<Transform> {
  const out: Required<Transform> = {
    location: o.location ?? [0, 0, 0],
    rotation: o.rotation ?? [0, 0, 0],
    scale: o.scale ?? [1, 1, 1],
  }
  for (const channel of channels) {
    const track = o.animation?.[channel]
    if (track) out[channel] = sampleTrack(track, frame)
  }
  return out
}

export class Scene implements SceneData {
  readonly version = 1 as const
  width: number
  height: number
  fps: number
  start: number
  end: number
  background: Vec3
  ambient: number
  camera?: string
  objects: SceneObject[] = []
  materials: Record<string, Material> = Object.create(null)
  constructor(options: Partial<SceneSettings> = {}) {
    const s = { ...settings, ...options }
    this.width = s.width
    this.height = s.height
    this.fps = s.fps
    this.start = s.start
    this.end = s.end
    this.background = [...s.background]
    this.ambient = s.ambient
  }
  addMaterial(name: string, material: Material) {
    checkName(name, "material")
    if (Object.hasOwn(this.materials, name)) throw new Error("Duplicate material " + name)
    this.materials[name] = material
    return name
  }
  private add<T extends SceneObject>(o: T): T {
    checkName(o.name, "object")
    if (this.objects.some((x) => x.name === o.name)) throw new Error("Duplicate object " + o.name)
    this.objects.push(o)
    return o
  }
  addMesh(name: string, mesh: Mesh, options: MeshOptions = {}): MeshObject {
    return this.add({ ...options, type: "mesh", name, mesh })
  }
  addEmpty(name: string, options: ObjectOptions = {}): EmptyObject {
    return this.add({ ...options, type: "empty", name })
  }
  addCamera(name: string, options: CameraOptions = {}): CameraObject {
    const o = this.add({ ...options, type: "camera" as const, name })
    this.camera ??= name
    return o
  }
  addLight(name: string, options: LightOptions): LightObject {
    return this.add({ ...options, type: "light", name })
  }
  object(name: string): SceneObject {
    const o = this.objects.find((x) => x.name === name)
    if (!o) throw new Error("Unknown object " + name)
    return o
  }
  keyframe(
    name: string,
    channel: Channel,
    frame: number,
    value: Vec3,
    interpolation?: "constant" | "linear",
  ): this {
    finite(frame, "keyframe", -1048574, 1048574)
    if (!channels.includes(channel)) throw new Error("Unknown animation channel " + channel)
    if (interpolation !== undefined && interpolation !== "linear" && interpolation !== "constant")
      throw new Error("Unknown interpolation")
    vector(value, channel)
    const o = this.object(name)
    const tracks = (o.animation ??= {})
    const track = (tracks[channel] ??= { keys: [] })
    if (interpolation) track.interpolation = interpolation
    const k = track.keys.find((k) => k.frame === frame)
    if (k) k.value = [...value]
    else {
      track.keys.push({ frame, value: [...value] })
      track.keys.sort((a, b) => a.frame - b.frame)
    }
    return this
  }
  evaluate(frame = this.start) {
    return evaluate(this, frame)
  }
  serialize(space = 0) {
    prepare(this)
    return JSON.stringify(this, null, space)
  }
  static fromJSON(value: unknown): Scene {
    const raw = (typeof value === "string" ? JSON.parse(value) : value) as SceneData
    prepare(raw)
    const scene = new Scene(raw)
    scene.objects = raw.objects
    scene.materials = Object.assign(Object.create(null), raw.materials)
    scene.camera = raw.camera
    return scene
  }
}

export interface EvaluatedObject {
  object: SceneObject
  matrix: Mat4
  mesh?: Mesh
}
export interface EvaluatedScene {
  scene: SceneData
  frame: number
  objects: EvaluatedObject[]
  camera?: EvaluatedObject & { object: CameraObject }
}
/** Validate the scene and evaluate the local modifier stacks once. */
export function prepare(s: SceneData): SceneData {
  if (!s || s.version !== 1 || !Array.isArray(s.objects))
    throw new Error("Expected a version 1 scene with an objects array")
  integer(s.width, "width", 1, 16384)
  integer(s.height, "height", 1, 16384)
  integer(s.start, "start", 0, 1048574)
  integer(s.end, "end", s.start, 1048574)
  finite(s.fps, "fps", 1, 32767)
  finite(s.ambient, "ambient", 0)
  color(s.background, "background")
  record(s.materials, "materials")
  for (const [name, m] of Object.entries(s.materials)) {
    checkName(name, "material")
    record(m, "material")
    color(m.color, "color", 1)
    if (m.emission !== undefined) color(m.emission, "emission")
    finite(m.metallic ?? 0, "metallic", 0, 1)
    finite(m.roughness ?? 0.5, "roughness", 0, 1)
  }
  const byName = new Map<string, SceneObject>()
  for (const o of s.objects) {
    record(o, "scene object")
    checkName(o.name, "object")
    if (byName.has(o.name)) throw new Error("Duplicate object " + o.name)
    if (o.parent !== undefined) checkName(o.parent, "parent")
    if (o.hidden !== undefined && typeof o.hidden !== "boolean")
      throw new Error("Expected boolean hidden flag")
    checkTracks(o)
    byName.set(o.name, o)
  }
  if (s.camera !== undefined && byName.get(s.camera)?.type !== "camera")
    throw new Error("Unknown camera " + s.camera)
  const done = new Set<string>()
  for (const o of s.objects) {
    const chain = new Set<string>()
    let curr: SceneObject | undefined = o
    while (curr && !done.has(curr.name)) {
      if (chain.has(curr.name)) throw new Error("Parent cycle at " + curr.name)
      chain.add(curr.name)
      if (!curr.parent) break
      const p: SceneObject | undefined = byName.get(curr.parent)
      if (!p) throw new Error("Unknown parent " + curr.parent)
      curr = p
    }
    for (const name of chain) done.add(name)
  }
  const objects = s.objects.map((o): SceneObject => {
    switch (o.type) {
      case "empty":
        return o
      case "mesh": {
        const mesh = applyModifiers(o.mesh, o.modifiers)
        const check = (name: string) => {
          if (!Object.hasOwn(s.materials, name)) throw new Error("Unknown material " + name)
        }
        if (o.material !== undefined) {
          checkName(o.material, "material")
          check(o.material)
        }
        for (const name of mesh.materials ?? []) if (name) check(name)
        const { modifiers: _, ...data } = o
        return { ...data, mesh }
      }
      case "camera": {
        if (!["perspective", "orthographic"].includes(o.projection ?? "perspective"))
          throw new Error("Unknown camera projection")
        finite(o.lens ?? 50, "lens", 0.001)
        finite(o.sensorWidth ?? 36, "sensorWidth", 0.001)
        finite(o.orthoScale ?? 6, "orthoScale", 0.000001)
        const near = finite(o.near ?? 0.1, "near", 0.000001)
        if (finite(o.far ?? 1000, "far") <= near) throw new Error("far must be greater than near")
        return o
      }
      case "light": {
        if (!["point", "sun", "area"].includes(o.kind)) throw new Error("Unknown light kind")
        finite(o.energy ?? (o.kind === "sun" ? 1 : 100), "energy", 0)
        finite(o.size ?? 1, "size", 0)
        if (o.color !== undefined) color(o.color, "light color", 1)
        return o
      }
      default:
        throw new Error("Unknown scene object type")
    }
  })
  return { ...s, objects }
}
export function evaluate(s: SceneData, frame = s.start): EvaluatedScene {
  const scene = prepare(s)
  finite(frame, "frame")
  const byName = new Map(scene.objects.map((o) => [o.name, o])),
    world = new Map<string, Mat4>()
  const objects = scene.objects.map((object) => {
    let current: SceneObject | undefined = object
    const stack: SceneObject[] = []
    while (current && !world.has(current.name)) {
      stack.push(current)
      current = current.parent ? byName.get(current.parent) : undefined
    }
    let matrix = current ? world.get(current.name)! : compose()
    while (stack.length) {
      const o = stack.pop()!
      matrix = multiply(matrix, compose(transformAt(o, frame)))
      world.set(o.name, matrix)
    }
    return { object, matrix, ...(object.type === "mesh" ? { mesh: transformMesh(object.mesh, matrix) } : {}) }
  })
  const camera = objects.find((e) => e.object.name === s.camera) as EvaluatedScene["camera"]
  return { scene, frame, objects, camera }
}
export function materialAt(s: SceneData, o: MeshObject, face: number): Material {
  const key = o.mesh.materials?.[face] || o.material
  return key ? s.materials[key] : defaultMaterial
}
