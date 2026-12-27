import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { renderPNG, writeGLB } from "blender-typescript"
import { makeRobot } from "./robot.mjs"

const dir = process.argv[2] ?? "build/studio"
const scene = makeRobot()
await mkdir(dir, { recursive: true })
const save = (name, data) => writeFile(join(dir, "robot." + name), data)
await save("json", scene.serialize())
await save("glb", writeGLB(scene))
await save("png", renderPNG(scene, { width: 480, height: 360, samples: 4, occlusion: 0.44, bounces: 1 }))
console.log("Saved a scene, animated GLB and PNG in", dir)
