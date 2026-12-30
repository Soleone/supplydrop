import {
  defaultValues,
  type Interactive,
  placedSettings,
  type Setting,
  type Values,
} from "@soleone/interactives";
import type { Asset } from "@/api";

export const interactiveOf = (asset: Asset) =>
  (asset.metadata as { interactive?: Interactive }).interactive ?? null;

/** The preset edits Unreal will apply to a shared game kit or to a copy beside the Blueprint. */
export function presetEdits(thing: Interactive, changed: Values, itself: boolean) {
  return thing.settings.flatMap((kit) => {
    if (kit.type !== "presets") return [];
    const presets = Object.keys(kit.presets).filter((preset) =>
      Object.keys(changed).some((path) => path.startsWith(`${kit.name}.${preset}.`)),
    );
    if (!presets.length) return [];
    const shared = itself && kit.value.startsWith("/Game/");
    return [{ name: kit.name, presets, sharedKit: shared ? kit.value.split(".").at(-1) : null }];
  });
}

export const presetNames = (thing: Interactive) =>
  thing.settings.flatMap((s) => (s.type === "presets" ? Object.keys(s.presets) : []));

/** What was changed from what the game has, by path. */
export const changedValues = (thing: Interactive, values: Values) => {
  const own = defaultValues(thing);
  return Object.fromEntries(
    Object.entries(values).filter(
      ([path, value]) => JSON.stringify(value) !== JSON.stringify(own[path]),
    ),
  );
};

/** Never silently redirect a save to another project when the selected one is unavailable. */
export function saveDestination(games: string[], active: string, choice: string) {
  const game = choice || active;
  if (game) return games.includes(game) ? game : "";
  return games.length === 1 ? games[0] : "";
}

/** Typing may go beyond the slider, but the saved value must still fit the Unreal property. */
export function inputNumber(value: number, setting?: Setting) {
  const number = setting?.type === "integer" ? Math.round(value) : value;
  return Math.min(setting?.max ?? Infinity, Math.max(setting?.min ?? -Infinity, number));
}

/** A note can outlive a setting, a preset, or even the class of its Blueprint. Replay all of it or leave the draft alone. */
export function incompatibleSettings(thing: Interactive, changes: Values) {
  const defaults = defaultValues(thing);
  const fields = new Map(
    placedSettings(thing.settings).map(({ path, setting }) => [path, setting]),
  );
  return Object.keys(changes).filter((path) => {
    const value = changes[path];
    const setting = fields.get(path);
    if (!Object.hasOwn(defaults, path) || typeof defaults[path] !== typeof value) return true;
    if (typeof value === "number") return inputNumber(value, setting) !== value;
    if (setting?.type === "choice")
      return !setting.options.some((option) => option.value === value);
    if (setting?.fromPresets) return !presetNames(thing).includes(String(value));
    return (
      Array.isArray(defaults[path]) &&
      (!Array.isArray(value) || value.length !== 3 || !value.every(Number.isFinite))
    );
  });
}
