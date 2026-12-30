import { fromViewer, pointToViewer } from "@soleone/interactives";
import { type Box3, Matrix4, Quaternion, Vector3 } from "three";

/** What it takes to point at an asset in the catalog. */
type AssetRef = { pack: string; path: string };
export type Attack = {
  windup: number;
  active: number;
  recovery: number;
  damage?: number;
  stamina?: number;
  reach: number;
};
export type Trap =
  | { motion: "swing"; arm: number; degrees: number; seconds: number; damage: number }
  | { motion: "dart"; range: number; speed: number; damage: number; plate?: number[] };
/** How the inventory's picture looks at a thing: pitch, yaw and roll in Unreal's degrees. Zoom 1 fits it in, and shift moves it to
 * the right and up, in parts of the picture's width. */
export type Photo = {
  angle: [number, number, number];
  zoom: number;
  shift: [number, number];
};
/** An item, weapon, NPC or trap, as the library keeps it. src/library.js checks it. */
export type Thing = {
  id: string;
  name: string;
  description?: string;
  rules?: Record<string, unknown>;
  attacks?: Record<string, Attack>;
  look?: { mesh: AssetRef; scale?: number; photo?: Photo };
  sounds?: Record<string, AssetRef>;
  trap?: Trap;
  /** Assets a game uses instead of the library's, by property. */
  unreal?: Record<string, string>;
};
/** Objects go into the thing's own, anything else replaces, and null takes it out. */
export type Changes = { extends: string } & Record<string, unknown>;
export type GameThing = {
  id: string;
  extends: string;
  base: Thing;
  changes: Changes;
  /** What the library changed since the game accepted it. */
  news: { field: string; before?: unknown; after?: unknown }[];
  /** When the game's picture of it was taken. */
  photo?: number;
  /** The picture was taken before its angle was last changed. */
  behind?: boolean;
};
export type LibraryGame = { name: string; tables: string[]; things: GameThing[]; error?: string };
export type LibraryPage = { folder?: string; things: Thing[]; games: LibraryGame[] };

export type Path = string[];
type Fields = Record<string, unknown>;

export const defaultPhoto: Photo = { angle: [-25, 35, 0], zoom: 1, shift: [0, 0] };
export const zoomRange = [0.5, 4] as const;
export const farthestShift = 2;

const isFields = (value: unknown): value is Fields =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export const kindOf = (id: string) => id.split(".")[0];
export const valueAt = (from: unknown, path: Path): unknown =>
  path.reduce<unknown>((value, key) => (isFields(value) ? value[key] : undefined), from);

/** The same as merge in src/library.js, which builds the game's files. */
function merge(base: unknown, change: unknown): unknown {
  if (!isFields(change)) return change;
  const merged: Fields = isFields(base) ? { ...base } : {};
  for (const [key, value] of Object.entries(change)) {
    if (value === null) delete merged[key];
    else merged[key] = merge(merged[key], value);
  }
  return merged;
}

const ownChanges = (changes: Changes): Fields =>
  Object.fromEntries(Object.entries(changes).filter(([key]) => key !== "extends"));

export function merged({ id, base, changes }: Pick<GameThing, "id" | "base" | "changes">) {
  const own = ownChanges(changes);
  return { ...(merge(base, own) as Thing), id };
}

/** A copy with one value set, or taken out along with what it leaves empty. */
export function withValue<From extends object>(from: From, [key, ...rest]: Path, value: unknown) {
  const copy = { ...from } as Fields;
  const next =
    rest.length && (value !== undefined || isFields(copy[key]))
      ? withValue((copy[key] ?? {}) as object, rest, value)
      : value;
  if (next === undefined || (value === undefined && isFields(next) && !Object.keys(next).length))
    delete copy[key];
  else copy[key] = next;
  return copy as From;
}

/** A game's changes after setting a value. One that is the shared value again is no change. */
export function changed(base: Thing, changes: Changes, path: Path, value: unknown) {
  const shared = valueAt(base, path);
  return withValue(
    changes,
    path,
    same(shared, value) ? undefined : value === undefined ? null : value,
  );
}

/** How many values a game changes. */
export function countChanges(changes: Changes) {
  const own = ownChanges(changes);
  const count = (value: unknown): number =>
    isFields(value) ? Object.values(value).reduce<number>((sum, each) => sum + count(each), 0) : 1;
  // How a picture is framed is one choice.
  return count(valueAt(own, ["look", "photo"]) ? withValue(own, ["look", "photo"], 1) : own);
}

const known: Record<string, [label: string, unit?: string]> = {
  heals: ["Heals", "health"],
  draw: ["Draw time", "ms"],
  health: ["Health"],
  sight: ["Sees", "cm"],
  view: ["View", "°"],
  range: ["Attacks from", "cm"],
  arm: ["Arm", "m"],
  degrees: ["Swing", "° each way"],
  seconds: ["One full swing", "s"],
  damage: ["Damage"],
  speed: ["Dart speed", "m/s"],
};
const inWords = (name: string) => {
  const words = name.replace(/([A-Z])/g, " $1").toLowerCase();
  return words[0].toUpperCase() + words.slice(1);
};

