import { CubicBezierCurve3, MathUtils, Vector3 } from "three";
import type { Person } from "@/interactives/behavior";
import type { Values } from "@/interactives/settings";
import { pointToViewer } from "@/interactives/unreal";
import { inspection, joints, swing, watchCurve, type Attack } from "@/viewers/pursuit";
import { makeArm } from "@/viewers/pursuit-rig";

const { smoothstep, clamp } = MathUtils;
const root = new Vector3();
const base = new Vector3(0, 1.32, 0);
const shoulder = new Vector3(0, 2.6, -0.45);
const side = (v: Vector3) => new Vector3(-v.z, 0, v.x);

// Same damped springs as Pursuit Tentacle. Sample the midpoint of a moving goal.
function spring(hz: number) {
  const decay = 2 * Math.PI * hz * 0.64;
  const omega = 2 * Math.PI * hz * Math.sqrt(1 - 0.64 ** 2);
  const position = new Vector3(),
    velocity = new Vector3();
  let previous: Vector3 | undefined;
  return (goal: Vector3, dt: number, limit: number) => {
    if (!previous) position.copy(goal);
    const mid = goal.clone().lerp(previous ?? goal, 0.5);
    previous = goal.clone();
    const a = position.sub(mid);
    const b = velocity.clone().addScaledVector(a, decay).divideScalar(omega);
    const c = Math.cos(omega * dt),
      s = Math.sin(omega * dt),
      e = Math.exp(-decay * dt);
    velocity
      .copy(b)
      .multiplyScalar(omega * c - decay * s)
      .addScaledVector(a, -omega * s - decay * c)
      .multiplyScalar(e);
    position.multiplyScalar(c).addScaledVector(b, s).multiplyScalar(e).add(mid);
    return position.clone().sub(goal).clampLength(0, limit);
  };
}

function grab(target: Vector3, radius: number, heading: Vector3, turns: number, t: number) {
  const close = clamp((t - 0.2) / 0.46, 0, 1);
  const grip = close ** 3 * (4 - 3 * close) - smoothstep(t, 1.88, 2.38);
  const span = (5 + turns) / 12;
  const split = 1 - span * grip;
  const outer = radius + 0.12 * 0.85;
  const height = Math.min(outer * 0.8, Math.max(0.37, radius * 0.52));
  const flank = side(heading).negate();
  const coil = (f: number) => {
    const angle = 2 * Math.PI * turns * f;
    return target
      .clone()
      .addScaledVector(flank, outer * Math.cos(angle))
      .addScaledVector(heading, outer * Math.sin(angle))
      .setY(target.y + height * (2 * f - 1));
  };
  const start = coil(0);
  const curve = new CubicBezierCurve3(
    root,
    new Vector3(0, clamp(start.y + 2.35, 1.2, 4.1), 0),
    start.clone().addScaledVector(coil(0.001).sub(start).normalize(), -1.1),
    start,
  );
  return (u: number) => (u > split ? coil((u - split) / span) : curve.getPoint(u / split));
}

