import { Vector3 } from "three";
import { expect, test } from "vite-plus/test";
import { behaviors } from "@/interactives/behaviors";
import catalog from "@/interactives/fixtures/catalog.json";
import samples from "@/interactives/fixtures/snare.csv?raw";
import { defaultValues, type Interactive } from "@/interactives/settings";
import example from "@/interactives/snare.json";
import { makeSnare } from "@/interactives/tentacle-snare";
import { CUBE } from "@/interactives/unreal";

const thing = catalog.assets.find((asset) => asset.name === "BP_TentacleSnare")!.metadata
  .interactive as unknown as Interactive;
const settings = defaultValues(thing);

test("preview.snare: the built-in example uses the exported Blueprint settings without a scan", () => {
  expect(example).toEqual(thing);
});

// Supplydrop.Tentacles.Interactive with -RecordSnare, sampled at 60 Hz every 12 frames.
// The recording disables the world-time wave and probing to make each cue repeatable.
test("preview.snare: phase, shoulder, middle and tip match all four recorded Unreal attacks", () => {
  const rows = samples.trim().split("\n");
  const attack = thing.settings.find((setting) => setting.name === "Attack");
  if (attack?.type !== "choice") throw new Error("Missing attack choices");
  expect(attack.options.map((option) => option.value)).toEqual(["Grab", "Spike", "Axe", "Barbs"]);
  for (const { value: Attack } of attack.options) {
    const snare = makeSnare({ ...settings, Attack, Delay: 0, Curiosity: 0 }, 0);
    snare.act();
    for (let i = 12; i <= 192; i += 12) {
      for (let tick = 0; tick < 12; tick++) snare.step(1 / 60, null);
      const [action, frame, phase, ...recorded] = rows.shift()!.split(",");
      expect([action, frame, phase]).toEqual([
        `ETentacleSnap::${Attack}`,
        String(i),
        `ETentaclePhase::${snare.phase()}`,
      ]);
      [36, 72, 144].forEach((index, part) => {
        const at = snare.arm.skeleton.bones[index]
          .getWorldPosition(new Vector3())
          .multiplyScalar(100);
        const measured = new Vector3(...recorded.slice(3 * part, 3 * part + 3).map(Number));
        expect(at.distanceTo(measured), `${Attack} frame ${i} joint ${index}`).toBeLessThan(0.2);
      });
    }
  }
});

test("preview.snare: tracks between attacks, keeps a moving grip and ignores a second cue", () => {
  const snare = behaviors[thing.type].make(
    thing,
    { ...settings, Delay: 0.5, SnapTurns: 3 },
    () => CUBE,
  );
  const person = { at: new Vector3(400, 0, 0), radius: 34, height: 180, velocity: new Vector3() };
  const step = (frames: number) => {
    for (let i = 0; i < frames; i++) snare.step(1 / 60, person);
    return snare.phase!();
  };
  expect(step(27)).toBe("Tracking");
  expect(step(8)).toBe("Wrapping");
  expect(step(40)).toBe("Holding");
  const tip = () => snare.arm!.skeleton.bones.at(-1)!.getWorldPosition(new Vector3());
  const from = tip();
  person.at.y = 100;
  snare.act(new Vector3());
  expect(step(1)).toBe("Holding");
  expect(
    tip()
      .sub(from)
      .distanceTo(new Vector3(0, 0, 1)),
  ).toBeLessThan(0.001);
  expect(step(80)).toBe("Recovering");
  expect(step(64)).toBe("Tracking");
  expect(step(28)).toBe("Wrapping");
});

test("preview.snare: manual mode waits, and both blade shapes use the chosen morph", () => {
  for (const Attack of ["Axe", "Barbs", "Spike"]) {
    const snare = makeSnare({ ...settings, Attack, Delay: 0, SpikeFlare: 0.3 });
    for (let frame = 0; frame < 250; frame++) snare.step(1 / 60, null);
    expect(snare.phase()).toBe("Tracking");
    snare.act();
    for (let frame = 0; frame < 60; frame++) snare.step(1 / 60, null);
    expect(snare.phase()).toBe("Striking");
    expect(snare.arm.morphTargetInfluences).toEqual(
      Attack === "Axe" ? [1, 0] : Attack === "Barbs" ? [0, 1] : [0.7, 0.3],
    );
  }
});

test("preview.snare: tuning the flare keeps the thrust, changing attacks starts from tracking", () => {
  const values = { ...settings, Attack: "Spike", Delay: 0 };
  const snare = makeSnare(values);
  snare.act();
  for (let i = 0; i < 54; i++) snare.step(1 / 60, null);
  const adjusted = makeSnare({ ...values, ...snare.resume(), SpikeFlare: 1 });
  expect(adjusted.phase()).toBe("Striking");
  expect(adjusted.arm.morphTargetInfluences).toEqual([0, 1]);
  const blade = makeSnare({ ...values, ...adjusted.resume(), Attack: "Barbs" });
  expect(blade.phase()).toBe("Tracking");
});
