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

## Using the files

The pack contains a skinned GLB, an FBX with named animation stacks, a four-view PNG and a GLB JSON sidecar. The sidecar records the recipe and timing. These procedural builds have no image draft or high-resolution master. Generate another variation to change the recipe. The existing creature import path uses the FBX and its own skeleton. Check animated bounds in your game, especially the full extension of a strike.

The root stays at the origin. The Crown bone carries the body and the arm sockets. Arm_0 is the leading arm. Its joints run from Arm_0_0 to Arm_0_24 on a mounted arm or tail, or Arm_0_16 on a swimmer. Each following arm has its own chain. Mounts use the horizontal plane through the origin. Supplydrop hides the part beyond that plane in the generation and character viewers. In a game, supply opaque scenery to conceal the withdrawn mesh and enough space behind it. Emerge and Retract move the mesh through the plane. They do not cut a hole in a level.

## Attaching a tail

Use **Tentacle tail** for a moving host. It exports a separate skinned part. Parent its root to a hip or back socket, with the thick end just inside the body. The first segment points along local +Y in Blender and −Z in glTF. The top is +Z in Blender and +Y in glTF. Align the socket so the tail points away from the body. The first joint keeps its orientation and radius throughout every motion, even Pulse. For a pair of back tendrils, use two outward-facing sockets and offset their playback times.

A host with an existing tail needs that tail removed or concealed. Supplydrop does not edit the host mesh or automatically pick sockets. Test a full stride and the entire sweep against the back, legs and ground. If baking both into one skeleton, give each chain unique names and parent its root under the socket bone. Keep each tail's local animation so the hip motion is applied once.

## Limits

These clips are baked at 24 fps. Grasp curls around empty space. Target tracking, contact, damage and collision response belong to the game. Closely spaced arms and surface ornaments can overlap, particularly in tight curls. The materials use solid colors and the forms have overlapping closed parts. They are intended for skinned rendering, not fabrication or a watertight solid. The generator does not infer rigs for arbitrary imported models.

## Why the arms move this way

[Gutfreund and colleagues](https://pubmed.ncbi.nlm.nih.gov/8929436/) observed a bend moving from the base toward the tip during reaching. We animate the tangent at each station with a delay that increases along the arm. Integrating the tangent gives a centerline with controlled spacing. Giving each arm a phase offset lets one lead while others brace.

[Yekutieli and colleagues](https://doi.org/10.1152/jn.00684.2004) modeled octopus arms as segments of constant volume. For a cylindrical segment, volume is proportional to radius squared times length. A length multiplier of 1.44 therefore calls for a radius multiplier of about 0.83. The rig approximates this by changing joint spacing and using the reciprocal square root of stretch for joint scale. Uniform scale on each arm joint avoids passing nonuniform shear to rotated children. Linear skinning, taper and tight bends make volume conservation approximate.

[Research on curve framing](https://www.sdsc.edu/~agramada/Tubing.pdf) describes problems with frames based on curvature when a curve goes straight. Here the generator knows the yaw, elevation and roll that drew the curve. It uses those angles to orient each cross-section, including along straight stretches. Each vertex blends only between adjacent joints of its own arm. A sucker follows the same two bones as the ring carrying it.

[Observations of jellyfish propulsion](https://pmc.ncbi.nlm.nih.gov/articles/PMC3816424/) motivated a quick contraction followed by a slower refill. The bell uses a separate bone, so it can change width and height without scaling the entire arm hierarchy. This is an authored timing curve with no fluid simulation.

The next useful experiment would be a target-driven grasp. Solve for a few contact points around a prop, pin them during the hold, then measure slip and penetration as the prop moves. The same arm deformation could also drive a vine or an extending tongue.
