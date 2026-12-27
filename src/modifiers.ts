import { add, finite, integer, mix, mul, sub, type Vec3, vector } from "./math.js"
import {
  arrayMesh,
  checkSize,
  edgeKey,
  remapFaces,
  triangulate,
  validateMesh,
  vertexNormals,
  type Mesh,
} from "./mesh.js"

export type Modifier =
  | { type: "subdivide"; levels?: number; simple?: boolean }
  | { type: "mirror"; axis: "x" | "y" | "z"; merge?: number }
  | { type: "array"; count: number; offset: Vec3 }
  | { type: "solidify"; thickness: number }
  | { type: "triangulate" }

type Edge = { a: number; b: number; faces: number[]; index: number }
type Topology = { edges: Map<string, Edge>; incident: Edge[][]; polygons: number[][] }
function topology({ vertices, faces }: Mesh): Topology {
  const edges = new Map<string, Edge>(),
    incident: Edge[][] = vertices.map(() => []),
    polygons: number[][] = vertices.map(() => [])
  faces.forEach((f, i) =>
    f.forEach((a, j) => {
      const b = f[(j + 1) % f.length],
        key = edgeKey(a, b)
      polygons[a].push(i)
      let e = edges.get(key)
      if (!e) {
        e = { a, b, faces: [], index: edges.size + vertices.length }
        incident[a].push(e)
        incident[b].push(e)
        edges.set(key, e)
      } else if (e.faces.length >= 2 || e.a === a)
        throw new Error("Expected manifold edges and consistent winding")
      e.faces.push(i)
    }),
  )
  return { edges, incident, polygons }
}
function avg(points: Vec3[]): Vec3 {
  return mul(points.reduce(add), 1 / points.length)
}
function subdivideOnce(mesh: Mesh, simple: boolean) {
  const { vertices: v, faces: f } = mesh
  checkSize(
    v.length + f.length,
    f.reduce((n, p) => n + p.length, 0),
  )
  const { edges, incident, polygons } = topology(mesh)
  checkSize(v.length + edges.size + f.length, 0)
  const centers = f.map((p) => avg(p.map((i) => v[i])))
  const midpoint = (e: Edge) => mix(v[e.a], v[e.b], 0.5)
  const vertices = v.map((p, i): Vec3 => {
    const around = incident[i],
      n = around.length
    if (!n || simple) return [...p]
    const ends = around.filter((e) => e.faces.length === 1).map((e) => v[e.a === i ? e.b : e.a])
    if (ends.length) return ends.length === 2 ? mix(p, avg(ends), 0.25) : [...p]
    const F = avg(polygons[i].map((j) => centers[j])),
      R = avg(around.map(midpoint))
    return mul(add(add(F, mul(R, 2)), mul(p, n - 3)), 1 / n)
  })
  for (const e of edges.values()) {
    const mid = midpoint(e)
    vertices.push(simple || e.faces.length === 1 ? mid : mix(mid, avg(e.faces.map((j) => centers[j])), 0.5))
  }
  const first = vertices.length,
    faces: number[][] = [],
    source: number[] = []
  for (const c of centers) vertices.push(c)
  f.forEach((p, i) =>
    p.forEach((a, j) => {
      const edge = (b: number) => edges.get(edgeKey(a, b))!.index
      faces.push([a, edge(p[(j + 1) % p.length]), first + i, edge(p[(j + p.length - 1) % p.length])])
      source.push(i)
    }),
  )
  return remapFaces(mesh, vertices, faces, source)
}
function mirror(mesh: Mesh, axis: string, merge = 1e-6): Mesh {
  finite(merge, "merge", 0)
  const k = ["x", "y", "z"].indexOf(axis)
  if (k < 0) throw new Error("Expected mirror axis x, y or z")
  checkSize(mesh.vertices.length * 2, mesh.faces.length * 2)
  const vertices = mesh.vertices.map((p): Vec3 => [...p])
  const reflected = mesh.vertices.map((p, i) => {
    if (Math.abs(p[k]) <= merge) {
      vertices[i][k] = 0
      return i
    }
    const copy: Vec3 = [...p]
    copy[k] *= -1
    return vertices.push(copy) - 1
  })
  const faces = mesh.faces.map((f) => f.slice()),
    source = faces.map((_, i) => i)
  mesh.faces.forEach((f, i) => {
    if (f.some((j) => reflected[j] !== j)) {
      faces.push(f.map((j) => reflected[j]).reverse())
      source.push(i)
    }
  })
  return remapFaces(mesh, vertices, faces, source)
}
function solidify(mesh: Mesh, thickness: number): Mesh {
  finite(thickness, "thickness", Number.MIN_VALUE)
  const { edges } = topology(mesh),
    n = mesh.vertices.length
  checkSize(
    n * 2,
    mesh.faces.length * 2 + Array.from(edges.values()).filter((e) => e.faces.length === 1).length,
  )
  const normals = vertexNormals(mesh)
  const vertices = mesh.vertices.concat(mesh.vertices.map((p, i) => sub(p, mul(normals[i], thickness))))
  const faces = mesh.faces.map((f) => f.slice()),
    source = faces.map((_, i) => i)
  mesh.faces.forEach((f, i) => {
    faces.push(f.map((k) => n + k).reverse())
    source.push(i)
  })
  for (const e of edges.values())
    if (e.faces.length === 1) {
      faces.push([e.b, e.a, n + e.a, n + e.b])
      source.push(e.faces[0])
    }
  return remapFaces(mesh, vertices, faces, source)
}
export function applyModifiers(mesh: Mesh, modifiers: readonly Modifier[] = []): Mesh {
  validateMesh(mesh)
  if (!Array.isArray(modifiers) || modifiers.length > 64) throw new Error("Expected up to 64 modifiers")
  for (const mod of modifiers as readonly Modifier[]) {
    switch (mod.type) {
      case "triangulate":
        mesh = triangulate(mesh)
        break
      case "subdivide": {
        if (mod.simple !== undefined && typeof mod.simple !== "boolean")
          throw new Error("simple must be boolean")
        const levels = integer(mod.levels ?? 1, "levels", 0, 8)
        for (let i = 0; i < levels; i++) mesh = subdivideOnce(mesh, mod.simple ?? false)
        break
      }
      case "array": {
        const count = integer(mod.count, "array count", 1, 10000)
        vector(mod.offset, "offset")
        mesh = arrayMesh(mesh, count, mod.offset)
        break
      }
      case "mirror":
        mesh = mirror(mesh, mod.axis, mod.merge)
        break
      case "solidify":
        mesh = solidify(mesh, mod.thickness)
        break
      default:
        throw new Error("Unknown mesh modifier")
    }
  }
  return mesh
}
