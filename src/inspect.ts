import { add, bounds, lookAt, mix, mul, sub, unit, type Vec3 } from "./math.js"
import { meshStats } from "./mesh.js"
import { evaluate, type Scene, type SceneData } from "./scene.js"

export function inspectScene(scene: SceneData, frame = scene.start) {
  const e = evaluate(scene, frame)
  const objects = e.objects.map(({ object, mesh, matrix }) => ({
    name: object.name,
    type: object.type,
    parent: object.parent,
    hidden: !!object.hidden,
    matrix,
    ...(mesh ? { geometry: meshStats(mesh) } : {}),
  }))
  const totals = { vertices: 0, edges: 0, faces: 0, triangles: 0 }
  const corners: Vec3[] = []
  for (const { geometry: g, hidden } of objects) {
    if (!g || hidden) continue
    totals.vertices += g.vertices
    totals.edges += g.edges
    totals.faces += g.faces
    totals.triangles += g.triangles
    if (g.bounds) corners.push(g.bounds.min, g.bounds.max)
  }
  return {
    frame,
    start: scene.start,
    end: scene.end,
    fps: scene.fps,
    width: scene.width,
    height: scene.height,
    camera: scene.camera,
    materials: Object.keys(scene.materials),
    bounds: bounds(corners),
    totals,
    objects,
  }
}
/** Add a camera and key light to an unlit model, framing all visible geometry. */
export function frameScene(scene: Scene, frame = scene.start, aspect = scene.width / scene.height) {
  const e = evaluate(scene, frame)
  const extent = bounds(
    (function* () {
      for (const o of e.objects) if (!o.object.hidden && o.mesh) yield* o.mesh.vertices
    })(),
  )
  if (!extent) throw new Error("Expected visible geometry to frame")
  const center = mix(extent.min, extent.max, 0.5),
    radius = Math.max(0.001, Math.hypot(...sub(extent.max, extent.min)) / 2)
  const axis = unit([4, -7, 4]),
    name = (base: string) => {
      let n = base
      while (scene.objects.some((o) => o.name === n)) n += "_"
      return n
    }
  const location = add(center, mul(axis, 3.5 * radius))
  const camera = scene.addCamera(name("Camera"), {
    location,
    rotation: lookAt(location, center),
    projection: "orthographic",
    orthoScale: radius * 2.1 * Math.max(aspect, 1 / aspect),
    near: radius * 0.01,
    far: radius * 6,
  })
  scene.camera = camera.name
  if (!scene.objects.some((o) => o.type === "light" && !o.hidden))
    scene.addLight(name("Sun"), { kind: "sun", rotation: lookAt([-3, -5, 7], [0, 0, 0]), energy: 3 })
  return camera
}
