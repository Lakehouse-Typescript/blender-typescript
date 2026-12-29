# Blender TypeScript

Model and animate 3D scenes in TypeScript, then render a PNG or export an animated GLB in Node.js or a browser. With Blender installed locally, you can also save editable projects and render with Cycles.

Node.js 20+ · [Quick start](#quick-start) · [Features](https://github.com/Lakehouse-Typescript/blender-typescript/blob/main/FEATURES.md) · [Guide](https://github.com/Lakehouse-Typescript/blender-typescript/blob/main/GUIDE.md) · [Ecosystem](https://github.com/Lakehouse-Typescript/lakehouse-ecosystem-docs) · [Apache 2.0](LICENSE)

![An orange robot waving on a round platform. Rendered by the TypeScript ray tracer.](examples/robot.png)

## Quick start

The [studio example](examples/studio.mjs) animates a [waving robot](examples/robot.mjs) for two seconds. Run these commands at the repository root to export the scene, render a PNG preview and build an offline viewer.

```sh
npm ci
npm run demo
npm run viewer
```

Open `build/studio/viewer.html` in a WebGL 2 browser. Drag to orbit, scroll to zoom or scrub the timeline to see the robot wave, turn its head and blink.

- `build/studio/robot.glb` contains the animated scene.
- `build/studio/robot-prop.glb` contains the posed robot on its pedestal.

To capture the wave at frame 9, run the CLI from the same directory. It saves the image to `build/wave.png`.

```sh
node dist/cli.js render build/studio/robot.json build/wave.png -f 9 --width 480 --height 360 --samples 4
```

For a separate project, install the archive produced by `npm pack`. See the [scene guide](GUIDE.md) to build your own model.

[Geometry and formats](FEATURES.md) · [Blender projects](GUIDE.md#work-with-blender-projects) · [Development](GUIDE.md#development)

[Apache-2.0](LICENSE). This independent TypeScript library works with [Blender](https://www.blender.org/), which is distributed separately.
