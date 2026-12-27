import { Quaternion, Vector3 } from "three";
import type { MakeBehavior } from "@/interactives/behavior";
import { fit, links, lying, toward, vector } from "@/interactives/unreal";

const SLAB = 18;

/** AElevator: a cage that rides between two stops, pausing on the way if it has to. A click sends it to the other one. */
export const elevator: MakeBehavior = (_thing, values, bounds) => {
  const number = (name: string) => values[name] as number;
  const top = vector(values.TopOffset as number[]);
  const [width, depth, cage] = [
    number("PlatformWidth"),
    number("PlatformDepth"),
    number("CageHeight"),
  ];
  const pauseAt = number("MidStopAlpha");
  // Empty slots borrow another's mesh.
  const plateSlot = values.PlateMesh ? "PlateMesh" : "PlatformMesh";
  const handleSlot = values.HandleMesh ? "HandleMesh" : "PostMesh";
  const box = (slot: string, center: Vector3, size: Vector3, turn = new Quaternion()) =>
    fit(bounds(slot), center, size, turn);

  let along = values.bStartAtTop ? 1 : 0;
  let next = along;
  let last = along;
  let pause = 0;
  let moving = false;
  // The plate goes down once it rides.
  let pressed = false;

  return {
    resume: () => ({ bStartAtTop: last === 1 }),
    parts: () => {
      const at = top.clone().multiplyScalar(along);
      const riding = (x: number, y: number, z: number) => new Vector3(x, y, z).add(at);
      const parts = Object.fromEntries(
        ["PlatformMesh", "PlateMesh", "PostMesh", "ChainMesh", "HandleMesh"].map((slot) => [
          slot,
          [] as ReturnType<typeof fit>[],
        ]),
      );
      parts.PlatformMesh.push(
        box("PlatformMesh", riding(0, 0, -SLAB / 2), new Vector3(width, depth, SLAB)),
      );
      if (values.bHasFloorPlate)
        parts[plateSlot].push(
          box(plateSlot, riding(0, 0, pressed ? 0.5 : 2.5), new Vector3(55, 55, 5)),
        );
      if (values.bCagePosts) {
        for (const x of [-1, 1])
          for (const y of [-1, 1])
            parts.PostMesh.push(
              box(
                "PostMesh",
                riding(x * (width / 2 - 10), y * (depth / 2 - 10), cage / 2),
                new Vector3(12, 12, cage),
              ),
            );
        parts.PostMesh.push(
          box("PostMesh", riding(0, 0, cage), new Vector3(18, 14, depth), lying()),
        );
      }
      if (values.bHasCallLevers)
        for (const lever of [
          vector(values.BottomLeverOffset as number[]),
          vector(values.TopLeverOffset as number[]).add(top),
        ])
          parts[handleSlot].push(box(handleSlot, lever, new Vector3(18, 18, 90)));
      if (values.bShowChains)
        for (const side of [-1, 1]) {
          const hook = riding(0, side * depth * 0.35, values.bCagePosts ? cage : 0);
          const pulley = hook.clone().setZ(Math.max(0, top.z) + cage + 140);
          parts.ChainMesh.push(...links(bounds("ChainMesh"), hook, pulley, 7));
        }
      return parts;
    },
    act: () => {
      last = 1 - last;
      const pauses = pauseAt > 0 && (pauseAt - along) * (last - pauseAt) > 0.0004;
      next = pauses ? pauseAt : last;
      pause = 0;
      moving = true;
    },
    solids: () => [
      {
        place: {
          at: top
            .clone()
            .multiplyScalar(along)
            .add(new Vector3(0, 0, -SLAB / 2)),
          turn: new Quaternion(),
          scale: new Vector3(1, 1, 1),
        },
        half: new Vector3(width / 2, depth / 2, SLAB / 2),
      },
    ],
    over: () =>
      top
        .clone()
        .multiplyScalar(along)
        .add(new Vector3(width / 5, depth / 5, 160)),
    step: (seconds) => {
      if (!moving) return false;
      if (pause > 0) {
        pause -= seconds;
        if (pause <= 0) next = last;
        return true;
      }
      along = toward(along, next, (number("TravelSpeed") / Math.max(10, top.length())) * seconds);
      if (Math.abs(along - next) <= 0.001) {
        along = next;
        if (next === last) moving = false;
        else pause = number("MidPauseSeconds");
      }
      pressed = moving;
      return true;
    },
  };
};
