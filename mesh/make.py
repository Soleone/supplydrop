"""Text to game-ready FBX: reference images, then mesh, cleanup and (characters) a rig on the UE mannequin, or
(creatures) a rig of their own with its animations.

usage: python3 make.py images <kind> <out> <prompt> [--model flux2] [--takes 4] [--seed 0] [--skin-of m]
       python3 make.py cutout <image> <out.png> [--skin-of m]
       python3 make.py mesh <kind> <cutout> <out stem> --seed n [--model trellis2] [--quality standard] [--triangles n]
                                     [--back cutout] [--skin-of m] [--build naga|character [--heads]]
       python3 make.py finish <kind> <out> <mesh stem> <image> <cutout> [--size m] [--triangles n]
                                     [--glow strength [--glow-colors #40e0d0 ...]] [--underside "plain planks"] [--match]
                                     [--glassy] [--opens [--seam share] [--front=-x]] [--pivot stands|hangs|wall|door|lid] [--build wolf]
       python3 make.py patches <mesh stem>
       python3 make.py tentacles <out> octopus 8 coral cups 2 1.4
       python3 make.py motion <out> <manny.glb> --prompt <text> [--duration 4] [--takes 3] [--loop] --seed n
       python3 make.py serve
kind is prop, character or creature. Props and creatures need --size, the real length of their longest side in meters.
build only makes props and characters. Needs MESH_MODELS (the folder setup.sh fills) and HF_HOME. Each stage runs in its own
Python env, so this file needs only the standard library. Progress goes to stdout as "step: ..." lines and each result
as one JSON line, with the open edges of the mesh and, for characters, its pose and reference checks.
serve keeps the last model loaded between jobs, one at a time: it takes the arguments of one command per stdin line, as a
JSON array, and ends each with a JSON line holding "end" (null, or the error). ["load", <name>] only loads a model. "model:
loading <name>", "model: ready <name>" and "model: off" lines follow its state, "memory: <GB>" what it holds on the GPU.
Closing stdin stops everything, even mid-job.
motion writes takes of an animation for UE5 Manny, whose mesh it needs, with the scripts in ../motion. Each take's result
comes as soon as it is on Manny, in any order. "phase: generate" and "phase: fit" lines mark when those parts start, and
"phase: image <n>" when images begins its next picture.
patches numbers the skin of a creature in pictures beside its mesh, for finish --hard to say which of it can't bend.
--skin-of takes the retained inputs of a finished asset: images paints over its picture, cutout keeps its outline and
mesh keeps its shape, with new colors and materials.
--back shows TRELLIS.2 the same thing from behind too.
"""
import argparse, json, os, queue, re, shutil, subprocess, sys, tempfile
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager, nullcontext
from pathlib import Path

from master import retain, restore
from model_files import rough_encoder
from processes import WINDOWS, python_of, stop_with_stdin

HERE = Path(__file__).parent
if "HF_HOME" not in os.environ or "MESH_MODELS" not in os.environ:
    sys.exit("Set MESH_MODELS and HF_HOME (see mesh/README.md); without HF_HOME every model downloads again")
MODELS = Path(os.environ["MESH_MODELS"])
# Models beside the first two are folders with env, model and code; see README.md.
IMAGE_PY = {"flux2": python_of(MODELS / "image/.venv"), "flux3": python_of(MODELS / "flux3/env"),
            "hidream": python_of(MODELS / "hidream/env")}
TRELLIS = MODELS / "trellis2"
PIXAL = MODELS / "pixal3d"
BLENDER = MODELS / ("blender/blender.exe" if WINDOWS else "blender")
# FlashAttention has no build for Windows.
ATTENTION = "xformers" if WINDOWS else "flash_attn"
# setup.sh renders the mannequin's A-pose: characters are drawn over it and rigged on its skeleton.
POSE = MODELS / "mannequin/pose-open.png"
MANNEQUIN = MODELS / "mannequin/SKM_Manny_Simple.fbx"
MESH_MODELS = ("trellis2", "pixal3d")
# Creatures are drawn over a grey model, so every one stands the way its rig expects.
POSES = {"character": POSE, "legs": HERE / "creature/pose-legs.png",
         # Over a raised tail FLUX draws the hanging one these are known for as a second one.
         **dict.fromkeys(("wolf", "lion", "horse"), HERE / "creature/pose-hanging.png"),
         **dict.fromkeys(("boar", "badger"), HERE / "creature/pose-heavy.png"),
         "bear": HERE / "creature/pose-bear.png", "bull": HERE / "creature/pose-bull.png",
         "lizard": HERE / "creature/pose-lizard.png", "snake": HERE / "creature/pose-snake.png",
         "spider": HERE / "creature/pose-spider.png", "ant": HERE / "creature/pose-ant.png",
         "scorpion": HERE / "creature/pose-scorpion.png", "crab": HERE / "creature/pose-crab.png",
         "beetle": HERE / "creature/pose-beetle.png", "wasp": HERE / "creature/pose-wasp.png",
         "dragonfly": HERE / "creature/pose-dragonfly.png", "moth": HERE / "creature/pose-moth.png",
         "bird": HERE / "creature/pose-bird.png",
         "bat": HERE / "creature/pose-bat.png", "wyvern": HERE / "creature/pose-wyvern.png",
         "pterosaur": HERE / "creature/pose-pterosaur.png", "ankylosaurus": HERE / "creature/pose-ankylosaurus.png",
         "shark": HERE / "creature/pose-shark.png", "fish": HERE / "creature/pose-fish.png",
         "dolphin": HERE / "creature/pose-dolphin.png", "whale": HERE / "creature/pose-whale.png",
         "griffin": HERE / "creature/pose-griffin.png", "pegasus": HERE / "creature/pose-pegasus.png",
         "dragon": HERE / "creature/pose-dragon.png", "raptor": HERE / "creature/pose-raptor.png",
         "rex": HERE / "creature/pose-rex.png", "ostrich": HERE / "creature/pose-ostrich.png",
         "triceratops": HERE / "creature/pose-triceratops.png", "stegosaurus": HERE / "creature/pose-stegosaurus.png",
         "sauropod": HERE / "creature/pose-sauropod.png", "hydra": HERE / "creature/pose-hydra.png",
         "centaur": HERE / "creature/pose-centaur.png", "naga": HERE / "creature/pose-naga.png",
         "arachne": HERE / "creature/pose-arachne.png",
         "satyr": HERE / "creature/pose-satyr.png", "minotaur": HERE / "creature/pose-minotaur.png",
         "werewolf": HERE / "creature/pose-werewolf.png"}
