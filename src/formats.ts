import { cross, finite, integer, sub, unit, type Vec3 } from "./math.js"
import { smoothingGroup, triangles, validateMesh, type Mesh } from "./mesh.js"
import { evaluate, prepare, type SceneData, type Material } from "./scene.js"

/** Read polygon geometry. OBJ position indices and negative relative indices are supported. */
export function readOBJ(text: string): Mesh {
  const vertices: Vec3[] = [],
    faces: number[][] = [],
    materials: string[] = [],
    groups: number[] = [],
    smooth: boolean[] = []
  let material = "",
    group = 0,
    lineNo = 0
  for (const line of text.replace(/\\\r?\n/g, " ").split(/\r?\n/)) {
    lineNo++
    const [key, ...fields] = line.split("#", 1)[0].trim().split(/\s+/)
    switch (key) {
      case "v": {
        if (fields.length < 3) throw new Error("Expected XYZ on OBJ line " + lineNo)
        vertices.push(
          fields.slice(0, 3).map((n) => finite(Number(n), "OBJ coordinate on line " + lineNo)) as Vec3,
        )
        break
      }
      case "f": {
        if (fields.length < 3) throw new Error("Expected a polygon on OBJ line " + lineNo)
        faces.push(
          fields.map((token) => {
            const ref = token.split("/", 1)[0]
            if (!/^[+-]?\d+$/.test(ref) || !Number(ref))
              throw new Error("Invalid OBJ index on line " + lineNo)
            const index = Number(ref)
            return integer(
              index > 0 ? index - 1 : vertices.length + index,
              "OBJ index on line " + lineNo,
              0,
              vertices.length - 1,
            )
          }),
        )
        materials.push(material)
        smooth.push(group !== 0)
        groups.push(group)
        break
      }
      case "s": {
        const token = fields[0]?.toLowerCase()
        group =
          token === "off"
            ? 0
            : token === "on" || !token
              ? 1
              : integer(Number(token), "OBJ smoothing group on line " + lineNo, 0, Number.MAX_SAFE_INTEGER)
        break
      }
      case "usemtl":
        material = fields.join(" ")
        break
    }
  }
  if (!vertices.length) throw new Error("Expected OBJ vertices")
  return validateMesh({
    vertices,
    faces,
    smooth,
    ...(groups.some((g) => g > 1) && { smoothingGroups: groups }),
    ...(materials.some(Boolean) ? { materials } : {}),
  })
}
function safeName(name: string) {
  if (/[#\r\n]/.test(name) || name.trim() !== name || name.endsWith("\\"))
    throw new Error("Invalid OBJ name " + name)
  return name
}
export function writeOBJ(s: SceneData, frame = s.start, materialLibrary?: string): string {
  const lines = ["# blender-typescript"]
  if (materialLibrary) lines.push("mtllib " + safeName(materialLibrary))
  let offset = 1,
    material = "",
    group = 0
  for (const { mesh, object } of evaluate(s, frame).objects) {
    if (!mesh || object.type !== "mesh" || object.hidden) continue
    lines.push("o " + safeName(object.name))
    for (const v of mesh.vertices) lines.push("v " + v.join(" "))
    mesh.faces.forEach((f, i) => {
      const name = mesh.materials?.[i] || object.material || ""
      if (name !== material) {
        material = name
        lines.push("usemtl " + (name ? safeName(name) : fallbackName(s)))
      }
      const next = smoothingGroup(mesh, i)
      if (next !== group) {
        group = next
        lines.push(group ? "s " + group : "s off")
      }
      lines.push("f " + f.map((j) => j + offset).join(" "))
    })
    offset += mesh.vertices.length
  }
  return lines.join("\n") + "\n"
}
function fallbackName(s: SceneData) {
  let name = "Default"
  while (Object.hasOwn(s.materials, name)) name += "_"
  return name
}
/** Read diffuse and emissive factors plus Blender's metallic and roughness extensions. */
export function readMTL(text: string): Record<string, Material> {
  const out: Record<string, Material> = Object.create(null)
  let m: Material | undefined
  for (const line of text.split(/\r?\n/)) {
    const [key, ...fields] = line.split("#", 1)[0].trim().split(/\s+/)
    if (key === "newmtl") {
      const name = fields.join(" ")
      if (!name) throw new Error("Expected a material name")
      out[name] = m = { color: [0.8, 0.8, 0.8] }
      continue
    }
    if (!m) continue
    if (key === "Kd" || key === "Ke") {
      if (fields.length !== 3) throw new Error("Expected RGB values for " + key)
      const color = fields.map((x) => finite(Number(x), key, 0, key === "Kd" ? 1 : Infinity)) as Vec3
      if (key === "Kd") m.color = color
      else m.emission = color
    }
    if (key === "Pr" || key === "Pm") {
      const v = finite(Number(fields[0]), key, 0, 1)
      if (key === "Pr") m.roughness = v
      else m.metallic = v
    }
  }
  return out
}

export function writeMTL(s: SceneData): string {
  const entries = Object.entries(prepare(s).materials)
  entries.push([fallbackName(s), { color: [0.8, 0.8, 0.8] }])
  return entries
    .map(([name, m]) =>
      [
        "newmtl " + safeName(name),
        "Kd " + m.color.join(" "),
        "Ke " + (m.emission ?? [0, 0, 0]).join(" "),
        "Pm " + (m.metallic ?? 0),
        "Pr " + (m.roughness ?? 0.5),
        "",
      ].join("\n"),
    )
    .join("\n")
}

/** Convert an ASCII or binary STL triangle soup into an indexed mesh. */
export function readSTL(input: Uint8Array | string): Mesh {
  const vertices: Vec3[] = [],
    faces: number[][] = [],
    seen = new Map<string, number>()
  const vertex = (v: Vec3) => {
    const key = v.join(),
      cached = seen.get(key)
    if (cached !== undefined) return cached
    seen.set(key, vertices.length)
    return vertices.push(v) - 1
  }
  if (typeof input !== "string" && input.byteLength >= 84) {
    const data = new DataView(input.buffer, input.byteOffset, input.byteLength)
    const n = data.getUint32(80, true)
    if (84 + n * 50 === data.byteLength) {
      integer(n, "STL triangle count", 0, 2000000)
      for (let i = 0; i < n; i++) {
        const f = []
        for (let j = 0; j < 3; j++) {
          const p = 96 + 50 * i + 12 * j
          f.push(
            vertex([data.getFloat32(p, true), data.getFloat32(p + 4, true), data.getFloat32(p + 8, true)]),
          )
        }
        faces.push(f)
      }
      return validateMesh({ vertices, faces })
    }
  }
  const text = typeof input === "string" ? input : new TextDecoder().decode(input)
  if (!/^\s*solid\b/i.test(text) || !/\bendsolid\b/i.test(text)) throw new Error("Invalid or truncated STL")
  let face: number[] | undefined
  for (const row of text.split(/\r?\n/)) {
    const [key, ...fields] = row.trim().toLowerCase().split(/\s+/)
    switch (key) {
      case "facet":
        if (face) throw new Error("Nested STL facet")
        face = []
        break
      case "vertex":
        if (!face || fields.length !== 3) throw new Error("Invalid STL vertex")
        face.push(vertex(fields.map(Number) as Vec3))
        break
      case "endfacet":
        if (face?.length !== 3) throw new Error("Expected three STL vertices")
        faces.push(face)
        face = undefined
        break
    }
  }
  if (face || !faces.length) throw new Error("Invalid STL facets")
  return validateMesh({ vertices, faces })
}
export function writeSTL(s: SceneData, frame = s.start): Uint8Array {
  const meshes = evaluate(s, frame).objects.flatMap((o) => (o.mesh && !o.object.hidden ? [o.mesh] : []))
  let count = 0
  for (const m of meshes) for (const f of m.faces) count += f.length - 2
  integer(count, "STL triangle count", 0, 2000000)
  const bytes = new Uint8Array(84 + count * 50),
    data = new DataView(bytes.buffer)
  data.setUint32(80, count, true)
  let p = 84
  for (const mesh of meshes)
    for (const { indices } of triangles(mesh)) {
      const [a, b, c] = indices.map((i) => mesh.vertices[i])
      const normal = unit(cross(sub(b, a), sub(c, a)))
      for (const v of [normal, a, b, c])
        for (const x of v) {
          data.setFloat32(p, finite(Math.fround(x), "STL float"), true)
          p += 4
        }
      p += 2
    }
  return bytes
}
