# Blender Asset Playbook (Hill-Climbing Gotchas)

High-signal practices distilled from real creature and prop builds. Follow what fits the asset; leave room for strong silhouette and creature-specific craft.

## 1. Modeling & Materials
- **Organic vs hard-surface:** For soft organic creatures (skin folds, warts, muscles, webbing), build a seamless form (Signed Distance Field / metaballs / voxel remesh + smooth + displacement) instead of overlapping primitive blobs. For armored, chitinous or mechanical creatures, build clean layered plates with beveled rims and articulated ball-socket joints.
- **Hollow mouths & clear limbs:** Sculpt mouths with a real inner cavity (or sculpt shut and open mathematically) so opening the jaw never stretches a flat wall. Keep limbs, wings, chains and hanging parts cleanly separated in rest pose.
- **PBR textures & glow:** Use rich procedural Principled BSDF materials (variation, edge wear, grime, wet clearcoat where appropriate) so `final` bakes real Color, Normal, Roughness/Metallic and Emission maps. For glowing eyes, vents or bioluminescence, set `Emission Color` and `Emission Strength > 1` so games can drive bloom/lighting directly.

## 2. Rigging & Skinning
- **Rigid parts stay 100% rigid:** Armor plates, shells, horns, mandibles, claws, lids, chains and hanging props follow a single bone with zero bleed into neighboring joints.
- **Max 4 influences per vertex:** Never exceed 4 bone weights per vertex (glTF/game-engine limit). If capping weights after smoothing, subtract the 5th-largest weight before renormalizing so seams don't tear.
- **Verify hinge direction before animating:** Check paired parts (left/right wings, elytra, mandibles, claws, hinged lids) in `clips` renders to confirm they open **outward** and never pass through each other or the body.

## 3. Animation Craft
- **Ground contact & loops:** Keep grounded feet at `Z >= 0` during stance phases (plant each foot from its own lowest vertex). Looping clips (`Idle`, `Walk`, `Hop`, `Fly`, etc.) must end on the exact pose of frame 1 (`loop_err_m ~ 0`).
- **One-shot continuity:** `Attack` and bonus clips should start and end on `Idle` frame 1 so transitions never snap in-engine.
- **Creature-specific motion:** Use anticipation, snappy action, overshoot and settle (not uniform sine waves). Animate secondary parts (jaws, ears, tails, throat sacs, hanging censers/chains) so the creature feels alive.
