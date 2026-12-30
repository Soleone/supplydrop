# Tentacled creatures

Choose **Generate → Creature → Tentacles** in the local app. Supplydrop uses its configured Blender installation. No image generation, learned mesh model or external service runs for this option. The grey example shows the default body and two movements. **Generate and save** puts the finished creature in the chosen pack and replaces the example with the latest result for that body. Turn it, change clips or use **Open creature** for the full animation page. Saved creatures remain in Browse after a restart.

| Body | Arms | Try first |
| --- | --- | --- |
| Octopus | 8 | Watch the leading arm unroll in Reach while the others shorten. |
| Eldritch eye | 1 to 10 | Choose barbs and Grasp for a ring of staggered hooks. |
| Ground tentacle | 1 | Place the origin on a floor. Play Emerge, Idle, Lash and Retract. |
| Ceiling tentacle | 1 | Place the origin on the underside of a ceiling and play Sweep. |
| Tentacle tail | 1 | Attach the root to a moving hip or spine. Play Wag with a walk cycle. |
| Jellyfish | 1 to 10 | Choose smooth arms and Swim to see the bell contract and refill. |

Suckers, barbs and smooth skin work with every body. Coral, Reef and Abyss change the materials. **Longest side at rest** sets the greatest dimension of the bound mesh, in centimeters. **Stretch** sets the peak length multiplier along an extending arm, from 1 to 1.8. A bend can bring the tip closer even as the arm gets longer.

Every body has Idle, Reach, Lash, Grasp and Pulse. Free swimmers add Swim and Recoil. Floor and ceiling arms add Sweep, Emerge and Retract. The tail adds Wag and Sweep. Emerge and Retract are one-shots. The other clips return to their first pose. Pulse sends a swelling and twist down each arm. Reach is slower than Lash and shows the bend more clearly.

## Replace a body part or add extra arms

Open **Add tentacles** under Tentacles to try the built-in bodies or open a self-contained GLB. For a generated creature or character, open its model page and choose **Add tentacles**. A creature brings its own clips. On a generated character, choose a compatible animation first and return to the model tab. The editor uses the same fitted, in-place motion as the preview.

- **Horse** → **Tail** replaces the hanging tail. Try **Run** and turn the new tail to one side. Click along the back to add more arms. For a horse with a scorpion tail, first generate the horse with that tail in the creature builder. Open the result and click the back, leaving the stinger intact.
- On **Werewolf**, choose **Left arm** and **Tongue**. Watch the replacement swing with the shoulder while a long tongue unrolls. Pause and scrub to inspect the jaw. Choose a numbered arm and use **Restore** to bring the original part back.
- **Scorpion** → **Left claw** replaces the limb up to its attachment to the body. The opposite claw keeps its motion.
- For a cluster of strands, click the skin, choose **Burst** and reduce thickness to about 30%. Click more spots. Each new arm copies the selected settings and starts at a different phase. **Curl** stays extended. Length is relative to the longest side of the body at rest. Turn rotates the bend around the base.

### Animate a hybrid

Choose a body clip, then choose a motion for each numbered arm. Try **Werewolf → Right arm → Hit**, then **Left arm → Grab**. Both tips inspect their targets. One draws back, strikes and recoils. The other wraps one and a half turns, holds through the walk, unwinds and resumes watching. **Curious** keeps inspecting without attacking.

- The selected target is gold. Use **Turn**, **Distance** and **Target height** to place it. Distance and vertical offset are percentages of the body's longest side. The target stays where you put it while the shoulder moves. Orbit to check depth.
- **Contact** sets the moment of impact or full grip. To line it up with a foot plant or a torso twist, pause, scrub the body and choose **Set contact here**. Give each arm a different cue to stagger attacks. Timing is relative to the take, so changing body clips preserves the fraction of the loop. A cue near the beginning can put the wind-up at the end.
- **Download GLB** includes a key at each contact time and names the clip after the body and arm motions. The balls are guides and stay out of the file. A take has one repeating action per arm. The baked motion cannot redirect itself to a player.

The generator's **Lash** and **Grasp** are skeletal clips keyed for the original creature. Grasp closes around empty space. The hybrid editor plays the host clip first, reads the moving shoulder, jaw or skin and solves a fresh path to the target. It reuses the Target room inspection, wind-up and grip timing on the hybrid's own joints. Recording converts the result to ordinary bone tracks alongside the host animation. A walk keeps walking through the strike. Choose a body clip with anticipation for a whole-body attack. The editor does not add a torso reaction, simulate contact, avoid obstacles or transfer the Target room weapon morphs.

