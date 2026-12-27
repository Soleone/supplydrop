# Live tentacles for Unreal Engine 5.9

Use **BP_PlayerSnare** for a trap, or add a **Pursuit Tentacle** scene component to any Actor Blueprint. The component grows its own skin at runtime. No Skeleton, Animation Blueprint, imported clip, Python or running Supplydrop instance is needed.

## First encounter

1. Close the editor and copy the whole `SupplydropTentacles` folder to `YourGame/Plugins/`. Keep the plugin name so its asset references resolve. For the source version, build your project's Development Editor target with the Unreal C++ toolchain. A matching prebuilt editor plugin also works in Blueprint-only projects.
2. Enable **Supplydrop Tentacles** in Edit → Plugins if needed. In the Content Browser settings, turn on **Show Plugin Content**. Open **Supplydrop Tentacles Content** and drag **BP_PlayerSnare** into the level.
3. Put the origin flush with a floor, facing local +Z out of it. For a ceiling rotate 180° about X. Leave a clear path to the player. Use **Play**, with a possessed pawn. An empty editor viewport or Simulate session may have no pawn to follow.
4. Select **Arm** on the placed instance. Try **Speed** 500, **Max Length** 4000, **Turns** 1.5 and **Thickness** 12. Distances are centimetres. The arm grows only during gameplay.

The sample Event Graph connects **Event BeginPlay → Follow Player** on **Arm**, with index 0. It waits for a pawn and picks up replacements. Duplicate the Blueprint into your game before customizing it.

## Coordinate a group

Drag **BP_EscapeNet** into a clear area about 20 metres across. Its four arms emerge 7.2 metres from the centre. Move each component in the Blueprint to change the layout. The graph connects **BeginPlay → Hunt Player** on **Team**. With the supplied material, the red hunter wraps the pawn and the cyan guards cover separate escape lanes. The Blueprint defaults to visual guards. Turn on **Block Pawns** on Team for physical obstacles.

For your own encounter, add **Tentacle Coordinator** to an Actor Blueprint. It recruits the **Pursuit Tentacle** components on that actor and any actors listed in **Additional Hosts**. Call **Hunt** with a target actor, or **Hunt Player** with a controller index to follow respawns. Call **Disengage** to disable every barrier immediately and recall the arms. The coordinator owns their commands during the hunt. Use one controller per arm.

| Encounter | Setup |
| --- | --- |
| Creature on the move | Mount arms on sockets, set **Hunters** to 1 and leave **Exits** empty. The deployed lanes stay in world space as the creature moves. |
| Room trap | Use **Additional Hosts** for separate floor and ceiling actors. Place Target Points at the exits and add them to **Exits**. Set **Hunters** to 0 to leave the victim free of coils. |
| Two independent targets | Give left and right arms different **Component Tags**. Add two coordinators with matching **Arm Tag** values and call **Hunt** on each with a different actor. |
| Scripted ambush | On a standalone arm, call **Guard Lane** with the watched actor, two distinct world positions and the collision choice. Call **Retract** to open the gap. |

**Open space.** Each decision uses the target's horizontal velocity or its recent movement. The first lane lies ahead, followed by flanks. A stationary target keeps its last heading. **Stand Off** sets the base distance. **Prediction** adds travel over that many seconds, capped at one extra base distance. Guards commit to world positions while deploying. On later decisions the team can reposition one established guard at a time, favouring coverage directly in front of the target. A hunter that reaches its limit or hits scenery can trade roles with another arm.

**Marked exits.** Put each marker at the height you want the guard to cross the opening. Its local Y axis runs along the barrier. **Lane Width** is the full span in centimetres. Markers nearest the predicted position get priority. Arms without a job withdraw. Duplicate or closely spaced markers may share a guard. A visibility trace skips lanes hidden from the target. The arm's own sweeps can still stop its approach. Use the individual arm's **Guides** to route it around scenery.

