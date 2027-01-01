# Mesh generation

The Generate page and `supplydrop draft` turn a description into a game-ready mesh in a custom pack:

1. An image model draws pictures. Characters are drawn over the UE5 mannequin's A-pose, so they fit its skeleton.
   `open_hands.py` straightens and spreads the mannequin's fingers first: over its own curled hands, characters got mittens.
2. [BiRefNet](https://huggingface.co/ZhengPeng7/BiRefNet) (MIT) cuts the object out.
3. [TRELLIS.2-4B](https://huggingface.co/microsoft/TRELLIS.2-4B) (MIT) builds the mesh.
4. Blender unwraps the low-poly mesh with xatlas and bakes base color, normal, roughness and metallic maps.
   It adds collision, in up to 16 convex parts ([CoACD](https://github.com/SarahWeiii/CoACD), MIT) where a single hull would close an
   arch or a crate, and writes FBX for Unreal, GLB for Browse and a preview render.
5. For characters, `rig.py` transfers mannequin skin weights, smooths them along connected edges and limits them to eight
   influences. `pose_test.py` then puts the result through a guard, a punch, raised arms and a lunge with closed fists. It
   measures the skin and draws `<name>-poses.png`, with close-ups of the hands and the head. A stretch over 20 cm on a body of
   1.8 m, a hand that can't close, a forearm offset over 2 cm or a failed reference alignment becomes a warning on the take.
   `stretched_edges` counts edges growing by over 2 cm in any pose. The published `.glb.json` keeps them under `pose`.
   The check in `src/checks.js` refuses a character that looks right standing but breaks in these poses, and a build in one go
   tries another mesh. It is no cloth or animation simulation.
   Bulky coats stay on the body when an arm lifts, while wide sleeves and shoulder plates follow the arm.
   `clothing_vertices` in the rig JSON counts what was moved off the arms. A sleeve the mesh model fused to the coat still stretches.
   On a body much broader than the mannequin the shoulder joints first move out to where its arms start (`shoulders_out_cm`),
   or the wrists land halfway up the forearms and no fingers are found.
   Where a hand has four or five separate fingers, they are moved onto the mannequin's joints and bend with animations;
   `fingers` counts them. Their weights are smoothed less than the rest, or they could not close. On other hands `mitten.py` lets all fingers but the thumb close
   as one. A hand whose fingers point every which way stays stiff.

A skin runs the same steps with `--skin-of <master>`: FLUX.2 klein paints over the retained picture, the retained cutout lends its outline, and TRELLIS.2's texture stage paints the retained surface. Its shape encoder reads that surface in, so the mesh itself never changes. `mesh --paint-of <stem>` does the same for a mesh that isn't finished yet, with the picture it was built from: another seed
paints it more evenly when the first one came out patchy. A head built from a close-up keeps its own paint.

Each step is a command of `make.py` (`images`, `cutout`, `mesh` and `finish`) and runs in its own Python environment in WSL.
The app keeps `make.py serve` running, which keeps the last model loaded, of any kind; TRELLIS waits in system memory between
jobs. If TRELLIS crashes, usually out of GPU memory, that step fails and the model starts again with the next one. Settings per
kind are in the `KINDS` table:

| Kind | Triangles | Rebuild grid | Texture |
| --- | ---: | ---: | ---: |
| Prop | 5,000 | 384 | 2048 |
| Character | 30,000 | 512 | 4096 |
| Creature | 20,000 | 512 | 2048 |

Props stay low because the baked normal map carries the detail. Their grid costs no triangles: at 192 the gaps between bars and
planks fuse shut, at 384 they stay open and the mesh is closer to its source. Characters need more triangles and a finer grid,
or faces turn to mush up close. Creatures need the finer grid as well: at 192 a wolf's toes and a centaur's fingers fuse,
and more triangles don't bring them back. The page starts creatures at 40,000: the rig replaces the generated wings, which
take about half of a dragon's.

What that costs in a game, measured with 24 running wolves at 1440p on an RTX 4090, in GPU ms per frame (empty room 4.02):

| Triangles | 20k | 40k | 60k | 120k |
| --- | ---: | ---: | ---: | ---: |
| Normal mesh | 4.63 | 4.79 | 4.88 | 5.20 |
| Nanite | 5.04 | 5.16 | 5.30 | 5.59 |

Nanite also took about 820 MB more video memory, so creatures are normal meshes. Part of that is a fixed cost that a game already
using Nanite has paid.

The rebuild wraps both sides of every wall, so a closed object gets a second layer inside that nobody can see.
For props, `drop_hidden` in `simplify.py` removes what no ray from outside reaches, before simplifying. That nearly doubles the
triangles and adds about a third more texture resolution on the visible side. Open insides, such as a crate's, stay.
Characters keep the hidden layer: without it a cape outweighs the legs in the rig's pose fit, and they turn wrongly.
Test it with `$MESH_MODELS/trellis2/env/bin/python test/mesh_hidden_test.py`, which needs the GPU.

The coarse rebuild also pads the shape. Before unwrapping, `cleanup.py` moves each simplified vertex at most
one grid cell toward the nearest point of the high-poly source, averaged with its neighbors so it leaves no
dents. Where that would fold, collapse or newly cross triangles, it eases off around the spot. This improves
fit without adding triangles; it doesn't repair existing holes or restore missing anatomy. For manual bakes pass the same `--low-resolution` as
in `mesh_trellis.py`. Omit it to keep the original positions. `make.py` passes it automatically.
For refitted meshes the bake starts at most two grid cells above the surface, capped at 1% of the longest
axis. Further out, the facing sides of planks across a narrow gap can pick up each other's paint and normals.
`QUALITIES` sets what TRELLIS itself spends: `standard` runs `1024_cascade`, `draft` runs `512`. The high-poly mesh always keeps up to 1M faces. In a benchmark of props from 100k to 1M faces, the size
changed the GPU work by about a second and the bake by about 5 s per take, while 100k lost visible detail.

`make.py finish` writes everything needed to do it again into `winner.master`: colored high PLY, aligned scalar data if present, matching simplified PLY, source, cutout and a checksummed recipe. No model tensors. `python3 mesh/make.py export prop /tmp/new-job winner.master 75000 direct` runs the CuMesh environment and Blender, without loading AI models. Use an empty output folder. `grid` at the original target reads the saved simplified PLY. The application also caches the original FBX for exact restoration. Run `python3 test/mesh_master_test.py` for archive integrity and a model-free replay check.

Test the geometry guards with `$MESH_MODELS/blender -b --python-exit-code 1 --python test/mesh_surface_test.py`. `test/mesh_collision_test.py` runs the same way.

Characters also recover detail from the front-view cutout directly on the baked base color. `reference_detail.py`
checks silhouette overlap and head alignment, then blends fine contrast onto visible face and upper-body texels.
It skips poor matches and never changes geometry. Check `referenceDetail` in the published `.glb.json` to see if
it ran. Review eyes and seams from an angle: the silhouette check can't detect every mismatch inside the outline.
Test the visibility and alignment checks with `$MESH_MODELS/trellis2/env/bin/python test/mesh_reference_test.py`.

`mesh_trellis.py` saves linear roughness and metallic in `<take>.material.npy`, in the high-poly PLY's vertex
order. Keep the pair together if re-baking. Without this file, older meshes still use the matte fallback. FBX
and GLB both pack occlusion in red, roughness in green and metallic in blue; the FBX texture is named `T_<name>_ORM`. Test both exports with
`$MESH_MODELS/trellis2/env/bin/python test/mesh_materials_test.py` from the repository root.

Textures don't come from the vertices: `<take>.grid.npz` keeps the mesh model's own color grid, which holds several
times more detail. `cleanup.py` bakes where on the surface every texel lies, and `full_color.py` reads the grid there.
Meshes made before it was kept still bake from their vertices.

`one_place.py` changes one place of a mesh from a changed picture. `encoding.py` first turns the mesh back into what each of
TRELLIS.2's steps ends in, within about a thousandth of its size. After every sampling step all cells outside the marked balls
go back to that, so only the place is made up, and it fits what is around it. Where the picture doesn't show the marked spot,
or the mesh came out in another shape than its picture, `side_view.py` renders the mesh from the side that shows the spot best.
The painter changes that, and TRELLIS builds the place from it: it needs no picture from the front, since what is held already
says which way the mesh faces. Without holding, a new picture gives a new mesh everywhere, even with the same seed: a post came
out turned by 90 degrees.
What is drawn past the end of a mesh has no room in the cube TRELLIS builds in, so the mesh shrinks into it first and is put back at
its own scale afterwards. Such a mesh is larger than 1. `real_size.py` says how much, and the asset's size grows with it.
A local painter only gets the marked part, up close (`close_up.py`), because it draws tints and masks into the picture.
Test it with `$MESH_MODELS/trellis2/env/bin/python test/mesh_place_test.py` and `mesh_close_up_test.py`, and the encoding with
`mesh_encoding_test.py`, which says how to start it.

`cleanup.py --occlusion` also bakes ambient occlusion, which `make.py` always asks for. It goes in the red of the packed
texture. FBX has no slot for that one, so it travels in the roughness slot and the importer finds it by its name.
`--pivot hangs|wall|door|lid` moves the origin from the base to where a game holds the prop (`PIVOTS` in `cleanup.py`).
`--glow 3` bakes an emissive texture from the base color of the parts in `--glow-colors`, or the brightest ones;
`palette` in the cleanup JSON lists the mesh's main colors to choose from (`glow.py`). A master remembers both, so a
new export has the same textures as the one before.

Glass needs no option. The grid keeps TRELLIS.2's opacity, which is about .5 on glass and .98 or more on anything else.
`drop_hidden` then leaves what shows through, and the opacity goes into the alpha of the base color. In the GLB glass faces have
a blended material of their own. The FBX keeps one, and the importer makes its instance masked, with dithering. Characters
stay solid, or their empty heads would show behind their glasses.

TRELLIS.2 can also take a whole bottle for opaque, slightly dull metal. `make.py finish --glassy` turns everything over half
metallic into nonmetal with a roughness of .1. It can't tell real metal apart, so it is for things without any.

`make.py finish --match` gives the mesh the colors of its cutout (`tones.py`): it looks for the view where both
overlap best, from any side and distance, and learns from there how far each color is off. Below 70% overlap only brightness and strength follow.
Test it with `$MESH_MODELS/trellis2/env/bin/python test/mesh_tones_test.py`.

`make.py finish --underside "plain planks"` paints the side the mesh model never saw: `underside.py` renders the shape
from straight below, FLUX.2 klein paints over it, and the result goes back onto the high-poly's vertex colors before
baking. The master keeps the painted surface.

`open_lid.py` turns a finished closed chest into one that opens, in a few seconds and without the GPU:
`$MESH_MODELS/blender -b --python mesh/open_lid.py -- chest.glb out_dir`. Asked for a lid alone, the mesh models often made a
whole small chest, and lid and body never had the same proportions. Cut from one chest they fit exactly, also under a new
skin. It finds the seam and the side with the lock itself (`--seam .6` and `--front=-x` override it), gives both parts walls, a
rim and an inside in the chest's own wood, and puts the lid's origin on the hinge. The GLB has a clip that opens it. The JSON
beside it has the hinge and its limits, the inside, where hands lift the lid and hulls for physics. `crossing` is how deep
the lid cuts into the body on its way: up to 1 cm where the lid sticks out at the back is normal. `make.py finish --opens` runs it
on the baked mesh, for the Lid opens switch. In Unreal the importer adds a Blueprint, `BP_<name>`, with the lid on its hinge. In a project that names its own `chest`, it is a child of that. Otherwise roll the
`Lid` component, or let it simulate physics and it swings between the hinge's limits by itself. Test
it with `$MESH_MODELS/trellis2/env/bin/python test/mesh_open_lid_test.py`.

Use Browse or `fetch` to import into Unreal. Dragging the FBX directly into Interchange treats roughness as
shininess and leaves metallic disconnected. `unreal/import_generated.py` instead puts every import on
one two-sided material per project, `Generated/M_Generated`, whose texture parameters, `GlowStrength` and switches the
imported instance sets. It is made once and never overwritten, so edits to it show on all generated assets. After changing the exporter or importer,
check the saved parent graph and linear scalar maps in a fresh project. On characters, check that the imported
bone tree starts at `root`, not `pelvis`, and includes `ik_foot_root` and `ik_hand_root`. An assigned skeleton
alone does not prove that Unreal merged the bone tree. The importer leaves assets that exist alone, so import a changed rig under a new name.

In Unreal 5.9 the importer also gives characters and creatures a physics asset, `PHYS_<name>`, with a capsule or a box on up to
24 bones, so that shots hit them and they can fall as a ragdoll (`unreal/physics_bodies.py`). Joints bend 45 degrees each way
and body parts don't collide with each other, as in Unreal's automatic asset. Turn on Simulate Physics with the Ragdoll collision
profile to try it. Older versions can't make it from a script, and the import says so.

## Creatures

`make.py finish creature --build wolf` rigs and animates a mesh with the scripts in `creature/`, on the CPU, in about a
minute after the bake. FLUX paints over a neutral grey animal (`creature/pose-legs.png`, `pose-hanging.png` for lions and horses, `pose-bear.png` for bears, `pose-bull.png` for bulls, `pose-heavy.png` for boars
and badgers, or one of its own for everything that isn't an ordinary animal on four legs), so every mesh stands the way its rig expects. For the animals on four upright legs, in order:

| Script | What it does |
| --- | --- |
| `prep.py` | Turns the mesh to face -Y at 1.5 m, the length every later step is tuned for. Takes spare tails off. `gate.py` refuses fused legs and large holes. |
| `shape.py` | Gives it the legs and tail of its build, since a pose picture gives every animal drawn over it the same ones. `BUILDS` in `make.py` lists them. |
| `mouth.py` | Shuts the open mouth it was drawn with, see below. A mesh whose mouth came out closed gets a cut instead, with a lining, teeth and a tongue small enough to stay hidden. |
| `rig.py` | Finds the joints from the surface (`fit.py`) and weights the skin (`weights.py`). |
| `plant.py` | Idle, Walk, Trot (`walk.py`) and Run, with feet locked to the ground at one speed. Hooves gallop and keep their front knees straight under load. |
| `clips.py` | The other clips, keyed by hand in degrees and hip heights in `CLIPS`. Hooves kick instead of swiping and pouncing. |
| `bake.py` | Back to the asked size; writes GLB, FBX in centimeters down to the bones, because a ragdoll of scaled bones sinks into the floor, the preview and `rigged.json` with each clip's length and speed. |

Every animal with a mouth or beak has it wide open in its pose picture, and its prompt says so twice: once with what is inside, once more at
the end. Then the picture and the mesh get real lips, teeth, a tongue and a throat, which nothing cut into a closed muzzle comes near.
`shut.py` looks from the side for the air between the jaws, gives everything below it to the jaw bone and turns that shut, which is how
the creature rests. Below a mouth there has to be a thin jaw: air above a tongue, a horn, a ruff or the chest is no mouth. Beards and
dewlaps that hang from the chin turn with it, manes and ruffs stay with the neck. FLUX lets a tongue hang over the lower lip whatever the
prompt says, so one that sticks out past the chin is pushed back behind it first.

FLUX and TRELLIS like to give a bull two or three tails. `tail.py` follows each one along the skin from its tip, and the one that starts
highest stays. The same line tells `shape.py` and `rig.py` where a tail is that hangs close to the legs. A bull's pose picture has ears
but no horns, because horns in it come out the same on every bull, so their size and shape are the description's.

Lizards and snakes share only `mouth.py` and `bake.py` with those. `straighten.py` finds the line through the middle of the
body and lays it out straight, whatever curve it was drawn in; `reptile.py` puts a chain of joints along it, finds a
lizard's legs by flooding up from the toes, and makes all clips by bending that line, so a snake follows its own track.
`straighten.py` refuses a lizard with loose parts, fewer than four legs on the ground, a left
and a right leg of very different size, or a leg that has a second end in the air.
`pose-lizard.png` is seen 25 degrees from the front and 25 degrees up, where no leg hides behind the body. Of four lizards
with three seeds each, 8 of 12 could be animated, against 5 of 12 seen 60 degrees from the front. The tail points away
there and comes out short, so `straighten.py` lengthens one that is less than 40 % of the whole. A long tail that swings
to the side in the picture had the right length, but only 4 of 12 worked.
The inside of its mouth is red: left grey, 4 of 12 pictures got a third jaw, and with it none did and 10 of 12 lizards could be animated.

Spiders, scorpions, ants, beetles, wasps and dragonflies share only `bake.py`. `insect.py` turns the mesh by its symmetry, with the fattest part
of the body at the back, and finds everything that sticks out by flooding outwards from the middle: the six or eight longest
parts that reach the ground are the legs. Two matching thick parts in front are the jaws or fangs, two thin ones the
feelers; a mesh without them gets clips without them. Every part of the shell turns as one piece, except that an ant's
abdomen curls. Where a low belly would touch the ground, the feet first step closer to the body, and if that isn't enough
the clip tips the body less (`tips` in the log: how much, and how much closer the feet step). A scorpion's tail is the part
that ends highest, and its arms are the ones that reach farthest forward. Each scorpion strikes along the lowest arc that
its tail can take over its own back. A wasp's wings are what stays connected to a wing tip outside a tube around the
body; a front and a hind wing that touch become one. They fold back as flat as the body and the other side allow, and one
beat takes four frames. In the air the `Body` joint is higher, while `Root` stays on the ground below it. Their pictures are seen from 55 degrees up and nearly from the front: six of six meshes
from there had all their legs, and none of three from 30 degrees up. TRELLIS often adds a few short legs under the belly,
which `insect.py` cuts off. When it adds whole pairs of long legs, the ones go that leave the others the most room to step
(`spare_legs`). `glass.py` gives the wings a material of their own (`_Wings`), see-through between the veins,
which it finds as thin dark lines in the picture. `import_generated.py` gives it a translucent material in Unreal.

Wings of feathers or skin are built, not taken from the mesh: TRELLIS makes them one lumpy sheet that tears at the shoulder and
crumples when it folds. The old wings only give their length and their colors. `plumage.py` builds 28 long feathers per wing with
three rows of shorter ones on top and one below, or an arm, four fingers and the skin between them. `wing_paint.py` paints
both and puts that beside the body's own textures, which become twice as wide. The arm does not just stick in the back: skin runs
from the body into it, in the body's own colors where it starts, and a shoulder blade under both takes the skin of the back along
with every beat. `wing.py` is the rig: feathers turn in small groups
and slide over each other, and skin sinks between the fingers when they close and fills with air when they beat. It searches for the
way to fold both wings that keeps them closest to the body without going into it. Two wings add about 5,000 triangles with
feathers and 9,000 with skin. A beat goes through the whole body: spine, neck, tail and dangling legs follow it, each a little later.

Birds, bats and wyverns: `perch.py` finds the wings, the two legs, the neck and the tail, cuts the wings off and presses their
stumps onto the back; `flyer.py` gives
it new ones, a rig and the clips. Bats and wyverns are drawn upright and nearly from the front: drawn level, every wyvern got hind legs as well as wings. A mesh that
leans back onto its tail is tipped forward until it stands on its feet, and small scraps that float beside the body are removed.

A pterosaur is a flyer too, with a wing of its own kind in `wing.py`: a `membrane` that hangs from one long finger. It walks on its
feet and its wrists. `flyer.py` finds how far it has to stoop until its wrists reach the ground, and `grip` in `wing.py` bends each arm so
that its hand stays where it stands. Its picture has no room for the long wings it really has, so the new ones are a quarter longer.

Sharks, fish, dolphins and whales: `afloat.py` lays them out straight, tells the head from the tail fin by its thickness, and measures the body between
its fins. `swim.py` gives them the spine of `reptile.py` with fewer joints, one stiff bone for the tail fin and two for the fin at each
side. A wave runs down the body, small at the head and wide at the tail, and `BEATS` says how far each beat brings them. The
wave goes from side to side, or up and down for those with a flat tail fin (`FLUKES`).

Griffins, pegasi and dragons take the four-legged way with two steps more. `pluck.py` cuts the wings off before `prep.py`
looks for the legs and presses what is left of them onto the back. `graft.py` hangs new ones from the spine joint between the
shoulders, folds them in the clips on the ground and adds the clips in the air. A mesh with a wing on its rump is refused. In their pose
pictures the tail lies on the middle line, in full view beside the hind legs: a tail hidden behind a wing gets painted a second
time, and TRELLIS mirrors a tail that curves to one side into two. `pluck.py` removes such a twin when it still
happens, mostly on griffins.

Raptors, rexes and ostriches: `stride.py` finds the two legs, the neck, the tail and small arms, and `runner.py` makes the clips.
Both share `two_legs.py` and `biped.py` with the birds.

Dinosaurs on four legs and hydras take the four-legged way with clips of their own (`OWN` in `clips.py`). Where the neck is
longer than the way between the front and hind legs, `fit.py` follows it to the head, and `neck.py` gives it six joints that
share its turns, so that it can coil up and strike. That goes for any animal, so an imported giraffe gets it too.

A crab is an insect with claws at the end of its arms and a gait to the side. A moth's front and hind wing beat as one. Its picture is seen
from the front with the wings up like a butterfly's: turned aside or with flat wings, FLUX drew a fifth wing. It needs eyes, or
FLUX takes the abdomen for the head. TRELLIS adds a fourth pair of legs behind nearly every one.

The head of a character or half-human is a few percent of its mesh, too little for a mouth and eyelids. So `make.py mesh creature
<cutout> <stem> --build naga --heads` builds it once more for a finished mesh, and `mesh character ... --build character --heads` does: FLUX sharpens a close-up of the cutout and TRELLIS builds that. About half of its shapes have eyes
that no paint gets right, so it makes four, each painted twice, and `likeness.py` keeps the one whose face is closest to the
close-up: in tint, and in lights and darks around the eyes and mouth. On half-humans, `portrait.py` lays that over the head the body already
has, gives both the tints of the picture and joins them at the bottom of the neck. The pictures therefore show a bare neck and
hair tied up. On a horned head the neck is looked for below the muzzle, a bowed one is cut aslant where its chin hangs lower than the nape, and wings or a collar beside the head are left aside. A head that doesn't fit is left out. All eight stay beside the mesh in `<stem>-heads`, as pictures and as TRELLIS's own
latents, with the body as it was without them (about 45 MB). `--head-of <stem> --head 5` puts another one on. Test them with `$MESH_MODELS/trellis2/env/bin/python
test/mesh_portrait_test.py`, `mesh_likeness_test.py` and `mesh_character_head_test.py`.

Characters wear hoods, helmets, beards and collars, so theirs has no fixed place to join. `character_head.py` lays the new head
over the old one and finds the cheapest cut through the space around it, where cutting costs more the further the two surfaces are
apart in place and color. It ended up under the collar of an armored man and around the face of a hooded one, whose hood kept its
back. Which of its eight
heads goes on is decided by how much of the face can be found again piece by piece (`missing` in `likeness.py`): black eyes in the
shade of a helmet hardly change the tints. Through long loose hair no such cut hides, and its cost says so: then only the face is new, from the hairline to
the chin, and the skin around it gets its tint. If that costs too much as well, the character keeps the head it had, unless
someone chooses another. FLUX draws the close-up four times and the one most like the original goes on, since now and then one is another person. Glowing eyes, which FLUX mostly draws as plain ones, are put back into it.
The prompt must not name what a character may not have: "keep the beard" gave a woman one, four times out of four.

In the game mesh, a face built from a close-up counts as four times as large when the triangles are shared out (`for_budgets` in `simplify.py`). It gets about three to five times as many, from the same budget.

Centaurs, nagas and arachnes: `waist.py` finds the hands and the shoulders between them, cuts the human off at the
narrowest place below, and closes the cut. The rest is rigged like a horse, a snake or a spider. `human.py` joins the two again
and adds the joints and clips of the human half. A thumb and at least three
separate fingers get three joints each, with the mannequin's names (`digits` in `mitten.py`); other hands close as one. These hands
get four times the triangles, so bent fingers stay round. A mesh whose arms or hair have grown together with the body is refused.
Good fingers start with the picture: over a guide with fists the image model drew four or six, and the mesh made eight of them. The guides now
have open hands. A vision model shown a whole picture always counts five fingers, so `handFaults` in `src/checks.js` shows it each hand enlarged,
and prefers pictures where both are right. If none is, the best one is still built.

Satyrs, minotaurs and werewolves are cut at the waist the same way. `upright.py` gives what is left, two legs and maybe a tail, the rig of a bird
without its neck and wings, and `human.py` puts the rest on top, animal's head and all. `mouth.py` opens the muzzle of a minotaur or werewolf, from the folder `head`; one without a clear mouth keeps it closed.

The builds `walker`, `crawler`, `swimmer` and `flyer` are for a creature of any shape and know no animals. `anybody.py` calls three steps that
know nothing but geometry. `skeleton.py` fills the mesh with small cells and finds a branch for everything that sticks out, then
weighs the skin by its distance through the flesh. `anatomy.py` tells from those branches which are legs, the head, a tail, arms or just
bits. `act.py` has one set of moves for what these parts do, measured in the creature's own legs: feet keep their place, any number of
legs take turns, and what hangs loose swings. `--weight` sets how heavy it moves; `auto` goes by its size (`WEIGHS` in `make.py`). What reaches out to the sides of a flyer are its wings, whatever bones they have. `gape.py` finds the open mouth: a pocket with flesh
above, below and behind it that narrows to the back. What its floor is part of becomes the jaw, and is turned shut. When one comes out wrong, fix the rule that
misread its shape, and rerun the others: a rule about one animal doesn't belong there.

A chest, a shell or a breastplate must not bend like flesh, which geometry alone can't tell. So for these builds `make.py patches`
numbers the skin in pictures (`patches.py`), `hardParts` in `src/checks.js` asks a top model three times which patches are hard and what hinges on what, and `finish --hard`
gets what most answers say. `hard.py` puts each of those parts on one joint, where it can't bend, finds the hinge of a lid, and the flesh around
takes up the movement. Opening its mouth then lifts the lid instead of dropping a jaw. On stubs of legs such a box hops, and what carries its shell on a sole
glides on waves and strikes with its neck. `anybody.py` measures every hard part in every frame and refuses a creature in which one bends. Without an answer everything bends, and the result says so.

Whatever its build, `moves.py` shows a finished creature in six moments of every clip, those that differ most, and `judgeMoves` in `src/checks.js` has
the top model look for what bends, tears or goes through the body there. A fault needs a second look, then another mesh is built. An attack without
a strike only shows in the verdict, since another mesh would move the same way.

With wings, `waist.py` takes those off first, `upright.py` adds the clips in the air, and `soar.py` puts new wings on the ribs, in the
colors of the old ones. Lying face down, a human back is like that of an animal, so `soar.py` uses the wings of `graft.py` and
only turns them (`lay` in `wing.py`). Their pose pictures are `pose-<build>-<wings>.png`, with the hands and the head where they are without wings.

Hybrids are one of `BUILDS` with `PARTS` of other animals. `pose.py` puts the grey picture they are painted over together from a
body and those parts, so a new mix needs no new file. The whole hybrid is one mesh. Horns stay part of the head. Wings are
replaced by `graft.py`, like a griffin's. `sting.py` cuts the tail off before the animal is rigged, leaving a stub, and puts it back
at the end with six joints of its own. FLUX often draws the tail the animal was born with as well, whatever the prompt says: that one is cut off too. For `Sting`, or `TailBite` with a snake, it looks for the way over the animal that brings the tip farthest past its nose
without touching it. To add a part: draw it in `pose.py`, describe it in `creatureParts` in `src/openai-images.js`, name it in `PARTS`,
and give it a step in `animate` if it moves by itself.

`heads.py` runs last, on any of these with a neck: it copies the neck and head with their joints, leans the copies apart until
there is room for all, and lets every head act a little later than the first.

`apart.py` keeps those heads out of each other in every clip, and the arms of a half-human out of its body and legs. It fills any
part of a mesh with balls and turns necks or arms away where the balls meet, smoothly over time, so it needs to know nothing about
the animal. A turn has a limit, or it would become another pose: a very thin gap between two legs can still be too small for an arm.

`stretched` in `rigged.json` is the share of skin edges a clip pulls to over one and a half times their length. Above 1%
the take gets a warning, mostly for Run on bulky bodies. `fox.npz` holds the skeleton, the coarse skin and three clips of
the [Khronos Fox](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/Fox): model by PixelMannen (CC0),
rig and animation by tomkranis, glTF conversion by AsoboStudio and scurest
([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)). What is made from it needs that credit; it is saved with each
creature on four upright legs; the others use none of it.

The form for a new creature shows a grey one of the chosen build. When a build is added, or its shape or clips change, make its
preview again from a finished creature: `node scripts/creature-preview.mjs wolf path/to/rigged.glb`.

## Timing

Measured on an RTX 4090 with the Unreal editor closed, with the weights on WSL's own disk (setup step 6):

- FLUX.2 klein images: about 2 s each, plus 3 minutes to load the model from `/mnt/d`.
- First draft of a prop, loading TRELLIS included: 86 s. Loading from `/mnt/d` adds about 2 minutes.
- Standard prop with TRELLIS still loaded: 77 s per take, so about 4 minutes when all three takes are needed.
- Generation alone, across six test assets: 15 to 20 s for a draft, 25 to 68 s at standard quality.

The 1536 resolution is not offered: it took 2 to 4 times as long and ran out of memory on a dense prop. Dense props
(a chest) can need 20 GB of GPU memory to rebuild; close the editor for those.

## Setup on Windows

Set `meshModels` to a Windows folder with 60 GB free. **Models** on the Generate page then installs everything into it, with
Python (`uv.exe`, `uv-python` and `python`) and Blender, and downloads nothing twice. No WSL, compiler or CUDA toolkit is needed:
the parts of TRELLIS.2, Pixal3D and Kimodo that would have to be compiled come ready-made, built for RTX 40 and 50 cards. They have
only run on an RTX 4090. For a newer version or another card, [build them yourself](windows/README.md). Characters and motion still need step 3 below.

## Setup in WSL (NVIDIA GPU)

1. Pick a models folder on WSL's own disk, for fast imports, and use the `hf` cache in `audioModels` for the
   weights:

   ```sh
   export MESH_MODELS=~/.local/share/asset-gen HF_HOME=/mnt/d/audio-models/hf
   ```

2. Unpack [Blender](https://www.blender.org/download/) 5.x for Linux into `$MESH_MODELS` and link its binary as
   `$MESH_MODELS/blender`.
3. Export `SKM_Manny_Simple` from Unreal (Content Browser, right-click, Export, FBX) to
   `$MESH_MODELS/mannequin/SKM_Manny_Simple.fbx`.
4. Run `mesh/setup.sh`. It builds the image and TRELLIS environments (the TRELLIS extensions compile for a few
   minutes), installs xatlas and CoACD into Blender and renders the mannequin pose.
   If you set this up before December 22, 2026, run the last two commands of `setup.sh` again: they add CoACD and `pose-open.png`.
5. Log in with `hf auth login`, accept the terms of FLUX.2 klein and DINOv3 on Hugging Face, and download the weights. The app never
   does that while generating:

   ```sh
   for model in black-forest-labs/FLUX.2-klein-4B microsoft/TRELLIS.2-4B microsoft/TRELLIS-image-large \
     facebook/dinov3-vitl16-pretrain-lvd1689m ZhengPeng7/BiRefNet; do hf download "$model"; done
   ```
6. Optional: copy the TRELLIS weights to WSL's own disk, in `$MESH_MODELS/trellis2/hf`, laid out like `HF_HOME`
   (`hub/models--microsoft--TRELLIS.2-4B`, `--TRELLIS-image-large`, `--facebook--dinov3-vitl16-pretrain-lvd1689m` and
   `--ZhengPeng7--BiRefNet`, 17 GB). `make.py` uses them from there when the folder exists.
7. Set `meshModels` to the models folder, as a WSL path, in `supplydrop config`. That applies to the Windows app
   too, which runs the pipeline through `wsl.exe`. Set `audioModels` (for the `hf` cache) or `HF_HOME`.

### Other models

Each is optional: a folder in `$MESH_MODELS` with its Python environment in `env` and its files in `model`, or links to them.
**Models** on the Generate page or `supplydrop models install <model>` installs one with `install.py`, which needs `uv` and `git` in WSL and nothing on Windows.
While it is incomplete the folder holds `.installing`. To remove one, delete its folder and restart the app.
After **Change folder** in **Models**, everything here except `env` is a link into the chosen folder, which `$MESH_MODELS/downloads` links to
(`model_files.py`, also for `trellis2/hf`). Delete the model's folder there too.

| Folder | Also needs | Contents |
| --- | --- | --- |
| `flux3` | | [FLUX 3 Klein](https://huggingface.co/black-forest-labs/flux-3-image-klein), diffusers parts only (19 GB) |
| `hidream` | `code`: its repository | HiDream-O1-Image (33 GB) |
| `kimodo` | | On Windows: Kimodo and its text encoder in `hf` (22 GB with Python). In WSL see [motion/README.md](../motion/README.md) |
| `stable-audio` | | Only on Windows: Stable Audio 3 Medium in `hf` (17 GB with Python). In WSL see [audio/README.md](../audio/README.md) |
| `pixal3d` | `code`: its repository, `hf` and `torch`: caches with MoGe-1 and DINOv3 | [Pixal3D](https://huggingface.co/TencentARC/Pixal3D) (23 GB) |

## Licenses

- FLUX 3 Klein: FLUX Kommunity License, accepted on Hugging Face. Read it before publishing what it draws.
- HiDream-O1-Image: MIT.
- Pixal3D: MIT. `pixal.py` uses MoGe-1 (MIT) for the camera instead of MoGe-2, which is non-commercial.
- FLUX.2 [klein] 4B: Apache 2.0.
- TRELLIS.2: MIT. Its DINOv3 weights allow commercial use. TRELLIS's own exporter uses nvdiffrast (NVIDIA,
  non-commercial), so `mesh_trellis.py` writes vertex colors and Blender bakes instead.
- BiRefNet: MIT. TRELLIS's default RMBG-2.0 is non-commercial and is swapped out.
