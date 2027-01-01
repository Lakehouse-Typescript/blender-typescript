import {
  Scene,
  box,
  rgb,
  render,
  writeGLB,
  inspectBlend,
  extrude,
  faceNormal,
  lathe,
  joinMeshes,
  type Vec3,
  type RenderOptions,
  type SceneData,
  type Mesh,
  type Modifier,
  type CameraObject,
  type Raycaster,
} from "blender-typescript"
import { readBlend, renderCycles, saveBlend, readScene, type BlenderOptions } from "blender-typescript/node"

const outline = [[0, 0], [1, 0], [1, 1]] as const
const parts = [extrude(outline), lathe(outline)] as const
joinMeshes(parts)
const triangle = [[0, 0, 0], [1, 0, 0], [0, 1, 0]] as const
faceNormal(triangle, [0, 1, 2] as const)

const p: Vec3 = [1, 2, 3]
const mesh: Mesh = box(p, 0.1)
const mods: Modifier[] = [{ type: "array", count: 2, offset: [2, 0, 0] }]
const scene = new Scene({ width: 100, height: 60 })
const paint = scene.addMaterial("Slate", { color: rgb("#355063") })
scene.addMesh("Main", mesh, { material: paint, modifiers: mods })
scene.keyframe("Main", "rotation", 1, [0, 0, 0]).keyframe("Main", "rotation", 30, p)
const camera: CameraObject = scene.addCamera("Camera", { location: [0, 0, 5] })
const opts: RenderOptions = { frame: 2, samples: 3, pass: "normal" }
const input: SceneData = scene
const bytes: Uint8Array = render(input, opts).data
const glb: Uint8Array = writeGLB(input)
const selection = ["Main"] as const
const prop: Uint8Array = writeGLB(input, { selection, frame: 2 })
const config: BlenderOptions = { executable: "blender" }
export function pick(rays: Raycaster) {
  return rays.intersect([0, 0, 0], [0, 0, 1])?.object
}
export async function example() {
  await saveBlend(input, "out.blend", config)
  return [
    await readScene("out.blend"),
    await readBlend("out.blend"),
    await renderCycles(scene, { ...config, samples: 5 }),
    inspectBlend,
    bytes,
    glb,
    prop,
    camera,
  ]
}
// @ts-expect-error transform channels are fixed
scene.keyframe("Main", "opacity", 1, p)
// @ts-expect-error Vec3 contains exactly three coordinates
scene.addEmpty("Short", { scale: [1, 2] })