# What an animal is built like: its legs and tail as shares of the ones in that picture, how many degrees the tail
# hangs, and its teeth.
BUILDS = {
    "wolf": (0.95, 1, 45, "fangs", "paws"),
    "lion": (0.88, 1, 45, "fangs", "paws"),
    "bear": (1, 0.5, 20, "fangs", "paws"),
    "horse": (1, 0.9, 40, "flat", "hooves"),
    "deer": (1, 0.3, 20, "flat", "hooves"),
    "bull": (1, 0.8, 60, "flat", "hooves"),
    "boar": (0.95, 0.55, 20, "flat", "hooves"),
    "badger": (0.8, 0.35, 20, "fangs", "paws"),
    "rat": (0.72, 1.25, 25, "fangs", "paws"),
    "griffin": (0.88, 1, 45, "beak", "paws"),
    "pegasus": (1, 0.9, 40, "flat", "hooves"),
    "dragon": (0.88, 1, 45, "fangs", "paws"),
    "triceratops": (1, 1, 0, "beak", "hooves"),
    "stegosaurus": (1, 1, 0, "flat", "hooves"),
    "ankylosaurus": (1, 1, 0, "beak", "hooves"),
    "sauropod": (1, 1, 0, "flat", "hooves"),
    "hydra": (1, 1, 0, "fangs", "paws"),
    "centaur": (1, 1, 0, None, "hooves"),
}
# These have moves of their own.
OWN_MOVES = ("triceratops", "stegosaurus", "ankylosaurus", "sauropod", "hydra", "centaur")
# Four-legged animals that can fly, and what their wings are made of.
WINGS = {"griffin": "feathers", "pegasus": "feathers", "dragon": "skin"}
# Parts of other animals that any of BUILDS can have, and UPRIGHT the wings. pose.py draws them.
WING_PARTS = {"feathered-wings": "feathers", "bat-wings": "skin"}
# Tails with joints of their own, and the clip they strike in.
TAIL_PARTS = {"scorpion-tail": "Sting", "snake-tail": "TailBite"}
PARTS = (*TAIL_PARTS, "goat-horns", "bull-horns", "antlers", *WING_PARTS)
# What stands on two legs beside its wings, and its teeth.
FLYERS = {"bird": "beak", "bat": "fangs", "wyvern": "fangs", "pterosaur": "beak"}
# What runs on two legs, and its teeth.
RUNNERS = {"raptor": "snout", "rex": "snout", "ostrich": "beak"}
REPTILES = ("lizard", "snake")
# What swims, and its teeth.
SWIMMERS = {"shark": "fangs", "fish": "flat", "dolphin": "flat", "whale": "flat"}
# A human upper body on two animal legs.
UPRIGHT = ("satyr", "minotaur", "werewolf")
# Those with the head of an animal, and its teeth.
MUZZLES = {"minotaur": "flat", "werewolf": "fangs"}
# A human upper body where the head of an animal would be.
HALF_HUMAN = ("centaur", "naga", "arachne", *UPRIGHT)
# Where their head and neck are in every picture, since all are drawn over the same pose: left, top and size as
# shares of its width. The head is then built once more from a close-up of that.
CLOSE_UPS = {"character": (.4, .015, .2), "centaur": (.414, .045, .19), "naga": (.255, .18, .195), "arachne": (.397, .045, .2),
             "satyr": (.42, .045, .19), "minotaur": (.39, .035, .26)}
# Where the face is in the close-up, the same way.
FACES = {"character": (.3, .215, .4), "centaur": (.17, .25, .56), "naga": (.2, .04, .58), "arachne": (.2, .35, .62),
         "satyr": (.2, .28, .6), "minotaur": (.2, .3, .6)}
# Saying more changes who it is: told to keep hair and beard, a witch got a beard.
CLOSE_UP = ("Sharpen this blurry picture and add fine detail. Change nothing else: the same head, the same face, the same mouth "
            "line, the same colors, the same camera angle. Soft even light, no shiny highlights. Plain light grey background, "
            "nothing behind the shoulders.")
# Loose strands melt into a flap on the game mesh. Asked for after the rest, more of them appear, and a naga told about
# hair grows some.
TIDY = "Remove every loose strand of hair beside the face, at the ears and at the neck, so that the ears and the neck are bare. "
# Not an animal but how it gets around, for a creature of any shape. Its bones are read from the mesh.
# From this many meters on it moves as something heavy, and below the first as something light. Wings make a flyer wider than it is big.
WEIGHS = {"walks": (0.6, 4), "crawls": (0.6, 4), "swims": (0.6, 4), "flies": (1, 6)}
ANYBODY = {"walker": "walks", "crawler": "crawls", "swimmer": "swims", "flyer": "flies"}
BUGS = ("spider", "scorpion", "crab", "ant", "beetle", "wasp", "dragonfly", "moth")
HUMAN_ASSEMBLIES = ("freeform", "metahuman-garment")


def metahuman_base_paths():
    root = Path(os.environ.get("METAHUMAN_BASE", MODELS / "metahuman"))
    head = root / "head.fbx" if (root / "head.fbx").exists() else next(iter(sorted(root.glob("*_Head.fbx"))), None)
    body = root / "body.fbx" if (root / "body.fbx").exists() else next(iter(sorted(root.glob("*_Body.fbx"))), None)
    if not head or not body:
        raise ValueError(
            f"MetaHuman base FBX files not found in {root}. Export clean Head and Body FBX (head.fbx and body.fbx) "
            "or set METAHUMAN_BASE."
        )
    return head, body

# On a coarse grid the gaps between bars and planks fuse shut, and fingers and toes with them, however many triangles there
# are. A finer one costs no triangles. Characters also need 30k triangles and 4K textures for faces to survive up close, and
# are this tall unless --size says otherwise.
KINDS = {
    "prop": {"tris": 5000, "max_tris": 75000, "low_resolution": 384, "texture": 2048},
    "character": {"tris": 30000, "max_tris": 120000, "low_resolution": 512, "texture": 4096, "height": 1.8},
    "creature": {"tris": 20000, "max_tris": 120000, "low_resolution": 512, "texture": 2048},
}
# What TRELLIS spends on the surface every later step copies. Most of the time goes here, not into triangles.
QUALITIES = {
    "draft": "512",
    "standard": "1024_cascade",
}


class ModelStopped(Exception):
    pass


def _offline_guard(hf_path):
    """Avoid letting Linux/WSL huggingface_hub write LXSS symlinks into a Windows-owned /mnt/ cache."""
    if not WINDOWS and re.match(r"^/mnt/[a-z]/", str(Path(hf_path).resolve())):
        return {"HF_HUB_OFFLINE": "1"}
    return {}


def trellis_env():
    # WSL reads its own disk several times faster than a Windows drive, where HF_HOME usually is.
    weights = TRELLIS / "hf" if (TRELLIS / "hf").exists() else Path(os.environ["HF_HOME"])
    return {**os.environ, **_offline_guard(weights), "PYTHONPATH": str(TRELLIS / "TRELLIS.2"), "HF_HOME": str(weights),
            "ATTN_BACKEND": ATTENTION}


def own_files(model):
    """For a model installed with its files in its own folder instead of the shared HF_HOME."""
    own = MODELS / model / "hf"
    if own.exists():
        return {**os.environ, **_offline_guard(own), "HF_HOME": str(own)}
    shared = os.environ.get("HF_HOME")
    if shared:
        guard = _offline_guard(shared)
        if guard:
            return {**os.environ, **guard}
    return None


def pixal_env():
    return {**os.environ, "PYTHONPATH": str(PIXAL / "code"), "HF_HOME": str(PIXAL / "hf"),
            "TORCH_HOME": str(PIXAL / "torch"), "ATTN_BACKEND": ATTENTION, "HF_HUB_OFFLINE": "1"}


def free_gigabytes():
    """Of video memory, or None where nvidia-smi can't say."""
    try:
        answer = subprocess.run(["nvidia-smi", "--query-gpu=memory.free", "--format=csv,noheader,nounits"],
                                stdin=subprocess.DEVNULL, capture_output=True, text=True,
                                encoding="utf-8", errors="replace", check=True).stdout
        return int(answer.split()[0]) // 1024
    except (OSError, subprocess.CalledProcessError, ValueError, IndexError):
        return None


class LoadedModel:
    """A model in its own process, started on first use and kept for later jobs. After a crash the next request starts a
    new one. Asking for another model ends the first, and with it the one kept beside it."""

    def __init__(self, announce=print, beside=None):
        self.worker = None
        self.name = None
        self.free = None
        self.announce = announce
        self.beside = beside

    def load(self, name):
        if self.worker and self.name == name and self.worker.poll() is None:
            return
        self.close()
        kind, command, env = worker_of(name)
        step(f"Loading the {kind} model")
        self.announce(f"model: loading {name}", flush=True)
        self.name = name
        self.free = free_gigabytes()
        self.worker = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                       text=True, encoding="utf-8", errors="replace", env=env)
        self.answer()
        self.announce(f"model: ready {name}", flush=True)

    def close(self):
        if self.beside:
            self.beside.close()
        if not self.worker:
            return
        try:
            self.worker.stdin.close()
        except OSError:
            pass
        self.worker.wait()
        self.ended()

    def ended(self):
        self.worker = self.name = None
        self.announce("model: off", flush=True)

    def answer(self, on_line=sys.stderr.write):
        """Waits for the JSON line that ends a request. What comes before it goes to on_line."""
        for line in self.worker.stdout:
            if line.startswith("{"):
                try:
                    data = json.loads(line)
                except json.JSONDecodeError:
                    on_line(line)
                    continue
                self.announce(f"memory: {data.get('gb', 0)}", flush=True)
                return
            on_line(line)
        kind, _, _ = worker_of(self.name)
        self.worker.wait()
        self.ended()
        free = f". {self.free} GB of video memory were free when it started" if self.free is not None else ""
        raise ModelStopped(f"The {kind} model stopped, usually because the GPU ran out of memory{free}")

    def ask(self, name, on_line=sys.stderr.write, on_retry=None, **request):
        """A model that stops gets one more try with a fresh start, since what filled the GPU is often gone by then. The
        second try makes everything again, so on_line can hear of the same result twice."""
        try:
            self.request(name, on_line, request)
        except ModelStopped as problem:
            if on_retry:
                on_retry()
            print(f"{problem}. Trying once more", file=sys.stderr, flush=True)
            if self.beside:
                self.beside.close()
            self.request(name, on_line, request)

    def request(self, name, on_line, request):
        self.load(name)
        try:
            print(json.dumps(request, default=str), file=self.worker.stdin, flush=True)
        except (BrokenPipeError, OSError):
            kind, _, _ = worker_of(name)
            self.close()
            raise ModelStopped(f"The {kind} model stopped unexpectedly")
        self.answer(on_line)


