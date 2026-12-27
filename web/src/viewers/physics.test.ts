import { Box3, Group, Vector3 } from "three";
import { expect, test } from "vite-plus/test";
import catalog from "@/interactives/fixtures/catalog.json";
import recorded from "@/interactives/fixtures/recordings.json";
import { movingPart } from "@/interactives/moving-part";
import { defaultValues, type Interactive } from "@/interactives/settings";
import { pointToViewer } from "@/interactives/unreal";
import { startPhysics } from "@/viewers/physics";

test("preview.interactive-ball: a ball in the bowl rests on the trapdoor, and falls to the floor once it opens", async () => {
  const thing = catalog.assets.find(({ name }) => name === "BP_Trapdoor")!.metadata
    .interactive as unknown as Interactive;
  const own = recorded.bounds.SM_Trapdoor;
  const bounds = () => new Box3(new Vector3(...own), new Vector3(...own.slice(3)));
  const behavior = movingPart(thing, defaultValues(thing), bounds);
  const group = new Group();
  const physics = await startPhysics(group);
  physics.replace(behavior, {}, bounds);

  const [hatch] = behavior.parts().Part;
  const box = bounds().translate(hatch.at);
  const over = box.getCenter(new Vector3()).add(new Vector3(-70, 45, 170));
  physics.drop(pointToViewer(over), -2, box);
  const run = (seconds: number) => {
    for (let i = 0; i < seconds * 60; i++) {
      behavior.step(1 / 60, null);
      physics.step(1 / 60, behavior);
    }
    return group.children[0].position;
  };
  const top = box.max.z / 100;
  expect(run(4).y).toBeGreaterThan(top);
  expect(group.children[0].position.y).toBeLessThan(top + 0.3);
  behavior.act(new Vector3());
  expect(run(4).y).toBeLessThan(-1.8);
  physics.free();
});
