# Geometry, animation, and file exchange

[Project overview](README.md) · [Quick start](README.md#quick-start) · [CLI](README.md#command-line) · [Guide](GUIDE.md)

[Choose the right API](#choose-the-right-api) · [Mesh construction](#mesh-construction) · [Animation and rendering](#animation-and-rendering) · [Formats](#formats) · [Local reference checks](#local-reference-checks)

## Choose the right API

| Task | API | Result |
| --- | --- | --- |
| Inspect project contents | `inspectBlend(bytes)` | Blender version, compression, scenes, frame ranges, and named data blocks |
| Get a mesh in local space | `readBlendMeshes(bytes, { name })` | A map of mesh names to indexed polygons |
| Open a scene | `readScene(path, options)` | Native JSON, OBJ, STL, a selected Blender mesh, or an evaluated Blender scene |
| Sample an animation | `scene.evaluate(frame)` | World matrices and world-space meshes at integer or fractional frames |
| Inspect scene geometry | `inspectScene(scene, frame)` | Visible bounds, geometry totals, per-object matrices and mesh statistics |
| Cast a ray | `raycast(scene, origin, direction, frame, distance)` | Nearest object, face, position, normal, distance and material, or `null` |
| Render a preview | `render(scene, options)`, `renderPNG(scene, options)` | RGBA pixels or PNG bytes |
| Save a project | `saveBlend(scene, path, options)` | Editable Blender scene with evaluated mesh modifiers |
| Render a project | `renderCycles(sceneOrPath, options)` | PNG bytes from Blender's CPU Cycles engine |

File paths and background Blender jobs live in `blender-typescript/node`. Byte-based operations live in `blender-typescript`. Each background job uses factory startup, automatic script execution disabled, a private temporary directory, and JSON data files. Use trusted projects with Blender. Set `threads`, `timeoutMs`, and `signal` to control a job.

## Mesh construction

A mesh contains `vertices` as XYZ triples and `faces` as arrays of zero-based indices. Face winding is counterclockwise from outside. Assign `smooth` as a boolean or one boolean per face. Per-face `materials` holds names from the scene palette. An empty name inherits the object's material.

Ray casting, previews and GLB export average normals across connected smooth faces. Flat faces keep crisp edges. For a cylinder with a smooth wall and flat caps, set `const tube = cylinder()` and then `tube.smooth = tube.faces.map(face => face.length === 4)`. The geometry helper `vertexNormals(mesh)` averages all adjacent faces for operations such as solidify.

| Geometry | Constructor and defaults |
| --- | --- |
| Plane, grid | `plane(2)`, `grid(2, 2, 2)` with X and Y vertex counts and side length |
| Cube, rounded box | `cube(2)`, `box([2, 2, 2], 0, 3)` with dimensions, corner radius and corner steps |
| Cylinder and cone | `cylinder(1, 2, 32)`, `cone(1, 0, 2, 32)` with radii, depth and segment count |
| Spheres | `uvSphere(1, 32, 16)` and `icoSphere(1, 2)` |
| Torus | `torus(1, 0.25, 48, 12)` with major and minor radii and segment counts |
| Surface of revolution | `lathe(profile, 32, false)` with a bottom-to-top array of radius and height pairs |
| Polygon prism | `extrude(outline, 1)` centers a simple XY outline about Z = 0. Supply distinct points in either winding, with edges meeting only at adjacent corners. |

Use `applyModifiers` directly or attach a stack to a mesh object. Stacks evaluate in array order in local coordinates. Subdivision supports Catmull–Clark smoothing or linear splits with `simple: true`. The mirror modifier welds vertices on its plane within `merge`. Solidify offsets along vertex normals and closes boundary edges. Array uses a constant translation. Triangulation projects onto the dominant plane and clips ears for concave faces.

```js
import { applyModifiers, meshStats, plane } from "blender-typescript"

const tiles = applyModifiers(plane(1), [
  { type: "solidify", thickness: 0.1 },
  { type: "array", count: 3, offset: [1.1, 0, 0] },
])
console.log(meshStats(tiles).volume) // approximately 0.3
```

`meshStats` checks boundary edges, non-manifold edges and winding. Volume is the absolute signed volume for closed oriented meshes and `null` for open surfaces. Use simple, consistently oriented polygons. Mesh limits are two million vertices and faces each, 65,536 corners per polygon, and 4,096 corners for concave triangulation.

### Measure a CAD part

Pass the shared vertices from `cad-typescript` directly to `fromIndexedMesh`. Each CAD surface becomes a smoothing group, so a curved wall stays smooth where it meets a sharp rim. Coordinates keep their original units. For a part in millimeters, `meshStats` gives area in mm² and volume in mm³.

```js
import { fromIndexedMesh, meshStats } from "blender-typescript"

const mesh = fromIndexedMesh(part.indexedMesh(), { faceGroups: true })
const { bounds, closed, volume } = meshStats(mesh)
```

For a buffer with separate vertices on each surface, use `fromIndexedMesh(part.mesh(), { weld: true, faceGroups: true })`. Welding keeps the first position in each grid cell. The default grid spacing is 0.000001 scene units. Set a positive `weld` value to choose a spacing fine enough to preserve every triangle. Surface ranges use `start` and `count` in index entries and cover the triangles in order.

## Animation and rendering

Set a parent using its object name. Transform tracks support `location`, `rotation`, and `scale`. Call `scene.keyframe(name, channel, frame, value, interpolation)` with `"linear"` or `"constant"`. Interpolation applies to a whole track. Values hold at each end. Inserting at the same frame replaces the value.

The CPU renderer uses a bounding volume hierarchy, camera clipping, smooth and flat normals, linear-light sampling, metallic and roughness shading, emission, sun, point and square area lights, soft shadows, ambient occlusion, and mirror reflections. Perspective cameras use the sensor width and lens in millimeters with automatic sensor fit. Orthographic cameras use `orthoScale`. The first camera becomes active, and `scene.camera` selects a different camera by name.

| Option | Default | Effect |
| --- | --- | --- |
| `width`, `height` | Scene dimensions | Up to 16,384 on either axis and 33,554,432 pixels total |
| `frame` | Scene start | Time sampled across all tracks |
| `samples`, `seed` | 1, 0 | Deterministic antialiasing and light sampling |
| `occlusion`, `bounces` | 0, 0 | Occlusion radius in scene units and reflection depth |
| `shadows`, `transparent` | true, false | Shadow rays and film alpha |
| `pass` | `"beauty"` | `"normal"` maps world normals to RGB, `"depth"` maps near to white and far to black |
| `exposure` | 0 | Stops applied before the sRGB transfer function |

The native renderer is designed for reproducible previews. Cycles handles path tracing, Blender material graphs, and Blender color management. The README image uses 48 samples, one reflection bounce, and a 0.44-unit occlusion radius.

## Formats

| Format | Read | Write |
| --- | --- | --- |
| Scene JSON v1 | `Scene.fromJSON` validates geometry, materials, parents and tracks | `scene.serialize()` retains procedural modifier stacks |
| Blender | Native headers, SDNA names, raw, gzip and Zstandard streams, and local CustomData mesh geometry. `readBlend` uses Blender for evaluated snapshots | `saveBlend` via Blender |
| OBJ | `readOBJ` combines polygons, position indices, relative references, material names and numbered smoothing groups into one mesh | `writeOBJ` and `writeMTL` emit positions, polygons, smoothing groups and material properties |
| STL | `readSTL` handles ASCII and binary and welds equal positions | `writeSTL` emits binary triangles and normals |
| GLB | The offline viewer plays embedded assets with Three.js | `writeGLB` includes hierarchy, triangles, normals, metallic-roughness materials, emission, cameras, punctual lights and animation |
| PNG | Standard image viewers | `encodePNG` writes 8-bit RGBA with sRGB metadata |

Native project inspection accepts a 512 MiB expanded file by default. The geometry reader uses the embedded mesh layout, position and corner vertex attributes, polygon offsets, and sharp-face flags. It returns stored local shapes. For transforms, animation, material slots, evaluated modifiers and generated curve surfaces, choose `readBlend`. That path samples the current or requested frame, flattens parenting to world transforms, and reads Principled material values. An existing project passed directly to Cycles retains the full Blender scene.

OBJ import uses positions and polygon winding to derive normals. The Node reader loads a referenced same-name MTL sibling, including diffuse and emissive colors, roughness and metallic factors. Materials with a name alone receive neutral gray. Use `readMTL(text)` to read other palettes. STL preserves geometry. GLB converts Z up to Y up at the scene root and represents area lights as point lights. It samples rotations in increments of at most 7.5 degrees of total Euler travel, preserving full turns. Pass `{ frame: 12 }` for a static GLB.

`mesh.smoothingGroups` stores an optional integer per face. Smooth faces share normals within each numbered group, keeping CAD surface boundaries sharp. Zero selects flat shading. An explicit `smooth` flag takes priority, with group 1 as the default for smooth faces. The Blender bridge marks group boundaries as sharp edges and computes group numbers from the evaluated mesh when reopening a project.

## Local reference checks

The reference script creates primitives independently with [Blender mesh operators](https://docs.blender.org/api/4.5/bpy.ops.mesh.html). It compares topology, area and volume, reopens a generated project, checks fractional frame transforms and camera projection, imports GLB, reads uncompressed and compressed meshes, and renders with Cycles. It measures numerical differences as `abs(actual - reference) / (1 + abs(reference))`. The thresholds are 0.00003 for primitive measurements, 0.00005 for GLB motion and 0.00001 for the remaining values.

Format references include Blender's [file headers](https://github.com/blender/blender/blob/main/source/blender/blenloader_core/BLO_core_blend_header.hh) and [block layouts](https://github.com/blender/blender/blob/main/source/blender/blenloader_core/BLO_core_bhead.hh), and the [Khronos glTF 2.0 specification](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html).
