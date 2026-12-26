# Meshes from Blender code

An experiment, not part of the app: a language model writes Blender Python that builds an asset from one short description, looks at
renders of it and improves it. No picture, no mesh model and no GPU.

```sh
python3 scripts/blender-code/run.py ~/.cache/work/supplydrop/blender-code/new oak-chest --blender $MESH_MODELS/blender \
  --model claude:claude-opus-5-6:medium
```

`--model` is provider:model:effort like elsewhere in the app, with Claude Code or Codex as the provider. The same command goes on with
an asset that a usage limit stopped.

`briefs.json` holds the assets, `brief.md` the rules every one gets. `check.py` builds, measures and photographs the scene, and `final`
bakes one texture set and writes `asset.glb`. `compare.py` photographs any other GLB the same way.

The generated code has no network and can only change the asset's folder. With Claude, bubblewrap also hides the home folder from it, and
Claude itself may only use files in that folder and start `./check`. With Codex, its own sandbox does this, but it can read other files.
Linux only: native Windows still needs a sandbox.

## Results, 26 December 2026

One try each. Prices are what the tokens would cost on the API.

| Asset | Opus 5.6 low | medium | high | Sonnet 5.6 medium |
| --- | ---: | ---: | ---: | ---: |
| Wyvern, 3 clips | | $5.15 | $5.19 | |
| Dire wolf, 3 clips | | $4.05 | $5.00 | |
| Giant toad, 3 clips | | $4.80 | $4.59 | |
| Cave spider, 3 clips | | $2.09 | $2.51 | |
| Town guard, 2 clips | | | $5.47 | $1.22 |
| Oak chest | $1.66 | $2.24 | $2.34 | |
| Human skull | $3.03 | | $3.63 | $0.67 |
| Spinning wheel | $1.99 | $2.54 | $2.51 | $0.66 |
| Potted fern | | | | $0.40 |

Opus took 15 to 60 minutes each, Sonnet 4 to 24, with up to seven at a time on a busy 16-thread computer.

- High effort isn't visibly better than medium. Medium made the better wyvern and wolf, the toads and spiders are a matter of taste.
- Low is as good as high for props. Not tried on creatures.
- Sonnet is enough for props and clearly weaker on the skull. Not tried on animals.
- Creatures are a strength: hair, scales and wing skin read well, loops close exactly, planted feet keep one speed and nothing sinks more
  than 2 mm into the floor. The toad hops, which the app's own creature rig can't do.
- Hard surfaces, moving parts and thin parts are clearly better than from TRELLIS.2, which is still better at human faces and skulls.
- Codex ran `./check` in its sandbox, but its usage limit came before the asset was done.

`to_fbx.py` turns `asset.glb` into an FBX that `unreal/import_generated.py` takes unchanged. Tried in Unreal: the chest as separate parts
with their own collision, the spider with its three clips, the guard on his own skeleton, and the guard fitted by `mesh/rig.py` to
Epic's mannequin, walking with Epic's clip.

- `rig.py` treats a sheathed sword as skin, so it breaks at the thigh. Parts that follow one bone in the source should stay on one bone.
- The importer says "Could not check bind poses" for the skeletal ones. They looked right, but nobody looked into it.
- Not tried: collision during play, other companies' models, mannequin clips on the guard's own skeleton.
