import { expect, test, vi } from "vite-plus/test";
import {
  type Draft,
  type DraftTake,
  type MeshJob,
  type MeshSnapshot,
  metahumanPreviewUrl,
} from "@/api";
import { localModels } from "@/loaded-model";
import {
  chosenModel,
  draftFailed,
  draftMatches,
  draftState,
  draftStatus,
  nextStep,
  nextWaiting,
  reachedStep,
  takeBefore,
  usualSeconds,
} from "@/mesh-jobs";
import { subscribeMeshChanges } from "@/server-events";

const draft = (change: Partial<Draft> = {}): Draft => ({
  id: "a",
  kind: "prop",
  prompt: "An urn",
  style: "Dark fantasy",
  createdAt: 0,
  settings: {
    imageModel: "openai",
    takes: 2,
    meshModel: "trellis2",
    quality: "standard",
    triangles: 5000,
  },
  takes: { image: [], cutout: [], mesh: [], finish: [] },
  pick: { image: "1", cutout: null, mesh: null, finish: null },
  saved: [],
  ...change,
});

test("generate.assets: an asset waits for the user unless a step runs or this version is in the pack", () => {
  const done = { image: "1", cutout: "2", mesh: "3", finish: "4" };
  const job = { draft: "a", state: "running" } as MeshJob;
  expect(draftState(draft(), [])).toBe("waiting");
  expect(draftState(draft(), [job])).toBe("working");
  const saved = [{ pack: "Props", path: "urn_1.glb", take: "4" }];
  expect(draftState(draft({ pick: done, saved }), [])).toBe("saved");
  expect(draftState(draft({ pick: { ...done, finish: "5" }, saved }), [])).toBe("waiting");
  expect([reachedStep(draft()), nextStep(draft())]).toEqual(["image", "cutout"]);
});

test("generate.llm: an asset of a language model has one step", () => {
  const settings = { ...draft().settings, llm: "claude:claude-opus-5-6:medium" };
  const open = draft({ settings, pick: { image: null, cutout: null, mesh: null, finish: null } });
  expect([reachedStep(open), nextStep(open)]).toEqual(["finish", "finish"]);
  expect(draftStatus(open, "waiting")).toBe("Not built yet");
  const built = draft({ settings, pick: { ...open.pick, finish: "4" } });
  expect(nextStep(built)).toBeUndefined();
  expect(draftStatus(built, "waiting")).toBe("Ready to save");
});

test("generate.image: an image draft only has a picture step and tracks saved state on its picked picture", () => {
  const open = draft({
    kind: "image",
    settings: { ...draft().settings, aspect: "portrait" },
    pick: { image: null, cutout: null, mesh: null, finish: null },
  });
  expect([reachedStep(open), nextStep(open)]).toEqual(["image", "image"]);
  expect(draftStatus(open, "waiting")).toBe("Not drawn yet");
  const drawn = draft({
    kind: "image",
    pick: { image: "1", cutout: null, mesh: null, finish: null },
  });
  expect([reachedStep(drawn), nextStep(drawn)]).toEqual(["image", undefined]);
  expect(draftState(drawn, [])).toBe("waiting");
  expect(draftStatus(drawn, "waiting")).toBe("Ready to save");
  const saved = draft({
    ...drawn,
    saved: [{ pack: "Images", path: "poster_1.png", take: "1" }],
  });
  expect(draftState(saved, [])).toBe("saved");
  expect(draftState({ ...saved, pick: { ...saved.pick, image: "2" } }, [])).toBe("waiting");
});

test("generate.spot: a changed mesh is compared with the one before, and a game mesh with the newest made from that", () => {
  const cut = { id: "c", from: "1" };
  const mesh = [
    { id: "old", from: "c" },
    { id: "new", from: "c2", before: "old" },
  ];
  const finish = [
    { id: "f1", from: "old" },
    { id: "f2", from: "old" },
    { id: "f3", from: "new" },
  ];
  const changed = draft({ takes: { image: [], cutout: [cut], mesh, finish } });
  const before = [cut, ...mesh, ...finish].map((take) => takeBefore(changed, take)?.id);
  expect(before).toEqual([undefined, undefined, "old", undefined, undefined, "f2"]);
});

test("generate.time: the estimate is the middle time of takes by the same model and quality", () => {
  const take = (seconds: number, change: Partial<DraftTake> = {}): DraftTake => ({
    id: String(seconds),
    model: "trellis2",
    quality: "standard",
    seconds,
    ...change,
  });
  const mesh = [
    take(90),
    take(1, { before: "90" }),
    take(20),
    take(70),
    take(600, { model: "pixal3d" }),
    take(5, { quality: "draft" }),
  ];
  const drafts = [draft({ takes: { image: [], cutout: [], mesh, finish: [] } })];
  expect(usualSeconds(drafts, "mesh", { model: "trellis2", quality: "standard" })).toBe(70);
  expect(usualSeconds([], "mesh", { model: "trellis2", quality: "standard" })).toBeUndefined();
});

test("generate.human-assembly: character drafts carry freeform or metahuman-garment assembly", () => {
  const char = draft({
    kind: "character",
    settings: {
      imageModel: "openai",
      takes: 2,
      meshModel: "trellis2",
      quality: "standard",
      triangles: 30000,
      assembly: "metahuman-garment",
    },
    takes: {
      image: [],
      cutout: [],
      mesh: [],
      finish: [{ id: "f1", assembly: "metahuman-garment" }],
    },
    pick: { image: "1", cutout: "2", mesh: "3", finish: "f1" },
  });
  expect(char.settings.assembly).toBe("metahuman-garment");
  expect(char.takes.finish[0].assembly).toBe("metahuman-garment");
  expect(draftState(char, [])).toBe("waiting");
});