def worker_of(name):
    """What a model makes, and the command and environment that run it."""
    if name in IMAGE_PY:
        return "image", [IMAGE_PY[name], HERE / "image.py", name, MODELS / name / "model"], own_files("image") if name == "flux2" else None
    if name == "kimodo":
        return "motion", [python_of(MODELS / "kimodo/.venv"), HERE.parent / "motion/generate.py"], own_files("kimodo")
    if name == "pixal3d":
        return "mesh", [python_of(PIXAL / "env"), HERE / "mesh_trellis.py", "pixal3d"], pixal_env()
    return "mesh", [python_of(TRELLIS / "env"), HERE / "mesh_trellis.py"], trellis_env()


loaded = LoadedModel(beside=LoadedModel(announce=lambda *_, **__: None))


def step(text):
    print(f"step: {text}", flush=True)


import threading

_relay_lock = threading.Lock()


def relay(line):
    with _relay_lock:
        sys.stdout.write(line)
        sys.stdout.flush()


def run(*cmd):
    # Stage output goes to stderr so stdout stays steps and results.
    subprocess.run([str(c) for c in cmd], check=True, stdin=subprocess.DEVNULL, stdout=sys.stderr)


def blender(script, *args):
    run(BLENDER, "-b", "--python-exit-code", 1, "--python", HERE / script, "--", *args)


@contextmanager
def original(master, *names):
    """Files of the asset a skin is made for, as paths."""
    with tempfile.TemporaryDirectory() as folder:
        restore(master, Path(folder))
        yield [Path(folder) / name for name in names]


def draw(model, **request):
    """Draws with a kept model. FLUX.2 klein stays beside a mesh model, both waiting in system memory: swapping them for
    every asset would load both each time."""
    painter = loaded.beside if model == "flux2" and loaded.name in MESH_MODELS else loaded
    painter.ask(model, **request)


def free_gpu():
    """Ends a large painter, which leaves the GPU too full for cutting out, baking and simplifying."""
    if loaded.name in ("flux3", "hidream"):
        loaded.close()


def pose_of(animal, parts, out):
    """The grey picture a creature is drawn over, unless it can have any shape. One for a hybrid is put together first."""
    if animal in ANYBODY:
        return None
    if not parts:
        return POSES.get(animal, POSES["legs"])
    out.parent.mkdir(parents=True, exist_ok=True)
    if animal in UPRIGHT:
        return shutil.copyfile(HERE / f"creature/pose-{animal}-{parts[0]}.png", out)
    blender("creature/pose.py", out, animal, *parts)
    return out


# Whatever a prompt says, FLUX draws a bull with an udder. It takes one off a finished picture, and shuts the mouth of a
# bull without one unless told not to.
TIDY = {"bull": "Change this picture: remove the udder, the teats and everything else that hangs from the belly, so the belly is one smooth plain curve up to the hind legs. "
                "Its mouth stays wide open, with the same teeth and tongue. "
                "Keep everything else exactly as it is: the same subject, shapes, colors, materials, pose, position, size in the frame, camera angle and light. "
                "The whole subject stays in frame on its plain light grey background. No text."}


def images(kind, out, prompt, model, takes, seed, skin_of, over, marked, examples, animal, parts, width=1024, height=1024):
    name = re.sub(r"[^a-z0-9]+", "-", prompt.lower())[:40].strip("-") or "asset"
    tidy = None
    if not over and not skin_of:
        tidy = TIDY.get(animal)
        over = pose_of(animal, parts, out / "pose.png") if kind == "creature" else POSES.get(kind)
    with original(skin_of, "reference.png") if skin_of else nullcontext([over]) as [pose]:
        drawn = []

        def on_line(line):
            if not line.startswith("drawn: "):
                relay(line)
            elif line not in drawn:
                drawn.append(line)
                if not tidy:
                    show(line)

        def show(line):
            relay(json.dumps({"image": line.removeprefix("drawn: ").strip()}) + "\n")

        draw(model, on_line=on_line, out=out, prompts={name: prompt}, seeds=list(range(seed, seed + takes)), pose=pose, examples=examples, marked=marked, width=width, height=height)
        if tidy:
            step("Tidying up the belly")
            for number, line in enumerate(drawn):
                draw(model, on_line=lambda line: show(line) if line.startswith("drawn: ") else None, out=out / "tidy", prompts={f"{name}-{number}": tidy},
                     seeds=[0], pose=line.removeprefix("drawn: ").strip(), examples=[], marked=None, width=width, height=height)


def cut_out(image, out, skin_of):
    free_gpu()
    step("Cutting out the reference")
    out.parent.mkdir(parents=True, exist_ok=True)
    with original(skin_of, "winner.png") if skin_of else nullcontext([]) as outline:
        subprocess.run([python_of(TRELLIS / "env"), HERE / "cutout.py", image, out, *outline], check=True,
                       stdin=subprocess.DEVNULL, stdout=sys.stderr, env=trellis_env())


def build_skin(cutout, stem, seed, master):
    loaded.load("trellis2")
    step("Painting the mesh")
    with original(master, "mesh") as [mesh]:
        loaded.ask("trellis2", skin_of=mesh / "winner.ply", image=cutout, out=stem, seed=seed)
        for low in mesh.glob("winner_*.ply"):
            shutil.copyfile(low, stem.with_name(low.name.replace("winner", stem.name)))
        notes_file = stem.with_name(f"{stem.name}.json")
        grids = json.loads((mesh / "winner.json").read_text()).get("grids", {})
        notes_file.write_text(json.dumps({**json.loads(notes_file.read_text()), "grids": grids}, indent=2))


def rebuild_grid(kind, build=None):
    # Half a human has a face, which needs what a character's does.
    return KINDS["character" if build in HALF_HUMAN else kind]["low_resolution"]


def build_mesh(kind, cutout, stem, model, quality, seed, triangles, back, animal):
    triangles = triangles or KINDS[kind]["tris"]
    check_triangles(kind, triangles)
    pipeline_type = QUALITIES[quality]
    if model == "pixal3d" and pipeline_type not in ("1024_cascade", "1536_cascade"):
        raise ValueError(f"Pixal3D does not support {quality} quality ({pipeline_type}); use standard")
    loaded.load(model)
    step("Building the mesh")
    loaded.ask(model, image=cutout, back=back, out=stem, seed=seed, type=pipeline_type, lows=[triangles],
               low_resolution=rebuild_grid(kind, animal), kind=kind)
    tell_mesh(stem, triangles)


def tell_mesh(stem, triangles):
    notes = json.loads(stem.with_name(f"{stem.name}.json").read_text())
    print(json.dumps({"open_edges": notes["open_edges"][str(triangles)], **{key: notes[key] for key in ("head", "grew") if key in notes}}), flush=True)


def heads_of(stem):
    """Where the heads built for a mesh stay, with the body as it was before it got one."""
    return stem.with_name(f"{stem.name}-heads")


