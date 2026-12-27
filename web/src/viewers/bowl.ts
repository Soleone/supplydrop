import { type Box3, Vector3 } from "three";
import { pointToViewer } from "@/interactives/unreal";

/** A bowl around a hatch that leads what falls in onto it, as triangles in the viewer. */
export function bowlShape(box: Box3) {
  // Its hole, then its rim.
  const corners = [0, 80].flatMap((out) =>
    [
      [box.min.x - out, box.min.y - out],
      [box.max.x + out, box.min.y - out],
      [box.max.x + out, box.max.y + out],
      [box.min.x - out, box.max.y + out],
    ].map(([x, y]) => pointToViewer(new Vector3(x, y, box.max.z + out * 0.7))),
  );
  const vertices = new Float32Array(corners.flatMap(({ x, y, z }) => [x, y, z]));
  const indices = new Uint32Array(
    [0, 1, 2, 3].flatMap((i) => {
      const next = (i + 1) % 4;
      return [i, next, next + 4, i, next + 4, i + 4];
    }),
  );
  return { vertices, indices };
}