**Timing and feedback.** **Decision Interval** controls how often the team reconsiders positions and membership. After changing a setting or moving an exit in Blueprint, call **Replan** to reconsider all assignments next tick. It can reposition multiple guards together. Read **Guarding Lane** to tell which arms have a guard assignment, and **Lane Start** and **Lane End** to telegraph it. **Guarding** means the arm has finished extending. **Blocked** means the arm itself ran out of reach or hit something.

**Collision.** With **Block Pawns** on, only the completed straight section blocks movement. It uses a thin world-space box on WorldDynamic that blocks the Pawn channel. The pawn must block WorldDynamic and move with sweeps. The box waits until no pawn overlaps it. Check **Is Lane Solid** for actual collision availability. Players can slip around the ends or over a low guard. The approach and coils have no collision, and the barrier does not update the navigation mesh.

## Give a creature a tentacle

Open the enemy Blueprint. Add **Pursuit Tentacle** and drag it under the skeletal mesh in the Components tree. In Details choose **Parent Socket** on a hip, spine or shoulder. Rotate the component so its local blue axis points out through the skin. Keep scale at one. Use **Thickness** to size it. The component follows the socket after animation, so a separate tick graph is unnecessary.

Choose one targeting policy on that component.

- **Ambush**. On your trigger's Begin Overlap, filter for the intended player, then call **Pursue** with Other Actor. On End Overlap call **Retract** only if Other Actor equals the arm's **Target**.
- **AI attack**. Pass the blackboard victim to **Pursue** when the attack starts. Bind **On Phase Changed** and switch on **Phase**. Use **Holding** to apply a gameplay effect once. Cancel it on leaving Holding. Store the victim in your game if cleanup needs it, since **Retracting** can already have a null target.
- **Always hunting**. Call **Follow Player** once on BeginPlay. **Retract** cancels tracking until the next command. To switch back, call **Follow Player** again.

For several arms, use a separate component per socket. Give them distinct guides and height offsets. Stagger their attack events. A player-controlled host should pursue enemies explicitly, as the arm ignores its own owner.

## Track a moving target

On a standalone **Pursuit Tentacle**, call **Track** once with the target Actor. Try a moving marker about five metres away. Move it sideways, lift it and stop. The tip points at the marker from a distance as the body swings into line. **Tracking** means the arm has extended into this pose. While **Tracking**, call **Strike** with that same Actor to draw back from the current pose. Call **Retract** to withdraw. Track uses a direct arc and ignores guides, trail and wrap settings.

**Curiosity** defaults to 1. Once the arm is tracking, hold the target still for four seconds. The front reaches out, hesitates and leans closer from above while the base stays planted. Moving the target faster than 35 cm/s interrupts the gesture. Set Curiosity to 0 for a steady watch. At the default Inspection Rate the gesture repeats every 5.5 seconds while the target stays still. Set **Wave Height** to zero to isolate the tip motion.

For both Track and Strike, **Tip Weight** controls the motion of the leading end. **Motion Weight** controls how far the body trails it. The arm keeps its normal taper at any weight. Enable **Bulbous Tip** for a wider end on the same path.

## Snap from tracking

Put three **Pursuit Tentacle** components on an Actor facing out of the ground, about four metres from the target. On BeginPlay call **Track** on each with a target Actor. Each component can watch a different Actor. For an uneven rhythm try **Inspection Rate** values of 1, 0.63 and 1.43. Rate changes inspection speed only. Set **Grip Radius** in centimetres if the target lacks a sphere or capsule.

When a component reaches **Tracking**, call **Snap** on that component with one of the four actions. The node returns false if the arm is busy or has no valid tracked actor. Each arm runs its own clock. After recovery it resumes tracking. Use a timer or a one-shot event to trigger the next action. Calling Snap every time Tracking begins makes a loop.