### How the join works

Up to eight arms share the take. For a replacement, look for **Fused into the body mesh**. The editor keeps the shoulder or rump and its animation, removes the faces farther down the limb and builds a taper from the open edge. It smooths that edge, blends the first rows of joint weights and adds the moving chain to the same skin. **Burst** retracts a fused limb to a short stump. **Restore** puts the original geometry, materials and rig back.

Open **Material** on a numbered arm. Fused limbs start with the color, roughness and metalness sampled around the cut. Pick a tint and change the sliders to fade into a different finish over the first third. **Match body** resets all three. The exported shaft has its own material slot and cylindrical UVs, with U around the limb and V from root to tip. Color is painted into vertex colors. A packed roughness and metalness texture carries changes in finish. The original texture pattern, fur and normal map do not continue down the shaft.

Fusion requires a recognized limb on one indexed skin with a standard material, usable joint weights and a single closed border. Layered clothing, separate material meshes, morph targets and open or damaged geometry can prevent a clean cut. **Separate attachment** means the editor folds the old branch down at the joint and adds a separate skin. Clicks on the body always use separate arms following the moving triangle. For a jaw without a tongue bone, the editor estimates the mouth from the lower jaw's weights, hides a separate tongue material when available and drives the jaw during extension.

**Download GLB** bakes one take at about 24 fps with 25 joints per tentacle. Short clips repeat. The original rig keeps its unused joints. UV splits can duplicate border vertices with identical positions and weights. Inspect the join in motion, especially over torn sleeves and on coarse models. Folds, texture seams and intersections are still possible. This exports preview geometry without gameplay collision. Reopening the GLB plays the baked motion. Edits reset when you close the editor or change bodies. The original asset and pack stay unchanged.

## Target room

Choose **Target room** next to the creature preview. The room has its own barbed arm, a 2 m bind length and a moving target. It runs locally in the browser. The six pack recipes and their stretch settings are independent of this experiment.

- **Wrap** approaches the side of an orb or canister, winds one to three times, carries the object up and lets go. Try a small orb with three turns, then switch to a wide canister at the same time on the slider. The coils change shape to fit.
- **Chase** rounds turns in the target’s trail and sends a three-dimensional wave down the arm as it grows around three columns. The tip catches up after about seven seconds, wraps, lifts and unwinds before the arm retracts. At nine seconds the default chase stretches around 18 times its bind length. The readout shows the length along the arm, including coils.
- **Track** keeps a gap between the moving target and the tip. Watch the spines near the mount as the front stretches and turns. The bend follows the tip.
- **Curiosity** in Track starts at 100%. During the first four seconds the orb holds still. The tip creeps forward, hesitates, then tilts up for a closer look. Drag the orb to interrupt it. Let it slow below 35 cm/s for another look. Set Curiosity to 0% for steady tracking.
- **Strike** keeps the tip aimed while the shoulder draws back. A contraction travels forward and fades before reaching the end. The arm hits the moving surface at 1.875, 5.875 and 9.875 seconds, holds for an eighth of a second and recoils.
- **Ambush** puts three independently animated arms around one target. The rear arm snaps into a grab at 2.25 s. The left arm sharpens and thrusts through the target at about 6 s. The right arm grows a crescent blade and swings down at about 9 s. Under **Arms**, choose a single arm to play and export it alone. The length display shows the longest visible arm.
- **Grab turns** sets one to three turns. The grip starts slowly and accelerates through the last part of the wrap, closing in 0.66 s. **Spike flare** blends the slim point at 0% into the broad lance at 100%. **Right tip** chooses the crescent axe or five barbs. Compare them while paused around 8.8 s. More **Tip weight** delays the fall, drives the shoulder lower and makes the blade stick longer.
- **New cue take** replaces the demo with a paused, stationary target and three watching arms. Scrub to a time or start playback and click an attack to set its start. Each arm has one cue. Clicking it again moves that cue. To overlap attacks, pause and set more than one at the same time. In **All**, the grab keeps its grip while nearby arms steer below it for a thrust and above it for a cut. A solo export has no neighbours to avoid. Buttons disable when there is too little time left to recover. Shift-drag during the hold to lift the target yourself. **Clear cues** starts a fresh take. **Reset demo** restores the original motion.
- **Tip weight** controls how the end moves in Track, Strike and Ambush. Pause a strike at 1.6 seconds and compare 0% with 100%. A heavier tip hangs lower and launches later. The default is 75%. **Tip shape** defaults to **Taper** at every weight. Select **Bulb** for a thicker end on the same motion.
- **Body weight** controls how much the suspended arm droops and how long it takes to follow a change in direction. Try dragging the orb sideways during a hold and stopping abruptly. At 70% the body swings through and settles while the grip stays put. At 0% only the authored motion remains. Change weight while paused to compare the same frame.
- **Drag** across the view to steer horizontally. **Shift-drag** up or down to change height while keeping the horizontal path. You can combine the two by editing the same section twice. Each edit changes the remaining motion on the selected axes. Drag repeatedly to draw bends. Space is reserved for the widest target, so steer around columns to reach the far side. While paused, an edit also uses up to the preceding second to approach the new position.
- **Right-drag** to orbit and scroll to zoom. The timeline pauses and scrubs. Reset view restores the camera. **Reset demo** restores the route. Switching motion or closing the room discards route edits.