def copy_mesh(source, target):
    for part in (".ply", ".material.npy", ".grid.npz", ".json"):
        shutil.copyfile(source.with_name(source.name + part), target.with_name(target.name + part))


def keep_heads(source, stem):
    """Gives the mesh at stem, which has no head on yet, the heads built for source."""
    shutil.copytree(heads_of(source), heads_of(stem))
    copy_mesh(stem, heads_of(stem) / "body")


def close_up_box(build, image_scale=1.):
    """Where the head's close-up lies in the cutout, after any border shrunk the picture around its middle."""
    left, top, size = CLOSE_UPS[build]
    return (.5 + (left - .5) / image_scale, .5 + (top - .5) / image_scale, size / image_scale)


def change_place(kind, cutout, stem, seed, triangles, build, change_of, was, marks, head, side, view, image_scale=1.):
    """The mesh change_of with only the marked places made again, from a new picture. It keeps its head, unless
    that is marked: then it comes without one, to get new ones built from the new picture. With side the new picture is that
    one, seen by the camera view, and cutout is still the one from the front."""
    triangles = triangles or KINDS[kind]["tris"]
    check_triangles(kind, triangles)
    loaded.load("trellis2")
    step("Rebuilding the marked spot")
    grid = rebuild_grid(kind, build)
    loaded.ask("trellis2", change_of=change_of, was=was, marks=marks, image=side or cutout, view=json.loads(view) if view else None, out=stem, seed=seed, lows=[triangles],
               low_resolution=grid, kind=kind)
    if head is not None and "head_changed" not in json.loads(stem.with_name(f"{stem.name}.json").read_text()):
        keep_heads(change_of, stem)
        change_head(kind, cutout, stem, triangles, build, stem, head, image_scale)
    else:
        tell_mesh(stem, triangles)


def paint_again(kind, cutout, stem, seed, triangles, build, paint_of, head, image_scale=1.):
    """The mesh paint_of with new colors and materials from its picture. A head from a close-up is taken off meanwhile and
    keeps its own."""
    triangles = triangles or KINDS[kind]["tris"]
    loaded.load("trellis2")
    step("Painting the mesh")
    headed = heads_of(paint_of).exists()
    body = heads_of(paint_of) / "body" if headed else paint_of
    loaded.ask("trellis2", skin_of=body.with_name(f"{body.name}.ply"), image=cutout, out=stem, seed=seed)
    # Its shape is the same, so everything known about that still holds.
    notes_file = stem.with_name(f"{stem.name}.json")
    painted = {key: value for key, value in json.loads(notes_file.read_text()).items() if key.endswith("_sha256")}
    notes_file.write_text(json.dumps({**json.loads(body.with_name(f"{body.name}.json").read_text()), **painted, "paint_seed": seed}, indent=2))
    if headed:
        keep_heads(paint_of, stem)
    if head is not None:
        change_head(kind, cutout, stem, triangles, build, stem, head, image_scale)
        return
    for low in paint_of.parent.glob(f"{paint_of.name}_*.ply"):
        shutil.copyfile(low, stem.with_name(low.name.replace(paint_of.name, stem.name)))


def show_place(cutout, stem, marks, picture, out):
    free_gpu()
    # Before anything is drawn, since the mesh can't be changed without it.
    rough_encoder()
    step("Finding the spot in the picture")
    relay(run_in_trellis("one_place.py", cutout, stem, marks, picture, out))


def change_head(kind, cutout, stem, triangles, build, head_of, head, image_scale=1.):
    triangles = triangles or KINDS[kind]["tris"]
    check_triangles(kind, triangles)
    loaded.load("trellis2")
    step("Putting on another head")
    kept = heads_of(head_of)
    copy_mesh(kept / "body", stem)
    with tempfile.TemporaryDirectory() as folder:
        loaded.ask("trellis2", on_retry=lambda: copy_mesh(kept / "body", stem),
                   head_of=stem, image=cutout, kept=kept, head=head, out=Path(folder) / "head", lows=[triangles],
                   low_resolution=rebuild_grid(kind, build), kind=kind, close_up=close_up_box(build, image_scale))
    if "head" not in json.loads(stem.with_name(f"{stem.name}.json").read_text()):
        raise ValueError("That head doesn't fit the body. Choose another one.")
    tell_mesh(stem, triangles)


def run_in_trellis(script, *args):
    """Runs a script that ends with a sentence for the user when it can't do what was asked."""
    made = subprocess.run([str(part) for part in (python_of(TRELLIS / "env"), HERE / script, *args)],
                          stdin=subprocess.DEVNULL, capture_output=True, text=True)
    if made.returncode:
        raise ValueError(made.stderr.strip().rsplit("\n", 1)[-1])
    return made.stdout


def touch_up(kind, stem, out, mode, marks):
    free_gpu()
    step({"remove": "Removing the marked spots", "smooth": "Smoothing the marked spots"}[mode])
    run_in_trellis("touch_up.py", kind, f"{stem}.ply", f"{out}.ply", mode, marks)
    print(json.dumps({"grew": json.loads(out.with_name(f"{out.name}.json").read_text())["grew"]}), flush=True)


def build_heads(kind, cutout, stem, seed, triangles, build, image_scale=1.):
    triangles = triangles or KINDS[kind]["tris"]
    step("Drawing its head up close")
    kept = heads_of(stem)
    kept.mkdir(exist_ok=True)
    copy_mesh(stem, kept / "body")
    box = close_up_box(build, image_scale)
    with tempfile.TemporaryDirectory() as folder:
        folder = Path(folder)
        cl, ct, cs = json.loads(subprocess.run(
            [str(part) for part in (python_of(TRELLIS / "env"), HERE / "creature/portrait.py", cutout, folder / "crop.png", *box)],
            check=True, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, text=True).stdout)
        fl, ft, fs = FACES[build]
        face = [(box[0] + fl * box[2] - cl) / cs, (box[1] + ft * box[2] - ct) / cs, fs * box[2] / cs]
        seeds = list(range(seed, seed + (4 if kind == "character" else 1)))
        draw("flux2", out=folder, seeds=seeds, pose=folder / "crop.png", prompts={"close": (TIDY if build in ("centaur", "arachne", "satyr") else "") + CLOSE_UP})
        drawings = [folder / f"close-{one}.png" for one in seeds]
        tool = [python_of(TRELLIS / "env"), HERE / "character_head.py"]
        if kind == "character":
            # Now and then one is another person.
            pick = subprocess.run([*tool, "closest", folder / "crop.png", *drawings], check=True, stdin=subprocess.DEVNULL,
                                  stdout=subprocess.PIPE, text=True).stdout
            run(*tool, "glow", folder / "crop.png", drawings[int(pick)])
            cut_out(drawings[int(pick)], kept / "picture.png", None)
        else:
            cut_out(drawings[0], kept / "picture.png", None)
        # A demon gets the skin of a person.
        run(*tool, "tints", folder / "crop.png", kept / "picture.png", kept / "tints.png")
        loaded.load("trellis2")
        step("Building its head several times")
        loaded.ask("trellis2", on_retry=lambda: copy_mesh(kept / "body", stem),
                   head_of=stem, image=cutout, kept=kept, face=face,
                   out=folder / "head", seed=seed, lows=[triangles], low_resolution=rebuild_grid(kind, build), kind=kind, close_up=box, crop_size=cs)
    tell_mesh(stem, triangles)


def paint_underside(mesh, look):
    step("Painting the underside")
    folder = mesh.parent / "underside"
    folder.mkdir(exist_ok=True)
    tool = [python_of(TRELLIS / "env"), HERE / "underside.py"]
    run(*tool, "view", mesh, folder / "view.png")
    draw("flux2", out=folder, seeds=[0], pose=folder / "view.png", prompts={"painted": (
        f"Repaint this object as {look}, sharp and detailed. Keep its exact outline, position and size, seen from straight "
        "above. Flat even lighting, plain light grey background.")})
    run(*tool, "paint", mesh, folder / "painted-0.png")


