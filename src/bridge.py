"""JSON transport for background Blender. All user data travels in files."""
import json
import math
import sys
from pathlib import Path

import bpy
from mathutils import Matrix

request = json.loads(Path(sys.argv[sys.argv.index("--") + 1]).read_text("utf-8"))


def frame_set(scene, frame):
    whole = math.floor(frame)
    scene.frame_set(whole, subframe=frame - whole)


def material(name, spec):
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = [*spec["color"], 1.0]
    mat.metallic = spec.get("metallic", 0)
    mat.roughness = spec.get("roughness", 0.5)
    mat.use_nodes = True
    inputs = mat.node_tree.nodes.get("Principled BSDF").inputs
    inputs["Base Color"].default_value = mat.diffuse_color
    inputs["Metallic"].default_value = mat.metallic
    inputs["Roughness"].default_value = mat.roughness
    if "emission" in spec:
        inputs["Emission Color"].default_value = [*spec["emission"], 1]
        inputs["Emission Strength"].default_value = 1
    return mat


def create_data(spec, materials):
    name = spec["name"]
    kind = spec["type"]
    if kind == "mesh":
        mesh = spec["mesh"]
        data = bpy.data.meshes.new(name)
        data.from_pydata(mesh["vertices"], [], mesh["faces"])
        data.update()
        smooth = mesh.get("smooth")
        groups = mesh.get("smoothingGroups")
        edge_groups = {}
        names = mesh.get("materials")
        slots = {}
        for poly in data.polygons:
            i = poly.index
            flag = smooth[i] if isinstance(smooth, list) else smooth
            poly.use_smooth = flag if flag is not None else bool(groups and groups[i])
            if groups and poly.use_smooth:
                group = groups[i] or 1
                for loop in poly.loop_indices:
                    edge = data.loops[loop].edge_index
                    if edge_groups.setdefault(edge, group) != group:
                        data.edges[edge].use_edge_sharp = True
            key = (names[i] if names else "") or spec.get("material", "")
            if key not in slots:
                slots[key] = len(slots)
                data.materials.append(materials.get(key))
            poly.material_index = slots[key]
        if groups:
            data.update()
        return data
    if kind == "camera":
        data = bpy.data.cameras.new(name)
        data.type = "ORTHO" if spec.get("projection") == "orthographic" else "PERSP"
        data.lens = spec.get("lens", 50)
        data.sensor_width = spec.get("sensorWidth", 36)
        data.ortho_scale = spec.get("orthoScale", 6)
        data.clip_start = spec.get("near", 0.1)
        data.clip_end = spec.get("far", 1000)
        return data
    if kind == "light":
        data = bpy.data.lights.new(name, spec["kind"].upper())
        data.energy = spec.get("energy", 1 if data.type == "SUN" else 100)
        data.color = spec.get("color", [1, 1, 1])
        if data.type == "AREA":
            data.shape = "SQUARE"
            data.size = spec.get("size", 1)
        elif data.type == "POINT":
            data.shadow_soft_size = spec.get("size", 0)
        return data
    return None


def animate(obj, spec):
    obj.rotation_mode = "XYZ"
    for key in ("location", "rotation", "scale"):
        if key in spec:
            setattr(obj, "rotation_euler" if key == "rotation" else key, spec[key])
    if "hidden" in spec:
        obj.hide_render = spec["hidden"]
    interpolations = {}
    for key, track in spec.get("animation", {}).items():
        path = "rotation_euler" if key == "rotation" else key
        interpolations[path] = track.get("interpolation", "linear").upper()
        for item in track["keys"]:
            setattr(obj, path, item["value"])
            obj.keyframe_insert(data_path=path, frame=item["frame"])
    if interpolations:
        action = obj.animation_data.action
        for layer in action.layers:
            for strip in layer.strips:
                for bag in strip.channelbags:
                    for curve in bag.fcurves:
                        for point in curve.keyframe_points:
                            point.interpolation = interpolations[curve.data_path]
                        curve.update()


def build(doc):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.frame_start, scene.frame_end = doc["start"], doc["end"]
    scene.render.fps = round(doc["fps"])
    scene.render.fps_base = scene.render.fps / doc["fps"]
    scene.render.resolution_x, scene.render.resolution_y = doc["width"], doc["height"]
    scene.render.resolution_percentage = 100
    scene.world = bpy.data.worlds.new("World")
    scene.world.color = doc["background"]
    scene.world.use_nodes = True
    background = scene.world.node_tree.nodes["Background"].inputs
    background["Color"].default_value = [*doc["background"], 1]
    background["Strength"].default_value = doc["ambient"]
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 32
    materials = {k: material(k, m) for k, m in doc["materials"].items()}
    objects = {}
    for spec in doc["objects"]:
        name = spec["name"]
        obj = bpy.data.objects.new(name, create_data(spec, materials))
        if obj.name != name:
            raise ValueError("Blender renamed object " + name + " to " + obj.name)
        scene.collection.objects.link(obj)
        objects[name] = obj
    for spec in doc["objects"]:
        obj = objects[spec["name"]]
        if "parent" in spec:
            obj.parent = objects[spec["parent"]]
        animate(obj, spec)
    if "camera" in doc:
        scene.camera = objects[doc["camera"]]
    frame_set(scene, doc["start"])
    return scene


