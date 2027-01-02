# Meshes written by a language model

Claude or ChatGPT writes Blender Python that builds an asset from its description, looks at renders of it and improves it. No
mesh model and no graphics card: Blender runs on the processor. On the Generate page choose Language model, or:

```sh
supplydrop draft new "An oak chest with iron bands" --kind prop --llm claude:claude-sonnet-5-6:medium
```

It needs Blender in the models folder (the app installs it on Windows, else see [mesh/README.md](../README.md)) and Claude Code or Codex,
signed in. On Linux also bubblewrap.

- `src/llm-builder.js` starts the agent. It gets `brief.md`, `gotchas.md`, optional model-specific guardrails from `hints.json`, the asset request, and a folder for `build.py`. It can only read and write files there and call one tool, `look`, which `src/llm-look.js` serves. No shell, no web, none of the user's own settings.
- `gotchas.md` and `hints.json` are the hill-climbing levers. `gotchas.md` holds concise, high-signal modeling, rigging and animation lessons shared by every model without over-constraining top models. `hints.json` adds lightweight guardrails only for weaker models (such as Gemini, Haiku, or Sonnet) to prevent recurring mistakes like flat vertex-color output or inward-hinging paired wings.
- Pictures to go by, a reference or the examples of the project, come through `look` too, so they work the same with every agent.
- `judgeBuilt` in `src/checks.js` is the check: a small model looks at the four sides and the clips. What it rejects twice is corrected once.
- `check.py` builds, measures and photographs the scene. On `clips` and `final`, it runs every-frame stretch checks (`max_stretch`, `stretched_percent`), loop continuity (`loop_err_m`), skinning hygiene (`unweighted_verts`, `over4_verts`, `dead_bones`), floor clearance (`lowest_mm`), and `BVHTree.overlap` animation-induced self-overlap detection between rest-separated parts or left/right paired limbs. `final` bakes one texture set (Color, Normal, Roughness/Metallic, and Emission), joins everything into one mesh and writes `asset.glb`. It also measures how fast planted feet slide back in a loop, which is how fast the game has to move the creature. Objects that clips move, such as a lid, get a bone each. `stage.py` is its camera and light.
- Every finish take records a unified `trace` (`pipeline`, `stages[]` with `compute`, `model`, `effort`, `seconds`, `tokens`, `usd`, exact `prompt`, injected `context[]`, and QA `metrics`). The **Pipeline ledger** on the Finish step renders this across all three selectable modes (`written` = pure LLM in Blender, default/recommended; `hybrid` = local GPU mesh + LLM animations; `drawn` = local GPU TRELLIS + procedural creature rigger).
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

## Results & lessons, 2 January 2027

Following a creature quality audit (where heuristic auto-rigging on TRELLIS meshes still produced generic motion, rigid-part bleed such as stretching a mimic's padlock, and broken source topology like fused legs), we ran controlled bakeoffs across Claude Opus 5.6, GPT-6.3 Astra, and Gemini 4 Neon: first rigging existing TRELLIS meshes from scratch (Shrine Snail, Tomb Scorpion, Plague Bat, Mimic, Bog Toad), then building creatures completely end-to-end in Blender from fresh concept art with no TRELLIS mesh at all, including one creature-specific bonus animation.

### End-to-end pure Blender (no TRELLIS)

| Creature | Model | Triangles | Bones | PBR & Glow | Max Stretch | Time | Notes |
| --- | --- | ---: | ---: | --- | ---: | ---: | --- |
| Censer Scarab (armored + `EmberFlare`) | Opus 5.6 | 111k | 48 | 4K/2K baked PBR + emissive | 1.09–1.28× | ~34 min | Best silhouette, shading, and motion; zero horn/chain clash |
| Censer Scarab | GPT-6.3 Astra | 92k | 42 | 8 baked PBR textures + emissive | 1.003× | ~11 min | Very strong and ~3× faster than Opus, higher token cost |
| Censer Scarab | Gemini 4 Neon | 47k | 38 | Vertex colors only (1.8 MB) | 1.000× | ~9 min | Clearly weaker visually; elytra opened inward and overlapped |
| Mire Toad (soft organic + `Bellow`) | Opus 5.6 | 47k | 28 | 4K atlas, clearcoat, 1K `emissiveTexture` | 1.24–1.45× | ~25 min | Clear winner; built via Signed Distance Field (SDF), seamless wet skin |
| Mire Toad | GPT-6.3 Astra | 154k | 29 | 19 PBR textures, 3 emissive maps | 1.02–1.34× | ~10 min | Good wet look and glow, but higher tri count and visible primitive overlaps |

### Key takeaways

- **Pure LLM-in-Blender is now the recommended default (`written`)** for creatures and props, while `drawn` (local GPU TRELLIS + procedural rigger) and `hybrid` (local mesh + LLM animations) remain selectable for zero-token local runs or faces/skulls.
- **Model ranking:** **Opus 5.6** is the clearest quality winner across both hard-surface and soft-organic creatures, especially in animation personality (mouths, secondary motion, creature-specific acting). **GPT-6.3 Astra** is a strong, ~3× faster runner-up at higher API cost. **Gemini 4 Neon** lagged noticeably in shader detail, animation liveliness, and spatial hinge accuracy.
- **SDF solves soft organic meshes:** Opus 5.6 built the Mire Toad as a Signed Distance Field with mathematical mouth-opening, yielding a 47k-tri seamless mesh with folds, warts, webbing, wet clearcoat, and a real PBR `emissiveTexture` glow map (`KHR_materials_emissive_strength`) ready for game lighting/bloom.
- **Automated lints beat heavy prompts:** Keeping `gotchas.md` short and catching concrete defects in `check.py` (every-frame stretch, 4-weight cap, dead bones, loop error, and `BVHTree.overlap` self-intersection) gives weaker models guardrails without boxing in top models.
- **Rigging existing TRELLIS meshes hits a ceiling:** Even top LLMs cannot cleanly animate fused TRELLIS legs or missing mouth cavities; building the mesh and rig together in Blender avoids those source defects altogether.