def finish_mesh(kind, out, stem, image, cutout, size, triangles, glow, underside, assembly, match, glassy, opens, pivot, animal, heads, parts, weight, hard, faces):
    if assembly != "freeform" and kind != "character":
        raise ValueError("MetaHuman assembly only applies to characters")
    if glassy and kind != "prop":
        raise ValueError("Only props can be glass")
    if opens is not None and (kind != "prop" or pivot != "stands"):
        raise ValueError("Only a prop that stands can have a lid that opens")
    if (kind == "creature") != bool(animal):
        raise ValueError("Creatures need --build, and only they have one")
    settings = dict(KINDS[kind], tris=triangles or KINDS[kind]["tris"], occlusion=True, glow=glow, assembly=assembly,
                    match=match, glassy=glassy, opens=opens, pivot=pivot, build=animal, heads=heads, parts=parts, size=size, weight=weight, hard=hard, faces=faces)
    check_triangles(kind, settings["tris"])
    measure = real_size(kind, size)
    free_gpu()
    notes_file = stem.with_name(f"{stem.name}.json")
    notes = json.loads(notes_file.read_text())
    if stem.with_name(f"{stem.name}_{settings['tris']}.ply").exists():
        # Game meshes that don't say were made when props had a coarser one.
        settings["low_resolution"] = notes.get("grids", {}).get(str(settings["tris"]), 192 if kind == "prop" else settings["low_resolution"])
    else:
        step("Simplifying the mesh")
        settings["low_resolution"] = rebuild_grid(kind, animal)
        run(python_of(TRELLIS / "env"), HERE / "simplify.py", stem.with_name(f"{stem.name}.ply"), settings["tris"],
            settings["low_resolution"], kind)
        notes.setdefault("grids", {})[str(settings["tris"])] = settings["low_resolution"]
        notes_file.write_text(json.dumps(notes, indent=2))
    # clean and deliver expect the mesh inside their output folder. The short name keeps its textures' paths within the
    # 259 characters Windows allows.
    inputs = out / "mesh"
    inputs.mkdir(parents=True, exist_ok=True)
    for file in stem.parent.glob(f"{stem.name}[._]*"):
        if file.suffix != ".glb":
            shutil.copyfile(file, inputs / f"winner{file.name.removeprefix(stem.name)}")
    if underside:
        paint_underside(inputs / "winner.ply", underside)
    take = clean(kind, out, "winner", cutout, measure, settings)
    result = deliver(kind, out, "winner", take, cutout, settings, "grid")
    result["master"] = str(out / "winner.master")
    result["delivery"]["underside"] = underside
    if kind == "creature":
        step("Filming its moves")
        moves = out / "moves.png"
        blender("creature/moves.py", result["glb"], moves)
        result.update(poses=str(moves), travel=json.loads(moves.with_suffix(".json").read_text()))
    settings["glow"] = result["delivery"]["glow"]
    retain(out / "winner.master", inputs / "winner.ply", image, cutout, kind, settings,
           take["height"], json.loads((inputs / "winner.json").read_text()))
    shutil.rmtree(inputs)
    finish(out, "result", result)


def real_size(kind, size):
    if kind == "character":
        return ("--height", size or KINDS[kind]["height"])
    if not size:
        raise ValueError(f"A {kind} needs --size, the length of its longest side in meters")
    return ("--size", size)


def check_triangles(kind, triangles):
    least, most = KINDS[kind]["tris"], KINDS[kind]["max_tris"]
    if not least <= triangles <= most:
        raise ValueError(f"Choose {least} to {most} triangles")


def replay(kind, out, archive, target, route):
    check_triangles(kind, target)
    free_gpu()
    step("Checking retained inputs")
    recipe = restore(archive, out)
    if recipe["kind"] != kind:
        raise ValueError("Incompatible master recipe")
    first = target == recipe["triangles"]
    grid = 0 if route != "grid" else recipe["grid"] if first else rebuild_grid(kind)
    if not first or not grid:
        step("Simplifying the winning surface")
        run(python_of(TRELLIS / "env"), HERE / "simplify.py", out / "mesh/winner.ply", target, grid, kind)
    settings = {"tris": target, "low_resolution": grid, "texture": recipe["texture"],
                "occlusion": recipe.get("occlusion"), "glow": recipe.get("glow"),
                "assembly": recipe.get("assembly", "freeform"), "match": recipe.get("match"), "glassy": recipe.get("glassy"), "opens": recipe.get("opens"),
                "pivot": recipe.get("pivot", "stands"), "build": recipe.get("build"), "heads": recipe.get("heads", 1),
                "parts": recipe.get("parts", []), "size": recipe.get("size"), "weight": recipe.get("weight", "auto"), "hard": recipe.get("hard"), "faces": recipe.get("faces")}
    cutout = out / "winner.png"
    take = clean(kind, out, "winner", cutout, ("--height", recipe["height"]), settings)
    result = deliver(kind, out, "winner", take, cutout, settings, route)
    # Up to 32 teeth, a tongue and a lining come on top, or the rims and inside of a chest.
    extra = 3000 if kind == "creature" else 1000 if settings["opens"] else 0
    if not 0 < result["delivery"]["triangles"] <= (target * 1.05 + extra) * settings["heads"]:
        raise ValueError("Invalid export triangle count")
    if kind == "character" and (take["forearm_cm"] > 2 or take["torn"]):
        raise ValueError("Unsafe character deformation; keeping previous delivery")
    finish(out, "winner", result)


def clean(kind, out, take, cutout, measure, settings):
    """Unwraps, bakes and (characters) rigs one take; returns the measurements takes are compared by."""
    step("Baking the mesh")
    tris = settings["tris"]
    folder = out / "clean" / take
    options = ["--reference", cutout] if kind == "character" else []
    if kind != "prop":
        options.append("--rigged")
    if settings.get("occlusion"):
        options.append("--occlusion")
    if settings.get("match"):
        options += ["--match", cutout]
    if settings.get("glassy"):
        options.append("--glassy")
    if (hard := settings.get("hard")) and "metal" in hard:
        options += ["--made-of", out / "mesh" / f"{take}.patches.npz", json.dumps({key: hard[key] for key in ("metal", "shiny")})]
    elif kind == "creature":
        # The mesh model paints fur as metal, which renders black.
        options.append("--no-metal")
    options += ["--pivot", settings["pivot"]]
    if glow := settings.get("glow"):
        options += ["--glow", glow["strength"]]
        if glow.get("colors"):
            options += ["--glow-colors", *glow["colors"]]
    blender("cleanup.py", out / "mesh" / f"{take}.ply", folder, *measure, "--tris", tris,
            "--texture", settings["texture"], "--low-resolution", settings["low_resolution"], *options)
    stats = json.loads((folder / f"{take}.json").read_text())
    edges = stats[f"lod{tris}_open_edges"]
    if kind == "prop":
        if settings.get("opens") is not None:  # {} leaves the seam and front to be found
            settings["opens"] = open_lid(folder / f"{take}_{tris}.glb", settings["opens"])
        return {"open_edges": edges, "height": stats["height_m"]}
    if kind == "creature":
        animate(folder / f"{take}_{tris}.glb", folder, settings["build"], settings["heads"], settings["parts"], settings["size"],
                settings["build"] in ANYBODY and weight_of(settings), settings.get("hard") and (out / "mesh" / f"{take}.patches.npz", settings["hard"]), settings.get("faces"))
        return {"open_edges": edges, "height": stats["height_m"]}
    assembly = settings.get("assembly", "freeform")
    step("Assembling the character" if assembly != "freeform" else "Rigging and checking the character")
    try:
        if assembly != "freeform":
            mh_head, mh_body = metahuman_base_paths()
            blender("human_assemble.py", assembly, mh_head, mh_body, folder / f"{take}_{tris}.fbx", out / "rig")
        else:
            blender("rig.py", MANNEQUIN, folder / f"{take}_{tris}.fbx", out / "rig")
            step("Trying attacks on the character")
            blender("pose_test.py", out / "rig" / f"{take}_rigged.fbx", out / "rig", take)
    except subprocess.CalledProcessError as error:
        raise ValueError("The rig didn't fit this mesh, often because an arm or leg is missing. Try another mesh take.") from error
    rig = json.loads((out / "rig" / f"{take}.json").read_text())
    # human_assemble.py measures milder poses itself, and its hands are the MetaHuman's.
    poses = json.loads((out / "rig" / f"{take}-poses.json").read_text()) if assembly == "freeform" else rig
    return {"open_edges": edges, "height": stats["height_m"], "reference_detail": stats["reference_detail"],
            "forearm_cm": max(rig["limb_offset_cm"][f"lowerarm_{s}"] for s in ("l", "r")),
            "max_stretch_mm": poses["max_stretch_mm"], "stretched_edges": poses["stretched_edges"],
            "torn": poses["max_stretch_mm"] > (200 if assembly == "freeform" else 100),
            # A fist reaches about .7 times as far as the open hand.
            "stiff_hands": [{"l": "left", "r": "right"}[side] for side, reach in poses.get("fist", {}).items() if reach > .9]}