def extract_material(mat):
    out = dict(color=list(mat.diffuse_color[:3]), roughness=mat.roughness, metallic=mat.metallic)
    if mat.use_nodes and mat.node_tree:
        bsdf = next((n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if bsdf:
            inputs = bsdf.inputs
            out["color"] = list(inputs["Base Color"].default_value[:3])
            out["roughness"] = inputs["Roughness"].default_value
            out["metallic"] = inputs["Metallic"].default_value
            power = inputs["Emission Strength"].default_value
            out["emission"] = [x * power for x in inputs["Emission Color"].default_value[:3]]
    out["color"] = [min(1, max(0, x)) for x in out["color"]]
    return out


def snapshot(scene):
    deps = bpy.context.evaluated_depsgraph_get()
    render = scene.render
    background, ambient = [0.05] * 3, 0.18
    if scene.world:
        background = list(scene.world.color)
        if scene.world.use_nodes and scene.world.node_tree:
            bg = next((n for n in scene.world.node_tree.nodes if n.type == "BACKGROUND"), None)
            if bg:
                background = list(bg.inputs["Color"].default_value[:3])
                ambient = bg.inputs["Strength"].default_value
    doc = dict(version=1, objects=[], materials={}, background=background, ambient=ambient,
               start=max(0, scene.frame_start), end=max(0, scene.frame_end), fps=render.fps / render.fps_base,
               width=render.resolution_x, height=render.resolution_y)
    for original in scene.objects:
        obj = original.evaluated_get(deps)
        world = obj.matrix_world.copy()
        loc, rotation, scale = world.decompose()
        spec = dict(name=obj.name, location=list(loc), rotation=list(rotation.to_euler("XYZ")),
                    scale=list(scale), hidden=obj.hide_render)
        data = obj.data
        if obj.type in ("MESH", "CURVE", "SURFACE", "FONT", "META"):
            mesh = obj.to_mesh()
            try:
                # Parent scale and child rotation can introduce shear. Preserve it in local geometry.
                trs = Matrix.LocRotScale(loc, rotation, scale)
                if any(abs(trs[i][j] - world[i][j]) > 1e-5 for i in range(3) for j in range(4)):
                    if abs(trs.determinant()) > 1e-12:
                        mesh.transform(trs.inverted() @ world)
                    else:
                        mesh.transform(world)
                        spec.update(location=[0]*3, rotation=[0]*3, scale=[1]*3)
                slots = []
                for slot in obj.material_slots:
                    mat = slot.material
                    slots.append(mat.name if mat else "")
                    if mat and mat.name not in doc["materials"]:
                        doc["materials"][mat.name] = extract_material(mat)
                spec.update(type="mesh", mesh=dict(vertices=[list(v.co) for v in mesh.vertices],
                            faces=[list(p.vertices) for p in mesh.polygons],
                            smooth=[p.use_smooth for p in mesh.polygons],
                            materials=[slots[p.material_index] if p.material_index < len(slots) else ""
                                       for p in mesh.polygons]))
                if "sharp_edge" in mesh.attributes:
                    groups, _ = mesh.calc_smooth_groups()
                    spec["mesh"]["smoothingGroups"] = [
                        groups[p.index] if p.use_smooth else 0 for p in mesh.polygons
                    ]
            finally:
                obj.to_mesh_clear()
        elif obj.type == "CAMERA":
            spec.update(type="camera", projection="orthographic" if data.type == "ORTHO" else "perspective",
                        lens=data.lens, sensorWidth=data.sensor_width, orthoScale=data.ortho_scale,
                        near=data.clip_start, far=data.clip_end)
            if original == scene.camera:
                doc["camera"] = obj.name
        elif obj.type == "LIGHT":
            kind = data.type.lower()
            spec.update(type="light", kind=kind if kind in ("sun", "area") else "point",
                        color=list(data.color), energy=max(0, data.energy),
                        size=getattr(data, "size", getattr(data, "shadow_soft_size", 0)))
        else:
            spec["type"] = "empty"
        doc["objects"].append(spec)
    return doc


def main():
    if "scene" in request:
        scene = build(request["scene"])
    else:
        bpy.ops.wm.open_mainfile(filepath=request["input"], load_ui=False, use_scripts=False)
        scene = bpy.context.scene
    if "frame" in request:
        frame_set(scene, request["frame"])
    output = request["output"]
    if request["op"] == "read":
        Path(output).write_text(json.dumps(snapshot(scene), allow_nan=False), "utf-8")
    elif request["op"] == "render":
        if not scene.camera:
            raise ValueError("Rendering requires an active camera")
        scene.render.engine = "CYCLES"
        scene.cycles.device = "CPU"
        scene.cycles.samples = request["samples"]
        scene.cycles.use_denoising = request.get("denoise", True)
        scene.render.resolution_percentage = 100
        scene.render.resolution_x = request.get("width", scene.render.resolution_x)
        scene.render.resolution_y = request.get("height", scene.render.resolution_y)
        scene.render.film_transparent = request.get("transparent", False)
        scene.render.image_settings.file_format = "PNG"
        scene.render.image_settings.color_mode = "RGBA"
        scene.render.image_settings.color_depth = "8"
        scene.render.use_file_extension = False
        scene.render.filepath = output
        if "FINISHED" not in bpy.ops.render.render(write_still=True):
            raise RuntimeError("Blender could not finish the render")
    else:
        bpy.context.preferences.filepaths.save_version = 0
        if "FINISHED" not in bpy.ops.wm.save_as_mainfile(filepath=output, check_existing=False):
            raise RuntimeError("Blender could not save the project")


main()
