# Blender TypeScript — 3D modeling, animation and rendering

Build 3D scenes in TypeScript, animate objects and render PNGs in Node.js or a browser. Export animated GLB files for viewers or use a local Blender installation to save editable projects and render with Cycles.

![An orange robot waving on a round platform. Rendered by the TypeScript ray tracer.](examples/robot.png)

## Quick start

Use Node.js 20+ in the checkout. The [studio example](examples/studio.mjs) exports a [robot scene](examples/robot.mjs) as a two-second animation and a PNG preview. The viewer command builds an offline player.

```sh
npm ci
npm run demo
npm run viewer
```

Open `build/studio/viewer.html` in a WebGL 2 browser. Drag to orbit, scroll to zoom or scrub the timeline to see the robot wave, turn its head and blink. The exported model is `build/studio/robot.glb`.

To render a single frame, run the CLI from the same directory.

```sh
node dist/cli.js render build/studio/robot.json build/wave.png -f 9 --width 480 --height 360 --samples 4
```

For a separate project, install the archive produced by `npm pack`. See the [scene guide](GUIDE.md) to build your own model.

[Geometry and formats](FEATURES.md) · [Blender projects](GUIDE.md#work-with-blender-projects) · [Development](GUIDE.md#development)

[Apache-2.0](LICENSE). This independent TypeScript library works with [Blender](https://www.blender.org/), which is distributed separately.
