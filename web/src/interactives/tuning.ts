import { defaultValues, type Interactive, type Values } from "./settings";

type Tuning = {
  past: Values[];
  current: Values;
  future: Values[];
  preview?: Values;
};

export const startTuning = (thing: Interactive): Tuning => ({
  past: [],
  current: defaultValues(thing),
  future: [],
});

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
