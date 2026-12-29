import { finite, quaternion, type Vec3 } from "./math.js"
import { faceNormal, isSmooth, smoothNormals, triangles } from "./mesh.js"
import { cameraSpan } from "./render.js"
import {
  channels,
  defaultMaterial,
  prepare,
  sampleTrack,
  transformAt,
  type Channel,
  type Material,
  type MeshObject,
  type SceneData,
  type SceneObject,
  type Track,
} from "./scene.js"

type Fields = Record<string, unknown>
class Buffers {
  data: Uint8Array[] = []
  views: Fields[] = []
  accessors: Fields[] = []
  length = 0
  add(values: number[], width: 1 | 3 | 4, indices = false, bounds = false, vertex = false) {
    const bytes = new Uint8Array(values.length * 4),
      view = new DataView(bytes.buffer)
    const min = Array<number>(width).fill(Infinity),
      max = Array<number>(width).fill(-Infinity)
    for (let i = 0; i < values.length; i++) {
      const x = indices ? values[i] : finite(Math.fround(values[i]), "glTF float")
      if (indices) view.setUint32(i * 4, x, true)
      else view.setFloat32(i * 4, x, true)
      const k = i % width
      min[k] = Math.min(min[k], x)
      max[k] = Math.max(max[k], x)
    }
    const bufferView =
      this.views.push({
        buffer: 0,
        byteOffset: this.length,
        byteLength: bytes.length,
        target: indices ? 34963 : vertex ? 34962 : undefined,
      }) - 1
    this.data.push(bytes)
    this.length += bytes.length
    return (
      this.accessors.push({
        bufferView,
        componentType: indices ? 5125 : 5126,
        count: values.length / width,
        type: width === 1 ? "SCALAR" : "VEC" + width,
        ...(bounds ? { min, max } : {}),
      }) - 1
    )
  }
  encode(document: Fields) {
    if (this.length) {
      document.buffers = [{ byteLength: this.length }]
      document.bufferViews = this.views
      document.accessors = this.accessors
    }
    const json = new TextEncoder().encode(JSON.stringify(document))
    const padded = Math.ceil(json.length / 4) * 4
    const out = new Uint8Array(20 + padded + (this.length ? 8 + this.length : 0)),
      view = new DataView(out.buffer)
    view.setUint32(0, 0x46546c67, true)
    view.setUint32(4, 2, true)
    view.setUint32(8, out.length, true)
    view.setUint32(12, padded, true)
    view.setUint32(16, 0x4e4f534a, true)
    out.set(json, 20)
    out.fill(32, 20 + json.length, 20 + padded)
    if (this.length) {
      view.setUint32(20 + padded, this.length, true)
      view.setUint32(24 + padded, 0x004e4942, true)
      let offset = 28 + padded
      for (const chunk of this.data) {
        out.set(chunk, offset)
        offset += chunk.length
      }
    }
    return out
  }
}

function gltfMesh(o: MeshObject, b: Buffers, material: (name: string) => number) {
  const m = o.mesh,
    normals = smoothNormals(m)
  const groups = new Map<
    string,
    { positions: number[]; normals: number[]; indices: number[]; vertices: Map<number, number> }
  >()
  let previous = -1,
    flat: Vec3 = [0, 0, 0]
  for (const { face, indices } of triangles(m)) {
    const name = m.materials?.[face] || o.material || ""
    let g = groups.get(name)
    if (!g) {
      g = { positions: [], normals: [], indices: [], vertices: new Map() }
      groups.set(name, g)
    }
    const smooth = isSmooth(m, face)
    if (!smooth && previous !== face) {
      flat = faceNormal(m.vertices, m.faces[face])
      previous = face
    }
    for (const i of indices) {
      const fan = smooth ? normals!(face, i) : undefined
      const key = fan?.id ?? face * m.vertices.length + i
      let index = g.vertices.get(key)
      if (index === undefined) {
        index = g.vertices.size
        g.vertices.set(key, index)
        g.positions.push(...m.vertices[i])
        const n = fan?.normal ?? flat
        g.normals.push(...(Math.hypot(...n) > 0.5 ? n : [0, 0, 1]))
      }
      g.indices.push(index)
    }
  }
  return {
    name: o.name,
    primitives: Array.from(groups, ([name, g]) => ({
      attributes: {
        POSITION: b.add(g.positions, 3, false, true, true),
        NORMAL: b.add(g.normals, 3, false, false, true),
      },
      indices: b.add(g.indices, 1, true),
      material: material(name),
    })),
  }
}

