"""Emit independent geometry and scene measurements with Blender's Python API."""
import json
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector
from bpy_extras.object_utils import world_to_camera_view

root = Path(sys.argv[sys.argv.index("--") + 1])
config = json.loads((root / "cases.json").read_text())
results = {"version": bpy.app.version_string, "primitives": []}
bpy.ops.wm.read_factory_settings(use_empty=True)
for kind, options in config["primitives"]:
    getattr(bpy.ops.mesh, "primitive_" + kind + "_add")(**options)
    mesh = bpy.context.object.data
    mesh.calc_loop_triangles()
    volume = 0.0
    area = 0.0
    for tri in mesh.loop_triangles:
        a, b, c = (mesh.vertices[i].co for i in tri.vertices)
        volume += a.dot(b.cross(c)) / 6
        area += tri.area
    results["primitives"].append(dict(vertices=len(mesh.vertices), edges=len(mesh.edges),
                                      faces=len(mesh.polygons), triangles=len(mesh.loop_triangles),
                                      area=area, volume=volume))
    if kind == "cylinder" and not options:
        for face in mesh.polygons:
            face.use_smooth = len(face.vertices) == 4
        mesh.update()
        normals = {}
        for face in mesh.polygons:
            for i in face.loop_indices:
                point = mesh.vertices[mesh.loops[i].vertex_index].co
                if point.x > 0.99999 and point.z > 0.99:
                    normals["wall" if face.use_smooth else "cap"] = list(mesh.corner_normals[i].vector)
        results["cylinderNormals"] = normals


def sample(scene, glb=False):
    samples = []
    for frame in config["frames"]:
        f = frame - 1 if glb else frame
        scene.frame_set(math.floor(f), subframe=f - math.floor(f))
        row = {}
        for name in config["names"]:
            obj = scene.objects[name]
            matrix = obj.matrix_world
            row[name] = list(matrix.translation) if glb else [x for col in matrix.col for x in col]
        if not glb:
            view = world_to_camera_view(scene, scene.camera, Vector((1, 0, 0)))
            row["view"] = list(view)
        samples.append(row)
    return samples


bpy.ops.wm.open_mainfile(filepath=str(root / "project.blend"), use_scripts=False, load_ui=False)
scene = bpy.context.scene
results["blend"] = sample(scene)
bpy.ops.wm.save_as_mainfile(filepath=str(root / "compressed.blend"), compress=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.scene.render.fps = 24
bpy.ops.import_scene.gltf(filepath=str(root / "project.glb"))
results["glb"] = sample(bpy.context.scene, True)
(root / "reference.json").write_text(json.dumps(results, allow_nan=False))
