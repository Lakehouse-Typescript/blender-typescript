import { add, finite, integer, mul, sub, unit, vector, type Vec3 } from "./math.js"
import { checkSize, edgeKey, triangulateFace, type Mesh } from "./mesh.js"

const tau = Math.PI * 2
function positive(n: number, name: string) {
  return finite(n, name, Number.MIN_VALUE)
}
function segments(n: number, min = 3) {
  return integer(n, "segments", min, 4096)
}
export function cube(size = 2): Mesh {
  positive(size, "size")
  return box([size, size, size])
}
export function box(size: Vec3, radius = 0, steps = 3): Mesh {
  vector(size, "box size").forEach((n) => positive(n, "dimension"))
  const half = mul(size, 0.5)
  finite(radius, "corner radius", 0, Math.min(...half))
  integer(steps, "corner steps", 1, 64)
  const core = half.map((v) => v - radius)
  const coords = half.map((h, k) => {
    if (!radius) return [-h, h]
    const end = Array.from({ length: steps + 1 }, (_, i) =>
      i === steps ? h : core[k] + (radius * i) / steps,
    )
    return [
      ...end
        .slice(core[k] === 0 ? 1 : 0)
        .reverse()
        .map((x) => -x),
      ...end,
    ]
  })
  const vertices: Vec3[] = [],
    faces: number[][] = [],
    ids = new Map<string, number>()
  function index(v: Vec3) {
    const key = v.join(),
      cached = ids.get(key)
    if (cached !== undefined) return cached
    const center = v.map((x, i) => Math.max(-core[i], Math.min(core[i], x))) as Vec3
    const id = vertices.length
    vertices.push(radius ? add(center, mul(unit(sub(v, center)), radius)) : v)
    ids.set(key, id)
    return id
  }
  for (let z = 0; z < 3; z++)
    for (const sign of [-1, 1]) {
      const x = (z + 1) % 3,
        y = (z + 2) % 3
      const at = (i: number, j: number) => {
        const v: Vec3 = [0, 0, 0]
        v[x] = coords[x][i]
        v[y] = coords[y][j]
        v[z] = sign * half[z]
        return index(v)
      }
      for (let i = 1; i < coords[x].length; i++)
        for (let j = 1; j < coords[y].length; j++) {
          const f = [at(i - 1, j - 1), at(i, j - 1), at(i, j), at(i - 1, j)]
          faces.push(sign > 0 ? f : f.reverse())
        }
    }
  return { vertices, faces, smooth: radius > 0 }
}
export function grid(x = 2, y = 2, size = 2): Mesh {
  segments(x, 2)
  segments(y, 2)
  positive(size, "size")
  checkSize(x * y, (x - 1) * (y - 1))
  const vertices: Vec3[] = [],
    faces: number[][] = []
  for (let j = 0; j < y; j++)
    for (let i = 0; i < x; i++) {
      const k = vertices.length
      vertices.push([(i / (x - 1) - 0.5) * size, (j / (y - 1) - 0.5) * size, 0])
      if (i && j) faces.push([k - x - 1, k - x, k, k - 1])
    }
  return { vertices, faces }
}
export const plane = (size = 2) => grid(2, 2, size)
export type ProfilePoint = [number, number]
/** Revolve a [radius, height] profile from bottom to top about +Z. */
export function lathe(profile: readonly Readonly<ProfilePoint>[], count = 32, closed = false): Mesh {
  segments(count)
  if (profile.length < 2 || (closed && profile.length < 3)) throw new Error("A lathe needs a profile")
  checkSize(profile.length * count, profile.length * count)
  const vertices: Vec3[] = [],
    faces: number[][] = []
  const rings = profile.map(([r, z]) => {
    finite(r, "radius", 0)
    finite(z, "height")
    if (!r) return [vertices.push([0, 0, z]) - 1]
    return Array.from({ length: count }, (_, i) => {
      const t = (tau * i) / count
      return vertices.push([r * Math.cos(t), r * Math.sin(t), z]) - 1
    })
  })
  for (let j = 1; j < rings.length + Number(closed); j++) {
    const a = rings[j - 1],
      b = rings[j % rings.length]
    if (a.length === 1 && b.length === 1) throw new Error("Adjacent points on the lathe axis")
    for (let i = 0; i < count; i++) {
      const next = (i + 1) % count
      faces.push(
        a.length === 1
          ? [a[0], b[next], b[i]]
          : b.length === 1
            ? [a[i], a[next], b[0]]
            : [a[i], a[next], b[next], b[i]],
      )
    }
  }
  return { vertices, faces, smooth: true }
}
export function cone(radius1 = 1, radius2 = 0, depth = 2, count = 32): Mesh {
  positive(depth, "depth")
  const mesh = lathe(
    [
      [radius1, -depth / 2],
      [radius2, depth / 2],
    ],
    count,
  )
  const ring = Array.from({ length: count }, (_, i) => i)
  if (radius1) mesh.faces.push(ring.slice().reverse())
  if (radius2) mesh.faces.push(ring.map((i) => i + (radius1 ? count : 1)))
  mesh.smooth = false
  return mesh
}
export const cylinder = (radius = 1, depth = 2, count = 32) => cone(radius, radius, depth, count)
export function uvSphere(radius = 1, count = 32, rings = 16): Mesh {
  positive(radius, "radius")
  segments(rings, 2)
  const profile: ProfilePoint[] = [[0, -radius]]
  for (let j = 1; j < rings; j++) {
    const t = (Math.PI * j) / rings
    profile.push([radius * Math.sin(t), -radius * Math.cos(t)])
  }
  profile.push([0, radius])
  return lathe(profile, count)
}
export function torus(major = 1, minor = 0.25, n = 48, m = 12): Mesh {
  positive(major, "major radius")
  positive(minor, "minor radius")
  segments(m)
  if (minor >= major) throw new Error("Minor radius must be smaller than major radius")
  return lathe(
    Array.from({ length: m }, (_, i) => [
      major + minor * Math.cos((tau * i) / m),
      minor * Math.sin((tau * i) / m),
    ]),
    n,
    true,
  )
}
export function icoSphere(radius = 1, subdivisions = 2): Mesh {
  positive(radius, "radius")
  integer(subdivisions, "subdivisions", 1, 8)
  const vertices: Vec3[] = [
    [0, 0, -1],
    [0, 0, 1],
  ]
  let faces: number[][] = []
  for (let i = 0; i < 10; i++) {
    const a = (tau * i) / 10 - Math.PI
    vertices.push(mul([2 * Math.cos(a), 2 * Math.sin(a), i % 2 ? 1 : -1], 1 / Math.sqrt(5)))
  }
  for (let i = 0; i < 10; i += 2) {
    const a = i + 2,
      b = a + 1,
      c = 2 + ((i + 2) % 10),
      d = c + 1
    faces.push([0, c, a], [a, c, b], [b, c, d], [1, b, d])
  }
  for (let step = 1; step < subdivisions; step++) {
    const map = new Map<string, number>()
    const mid = (a: number, b: number) => {
      const key = edgeKey(a, b),
        cached = map.get(key)
      if (cached !== undefined) return cached
      // Project once after all planar cuts so quarter points stay evenly spaced.
      const id = vertices.push(mul(add(vertices[a], vertices[b]), 0.5)) - 1
      map.set(key, id)
      return id
    }
    faces = faces.flatMap(([a, b, c]) => {
      const d = mid(a, b),
        e = mid(b, c),
        f = mid(c, a)
      return [
        [a, d, f],
        [b, e, d],
        [c, f, e],
        [d, e, f],
      ]
    })
  }
  return { vertices: vertices.map((p) => mul(unit(p), radius)), faces, smooth: true }
}
function checkOutline(points: Vec3[]) {
  const n = points.length
  const side = (a: Vec3, b: Vec3, p: Vec3) =>
    Math.sign((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]))
  // Adjacent edges share a corner. Every other pair must be disjoint, even at a single point.
  for (let i = 0; i < n; i++) {
    const a = points[i],
      b = points[(i + 1) % n]
    const minX = Math.min(a[0], b[0]),
      maxX = Math.max(a[0], b[0])
    const minY = Math.min(a[1], b[1]),
      maxY = Math.max(a[1], b[1])
    for (let j = i + 2; j < (i ? n : n - 1); j++) {
      const c = points[j],
        d = points[(j + 1) % n]
      if (
        Math.max(c[0], d[0]) < minX ||
        Math.min(c[0], d[0]) > maxX ||
        Math.max(c[1], d[1]) < minY ||
        Math.min(c[1], d[1]) > maxY
      )
        continue
      if (side(a, b, c) * side(a, b, d) <= 0 && side(c, d, a) * side(c, d, b) <= 0)
        throw new Error("Extrusion requires a simple outline. Edges " + i + " and " + j + " intersect")
    }
  }
}

/** Extrude a simple XY polygon, centered on the Z origin. */
export function extrude(outline: readonly Readonly<ProfilePoint>[], depth = 1): Mesh {
  positive(depth, "depth")
  const n = integer(outline.length, "outline length", 3, 4096)
  const vertices: Vec3[] = outline.map(([x, y]) => [finite(x, "x"), finite(y, "y"), -depth / 2])
  const ring = vertices.map((_, i) => i)
  const [x0, y0] = vertices[0]
  let area = 0
  for (let i = 0; i < n; i++) {
    const [x, y] = vertices[i],
      [u, v] = vertices[(i + 1) % n]
    area += (x - x0) * (v - y0) - (u - x0) * (y - y0)
  }
  if (!area || new Set(vertices.map((p) => p.join())).size !== n)
    throw new Error("Extrusion requires distinct points and nonzero area")
  checkOutline(vertices)
  if (area < 0) ring.reverse()
  triangulateFace(vertices, ring)
  for (let i = 0; i < n; i++) vertices.push([vertices[i][0], vertices[i][1], depth / 2])
  const faces = [ring.slice().reverse(), ring.map((i) => i + n)]
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % n]
    faces.push([a, b, b + n, a + n])
  })
  return { vertices, faces }
}
