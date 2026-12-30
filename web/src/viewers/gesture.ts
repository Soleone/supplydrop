import { MathUtils, type Matrix4, Vector3 } from "three";
import { fps, gripAt, inspection, strikePose, watchCurve } from "./pursuit";
import type { Growth } from "./tendril";

const { smoothstep, euclideanModulo } = MathUtils;
const up = new Vector3(0, 1, 0);

type Goal = { center: Vector3; forward: Vector3; radius: number; wrist: number };

// The approach flexes with the shoulder. The winding stays in the fixed
// target frame so the hand can hold on through several steps of a walk.
function wrap({ center, forward, radius }: Goal, side: Vector3, width: number) {
  return (u: number) => {
    const angle = u * 3 * Math.PI;
    const y = radius * (1.35 * u - 0.675);
    const outer = radius * 1.055 + width * (1 - 0.74 * u);
    const ring = Math.sqrt(outer ** 2 - y ** 2);
    return center
      .clone()
      .addScaledVector(side, ring * Math.cos(angle))
      .addScaledVector(forward, ring * Math.sin(angle))
      .setY(center.y + y);
  };
}

export function performGesture(
  path: Vector3[],
  socket: Matrix4,
  goal: Goal,
  growth: Growth,
  { phase, offset, duration }: { phase: number; offset: number; duration: number },
) {
  const { center, forward, radius } = goal;
  const root = path[0].clone().applyMatrix4(socket);
  const axis = up.clone().transformDirection(socket);
  const side = new Vector3(-forward.z, 0, forward.x);
  const distance = Math.max(radius * 2, root.distanceTo(center));
  const aim = center.clone().sub(root).normalize();
  const contact = center.clone().addScaledVector(aim, -radius);

  // One inspection loop, with the arch trailing the tip. Sample by phase
  // so scrubbing backwards needs no hidden spring history.
  const beat = euclideanModulo(
    phase * Math.max(1, Math.round(duration / 5.5)) + 0.22 * (offset - 0.5),
    1,
  );
  const look = inspection(beat * 5.5);
  const lag = inspection(euclideanModulo(beat * 5.5 - 0.32, 5.5));
  const wave = Math.sin(beat * 4 * Math.PI);
  const tip = root
    .clone()
    .lerp(contact, 0.59 + look.x)
    .addScaledVector(side, distance * (look.z + 0.045 * wave))
    .addScaledVector(up, distance * (look.y + 0.07));
  const base = root.clone().addScaledVector(axis, distance * 0.19);
  const shoulder = root.clone().addScaledVector(axis, distance * 0.46);
  const arch = root
    .clone()
    .lerp(contact, 0.48 + lag.x * 0.45)
    .addScaledVector(side, distance * (0.18 + lag.z - 0.12 * wave))
    .addScaledVector(up, distance * (lag.y - 0.23));
  // Let the anticipation cross the loop boundary. Keep fast attacks
  // short even when the body plays a long take.
  const delta = euclideanModulo(phase - growth.contact / 100 + 0.35, 1) - 0.35;
  if (growth.motion === "Hit") {
    const { draw, brace, reach, recoil } = strikePose(
      MathUtils.clamp(1.875 + delta * Math.max(4, duration), 0, 3.9) * fps,
      0.8,
    );
    tip
      .addScaledVector(aim, -distance * draw * 0.31)
      .addScaledVector(up, distance * (0.33 * draw - 0.21 * recoil))
      .addScaledVector(side, distance * 0.26 * draw)
      .lerp(contact, reach);
    shoulder.addScaledVector(side, -distance * 0.28 * brace);
    arch.addScaledVector(up, distance * (0.38 * brace + 0.14 * reach));
  }
  const neck = tip.clone().addScaledVector(tip.clone().sub(center).normalize(), distance * 0.16);
  const t = delta * Math.max(5, duration) + 0.66;
  const grab = growth.motion === "Grab" ? smoothstep(t, 0, 0.2) - smoothstep(t, 2.38, 3.02) : 0;
  const grip = grab ? gripAt(t) : 0;
  const width = socket.getMaxScaleOnAxis() * goal.wrist;
  const coil = wrap(goal, side, Math.min(radius * 0.5, width));
  if (grab) {
    const entry = coil(0);
    const tangent = coil(0.001).sub(entry).normalize();
    tip.lerp(entry, grab);
    neck.lerp(entry.addScaledVector(tangent, -distance * 0.22), grab);
    arch.addScaledVector(side, radius * grab);
  }
  const lead = watchCurve(root, base, shoulder, arch, neck, tip);
  const inverse = socket.clone().invert();
  // Feed fourteen of the twenty-four links into one and a half turns.
  const split = path.length - 1 - 14 * grip;
  path.forEach((point, i) => {
    if (i > split) point.copy(coil((i - split) / 14));
    else {
      const at = (i / split) * (lead.length - 1);
      const a = Math.floor(at);
      point.copy(lead[a]).lerp(lead[Math.ceil(at)], at - a);
    }
    point.applyMatrix4(inverse);
  });
}