def weight_of(settings):
    """How heavy a creature of any shape moves, by its size unless it was chosen."""
    asked, size = settings["weight"], settings["size"]
    if asked != "auto":
        return asked
    light, heavy = WEIGHS[ANYBODY[settings["build"]]]
    return "light" if size < light else "normal" if size < heavy else "heavy"


def open_lid(chest, asked):
    """Cuts a closed chest into a body and a lid, beside it as <chest>-open.*. Returns what was asked with what was found."""
    step("Opening the lid")
    options = [f"--{name}={value}" for name, value in asked.items()]
    done = subprocess.run([str(c) for c in (BLENDER, "-b", "--python-exit-code", 1, "--python", HERE / "open_lid.py", "--", chest,
                                            chest.parent, *options)], stdin=subprocess.DEVNULL, stdout=sys.stderr, stderr=subprocess.PIPE, text=True)
    print(done.stderr, file=sys.stderr)
    if done.returncode:
        refused = re.search(r"^Can't open it: .*", done.stderr, re.M)
        raise ValueError(refused[0] if refused else "Can't open it: cutting off the lid failed. See the log.")
    facts = json.loads(chest.with_name(f"{chest.stem}-open.json").read_text())
    return {"seam": facts["seam_share"], "front": facts["front"]}


def animate(mesh, folder, build, heads, parts, size, weight, hard=None, faces=None):
    """Rigs a creature's mesh and gives it its clips, as rigged.* in folder. Its longest side becomes size meters.
    hard: the patches of its skin and which of them can't bend. faces: the side its face is on, as a mesh doesn't always look ahead."""
    with tempfile.TemporaryDirectory() as work:
        work = Path(work)
        def check():
            if (work / "reject.txt").exists():
                raise ValueError(f"{(work / 'reject.txt').read_text()}, so it can't be animated. Try another mesh take.")

        wings = WINGS.get(build) or next((WING_PARTS[part] for part in parts if part in WING_PARTS), None)
        if build in HALF_HUMAN:
            step("Finding its waist")
            blender("creature/waist.py", mesh, work, build, *(["wings"] if wings else []))
            check()
            mesh = work / "beast.blend"
        if build in ANYBODY:
            step("Looking at its shape")
            blender("creature/anybody.py", "read", mesh, work)
            check()
            step("Finding its bones")
            chosen = []
            if hard:
                chosen = [hard[0], work / "hard.json", ANYBODY[build]]
                chosen[1].write_text(json.dumps(hard[1]))
            run(python_of(TRELLIS / "env"), HERE / "creature/skeleton.py", work / "body.npz", work / "bones.npz", faces or "unknown", *chosen)
            step("Rigging and animating")
            blender("creature/anybody.py", "move", work, ANYBODY[build], weight)
            check()
        elif build in REPTILES or build == "naga":
            step("Straightening it out")
            blender("creature/straighten.py", mesh, work, build)
            check()
            if build != "naga":
                blender("creature/mouth.py", work, "fangs")
                check()
            step("Rigging and animating")
            blender("creature/reptile.py", work, build)
            check()
        elif build in SWIMMERS:
            step("Finding its fins")
            blender("creature/afloat.py", mesh, work, build)
            check()
            blender("creature/mouth.py", work, SWIMMERS[build])
            check()
            step("Rigging and animating")
            blender("creature/swim.py", work, build)
            check()
        elif build in BUGS or build == "arachne":
            step("Rigging and animating")
            blender("creature/insect.py", mesh, work, build)
            check()
        elif build in FLYERS:
            step("Finding its wings and legs")
            blender("creature/perch.py", mesh, work)
            check()
            blender("creature/mouth.py", work, FLYERS[build])
            check()
            step("Rigging and animating")
            blender("creature/flyer.py", work, build)
            check()
        elif build in UPRIGHT:
            step("Rigging and animating")
            blender("creature/upright.py", mesh, work, build, *(["wings"] if wings else []))
            check()
            if build in MUZZLES:
                # one without a clear mouth keeps it closed
                blender("creature/mouth.py", work / "head", MUZZLES[build])
        elif build in RUNNERS:
            step("Finding its legs and arms")
            blender("creature/stride.py", mesh, work)
            check()
            blender("creature/mouth.py", work, RUNNERS[build])
            check()
            step("Rigging and animating")
            blender("creature/runner.py", work, build)
            check()
        else:
            *shape, teeth, feet = BUILDS[build]
            strike = next((TAIL_PARTS[part] for part in parts if part in TAIL_PARTS), None)
            if strike:
                shape[2] = 0
                step("Finding its tail")
                blender("creature/sting.py", "off", mesh, work)
                check()
                mesh = work / "beast.blend"
            step("Checking the legs")
            blender("creature/prep.py", mesh, work, *(["wings"] if wings else []))
            check()
            step("Giving it its own proportions")
            blender("creature/shape.py", work, *shape)
            if teeth:
                blender("creature/mouth.py", work, teeth)
                check()
            step("Rigging")
            blender("creature/rig.py", work, feet)
            step("Animating")
            blender("creature/plant.py", work, feet)
            blender("creature/clips.py", work, feet, *([build] if build in OWN_MOVES else []), *([strike] if strike else []))
            blender("creature/neck.py", work)
            if wings:
                step("Teaching it to fly")
                blender("creature/graft.py", work, wings, feet)
                check()
            if strike:
                step("Giving it its tail back")
                blender("creature/sting.py", "on", work, strike)
        if build in HALF_HUMAN:
            step("Animating its human half")
            blender("creature/human.py", work, build)
            if wings:
                step("Teaching it to fly")
                blender("creature/soar.py", work, wings)
        if heads > 1:
            step("Growing more heads")
            blender("creature/heads.py", work, heads)
        blender("creature/bake.py", work, size)
        for file in work.glob("rigged*"):
            if file.suffix != ".npz":
                shutil.copyfile(file, folder / file.name)


