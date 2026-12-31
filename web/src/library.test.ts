import { Box3, PerspectiveCamera, Vector3 } from "three";
import { expect, test } from "vite-plus/test";
import freeze from "../../test/fixtures/library/abilities/freeze.json";
import strike from "../../test/fixtures/library/abilities/strike.json";
import throwing from "../../test/fixtures/library/abilities/throw.json";
import salve from "../../test/fixtures/library/things/salve/thing.json";
import sword from "../../test/fixtures/library/things/sword/thing.json";
import {
  type Ability,
  commandOf,
  defaultPhoto,
  dragged,
  fieldInWords,
  framedItself,
  freeName,
  type GameThing,
  type LibraryGame,
  moved,
  type Photo,
  photoCamera,
  photoLens,
  same,
  startsWith,
  type Thing,
  unbuilt,
  whensOf,
  withValue,
  zoomed,
} from "./library";
import { nameFromAsset } from "./api";
import { filterThings, noFilters } from "./ThingList";

const things = { salve, sword } as unknown as Record<string, Thing>;
const abilities = [freeze, strike, throwing] as Ability[];
const bomb: Thing = {
  id: "frost-bomb",
  name: "Frost bomb",
  group: "Item",
  does: {
    throw: { when: "used", ability: "throw", values: { speed: 12 } },
    freeze: { when: "it lands", ability: "freeze", values: { lasts: 4, range: 3 } },
  },
};
const game = {
  can: { throw: ["used"], freeze: ["it hits"], heal: ["used"] },
} as unknown as LibraryGame;

test("interactives.abilities: a value set back to what it was is no change, in any order", () => {
  const path = ["does", "heal", "values", "amount"];
  const less = withValue(things.salve, path, 25);
  expect(same(less, things.salve)).toBe(false);
  expect(same(withValue(less, path, 40), things.salve)).toBe(true);
  expect(same({ a: 1, b: { c: 2, d: 3 } }, { b: { d: 3, c: 2 }, a: 1 })).toBe(true);
  expect(Object.keys(withValue(things.sword, ["does", "heavy"], undefined).does!)).not.toContain(
    "heavy",
  );
});

test("interactives.abilities: an added one starts at its own numbers, under a free name", () => {
  expect(startsWith(freeze as Ability)).toEqual({ lasts: 4, range: 3 });
  expect(freeName({}, "strike")).toBe("strike");
  expect(freeName({ strike: bomb.does!.throw, "strike-2": bomb.does!.throw }, "strike")).toBe(
    "strike-3",
  );
  expect(whensOf([things.sword])).toContain("taken in hand");
});

test("interactives.game: an ability works in a game only at the moments it knows", () => {
  expect(unbuilt(bomb, game)).toEqual(["freeze"]);
  expect(unbuilt(things.salve, game)).toEqual([]);
});

test("interactives.game: what changed is said in the ability's own words", () => {
  const say = (field: string) => fieldInWords(field, things.sword, abilities);
  expect(say("does › slash › values › active")).toBe("Slash, hits for");
  expect(say("look › photo › angle")).toBe("Inventory picture");
  expect(say("description")).toBe("Description");
});

test("interactives.command: the command makes the same thing", () => {
  // test/library.test.js runs one in this form.
  expect(commandOf({ ...bomb, description: 'Cold. "Colder" to stand by.' })).toBe(
    `supplydrop library create "Frost bomb" \\
  --group "Item" \\
  --description "Cold. \\"Colder\\" to stand by." \\
  --does "used: throw speed=12" \\
  --does "it lands: freeze lasts=4 range=3"`,
  );
  expect(commandOf(things.sword)).toContain('reach=1.85 as slash"');
});

test("interactives.holds: the command names the shared things it holds, not a game's own", () => {
  const holds = [{ thing: "salve", count: 2 }, { thing: "sword" }, { loot: "loot.common" }];
  expect(commandOf({ id: "guard", name: "Guard", holds })).toBe(
    'supplydrop library create "Guard" \\\n  --holds "salve=2" \\\n  --holds "sword"',
  );
});

test("interactives.photo: a game's own angle is told from the shared one", () => {
  const used = { base: things.salve, thing: things.salve } as GameThing;
  expect(framedItself(used)).toBe(false);
  const thing = withValue(things.salve, ["look", "photo", "zoom"], 2);
  expect(framedItself({ ...used, thing })).toBe(true);
});

test("interactives.from-asset: an asset's file name becomes a name", () => {
  expect(nameFromAsset("SM_GlassFlask_01")).toBe("Glass flask");
  expect(nameFromAsset("rusty-iron-lantern_2436159741")).toBe("Rusty iron lantern");
  expect(nameFromAsset("T_ML_Aluminum01")).toBe("Ml aluminum");
  expect(nameFromAsset("T_01")).toBe("T_01");
});

test("interactives.command: an image is said to be one", () => {
  const look = { picture: { pack: "p", path: "scroll.png" } };
  expect(commandOf({ id: "scroll", name: "Scroll", look })).toContain(
    '--path "scroll.png" --picture',
  );
});

test("interactives.find: words match names and abilities, and filters narrow it down", () => {
  const all = [bomb, things.salve, things.sword].map((thing) => ({ thing }));
  const found = (filters: Partial<typeof noFilters>) =>
    filterThings(all, { ...noFilters, ...filters }, abilities, game).map(({ thing }) => thing.id);
  expect(found({})).toHaveLength(3);
  expect(found({ q: "freeze bomb" })).toEqual(["frost-bomb"]);
  expect(found({ group: "Item,Trap" })).toEqual(["frost-bomb", "salve"]);
  expect(found({ ability: "strike,throw" })).toEqual(["frost-bomb", "sword"]);
  expect(found({ unbuilt: true })).toEqual(["frost-bomb", "sword"]);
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
