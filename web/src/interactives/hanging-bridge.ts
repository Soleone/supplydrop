import { Quaternion, Vector3 } from "three";
import type { MakeBehavior } from "@/interactives/behavior";
import {
  clamp,
  facing,
  fit,
  type Place,
  RandomStream,
  radians,
  UP,
  between,
  vector,
} from "@/interactives/unreal";

const SECTIONS = 10;
const midspan = (along: number) => Math.max(0, 1 - along * along);

/** AHangingBridge: boards and ropes along a sagging span, on one damped spring that dips and rolls under a rider. */
export const hangingBridge: MakeBehavior = (_thing, values, bounds) => {
  const number = (name: string) => values[name] as number;
  const span = number("Span");
  const width = number("DeckWidth");
  const spacing = number("PlankSpacing");
  const rail = number("RailHeight");
  const sag = number("RestSag");
  const wobble = number("WobbleIntensity");
  const end = vector(values.EndPoint as number[]);
  const [from, to] = values.bUseEndPoint
    ? [new Vector3(), end.length() >= 200 ? end : new Vector3(400, 0, 0)]
    : [new Vector3(-span / 2, 0, 0), new Vector3(span / 2, 0, number("EndHeightOffset"))];
  const delta = to.clone().sub(from);
  const long = Math.max(delta.length(), 200);
  const flat = new Vector3(delta.x, delta.y, 0).normalize();
  const axis = flat.lengthSq() ? flat : new Vector3(1, 0, 0);
  const right = UP.clone().cross(axis).normalize();
  const edge = width / 2;
  const plank = bounds("PlankMesh");
  const post = bounds("PostMesh");
  const ropeBounds = bounds("RopeMesh");

  let dip = 0;
  let roll = 0;
  let dipSpeed = 0;
  let rollSpeed = 0;

  const deck = (along: number, across: number, height = 0) => {
    const weight = midspan(along);
    const turn = new Quaternion().setFromAxisAngle(axis, radians(roll * weight));
    return right
      .clone()
      .multiplyScalar(across)
      .addScaledVector(UP, height)
      .applyQuaternion(turn)
      .add(from.clone().lerp(to, (along + 1) / 2))
      .addScaledVector(UP, -(sag + dip) * weight);
  };
  const rope = (a: Vector3, b: Vector3, thick: number) => {
    const along = b.clone().sub(a);
    return fit(
      ropeBounds,
      a.clone().add(b).multiplyScalar(0.5),
      new Vector3(thick, thick, along.length() + 2),
      between(UP, along.normalize()),
    );
  };
  const section = (index: number) => {
    const a = -1 + (2 * index) / SECTIONS;
    const b = a + 2 / SECTIONS;
    const mid = (a + b) / 2;
    const turn = facing(deck(b, 0).sub(deck(a, 0)), deck(mid, edge).sub(deck(mid, -edge)));
    return { a, b, turn, center: deck(mid, 0) };
  };

  return {
    parts: () => {
      const boards: Place[] = [];
      const ropes: Place[] = [];
      const corners: Place[] = [];
      const each = Math.max(1, Math.round(long / SECTIONS / Math.max(spacing, 15)));
      const step = long / (SECTIONS * each);
      const variation = new RandomStream(29);
      for (let index = 0; index < SECTIONS; index++) {
        const { a, b, turn, center } = section(index);
        for (let board = 0; board < each; board++) {
          const local = new Vector3(
            (board - (each - 1) / 2) * step,
            variation.range(-2, 2),
            -5,
          ).applyQuaternion(turn);
          const twist = new Quaternion().setFromAxisAngle(UP, variation.range(-0.004, 0.004));
          boards.push(
            fit(
              plank,
              local.add(center),
              new Vector3(step - 5, width + 8, 10),
              turn.clone().multiply(twist),
            ),
          );
        }
        for (const side of [-1, 1]) {
          const y = side * (edge + 1);
          for (const height of [-9, rail])
            ropes.push(rope(deck(a, y, height), deck(b, y, height), height > 0 ? 5.5 : 7));
          if (index) ropes.push(rope(deck(a, y, -10), deck(a, y, rail + 1), 3.5));
        }
      }
      const upright = facing(axis, right);
      for (const last of [-1, 1])
        for (const side of [-1, 1]) {
          const foot = (last < 0 ? from : to)
            .clone()
            .addScaledVector(axis, last * 15)
            .addScaledVector(right, side * (edge + 8));
          corners.push(
            fit(post, foot.clone().addScaledVector(UP, 48), new Vector3(24, 24, 110), upright),
          );
          for (const height of [-9, rail])
            ropes.push(
              rope(
                deck(last, side * (edge + 1), height),
                foot.clone().addScaledVector(UP, height),
                6,
              ),
            );
        }
      return { PlankMesh: boards, PostMesh: corners, RopeMesh: ropes };
    },
    act: () => {
      dipSpeed += 120;
      rollSpeed += 40;
    },
    walk: [from.clone().addScaledVector(axis, -60), to.clone().addScaledVector(axis, 60)],
    stand: (at) => {
      const local = at.clone().sub(from.clone().add(to).multiplyScalar(0.5));
      const along = (local.dot(axis) * 2) / long;
      if (Math.abs(along) > 1) return new Vector3(at.x, at.y, along < 0 ? from.z : to.z);
      return new Vector3(at.x, at.y, deck(along, local.dot(right)).z);
    },
    solids: () =>
      Array.from({ length: SECTIONS }, (_, index) => {
        const { turn, center } = section(index);
        return {
          place: {
            at: center.addScaledVector(UP.clone().applyQuaternion(turn), -5),
            turn,
            scale: new Vector3(1, 1, 1),
          },
          half: new Vector3(long / (2 * SECTIONS) + 1.5, edge, 5),
        };
      }),
    step: (seconds, person) => {
      let loadDip = 0;
      let loadRoll = 0;
      if (person) {
        const local = person.at.clone().sub(from.clone().add(to).multiplyScalar(0.5));
        const along = local.dot(axis);
        const across = local.dot(right);
        if (Math.abs(along) <= long / 2 && Math.abs(across) <= edge) {
          const weight = 0.55 + 0.45 * midspan((along * 2) / long);
          const stride = Math.sin(along * ((2 * Math.PI) / 160));
          const pace = Math.min(Math.hypot(person.velocity.x, person.velocity.y) / 320, 1);
          loadDip = Math.min(weight * (24 + 13 * pace * stride) * wobble, 52);
          loadRoll = clamp(
            weight * (-9 * clamp((across * 2) / width, -1, 1) + 4 * pace * stride) * wobble,
            -10,
            10,
          );
        }
      }
      if (
        Math.abs(dip - loadDip) <= 0.005 &&
        Math.abs(roll - loadRoll) <= 0.005 &&
        Math.abs(dipSpeed) <= 0.01 &&
        Math.abs(rollSpeed) <= 0.01
      )
        return false;
      for (let time = Math.min(seconds, 0.05); time > 0;) {
        const step = Math.min(time, 1 / 120);
        dipSpeed += ((loadDip - dip) * 84 - dipSpeed * 5.5) * step;
        rollSpeed += ((loadRoll - roll) * 84 - rollSpeed * 5.5) * step;
        dip += dipSpeed * step;
        roll += rollSpeed * step;
        time -= step;
      }
      return true;
    },
  };
};
