import { type Values, defaultValues, type Interactive } from "@soleone/interactives";
import { travelBounds } from "@/viewers/InteractiveStage";
import { applyMotion, clearFrame, motionGuide, motionKind } from "./motion";
import { startTuning, tune } from "./tuning";
import { Box3, Vector3 } from "three";
import { expect, test } from "vite-plus/test";
import catalog from "@soleone/interactives/catalog.json";
import {
  incompatibleSettings,
  inputNumber,
  presetEdits,
  saveDestination,
} from "@/interactives/settings";

const things = catalog.assets.flatMap(({ metadata }) =>
  "interactive" in metadata ? [metadata.interactive as unknown as Interactive] : [],
);
const named = (name: string) => things.find((thing) => thing.name === name)!;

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