/** The numbers of a thing one can set, whatever rules its game has. */
export function numbersOf(thing: Thing) {
  const section = thing.trap ? "trap" : "rules";
  return Object.entries(thing[section] ?? {}).flatMap(([name, value]) => {
    if (typeof value !== "number") return [];
    const [label, unit] =
      section === "trap" && name === "range" ? ["Range", "m"] : (known[name] ?? [inWords(name)]);
    return [{ path: [section, name], label, unit, value }];
  });
}

/** The attacks a weapon has, or an NPC makes with its weapon and how often. */
export function attacksOf(thing: Thing, weapons: Thing[]) {
  const named = (weapon: Thing, [id, attack]: [string, Attack]) => {
    const own = id.replace(`attack.${weapon.id.split(".")[1]}-`, "").replace("attack.", "");
    return { id, name: inWords(own.replaceAll("-", " ")), attack, weight: undefined };
  };
  if (thing.attacks) return Object.entries(thing.attacks).map((each) => named(thing, each));
  const weapon = weapons.find(({ id }) => id === thing.rules?.weapon);
  const moves = thing.rules?.moves as Record<string, { weight?: number }> | undefined;
  if (!weapon?.attacks || !moves) return [];
  const total = Object.values(moves).reduce((sum, { weight = 1 }) => sum + weight, 0);
  return Object.entries(weapon.attacks)
    .filter(([id]) => id in moves)
    .map((each) => ({
      ...named(weapon, each),
      weight: `${moves[each[0]].weight ?? 1} in ${total}`,
    }));
}

const FIELD_OF_VIEW = 30;
const MARGIN = 0.12;
export const photoLens = FIELD_OF_VIEW;

/**
 * Where the camera stands for a picture, in the viewer's axes. It frames the thing's box as the game's photo studio
 * does, so the picture taken there comes out as it was set here.
 */
export function photoCamera({ angle, zoom, shift }: Photo, box: Box3) {
  const [pitch, yaw, roll] = angle.map((degrees) => (degrees * Math.PI) / 180);
  const [sp, cp, sy, cy] = [Math.sin(pitch), Math.cos(pitch), Math.sin(yaw), Math.cos(yaw)];
  const [sr, cr] = [Math.sin(roll), Math.cos(roll)];
  const ahead = new Vector3(cp * cy, cp * sy, sp);
  const right = new Vector3(sr * sp * cy - cr * sy, sr * sp * sy + cr * cy, -sr * cp);
  const up = new Vector3(-(cr * sp * cy + sr * sy), cy * sr - cr * sp * sy, cr * cp);
  const [low, high] = [fromViewer(box.min), fromViewer(box.max)];
  const corners = [0, 1, 2, 3, 4, 5, 6, 7].map(
    (at) => new Vector3(at & 1 ? high.x : low.x, at & 2 ? high.y : low.y, at & 4 ? high.z : low.z),
  );
  const extent = (axis: Vector3) => {
    const along = corners.map((corner) => corner.dot(axis));
    const [min, max] = [Math.min(...along), Math.max(...along)];
    return { middle: (min + max) / 2, half: (max - min) / 2 };
  };
  const [deep, wide, tall] = [extent(ahead), extent(right), extent(up)];
  const half = Math.max(wide.half, tall.half) / (1 - 2 * MARGIN);
  const distance = half / zoom / Math.tan((FIELD_OF_VIEW * Math.PI) / 360) + deep.half;
  const center = new Vector3()
    .addScaledVector(ahead, deep.middle)
    .addScaledVector(right, wide.middle)
    .addScaledVector(up, tall.middle);
  const width = 2 * distance * Math.tan((FIELD_OF_VIEW * Math.PI) / 360);
  const direction = (axis: Vector3) => pointToViewer(axis).normalize();
  return {
    position: pointToViewer(
      center
        .addScaledVector(ahead, -distance)
        .addScaledVector(right, -shift[0] * width)
        .addScaledVector(up, -shift[1] * width),
    ),
    turn: new Quaternion().setFromRotationMatrix(
      new Matrix4().makeBasis(direction(right), direction(up), direction(ahead).negate()),
    ),
    /** In metres. */
    distance: distance / 100,
  };
}

const wrap = (degrees: number) => ((((degrees + 180) % 360) + 360) % 360) - 180;
const tenths = (value: number) => Math.round(value * 10) / 10;

/** The picture after dragging the thing by a part of its width and height. A full width turns it half around. */
export function dragged(
  { angle: [pitch, yaw, roll], ...rest }: Photo,
  x: number,
  y: number,
): Photo {
  return {
    angle: [
      tenths(Math.max(-89, Math.min(89, pitch - y * 180))),
      tenths(wrap(yaw + x * 180)),
      roll,
    ],
    ...rest,
  };
}

const shiftTo = (value: number) =>
  Math.round(Math.max(-farthestShift, Math.min(farthestShift, value)) * 1000) / 1000;

/** The picture after moving the thing by a part of its width and height. */
export const moved = ({ shift: [right, up], ...rest }: Photo, x: number, y: number): Photo => ({
  ...rest,
  shift: [shiftTo(right + x), shiftTo(up - y)],
});

/** Zooms on the middle of the picture, so what was moved there stays there. */
export function zoomed({ angle, zoom, shift: [right, up] }: Photo, to: number): Photo {
  const next = Math.round(Math.max(zoomRange[0], Math.min(zoomRange[1], to)) * 100) / 100;
  return {
    angle,
    zoom: next,
    shift: [shiftTo((right * next) / zoom), shiftTo((up * next) / zoom)],
  };
}
