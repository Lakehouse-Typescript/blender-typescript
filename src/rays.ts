import { add, dot, finite, mul, sub, unit, vector, type Vec3 } from "./math.js"
import { faceNormal, isSmooth, smoothNormals, triangles } from "./mesh.js"
import { evaluate, materialAt, type EvaluatedScene, type Material, type SceneData } from "./scene.js"

interface Facet {
  a: Vec3
  ab: Vec3
  ac: Vec3
  center: Vec3
  lo: Vec3
  hi: Vec3
  normal: Vec3
  normals?: [Vec3, Vec3, Vec3]
  material: Material
  object: string
  face: number
}
interface Hit {
  t: number
  u: number
  v: number
  facet: Facet
}
export interface Intersection {
  distance: number
  location: Vec3
  normal: Vec3
  face: number
  object: string
  material: Material
}

function build(facets: Facet[]) {
  const nodes: number[] = []
  const area = (x: number, y: number, z: number) => x * y + y * z + z * x
  function split(start: number, end: number): number {
    const id = nodes.length
    let x = Infinity,
      y = Infinity,
      z = Infinity,
      X = -Infinity,
      Y = -Infinity,
      Z = -Infinity
    for (let i = start; i < end; i++) {
      const { lo, hi } = facets[i]
      x = Math.min(x, lo[0])
      y = Math.min(y, lo[1])
      z = Math.min(z, lo[2])
      X = Math.max(X, hi[0])
      Y = Math.max(Y, hi[1])
      Z = Math.max(Z, hi[2])
    }
    nodes.push(x, y, z, X, Y, Z, start, end, 0, 0, 0)
    if (end - start <= 4) return id
    // Choose the lowest cost split by sweeping surface areas along all three axes.
    const sorted = facets.slice(start, end),
      left = new Float64Array(sorted.length)
    let best = Infinity,
      axis = 0,
      middle = 0
    for (let k = 0; k < 3; k++) {
      sorted.sort((a, b) => a.center[k] - b.center[k])
      x = y = z = Infinity
      X = Y = Z = -Infinity
      for (let i = 0; i < sorted.length - 1; i++) {
        const { lo, hi } = sorted[i]
        x = Math.min(x, lo[0])
        y = Math.min(y, lo[1])
        z = Math.min(z, lo[2])
        X = Math.max(X, hi[0])
        Y = Math.max(Y, hi[1])
        Z = Math.max(Z, hi[2])
        left[i] = area(X - x, Y - y, Z - z) * (i + 1)
      }
      x = y = z = Infinity
      X = Y = Z = -Infinity
      for (let i = sorted.length - 1; i >= 1; i--) {
        const { lo, hi } = sorted[i]
        x = Math.min(x, lo[0])
        y = Math.min(y, lo[1])
        z = Math.min(z, lo[2])
        X = Math.max(X, hi[0])
        Y = Math.max(Y, hi[1])
        Z = Math.max(Z, hi[2])
        const cost = left[i - 1] + area(X - x, Y - y, Z - z) * (sorted.length - i)
        if (cost < best) {
          best = cost
          axis = k
          middle = i
        }
      }
    }
    sorted.sort((a, b) => a.center[axis] - b.center[axis])
    for (let i = 0; i < sorted.length; i++) facets[start + i] = sorted[i]
    if (!middle || middle < sorted.length / 64 || middle > (sorted.length * 63) / 64)
      middle = sorted.length >>> 1
    nodes[id + 8] = axis
    nodes[id + 9] = split(start, start + middle)
    nodes[id + 10] = split(start + middle, end)
    return id
  }
  split(0, facets.length)
  const coords = new Float64Array(facets.length * 9)
  for (let i = 0; i < facets.length; i++) {
    const { a, ab, ac } = facets[i]
    coords.set(a, i * 9)
    coords.set(ab, i * 9 + 3)
    coords.set(ac, i * 9 + 6)
  }
  return { nodes: new Float64Array(nodes), coords }
}
/** A reusable acceleration structure for a single evaluated frame. */
export class Raycaster {
  private readonly facets: Facet[] = []
  private readonly root: ReturnType<typeof build>
  private readonly stack: number[] = []
  constructor({ objects, scene }: EvaluatedScene) {
    for (const { object, mesh, matrix } of objects) {
      if (object.type !== "mesh" || object.hidden || !mesh) continue
      const normals = smoothNormals(object.mesh, matrix)
      let prev = -1,
        n: Vec3 = [0, 0, 0]
      for (const { indices, face } of triangles(mesh)) {
        const [a, b, c] = indices.map((i) => mesh.vertices[i])
        const ab = sub(b, a),
          ac = sub(c, a)
        if (prev !== face) {
          n = faceNormal(mesh.vertices, mesh.faces[face])
          prev = face
        }
        const lo: Vec3 = [0, 0, 0],
          hi: Vec3 = [0, 0, 0]
        for (let k = 0; k < 3; k++) {
          lo[k] = Math.min(a[k], b[k], c[k])
          hi[k] = Math.max(a[k], b[k], c[k])
        }
        this.facets.push({
          object: object.name,
          face,
          a,
          ab,
          ac,
          lo,
          hi,
          center: mul(add(lo, hi), 0.5),
          normal: n,
          normals:
            normals && isSmooth(mesh, face)
              ? [
                  normals(face, indices[0]).normal,
                  normals(face, indices[1]).normal,
                  normals(face, indices[2]).normal,
                ]
              : undefined,
          material: materialAt(scene, object, face),
        })
      }
    }
    this.root = build(this.facets)
  }

