import { type Interactive } from "@soleone/interactives";
import { expect, test, vi } from "vite-plus/test";
import { draftKey, keepDraft, startTuning, tune } from "./tuning";
import catalog from "@soleone/interactives/catalog.json";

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

test("preview.interactive-draft: a draft survives unrelated saves until reset or the Blueprint changes", () => {
  const store = new Map<string, string>();
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => store.get(key),
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
  });
  try {
    const asset = { pack: "Interactives", path: bridge.path, metadata: { exportedAt: "first" } };
    const key = draftKey(asset, "World");
    const original = startTuning(bridge).current;
    keepDraft(key, bridge, { ...original, Span: 1780 });
    expect(startTuning(bridge, key).current.Span).toBe(1780);
    expect(startTuning(bridge, draftKey(asset, "Other")).current).toEqual(original);
    const refreshed = { ...asset, metadata: { exportedAt: "later" } };
    expect(startTuning(bridge, draftKey(refreshed, "World")).current.Span).toBe(1780);
    const edited = structuredClone(bridge);
    const span = edited.settings.find((setting) => setting.name === "Span");
    if (span?.type !== "number") throw new Error("Missing bridge span");
    span.value = 2000;
    expect(startTuning(edited, key).current.Span).toBe(2000);
    keepDraft(key, bridge, original);
    expect(startTuning(bridge, key).current).toEqual(original);
    expect(store.size).toBe(0);
  } finally {
    vi.unstubAllGlobals();
  }
});