// The preview starts deployed, with a player already in view. No level traces or gameplay effects.
export function makeSnare(values: Values, wave = 0.12) {
  const action: Attack = values.Attack === "Barbs" ? "Axe" : (values.Attack as Attack);
  const { arm, bend } = makeArm("Ambush", action);
  const head = Number(values.TipWeight),
    weight = Number(values.MotionWeight);
  const delay = Number(values.Delay);
  const follow = spring(1.25),
    drift = spring(0.69);
  const intent = new Vector3(),
    look = new Vector3();
  const forward = new Vector3(1, 0, 0),
    heading = new Vector3();
  let previous: Vector3 | undefined;
  const resume = values.lastAttack === values.Attack;
  if (resume) heading.fromArray(values.heading as number[]);
  let time = resume ? Number(values.time) : 0,
    still = 0,
    watching = 0,
    elapsed = resume ? Number(values.elapsed) : -1;
  let phase = "Tracking";
  const act = () => {
    if (elapsed >= 0) return;
    elapsed = 0;
    watching = 0;
    heading.copy(forward);
  };

  function step(dt: number, person: Person | null) {
    const target = person
      ? pointToViewer(person.at).add(new Vector3(0, person.height / 200, 0))
      : new Vector3(4, 0.9, 0);
    const radius = (person?.radius ?? 34) / 100;
    forward.copy(target).setY(0).normalize();
    time += dt;
    if (elapsed < 0 && delay > 0) {
      watching += dt;
      if (watching >= delay) act();
    }
    const grabbing = action === "Grab";
    if (elapsed >= 0) {
      elapsed += dt;
      if (elapsed >= (grabbing ? 3.02 : 2.36)) elapsed = -1;
    }
    still =
      previous && phase === "Tracking" && target.distanceTo(previous) <= 0.35 * dt ? still + dt : 0;
    previous = target;
    const response = 1 - Math.exp(-10 * dt);
    intent.lerp(inspection(still % 5.5).multiplyScalar(Number(values.Curiosity)), response);
    look.lerp(intent, response);
    const contact = target.clone().addScaledVector(forward, -radius);
    const size = Math.min(6.5, contact.length());
    const aim = contact
      .clone()
      .multiplyScalar(0.66 + look.x)
      .addScaledVector(side(forward), size * (0.07 + look.z));
    aim.y += size * (0.13 - 0.09 * head + look.y);
    const tip = aim.clone().addScaledVector(follow(target, dt, size * 0.16), 0.36 * head);
    tip.addScaledVector(forward, Math.min(0, contact.sub(tip).dot(forward) - 0.12));
    const neck = tip
      .clone()
      .addScaledVector(tip.clone().sub(target).normalize(), tip.length() * 0.19);
    const arch = aim
      .clone()
      .multiplyScalar(0.5)
      .addScaledVector(drift(aim, dt, 0.85), 0.76 * weight);
    arch.y += 1.75 - 0.6 * weight;
    arch.z -= 0.48;
    const centers = watchCurve(root, base, shoulder, arch, neck, tip);
    const total = centers.reduce(
      (length, p, i) => length + (i ? p.distanceTo(centers[i - 1]) : 0),
      0,
    );
    const next = tip.clone();
    let d = 0;
    for (let i = joints - 2; i > 0; i--) {
      // The wave runs back from the tip and fades at both ends.
      d += centers[i].distanceTo(next);
      next.copy(centers[i]);
      const a = d / 1.35 - 3 * time;
      const fade = smoothstep(Math.min(d, total - d), 0.35, 3.3);
      centers[i].addScaledVector(
        new Vector3(0.8 * Math.cos(a), Math.sin(a), 0.8 * Math.sin(d / 1.85 - 2.2 * time)),
        wave * fade,
      );
    }
    const t = elapsed;
    phase = "Tracking";
    if (t >= 0) {
      const axe = action === "Axe";
      const finish = grabbing ? 2.38 : 1.72;
      const blend =
        smoothstep(t, 0, grabbing ? 0.23 : 0.45) * (1 - smoothstep(t, finish, finish + 0.64));
      let pose;
      if (grabbing) {
        pose = grab(target, radius, heading, Number(values.SnapTurns), t);
        phase = t < 0.66 ? "Wrapping" : t < 1.88 ? "Holding" : "Recovering";
      } else {
        const { curve, end } = swing(root, target, radius, axe, head, t);
        pose = (u: number) =>
          u <= 0.75 ? curve.getPoint(u / 0.75) : curve.v3.clone().lerp(end, (u - 0.75) * 4);
        phase =
          t < (axe ? 0.78 + 0.1 * head : 0.57)
            ? "Windup"
            : t < (axe ? 1.34 + 0.17 * head : 1.12)
              ? "Striking"
              : "Recovering";
      }
      centers.forEach((point, i) => {
        const u = i / (joints - 1);
        point.lerp(pose(u), blend);
        if (grabbing) point.addScaledVector(heading, -2.4 * blend * (1 - blend) * u ** 3);
      });
    }
    if (arm.morphTargetInfluences) {
      const morph = smoothstep(t, 0.12, 0.56) - smoothstep(t, 1.56, 2.09);
      const mix =
        action === "Spike" ? Number(values.SpikeFlare) : Number(values.Attack === "Barbs");
      arm.morphTargetInfluences[0] = morph * (1 - mix);
      arm.morphTargetInfluences[1] = morph * mix;
    }
    // The room's blade approaches from the right. Here the socket is on the left.
    bend(centers, undefined, action === "Axe" ? Math.PI : 0);
    arm.updateMatrixWorld();
    return true;
  }
  step(0, null);
  return {
    arm,
    step,
    act,
    phase: () => phase,
    resume: () => ({ lastAttack: values.Attack, elapsed, time, heading: heading.toArray() }),
    parts: () => ({}),
    walk: [new Vector3(400, -175, 0), new Vector3(400, 175, 0)] as [Vector3, Vector3],
  };
}
