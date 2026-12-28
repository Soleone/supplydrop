import { type Box3, Matrix4, Vector3 } from "three";
import type { Values } from "./settings";
import type { MakeBehavior } from "@/interactives/behavior";
import {
  clamp,
  easeOut,
  lerp,
  type Place,
  rotator,
  smoothStep,
  vector,
} from "@/interactives/unreal";

export function partTransform(values: Values): Place {
  return {
    at: vector(values["Part.RelativeLocation"] as number[]),
    turn: rotator(values["Part.RelativeRotation"] as number[]),
    scale: vector(values["Part.RelativeScale3D"] as number[]),
  };
}

export function partBounds(values: Values, part: Box3) {
  const { turn, scale } = partTransform(values);
  return part.clone().applyMatrix4(new Matrix4().makeRotationFromQuaternion(turn).scale(scale));
}

/** Work in Frame space. Pivot is an offset from the part origin, in the frame's axes. */
export function snapPart(values: Values, frame: Box3, part: Box3, onTop: boolean): Values {
  const box = partBounds(values, part);
  const center = box.getCenter(new Vector3());
  const location = frame.getCenter(new Vector3()).sub(center);
  if (onTop) location.z = frame.max.z - box.min.z;
  const [roll, pitch, yaw] = (values["Motion.Turns"] as number[]).map(Math.abs);
  const pivot = center.clone();
  if (yaw > Math.max(roll, pitch)) {
    if (box.max.y - box.min.y > box.max.x - box.min.x) pivot.y = box.min.y;
    else pivot.x = box.min.x;
  } else {
    if (roll > pitch) pivot.y = box.min.y;
    else pivot.x = box.min.x;
    if (onTop) pivot.z = box.min.z;
  }
  return {
    ...values,
    "Part.RelativeLocation": location.toArray(),
    "Motion.Pivot": pivot.toArray(),
  };
}

const SETTLE_SECONDS = 0.09;

/** AMovingPart and FMotion: a part slides and turns around its hinge. */
export const movingPart: MakeBehavior = (thing, values) => {
  const own = <T>(name: string) => values[`Motion.${name}`] as T;
  const moves = vector(own<number[]>("Moves"));
  const turns = rotator(own<number[]>("Turns"));
  const pivot = vector(own<number[]>("Pivot"));
  const moveSeconds = own<number>("MoveSeconds");
  const snapAtEnd = own<boolean>("bSnapAtEnd");
  const breakSeconds = own<number>("BreakFreeSeconds");
  const shoves = own<number>("BreakFreeShoves");
  const share = own<number>("BreakFreeShare");

  let progress = values.bStartsMoved ? 1 : 0;
  let target = progress;
  let breaking = false;
  let settling = 0;

  const shape = () => {
    if (!breaking) {
      if (!snapAtEnd) return smoothStep(0, 1, progress);
      // Eases over the detent, then its weight carries it into the stop.
      const travel = target > 0 ? progress : 1 - progress;
      const eased =
        travel < 0.82
          ? 0.76 * smoothStep(0, 0.82, travel)
          : lerp(0.76, 1, ((travel - 0.82) / (1 - 0.82)) ** 2);
      return target > 0 ? eased : 1 - eased;
    }
    const time = progress * (breakSeconds + moveSeconds);
    if (time < breakSeconds) {
      const slot = (time / breakSeconds) * shoves;
      const shove = Math.floor(slot);
      const jerk = easeOut(clamp((slot - shove) * 4, 0, 1), 3);
      const parts = (shove * (shove + 1)) / 2 + (shove + 1) * jerk;
      return (share * parts) / ((shoves * (shoves + 1)) / 2);
    }
    const free = (time - breakSeconds) / Math.max(moveSeconds, 0.01);
    return lerp(share, 1, easeOut(Math.min(free, 1), 2));
  };

  const placed = (at: number[]): Place => ({
    at: vector(at),
    turn: turns.clone().set(at[3], at[4], at[5], at[6]),
    scale: vector(at.slice(7)),
  });
  const rests = Object.fromEntries(thing.slots.map(({ name, at }) => [name, placed(at)]));

  if ("Part.RelativeLocation" in values) rests.Part = partTransform(values);

  const posed = (rest: Place): Place => {
    const eased = shape();
    let swing = eased;
    if (progress === target && settling > 0) {
      // The stop gives once under the impact, then pulls it back.
      const time = SETTLE_SECONDS - settling;
      const give =
        time < 0.025 ? easeOut(time / 0.025, 2) : 1 - smoothStep(0.025, SETTLE_SECONDS, time);
      swing += (target > 0 ? 0.025 : -0.025) * give;
    }
    const turn = turns
      .clone()
      .identity()
      .slerp(turns, clamp(swing, 0, 1));
    // slerp stops at 1, and the stop's give goes a little past it.
    if (swing > 1)
      turn.multiply(
        turns
          .clone()
          .identity()
          .slerp(turns, swing - 1),
      );
    return {
      at: rest.at
        .clone()
        .add(pivot)
        .add(pivot.clone().negate().applyQuaternion(turn))
        .addScaledVector(moves, eased),
      turn: turn.multiply(rest.turn),
      scale: rest.scale,
    };
  };

  return {
    resume: () => ({ bStartsMoved: target === 1 }),
    parts: () => ({ Frame: [rests.Frame], Part: [posed(rests.Part)] }),
    act: () => {
      target = 1 - target;
      breaking = target === 1 && breakSeconds > 0;
      settling = snapAtEnd && !breaking ? SETTLE_SECONDS : 0;
    },
    step: (seconds) => {
      if (progress === target && settling <= 0) return false;
      const whole = Math.max(moveSeconds + (breaking ? breakSeconds : 0), 0.01);
      const left = Math.abs(target - progress) * whole;
      const by = seconds / whole;
      progress =
        target > progress ? Math.min(target, progress + by) : Math.max(target, progress - by);
      if (progress === target) settling = Math.max(0, settling - Math.max(0, seconds - left));
      return true;
    },
  };
};

/** How far the part's bounds sink below where they rest once it has moved, such as a hatch that drops open (cm). */
export const dropOf: (...args: Parameters<MakeBehavior>) => number = (thing, values, bounds) => {
  const lowest = (moved: boolean) => {
    const { Part } = movingPart(thing, { ...values, bStartsMoved: moved }, bounds).parts();
    const { min, max } = bounds("Part");
    return Math.min(
      ...[min.x, max.x].flatMap((x) =>
        [min.y, max.y].flatMap((y) =>
          [min.z, max.z].map(
            (z) =>
              new Vector3(x, y, z).multiply(Part[0].scale).applyQuaternion(Part[0].turn).z +
              Part[0].at.z,
          ),
        ),
      ),
    );
  };
  return lowest(false) - lowest(true);
};
