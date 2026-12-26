import { expect, test } from "vite-plus/test";
import type { Draft } from "@/api";
import { mixesOf, mixLabel } from "@/mixes";

test("generate.hybrid: a mix that was made before is offered once", () => {
  const drafts = [
    { settings: { build: "lion", parts: ["scorpion-tail", "goat-horns"] } },
    { settings: { build: "wolf" } },
    { settings: { build: "bear", parts: ["bat-wings"], heads: 3 } },
    { settings: { build: "lion", parts: ["goat-horns", "scorpion-tail"] } },
  ] as Draft[];
  expect(mixesOf(drafts).map(mixLabel)).toEqual([
    "Lion + goat horns + scorpion tail",
    "Bear + bat wings + 3 heads",
  ]);
});