| Action | Motion after the cue |
| --- | --- |
| Grab | Reaches the flank in 0.23 s, accelerates into **Snap Turns** (1 to 3, default 2) by 0.66 s and holds on the moving actor to 1.88 s. Recovery ends at 3.02 s. |
| Spike | **Spike Flare** varies the point from needle (0) to broad lance (1). It thrusts from 0.57 to 0.78 s and extends 146 cm beyond the far side. |
| Axe | Raises a crescent, drops at 0.78 to 0.88 s depending on **Tip Weight**, hits at 1.13 s, rebounds and pulls free. |
| Barbs | Grows five teeth along the same swinging edge. Spike, Axe and Barbs all return to tracking at 2.36 s. |

To mimic the Target room, start a shared timer after the arms reach Tracking. Cue the rear arm with Grab at 2.25 s, the left with Spike at 5.25 s and the right with Axe at 8 s. The browser demo animates the target lift. In Unreal the game controls the actor. Snap animates the arm only. The centreline sweep respects the length budget and blocking scenery, ignores the tracked actor and does not sweep the full blade. The sample map continues to run coordinated pursuit.

**Avoid Sibling Arms** is on by default. Track components on one actor compare world-space paths, including during Snap. A grip has priority, a spike goes below it and a swing reserves space overhead. Place the sockets apart with room above and below the target. The adjustment uses world Z even on rotated hosts. Disable the option on a component to exclude it. This is visual steering. It can miss fast crossings, shared roots or wide edges. It does not apply contact forces, restrain a pawn or deal damage. Pursue and the coordinated hunt use separate routing.

## Wind up and strike

On a standalone **Pursuit Tentacle**, call **Strike** once with a target Actor. For a quick test, duplicate **BP_PlayerSnare** and replace **Follow Player** on BeginPlay with **Strike**, feeding **Get Player Pawn** into Actor. Start about five metres away. The supplied Blueprints keep their original behaviours.

The arm emerges at **Speed** and takes a second to draw back. The shoulder contracts and the tip stays aimed at the moving target. **Tip Weight** defaults to 0.75. Raise it for a later release and deeper recoil. Set **Wave Height** to zero for a clean silhouette.

Watch **On Phase Changed** for **Windup**, **Striking**, **Recovering**, then **Retracting** and **Hidden**. After Windup starts, the lunge begins at 1 second, reaches the surface at 1.375 seconds and releases at 1.5 seconds. The arm starts withdrawing at 2.55 seconds. **Striking** includes the approach. It does not confirm a hit or apply damage. **Retract** cancels the move.

The strike takes a direct arc, ignoring guides, trail and winding settings. **Speed** controls emergence and withdrawal. The lunge itself follows the animation clock. **Max Length** and obstacle sweeps can still cut the arc short. Leave clearance for any bulges since sweeps use the base thickness. If blocked before wind-up, the arm waits for a clear path. Use **Target Offset** to adjust aim and **Grip Radius** to set the surface distance for a custom actor. Capsules use a side contact, so keep the target clear of the socket axis.

## Animate a free reach

To draw a shape in the air, turn off **Wrap Target** on a Pursuit Tentacle and set **Trail Length** to 0. Call **Pursue** once with a movable Target Point. Animate the point and optional **Guides** in Sequencer or Blueprint. The tip follows the point plus **Target Offset** on all three axes. It reports **Reached** on arrival and resumes **Pursuing** when the point moves beyond its current reach. It can shorten as a point comes closer. For a floating gesture, use a marker without collision.

For four arms opening together, give each a different point, move them outward at different heights and offset **Wave Phase** by 90° per arm. Try **Speed** 525, **Bend Radius** 260, **Wave Height** 49 and **Wave Spread** 1. Aim each socket out toward its first bend. Leave room for the moving skin around obstacles.

## Tune the weight