**Download GLB** saves the whole 12-second take, including the selected weight and any steering. The file contains 145 joints per arm and one separately animated target at 24 fps. Enable morph import for the optional bulb in Track and Strike, muscle contractions in Strike and the blade and spike in Ambush. The full Ambush clip includes three independent skins. Use solo export for importers that expect a single skeleton. The file omits the camera, platform and columns. The clip plays once in a game. The room restarts it for preview. For matching scenery, the chase socket is at (−6, 0, 0) and the posts are at x = −3.95, 0 and 3.95 on z = 0. Wrap, Track and Strike share a socket at (−3.4, 0, 0). Coordinates are in metres with Y up.

The solver works with the two supplied shapes. It aims for a small clearance between the skin and the target. It reserves the same rings for the coils during a hold, so stretching the approach leaves the contact locations fixed relative to the target. It also pushes intersecting chase rings out of the columns and target. Each ring follows a joint, and additional length comes from increasing joint spacing. This deliberately allows extreme growth without thinning the arm to a thread.

The **Spike** arm has two morph targets, Spike and Flare. The **Axe** arm keeps that name in the file even when playing Barbs. Its targets are Axe and Barbs. Both arms reshape the last quarter of the same mesh and change the normals with it. Keep the two influences on an arm within a combined weight of one when remixing in an editor. The edge uses a continuous vertex colour gradient instead of stretched body markings. Track has a Head morph. Strike also has Shoulder and ten Pulse bands. The grab, turn count and extension use the skeleton.

The target follows an authored lift. The spring response affects the arm only. The room does not simulate object mass, friction or contact forces. Tight reversals can fold the skin, cross the arm over itself or clip a barb through a nearby surface. The GLB stores poses. The browser solver is in [pursuit.ts](../web/src/viewers/pursuit.ts).

## Try a live snare

Open **Generate → Creature → Tentacles → Live snare** to try the built-in example without a project. It resets when closed. For the catalog version, scan **InteractivesDemo.uproject** or a project using the shared Interactives plugin and find **BP_TentacleSnare** under **Kinds → Interactive**. Tune it there and choose **Use it in a game** to save a child Blueprint in a project with the plugin enabled. The shared original stays unchanged. Use **Target room** for choreographing multiple arms and baking GLBs.

The snare starts deployed. Try **Move target**, then **Attack now**. Stop the target for an inspection. Choose Grab for one to three turns, Spike for a needle or flared lance, Axe for a weighted swing or Barbs for five teeth. **Delay** counts seconds of tracking between attacks. Set it to zero to cue every attack yourself. The browser uses the Target room skin and a player-sized capsule, without level collision or restraint.

In UE 5.9 place **BP_TentacleSnare** from Interactives with local Z pointing out of a clear floor or ceiling. It watches the first player by default. Set **Watch Player** off for a custom trigger, call **Watch** with the target and **Attack Now** while tracking. **Watch** with None withdraws. Use a child Blueprint for game-specific changes. The shared repository's `Plugins/SupplydropTentacles` contains the component source, samples and Blueprint guide. Keep both plugins together and remove older per-game plugin copies from the search path.

## Live pursuit in Unreal

