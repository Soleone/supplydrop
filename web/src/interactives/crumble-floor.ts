import { Quaternion, Vector3 } from "three";
import type { MakeBehavior } from "@/interactives/behavior";
import { fit, turnAround, UP } from "@/interactives/unreal";

const GAP = 4;
/** Where what is gone goes, so the balls on it fall. */
const AWAY = new Vector3(0, 0, -100_000);

/** ACrumbleFloor: planks that shake, then are gone. Another click makes them whole. */
export const crumbleFloor: MakeBehavior = (_thing, values, bounds) => {
  const [width, long, thick] = ["Width", "Length", "Thickness"].map((n) => values[n] as number);
  const count = values.PlankCount as number;
  const each = Math.max(10, (width - GAP * (count - 1)) / count);

  let left: number | null = null;
  const gone = () => left !== null && left <= 0;
  const shaken = () => {
    if (left === null || left === values.WarningDelay) return new Vector3();
    const shake = Math.sin(left * 75) * 2.5;
    return new Vector3(shake, 0, -Math.abs(shake) * 0.5);
  };

  return {
    parts: () => ({
      PlankMesh: gone()
        ? []
        : Array.from({ length: count }, (_, i) =>
            fit(
              bounds("PlankMesh"),
              new Vector3(0, -width / 2 + each / 2 + i * (each + GAP), -thick / 2).add(shaken()),
              new Vector3(each, long, thick),
              turnAround(UP, 90),
            ),
          ),
    }),
    act: () => {
      left = left === null ? (values.WarningDelay as number) : null;
    },
    solids: () => [
      {
        place: {
          at: gone() ? AWAY : new Vector3(0, 0, -thick / 2),
          turn: new Quaternion(),
          scale: new Vector3(1, 1, 1),
        },
        half: new Vector3(long / 2, width / 2, thick / 2),
      },
    ],
    ground: -200,
    over: () => new Vector3(0, 0, 160),
    step: (seconds) => {
      if (left === null || left <= 0) return false;
      left -= seconds;
      return true;
    },
  };
};