Start with **Motion Weight** at 0.7 and **Wave Height** at 0. Move a free reach target sideways and stop. The tip stays attached once it has reached the point. The middle follows through and settles. Bring the wave back up for continuous movement. For a heavy arm try weight 1 with a small wave. For a fast strike try 0.25. You can key **Motion Weight** from Blueprint.

The body uses damped springs along the approach. Longer horizontal reaches sag farther in world Z, up to 55 cm at full weight. The mount, coil and straight barrier stay on their constraints. Leave clearance below bends because obstacle sweeps follow the displaced route. Motion Weight is an animation control with no mass or force applied to the victim.

## Direct the performance

| Control | Effect |
| --- | --- |
| Guides | Add Target Point actors to the level, then assign them in order from socket to victim on the instance. Move a guide during play to pull a bend through the scene. Corners are rounded, so leave room around the inside edge. |
| Trail Length | The arm follows recent pawn positions after the last guide. Zero aims directly. Up to 64 samples spaced at least 40 cm apart are kept. |
| Speed / Max Length | Maximum extension and withdrawal speed in cm/s and total reach including the coil. Moving the root or a guide reshapes the route. Once winding begins, moving the target carries the grip with it within the length budget. |
| Bend Radius | Preferred circular turn radius in cm, including turns in tilted planes. Short spans limit the radius. Spread adjacent guides apart for broader turns. Avoid doubling back along the same line. |
| Motion Weight | From 0 for direct tracking to 1 for full sag, lag and rebound. Launch and recall ramp to the selected speed over up to 0.24 seconds. The arm retracts along its final curve. |
| Wave Height | Amplitude in cm of the travelling wave. Set both Wave Height and Motion Weight to zero for the underlying route. The wave fades at the socket, grip, free tip destination and straight guard span. |
| Wave Spread / Wave Phase | Spread adds side-to-side and forward motion to the vertical wave. Set it to zero for vertical waves alone. Phase shifts the wave in degrees. |
| Check Obstacles | Visibility sphere sweeps stop at blocking geometry, excluding the host and victim. **Blocked** also signals exhausted reach. Move guides or increase reach to let pursuit resume. |
| Grip Radius / Target Offset | Zero fits a sphere root or capsule, with a 40 cm cylinder for other actors. A positive override always uses a cylinder. Offset is relative to actor location along world axes. Raise Z for an actor with its pivot at its feet. |
| Thickness / Turns | Base radius and 0.5 to 3 turns around the vertical axis. Check height clearance for a short target. |
| Skin | Replace **M_Abyss** with your own material. UV0 runs along and around the arm. Vertex color supplies the travelling ridge pattern. |
| Get Tip Location / Length | World position for a particle or sound, and current length along the centreline. |

**Holding** means the coil reached its final pose. The component never restrains, lifts or damages the victim by itself. Obstacle checks stop the arm along the chosen route. There is no maze solving, self-collision, arbitrary mesh fitting or physics constraint. Tight folds, sudden teleports and a victim moving back through the arm can cause intersections. Retraction follows the last path without further sweeps. Changing victims restarts growth at the socket.

**Follow Player** uses Unreal's player controller index. For multiplayer have the server select a victim explicitly and replicate your attack state. The component supplies no replication or prediction. Profile sweeps and procedural mesh updates before scaling to a crowd.

## Regression test

Build the editor target, then run the following from an Unreal command prompt against an empty test project with this plugin enabled. The tests temporarily possess test characters in the game world.

```text
UnrealEditor-Cmd.exe YourGame.uproject /Engine/Maps/Entry -game -nullrhi -unattended -nosound -ExecCmds="Automation RunTests Supplydrop.Tentacles" -TestExit="Automation Test Queue Empty"
```

Epic documents [socket parenting](https://dev.epicgames.com/documentation/unreal-engine/skeletal-mesh-sockets-in-unreal-engine) and [player pawn lookup](https://dev.epicgames.com/documentation/unreal-engine/BlueprintAPI/Game/GetPlayerPawn).