function trackData(s: SceneData, track: Track, channel: Channel) {
  const frames = [s.start, ...track.keys.map((k) => k.frame).filter((f) => f > s.start && f < s.end)]
  if (s.end > s.start) frames.push(s.end)
  const input: number[] = [],
    output: number[] = []
  function insert(f: number) {
    const time = Math.fround((f - s.start) / s.fps)
    if (input.length && time <= input[input.length - 1])
      throw new Error("Animation times exceed glTF float precision")
    input.push(time)
    const v = sampleTrack(track, f)
    output.push(...(channel === "rotation" ? quaternion(v) : v))
  }
  insert(s.start)
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1],
      b = frames[i]
    let count = 1
    if (channel === "rotation" && track.interpolation !== "constant") {
      // Bake Euler paths, including full turns that share a start and end quaternion.
      const x = sampleTrack(track, a),
        y = sampleTrack(track, b)
      const travel = x.reduce((sum, n, k) => sum + Math.abs(n - y[k]), 0)
      count = Math.max(1, Math.ceil(travel / (Math.PI / 24)))
      if (count > 100000) throw new Error("Excessive angular travel")
    }
    for (let j = 1; j <= count; j++) insert(j === count ? b : a + ((b - a) * j) / count)
  }
  return { input, output }
}
export interface GLBOptions {
  /** Pass a single frame to export a static snapshot. */
  frame?: number
  /** Export these objects and their descendants, retaining ancestor transforms. */
  selection?: readonly string[]
}

