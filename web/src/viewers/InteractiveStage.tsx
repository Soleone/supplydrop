import { Box3, Vector3 } from "three";
import type { Values } from "@/interactives/settings";
import { pointToViewer } from "@/interactives/unreal";

/** Preview scenery only. These never become game components or collision bodies. */
export function InteractiveStage({ type, values }: { type: string; values: Values }) {
  const width = Number(values.Width) / 100;
  if (type === "CrumbleFloor") {
    const length = Number(values.Length) / 100;
    const top = -Number(values.Thickness) / 100;
    return (
      <group>
        {[-1, 1].map((side) => (
          <group key={side} position={[side * length * 0.46, 0, 0]}>
            <Beam at={[0, top - 0.06, 0]} size={[0.12, 0.12, width + 0.16]} />
            {[-1, 1].map((end) => (
              <Beam
                key={end}
                at={[0, (top - 2.12) / 2, end * width * 0.46]}
                size={[0.1, 2 + top - 0.12, 0.1]}
              />
            ))}
          </group>
        ))}
      </group>
    );
  }
  const height = (Number(values.Height) / 100) * (values.Mode === "Portcullis" ? 1.9 : 1.05);
  const thickness = Number(values.Thickness) / 100;
  const lever = pointToViewer(new Vector3().fromArray(values.LeverOffset as number[]));
  const stand = lever.y - 0.45;
  return (
    <group>
      {values.bHasLever && stand > 0 && (
        <Beam at={[lever.x, stand / 2, lever.z]} size={[0.24, stand, 0.24]} />
      )}
      <Beam at={[0, height + 0.06, 0]} size={[thickness, 0.12, width + 0.42]} />
      {[-1, 1].map((side) => (
        <Beam
          key={side}
          at={[0, height / 2, side * (width / 2 + 0.12)]}
          size={[thickness, height, 0.14]}
        />
      ))}
    </group>
  );
}

function Beam({ at, size }: { at: [number, number, number]; size: [number, number, number] }) {
  return (
    <mesh position={at}>
      <boxGeometry args={size} />
      <meshStandardMaterial transparent opacity={0.35} depthWrite={false} />
    </mesh>
  );
}

export function travelBounds(type: string, values: Values, travel?: Box3) {
  if (travel) return new Box3(pointToViewer(travel.min), pointToViewer(travel.max));
  if (type === "CounterweightGate") {
    const h = Number(values.Height) / 100;
    const w = Number(values.Width) / 200;
    const t = Number(values.Thickness) / 200;
    const slides = values.Mode === "Portcullis";
    const radius = Math.hypot(h, t);
    return new Box3(
      new Vector3(-t, -t, -w),
      new Vector3(slides ? t : radius, slides ? 2 * h - 0.25 : radius, w),
    );
  }
  if (type === "Elevator") {
    const top = pointToViewer(new Vector3().fromArray(values.TopOffset as number[]));
    const x = Number(values.PlatformWidth) / 200;
    const z = Number(values.PlatformDepth) / 200;
    const box = new Box3(
      new Vector3(-x, -0.18, -z),
      new Vector3(x, values.bCagePosts ? Number(values.CageHeight) / 100 + 0.09 : 0.05, z),
    );
    return box.union(box.clone().translate(top));
  }
}
