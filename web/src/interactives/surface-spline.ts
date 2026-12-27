import { Vector3 } from "three";
import type { MakeBehavior } from "@/interactives/behavior";
import {
  between,
  clamp,
  fit,
  lerp,
  type Place,
  RandomStream,
  rotator,
  turnAround,
  UP,
  vector,
} from "@/interactives/unreal";

/** The curve of a USplineComponent through points, read by the distance along it. */
function curve(points: Vector3[]) {
  const last = points.length - 1;
  const tangents = points.map((point, i) => {
    const before = points[Math.max(i - 1, 0)];
    const after = points[Math.min(i + 1, last)];
    const across = after.clone().sub(before);
    return i === 0 || i === last
      ? across
      : point.clone().set(across.x, across.y, across.z).multiplyScalar(0.5);
  });
  // Cubic Hermite between points i and i + 1.
  const at = (i: number, t: number) => {
    const [t2, t3] = [t * t, t * t * t];
    return points[i]
      .clone()
      .multiplyScalar(2 * t3 - 3 * t2 + 1)
      .addScaledVector(tangents[i], t3 - 2 * t2 + t)
      .addScaledVector(tangents[i + 1], t3 - t2)
      .addScaledVector(points[i + 1], 3 * t2 - 2 * t3);
  };
  const speed = (i: number, t: number) =>
    points[i]
      .clone()
      .sub(points[i + 1])
      .multiplyScalar(6 * t * t - 6 * t)
      .addScaledVector(tangents[i], 3 * t * t - 4 * t + 1)
      .addScaledVector(tangents[i + 1], 3 * t * t - 2 * t);
  const samples = [
    [0, 0.5688889],
    [-0.5384693, 0.47862867],
    [0.5384693, 0.47862867],
    [-0.90617985, 0.23692688],
    [0.90617985, 0.23692688],
  ];
  const lengthTo = (i: number, t: number) =>
    samples.reduce(
      (sum, [where, weight]) => sum + speed(i, (t / 2) * (1 + where)).length() * weight,
      0,
    ) *
    (t / 2);
  // Unreal looks distances up in a table with ten steps between points.
  const table: { distance: number; key: number }[] = [];
  let total = 0;
  for (let i = 0; i < last; i++) {
    for (let step = 0; step < 10; step++)
      table.push({ distance: total + (step ? lengthTo(i, step / 10) : 0), key: i + step / 10 });
    total += lengthTo(i, 1);
  }
  table.push({ distance: total, key: last });
  const keyAt = (distance: number) => {
    const next = table.findIndex((entry) => entry.distance > distance);
    if (next < 0) return last;
    if (next === 0) return 0;
    const [a, b] = [table[next - 1], table[next]];
    return lerp(a.key, b.key, (distance - a.distance) / (b.distance - a.distance));
  };
  const split = (distance: number) => {
    const key = keyAt(distance);
    const i = Math.min(Math.floor(key), last - 1);
    return [i, key - i] as const;
  };
  return {
    length: total,
    at: (distance: number) => at(...split(distance)),
    along: (distance: number) => speed(...split(distance)).normalize(),
  };
}

/** ASurfaceSpline: pieces and leaves along a curve. It doesn't move. */
export const surfaceSpline: MakeBehavior = (thing, values, bounds) => {
  const kind = values.Kind as string;
  const preset = <T>(name: string) => values[`Kit.${kind}.${name}`] as T;
  const line = curve((thing.points ?? []).map(vector));
  const thickness = values.ThicknessScale as number;
  const start = preset<number>("StartDiameter") * thickness;
  const end = preset<number>("EndDiameter") * thickness;
  const seed = values.Seed as number;

  const segments: Place[] = [];
  const count = Math.max(1, Math.round(line.length / Math.max(preset<number>("SegmentLength"), 5)));
  const step = line.length / count;
  const random = new RandomStream(seed);
  const jitter = preset<number>("ScaleJitter");
  const rolls = preset<number>("RollJitter");
  for (let i = 0; i < count; i++) {
    const a = line.at(i * step);
    const b = line.at(Math.min((i + 1) * step, line.length));
    const along = b.clone().sub(a);
    const long = along.length();
    if (long < 1e-4) continue;
    const thick =
      lerp(start, end, count > 1 ? i / (count - 1) : 0) *
      (jitter > 0 ? random.range(1 - jitter, 1 + jitter) : 1);
    const roll = rolls > 0 ? random.range(-rolls, rolls) : 0;
    segments.push(
      fit(
        bounds(`Kit.${kind}.SegmentMesh`),
        a.add(b).multiplyScalar(0.5),
        new Vector3(thick, thick, long * 1.1),
        between(UP, along.divideScalar(long)).multiply(turnAround(UP, roll)),
      ),
    );
  }

  const leaves: Place[] = [];
  const chance = preset<number>("AttachmentChance");
  if (preset<string>("AttachmentMesh") && chance > 0) {
    const gap = Math.max(preset<number>("AttachmentSpacing"), 10);
    const pick = new RandomStream(seed + 313);
    for (let i = 1; i <= Math.floor(line.length / gap); i++) {
      if (pick.fraction() > chance) continue;
      const distance = clamp((i - 0.5 + pick.range(-0.25, 0.25)) * gap, 0, line.length);
      const taper = lerp(1, end / Math.max(start, 1), distance / line.length);
      let turn;
      if (preset<boolean>("bOrientAttachmentsToUp")) {
        const [pitch, yaw, roll] = ATTACHMENT_ORDER.map(([low, high]) => pick.range(low, high));
        turn = rotator([roll, pitch, yaw]);
      } else turn = between(UP, line.along(distance));
      leaves.push({
        at: line.at(distance),
        turn,
        scale: vector(preset<number[]>("AttachmentScale")).multiplyScalar(
          taper * pick.range(0.8, 1.25),
        ),
      });
    }
  }
  return {
    parts: () => ({
      [`Kit.${kind}.SegmentMesh`]: segments,
      [`Kit.${kind}.AttachmentMesh`]: leaves,
    }),
    act: () => {},
    step: () => false,
  };
};

const ATTACHMENT_ORDER = [
  [-20, 20],
  [0, 360],
  [-20, 20],
];
