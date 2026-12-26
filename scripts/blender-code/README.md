# Meshes from Blender code

An experiment, not part of the app: Claude writes Blender Python that builds an asset from one sentence, looks at renders of it and
improves it. No picture, no mesh model and no GPU.

```sh
python3 scripts/blender-code/run.py ~/.cache/work/supplydrop/blender-code/new oak-chest --blender $MESH_MODELS/blender
```

`briefs.json` holds the assets, `brief.md` the rules every one gets. `check.py` is the only program Claude may run: it builds, measures
and photographs the scene, and `final` bakes one texture set and writes `asset.glb`. `compare.py` photographs any other GLB the same way.
The code Claude writes runs in Blender with your user's rights. Only the brief tells it to leave files and the network alone.

## Results, 26 December 2026

One try each, two or three at a time on 16 busy CPU threads. Prices are what the tokens would cost on the API.

| Asset | Opus 5.6 | Sonnet 5.6, medium effort |
| --- | --- | --- |
| Oak chest, opens | 20 min, $2.34 (medium effort: 19 min, $2.24, just as good) | |
| Spinning wheel, turns | 13 min, $2.54 (medium effort) | 5 min, $0.66, just as good |
| Potted fern | | 4 min, $0.40 |
| Human skull | 36 min, $3.63 | 11 min, $0.67, clearly weaker proportions |
| Cave spider, 73 bones, 3 clips | 18 min, $2.51 | |
| Town guard, mannequin bone names, 2 clips | 59 min, $5.47 | 24 min, $1.22, simpler up close |

Opus ran at high effort where nothing else is said. Its first four, with the session around them, took 55 points of a Pro plan's 5-hour
window and 7 of its week.

- Sonnet is enough for props. Opus earns its price on heads and other organic shapes.
- Hard surfaces, moving parts and thin parts are clearly better than from TRELLIS.2: real rivets, hinge, hollow inside.
- Loops close exactly, planted feet keep one speed, and nothing sinks more than 2 mm into the floor.
- Faces and proportions are the weak spot. TRELLIS.2 is still better there.
- Many rounds went into faults of the bake, not into the shape. `check.py` has since fixed the ones found.

`to_fbx.py` turns `asset.glb` into an FBX that `unreal/import_generated.py` takes unchanged. Tried in Unreal: the chest as separate parts
with their own collision, the spider with its three clips, the guard on his own skeleton, and the guard fitted by `mesh/rig.py` to
Epic's mannequin, walking with Epic's clip.

- `rig.py` treats a sheathed sword as skin, so it breaks at the thigh. Parts that follow one bone in the source should stay on one bone.
- The importer says "Could not check bind poses" for the skeletal ones. They looked right, but nobody looked into it.
- Not tried: collision during play, other companies' models, mannequin clips on the guard's own skeleton.