function selectedNames(scene: SceneData, names: readonly string[]) {
  if (!Array.isArray(names) || !names.length)
    throw new TypeError("Expected a nonempty selection of object names")
  const children = new Map(scene.objects.map((o) => [o.name, [] as string[]]))
  for (const o of scene.objects) if (o.parent) children.get(o.parent)!.push(o.name)
  const selected = new Set<string>(names)
  // Set iteration visits newly added children once, even for overlapping selections.
  for (const name of selected) {
    const list = children.get(name)
    if (!list) throw new Error("Unknown object " + name)
    for (const child of list) selected.add(child)
  }
  return selected
}
/** Binary glTF 2.0, with a single root converting Z-up coordinates into Y-up. */
export function writeGLB(source: SceneData, options: GLBOptions = {}): Uint8Array {
  const scene = prepare(source),
    b = new Buffers(),
    frame = finite(options.frame ?? scene.start, "frame")
  const used = new Set<string>(),
    materials: Fields[] = [],
    meshes: Fields[] = [],
    cameras: Fields[] = [],
    lights: Fields[] = []
  const matIds = new Map<string, number>(),
    roots: number[] = []
  const byName = new Map(scene.objects.map((obj) => [obj.name, obj]))
  const selected = options.selection === undefined ? undefined : selectedNames(scene, options.selection)
  const visible = (o: SceneObject) => !o.hidden && (!selected || selected.has(o.name))
  const included = new Set<string>()
  for (const o of scene.objects) {
    if (!visible(o)) continue
    let curr: typeof o | undefined = o
    while (curr && !included.has(curr.name)) {
      included.add(curr.name)
      curr = curr.parent ? byName.get(curr.parent) : undefined
    }
  }
  const objects = scene.objects.filter((o) => included.has(o.name))
  const nodes: Fields[] = [
    {
      name: "Z up",
      rotation: quaternion([-Math.PI / 2, 0, 0]),
      children: objects.length ? roots : undefined,
    },
  ]
  const objectIds = new Map(objects.map((o, i) => [o.name, i + 1]))
  const children = new Map<string, number[]>()
  const samplers: Fields[] = [],
    animChannels: Fields[] = []
  const material = (name: string) => {
    const cached = matIds.get(name)
    if (cached !== undefined) return cached
    const m: Material = name ? scene.materials[name] : defaultMaterial
    const e: Vec3 = m.emission ?? [0, 0, 0],
      strength = Math.max(1, ...e)
    const out: Fields = {
      name: name || "Default",
      doubleSided: true,
      pbrMetallicRoughness: {
        baseColorFactor: [...m.color, 1],
        metallicFactor: m.metallic ?? 0,
        roughnessFactor: m.roughness ?? 0.5,
      },
      emissiveFactor: e.map((x) => x / strength),
    }
    if (strength > 1) {
      used.add("KHR_materials_emissive_strength")
      out.extensions = { KHR_materials_emissive_strength: { emissiveStrength: strength } }
    }
    const id = materials.push(out) - 1
    matIds.set(name, id)
    return id
  }
  for (const o of objects) {
    const id = objectIds.get(o.name)!
    if (o.parent) {
      const list = children.get(o.parent) ?? []
      list.push(id)
      children.set(o.parent, list)
    } else roots.push(id)
    const t = transformAt(o, frame)
    const node: Fields = {
      name: o.name,
      translation: t.location,
      scale: t.scale,
      rotation: quaternion(t.rotation),
    }
    nodes.push(node)
    if (visible(o) && o.type === "mesh" && o.mesh.faces.length)
      node.mesh = meshes.push(gltfMesh(o, b, material)) - 1
    if (visible(o) && o.type === "camera") {
      const aspect = scene.width / scene.height,
        span = cameraSpan(o, aspect),
        clip = { znear: o.near ?? 0.1, zfar: o.far ?? 1000 }
      const type = o.projection ?? "perspective"
      const props =
        type === "perspective"
          ? { aspectRatio: aspect, yfov: 2 * Math.atan(span.height / 2) }
          : { xmag: span.width / 2, ymag: span.height / 2 }
      node.camera = cameras.push({ name: o.name, type, [type]: { ...props, ...clip } }) - 1
    }
    if (visible(o) && o.type === "light") {
      const sun = o.kind === "sun",
        energy = o.energy ?? (sun ? 1 : 100)
      const light =
        lights.push({
          name: o.name,
          type: sun ? "directional" : "point",
          color: o.color ?? [1, 1, 1],
          intensity: (energy * 683) / (sun ? 1 : 4 * Math.PI),
        }) - 1
      node.extensions = { KHR_lights_punctual: { light } }
      used.add("KHR_lights_punctual")
    }
    if (options.frame === undefined && scene.end > scene.start)
      for (const channel of channels) {
        const track = o.animation?.[channel]
        if (!track) continue
        const { input, output } = trackData(scene, track, channel)
        const sampler =
          samplers.push({
            input: b.add(input, 1, false, true),
            output: b.add(output, channel === "rotation" ? 4 : 3),
            interpolation: track.interpolation === "constant" ? "STEP" : "LINEAR",
          }) - 1
        animChannels.push({
          sampler,
          target: { node: id, path: channel === "location" ? "translation" : channel },
        })
      }
  }
  for (const [name, ids] of children) nodes[objectIds.get(name)!].children = ids
  const doc: Fields = {
    asset: { version: "2.0", generator: "blender-typescript" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes,
  }
  if (materials.length) doc.materials = materials
  if (meshes.length) doc.meshes = meshes
  if (cameras.length) doc.cameras = cameras
  if (lights.length) doc.extensions = { KHR_lights_punctual: { lights } }
  if (used.size) doc.extensionsUsed = [...used]
  if (samplers.length) doc.animations = [{ name: "Timeline", channels: animChannels, samplers }]
  return b.encode(doc)
}
