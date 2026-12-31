import { fromViewer, pointToViewer } from "@soleone/interactives";
import { type Box3, Matrix4, Quaternion, Vector3 } from "three";
import type { Asset } from "@/api";

/** What it takes to point at an asset in the catalog. */
type AssetRef = { pack: string; path: string };
/** What a thing can set about an ability. Without a type it is a number. */
export type Field = {
  name: string;
  type?: "number" | "text" | "choice" | "thing" | "place";
  unit?: string;
  start?: unknown;
  options?: string[];
  optional?: boolean;
};
/** Something things can do. Any game can learn it. */
export type Ability = {
  id: string;
  name: string;
  icon?: string;
  /** What happens, in plain words. */
  means: string;
  fields?: Record<string, Field>;
};
export type Does = { when: string; ability: string; values?: Record<string, unknown> };
/** One line of what a thing holds: another thing, or in a game's version one of its own or a roll of a loot table. */
export type Holding = { thing?: string; item?: string; loot?: string; count?: number };
/** How the inventory's picture looks at a thing: pitch, yaw and roll in Unreal's degrees. Zoom 1 fits it in, and shift moves it to
 * the right and up, in parts of the picture's width. */
export type Photo = {
  angle: [number, number, number];
  zoom: number;
  shift: [number, number];
};
/** An interactive as the library keeps it. src/library.js checks it. */
export type Thing = {
  id: string;
  name: string;
  /** A free word for finding it. */
  group?: string;
  description?: string;
  /** By a name of its own, so a game can change one. */
  does?: Record<string, Does>;
  /** What it gives when it dies, opens or breaks. */
  holds?: Holding[];
  look?: {
    mesh?: AssetRef;
    /** Shows it until it has a model. */ picture?: AssetRef;
    scale?: number;
    photo?: Photo;
  };
  sounds?: Record<string, AssetRef>;
  /** Assets a game uses instead of the library's, by property. */
  unreal?: Record<string, string>;
};
export type GameThing = {
  id: string;
  extends: string;
  /** The shared one as the game accepted it. */
  base: Thing;
  /** The same with the game's own changes. */
  thing: Thing;
  /** What the library changed since the game accepted it. */
  news: { field: string; before?: unknown; after?: unknown }[];
  /** The game takes a picture of it for the inventory. */
  pictured?: boolean;
  /** That picture. */
  photo?: { id: string; taken: number };
  /** The picture was taken before its angle was last changed. */
  behind?: boolean;
};
export type LibraryGame = {
  name: string;
  /** The abilities it has, with the moments each works at. */
  can: Record<string, string[]>;
  /** What a text can be in this game, by "ability.field", and its own things and tables under "holds.item" and "holds.loot". */
  choices: Record<string, string[]>;
  things: GameThing[];
  toBuild: { ability: string; whens: string[]; things: string[]; brief: string }[];
  error?: string;
};
export type LibraryPage = {
  folder?: string;
  things: Thing[];
  abilities: Ability[];
  games: LibraryGame[];
  /** The meshes and sounds they use, by assetKey. Null when the catalog doesn't have one. */
  assets: Record<string, Asset | null>;
};

export type Path = string[];
type Values = Record<string, unknown>;

export const defaultPhoto: Photo = { angle: [-25, 35, 0], zoom: 1, shift: [0, 0] };
export const zoomRange = [0.5, 4] as const;
export const farthestShift = 2;

export const photoPath = ["look", "photo"];

const isValues = (value: unknown): value is Values =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);
/** The same values, in whatever order. */
export function same(a: unknown, b: unknown): boolean {
  if (!isValues(a) || !isValues(b)) return JSON.stringify(a) === JSON.stringify(b);
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((key) => same(a[key], b[key]));
}

/** The game has an angle of its own for its picture. */
export const framedItself = ({ base, thing }: GameThing) =>
  !same(base.look?.photo, thing.look?.photo);

/** The id a name gets, as src/library.js makes it. */
export const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^[^a-z]+|-$/g, "");
export const valueAt = (from: unknown, path: Path): unknown =>
  path.reduce<unknown>((value, key) => (isValues(value) ? value[key] : undefined), from);

