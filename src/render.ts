import {
  add,
  cross,
  direction,
  dot,
  finite,
  hadamard,
  integer,
  mix,
  mul,
  origin,
  sub,
  unit,
  type Mat4,
  type Vec3,
} from "./math.js"
import { encodePNG, type Image } from "./png.js"
import { Raycaster, type Intersection } from "./rays.js"
import { evaluate, type CameraObject, type EvaluatedScene, type SceneData } from "./scene.js"

export interface RenderOptions {
  width?: number
  height?: number
  frame?: number
  samples?: number
  seed?: number
  /** Diffuse occlusion radius in scene units. Zero disables this pass. */
  occlusion?: number
  /** Mirror bounces for reflective surfaces. */
  bounces?: number
  transparent?: boolean
  shadows?: boolean
  exposure?: number
  pass?: "beauty" | "normal" | "depth"
}
const white: Vec3 = [1, 1, 1],
  black: Vec3 = [0, 0, 0],
  pi = Math.PI
const clamp = (x: number) => Math.min(1, Math.max(x, 0))
function pixel(x: number) {
  const u = clamp(x)
  return Math.round(255 * (u <= 0.0031308 ? 12.92 * u : 1.055 * u ** (1 / 2.4) - 0.055))
}
const axis = (m: Mat4, k: number): Vec3 => unit([m[k], m[k + 1], m[k + 2]])
export function cameraSpan(camera: CameraObject, aspect: number) {
  const span =
    camera.projection === "orthographic"
      ? (camera.orthoScale ?? 6)
      : (camera.sensorWidth ?? 36) / (camera.lens ?? 50)
  const width = span * Math.min(1, aspect)
  return { width, height: width / aspect }
}
function cameraRays(camera: NonNullable<EvaluatedScene["camera"]>, w: number, h: number) {
  const { matrix, object } = camera,
    eye = origin(matrix),
    forward = mul(axis(matrix, 8), -1)
  const span = cameraSpan(object, w / h),
    right = mul(axis(matrix, 0), span.width / w),
    up = mul(axis(matrix, 4), span.height / h)
  if (!dot(forward, forward) || !dot(right, right) || !dot(up, up))
    throw new Error("Degenerate camera transform")
  return (x: number, y: number) => {
    const offset = add(mul(right, x - w / 2), mul(up, h / 2 - y))
    const ortho = object.projection === "orthographic"
    const d = ortho ? forward : unit(add(forward, offset))
    const scale = 1 / dot(forward, d)
    return {
      o: ortho ? add(eye, offset) : eye,
      d,
      near: (object.near ?? 0.1) * scale,
      far: (object.far ?? 1000) * scale,
      scale,
    }
  }
}
function lightSources({ objects }: EvaluatedScene) {
  return objects.flatMap(({ object: o, matrix: m }) => {
    if (o.type !== "light" || o.hidden) return []
    const size = o.size ?? (o.kind === "area" ? 1 : 0)
    return [
      {
        kind: o.kind,
        at: origin(m),
        normal: axis(m, 8),
        right: direction(m, [size, 0, 0]),
        up: direction(m, [0, size, 0]),
        radiance: mul(o.color ?? white, o.energy ?? (o.kind === "sun" ? 1 : 100)),
      },
    ]
  })
}
function hemisphere(normal: Vec3, u: number, v: number) {
  const t = unit(cross(normal, Math.abs(normal[2]) < 0.9 ? [0, 0, 1] : [0, 1, 0]))
  const r = Math.sqrt(u),
    angle = 2 * pi * v
  return add(
    add(mul(t, r * Math.cos(angle)), mul(cross(normal, t), r * Math.sin(angle))),
    mul(normal, Math.sqrt(1 - u)),
  )
}
function hash(i: number) {
  i = Math.imul(i ^ (i >>> 16), 0x7feb352d)
  i = Math.imul(i ^ (i >>> 15), 0x846ca68b)
  return ((i ^ (i >>> 16)) >>> 0) / 4294967296
}
function shadeFrame(e: EvaluatedScene, rays: Raycaster, opts: RenderOptions) {
  const lights = lightSources(e),
    ambient = e.scene.ambient,
    occlusion = finite(opts.occlusion ?? 0, "occlusion", 0)
  const shadows = opts.shadows !== false
  function shade(hit: Intersection, d: Vec3, remaining: number, random: () => number): Vec3 {
    const { location: p, material: m } = hit,
      n = dot(hit.normal, d) > 0 ? mul(hit.normal, -1) : hit.normal
    const eye = mul(d, -1),
      nv = clamp(dot(n, eye))
    // Move clear of the surface by a few rounding units, even in translated scenes.
    const bias = Math.max(
      1e-6,
      16 * Number.EPSILON * Math.max(hit.distance, Math.abs(p[0]), Math.abs(p[1]), Math.abs(p[2])),
    )
    const offset = add(p, mul(n, bias))
    const metallic = m.metallic ?? 0,
      rough = Math.max(0.055, m.roughness ?? 0.5)
    const base = m.color,
      f0 = mix([0.04, 0.04, 0.04], base, metallic)
    const diffuse = mul(base, 1 - metallic)
    let sky = ambient
    if (occlusion && rays.occluded(offset, hemisphere(n, random(), random()), occlusion)) sky *= 0.12
    let color = add(m.emission ?? black, mul(mix(base, diffuse, 0.65), sky))
    for (const l of lights) {
      let L = l.normal,
        radiance = l.radiance,
        target: Vec3 | undefined
      if (l.kind !== "sun") {
        target = l.at
        if (l.kind === "area")
          target = add(target, add(mul(l.right, random() - 0.5), mul(l.up, random() - 0.5)))
        const vector = sub(target, p)
        const dist = Math.sqrt(dot(vector, vector))
        if (dist < 1e-6) continue
        L = mul(vector, 1 / dist)
        const factor = l.kind === "area" ? Math.max(0, dot(L, l.normal)) / pi : 1 / (4 * pi)
        if (!factor) continue
        radiance = mul(radiance, factor / (dist * dist))
      }
      const nl = dot(n, L)
      if (nl <= 0) continue
      if (shadows) {
        if (target) {
          const ray = sub(target, offset)
          const length = Math.sqrt(dot(ray, ray))
          if (length > bias && rays.occluded(offset, mul(ray, 1 / length), length - bias)) continue
        } else if (rays.occluded(offset, L)) continue
      }
      // GGX normal distribution, Schlick Fresnel and Smith masking.
      const H = unit(add(eye, L)),
        nh = clamp(dot(n, H)),
        vh = clamp(dot(eye, H))
      const alpha2 = rough ** 4,
        denom = nh * nh * (alpha2 - 1) + 1
      const D = alpha2 / (pi * denom * denom),
        k = (rough + 1) ** 2 / 8
      const spec = D / (4 * (nv * (1 - k) + k) * (nl * (1 - k) + k))
      const F = mix(f0, white, (1 - vh) ** 5)
      const brdf = add(mul(hadamard(sub(white, F), diffuse), 1 / pi), mul(F, spec))
      color = add(color, mul(hadamard(radiance, brdf), nl))
    }
    if (remaining && rough < 0.75) {
      const r = add(d, mul(n, 2 * nv))
      const b = rays.intersect(offset, r)
      const incoming = b ? shade(b, r, remaining - 1, random) : e.scene.background
      color = add(color, mul(hadamard(incoming, mix(f0, white, (1 - nv) ** 5)), (1 - rough) ** 2))
    }
    return color
  }
  return shade
}
/** Deterministic linear-light multisampling with straight-alpha sRGB output. */
export function render(scene: SceneData, options: RenderOptions = {}): Image {
  const width = integer(options.width ?? scene.width, "width", 1, 16384),
    height = integer(options.height ?? scene.height, "height", 1, 16384)
  if (width * height > 33554432) throw new RangeError("Render exceeds 32 megapixels")
  const count = integer(options.samples ?? 1, "samples", 1, 4096),
    bounces = integer(options.bounces ?? 0, "bounces", 0, 8)
  const seed = integer(options.seed ?? 0, "seed", 0, 0xffffffff),
    gain = 2 ** finite(options.exposure ?? 0, "exposure", -32, 32)
  const pass = options.pass ?? "beauty"
  if (!["beauty", "normal", "depth"].includes(pass)) throw new Error("Unknown render pass")
  const e = evaluate(scene, options.frame),
    camera = e.camera
  if (!camera) throw new Error("Rendering requires an active camera")
  const rays = new Raycaster(e),
    ray = cameraRays(camera, width, height),
    shade = shadeFrame(e, rays, options)
  const data = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const index = y * width + x,
        base = Math.imul(index + seed, 65537)
      let total: Vec3 = [0, 0, 0],
        alpha = 0
      for (let i = 0; i < count; i++) {
        let dimension = 0
        const random = () => {
          const j = dimension++
          return (hash(base + j) + i * [0.754877666, 0.569840291, 0.438447187, 0.328173395][j % 4]) % 1
        }
        const { o, d, near, far, scale } = ray(
          x + (count === 1 ? 0.5 : random()),
          y + (count === 1 ? 0.5 : random()),
        )
        const hit = rays.intersect(o, d, near, far)
        if (!hit && options.transparent) continue
        let color: Vec3
        if (pass === "normal") color = hit ? mul(add(hit.normal, white), 0.5) : black
        else if (pass === "depth")
          color = hit
            ? mul(
                white,
                1 -
                  (hit.distance / scale - (camera.object.near ?? 0.1)) /
                    ((camera.object.far ?? 1000) - (camera.object.near ?? 0.1)),
              )
            : black
        else color = hit ? shade(hit, d, bounces, random) : scene.background
        total = add(total, color)
        alpha++
      }
      if (alpha)
        for (let k = 0; k < 3; k++)
          data[index * 4 + k] =
            pass === "beauty" ? pixel((gain * total[k]) / alpha) : Math.round(255 * clamp(total[k] / alpha))
      data[index * 4 + 3] = Math.round((255 * alpha) / count)
    }
  return { width, height, data }
}
export const renderPNG = (scene: SceneData, opts?: RenderOptions) => encodePNG(render(scene, opts))
