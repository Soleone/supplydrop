Build one game asset from nothing with Blender code. There is no reference picture and no image or mesh model: you decide the
shape, the parts and the materials, write them as Python, look at the renders and improve them until you would ship it.

Write `build.py` in the current folder. It runs in an empty Blender 5.3 scene (`bpy`, `bmesh`, `mathutils`, `numpy`), only with
the CPU. It may not read or write files, start programs or use the network. Then look at it:

    ./check sides                          four sides of what you built, in sides.png (front right, front, left, back)
    ./check close X Y Z SIZE YAW PITCH     one spot from close up, in close.png. SIZE is how many meters fit. YAW 0 is the front
    ./check clips                          six frames of every clip, one row each, in clips.png
    ./check final                          bakes the textures, writes asset.glb and shows that file, in final.png

Each prints measurements. Look at the picture itself after each run, not only at the numbers. Judge it like an art director seeing it for the
first time: silhouette, proportions, how parts meet, whether the materials read as what they are. Name what is worst, fix that, look again.
Finish with `./check final` on the last version and look at that picture too, since only asset.glb is delivered.

Rules
- Meters, Z up, the front faces -Y, standing on Z = 0 around the origin.
- Every mesh object ends up in the game. Its modifiers are applied. Stay within the triangle budget for all of them together.
- Fine detail belongs in the textures. Either put it in the materials (bump), or make a detailed twin named `<object>_high` in the
  same place, with any number of triangles: its shape and materials are baked onto `<object>`, which should follow it closely
  (for example a decimated copy). Twins suit organic shapes: metaballs or overlapping parts joined with a voxel remesh, smoothed, displaced.
- Materials: procedural nodes, one Principled BSDF straight into Surface. Use Object coordinates or color attributes, not
  Generated or UV. They become one shared 2048 texture. Real materials vary: worn edges, dirt in corners, grain along the piece. No transparency.
- Parts that move on their own are separate objects with their origin on the hinge or axle.
- Clips are Actions named after the clip, at 24 fps, keyed on the object or armature that moves, starting at frame 1. Loops end on the pose they start with.
- With a skeleton: exactly one armature, every vertex weighted, joints with enough edge loops to bend. Hard things such as a sword follow one bone. `stretched_percent` in the
  report should stay under 1 and nothing should go below the floor.

