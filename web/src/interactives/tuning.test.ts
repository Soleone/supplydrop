import { expect, test } from "vite-plus/test";
import { startTuning, tune } from "./tuning";
import { type Interactive } from "./settings";
import catalog from "./fixtures/catalog.json";

const bridge = catalog.assets.find(({ name }) => name === "BP_HangingBridge")!.metadata
  .interactive as unknown as Interactive;

test("preview.interactive-undo: a drag is one step, reset and note replay are reversible", () => {
  const original = startTuning(bridge);
  const values = { ...original.current, Span: 1600 };
  const midway = tune(original, { preview: { ...values, Span: 1400 } });
  expect(midway.preview?.Span).toBe(1400);
  const drag = tune(tune(midway, { preview: values }), { apply: values });
  expect(tune(drag, "undo").current).toEqual(original.current);
  const reset = tune(drag, { apply: original.current });
  expect(tune(reset, "undo").current).toEqual(values);
  expect(tune(tune(reset, "undo"), "redo").current).toEqual(original.current);
  const note = tune(drag, { apply: { ...original.current, Span: 2000, DeckWidth: 400 } });
  expect(tune(note, "undo").current).toEqual(values);
});

test("preview.interactive-undo: only an actual edit replaces redo", () => {
  const original = startTuning(bridge);
  const first = { ...original.current, Span: 1600 };
  const back = tune(tune(original, { apply: first }), "undo");
  const unchanged = tune(tune(back, { preview: first }), { apply: original.current });
  expect(tune(unchanged, "redo").current).toEqual(first);
  const next = tune(back, { apply: { ...original.current, Span: 1800 } });
  expect(tune(next, "redo").current.Span).toBe(1800);
});