test("generate.metahuman-preview: MH Garment finish takes expose Unreal preview URLs and metadata", () => {
  expect(metahumanPreviewUrl("d1", "f1", "full_front", 1234)).toBe(
    "/api/drafts/d1/f1/metahuman/full_front?v=1234",
  );
  const char = draft({
    kind: "character",
    takes: {
      image: [],
      cutout: [],
      mesh: [],
      finish: [
        {
          id: "f1",
          assembly: "metahuman-garment",
          metahuman: {
            preset: "Celeste",
            hair: "WI_Hair_L_Straight",
            hairColor: "blonde",
            updatedAt: 1234,
            views: { full_front: "finish/f1/metahuman/full_front.png" },
          },
        },
      ],
    },
    pick: { image: "1", cutout: "2", mesh: "3", finish: "f1" },
  });
  expect(char.takes.finish[0].metahuman?.preset).toBe("Celeste");
  expect(char.takes.finish[0].metahuman?.hairColor).toBe("blonde");
});

test("generate.models: without an earlier choice a model on this machine draws, not OpenAI", () => {
  const offered = (...ids: string[]) =>
    ({ image: ids.map((id) => ({ id, on: true })), mesh: [] }) as unknown as MeshSnapshot["models"];
  expect(chosenModel(offered("openai", "flux2"), "image", null).id).toBe("flux2");
  expect(chosenModel(offered("openai", "flux2"), "image", "openai").id).toBe("openai");
  expect(chosenModel(offered("openai"), "image", null).id).toBe("openai");
});

test("generate.find: every word has to be in the description, in any order", () => {
  expect(draftMatches(draft({ prompt: "Iron Key: small" }), "key iron")).toBe(true);
  expect(draftMatches(draft({ prompt: "Iron Key: small" }), "key gold")).toBe(false);
  expect(draftMatches(draft(), "")).toBe(true);
});

test("generate.retry: an error or a rejected game mesh counts as failed, until something works on it", () => {
  const finish = [{ id: "4", review: { ok: false, reason: "a hole" } }];
  const rejected = draft({
    takes: { image: [], cutout: [], mesh: [], finish },
    pick: { image: "1", cutout: "2", mesh: "3", finish: "4" },
  });
  const stopped = draft({ error: { step: "mesh", message: "out of memory" } });
  expect([rejected, stopped, draft()].map((one) => draftFailed(one, "waiting"))).toEqual([
    true,
    true,
    false,
  ]);
  expect(draftFailed(stopped, "working")).toBe(false);
});

test("generate.next: goes on to the next asset of the kind that waits, round to the start of the list", () => {
  const drafts = [
    draft({ id: "first" }),
    draft({ id: "open" }),
    draft({ id: "busy" }),
    draft({ id: "goblin", kind: "character" }),
  ];
  const jobs = [{ draft: "busy", state: "running" } as MeshJob];
  expect(nextWaiting(drafts[1], { drafts, jobs })?.id).toBe("first");
  expect(nextWaiting(drafts[3], { drafts, jobs })).toBeUndefined();
});

test("generate.activity: mesh:changed server events notify subscribers immediately", () => {
  const listeners = new Map<string, Set<() => void>>();
  const close = vi.fn();
  class FakeEventSource {
    static CLOSED = 2;
    readyState = 1;
    onopen: (() => void) | null = null;
    onerror: (() => void) | null = null;
    addEventListener(type: string, fn: () => void) {
      let set = listeners.get(type);
      if (!set) listeners.set(type, (set = new Set()));
      set.add(fn);
    }
    close = close;
  }
  const previous = globalThis.EventSource;
  globalThis.EventSource = FakeEventSource as unknown as typeof EventSource;
  try {
    const heard = vi.fn();
    const unsubscribe = subscribeMeshChanges(heard);
    for (const fn of listeners.get("mesh:changed") ?? []) fn();
    expect(heard).toHaveBeenCalledTimes(1);
    unsubscribe();
    expect(close).toHaveBeenCalledTimes(1);
  } finally {
    globalThis.EventSource = previous;
  }
});

test("generate.image-compare: default image model prefers local over online providers and localModels excludes both openai and gemini", () => {
  const models: MeshSnapshot["models"] = {
    image: [
      { id: "openai", label: "OpenAI", note: "", online: true, installed: true, on: true },
      {
        id: "gemini",
        label: "Gemini (Nano Banana)",
        note: "",
        online: true,
        installed: true,
        on: true,
      },
      { id: "flux2", label: "FLUX.2 klein", note: "", installed: true, on: true, vram: 10 },
    ],
    mesh: [{ id: "trellis2", label: "TRELLIS.2", note: "", installed: true, on: true, vram: 18 }],
    motion: [],
  };
  expect(chosenModel(models, "image", null).id).toBe("flux2");
  expect(chosenModel(models, "image", "gemini").id).toBe("gemini");
  const local = localModels({
    models,
    loaded: {
      working: false,
      keepMinutes: 10,
      grouped: true,
      order: [],
      loadSeconds: {},
      savesSeconds: 0,
      sound: false,
    },
  });
  expect(local.map(({ id }) => id)).toEqual(["flux2", "trellis2"]);
});
