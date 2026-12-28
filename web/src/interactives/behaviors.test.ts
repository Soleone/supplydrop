import { travelBounds } from "@/viewers/InteractiveStage";
import { applyMotion, clearFrame, motionGuide, motionKind } from "./motion";
import { startTuning, tune } from "./tuning";
import type { Values } from "./settings";
import { snapPart } from "./moving-part";
import { Box3, Vector3 } from "three";
import { expect, test } from "vite-plus/test";
import { behaviors } from "@/interactives/behaviors";
import catalog from "@/interactives/fixtures/catalog.json";
import recorded from "@/interactives/fixtures/recordings.json";
import {
  changedValues,
  defaultValues,
  type Interactive,
  inUse,
  incompatibleSettings,
  inputNumber,
  placedSettings,
  presetEdits,
  saveDestination,
  type Value,
} from "@/interactives/settings";
import { CUBE } from "@/interactives/unreal";

const things = catalog.assets.flatMap(({ metadata }) =>
  "interactive" in metadata ? [metadata.interactive as unknown as Interactive] : [],
);
const named = (name: string) => things.find((thing) => thing.name === name)!;

// Unreal's components by the setting that fills them. A kit's setting has the preset's name in it.
const slotOf: Record<string, string> = {
  TimberMesh: "PlankMesh",
  Pieces: "Piece",
  Attachments: "AttachmentMesh",
  Segments: "SegmentMesh",
  Platform: "PlatformMesh",
  FloorPlate: "PlateMesh",
  Posts: "PostMesh",
  BottomLever: "HandleMesh",
  TopLever: "HandleMesh",
  Bars: "BarMesh",
  Leaf: "LeafMesh",
  Lever: "HandleMesh",
  Links: "ChainMesh",
  Planks: "PlankMesh",
  Rod: "RodMesh",
};

// The recording says end_height_offset and tied where the class says EndHeightOffset and bTied.
const plain = (name: string) => name.replaceAll("_", "").toLowerCase();

test("preview.interactive-moves: each supported Blueprint has a named, nonempty Unreal recording", () => {
  // The snare has its own sampled joints in snare.csv.
  const names = new Set<string>();
  for (const recording of recorded.recordings) {
    expect(recording.name.trim()).not.toBe("");
    expect(names.has(recording.name), recording.name).toBe(false);
    names.add(recording.name);
    expect(recording.frames.length, recording.name).toBeGreaterThan(0);
  }
  for (const thing of things) {
    if (!behaviors[thing.type] || thing.type === "TentacleSnare") continue;
    expect(
      recorded.recordings.some((r) => r.blueprint === thing.name),
      thing.name,
    ).toBe(true);
  }
});

test.each(recorded.recordings.map((recording) => [recording.name, recording] as const))(
  "preview.interactive-moves: %s, as Unreal does",
  (_name, recording) => {
    const thing = named(recording.blueprint);
    const values = defaultValues(thing);
    for (const [name, value] of Object.entries(recording.settings)) {
      const path = Object.keys(values).find((own) =>
        [plain(name), `b${plain(name)}`].includes(own.toLowerCase()),
      );
      expect(path, name).toBeDefined();
      values[path!] = value as Value;
    }
    const bounds = (slot: string) => {
      const mesh = String(values[slot]);
      const box = (recorded.bounds as Record<string, number[]>)[mesh.split(".").at(-1)!];
      return box ? new Box3(new Vector3(...box), new Vector3(...box.slice(3))) : CUBE;
    };
    const behavior = behaviors[thing.type].make(thing, values, bounds);
    if (recording.frames.length > 1) behavior.act(new Vector3(180, 60, 0));

    recording.frames.forEach((frame, index) => {
      if (index) for (let i = 0; i < recording.every; i++) behavior.step(recording.seconds, null);
      const parts = behavior.parts();
      const slots = Object.groupBy(
        Object.entries(frame) as [string, number[][]][],
        ([component]) => slotOf[component] ?? component,
      );
      for (const [component, together] of Object.entries(slots)) {
        const slot = component;
        const expected = together!.flatMap(([, places]) => places);
        const [, places] = Object.entries(parts).find(
          ([name]) => name === slot || name.endsWith(`.${slot}`),
        )!;
        expect(places.length, component).toBe(expected.length);
        expected.forEach(([x, y, z, qx, qy, qz, qw, ...scale], i) => {
          const where = `${component} ${i} in frame ${index}`;
          const { at, turn, scale: size } = places[i];
          expect(at.distanceTo(new Vector3(x, y, z)), where).toBeLessThan(0.2);
          // A quaternion and its negative are the same turn.
          expect(
            Math.abs(turn.x * qx + turn.y * qy + turn.z * qz + turn.w * qw),
            where,
          ).toBeGreaterThan(0.9999);
          expect(size.distanceTo(new Vector3(...scale)), where).toBeLessThan(0.01);
        });
      }
    });
  },
);