def deliver(kind, out, pick, measured, cutout, settings, route):
    tris = settings["tris"]
    lod = f"lod{tris}"
    low = out / "clean" / pick / f"{pick}_{tris}"
    stats_file = low.parent / f"{pick}.json"
    stats = json.loads(stats_file.read_text())
    reconstruction = json.loads((out / "mesh" / f"{pick}.json").read_text())
    warnings = []
    if settings.get("glow") and "glow" not in stats:
        warnings.append("This mesh has no colors of its own to choose a glow from.")
    if not (out / "mesh" / f"{pick}.material.npy").exists():
        warnings.append("Missing scalar maps; used matte fallback.")
    result = {"kind": kind, "image": str(cutout), "open_edges": measured["open_edges"], "glb": f"{low}.glb",
              "preview": f"{low}-preview.png", "fbx": f"{low}.fbx", "stats": str(stats_file), "palette": stats.get("palette"),
              "delivery": {"seed": reconstruction["seed"], "pipeline": reconstruction["pipeline_type"],
                           "model": reconstruction["model"], "cutoutModel": "ZhengPeng7/BiRefNet",
                           "bakeSeconds": stats[f"{lod}_s"], "requestedTriangles": tris,
                           "triangles": stats[f"{lod}_tris"], "sourceTriangles": stats["input_tris"],
                           "sizeCm": [round(side * 100, 1) for side in stats["size_m"]],
                           "textureSize": settings["texture"], "grid": settings["low_resolution"],
                           "route": route, "recipe": 1, "refit": stats.get(f"{lod}_refit", False),
                           "pivot": settings["pivot"], "glow": stats.get("glow"), "glass": stats.get("glass", False), "warnings": warnings}}
    if settings.get("opens"):
        opened = low.with_name(f"{low.name}-open")
        facts = json.loads(opened.with_suffix(".json").read_text())
        result.update(glb=f"{opened}.glb", fbx=f"{opened}.fbx")
        result["delivery"].update(triangles=sum(facts["triangles"].values()),
                                  opens=settings["opens"] | {key: facts[key] for key in ("hinge", "inside", "grips")})
    if kind == "creature":
        rigged = low.with_name("rigged")
        made = json.loads(rigged.with_suffix(".json").read_text())
        pulled = [clip for clip, facts in made["clips"].items() if facts["stretched"] > 0.01]
        if pulled:
            warnings.append(f"The skin stretches in {', '.join(pulled)}.")
        result.update(glb=f"{rigged}.glb", fbx=f"{rigged}.fbx", preview=f"{rigged}-preview.png", clips=made["clips"])
        result["delivery"].update(triangles=made["triangles"], build=settings["build"], heads=settings["heads"], parts=settings["parts"],
                                  sizeCm=[round(side * 100, 1) for side in made["size_m"]])
        if settings.get("hard") and settings["hard"]["parts"]:
            result["delivery"]["hard"] = ", ".join(part["name"] for part in settings["hard"]["parts"])
        if settings["build"] in ANYBODY:
            result["delivery"]["weight"] = weight_of(settings)
    if kind == "character":
        if not measured["reference_detail"]:
            warnings.append("Reference alignment failed; kept baked color.")
        if measured["forearm_cm"] > 2:
            warnings.append("Forearm offset exceeds 2 cm.")
        if measured["torn"]:
            warnings.append("Its clothes or skin stretch far in the test poses.")
        if measured["stiff_hands"]:
            warnings.append(f"It can't close its {' or '.join(measured['stiff_hands'])} hand.")
        result["pose"] = {key: measured[key] for key in ("forearm_cm", "max_stretch_mm", "stretched_edges", "stiff_hands")}
        result["reference_detail"] = measured["reference_detail"]
        result["fbx"] = str(out / "rig" / f"{pick}_rigged.fbx")
        result["rig"] = str(out / "rig" / f"{pick}.json")
        poses = out / "rig" / f"{pick}-poses.png"
        if poses.exists():
            result["poses"] = str(poses)
        hands_fbx = out / "rig" / f"{pick}_hands.fbx"
        if hands_fbx.exists():
            result["hands"] = str(hands_fbx)
        rig_data = json.loads((out / "rig" / f"{pick}.json").read_text())
        if rig_data.get("textures"):
            result["textures"] = rig_data["textures"]
        assembled_glb = out / "rig" / f"{pick}_assembled.glb"
        if assembled_glb.exists():
            result["glb"] = str(assembled_glb)
        result["delivery"]["assembly"] = settings.get("assembly", "freeform")
    return result


def motion(out, body, prompt, duration, takes, seed, loop):
    scripts = HERE.parent / "motion"
    out.mkdir(parents=True, exist_ok=True)

    def fit(stem):
        run(BLENDER, "-b", "-t", 4, "--factory-startup", "--python-exit-code", 1, "--python", scripts / "fit.py", "--",
            stem, body, *["--loop"] * loop)
        result = {**json.loads(stem.with_suffix(".json").read_text()), "glb": f"{stem}.glb"}
        # One write, since print adds the line break in a second one that another take could get in between.
        relay(json.dumps(result) + "\n")

    fits = {}

    def on_line(line):
        if line.startswith("take: "):
            if line not in fits:
                fits[line] = pool.submit(fit, out / line.removeprefix("take: ").strip())
        else:
            relay(line)

    def drain_fits():
        for key, future in list(fits.items()):
            try:
                future.result()
            except Exception:
                fits.pop(key, None)

    loaded.load("kimodo")
    print("phase: generate", flush=True)
    # Takes go on Manny while the next ones are generated: that needs the CPU, not the GPU.
    with ThreadPoolExecutor(takes) as pool:
        loaded.ask("kimodo", on_line, on_retry=drain_fits, out=out, prompt=prompt, duration=duration, takes=takes, seed=seed)
        print("phase: fit", flush=True)
        step("Putting it on Manny")
    for done in fits.values():
        done.result()


def finish(out, name, result):
    (out / f"{name}.json").write_text(json.dumps(result, indent=2))
    print(json.dumps(result), flush=True)


def execute(argv):
    args = parser.parse_args(argv)
    if args.step == "images":
        images(args.kind, args.out, args.prompt, args.model, args.takes, args.seed, args.skin_of, args.over, args.marked, args.examples, args.build, args.parts, args.width, args.height)
    elif args.step == "pose":
        step("Putting its pose together")
        pose_of(args.build, args.parts, args.out)
    elif args.step == "figure":
        step("Modelling a figure to paint over")
        args.out.parent.mkdir(parents=True, exist_ok=True)
        blender("creature/figure.py", args.out, args.plan)
    elif args.step == "cutout":
        cut_out(args.image, args.out, args.skin_of)
    elif args.step == "mesh" and args.skin_of:
        build_skin(args.cutout, args.stem, args.seed, args.skin_of)
    elif args.step == "mesh" and args.paint_of:
        paint_again(args.kind, args.cutout, args.stem, args.seed, args.triangles, args.build, args.paint_of, args.head, args.image_scale)
    elif args.step == "mesh" and args.change_of:
        change_place(args.kind, args.cutout, args.stem, args.seed, args.triangles, args.build, args.change_of, args.was, args.marks, args.head,
                     args.side, args.view, args.image_scale)
    elif args.step == "mesh" and args.head_of:
        change_head(args.kind, args.cutout, args.stem, args.triangles, args.build, args.head_of, args.head, args.image_scale)
    elif args.step == "mesh" and args.heads:
        build_heads(args.kind, args.cutout, args.stem, args.seed, args.triangles, args.build, args.image_scale)
    elif args.step == "mesh":
        build_mesh(args.kind, args.cutout, args.stem, args.model, args.quality, args.seed, args.triangles, args.back, args.build)
    elif args.step == "finish":
        finish_mesh(args.kind, args.out, args.stem, args.image, args.cutout, args.size, args.triangles,
                    {"strength": args.glow, "colors": args.glow_colors} if args.glow else None, args.underside,
                    args.assembly, args.match, args.glassy,
                    {key: value for key in ("seam", "front") if (value := getattr(args, key))} if args.opens else None, args.pivot, args.build, args.heads, args.parts, args.weight, json.loads(args.hard) if args.hard else None, args.faces)
    elif args.step == "patches":
        step("Looking for what can't bend")
        print(subprocess.run([str(part) for part in (python_of(TRELLIS / "env"), HERE / "creature/patches.py", args.stem)], check=True,
                             stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, text=True).stdout, end="", flush=True)
    elif args.step == "place":
        show_place(args.cutout, args.stem, args.marks, args.picture, args.out)
    elif args.step == "touch":
        touch_up(args.kind, args.stem, args.out, args.mode, args.marks)
    elif args.step == "tentacles":
        step("Growing the arms and baking the animations")
        args.out.mkdir(parents=True, exist_ok=True)
        blender("creature/tentacles.py", args.out, args.form, args.arms, args.palette, args.detail, args.size, args.reach)
        print((args.out / "rigged.json").read_text(), flush=True)
    elif args.step == "preview":
        step("Preparing animation preview")
        blender("preview.py", args.fbx)
    elif args.step == "export":
        replay(args.kind, args.out, args.archive, args.target, args.route)
    elif args.step == "motion":
        motion(args.out, args.body, args.prompt, args.duration, args.takes, args.seed, args.loop)
    elif args.step == "load":
        loaded.load(args.model)


