import {
  add,
  bounds,
  cross,
  determinant,
  dot,
  integer,
  mul,
  point,
  sub,
  unit,
  vector,
  type Mat4,
  type Vec3,
} from "./math.js"

/** Faces index vertices counterclockwise as seen from the outside. */
export interface Mesh {
  vertices: Vec3[]
  faces: number[][]
  /** Optional per-face material names. Empty strings use the object's material. */
  materials?: string[]
  smooth?: boolean | boolean[]
  /** Per-face OBJ smoothing groups. Zero denotes flat shading. Explicit smooth flags take priority. */
  smoothingGroups?: number[]
}

/** Contiguous XYZ positions and counterclockwise triangle indices, in scene units. */
export interface IndexedMesh {
  positions: Float32Array
  indices: Uint32Array
  /** Optional CAD surface ranges, measured in entries of the index buffer. */
  faces?: readonly { start: number; count: number }[]
}

export interface IndexedMeshOptions {
  /** Merge coincident positions on a grid in scene units. True uses a 0.000001 grid. */
  weld?: boolean | number
  /** Use contiguous CAD face ranges as one smoothing group per surface. */
  faceGroups?: boolean
}

function surfaceGroups({ faces, indices }: IndexedMesh) {
  if (!Array.isArray(faces)) throw new TypeError("Expected CAD face ranges")
  const groups = new Array<number>(indices.length / 3)
  let offset = 0
  for (let i = 0; i < faces.length; i++) {
    const { start, count } = faces[i]
    if (
      start !== offset ||
      !Number.isSafeInteger(count) ||
      count < 0 ||
      count % 3 ||
      start + count > indices.length
    )
      throw new RangeError("Invalid CAD face range " + i)
    offset += count
    groups.fill(i + 1, start / 3, offset / 3)
  }
  if (offset !== indices.length) throw new RangeError("CAD face ranges must cover all triangles")
  return groups
}

/** Copy packed triangle buffers, optionally joining split vertices at CAD patch boundaries. */
export function fromIndexedMesh(
  input: IndexedMesh,
  { weld = false, faceGroups = false }: IndexedMeshOptions = {},
): Mesh {
  const { positions, indices } = input
  const size = positions.length / 3,
    count = indices.length / 3
  checkSize(size, count)
  const groups = faceGroups ? surfaceGroups(input) : undefined
  const vertices: Vec3[] = [],
    faces = new Array<number[]>(count)
  const grid = typeof weld === "boolean" ? 1e-6 : weld
  if (!Number.isFinite(grid) || grid <= 0) throw new RangeError("Expected a positive finite weld grid")
  const remap = weld === false ? undefined : new Uint32Array(size)
  const cells = new Map<string, number>()
  function cell(x: number) {
    const index = Math.round(x / grid)
    // At this magnitude the grid can be finer than the input's Float32 spacing.
    return Number.isSafeInteger(index) ? index : "v" + x
  }
  for (let i = 0; i < size; i++) {
    const x = positions[3 * i],
      y = positions[3 * i + 1],
      z = positions[3 * i + 2]
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z))
      throw new TypeError("vertex " + i + " must be three finite numbers")
    if (remap) {
      const key = cell(x) + "," + cell(y) + "," + cell(z)
      const shared = cells.get(key)
      if (shared !== undefined) {
        remap[i] = shared
        continue
      }
      remap[i] = vertices.length
      cells.set(key, vertices.length)
    }
    vertices.push([x, y, z])
  }
  for (let i = 0; i < count; i++) {
    const a = indices[3 * i],
      b = indices[3 * i + 1],
      c = indices[3 * i + 2]
    const f = remap ? [remap[a], remap[b], remap[c]] : [a, b, c]
    checkFace(f, i, vertices.length)
    faces[i] = f
  }
  return { vertices, faces, ...(groups && { smoothingGroups: groups }) }
}

/** Triangulate polygons and copy the geometry into a pair of portable buffers. */
export function toIndexedMesh(mesh: Mesh): IndexedMesh {
  validateMesh(mesh)
  const count = mesh.faces.reduce((n, face) => n + face.length - 2, 0)
  checkSize(mesh.vertices.length, count)
  const positions = new Float32Array(mesh.vertices.length * 3),
    indices = new Uint32Array(count * 3)
  mesh.vertices.forEach((v, i) => positions.set(v, i * 3))
  if (!positions.every(Number.isFinite)) throw new RangeError("Position exceeds Float32 range")
  let offset = 0
  for (const triangle of triangles(mesh)) {
    indices.set(triangle.indices, offset)
    offset += 3
  }
  return { positions, indices }
}

