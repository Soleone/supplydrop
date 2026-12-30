import { Box3, PerspectiveCamera, Vector3 } from "three";
import { expect, test } from "vite-plus/test";
import salve from "../../test/fixtures/library/item/salve/thing.json";
import guard from "../../test/fixtures/library/npc/guard/thing.json";
import dart from "../../test/fixtures/library/trap/wall-dart/thing.json";
import sword from "../../test/fixtures/library/weapon/sword/thing.json";
import {
  attacksOf,
  changed,
  countChanges,
  defaultPhoto,
  dragged,
  moved,
  merged,
  numbersOf,
  type Photo,
  photoCamera,
  photoLens,
  type Thing,
  withValue,
  zoomed,
} from "./library";

const things = { salve, guard, dart, sword } as unknown as Record<string, Thing>;

test("interactives.change: a game's value is marked until it is the shared one again", () => {
  const start = { extends: "item.salve" };
  const less = changed(things.salve, start, ["rules", "heals"], 25);
  expect(less).toEqual({ extends: "item.salve", rules: { heals: 25 } });
  expect(merged({ id: "item.salve", base: things.salve, changes: less }).rules).toEqual({
    kind: "consumable",
    heals: 25,
  });
  expect(changed(things.salve, less, ["rules", "heals"], 40)).toEqual(start);
  // Taking out what the library has is a change too.
  const silent = changed(things.salve, start, ["description"], undefined);
  expect(merged({ id: "item.salve", base: things.salve, changes: silent }).description).toBe(
    undefined,
  );
  const looted = changed(things.guard, { extends: "npc.guard" }, ["rules", "loot"], "loot.common");
  expect(countChanges(looted)).toBe(1);
  expect(changed(things.guard, looted, ["rules", "loot"], undefined)).toEqual({
    extends: "npc.guard",
  });
});

test("interactives.photo: how a picture is framed counts as one change", () => {
  const photo = { angle: [-10, 20, 0], zoom: 2, shift: [0, 0.1] };
  expect(countChanges(withValue({ extends: "item.salve" }, ["look", "photo"], photo))).toBe(1);
});

test("interactives.numbers: every number of the rules can be set, also ones only that game knows", () => {
  const labels = (thing: Thing) => numbersOf(thing).map(({ label }) => label);
  expect(labels(things.salve)).toEqual(["Heals"]);
  expect(labels({ ...things.salve, rules: { warmsFor: 20 } })).toEqual(["Warms for"]);
  expect(labels(things.dart)).toEqual(["Range", "Dart speed", "Damage"]);
});

test("interactives.attacks: an NPC shows the attacks it makes with its weapon, and how often", () => {
  expect(attacksOf(things.sword, []).map(({ name }) => name)).toEqual([
    "Slash",
    "Return",
    "Finish",
    "Heavy",
  ]);
  expect(attacksOf(things.guard, [things.sword]).map(({ name, weight }) => [name, weight])).toEqual(
    [
      ["Slash", "3 in 4"],
      ["Heavy", "1 in 4"],
    ],
  );
});

const box = new Box3(new Vector3(-0.1, 0, -0.3), new Vector3(0.1, 0.5, 0.3));
function seen(photo: Photo) {
  const { position, turn } = photoCamera(photo, box);
  const camera = new PerspectiveCamera(photoLens, 1);
  camera.position.copy(position);
  camera.quaternion.copy(turn);
  camera.updateMatrixWorld();
  return (x: number, y: number, z: number) => new Vector3(x, y, z).project(camera);
}

test("interactives.photo: zoom 1 fits the whole thing in at any angle, and more zoom makes it bigger", () => {
  for (const angle of [defaultPhoto.angle, [-70, 45, 0], [10, -130, 60]] as Photo["angle"][]) {
    const at = seen({ angle, zoom: 1, shift: [0, 0] });
    for (const x of [-0.1, 0.1])
      for (const y of [0, 0.5])
        for (const z of [-0.3, 0.3]) {
          const corner = at(x, y, z);
          expect(Math.max(Math.abs(corner.x), Math.abs(corner.y))).toBeLessThan(1);
        }
  }
  const top = (zoom: number) => seen({ angle: [0, 0, 0], zoom, shift: [0, 0] })(0, 0.5, 0).y;
  expect(top(2)).toBeGreaterThan(top(1) * 1.5);
});

test("interactives.photo: the camera stands as Unreal's would, unmirrored and upright", () => {
  // Looking along Unreal's +X, +Y is on the right. In the viewer those are +X and +Z.
  const at = seen({ angle: [0, 0, 0], zoom: 1, shift: [0, 0] });
  expect(at(0, 0.25, 0.3).x).toBeGreaterThan(0);
  expect(at(0, 0.5, 0).y).toBeGreaterThan(at(0, 0, 0).y);
  // Pitched down, it looks onto the top.
  expect(
    photoCamera({ angle: [-40, 0, 0], zoom: 1, shift: [0, 0] }, box).position.y,
  ).toBeGreaterThan(0.5);
});

test("interactives.photo: dragging turns it and stops short of straight above", () => {
  expect(dragged(defaultPhoto, 0, 5).angle[0]).toBe(-89);
  // What faces the camera follows the hand.
  const front = (photo: Photo) => seen(photo)(-0.1, 0.25, 0);
  const still: Photo = { angle: [0, 0, 0], zoom: 1, shift: [0, 0] };
  expect(front(dragged(still, 0.1, 0)).x).toBeGreaterThan(front(still).x);
  expect(front(dragged(still, 0, 0.1)).y).toBeLessThan(front(still).y);
  expect(zoomed(defaultPhoto, 100).zoom).toBe(4);
});

test("interactives.photo: moving it follows the hand, and zooming keeps what is in the middle there", () => {
  const middle = (photo: Photo) => seen(photo)(0, 0.25, 0);
  const still: Photo = { angle: [0, 0, 0], zoom: 3, shift: [0, 0] };
  // A quarter of the picture is half of the way from its middle to its edge.
  expect(middle(moved(still, 0.25, 0.25)).x).toBeCloseTo(0.5);
  expect(middle(moved(still, 0.25, 0.25)).y).toBeCloseTo(-0.5);
  expect(zoomed(moved(still, 0.3, 0), 1.5).shift[0]).toBeCloseTo(0.15);
  expect(moved(still, 9, 0).shift[0]).toBe(2);
});
