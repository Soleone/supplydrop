import { Box3, Vector3 } from "three";
import { partTransform, partBounds } from "./moving-part";
import type { Values } from "./settings";
import { rotator, vector } from "./unreal";

export type MotionPreset = "Swing" | "Slide" | "Lift";

export function motionKind(values: Values) {
  const [x, y, z] = values["Motion.Moves"] as number[];
  const turns = (values["Motion.Turns"] as number[]).some(Boolean);
  if (turns && !x && !y && !z) return "Swing";
  if (!turns && !x && y && !z) return "Slide";
  if (!turns && !x && !y && z) return "Lift";
  return "Custom";
}

/** Change only the two Unreal motion fields. Keep the aligned rest pose and pivot. */
export function applyMotion(
  values: Values,
  own: Values,
  preset: MotionPreset,
  bounds: Box3,
): Values {
  const size = partBounds(values, bounds).getSize(new Vector3());
  const turns = own["Motion.Turns"] as [number, number, number];
  return {
    ...values,
    "Motion.Moves": [
      0,
      preset === "Slide" ? Math.ceil(size.y) + 5 : 0,
      preset === "Lift" ? Math.ceil(size.z) + 5 : 0,
    ],
    "Motion.Turns": preset === "Swing" ? (turns.some(Boolean) ? turns : [0, 0, 90]) : [0, 0, 0],
  };
}

/** Shift a panel in front of the jamb or a flat lid above the rim, leaving 1 cm of clearance. */
export function clearFrame(values: Values, frame: Box3, part: Box3): Values {
  const box = partBounds(values, part);
  const location = partTransform(values).at;
  const size = box.getSize(new Vector3());
  const axis = motionKind(values) === "Slide" && size.z < size.x ? "z" : "x";
  if (location[axis] + box.max[axis] > frame.min[axis]) {
    location[axis] = Math.max(location[axis], frame.max[axis] - box.min[axis] + 1);
  }
  return { ...values, "Part.RelativeLocation": location.toArray() };
}

/** Follow the corner that travels furthest. Include intermediate poses in the camera bounds. */
export function motionGuide(values: Values, bounds: Box3) {
  const { at: origin, turn: rotation, scale } = partTransform(values);
  const pivot = vector(values["Motion.Pivot"] as number[]);
  const moves = vector(values["Motion.Moves"] as number[]);
  const turns = rotator(values["Motion.Turns"] as number[]);

  const hinge = origin.add(pivot);
  const corners = [bounds.min.x, bounds.max.x].flatMap((x) =>
    [bounds.min.y, bounds.max.y].flatMap((y) =>
      [bounds.min.z, bounds.max.z].map((z) =>
        new Vector3(x, y, z).multiply(scale).applyQuaternion(rotation).sub(pivot),
      ),
    ),
  );
  const travel = new Box3();
  const paths = corners.map(() => [] as Vector3[]);
  for (let i = 0; i <= 24; i++) {
    const t = i / 24;
    const turn = turns.clone().identity().slerp(turns, t);
    corners.forEach((corner, index) => {
      const point = corner.clone().applyQuaternion(turn).add(hinge).addScaledVector(moves, t);
      travel.expandByPoint(point);
      paths[index].push(point);
    });
  }
  const distance = (path: Vector3[]) => path[0].distanceToSquared(path.at(-1)!);
  // On a slide every corner travels equally far. Mark the leading edge.
  const translates = Math.abs(turns.w) > 0.999999;
  const path = paths.reduce((best, line) => {
    if (translates) return line[0].dot(moves) > best[0].dot(moves) ? line : best;
    return distance(line) > distance(best) ? line : best;
  });
  return { travel, path: distance(path) > 0.0001 ? path : [] };
}