  private trace(o: Vec3, d: Vec3, near: number, far: number, any: boolean): Hit | undefined {
    const { nodes: b, coords: f } = this.root,
      stack = this.stack
    const ox = o[0],
      oy = o[1],
      oz = o[2],
      dx = d[0],
      dy = d[1],
      dz = d[2]
    const ix = 1 / dx,
      iy = 1 / dy,
      iz = 1 / dz
    let hit: Hit | undefined,
      top = 0
    stack[top++] = 0
    while (top) {
      const i = stack[--top]
      // A parallel ray lying exactly on a slab boundary has an unbounded interval.
      if (
        (!dx && (ox < b[i] || ox > b[i + 3])) ||
        (!dy && (oy < b[i + 1] || oy > b[i + 4])) ||
        (!dz && (oz < b[i + 2] || oz > b[i + 5]))
      )
        continue
      const tx = dx ? (b[i] - ox) * ix : -Infinity,
        tx2 = dx ? (b[i + 3] - ox) * ix : Infinity
      const ty = dy ? (b[i + 1] - oy) * iy : -Infinity,
        ty2 = dy ? (b[i + 4] - oy) * iy : Infinity
      const tz = dz ? (b[i + 2] - oz) * iz : -Infinity,
        tz2 = dz ? (b[i + 5] - oz) * iz : Infinity
      if (
        Math.max(near, Math.min(tx, tx2), Math.min(ty, ty2), Math.min(tz, tz2)) >
        Math.min(far, Math.max(tx, tx2), Math.max(ty, ty2), Math.max(tz, tz2))
      )
        continue
      if (b[i + 9]) {
        const sign = d[b[i + 8]] > 0
        stack[top++] = b[i + (sign ? 10 : 9)]
        stack[top++] = b[i + (sign ? 9 : 10)]
        continue
      }
      for (let k = b[i + 6]; k < b[i + 7]; k++) {
        // Two-sided Möller–Trumbore. Keep vector allocations outside the inner loop.
        const j = k * 9,
          ax = f[j + 3],
          ay = f[j + 4],
          az = f[j + 5],
          cx = f[j + 6],
          cy = f[j + 7],
          cz = f[j + 8]
        const px = dy * cz - dz * cy,
          py = dz * cx - dx * cz,
          pz = dx * cy - dy * cx
        const det = ax * px + ay * py + az * pz
        if (!det) continue
        const rx = ox - f[j],
          ry = oy - f[j + 1],
          rz = oz - f[j + 2]
        const u = (rx * px + ry * py + rz * pz) / det
        if (u < 0 || u > 1) continue
        const qx = ry * az - rz * ay,
          qy = rz * ax - rx * az,
          qz = rx * ay - ry * ax
        const v = (dx * qx + dy * qy + dz * qz) / det
        if (v < 0 || u + v > 1) continue
        const t = (cx * qx + cy * qy + cz * qz) / det
        if (t < near || t > far) continue
        far = t
        hit = { t, u, v, facet: this.facets[k] }
        if (any) return hit
      }
    }
    return hit
  }
  occluded(o: Vec3, d: Vec3, far = Infinity): boolean {
    return !!this.trace(o, d, 1e-6, far, true)
  }
  /** The direction must be a unit vector. */
  intersect(o: Vec3, d: Vec3, near = 1e-6, far = Infinity): Intersection | null {
    const hit = this.trace(o, d, near, far, false)
    if (!hit) return null
    const {
      t,
      u,
      v,
      facet: { normal, normals, object, face, material },
    } = hit
    let n = normal
    if (normals) {
      const [a, b, c] = normals
      n = unit(add(mul(a, 1 - u - v), add(mul(b, u), mul(c, v))))
      if (dot(n, n) < 0.5) n = normal
    }
    return { object, face, material, location: add(o, mul(d, t)), normal: n, distance: t }
  }
}
export function raycast(s: SceneData, origin: Vec3, direction: Vec3, frame = s.start, distance = Infinity) {
  vector(origin, "origin")
  vector(direction, "direction")
  if (!dot(direction, direction)) throw new Error("Expected nonzero ray direction")
  if (distance !== Infinity) finite(distance, "distance", 0)
  return new Raycaster(evaluate(s, frame)).intersect(origin, unit(direction), 0, distance)
}