test("preview.interactive-settings: a setting that depends on a switch is in use only then", () => {
  const strand = named("BP_HangingStrand");
  const end = placedSettings(strand.settings).find(({ path }) => path === "End")!;
  const load = placedSettings(strand.settings).find(({ path }) => path === "LoadMesh")!;
  const values = defaultValues(strand);
  expect([inUse(end, values), inUse(load, values)]).toEqual([false, true]);
  values.bTied = true;
  expect([inUse(end, values), inUse(load, values)]).toEqual([true, false]);
  expect(changedValues(strand, values)).toEqual({ bTied: true });
});

test("preview.interactive-save: preset changes disclose which game kit is affected", () => {
  const strand = named("BP_HangingStrand");
  const changed = { "Kit.chain.Spacing": 35, "Kit.chain.Twist": 10 };
  const copy = [{ name: "Kit", presets: ["chain"], sharedKit: null }];
  expect(presetEdits(strand, changed, true)).toEqual(copy);
  const game = {
    ...strand,
    settings: strand.settings.map((setting) =>
      setting.type === "presets" ? { ...setting, value: "/Game/DA_Ropes.DA_Ropes" } : setting,
    ),
  };
  expect(presetEdits(game, changed, true)).toEqual([
    { name: "Kit", presets: ["chain"], sharedKit: "DA_Ropes" },
  ]);
  expect(presetEdits(game, changed, false)).toEqual(copy);
  expect(presetEdits(game, { Seed: 7 }, true)).toEqual([]);
});

test("preview.interactive-target: choose a game deliberately when the active project cannot receive the variant", () => {
  const games = ["Demo", "World"];
  expect(saveDestination(games, "World", "")).toBe("World");
  expect(saveDestination(games, "World", "Demo")).toBe("Demo");
  expect(saveDestination(games, "", "")).toBe("");
  expect(saveDestination(["Demo"], "World", "")).toBe("");
  expect(saveDestination(["Demo"], "Demo", "World")).toBe("");
  expect(saveDestination(["World"], "", "")).toBe("World");
});

test("preview.interactive-settings: typed counts are whole and hard limits apply independently of sliders", () => {
  const count = named("BP_CrumbleFloor").settings.find((s) => s.name === "PlankCount")!;
  expect(inputNumber(4.6, count)).toBe(5);
  expect(inputNumber(0, count)).toBe(1);
  expect(inputNumber(30, count)).toBe(12);
  const span = named("BP_HangingBridge").settings.find((s) => s.name === "Span")!;
  expect(inputNumber(1100.5, span)).toBe(1100.5);
  expect(inputNumber(-2.5)).toBe(-2.5);
});

test("preview.interactive-note: old settings must still fit before replay replaces the draft", () => {
  const bridge = named("BP_HangingBridge");
  expect(incompatibleSettings(bridge, { Span: 1500 })).toEqual([]);
  expect(incompatibleSettings(bridge, { Span: "1500", Retired: 1 })).toEqual(["Span", "Retired"]);
  expect(incompatibleSettings(bridge, { Span: -1 })).toEqual(["Span"]);
  expect(incompatibleSettings(named("BP_CrumbleFloor"), { PlankCount: 3.25 })).toEqual([
    "PlankCount",
  ]);
  for (const thing of things) {
    expect(incompatibleSettings(thing, defaultValues(thing)), thing.name).toEqual([]);
  }
});

test("preview.interactive-align: snap a scaled lid to the rim, then swing around its back edge", () => {
  const chest = named("BP_Chest");
  const frame = new Box3(new Vector3(-30, -50, 0), new Vector3(30, 50, 40));
  const lid = new Box3(new Vector3(-15, -50, -5), new Vector3(15, 50, 5));
  const settings = snapPart(
    { ...defaultValues(chest), "Part.RelativeScale3D": [2, 1, 1] },
    frame,
    lid,
    true,
  );
  expect(settings["Part.RelativeLocation"]).toEqual([0, 0, 45]);
  expect(settings["Motion.Pivot"]).toEqual([-30, 0, -5]);
  const motion = behaviors.MovingPart.make(chest, settings, () => lid);
  motion.act(new Vector3());
  motion.step(5, null);
  const [part] = motion.parts().Part;
  const hinge = lid.min.clone().multiply(part.scale).applyQuaternion(part.turn).add(part.at);
  expect(hinge.distanceTo(new Vector3(-30, -50, 40))).toBeLessThan(0.001);
});