export function checkSize(vertices: number, faces: number) {
  integer(vertices, "vertex count", 0, 2_000_000)
  integer(faces, "face count", 0, 2_000_000)
}

function checkFace(f: number[], i: number, size: number) {
  const label = "vertex index at face " + i
  for (const v of f) integer(v, label, 0, size - 1)
  const duplicate =
    f.length === 3 ? f[0] === f[1] || f[1] === f[2] || f[2] === f[0] : new Set(f).size !== f.length
  if (duplicate) throw new Error("Repeated vertex index at face " + i)
}

export function validateMesh(mesh: Mesh): Mesh {
  if (!mesh || !Array.isArray(mesh.vertices) || !Array.isArray(mesh.faces))
    throw new TypeError("Expected mesh vertices and faces")
  const { vertices, faces, materials, smooth, smoothingGroups } = mesh
  checkSize(vertices.length, faces.length)
  for (let i = 0; i < vertices.length; i++) vector(vertices[i], "vertex " + i)
  for (let i = 0; i < faces.length; i++) {
    const f = faces[i]
    if (!Array.isArray(f) || f.length < 3 || f.length > 65536)
      throw new RangeError("Invalid polygon size at face " + i)
    checkFace(f, i, vertices.length)
  }
  if (
    materials !== undefined &&
    (!Array.isArray(materials) ||
      materials.length !== faces.length ||
      materials.some((m) => typeof m !== "string"))
  )
    throw new TypeError("Expected one material name per face")
  if (
    smooth !== undefined &&
    typeof smooth !== "boolean" &&
    (!Array.isArray(smooth) || smooth.length !== faces.length || smooth.some((x) => typeof x !== "boolean"))
  )
    throw new TypeError("Expected smooth flag or one flag per face")
  if (
    smoothingGroups !== undefined &&
    (!Array.isArray(smoothingGroups) ||
      smoothingGroups.length !== faces.length ||
      smoothingGroups.some((group) => !Number.isSafeInteger(group) || group < 0))
  )
    throw new TypeError("Expected one non-negative integer smoothing group per face")
  return mesh
}
export function smoothingGroup(mesh: Mesh, i: number) {
  const group = mesh.smoothingGroups?.[i] ?? 0
  const smooth = Array.isArray(mesh.smooth) ? mesh.smooth[i] : mesh.smooth
  return (smooth ?? group > 0) ? group || 1 : 0
}
export const isSmooth = (mesh: Mesh, i: number) => smoothingGroup(mesh, i) !== 0

export function faceNormal(vertices: readonly Readonly<Vec3>[], face: readonly number[]): Vec3 {
  let n: Vec3 = [0, 0, 0]
  const a = vertices[face[0]]
  for (let i = 2; i < face.length; i++)
    n = add(n, cross(sub(vertices[face[i - 1]], a), sub(vertices[face[i]], a)))
  return unit(n)
}
function cornerAngle(vertices: Vec3[], face: number[], i: number) {
  const v = vertices[face[i]]
  const a = unit(sub(vertices[face[(i + face.length - 1) % face.length]], v)),
    b = unit(sub(vertices[face[(i + 1) % face.length]], v))
  return Math.acos(Math.max(-1, Math.min(1, dot(a, b))))
}
/** Corner-angle weighting keeps an irregular fan from biasing a smooth normal. */
export function vertexNormals(mesh: Mesh): Vec3[] {
  const out = mesh.vertices.map((): Vec3 => [0, 0, 0])
  for (const f of mesh.faces) {
    const n = faceNormal(mesh.vertices, f)
    for (let i = 0; i < f.length; i++) {
      const k = f[i]
      out[k] = add(out[k], mul(n, cornerAngle(mesh.vertices, f, i)))
    }
  }
  return out.map(unit)
}

type Fan = { id: number; normal: Vec3; parent?: Fan }
function root(fan: Fan): Fan {
  while (fan.parent) {
    fan.parent = fan.parent.parent ?? fan.parent
    fan = fan.parent
  }
  return fan
}

