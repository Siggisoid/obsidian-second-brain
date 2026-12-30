# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""One step in Blender, without a window: run script.py on scene.blend, save it, export
model.glb and take four pictures. Blender itself runs this file:

    blender --background --factory-startup --python blender_step.py -- <folder> <keep|new> [object to look at]
"""

import contextlib
import io
import json
import math
import os
import sys
import traceback
from pathlib import Path

import bpy
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
from guard import guard  # noqa: E402

SOLID = {"MESH", "CURVE", "SURFACE", "FONT", "META"}
VIEWS = [(1, -1.4, .75), (0, -1, .12), (1, 0, .12), (-1, 1.4, .75)]  # three quarters, front, right, back


def corners(objects):
    graph = bpy.context.evaluated_depsgraph_get()
    return [o.matrix_world @ Vector(c) for o in objects for c in o.evaluated_get(graph).bound_box]


def box(objects):
    points = corners(objects)
    low, high = (Vector([pick(p[i] for p in points) for i in range(3)]) for pick in (min, max))
    return low, high


def report(objects):
    graph = bpy.context.evaluated_depsgraph_get()
    low, high = box(objects)
    lines = [f"Whole scene: {len(objects)} objects, size x={high.x - low.x:.3f} y={high.y - low.y:.3f} "
             f"z={high.z - low.z:.3f} m, lowest point z={low.z:.3f}"]
    for o in objects[:60]:
        a, b = box([o])
        faces = len(o.evaluated_get(graph).data.polygons) if o.type == "MESH" else 0
        lines.append(f"- {o.name}: centre {tuple(round(v, 3) for v in (a + b) / 2)}, size {tuple(round(v, 3) for v in b - a)}, {faces} faces")
    return "\n".join(lines + (["- ..."] if len(objects) > 60 else []))


def photograph(objects, folder):
    """Changes the scene, so it comes after saving."""
    scene = bpy.context.scene
    low, high = box(objects)
    middle, radius = (low + high) / 2, max((high - low).length / 2, 1e-4)
    for o in [o for o in scene.objects if o.type == "LIGHT"]:
        bpy.data.objects.remove(o)
    world = scene.world = bpy.data.worlds.new("view")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (.55, .57, .6, 1)
    camera = bpy.data.objects.new("view", bpy.data.cameras.new("view"))
    camera.data.clip_start, camera.data.clip_end = radius / 100, radius * 100
    scene.collection.objects.link(camera)
    scene.camera = camera
    for turn, strength in ((.6, 3.2), (-1.1, 1.2)):
        sun = bpy.data.objects.new("view", bpy.data.lights.new("view", "SUN"))
        sun.data.energy, sun.data.angle, sun.rotation_euler = strength, .2, (.8, .1, turn)
        scene.collection.objects.link(sun)
    scene.render.engine = "BLENDER_EEVEE"
    scene.view_settings.view_transform = "Standard"
    scene.render.resolution_x = scene.render.resolution_y = 720
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    away = radius / math.sin(camera.data.angle / 2) * 1.05
    for i, view in enumerate(VIEWS):
        camera.location = middle + Vector(view).normalized() * away
        camera.rotation_euler = (middle - camera.location).to_track_quat("-Z", "Y").to_euler()
        scene.render.filepath = str(folder / f".view{i}.png")
        bpy.ops.render.render(write_still=True)


def main():
    folder, mode, *look = sys.argv[sys.argv.index("--") + 1:]
    folder = Path(folder)
    scene_file, said = folder / "scene.blend", io.StringIO()
    if mode == "keep" and scene_file.exists():
        bpy.ops.wm.open_mainfile(filepath=str(scene_file), load_ui=False)
    else:
        bpy.ops.wm.read_factory_settings(use_empty=True)
    os.chdir(folder)
    problem = ""
    release = guard(folder)
    try:
        code = compile((folder / "script.py").read_text(encoding="utf-8"), "script.py", "exec")
        with contextlib.redirect_stdout(said):
            exec(code, {"__name__": "__main__", "bpy": bpy})
    except BaseException:  # also a sys.exit() in the script
        problem = traceback.format_exc(limit=-3)[-3000:]
    release()
    text = ""
    if not problem:
        if bpy.context.object and bpy.context.object.mode != "OBJECT":
            bpy.ops.object.mode_set(mode="OBJECT")
        bpy.context.view_layer.update()
        objects = [o for o in bpy.context.scene.objects if o.type in SOLID and not o.hide_render]
        bpy.ops.wm.save_as_mainfile(filepath=str(scene_file), compress=True)
        if objects:
            text = report(objects)
            bpy.ops.export_scene.gltf(filepath=str(folder / "model.glb"), export_format="GLB", export_apply=True,
                                      export_cameras=False, export_lights=False)
            shown = [o for o in objects if o.name in look] or objects
            photograph(shown, folder)
        else:
            text = "The scene is empty."
    (folder / ".step.json").write_text(json.dumps({"problem": problem, "said": said.getvalue()[-3000:], "report": text}), encoding="utf-8")


main()
