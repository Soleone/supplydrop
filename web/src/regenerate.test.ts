import { expect, test } from "vite-plus/test";
import { regenerateOutcome, stepsFor } from "@/regenerate";

const done = { state: "done", error: null } as const;
const none = { state: "none", error: null } as const;
const mesh = { steps: { render: done, label: done, listen: none } };
const sound = { steps: { render: none, label: none, listen: done } };

test("browse.regenerate: only runs the steps that apply to what is selected", () => {
  expect(stepsFor(["preview"], [mesh, sound])).toEqual(["render"]);
  expect(stepsFor(["preview"], [sound])).toEqual([]);
  expect(stepsFor(["description"], [mesh])).toEqual(["label"]);
  expect(stepsFor(["preview", "description"], [mesh, sound])).toEqual([
    "render",
    "label",
    "listen",
  ]);
});

test("browse.regenerate: says what failed or was left", () => {
  const regenerating = { assets: 3, done: 3, failed: 0, left: 0 };
  expect(regenerateOutcome({ state: "done", regenerating })).toBe("Regenerated");
  expect(
    regenerateOutcome({ state: "done", regenerating: { assets: 3, done: 1, failed: 1, left: 1 } }),
  ).toBe("Regenerated, but 1 failed, 1 left for the next import. The import log says why");
  expect(regenerateOutcome({ state: "failed", error: "Busy", regenerating })).toBe(
    "Could not regenerate: Busy",
  );
});
