import { Quaternion, Vector3 } from "three";
import type { MakeBehavior } from "@/interactives/behavior";
import {
  fit,
  lerp,
  links,
  lying,
  type Place,
  rotator,
  toward,
  vector,
} from "@/interactives/unreal";

/** ACounterweightGate: a grate that slides up or a leaf that folds down, on two chains. */
export const counterweightGate: MakeBehavior = (_thing, values, bounds) => {
  const number = (name: string) => values[name] as number;
  const [width, height, thick] = [number("Width"), number("Height"), number("Thickness")];
  const slides = values.Mode === "Portcullis";
  // Empty slots borrow another's mesh.
  const barSlot = values.BarMesh ? "BarMesh" : "LeafMesh";
  const handleSlot = values.HandleMesh ? "HandleMesh" : barSlot;

  let open = values.bStartOpen as boolean;
  let along = open ? 1 : 0;

  const pivot = () =>
    slides
      ? { at: new Vector3(0, 0, (height - 25) * along), turn: new Quaternion() }
      : { at: new Vector3(), turn: rotator([0, -90 * along, 0]) };
  const swung = (place: Place): Place => {
    const { at, turn } = pivot();
    return {
      at: place.at.applyQuaternion(turn).add(at),
      turn: turn.clone().multiply(place.turn),
      scale: place.scale,
    };
  };

  return {
    resume: () => ({ bStartOpen: open }),
    parts: () => {
      const parts: Record<string, Place[]> = {
        LeafMesh: [],
        BarMesh: [],
        ChainMesh: [],
        HandleMesh: [],
      };
      const bar = (center: Vector3, size: Vector3, turn?: Quaternion) =>
        parts[barSlot].push(swung(fit(bounds(barSlot), center, size, turn)));
      if (slides) {
        bar(new Vector3(0, 0, height - 12), new Vector3(thick, 20, width), lying());
        bar(new Vector3(0, 0, 18), new Vector3(thick, 18, width), lying());
        const count = number("BarCount");
        for (let i = 0; i < count; i++)
          bar(
            new Vector3(0, lerp(-width * 0.45, width * 0.45, i / (count - 1)), height / 2),
            new Vector3(12, 12, height),
          );
      } else
        parts.LeafMesh.push(
          swung(
            fit(
              bounds("LeafMesh"),
              new Vector3(0, 0, height / 2),
              new Vector3(thick, width, height),
            ),
          ),
        );
      if (values.bHasLever)
        parts[handleSlot].push(
          fit(bounds(handleSlot), vector(values.LeverOffset as number[]), new Vector3(18, 18, 90)),
        );
      const { at, turn } = pivot();
      const hook = new Vector3(0, 0, slides ? height - 12 : height * 0.85)
        .applyQuaternion(turn)
        .add(at);
      const pulley = new Vector3(
        0,
        0,
        slides ? Math.max(height * 1.9, hook.z + 10) : height * 1.05,
      );
      for (const side of [-1, 1]) {
        const beside = new Vector3(0, side * width * (slides ? 0.4 : 0.45), 0);
        parts.ChainMesh.push(
          ...links(bounds("ChainMesh"), hook.clone().add(beside), pulley.clone().add(beside), 7),
        );
      }
      return parts;
    },
    act: () => {
      open = !open;
    },
    solids: () => [
      {
        place: swung({
          at: new Vector3(0, 0, height / 2),
          turn: new Quaternion(),
          scale: new Vector3(1, 1, 1),
        }),
        half: new Vector3(thick / 2, width / 2, height / 2),
      },
    ],
    over: () => new Vector3(slides ? 0 : height * 0.55, 0, height + 60),
    step: (seconds) => {
      const goal = open ? 1 : 0;
      if (along === goal) return false;
      along = toward(along, goal, seconds / Math.max(0.1, number("MoveSeconds")));
      if (Math.abs(along - goal) <= 0.001) along = goal;
      return true;
    },
  };
};
