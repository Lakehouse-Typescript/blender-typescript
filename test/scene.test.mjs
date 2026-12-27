import test from "node:test"
import { strict as a } from "node:assert"
import * as B from "blender-typescript"
const near = (v, w) => a.ok(Math.abs(v - w) < 1e-9, v + " != " + w)
test("a parent declared after its child propagates scale and rotation at a subframe", () => {
  const s = new B.Scene()
  s.addMesh("Box", B.cube(), { parent: "Empty", location: [1, 0, 0] })
  s.addEmpty("Empty", { rotation: [0, 0, Math.PI / 2], scale: [2, 1, 1] })
  s.keyframe("Empty", "location", 11, [10, 0, 0]).keyframe("Empty", "location", 1, [0, 0, 0])
  const e = s.evaluate(5.5)
  const center = B.origin(e.objects[0].matrix)
  near(center[0], 4.5)
  near(center[1], 2)
  a.equal(s.objects[1].location, undefined)
  a.deepEqual(s.evaluate(100).objects[1].matrix.slice(12, 15), [10, 0, 0])
})
test("keys sort, replace and clamp, with constant changes at exact key times", () => {
  const s = new B.Scene()
  s.addEmpty("A")
  s.keyframe("A", "location", 5, [5, 0, 0], "constant")
    .keyframe("A", "location", 2, [0, 0, 0])
    .keyframe("A", "location", 5, [8, 0, 0])
  const track = s.object("A").animation.location
  a.equal(track.keys.length, 2)
  for (const [f, x] of [
    [-1, 0],
    [4.9, 0],
    [5, 8],
    [6, 8],
  ])
    a.equal(B.sampleTrack(track, f)[0], x)
})
test("serialize and restore a modifier stack, materials and animation", () => {
  const s = new B.Scene({ fps: 23.976, end: 25 })
  const blue = s.addMaterial("__proto__", { color: B.rgb("#08f") })
  s.addMesh("toString", B.cube(), {
    material: blue,
    modifiers: [{ type: "array", offset: [2, 0, 0], count: 3 }],
  })
  s.addCamera("Camera", { location: [0, 0, 6] })
  s.keyframe("toString", "rotation", 1, [0, 0, 0]).keyframe("toString", "rotation", 25, [0, 0, Math.PI * 2])
  const copy = B.Scene.fromJSON(s.serialize())
  a.deepEqual(copy, s)
  a.equal(B.inspectScene(copy, 13).totals.faces, 18)
  a.equal(copy.objects[0].mesh.faces.length, 6)
  a.equal(B.rgb("#fff")[0], 1)
  near(B.rgb("#808080")[0], 0.21586050011389926)
  a.throws(() => B.rgb("ff00ff"))
})
test("scene validation catches missing parents, cycles, invalid clips and tracks", () => {
  const s = new B.Scene()
  s.addMesh("A", B.cube())
  s.addEmpty("B", { parent: "A" })
  a.throws(() => s.addEmpty("B"), /Duplicate/)
  a.throws(() => s.object("None"), /Unknown/)
  for (const patch of [
    { parent: "missing" },
    { parent: "B" },
    { material: "missing" },
    { scale: [1, 1, NaN] },
    { animation: { scale: { keys: [] } } },
    { animation: { bad: { keys: [{ frame: 1, value: [0, 0, 0] }] } } },
    {
      animation: {
        location: {
          keys: [
            { frame: 1, value: [0, 0, 0] },
            { frame: 1, value: [1, 1, 1] },
          ],
        },
      },
    },
  ]) {
    a.throws(() => B.Scene.fromJSON({ ...s, objects: [{ ...s.objects[0], ...patch }, s.objects[1]] }))
  }
  a.throws(() => B.Scene.fromJSON({ ...s, camera: "A" }))
  a.throws(() => B.Scene.fromJSON({ ...s, version: 5 }))
  a.throws(() => B.Scene.fromJSON({ ...s, fps: 0 }))
  s.addCamera("Camera", { near: 3, far: 2 })
  a.throws(() => s.evaluate(), /far/)
})
test("hidden meshes remain in the hierarchy and are omitted from visible totals", () => {
  const s = new B.Scene()
  s.addMesh("Parent", B.cube(4), { hidden: true, location: [1, 2, 3] })
  s.addMesh("Child", B.cube(2), { parent: "Parent" })
  a.deepEqual(B.inspectScene(s).bounds, { min: [0, 1, 2], max: [2, 3, 4] })
  a.equal(B.inspectScene(s).totals.triangles, 12)
  const cam = B.frameScene(s)
  a.equal(s.camera, cam.name)
  a.ok(s.objects.some((o) => o.type === "light"))
})
test("surface statistics remain stable far from the origin and with a collapsed scale", () => {
  const s = new B.Scene({ width: 12, height: 12 })
  s.addMesh("Box", B.cube(), { location: [1e10, -1e10, 1e10] })
  near(B.inspectScene(s).objects[0].geometry.volume, 8)
  s.object("Box").location = [0, 0, 0]
  s.keyframe("Box", "scale", 1, [0, 0, 0]).keyframe("Box", "scale", 2, [1, 1, 1])
  s.addCamera("Camera", { location: [0, 0, 4] })
  a.equal(B.inspectScene(s, 1).objects[0].geometry.area, 0)
  a.equal(
    B.render(s, { transparent: true }).data.every((n) => n === 0),
    true,
  )
  near(B.inspectScene(s, 2).objects[0].geometry.volume, 8)
})
test("failed key insertion keeps the prior animation intact", () => {
  const s = new B.Scene()
  s.addEmpty("Pivot")
  for (const args of [
    ["opacity", 1, [1, 1, 1]],
    ["scale", NaN, [1, 1, 1]],
    ["rotation", 1, [1, 1]],
    ["rotation", 1, [1, 1, 1], "spline"],
  ])
    a.throws(() => s.keyframe("Pivot", ...args))
  a.equal(s.object("Pivot").animation, undefined)
})
