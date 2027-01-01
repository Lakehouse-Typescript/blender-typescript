# Blender TypeScript

Model and animate 3D scenes in TypeScript, then render a PNG or export an animated GLB in Node.js or a browser. With Blender installed locally, you can also save editable projects and render with Cycles.

Node.js 20+ · [Quick start](#quick-start) · [Install from source](#install-from-source) · [CLI](#command-line) · [Features](https://github.com/Lakehouse-Typescript/blender-typescript/blob/main/FEATURES.md) · [Guide](https://github.com/Lakehouse-Typescript/blender-typescript/blob/main/GUIDE.md) · [Ecosystem](https://github.com/Lakehouse-Typescript/lakehouse-ecosystem-docs) · [Apache 2.0](LICENSE)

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

## Command line

After `npm run build`, use `node dist/cli.js --help` for options or `node dist/cli.js --version` to check the version. The installed command is `blender-ts`.

After the studio demo, run `node dist/cli.js inspect build/studio/robot.json --frame 9` to examine the pose used for the preview. The [pixel exchange example](https://github.com/Lakehouse-Typescript/lakehouse-ecosystem-docs/blob/main/docs/guides/independent-packages.md#exchange-rgba-frames) follows a rendered image into Skia and OpenCV.

[Apache-2.0](LICENSE). This independent TypeScript library works with [Blender](https://www.blender.org/), which is distributed separately.

## Install from source

### Run the local CLI

After `npm install` and `npm run build` in the repository root, use these commands to see the options and version for `blender-ts`.

```sh
npm run --silent cli -- --help
npm run --silent cli -- --version
```

### Test the npm archive

Pack the checkout and install the archive in a temporary project. The final command prints the version of `blender-ts` from that project.

```sh
npm install
app=$(mktemp -d)
npm pack --silent --pack-destination "$app"
npm --prefix "$app" install "$app"/*.tgz
"$app/node_modules/.bin/blender-ts" --version
```