The shared Interactives project enables the Supplydrop Tentacles plugin. Its component guide is in `Plugins/SupplydropTentacles/README.md` in that repository. Place **BP_PlayerSnare** for a trap or parent **Pursuit Tentacle** to a socket on an existing creature. Pass an actor to **Pursue** or call **Follow Player**. Use Target Point actors to bend the route around scenery. **On Phase Changed** tells the game when a wrap finishes or the arm is blocked.

To direct several arms individually, call **Track** on each standalone component and then cue **Snap** on the desired arm. Each has its own timing and target.

For a coordinated attack, place **BP_EscapeNet** or add **Tentacle Coordinator** to a creature. One arm can pursue the player while the rest cover predicted escape paths or designated doorways. **Block Pawns** makes fully deployed guards physically stop a pawn crossing their span. The component guide covers separate hosts, multiple victims and manual lane control.

The plugin builds its own deforming arm at runtime. It runs independently of the exported takes and does not replace bones on a generated octopus. Supplydrop’s pack import leaves game code untouched.

## Using the pack files

The pack contains a skinned GLB, an FBX with named animation stacks, a four-view PNG and a GLB JSON sidecar. The sidecar records the recipe and timing. These procedural builds have no image draft or high-resolution master. Generate another variation to change the recipe. The existing creature import path uses the FBX and its own skeleton. Check animated bounds in your game, especially the full extension of a strike.

The root stays at the origin. The Crown bone carries the body and the arm sockets. Arm_0 is the leading arm. Its joints run from Arm_0_0 to Arm_0_24 on a mounted arm or tail, or Arm_0_16 on a swimmer. Each following arm has its own chain. Mounts use the horizontal plane through the origin. Supplydrop hides the part beyond that plane in the generation and character viewers. In a game, supply opaque scenery to conceal the withdrawn mesh and enough space behind it. Emerge and Retract move the mesh through the plane. They do not cut a hole in a level.

## Attaching a tail

Use **Tentacle tail** for a moving host. It exports a separate skinned part. Parent its root to a hip or back socket, with the thick end just inside the body. The first segment points along local +Y in Blender and −Z in glTF. The top is +Z in Blender and +Y in glTF. Align the socket so the tail points away from the body. The first joint keeps its orientation and radius throughout every motion, even Pulse. For a pair of back tendrils, use two outward-facing sockets and offset their playback times.

A host with an existing tail needs that tail removed or concealed. Supplydrop does not edit the host mesh or automatically pick sockets. Test a full stride and the entire sweep against the back, legs and ground. If baking both into one skeleton, give each chain unique names and parent its root under the socket bone. Keep each tail's local animation so the hip motion is applied once.

## Limits

The six pack recipes bake their clips at 24 fps. Their Grasp clip curls around empty space. Target tracking, contact, damage and collision response belong to the game. Closely spaced arms and surface ornaments can overlap, particularly in tight curls. The materials use solid colors and the forms have overlapping closed parts. They are intended for skinned rendering, not fabrication or a watertight solid. The generator does not infer rigs for arbitrary imported models.

## Why the arms move this way

[Gutfreund and colleagues](https://pubmed.ncbi.nlm.nih.gov/8929436/) observed a bend moving from the base toward the tip during reaching. We animate the tangent at each station with a delay that increases along the arm. Integrating the tangent gives a centerline with controlled spacing. Giving each arm a phase offset lets one lead while others brace.

[Yekutieli and colleagues](https://doi.org/10.1152/jn.00684.2004) modeled octopus arms as segments of constant volume. For a cylindrical segment, volume is proportional to radius squared times length. A length multiplier of 1.44 therefore calls for a radius multiplier of about 0.83. The rig approximates this by changing joint spacing and using the reciprocal square root of stretch for joint scale. Uniform scale on each arm joint avoids passing nonuniform shear to rotated children. Linear skinning, taper and tight bends make volume conservation approximate.

[Research on curve framing](https://www.sdsc.edu/~agramada/Tubing.pdf) describes problems with frames based on curvature when a curve goes straight. Here the generator knows the yaw, elevation and roll that drew the curve. It uses those angles to orient each cross-section, including along straight stretches. Each vertex blends only between adjacent joints of its own arm. A sucker follows the same two bones as the ring carrying it.

[Observations of jellyfish propulsion](https://pmc.ncbi.nlm.nih.gov/articles/PMC3816424/) motivated a quick contraction followed by a slower refill. The bell uses a separate bone, so it can change width and height without scaling the entire arm hierarchy. This is an authored timing curve with no fluid simulation.
