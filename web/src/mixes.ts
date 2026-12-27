import type { Draft } from "@/api";

/** A body with parts of other animals. */
export type Mix = { build: string; parts: string[]; heads: number };

const capital = (text: string) => text[0].toUpperCase() + text.slice(1);
export const partLabel = (part: string) => capital(part.replace("-", " "));
export const mixLabel = ({ build, parts, heads }: Mix) =>
  [capital(build), ...parts.map((part) => part.replace("-", " ")), heads > 1 && `${heads} heads`]
    .filter(Boolean)
    .join(" + ");

/** Every mix in these assets once, the latest first. */
export function mixesOf(drafts: Draft[]): Mix[] {
  const mixes = drafts.flatMap(({ settings: { build, parts = [], heads = 1 } }) =>
    build && parts.length ? [{ build, parts: parts.toSorted(), heads }] : [],
  );
  return [...new Map(mixes.map((mix) => [mixLabel(mix), mix])).values()];
}
