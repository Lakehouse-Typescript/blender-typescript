import test from "node:test"
import { strict as a } from "node:assert"
import { unzlibSync } from "fflate"
import * as B from "blender-typescript"

function setup() {
  const s = new B.Scene({ width: 31, height: 31, background: [0, 0, 0], ambient: 1 })
  s.addMaterial("Red", { color: [1, 0, 0] })
  s.addMesh("Box", B.cube(), { material: "Red" })
  s.addCamera("Camera", { location: [0, 0, 5], projection: "orthographic", orthoScale: 4, near: 1, far: 7 })
  return s
}
const pixel = ({ data, width }, x = 15, y = 15) => [
  ...data.slice((x + y * width) * 4, (x + y * width + 1) * 4),
]
test("ray casting handles face boundaries, inside rays, distances, hidden objects and misses", () => {
  const s = setup()
  s.addMesh("Hidden", B.cube(), { location: [0, 0, 3], hidden: true })
  const hit = B.raycast(s, [0, 0, 5], [0, 0, -10])
  a.equal(hit.object, "Box")
  a.equal(hit.distance, 4)
  a.deepEqual(hit.location, [0, 0, 1])
  a.deepEqual(hit.normal, [0, 0, 1])
  a.equal(B.raycast(s, [0, 0, 0], [1, 0, 0]).distance, 1)
  a.equal(B.raycast(s, [0, 0, 5], [0, 0, -1], 1, 3), null)
  a.equal(B.raycast(s, [1, 0, 5], [0, 0, -1]).distance, 4)
  a.equal(B.raycast(s, [1.1, 0, 5], [0, 0, -1]), null)
  a.throws(() => B.raycast(s, [0, 0, 5], [0, 0, 0]))
})
test("flat caps stay sharp beside smooth cylinder walls under mirrored nonuniform scale", () => {
  const s = new B.Scene()
  const cylinder = B.cylinder(1, 2, 8)
  cylinder.smooth = cylinder.faces.map((f) => f.length === 4)
  s.addMesh("Tube", cylinder, { scale: [-2, 0.5, 1] })
  const midX = -(1 + Math.SQRT1_2),
    midY = Math.SQRT1_2 / 4
  const expected = B.unit(B.add([-1, 0, 0], B.unit([-0.5, 2, 0])))
  for (const z of [-0.999, 0, 0.999]) {
    const hit = B.raycast(s, [midX - 1, midY, z], [1, 0, 0])
    a.ok(Math.hypot(...B.sub(hit.normal, expected)) < 1e-10)
  }
  a.deepEqual(B.raycast(s, [0, 0, 2], [0, 0, -1]).normal, [0, 0, 1])
})
test("BVH nearest intersections agree with analytic AABBs for a grid of 35 transformed boxes", () => {
  const s = new B.Scene(),
    boxes = []
  for (let i = 0; i < 35; i++) {
    const location = [(i % 7) * 2, Math.floor(i / 7) * 2, Math.sin(i)]
    s.addMesh(String(i), B.cube(1.5), { location })
    boxes.push(location)
  }
  const r = new B.Raycaster(s.evaluate())
  for (let k = 0; k < 250; k++) {
    const origin = [((k * 0.317) % 16) - 2, ((k * 0.47) % 12) - 2, 5],
      d = B.unit([Math.cos(k) * 0.3, Math.sin(k) * 0.3, -1])
    let closest = Infinity,
      id
    boxes.forEach((p, i) => {
      const t = p.map((x, j) => [(x - 0.75 - origin[j]) / d[j], (x + 0.75 - origin[j]) / d[j]])
      const near = Math.max(...t.map((v) => Math.min(...v))),
        far = Math.min(...t.map((v) => Math.max(...v)))
      if (near <= far && near < closest) {
        closest = near
        id = String(i)
      }
    })
    const hit = r.intersect(origin, d)
    a.equal(hit?.object, id)
    if (hit) a.ok(Math.abs(hit.distance - closest) < 1e-9)
  }
})
test("beauty, depth, normals, straight alpha and clipping", () => {
  const s = setup(),
    img = B.render(s, { transparent: true })
  a.deepEqual(pixel(img), [255, 0, 0, 255])
  a.deepEqual(pixel(img, 0, 0), [0, 0, 0, 0])
  a.deepEqual(pixel(B.render(s, { pass: "normal" })), [128, 128, 255, 255])
  a.deepEqual(pixel(B.render(s, { pass: "depth" })), [128, 128, 128, 255])
  s.object("Camera").far = 3.9
  a.deepEqual(pixel(B.render(s)), [0, 0, 0, 255])
})
test("perspective framing is stable between landscape and portrait", () => {
  const s = setup(),
    cam = s.object("Camera")
  cam.projection = "perspective"
  cam.lens = 36
  a.deepEqual(B.cameraSpan(cam, 2), { width: 1, height: 0.5 })
  a.deepEqual(B.cameraSpan(cam, 0.5), { width: 0.5, height: 1 })
  a.deepEqual(pixel(B.render(s)), [255, 0, 0, 255])
  a.deepEqual(pixel(B.render(s), 3, 3), [0, 0, 0, 255])
})
test("shadows are blocked only by objects between a surface and its point light", () => {
  const s = setup()
  s.ambient = 0
  s.addLight("Bulb", { kind: "point", energy: 500, location: [3, 0, 4] })
  const lit = pixel(B.render(s))
  s.addMesh("Blocker", B.cube(0.5), { location: [1.5, 0, 2.5] })
  a.ok(lit[0] > 100)
  a.equal(pixel(B.render(s))[0], 0)
  a.deepEqual(pixel(B.render(s, { shadows: false })), lit)
  s.object("Blocker").location = [4, 0, 5]
  a.deepEqual(pixel(B.render(s)), lit)
})
test("point light shadows survive translation to large world coordinates", () => {
  const s = setup()
  s.ambient = 0
  s.addLight("Bulb", { kind: "point", energy: 500, location: [3, 0, 4] })
  const blocker = s.addMesh("Blocker", B.cube(0.5), { location: [1.5, 0, 2.5] })
  for (const object of s.objects) object.parent = "Origin"
  const origin = s.addEmpty("Origin")
  for (const x of [0, 1e6, -1e9]) {
    origin.location = [x, x, x]
    blocker.location = [1.5, 0, 2.5]
    a.deepEqual(pixel(B.render(s)), [0, 0, 0, 255])
    blocker.location = [3.5, 0, 4.5]
    const lit = pixel(B.render(s))
    a.ok(lit[0] > 100)
    a.deepEqual(lit, pixel(B.render(s, { shadows: false })))
  }
})
test("seeded soft shadows, reflections and ambient occlusion are repeatable", () => {
  const s = setup()
  s.addLight("Area", { kind: "area", location: [2, 0, 4], size: 3, energy: 35 })
  s.addMesh("Sphere", B.uvSphere(0.4, 12, 6), { location: [0.6, 0, 1.5] })
  const opts = { seed: 1234, samples: 4, occlusion: 0.3, bounces: 1, transparent: true }
  const bytes = B.renderPNG(s, opts)
  a.deepEqual(B.renderPNG(s, opts), bytes)
  a.notDeepEqual(B.renderPNG(s, { ...opts, seed: 55 }), bytes)
})
test("PNG data round-trips RGBA scanlines including transparent pixels", () => {
  const bytes = B.encodePNG({ width: 2, height: 1, data: Uint8Array.of(255, 1, 2, 30, 10, 1, 255, 0) })
  const raw = Buffer.from(bytes),
    idat = raw.indexOf("IDAT"),
    size = raw.readUInt32BE(idat - 4)
  a.equal(raw.readUInt32BE(16), 2)
  a.equal(raw.readUInt32BE(20), 1)
  const row = unzlibSync(bytes.slice(idat + 4, idat + 4 + size))
  a.deepEqual([...row], [1, 255, 1, 2, 30, 11, 0, 253, 226])
  a.throws(() => B.encodePNG({ width: 10, height: 10, data: bytes }))
})
test("invalid camera, sample count and dimensions fail explicitly", () => {
  a.throws(() => B.render(new B.Scene()), /camera/)
  a.throws(() => B.render(setup(), { samples: 0 }))
  a.throws(() => B.render(setup(), { width: 1e9 }))
  a.throws(() => B.render(setup(), { pass: "broken" }))
  a.throws(() => B.render(setup(), { width: 16384, height: 16384 }))
})
