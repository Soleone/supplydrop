import { defaultValues, type Interactive, type Values } from "@soleone/interactives";
import { assetKey, type Asset } from "@/api";
import { changedValues } from "./settings";

type Tuning = {
  past: Values[];
  current: Values;
  future: Values[];
  preview?: Values;
};

/** A plugin Blueprint can be tried in several games. Game-owned assets already carry their project in the pack. */
export function draftKey(asset: Pick<Asset, "pack" | "path">, active: string) {
  const project = asset.pack === "Interactives" ? active : asset.pack;
  return `interactive:\n${assetKey(asset)}\n${project}`;
}

export function startTuning(thing: Interactive, key?: string): Tuning {
  const current = defaultValues(thing);
  if (key) {
    try {
      const draft = JSON.parse(sessionStorage.getItem(key) ?? "{}");
      // A save timestamps every Blueprint in the project. Only changes to this one invalidate its draft.
      if (draft.base === JSON.stringify(thing)) {
        for (const path of Object.keys(current)) {
          if (Object.hasOwn(draft.changes, path)) current[path] = draft.changes[path];
        }
      }
    } catch {
      // A blocked or damaged session store must not prevent opening the preview.
    }
  }
  return { past: [], current, future: [] };
}

export function keepDraft(key: string, thing: Interactive, current: Values) {
  const changes = changedValues(thing, current);
  try {
    if (Object.keys(changes).length)
      sessionStorage.setItem(key, JSON.stringify({ base: JSON.stringify(thing), changes }));
    else sessionStorage.removeItem(key);
  } catch {
    // The preview and undo still work when the tab has no storage space.
  }
}

/** A slider previews every movement, but only the release adds an undo step. */
export function tune(
  state: Tuning,
  action: "undo" | "redo" | { preview: Values } | { apply: Values },
): Tuning {
  const { past, current, future } = state;
  if (action === "undo") {
    const previous = past.at(-1);
    return previous
      ? { past: past.slice(0, -1), current: previous, future: [...future, current] }
      : state;
  }
  if (action === "redo") {
    const next = future.at(-1);
    return next ? { past: [...past, current], current: next, future: future.slice(0, -1) } : state;
  }
  if ("preview" in action) return { ...state, preview: action.preview };
  if (JSON.stringify(action.apply) === JSON.stringify(current)) return { past, current, future };
  return { past: [...past.slice(-49), current], current: action.apply, future: [] };
}