test("preview.interactive-align: center a rotated door by its bounds and keep its hinge on the side", () => {
  const door = named("BP_Door");
  const values = {
    ...defaultValues(door),
    "Part.RelativeRotation": [0, 0, 90] as [number, number, number],
  };
  const panel = new Box3(new Vector3(0, -2, 0), new Vector3(100, 2, 200));
  const aligned = snapPart(values, CUBE, panel, false);
  const [part] = behaviors.MovingPart.make(door, aligned, () => panel).parts().Part;
  expect(
    panel.getCenter(new Vector3()).applyQuaternion(part.turn).add(part.at).length(),
  ).toBeLessThan(0.001);
  expect((aligned["Motion.Pivot"] as number[])[1]).toBeCloseTo(0);
});

test("preview.interactive-presets: travel uses transformed dimensions and undo restores a custom motion", () => {
  const thing = named("BP_Door");
  const own = defaultValues(thing);
  const bounds = new Box3(new Vector3(0, 0, 0), new Vector3(10, 80, 200));
  const current = {
    ...own,
    "Part.RelativeScale3D": [1, 1.5, 1],
    "Motion.Moves": [5, 0, 0],
    "Motion.Pivot": [3, 4, 5],
  } as Values;
  const slide = applyMotion(current, own, "Slide", bounds);
  expect(motionKind(current)).toBe("Custom");
  expect(slide["Motion.Moves"]).toEqual([0, 125, 0]);
  expect(slide["Motion.Turns"]).toEqual([0, 0, 0]);
  expect(slide["Motion.Pivot"]).toEqual([3, 4, 5]);
  expect(applyMotion(slide, own, "Lift", bounds)["Motion.Moves"]).toEqual([0, 0, 205]);
  expect(applyMotion(slide, own, "Swing", bounds)["Motion.Turns"]).toEqual([0, 0, 100]);
  expect(tune(tune({ ...startTuning(thing), current }, { apply: slide }), "undo").current).toEqual(
    current,
  );
});

test("preview.interactive-guide: the swept bounds include the full arc, even when both endpoints are flat", () => {
  const door = defaultValues(named("BP_Door"));
  const bounds = new Box3(new Vector3(), new Vector3(1, 100, 210));
  const { travel, path } = motionGuide({ ...door, "Motion.Turns": [0, 0, 180] }, bounds);
  expect(travel.min.x).toBeCloseTo(-100);
  expect(travel.max.z).toBe(210);
  expect(path.at(-1)!.y).toBeCloseTo(-150);
  const slide = motionGuide(applyMotion(door, door, "Slide", bounds), bounds);
  expect(slide.path.at(-1)!.y - slide.path[0].y).toBeCloseTo(105);
});

test("preview.interactive-align: a sliding panel can clear the jamb without changing hinge or height", () => {
  const door = defaultValues(named("BP_Door"));
  const frame = new Box3(new Vector3(-10, -60, 0), new Vector3(10, 60, 230));
  const panel = new Box3(new Vector3(-4, 0, 0), new Vector3(4, 100, 210));
  const slide = applyMotion(door, door, "Slide", panel);
  const aligned = clearFrame(slide, frame, panel);
  expect(aligned["Part.RelativeLocation"]).toEqual([15, -50, 0]);
  expect(aligned["Motion.Pivot"]).toEqual(door["Motion.Pivot"]);
  expect(clearFrame(aligned, frame, panel)).toEqual(aligned);
});

test("preview.interactive-guide: camera bounds cover a lowered bridge and both stops of an offset elevator", () => {
  const gate = travelBounds("CounterweightGate", defaultValues(named("BP_Drawbridge")))!;
  expect(gate.max.x).toBeGreaterThanOrEqual(2.8);
  const lift = travelBounds("Elevator", {
    ...defaultValues(named("BP_Elevator")),
    TopOffset: [-300, 100, 600],
  })!;
  expect(lift.containsPoint(new Vector3(-3, 6, 1))).toBe(true);
  expect(lift.containsPoint(new Vector3())).toBe(true);
});
