# Blender scene and rendering guide

[Project overview](README.md) · [Quick start](README.md#quick-start) · [CLI quick reference](README.md#command-line) · [Features](FEATURES.md)

[Mesh exchange](#exchange-triangle-meshes) · [Blender projects](#work-with-blender-projects) · [CLI](#cli) · [Browser](#browser) · [Development](#development)

## Create a scene

Save this example as `scene.mjs` in a project with the package installed. Run `node scene.mjs` to create a lit box, a PNG, and a complete turntable animation.

```js
import { writeFile } from "node:fs/promises"
import { Scene, box, lookAt, plane, renderPNG, rgb, writeGLB } from "blender-typescript"

const scene = new Scene({ width: 480, height: 360, fps: 24, end: 49 })
const orange = scene.addMaterial("Orange", { color: rgb("#ff7123"), roughness: 0.35 })
scene.addMesh("Floor", plane(25))
scene.addMesh("Box", box([2, 1.5, 1.4], 0.16), {
  location: [0, 0, 0.7],
  material: orange,
})
scene.keyframe("Box", "rotation", 1, [0, 0, 0])
scene.keyframe("Box", "rotation", 49, [0, 0, 2 * Math.PI])

const eye = [4, -6, 4]
scene.addCamera("Camera", { location: eye, rotation: lookAt(eye, [0, 0, 0.7]) })
scene.addLight("Key", { kind: "sun", energy: 3, rotation: [0.65, -0.35, 0] })

await writeFile("box.json", scene.serialize())
await writeFile("box.png", renderPNG(scene, { frame: 6, samples: 4 }))
await writeFile("box.glb", writeGLB(scene))
```

Scene coordinates are right-handed with Z up. Angles use radians in XYZ order. Cameras face along local −Z with +Y up. Use `rgb("#ff7123")` for sRGB hex or supply scene-linear RGB triples directly. [The example robot](examples/robot.mjs) uses parent objects for its head and articulated arm.

### Export a prop

`writeGLB(scene, { selection: ["Box"], frame: 6 })` exports the box at frame 6. Supply one or more object names to include their visible descendants. Ancestors retain their transforms so the prop keeps its placement. Omit `frame` to keep the animation.

### Bake recorded motion

`bakeMotion` converts elapsed seconds, XYZ positions and heading angles into location and rotation tracks. Give it increasing sample times and the target scene's frame rate and start frame. Fractional frames preserve irregular sample intervals.

```js
import { bakeMotion, Scene } from "blender-typescript"

const scene = new Scene({ fps: 30, start: 1, end: 31 })
const samples = [
  { time: 0, position: [0, 0, 0], yaw: 3.1 },
  { time: 0.25, position: [0, -1, 0.04], pitch: 0.04, roll: -0.01, yaw: -3.1 },
  { time: 1, position: [1, -4, 0], yaw: -2.7 },
]
scene.addEmpty("Vehicle", { animation: bakeMotion(samples, scene) })
```

For a vehicle facing +Y, supply optional `pitch` and `roll` angles to follow a slope or banked turn. Each sample uses Blender XYZ Euler angles in radians, with pitch about +X, roll about +Y and yaw about +Z. Pitch and roll default to zero.

The default `yawMode: "wrapped"` takes the short arc across the ±π boundary. For a rotating part whose samples include a turn count, use `bakeMotion(samples, { fps: 30, yawMode: "continuous" })` to keep each complete revolution.

### Repeat a part

An array modifier builds a single mesh. The count includes the original part, and the offset is the translation between consecutive copies. Here three unit cubes sit two units apart along X.

```js
import { applyModifiers, cube, meshStats } from "blender-typescript"

const blocks = applyModifiers(cube(1), [{ type: "array", count: 3, offset: [2, 0, 0] }])
const stats = meshStats(blocks)
console.log(stats.vertices, stats.closed, Math.round(stats.volume)) // 24 true 3
```

Use `scene.addMesh("Blocks", blocks)` to move the group together. For independent animation, add each cube as its own named object.

## Exchange triangle meshes

`fromIndexedMesh({ positions, indices })` copies packed XYZ coordinates from a `Float32Array` and counterclockwise triangles from a `Uint32Array`. For a CAD part, use `fromIndexedMesh(weldMesh(part.mesh()))` with `weldMesh` from `cad-typescript` to share vertices across surface patches. The coordinates retain their source units.

`toIndexedMesh(mesh)` triangulates the polygons for another renderer or for CAD inspection. It exports geometry only. Materials and shading stay with the scene.

## Work with Blender projects

List data blocks and extract a mesh using the TypeScript reader. For `--mesh`, use the mesh data block name shown by `blender-ts list`. Several objects can share the same mesh.

```sh
blender-ts list studio.blend
blender-ts convert studio.blend part.obj --mesh Helmet
blender-ts render studio.blend part.png --mesh Helmet --samples 4
```

The Node entry point also supports evaluated scenes through a Blender executable. Set `BLENDER_BIN` to its path, pass `--blender` on the command line, or put `blender` on your PATH. The reference suite uses Blender 4.5 LTS. This checkout also detects a local Linux executable at `build/reference/blender`. An explicit executable takes priority, followed by `BLENDER_BIN`, the local copy, and the system PATH.

```js
import { readFile, writeFile } from "node:fs/promises"
import { inspectBlend, readBlendMeshes } from "blender-typescript"
import { readScene, saveBlend, readBlend, renderCycles } from "blender-typescript/node"

const scene = await readScene("build/studio/robot.json")
await saveBlend(scene, "studio.blend")
const file = await readFile("studio.blend")
console.log(inspectBlend(file).scenes)
console.log(readBlendMeshes(file, { name: "Helmet" }).get("Helmet").faces.length)

const pose = await readBlend("studio.blend", { frame: 9 })
console.log(pose.object("Wave").rotation)
await writeFile("cycles.png", await renderCycles("studio.blend", { frame: 9, samples: 16 }))
```

Use `saveBlend` to create a project with editable objects, materials, lights, cameras, parenting, and keyframes. `readBlend` captures a static, evaluated snapshot of the selected frame. Pass an existing project directly to `renderCycles` to use its original shaders, rigs, and constraints. Use a fresh destination for a new project.

## CLI

Run `blender-ts --help` for the full option list. In this checkout, substitute `node dist/cli.js` for `blender-ts`.

```sh
blender-ts inspect box.json --frame 9
blender-ts convert box.json model.obj
blender-ts convert box.json pose.stl --frame 10
blender-ts convert box.json spin.glb
blender-ts convert box.json box.blend
blender-ts render box.blend cycles.png -E cycles --samples 16
blender-ts render model.obj preview.png --fit --width 320 --height 240
blender-ts render box.json normals.png --pass normal
blender-ts -b box.json -o 'frames/box-####.png' -s 1 -e 48 -j 1 -a
```

A single-frame GLB uses `--frame`. OBJ and STL use world coordinates at the selected frame. The CLI creates a companion MTL for OBJ exports. Numbered PNG sequences use inclusive frame ranges.

## Browser

Import the main entry point with an ESM bundler. The renderer returns straight-alpha RGBA8 pixels. Run large renders in a worker to keep the page responsive.

```js
import { Scene, cube, frameScene, render } from "blender-typescript"

const scene = new Scene({ width: 320, height: 240 })
scene.addMesh("Cube", cube())
frameScene(scene)
const { data, width, height } = render(scene, { samples: 4 })
const canvas = document.querySelector("canvas")
canvas.width = width
canvas.height = height
canvas.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0)
```

## Development

| Command | Purpose |
| --- | --- |
| `npm run build` | Compile ESM, declarations, CLI, and the Blender helper |
| `npm test` | Build, type-check the public API, and run the local suite |
| `npm run test:parity` | Compare geometry, animation, binary file reading, GLB import, and Cycles against Blender |
| `npm run test:package` | Pack and install in a temporary project, compile a consumer, and exercise both CLIs, Node, and a browser bundle |
| `npm run demo` | Create a JSON scene, animated GLB, static robot prop and quick PNG preview |
| `npm run viewer` | Build the offline WebGL viewer |
| `npm run test:viewer` | Exercise viewer controls and file exchange in Chromium. Set `CHROME_BIN` to an existing Chrome executable or run `npx playwright install chromium` first |
| `npm run coverage` | Report local coverage using the Node test runner |
| `npm run format` | Format source, tests, and examples |
