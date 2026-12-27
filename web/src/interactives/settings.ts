import type { Asset } from "@/api";

/** A setting of an interactive as its Unreal class declares it, read out by the Interactives plugin's export. */
export type Setting = {
  name: string;
  label: string;
  help: string;
  category: string;
  min?: number;
  max?: number;
  /** How far Unreal's own slider goes, where that is not the limit. */
  sliderMin?: number;
  sliderMax?: number;
  /** Unreal's EditCondition: the name of a switch, with "!" when it has to be off. */
  when?: string;
  /** Its choices are the names of the presets. */
  fromPresets?: boolean;
  /** The mesh settings beside it whose own material this one replaces, with commas between them. */
  covers?: string;
} & (
  | { type: "switch"; value: boolean }
  | { type: "number" | "integer"; value: number }
  | { type: "name"; value: string }
  | { type: "choice"; value: string; options: { value: string; label: string }[] }
  /** Linear, as Unreal has it. */
  | { type: "color"; value: [number, number, number] }
  | { type: "vector" | "rotator"; value: [number, number, number] }
  | { type: "mesh" | "asset"; value: string }
  | { type: "group"; settings: Setting[] }
  | { type: "presets"; value: string; presets: Record<string, Setting[]> }
);

export type Interactive = {
  path: string;
  name: string;
  /** The Unreal class that makes it behave, such as HangingBridge. */
  type: string;
  settings: Setting[];
  /** Meshes set on a component rather than by a setting, and where that is. */
  slots: { name: string; label: string; help: string; mesh: string; at: number[] }[];
  /** The curve it follows, in cm. */
  points?: [number, number, number][];
};

export const interactiveOf = (asset: Asset) =>
  (asset.metadata as { interactive?: Interactive }).interactive ?? null;

/** Numbers, switches, names, colors and vectors by the setting's path, such as "Motion.Turns" or "Kit.vine.SegmentLength". */
export type Value = boolean | number | string | [number, number, number];
export type Values = Record<string, Value>;

/** A setting with its path, and a preset's name when it belongs to one. */
export type Placed = { path: string; setting: Setting; preset?: string };

/** Every setting that has a value of its own, with groups and presets opened up. */
export function placedSettings(settings: Setting[], prefix = "", preset?: string): Placed[] {
  return settings.flatMap((setting) => {
    const path = prefix + setting.name;
    if (setting.type === "group") return placedSettings(setting.settings, `${path}.`, preset);
    if (setting.type === "presets")
      return Object.entries(setting.presets).flatMap(([name, own]) =>
        placedSettings(own, `${path}.${name}.`, name),
      );
    return [{ path, setting, ...(preset && { preset }) }];
  });
}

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

/** A mesh is its Unreal path in the interactive's own pack, or an asset's key when it is from another. Empty is none. */
export const defaultValues = (thing: Interactive): Values =>
  Object.fromEntries([
    ...placedSettings(thing.settings).map(({ path, setting }) => [
      path,
      (setting as { value: Value }).value,
    ]),
    ...thing.slots.map(({ name, mesh }) => [name, mesh]),
  ]);

export type MeshSlot = { path: string; label: string; help: string };

/** The meshes it is made of, with only those of the preset in use. */
export function meshSlots(thing: Interactive, values: Values): MeshSlot[] {
  const using = values[presetSetting(thing) ?? ""];
  return [
    ...thing.slots.map(({ name, label, help }) => ({ path: name, label, help })),
    ...placedSettings(thing.settings)
      .filter((placed) => placed.setting.type === "mesh" && inUse(placed, values))
      .filter(({ preset }) => !preset || preset === using)
      .map(({ path, setting: { label, help } }) => ({ path, label, help })),
  ];
}

/** The material that takes the place of a mesh's own, if one is set. */
export function coverOf(thing: Interactive, values: Values, slot: string) {
  const name = slot.split(".").at(-1)!;
  const cover = placedSettings(thing.settings).find(
    ({ path, setting }) =>
      setting.covers?.split(",").includes(name) &&
      path.slice(0, -setting.name.length) === slot.slice(0, -name.length),
  );
  return cover && String(values[cover.path]);
}

export const presetNames = (thing: Interactive) =>
  thing.settings.flatMap((s) => (s.type === "presets" ? Object.keys(s.presets) : []));

/** The preset in use: the name setting that picks from them. */
export const presetSetting = (thing: Interactive) =>
  thing.settings.find((s) => s.type === "name" && s.fromPresets)?.name;

/** Whether Unreal would let it be changed, given the switches it depends on. */
export function inUse({ path, setting }: Placed, values: Values) {
  if (!setting.when) return true;
  const off = setting.when.startsWith("!");
  const name = path.slice(0, path.length - setting.name.length) + setting.when.replace(/^!/, "");
  return Boolean(values[name]) !== off;
}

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
