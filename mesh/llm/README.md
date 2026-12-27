# Meshes written by a language model

Claude or ChatGPT writes Blender Python that builds an asset from its description, looks at renders of it and improves it. No
mesh model and no graphics card: Blender runs on the processor. On the Generate page choose Language model, or:

```sh
supplydrop draft new "An oak chest with iron bands" --kind prop --llm claude:claude-sonnet-5-6:medium
```

It needs Blender in the models folder (the app installs it on Windows, else see [mesh/README.md](../README.md)) and Claude Code or Codex,
signed in. On Linux also bubblewrap.

- `src/llm-builder.js` starts the agent. It gets `brief.md`, the asset, and a folder for `build.py`. It can only read and write files
  there and call one tool, `look`, which `src/llm-look.js` serves. No shell, no web, none of the user's own settings.
- Pictures to go by, a reference or the examples of the project, come through `look` too, so they work the same with every agent.
- `judgeBuilt` in `src/checks.js` is the check: a small model looks at the four sides and the clips. What it rejects twice is corrected once.
- `check.py` builds, measures and photographs the scene. `final` bakes one texture set, joins everything into one mesh and writes
  `asset.glb`. It also measures how fast planted feet slide back in a loop, which is how fast the game has to move the creature.
  Objects that clips move, such as a lid, get a bone each. `stage.py` is its camera and light.
- To add or change only animations, the model writes `clips.py`, which runs after the finished `build.py`. `check.py` refuses it if meshes, materials,
  weights or bones come out different. Both become one `build.py` afterwards, so the next change can be to anything.
- A creature the app rigged itself gets animations the same way. Its `build.py` is `creature.py`, which only loads the finished GLB, nothing is
  baked again, and `../creature/fbx.py` writes its FBX as for any other creature.
- `to_fbx.py` turns that into an FBX for `unreal/import_generated.py`, with collision or with skeleton and clips.
- The generated code runs with no network and no files but its own: in bubblewrap on Linux, and through `sandbox.ps1` in an AppContainer on
  Windows, which lets that container read Blender's folder.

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

Opus took 15 to 60 minutes each, Sonnet 4 to 24, with up to seven at a time on a busy 16-thread computer. The app builds one for every
four threads at once, at most four.

- High effort isn't visibly better than medium. Medium made the better wyvern and wolf, the toads and spiders are a matter of taste.
- Low is as good as high for props. Not tried on creatures.
- Sonnet is enough for props and clearly weaker on the skull. Not tried on animals.
- The smallest models are fast and careless: GPT-6 Luna medium put a chest's lid beside its hinge, Haiku 5.5 low made a stool with blotchy
  wood ($0.02).
- Changing a finished asset is cheap: Sonnet low made a lantern taller and hung it on a chain for $0.21.
- Adding animations: Opus medium gave the marsh toad a death and a hit reaction in 25 minutes ($1.68). Mesh, weights and its three
  older clips came out identical.
- On creatures the app rigged itself, Opus medium taught a cobra to coil up and sleep in 8 minutes ($1.18), and a winged wolf with 20 clips
  to shake itself dry in 7 ($0.91). Shape and older clips stayed within 0.1 mm.
- A picture to go by helps a lot: Sonnet low rebuilt a covered well from one in 5 minutes ($0.51), with the green roof the description asked
  for instead and a crank that turns.
- Haiku low made a good folding chair ($0.08), but needs more tries: a chest took 13 minutes ($0.37).
- The check rejected a chest with its lid beside its hinge and passed a good lantern, shield, toad and well. It can miscount: it once took
  four legs for six.
- Creatures are a strength: hair, scales and wing skin read well, loops close exactly, planted feet keep one speed and nothing sinks more
  than 2 mm into the floor. The toad hops, which the app's own creature rig can't do.
- Hard surfaces, moving parts and thin parts are clearly better than from TRELLIS.2, which is still better at human faces and skulls.

Tried in Unreal: a chest as separate parts with their own collision, a spider and a toad with their three clips, a lantern and a chest with
one clip, and the guard on his own skeleton. Bind poses are fine.

- Not tried: collision during play, the bigger ChatGPT models, mannequin clips on the guard's own skeleton.
