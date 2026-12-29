import { bakeMotion, Scene, type MotionSample } from "blender-typescript"

const poses = [
  { time: 0, position: [1, 2, 3], yaw: 0, pitch: 0.12, roll: -0.03 },
] as const satisfies readonly MotionSample[]
const scene = new Scene()
scene.addEmpty("Vehicle", { animation: bakeMotion(poses, scene) })
// @ts-expect-error a position has exactly three coordinates
bakeMotion([{ time: 0, position: [3, 4], yaw: 0 }])
// @ts-expect-error headings use radians in either wrapped or continuous form
bakeMotion(poses, { yawMode: "degrees" })
