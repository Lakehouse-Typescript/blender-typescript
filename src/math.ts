/** Right-handed coordinates, +Z up, XYZ Euler angles in radians. */
export type Vec3 = [number, number, number]
export type Quaternion = [number, number, number, number]
/** Column-major, with translation in elements 12–14. */
export type Mat4 = [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
]
export interface Transform {
  location?: Vec3
  rotation?: Vec3
  scale?: Vec3
}
export interface Bounds {
  min: Vec3
  max: Vec3
}

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const sub = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => [
  a[0] - b[0],
  a[1] - b[1],
  a[2] - b[2],
]
export const mul = (v: Vec3, k: number): Vec3 => [v[0] * k, v[1] * k, v[2] * k]
export const hadamard = (a: Vec3, b: Vec3): Vec3 => [a[0] * b[0], a[1] * b[1], a[2] * b[2]]
export const mix = (a: Vec3, b: Vec3, t: number): Vec3 => add(mul(a, 1 - t), mul(b, t))
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
export function unit(a: Vec3): Vec3 {
  const len = Math.hypot(...a)
  return len ? mul(a, 1 / len) : [0, 0, 0]
}
export function finite(n: number, name: string, min = -Infinity, max = Infinity): number {
  if (!Number.isFinite(n) || n < min || n > max)
    throw new RangeError(name + " must be finite in [" + min + ", " + max + "]")
  return n
}
export function integer(n: number, name: string, min: number, max: number): number {
  if (!Number.isInteger(n)) throw new RangeError(name + " must be an integer")
  return finite(n, name, min, max)
}
export function vector(v: Vec3, name: string): Vec3 {
  if (
    !Array.isArray(v) ||
    v.length !== 3 ||
    !Number.isFinite(v[0]) ||
    !Number.isFinite(v[1]) ||
    !Number.isFinite(v[2])
  )
    throw new TypeError(name + " must be three finite numbers")
  return v
}
export function quaternion([x, y, z]: Vec3): Quaternion {
  const a = Math.cos(x / 2),
    b = Math.sin(x / 2),
    c = Math.cos(y / 2),
    d = Math.sin(y / 2),
    e = Math.cos(z / 2),
    f = Math.sin(z / 2)
  return [b * c * e - a * d * f, a * d * e + b * c * f, a * c * f - b * d * e, a * c * e + b * d * f]
}
export function compose({
  location = [0, 0, 0],
  rotation = [0, 0, 0],
  scale = [1, 1, 1],
}: Transform = {}): Mat4 {
  const [x, y, z, w] = quaternion(vector(rotation, "rotation"))
  const [a, b, c] = vector(scale, "scale")
  return [
    (1 - 2 * (y * y + z * z)) * a,
    2 * (x * y + w * z) * a,
    2 * (x * z - w * y) * a,
    0,
    2 * (x * y - w * z) * b,
    (1 - 2 * (x * x + z * z)) * b,
    2 * (y * z + w * x) * b,
    0,
    2 * (x * z + w * y) * c,
    2 * (y * z - w * x) * c,
    (1 - 2 * (x * x + y * y)) * c,
    0,
    ...vector(location, "location"),
    1,
  ]
}
export function multiply(a: Mat4, b: Mat4): Mat4 {
  const out = compose()
  for (let i = 0; i < 16; i++) {
    const r = i % 4,
      c = i - r
    out[i] = a[r] * b[c] + a[4 + r] * b[c + 1] + a[8 + r] * b[c + 2] + a[12 + r] * b[c + 3]
  }
  return out
}
export function direction(m: Mat4, [x, y, z]: Vec3): Vec3 {
  return [m[0] * x + m[4] * y + m[8] * z, m[1] * x + m[5] * y + m[9] * z, m[2] * x + m[6] * y + m[10] * z]
}
export const origin = (m: Mat4): Vec3 => [m[12], m[13], m[14]]
export const point = (m: Mat4, v: Vec3): Vec3 => add(direction(m, v), origin(m))
export function determinant(m: Mat4): number {
  return (
    m[0] * (m[5] * m[10] - m[6] * m[9]) -
    m[4] * (m[1] * m[10] - m[2] * m[9]) +
    m[8] * (m[1] * m[6] - m[2] * m[5])
  )
}
/** Aim a Blender camera or sun down its local -Z axis, with local +Y up. */
export function lookAt(from: Vec3, target: Vec3): Vec3 {
  const [x, y, z] = sub(vector(target, "target"), vector(from, "location"))
  const h = Math.hypot(x, y)
  if (!h && !z) throw new RangeError("lookAt needs two distinct points")
  return [Math.atan2(h, -z), 0, h ? Math.atan2(-x, y) : 0]
}
export function bounds(points: Iterable<Vec3>): Bounds | null {
  const min: Vec3 = [Infinity, Infinity, Infinity],
    max: Vec3 = [-Infinity, -Infinity, -Infinity]
  for (const v of points)
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], v[i])
      max[i] = Math.max(max[i], v[i])
    }
  return min[0] === Infinity ? null : { min, max }
}
