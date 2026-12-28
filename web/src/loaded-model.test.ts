import { expect, test } from "vite-plus/test";
import type { LoadedState, MeshSnapshot } from "@/api";
import { localModels, startNote } from "@/loaded-model";

const state = (loaded: Partial<LoadedState>) =>
  ({
    models: {
      image: [
        { id: "openai", label: "OpenAI", on: true },
        { id: "flux2", label: "FLUX.2 klein", on: false },
      ],
      mesh: [{ id: "trellis2", label: "TRELLIS.2", on: true, vram: 18 }],
      motion: [{ id: "kimodo", label: "Kimodo", on: true, vram: 6 }],
    },
    loaded: {
      working: false,
      grouped: true,
      order: [],
      loadSeconds: { kimodo: 124 },
      sound: true,
      ...loaded,
    },
  }) as unknown as MeshSnapshot;
const kimodo = { id: "kimodo", state: "ready" } as const;

test("generate.loaded: only models that run here and are on can be loaded, with approximate video memory", () => {
  expect(localModels(state({})).map(({ id, vram }) => [id, vram])).toEqual([
    ["trellis2", 18],
    ["kimodo", 6],
    ["audio", 9],
  ]);
});

test("generate.loaded-note: a form says what its job waits for", () => {
  const note = (loaded: Partial<LoadedState>) => startNote(state(loaded), "kimodo");
  expect(note({})).toBe("First loads Kimodo, about 2m 04s.");
  expect(note({ model: kimodo })).toBe("Kimodo is loaded, so this starts right away.");
  expect(note({ model: { ...kimodo, state: "loading" } })).toBe("Starts once Kimodo is loaded.");
  expect(note({ model: kimodo, working: true })).toMatch(/^Runs with the other Kimodo jobs/);
  const order = [{ id: "a", model: "audio", loads: true, steps: [], later: [] }];
  const busy = { model: kimodo, working: true, grouped: false, order };
  expect(note(busy)).toBe("Waits its turn, then loads Kimodo, about 2m 04s.");
  expect(note({ ...busy, grouped: true })).toMatch(/^Runs with the other Kimodo jobs/);
});