/** Join smooth corners only across manifold edges. A single vertex can have several normals. */
export function smoothNormals(mesh: Mesh, matrix?: Mat4) {
  if (!mesh.smooth && !mesh.smoothingGroups) return
  if (Array.isArray(mesh.smooth) && !mesh.smooth.some(Boolean)) return
  const { vertices, faces } = mesh
  const size = vertices.length
  const owners = new Map<number, number>(),
    corners = new Map<number, Fan>()
  const at = (face: number, vertex: number) => root(corners.get(face * size + vertex)!)
  for (const [face, f] of faces.entries()) {
    const normal = isSmooth(mesh, face) && faceNormal(vertices, f)
    for (let i = 0; i < f.length; i++) {
      const v = f[i],
        edge = v * size + f[(i + 1) % f.length]
      // A repeated directed edge marks a non-manifold or inconsistently wound seam.
      owners.set(edge, owners.has(edge) ? -1 : face)
      if (normal) {
        const id = face * size + v
        corners.set(id, { id, normal: mul(normal, cornerAngle(vertices, f, i)) })
      }
    }
  }
  for (const [edge, face] of owners) {
    const a = Math.floor(edge / size),
      b = edge % size
    if (a > b || face < 0 || !isSmooth(mesh, face)) continue
    const other = owners.get(b * size + a)
    if (other === undefined || other < 0 || smoothingGroup(mesh, face) !== smoothingGroup(mesh, other))
      continue
    for (const vertex of [a, b]) {
      const x = at(face, vertex),
        y = at(other, vertex)
      if (x !== y) {
        y.parent = x
        x.normal = add(x.normal, y.normal)
      }
    }
  }
  // Transform normals after smoothing in local space, as a GLB consumer does.
  const column = (i: number): Vec3 => [matrix![i], matrix![i + 1], matrix![i + 2]]
  const cofactor = matrix && [
    cross(column(4), column(8)),
    cross(column(8), column(0)),
    cross(column(0), column(4)),
  ]
  const sign = matrix && determinant(matrix) < 0 ? -1 : 1
  for (const fan of corners.values()) {
    if (fan.parent) continue
    const [x, y, z] = fan.normal
    fan.normal = cofactor
      ? unit(add(add(mul(cofactor[0], sign * x), mul(cofactor[1], sign * y)), mul(cofactor[2], sign * z)))
      : unit(fan.normal)
  }
  return at
}
export type Triangle = [number, number, number]
/** Project onto the dominant plane, preserving the polygon's original winding. */
export function triangulateFace(v: Vec3[], f: number[]): Triangle[] {
  if (f.length === 3) return [[f[0], f[1], f[2]]]
  const normal = faceNormal(v, f),
    abs = normal.map(Math.abs),
    axis = abs.indexOf(Math.max(...abs))
  const x = (axis + 1) % 3,
    y = (axis + 2) % 3,
    sign = Math.sign(normal[axis])
  if (!sign) {
    // A zero scale can collapse a valid animated face to a segment or point.
    const a = v[f[0]],
      axis = f.map((i) => sub(v[i], a)).find((p) => dot(p, p) > 0)
    if (!axis || f.every((i) => !Math.hypot(...cross(axis, sub(v[i], a)))))
      return f.slice(2).map((c, i) => [f[0], f[i + 1], c])
    throw new Error("Cannot triangulate a polygon with zero area")
  }
  const turn = (a: number, b: number, c: number) =>
    sign * ((v[b][x] - v[a][x]) * (v[c][y] - v[a][y]) - (v[b][y] - v[a][y]) * (v[c][x] - v[a][x]))
  const pending = f.slice(),
    out: Triangle[] = []
  if (f.every((a, i) => turn(a, f[(i + 1) % f.length], f[(i + 2) % f.length]) > 0)) {
    for (let i = 2; i < f.length; i++) out.push([f[0], f[i - 1], f[i]])
    return out
  }
  if (f.length > 4096) throw new RangeError("Concave polygons support up to 4096 corners")
  while (pending.length > 3) {
    const size = pending.length
    for (let i = 0; i < size; i++) {
      const a = pending[(i + size - 1) % size],
        b = pending[i],
        c = pending[(i + 1) % size]
      if (turn(a, b, c) <= 0) continue
      if (
        pending.some(
          (p) =>
            p !== a && p !== b && p !== c && turn(a, b, p) >= 0 && turn(b, c, p) >= 0 && turn(c, a, p) >= 0,
        )
      )
        continue
      out.push([a, b, c])
      pending.splice(i, 1)
      break
    }
    if (pending.length === size) throw new Error("Cannot triangulate polygon. Check for intersecting edges")
  }
  out.push([pending[0], pending[1], pending[2]])
  return out
}
export function* triangles(mesh: Mesh) {
  for (let face = 0; face < mesh.faces.length; face++)
    for (const indices of triangulateFace(mesh.vertices, mesh.faces[face])) yield { face, indices }
}
export function remapFaces(mesh: Mesh, vertices: Vec3[], faces: number[][], source: number[]): Mesh {
  const out: Mesh = { vertices, faces }
  if (mesh.materials) out.materials = source.map((i) => mesh.materials![i])
  if (mesh.smoothingGroups) out.smoothingGroups = source.map((i) => mesh.smoothingGroups![i])
  if (mesh.smooth !== undefined)
    out.smooth = Array.isArray(mesh.smooth) ? source.map((i) => isSmooth(mesh, i)) : mesh.smooth
  return out
}
export function triangulate(mesh: Mesh): Mesh {
  const faces: number[][] = [],
    source: number[] = []
  for (const { face, indices } of triangles(validateMesh(mesh))) {
    faces.push(indices)
    source.push(face)
  }
  return remapFaces(
    mesh,
    mesh.vertices.map((p) => [...p]),
    faces,
    source,
  )
}
export function transformMesh(mesh: Mesh, matrix: Mat4): Mesh {
  const invert = determinant(matrix) < 0
  return {
    ...mesh,
    vertices: mesh.vertices.map((v) => point(matrix, v)),
    faces: mesh.faces.map((f) => (invert ? f.slice().reverse() : f.slice())),
    ...(mesh.materials && { materials: mesh.materials.slice() }),
    ...(mesh.smoothingGroups && { smoothingGroups: mesh.smoothingGroups.slice() }),
    ...(Array.isArray(mesh.smooth) && { smooth: mesh.smooth.slice() }),
  }
}
export function joinMeshes(meshes: readonly Mesh[]): Mesh {
  return assemble(meshes)
}
export function arrayMesh(mesh: Mesh, count: number, offset: Vec3): Mesh {
  checkSize(mesh.vertices.length * count, mesh.faces.length * count)
  return assemble(Array<Mesh>(count).fill(mesh), offset)
}
function assemble(meshes: readonly Mesh[], translation?: Vec3): Mesh {
  const vertices: Vec3[] = [],
    faces: number[][] = [],
    smooth: boolean[] = [],
    groups: number[] | undefined = meshes.some((m) => m.smoothingGroups) ? [] : undefined,
    materials: string[] = []
  for (const [i, mesh] of meshes.entries()) {
    const offset = vertices.length
    checkSize(offset + mesh.vertices.length, faces.length + mesh.faces.length)
    const delta = translation && vector(mul(translation, i), "location")
    for (const v of mesh.vertices) vertices.push(delta ? add(v, delta) : [...v])
    mesh.faces.forEach((f, i) => {
      faces.push(f.map((j) => j + offset))
      smooth.push(isSmooth(mesh, i))
      groups?.push(smoothingGroup(mesh, i))
      materials.push(mesh.materials?.[i] ?? "")
    })
  }
  return {
    vertices,
    faces,
    smooth,
    ...(groups && { smoothingGroups: groups }),
    ...(materials.some(Boolean) ? { materials } : {}),
  }
}
export const edgeKey = (a: number, b: number) => (a < b ? a + ":" + b : b + ":" + a)
export function meshStats(mesh: Mesh) {
  const { vertices, faces } = validateMesh(mesh)
  // At the mesh limit, even the largest vertex pair fits in a safe integer.
  const edges = new Map<number, { count: number; balance: number }>()
  let area = 0,
    signedVolume = 0,
    triangleCount = 0,
    boundaryEdges = 0,
    nonManifoldEdges = 0,
    inconsistentEdges = 0
  // Using a nearby reference point avoids catastrophic cancellation after large translations.
  const reference = vertices[0]
  function measure(f: number[]) {
    const a = vertices[f[0]],
      b = vertices[f[1]],
      c = vertices[f[2]]
    area += Math.hypot(...cross(sub(b, a), sub(c, a))) / 2
    signedVolume += dot(sub(a, reference), cross(sub(b, reference), sub(c, reference))) / 6
    triangleCount++
  }
  for (const f of faces) {
    for (let i = 0; i < f.length; i++) {
      const a = f[i],
        b = f[(i + 1) % f.length]
      const key = Math.min(a, b) * vertices.length + Math.max(a, b)
      const edge = edges.get(key),
        direction = a < b ? 1 : -1
      if (edge) {
        edge.count++
        edge.balance += direction
      } else edges.set(key, { count: 1, balance: direction })
    }
    if (f.length === 3) measure(f)
    else for (const triangle of triangulateFace(vertices, f)) measure(triangle)
  }
  for (const { count, balance } of edges.values()) {
    if (count === 1) boundaryEdges++
    else if (count > 2) nonManifoldEdges++
    else if (balance) inconsistentEdges++
  }
  const closed = !!triangleCount && !boundaryEdges && !nonManifoldEdges && !inconsistentEdges
  return {
    vertices: mesh.vertices.length,
    edges: edges.size,
    faces: mesh.faces.length,
    triangles: triangleCount,
    bounds: bounds(mesh.vertices),
    area,
    closed,
    boundaryEdges,
    nonManifoldEdges,
    inconsistentEdges,
    volume: closed ? Math.abs(signedVolume) : null,
  }
}
