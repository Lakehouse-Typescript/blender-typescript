import test from "node:test"
import { strict as assert } from "node:assert"
import { bakeMotion, sampleTrack, Scene, writeGLB } from "blender-typescript"
import validator from "gltf-validator"

const sample = (time, yaw = 0) => ({ time, position: [time * 3, 2, 1], yaw })
const near = (n, want) => assert.ok(Math.abs(n - want) < 1e-9, `${n} vs ${want}`)

test("irregular motion samples retain subframes and copy positions", () => {
  const input = [sample(0), sample(0.125), sample(0.5)]
  const tracks = bakeMotion(input, { start: 12, fps: 30 })
  input[1].position[0] = 99
  assert.deepEqual(
    tracks.location.keys.map((k) => k.frame),
    [12, 15.75, 27],
  )
  assert.deepEqual(sampleTrack(tracks.location, 15.75), [0.375, 2, 1])
  assert.deepEqual(sampleTrack(tracks.location, 19.5), [0.75, 2, 1])
  assert.deepEqual(bakeMotion([sample(0)]).location.keys, [{ frame: 1, value: [0, 2, 1] }])
})

test("pitch and roll follow the XYZ frame through a wrapped turn", () => {
  const a = Math.PI - 0.05
  const tracks = bakeMotion([sample(0, a), { ...sample(1, -a), pitch: 0.08, roll: -0.04 }])
  const [x, y, z] = sampleTrack(tracks.rotation, 13)
  near(x, 0.04)
  near(y, -0.02)
  near(z, Math.PI)
})

test("crossing the heading seam in either direction follows the shorter arc", () => {
  const a = Math.PI - 0.1
  for (const sign of [-1, 1]) {
    const { rotation } = bakeMotion([sample(0, sign * a), sample(0.5, -sign * a), sample(1, sign * a)])
    near(sampleTrack(rotation, 7)[2], sign * Math.PI)
    near(sampleTrack(rotation, 13)[2], sign * (Math.PI + 0.1))
    near(sampleTrack(rotation, 25)[2], sign * a)
  }
})

test("continuous yaw preserves deliberate full turns in the scene and animated GLB", async () => {
  const points = [sample(0), sample(1, 4 * Math.PI)]
  const animation = bakeMotion(points, { yawMode: "continuous" })
  near(sampleTrack(animation.rotation, 7)[2], Math.PI)
  const scene = new Scene({ fps: 24, end: 25 })
  scene.addEmpty("Rig", { animation })
  const bytes = writeGLB(scene)
  const report = await validator.validateBytes(bytes)
  assert.equal(report.issues.numErrors + report.issues.numWarnings, 0)
  const len = new DataView(bytes.buffer, bytes.byteOffset).getUint32(12, true)
  const doc = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + len)))
  const clip = doc.animations[0],
    rotation = clip.channels.find((c) => c.target.path === "rotation")
  assert.ok(doc.accessors[clip.samplers[rotation.sampler].input].count > 24)
})

test("invalid poses and timings fail before any tracks are returned", () => {
  for (const samples of [
    [],
    [null],
    [sample(-1)],
    [sample(0), sample(0)],
    [sample(0.5), sample(0.25)],
    [sample(NaN)],
    [sample(0, Infinity)],
    [{ ...sample(0), pitch: Infinity }],
    [{ ...sample(0), roll: NaN }],
    [sample(1e8)],
    [{ ...sample(0), position: [1, undefined, 3] }],
  ]) {
    assert.throws(() => bakeMotion(samples))
  }
  for (const opts of [{ fps: 0 }, { fps: Infinity }, { start: NaN }, { yawMode: "degrees" }]) {
    assert.throws(() => bakeMotion([sample(0)], opts))
  }
})
