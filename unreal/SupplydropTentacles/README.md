# Live tentacles for Unreal Engine 5.9

Use **BP_PlayerSnare** for a trap, or add a **Pursuit Tentacle** scene component to any Actor Blueprint. The component grows its own skin at runtime. No Skeleton, Animation Blueprint, imported clip, Python or running Supplydrop instance is needed.

## First encounter

1. Close the editor and copy the whole `SupplydropTentacles` folder to `YourGame/Plugins/`. Keep the plugin name so its asset references resolve. For the source version, build your project's Development Editor target with the Unreal C++ toolchain. A matching prebuilt editor plugin also works in Blueprint-only projects.
2. Enable **Supplydrop Tentacles** in Edit → Plugins if needed. In the Content Browser settings, turn on **Show Plugin Content**. Open **Supplydrop Tentacles Content** and drag **BP_PlayerSnare** into the level.
3. Put the origin flush with a floor, facing local +Z out of it. For a ceiling rotate 180° about X. Leave a clear path to the player. Use **Play**, with a possessed pawn. An empty editor viewport or Simulate session may have no pawn to follow.
4. Select **Arm** on the placed instance. Try **Speed** 500, **Max Length** 4000, **Turns** 1.5 and **Thickness** 12. Distances are centimetres. The arm grows only during gameplay.

The sample Event Graph connects **Event BeginPlay → Follow Player** on **Arm**, with index 0. It waits for a pawn and picks up replacements. Duplicate the Blueprint into your game before customizing it.

## Give a creature a tentacle

Open the enemy Blueprint. Add **Pursuit Tentacle** and drag it under the skeletal mesh in the Components tree. In Details choose **Parent Socket** on a hip, spine or shoulder. Rotate the component so its local blue axis points out through the skin. Keep scale at one. Use **Thickness** to size it. The component follows the socket after animation, so a separate tick graph is unnecessary.

Choose one targeting policy on that component.

- **Ambush**. On your trigger's Begin Overlap, filter for the intended player, then call **Pursue** with Other Actor. On End Overlap call **Retract** only if Other Actor equals the arm's **Target**.
- **AI attack**. Pass the blackboard victim to **Pursue** when the attack starts. Bind **On Phase Changed** and switch on **Phase**. Use **Holding** to apply a gameplay effect once. Cancel it on leaving Holding. Store the victim in your game if cleanup needs it, since **Retracting** can already have a null target.
- **Always hunting**. Call **Follow Player** once on BeginPlay. **Retract** cancels tracking until the next command. To switch back, call **Follow Player** again.

For several arms, use a separate component per socket. Give them distinct guides and height offsets. Stagger their attack events. A player-controlled host should pursue enemies explicitly, as the arm ignores its own owner.

## Direct the performance

| Control | Effect |
| --- | --- |
| Guides | Add Target Point actors to the level, then assign them in order from socket to victim on the instance. Move a guide during play to pull a bend through the scene. Corners are rounded, so leave room around the inside edge. |
| Trail Length | The arm follows recent pawn positions after the last guide. Zero aims directly. Up to 64 samples spaced at least 40 cm apart are kept. |
| Speed / Max Length | Extension and withdrawal speed in cm/s and total reach including the coil. Moving the root or a guide reshapes the route. Once winding begins, moving the target carries the grip with it within the length budget. |
| Wave Height | Vertical travel in the approach. Zero keeps the route still. The wave fades at the socket and coil. |
| Check Obstacles | Visibility sphere sweeps stop at blocking geometry, excluding the host and victim. **Blocked** also signals exhausted reach. Move guides or increase reach to let pursuit resume. |
| Grip Radius / Target Offset | Zero fits a sphere root or capsule, with a 40 cm cylinder for other actors. A positive override always uses a cylinder. Offset is relative to actor location along world axes. Raise Z for an actor with its pivot at its feet. |
| Thickness / Turns | Base radius and 0.5 to 3 turns around the vertical axis. Check height clearance for a short target. |
| Skin | Replace **M_Abyss** with your own material. UV0 runs along and around the arm. Vertex color supplies the travelling ridge pattern. |
| Get Tip Location / Length | World position for a particle or sound, and current length along the centreline. |

**Holding** means the coil reached its final pose. The component never restrains, lifts or damages the victim by itself. Obstacle checks stop the arm along the chosen route. There is no maze solving, self-collision, arbitrary mesh fitting or physics constraint. Tight folds, sudden teleports and a victim moving back through the arm can cause intersections. Retraction follows the last path without further sweeps. Changing victims restarts growth at the socket.

**Follow Player** uses Unreal's player controller index. For multiplayer have the server select a victim explicitly and replicate your attack state. The component supplies no replication or prediction. Profile sweeps and procedural mesh updates before scaling to a crowd.

## Regression test

Build the editor target, then run the following from an Unreal command prompt against an empty test project with this plugin enabled. The test temporarily possesses test characters in the game world.

```text
UnrealEditor-Cmd.exe YourGame.uproject /Engine/Maps/Entry -game -nullrhi -unattended -nosound -ExecCmds="Automation RunTests Supplydrop.Tentacles.PlayerSnare" -TestExit="Automation Test Queue Empty"
```

Epic documents [socket parenting](https://dev.epicgames.com/documentation/unreal-engine/skeletal-mesh-sockets-in-unreal-engine) and [player pawn lookup](https://dev.epicgames.com/documentation/unreal-engine/BlueprintAPI/Game/GetPlayerPawn).