def serve():
    lines = queue.Queue()

    def read():
        for line in sys.stdin:
            lines.put(line)

    stop_with_stdin(read)
    while True:
        error = None
        try:
            execute(json.loads(lines.get()))
        except (Exception, SystemExit) as problem:
            error = str(problem)
        print(json.dumps({"end": error}), flush=True)


parser = argparse.ArgumentParser()
sub = parser.add_subparsers(dest="step", required=True)
p = sub.add_parser("images")
p.add_argument("kind", choices=(*KINDS, "image"))
p.add_argument("out", type=Path)
p.add_argument("prompt")
p.add_argument("--model", choices=IMAGE_PY, default="flux2")
p.add_argument("--takes", type=int, default=4)
p.add_argument("--seed", type=int, default=0)
p.add_argument("--width", type=int, default=1024)
p.add_argument("--height", type=int, default=1024)
p.add_argument("--skin-of", type=Path)
p.add_argument("--marked", type=Path, help="the --over picture with the part to change tinted: only that part is drawn, up close")
p.add_argument("--examples", type=Path, nargs="+", default=[], help="pictures that show the look")
p.add_argument("--over", type=Path, help="a picture to change as the prompt says")
p.add_argument("--build", choices=(*ANYBODY, *BUILDS, *REPTILES, *SWIMMERS, *BUGS, *FLYERS, *RUNNERS, *HALF_HUMAN[1:]))
p.add_argument("--parts", nargs="+", choices=PARTS, default=[], help="parts of other animals that a creature has")
p = sub.add_parser("pose")
p.add_argument("out", type=Path)
p.add_argument("--build", choices=BUILDS, required=True)
p.add_argument("--parts", nargs="+", choices=PARTS, required=True)
p = sub.add_parser("figure")
p.add_argument("out", type=Path)
p.add_argument("plan", help="JSON, the tubes and boxes it is made of, as in creature/figure.py")
p = sub.add_parser("cutout")
p.add_argument("image", type=Path)
p.add_argument("out", type=Path)
p.add_argument("--skin-of", type=Path)
p = sub.add_parser("mesh")
p.add_argument("kind", choices=KINDS)
p.add_argument("cutout", type=Path)
p.add_argument("stem", type=Path)
p.add_argument("--model", choices=MESH_MODELS, default="trellis2")
p.add_argument("--quality", choices=QUALITIES, default="standard")
p.add_argument("--seed", type=int, required=True)
p.add_argument("--triangles", type=int)
p.add_argument("--back", type=Path)
p.add_argument("--build", choices=("character", *HALF_HUMAN), help="what has a human half")
p.add_argument("--heads", action="store_true", help="builds only the head, several times, for the mesh that is at the stem already")
p.add_argument("--head-of", type=Path, help="an earlier mesh with --heads: this one gets the same body")
p.add_argument("--head", type=int, help="with --head-of, --change-of or --paint-of, which of the heads built for it to put on, from 0")
p.add_argument("--paint-of", type=Path, help="an earlier mesh: this one gets the same shape in new colors")
p.add_argument("--change-of", type=Path, help="an earlier TRELLIS.2 mesh in standard quality: only what --marks says is made from the cutout")
p.add_argument("--was", type=Path, help="with --change-of, the cutout it was built from")
p.add_argument("--marks", help="with --change-of, JSON, a list of [x, y, z, radius] in the coordinates of its .glb")
p.add_argument("--side", type=Path, help="with --change-of, the changed cutout when it was drawn from another side than the picture")
p.add_argument("--view", help="with --side, the camera that place told")
p.add_argument("--image-scale", type=float, default=1., help="how much a border shrunk the picture around its middle")
p.add_argument("--skin-of", type=Path)
p = sub.add_parser("finish")
p.add_argument("kind", choices=KINDS)
p.add_argument("out", type=Path)
p.add_argument("stem", type=Path)
p.add_argument("image", type=Path)
p.add_argument("cutout", type=Path)
p.add_argument("--size", type=float)
p.add_argument("--triangles", type=int)
p.add_argument("--glow", type=float)
p.add_argument("--glow-colors", nargs="+")
p.add_argument("--underside", help="what it looks like from below, to paint it")
p.add_argument("--match", action="store_true", help="give the mesh the colors of the cutout")
p.add_argument("--glassy", action="store_true", help="what the mesh model took for metal is smooth glass")
p.add_argument("--opens", action="store_true", help="it is a closed chest: cut off its lid and give it an inside")
p.add_argument("--seam", type=float, help="where the lid begins, as a share of the height, found by looking unless given")
p.add_argument("--front", choices=["-x", "x", "-y", "y"], help="the side with the lock, found by looking unless given")
p.add_argument("--pivot", choices=["stands", "hangs", "wall", "door", "lid"], default="stands", help="how the prop is used, which decides its origin")
p.add_argument("--assembly", choices=HUMAN_ASSEMBLIES, default="freeform")
p.add_argument("--build", choices=(*ANYBODY, *BUILDS, *REPTILES, *SWIMMERS, *BUGS, *FLYERS, *RUNNERS, *HALF_HUMAN[1:]), help="the animal a creature is built like")
p.add_argument("--heads", type=int, choices=(1, 2, 3, 5), default=1, help="how many heads a creature gets, copied from its own")
p.add_argument("--parts", nargs="+", choices=PARTS, default=[], help="parts of other animals that a creature has")
p.add_argument("--weight", choices=("auto", "light", "normal", "heavy"), default="auto", help="how heavy a creature of any shape moves, by its size unless given")
p.add_argument("--faces", choices=["front", "left", "right", "back"], help="the side on which a creature of any shape has its face, found by looking unless given")
p.add_argument("--hard", help="JSON, the parts of a creature of any shape that can't bend, its head, and what has metal or is wet or polished: {parts: [{name, patches, hingedOn}], skull: [patch], metal: [patch], shiny: [patch]}, with the numbers that patches gave them")
p = sub.add_parser("patches")
p.add_argument("stem", type=Path)
p = sub.add_parser("place", help="tints the marked places of a mesh in the picture it was built from")
p.add_argument("cutout", type=Path)
p.add_argument("stem", type=Path)
p.add_argument("marks", help="as for touch")
p.add_argument("picture", type=Path)
p.add_argument("out", type=Path)
p = sub.add_parser("touch")
p.add_argument("kind", choices=KINDS)
p.add_argument("stem", type=Path)
p.add_argument("out", type=Path)
p.add_argument("mode", choices=["remove", "smooth"])
p.add_argument("marks", help="JSON, a list of [x, y, z, radius] in the coordinates of the mesh's .glb")
p = sub.add_parser("tentacles")
p.add_argument("out", type=Path)
p.add_argument("form", choices=["octopus", "eldritch", "ground", "ceiling", "jellyfish", "tail"])
p.add_argument("arms", type=int, choices=range(1, 11))
p.add_argument("palette", choices=["coral", "abyss", "reef"])
p.add_argument("detail", choices=["cups", "barbs", "smooth"])
p.add_argument("size", type=float)
p.add_argument("reach", type=float)
p = sub.add_parser("motion")
p.add_argument("out", type=Path)
p.add_argument("body", type=Path)
p.add_argument("--prompt", required=True)
p.add_argument("--duration", type=int, default=4)
p.add_argument("--takes", type=int, default=3)
p.add_argument("--seed", type=int, required=True)
p.add_argument("--loop", action="store_true", help="keep the part that repeats, and make it repeat without a jump")
p = sub.add_parser("load")
p.add_argument("model", choices=[*MESH_MODELS, *IMAGE_PY, "kimodo"])
sub.add_parser("serve")
p = sub.add_parser('preview')
p.add_argument('fbx', type=Path)
p = sub.add_parser('export')
p.add_argument('kind', choices=KINDS)
p.add_argument('out', type=Path)
p.add_argument('archive', type=Path)
p.add_argument('target', type=int)
p.add_argument('route', choices=['grid', 'direct'])
if sys.argv[1:] == ["serve"]:
    serve()
else:
    execute(sys.argv[1:])