/** A copy with one value set, or taken out when it is undefined. */
export function withValue<From extends object>(from: From, [key, ...rest]: Path, value: unknown) {
  const copy = { ...from } as Values;
  const next = rest.length ? withValue((copy[key] ?? {}) as object, rest, value) : value;
  if (next === undefined) delete copy[key];
  else copy[key] = next;
  return copy as From;
}

const capital = (words: string) => words[0].toUpperCase() + words.slice(1);
export const inWords = (id: string) => capital(id.replaceAll("-", " "));
export const whenInWords = (when: string) => (when === "always" ? "Always" : `When ${when}`);
const moments = [
  "used",
  "used hard",
  "it hits",
  "it lands",
  "touched",
  "held",
  "worn",
  "opened",
  "broken",
  "killed",
  "always",
];
/** The usual moments, and those the library's things use already. */
export const whensOf = (things: Thing[]) => [
  ...new Set([
    ...moments,
    ...things.flatMap(({ does = {} }) => Object.values(does).map(({ when }) => when)),
  ]),
];

export const startsWith = ({ fields = {} }: Ability) =>
  Object.fromEntries(
    Object.entries(fields)
      .filter(([, { start }]) => start !== undefined)
      .map(([id, { start }]) => [id, start]),
  );
/** A name for one more entry, free in what the thing does. */
export function freeName(does: Record<string, Does>, name: string) {
  let free = name;
  for (let count = 2; free in does; count++) free = `${name}-${count}`;
  return free;
}

/** The ids of the abilities a thing uses that the game doesn't have, or not at that moment. */
export const unbuilt = ({ does = {} }: Thing, { can }: LibraryGame) => [
  ...new Set(
    Object.values(does)
      .filter(({ ability, when }) => !can[ability]?.includes(when))
      .map(({ ability }) => ability),
  ),
];

/** A changed value's place, such as "Heal, amount" for does › heal › values › amount. */
export function fieldInWords(field: string, thing: Thing, abilities: Ability[]) {
  const path = field.split(" › ");
  if (path[0] === "holds") return "What it holds";
  if (path[0] !== "does") return path[1] === "photo" ? "Inventory picture" : capital(path.at(-1)!);
  const ability = abilities.find(({ id }) => id === thing.does?.[path[1]]?.ability);
  const name = ability && ability.id !== path[1] ? inWords(path[1]) : (ability?.name ?? path[1]);
  if (path.length === 2) return name;
  const value = path[2] === "values" ? path[3] : path[2];
  return `${name}, ${(ability?.fields?.[value]?.name ?? value).toLowerCase()}`;
}

const quoted = (text: string) => `"${text.replace(/["\\$`]/g, "\\$&")}"`;
/** The command that makes the same thing, as `supplydrop library create` takes it. */
export function commandOf({ name, group, description, does = {}, holds = [], look }: Thing) {
  const parts = Object.entries(does).map(([id, { when, ability, values = {} }]) => {
    const set = Object.entries(values).map(
      ([field, value]) =>
        ` ${field}=${typeof value === "string" && !/\s/.test(value) ? value : JSON.stringify(value)}`,
    );
    return `--does ${quoted(`${when}: ${ability}${set.join("")}${id === ability ? "" : ` as ${id}`}`)}`;
  });
  const shown = look?.mesh ?? look?.picture;
  return [
    `supplydrop library create ${quoted(name)}`,
    ...(group ? [`--group ${quoted(group)}`] : []),
    ...(description ? [`--description ${quoted(description)}`] : []),
    ...parts,
    // Only the shared thing is made this way, so a game's own lines stay out.
    ...holds.flatMap(({ thing, count }) =>
      thing ? [`--holds ${quoted(count ? `${thing}=${count}` : thing)}`] : [],
    ),
    ...(shown
      ? [
          `--pack ${quoted(shown.pack)} --path ${quoted(shown.path)}${look?.mesh ? "" : " --picture"}`,
        ]
      : []),
  ].join(" \\\n  ");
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
