# Meshes from Blender code

An experiment, not part of the app: Claude writes Blender Python that builds an asset from one sentence, looks at renders of it and
improves it. No picture, no mesh model and no GPU.

```sh
python3 scripts/blender-code/run.py ~/.cache/work/supplydrop/blender-code/new oak-chest --blender $MESH_MODELS/blender
```

`briefs.json` holds the assets, `brief.md` the rules every one gets. `check.py` is the only program Claude may run: it builds, measures
and photographs the scene, and `final` bakes one texture set and writes `asset.glb`. `compare.py` photographs any other GLB the same way.
The code Claude writes runs in Blender with your user's rights. Only the brief tells it to leave files and the network alone.

## First results, 26 December 2026

Opus 5.6 at high effort, one try each, two at a time on 16 busy CPU threads:

| Asset | Minutes | Tokens at API prices | Triangles |
| --- | ---: | ---: | ---: |
| Oak chest, opens | 20 | $2.34 | 9,488 |
| Human skull | 36 | $3.63 | 4,634 |
| Cave spider, 73 bones, 3 clips | 18 | $2.51 | 19,900 |
| Town guard, mannequin bone names, 2 clips | 59 | $5.47 | 55,873 |

All four, with the session around them, took 55 points of a Pro plan's 5-hour window and 7 of its week.

- Hard surfaces, moving parts and thin parts are clearly better than from TRELLIS.2: real rivets, hinge, hollow inside. The lid touches the body only at the hinge.
- Loops close exactly, planted feet keep one speed, and nothing sinks more than 2 mm into the floor.
- Faces are the weak spot: the guard has a tear beside the nose and hair like a helmet. The skull's proportions are a little off.
- Many rounds went into faults of the bake (rays that hit a neighboring part, shared texture space), not into the shape.
- Not tried: import into Unreal, the bone axes of the mannequin, collision, other models or lower effort.
