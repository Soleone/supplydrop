"""Camera, light and picture sheets, the same for every mesh so that pictures can be compared. CPU only."""
import math
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

THREADS = 6  # several builds share the machine


def pixels_of(image):
    pixels = np.empty(len(image.pixels), np.float32)
    image.pixels.foreach_get(pixels)
    return pixels.reshape(image.size[1], image.size[0], 4)


def bounds(objects):
    graph = bpy.context.evaluated_depsgraph_get()
    points = []
    for o in objects:
        e = o.evaluated_get(graph)
        co = np.empty(len(e.data.vertices) * 3, np.float32)
        e.data.vertices.foreach_get("co", co)
        points.append(co.reshape(-1, 3) @ np.array(e.matrix_world)[:3, :3].T + np.array(e.matrix_world)[:3, 3])
    points = np.concatenate(points)
    return points.min(0), points.max(0)


def light(pixels=512, samples=12):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    scene.render.use_persistent_data = True
    scene.render.threads_mode, scene.render.threads = "FIXED", THREADS
    scene.render.resolution_x = scene.render.resolution_y = pixels
    scene.render.resolution_percentage = 100
    scene.world = bpy.data.worlds.new("Stage")
    background = scene.world.node_tree.nodes["Background"]
    background.inputs[0].default_value = (.4, .4, .42, 1)
    sun = bpy.data.objects.new("StageSun", bpy.data.lights.new("StageSun", "SUN"))
    sun.data.energy = 3
    sun.rotation_euler = (math.radians(50), 0, math.radians(30))
    scene.collection.objects.link(sun)
    camera = bpy.data.objects.new("StageCamera", bpy.data.cameras.new("StageCamera"))
    scene.collection.objects.link(camera)
    scene.camera = camera


def shot(center, diagonal, yaw, pitch=24):
    """yaw 0 looks at the front (-Y), 90 at its left side (+X)."""
    scene, camera = bpy.context.scene, bpy.context.scene.camera
    a, b = math.radians(yaw - 90), math.radians(pitch)
    away = Vector((math.cos(a) * math.cos(b), math.sin(a) * math.cos(b), math.sin(b)))
    distance = 1.02 * diagonal / 2 / math.sin(camera.data.angle / 2)
    camera.data.clip_start = distance * .01
    camera.location = Vector(center) + away * distance
    camera.rotation_euler = (-away).to_track_quat("-Z", "Y").to_euler()
    # In the work folder: Windows gives a sandbox no use of a temporary one that Python makes.
    file = Path("shot.png").resolve()
    scene.render.filepath = str(file)
    bpy.ops.render.render(write_still=True)
    image = bpy.data.images.load(str(file))
    pixels = pixels_of(image)
    bpy.data.images.remove(image)
    file.unlink()
    return pixels


def sheet(shots, columns, path):
    blank = np.ones_like(shots[0])
    shots = shots + [blank] * (-len(shots) % columns)
    rows = [np.concatenate(shots[i:i + columns], 1) for i in range(0, len(shots), columns)]
    pixels = np.concatenate(rows[::-1], 0)
    image = bpy.data.images.new("Sheet", pixels.shape[1], pixels.shape[0])
    image.pixels.foreach_set(pixels.ravel())
    image.filepath_raw = str(Path(path).resolve())
    image.file_format = "PNG"
    image.save()


def four_sides(objects, path):
    """The back and the left side, below them the front and the front from its right, which src/media.js shows alone."""
    low, high = bounds(objects)
    diagonal = float(np.linalg.norm(high - low))
    sheet([shot((low + high) / 2, diagonal, yaw) for yaw in (210, 90, 0, 30)], 2, path)
