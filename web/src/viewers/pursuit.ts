import { CatmullRomCurve3, CubicBezierCurve3, MathUtils, Vector3 } from "three";

export const attacks = ["Grab", "Spike", "Axe"] as const;
export type Attack = (typeof attacks)[number];

export type Trial = {
  arms: "All" | Attack;
  barbs: boolean;
  flare: number;
  cues?: Partial<Record<Attack, number>>;
  mode: "Wrap" | "Chase" | "Track" | "Strike" | "Ambush";
  shape: "Orb" | "Canister";
  radius: number;
  turns: number;
  weight: number;
  headWeight: number;
  curiosity: number;
  bulbousTip: boolean;
};

export const fps = 24;
export const joints = 145;
export const restLength = 2;
export const posts = [-3.95, 0, 3.95];
const socketX = -6;
function outside(p: Vector3, x: number, clearance: number) {
  const dx = p.x - x;
  const d = Math.hypot(dx, p.z);
  if (d >= clearance) return;
  p.x = x + clearance * (d ? dx / d : 1);
  p.z *= clearance / (d || 1);
}

export const duration = 12;
const count = duration * fps;
const { smoothstep, clamp } = MathUtils;
const { sin, cos, PI } = Math;
const tube = 0.105;

// The target travels ahead of the tip. Its actual track, including a player's edits,
// is the route the arm takes through the room.
const flight = new CatmullRomCurve3(
  [
    [-6, 1.55, -1.55],
    [-5.4, 1.8, -2.5],
    [-3.6, 2.55, -3],
    [-2, 1.5, -1.6],
    [-1.9, 1.25, 1.8],
    [0, 2, 3],
    [1.94, 2.65, 1.5],
    [2, 1.8, -1.4],
    [3.6, 1.25, -3],
    [6.04, 2, -1.7],
    [6.14, 2.45, 2.6],
  ].map(([x, y, z]) => new Vector3(x, y, z)),
);

export function demo(mode: Trial["mode"], manual = false) {
  return Array.from({ length: count + 1 }, (_, frame) => {
    const t = frame / fps;
    if (mode === "Chase") {
      const p = flight.getPointAt(smoothstep(t, 0, 7.1));
      p.y += 0.72 * smoothstep(t, 8.5, 9.25) * smoothstep(-t, -10, -9.25);
      return p;
    }
    const phase = (2 * PI * t) / duration;
    if (mode === "Ambush") {
      if (manual) return new Vector3(0, 1.55, 0.48);
      const lift = smoothstep(t, 2.92, 3.48) - smoothstep(t, 3.72, 4.12);
      const dodge = smoothstep(t, 6.55, 7.35) - smoothstep(t, 10.6, 11.65);
      return new Vector3(
        -0.38 * lift + 0.4 * dodge,
        1.55 + 0.86 * lift + 0.22 * dodge,
        0.48 - 0.55 * lift,
      );
    }
    if (mode === "Track") {
      // Leave time for a second, closer look before the target darts away.
      const cross = smoothstep(t, 3.8, 5.1);
      const rise = smoothstep(t, 7.5, 8.7);
      const back = smoothstep(t, 10.1, 11.8);
      return new Vector3(
        1.6 + 0.9 * cross - 1.65 * rise + 0.75 * back,
        1.65 - 0.35 * cross + 1.65 * rise - 1.3 * back,
        -1.1 + 2.65 * cross - 1.75 * rise - 0.9 * back,
      );
    }
    if (mode === "Strike")
      return new Vector3(1.8 + 0.42 * sin(phase), 1.65 + 0.36 * sin(phase * 2), 1.25 * cos(phase));
    return new Vector3(
      1.3 + 0.86 * sin(phase),
      1.3 + 1.46 * smoothstep(t, 4.3, 6.2) * smoothstep(-t, -8.7, -7.1),
      0.95 * cos(phase + 0.7),
    );
  });
}

// A drag rewrites the remainder of the take. Limit target speed and slide along
// columns. Keeping the last intent in front of a post lets a drag steer around it.
export function steer(
  trial: Trial,
  path: Vector3[],
  frame: number,
  goal: Vector3,
  vertical = false,
) {
  const chase = trial.mode === "Chase";
  const dest = new Vector3(
    trial.mode === "Ambush"
      ? clamp(goal.x, -1.1, 1.1)
      : clamp(goal.x, chase ? -6.3 : -0.2, chase ? 6.3 : 2.8),
    goal.y,
    clamp(goal.z, chase ? -3.5 : trial.mode === "Ambush" ? -0.5 : -1.65, chase ? 3.5 : 1.65),
  );
  for (let i = Math.max(1, frame); i < path.length; i++) {
    const prev = path[i - 1];
    const next = path[i];
    if (vertical) {
      // Paint height onto the existing XZ track, including earlier drag edits.
      const rise = clamp(goal.y, 1.25, chase ? 5 : 3.5) - prev.y;
      next.y = prev.y + clamp(rise, -3 / fps, 3 / fps);
      continue;
    }
    dest.y = prev.y;
    const height = next.y;
    next
      .copy(dest)
      .sub(prev)
      .clampLength(0, 5 / fps)
      .add(prev);
    next.y = height;
    if (chase) {
      // Leave room for the largest target even if the user resizes it later.
      for (const x of posts) outside(next, x, 1.96);
      outside(next, socketX, 1.48);
    }
  }
}

// Each joint owns a complete ring. Using arc length keeps the density even as
// an arm extends far beyond its 2 m bind length.
function sample(points: Vector3[], end: number, wrist?: { at: number; joint: number }) {
  const distances = [0];
  for (let i = 1; i < points.length; i++)
    distances.push(distances[i - 1] + points[i].distanceTo(points[i - 1]));
  const length = Math.min(end, distances[distances.length - 1]);
  let j = 1;
  const centers = Array.from({ length: joints }, (_, i) => {
    const at = !wrist
      ? (length * i) / (joints - 1)
      : i <= wrist.joint
        ? (wrist.at * i) / wrist.joint
        : wrist.at + ((length - wrist.at) * (i - wrist.joint)) / (joints - 1 - wrist.joint);
    while (j < points.length - 1 && distances[j] < at) j++;
    const fraction = (at - distances[j - 1]) / (distances[j] - distances[j - 1] || 1);
    return points[j - 1].clone().lerp(points[j], fraction);
  });
  return { centers, length };
}

function approachPath(path: Vector3[], frame: number, radius: number) {
  const trail = [new Vector3(socketX, 0, 0), new Vector3(socketX, 0.48, 0)];
  for (let i = 0; i <= frame; i++) {
    if (i === frame || path[i].distanceTo(trail[trail.length - 1]) > 0.09) trail.push(path[i]);
  }
  const target = path[frame];
  // Leave enough space for the leading end to turn onto the side of
  // the target. Interpolate the cut point so it can pass a waypoint smoothly.
  const horizontal = (p: Vector3) => Math.hypot(p.x - target.x, p.z - target.z);
  const approach = radius + 1.2;
  while (trail.length > 3 && horizontal(trail[trail.length - 2]) < approach) trail.pop();
  const b = trail.pop()!;
  const a = trail[trail.length - 1];
  const d = horizontal(a);
  if (d > approach)
    trail.push(a.clone().lerp(b, clamp((d - approach) / (d - horizontal(b)), 0, 1)));
  return trail;
}

// Round the whole lead, including the join to the grip. Measure the filter
// and wave in metres so slowing down never sharpens a turn or bunches a wave.
function ripple(points: Vector3[], t: number) {
  const { centers, length } = sample(points, Infinity);
  const step = length / (joints - 1);
  const span = Math.min(1.6 / step, joints - 1);
  // Reflect across each endpoint so the full smoothing window can reach the
  // socket and grip without moving either one.
  const at = (i: number) => {
    if (i < 0) return centers[0].clone().multiplyScalar(2).sub(centers[-i]);
    if (i >= joints)
      return centers[joints - 1]
        .clone()
        .multiplyScalar(2)
        .sub(centers[2 * (joints - 1) - i]);
    return centers[i];
  };
  return centers.map((point, i) => {
    const d = step * i;
    const edge = Math.min(i, joints - 1 - i);
    if (edge === 0) return point;
    const center = point.clone().multiplyScalar(2);
    let total = 2;
    for (let j = 1; j < span; j++) {
      const weight = 1 + cos((PI * j) / span);
      center.addScaledVector(at(i - j), weight).addScaledVector(at(i + j), weight);
      total += 2 * weight;
    }
    const wave = new Vector3(
      0.18 * cos(3 * t - d),
      0.34 * sin(3 * t - d),
      0.23 * sin(2.2 * t - 0.8 * d),
    );
    return center.divideScalar(total).addScaledVector(wave, smoothstep(edge * step, 0.15, 2.4));
  });
}

function arcLength(points: Vector3[]) {
  return points.reduce((sum, p, i) => sum + (i ? p.distanceTo(points[i - 1]) : 0), 0);
}

// Sum the damped spring response to recent target steps. Replaying only
// earlier samples makes a scrubbed or exported pose match live playback.
function targetLag(path: Vector3[], frame: number, rate = 1) {
  const lag = new Vector3();
  const delta = new Vector3();
  for (let i = frame; i > Math.max(0, frame - (1.5 * fps) / rate); i--) {
    const age = ((frame - i + 0.5) * rate) / fps;
    const response = Math.exp(-5 * age) * (cos(6 * age) + (5 / 6) * sin(6 * age));
    lag.addScaledVector(delta.subVectors(path[i - 1], path[i]), response);
  }
  return lag.clampLength(0, 0.85);
}

function weigh(points: Vector3[], path: Vector3[], frame: number, weight: number) {
  if (!weight) return points;
  const lag = targetLag(path, frame);
  const length = arcLength(points);
  const sag = Math.min(0.46, 0.064 * length);
  let remaining = 0;
  // Work backwards from the grip. The pull is strongest a little way
  // behind the wrist and dies out before it can drag old bends off course.
  for (let i = points.length - 1; i > 0; i--) {
    const point = points[i];
    const step = point.distanceTo(points[i - 1]);
    const edge = Math.min(remaining, length - remaining);
    const influence = weight * smoothstep(edge, 0.18, 2.35);
    const floor = Math.min(point.y, 0.3);
    point.addScaledVector(lag, influence * (1 - smoothstep(remaining, 2.2, 7)));
    point.y = Math.max(floor, point.y - sag * influence);
    remaining += step;
  }
  return points;
}

function chase(path: Vector3[], frame: number, trial: Trial) {
  const t = frame / fps;
  const target = path[frame];
  const trail = approachPath(path, frame, trial.radius);
  const start = trail.at(-1)!;
  // Once the tip starts winding, steering the target must carry the
  // contact points with it, even if it turns back toward the socket.
  const contactFrame = Math.min(frame, Math.floor(7.35 * fps));
  const approach =
    frame === contactFrame ? start : approachPath(path, contactFrame, trial.radius).at(-1)!;
  const direction = path[contactFrame].clone().sub(approach).setY(0).normalize();
  const grip = smoothstep(t, 7.35, 8.6) * smoothstep(-t, -10.3, -9.35);
  const coil = helix(trial, target, 1.25, Math.atan2(-direction.z, direction.x));
  const entry = coil(0);
  const lead = new CubicBezierCurve3(
    start,
    start.clone().addScaledVector(direction, 0.68),
    entry.clone().addScaledVector(direction, -0.83),
    entry,
  );
  trail.push(...lead.getPoints(18).slice(1));
  const lag = 1.95 * smoothstep(-t, -7.35, -6.05);
  const pull = smoothstep(t, 10.3, 12);
  const result = wind(
    weigh(ripple(trail, t), path, frame, trial.weight),
    coil,
    grip,
    44,
    (length) => MathUtils.lerp(Math.max(0.32, length - lag), 0.32, pull),
  );
  clearObstacles(result.centers, target, trial);
  result.length = arcLength(result.centers);
  return result;
}

function clearObstacles(centers: Vector3[], target: Vector3, trial: Trial) {
  // A target can double back over its own trail. Move obstructed rings
  // out of the solid volumes, keeping the socket fixed.
  const delta = new Vector3();
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 1; i < joints; i++) {
      const p = centers[i];
      const width = thickness(i / (joints - 1));
      for (const x of posts) outside(p, x, 0.72 + width);
      delta.subVectors(p, target);
      if (trial.shape === "Canister") delta.y = 0;
      const gap = trial.radius + width - delta.length();
      if (gap > 0) {
        if (delta.lengthSq() === 0) delta.set(0, 0, 1);
        p.addScaledVector(delta.normalize(), gap + 0.002);
      }
    }
  }
}

function helix({ shape, radius, mode }: Trial, target: Vector3, turns: number, start: number) {
  const orb = shape === "Orb";
  const height = mode === "Ambush" ? Math.max(0.37, radius * 0.52) : orb ? radius * 0.63 : 0.74;
  // Wind in the object's local coordinates. During the lift every contact
  // stays on the same latitude and longitude even if the target changes course.
  return (u: number) => {
    const y = height * (2 * u - 1);
    const r = Math.sqrt((radius + tube + 0.008) ** 2 - (orb ? y * y : 0));
    const angle = start + u * turns * 2 * PI;
    return new Vector3(sin(angle) * r, y, cos(angle) * r).add(target);
  };
}

function wrap(trial: Trial, path: Vector3[], frame: number) {
  const target = path[frame];
  const t = frame / fps;
  const grip = smoothstep(t, 1.6, 4.5) * smoothstep(-t, -10.6, -8.45);
  const coil = helix(trial, target, trial.turns, 0);
  const entry = coil(0);
  const fly = smoothstep(t, 0, 1.6) * smoothstep(-t, -12, -10.6);
  const root = new Vector3(-3.4, 0, 0);
  const handle = entry.clone().add(new Vector3(-1.05, 0, 0.26));
  const points = new CatmullRomCurve3([
    root,
    new Vector3(-3.36, 1.05, 0.08),
    new Vector3(-2.52, 1.65 + 0.3 * sin(t * 2), 0.42 + 0.35 * sin(t * 2.6)),
    handle,
    entry,
  ]).getPoints(64);
  return wind(
    weigh(points, path, frame, trial.weight),
    coil,
    grip,
    54 + trial.turns * 18,
    (length) => MathUtils.lerp(restLength, length, fly),
  );
}

function wind(
  points: Vector3[],
  coil: (u: number) => Vector3,
  grip: number,
  links: number,
  reach: (length: number) => number,
) {
  const length = arcLength(points);
  if (grip > 0) {
    const n = Math.ceil(grip * links * 3);
    for (let i = 1; i <= n; i++) points.push(coil((grip * i) / n));
  }
  // Reserve the same distal joints for the helix throughout the hold.
  // Let them feed into it continuously as the tip winds and unwinds.
  if (!grip) return sample(points, reach(length));
  return sample(points, Infinity, { at: length, joint: joints - 1 - links * grip });
}

// Three attacks share one continuous target track. Shoulder tension peaks
// first. A heavy head hangs back longer but lands on the same frame.
export function strikePose(frame: number, head: number) {
  const t = ((frame / fps) % 4) - 0.5;
  const load = smoothstep(t, 0, 0.85);
  const release = smoothstep(t, 1 + 0.11 * head, 1.375);
  const recover = smoothstep(t, 1.5, 2.22);
  const pulse = smoothstep(t, 0.5, 0.86) * (1 - smoothstep(t, 1.38, 1.6));
  const impact = smoothstep(t, 1.31, 1.39) * (1 - smoothstep(t, 1.42, 1.66));
  return {
    draw: load * (1 - release),
    reach: release * (1 - recover),
    brace: load * (1 - smoothstep(t, 0.88, 1.32)),
    recoil: head * sin(PI * recover) * (1 - smoothstep(t, 2, 2.22)),
    tension: load * (1 - smoothstep(t, 0.95, 1.35)),
    travel: smoothstep(t, 0.75, 1.42),
    pulse,
    impact,
  };
}

// Replay the target's stops so dragging, seeking and baking agree. A sudden
// movement interrupts the inspection, easing out of the current pose.
export const mounts = {
  Grab: new Vector3(-2.6, 0, -2.85),
  Spike: new Vector3(-4, 0, 2.23),
  Axe: new Vector3(4, 0, 0.95),
};

export function inspection(t: number) {
  const peek = smoothstep(t, 0.25, 1) - smoothstep(t, 1.32, 1.7);
  const lean = smoothstep(t, 1.95, 3.18) - smoothstep(t, 4, 5.35);
  const tilt = smoothstep(t, 1.45, 2.48) - smoothstep(t, 3, 4.85);
  return new Vector3(0.2 * peek + 0.29 * lean, 0.12 * tilt - 0.08 * peek, -0.17 * tilt);
}

export function watchCurve(
  root: Vector3,
  base: Vector3,
  shoulder: Vector3,
  arch: Vector3,
  neck: Vector3,
  tip: Vector3,
) {
  return Array.from({ length: joints }, (_, i) => {
    const u = i / (joints - 1),
      v = 1 - u;
    return root
      .clone()
      .multiplyScalar(v ** 5)
      .addScaledVector(base, 5 * u * v ** 4)
      .addScaledVector(shoulder, 10 * u ** 2 * v ** 3)
      .addScaledVector(arch, 10 * u ** 3 * v ** 2)
      .addScaledVector(neck, 5 * u ** 4 * v)
      .addScaledVector(tip, u ** 5);
  });
}

function track(trial: Trial, path: Vector3[], frame: number, attack?: Attack) {
  const root = attack ? mounts[attack] : new Vector3(-3.4, 0, 0);
  const tempo = attack === "Spike" ? 0.63 : attack === "Axe" ? 1.43 : 1;
  const intent = new Vector3();
  const look = new Vector3();
  const response = 1 - Math.exp(-10 / fps);
  const trail = [];
  let still = 0;
  for (let i = 0; i <= frame; i++) {
    const target = path[i];
    still = i && target.distanceTo(path[i - 1]) * fps <= 0.35 ? still + 1 : 0;
    const t = ((still * tempo) / fps) % 5.5;
    const gesture = inspection(t);
    intent.lerp(gesture.multiplyScalar(trial.curiosity), response);
    look.lerp(intent, response);

    const forward = target.clone().sub(root).setY(0).normalize();
    const side = new Vector3(-forward.z, 0, forward.x);
    const span = target.clone().sub(root).addScaledVector(forward, -trial.radius);
    const size = span.length();
    const reach = attack ? 0.57 + 0.75 * look.x : 0.66 + look.x;
    const end = span.multiplyScalar(reach).addScaledVector(side, size * (0.07 + look.z));
    end.y += size * (0.13 - 0.09 * trial.headWeight + look.y);
    if (attack) {
      const beat = (i * tempo) / fps;
      end.y += (attack === "Spike" ? 0.14 : 0.85) + 0.23 * sin(beat * 2.6);
      end.addScaledVector(side, 0.32 * sin(beat * 1.8));
    }
    trail.push(end);
  }
  const tip = root
    .clone()
    .add(trail[frame])
    .addScaledVector(targetLag(path, frame), 0.36 * trial.headWeight);
  // Even if a drag reverses directly into the tip during a close look,
  // leave enough clearance for the canister's rim.
  const approach = path[frame].clone().sub(root).setY(0).normalize();
  const gap = path[frame].clone().sub(tip).dot(approach) - trial.radius;
  tip.addScaledVector(approach, Math.min(0, gap - 0.12));
  const neck = tip
    .clone()
    .addScaledVector(tip.clone().sub(path[frame]).normalize(), tip.distanceTo(root) * 0.19);

  // Keep material points on a quintic curve. Fixed handles at the socket
  // let the front stretch without sliding the root spines up the arm.
  const arch = root
    .clone()
    .addScaledVector(trail[frame], 0.5)
    .addScaledVector(targetLag(trail, frame, 0.55), 0.76 * trial.weight);
  arch.y += 1.75 - 0.6 * trial.weight;
  const bend = attack === "Grab" ? new Vector3(-1, 0, 0) : new Vector3(0, 0, -1);
  arch.addScaledVector(bend, 0.48);
  const base = root.clone().setY(1.32);
  const shoulder = root
    .clone()
    .setY(attack === "Grab" ? 3.7 : 2.6)
    .addScaledVector(bend, 0.45);
  const centers = watchCurve(root, base, shoulder, arch, neck, tip);
  return { centers, length: arcLength(centers) };
}

function strike(trial: Trial, path: Vector3[], frame: number) {
  const head = trial.headWeight;
  const { draw, reach, brace, recoil } = strikePose(frame, head);
  const root = new Vector3(-3.4, 0, 0);
  const target = path[frame];
  const forward = target.clone().sub(root).setY(0).normalize();
  const side = new Vector3(-forward.z, 0, forward.x);
  const contact = target.clone().addScaledVector(forward, -trial.radius);
  const size = root.distanceTo(contact);
  const lag = targetLag(path, frame);
  const tip = root.clone().lerp(contact, 0.54 - (0.21 + 0.09 * head) * draw);
  tip.y += size * (0.24 + 0.29 * draw - 0.09 * head - 0.13 * recoil);
  tip.addScaledVector(side, size * (0.07 + 0.21 * draw + 0.12 * recoil)).lerp(contact, reach);
  const shoulder = root.clone().addScaledVector(side, -size * (0.22 + 0.22 * brace));
  // Pull the control point, so a fast drag cannot fold a short arm in half.
  shoulder.addScaledVector(forward, -size * 0.31 * brace);
  shoulder.addScaledVector(lag, trial.weight);
  shoulder.y += size * (0.62 + 0.42 * brace - 0.13 * trial.weight);
  // The final tangent always points at the target, including during wind-up.
  const neck = tip
    .clone()
    .addScaledVector(tip.clone().sub(target).normalize(), size * (0.19 + 0.13 * reach));
  const points = new CubicBezierCurve3(root, shoulder, neck, tip).getPoints(80);
  return sample(points, Infinity);
}

export function swing(
  root: Vector3,
  target: Vector3,
  radius: number,
  axe: boolean,
  mass: number,
  t: number,
) {
  const forward = target.clone().sub(root).setY(0).normalize();
  // Accelerate the edge into the cut. The shoulder follows through while
  // the blade sticks, then the arm hauls it free against its weight.

  const load = smoothstep(t, 0.38, 0.85);
  const drop = clamp((t - 0.78 - 0.1 * mass) / (0.35 - 0.1 * mass), 0, 1);
  const rebound = smoothstep(t, 1.13, 1.23) - smoothstep(t, 1.23, 1.35);
  const impact = smoothstep(t, 1.06, 1.21) - smoothstep(t, 1.24, 1.56);
  const hit = axe
    ? drop ** (1.6 + mass) - smoothstep(t, 1.34 + 0.17 * mass, 2.1) - 0.065 * rebound
    : smoothstep(t, 0.57, 0.78) - smoothstep(t, 1.12, 1.56);
  const distance = target.clone().sub(root).dot(forward);
  const pull = Math.min(distance * 0.39, 0.92 + radius);
  const end = target
    .clone()
    .addScaledVector(
      forward,
      axe ? -0.84 - 0.44 * load + 2.04 * hit : -pull + (radius + 1.46 + pull) * hit,
    );
  if (axe) {
    end.y += radius + 1.55 + 0.61 * load - 1.86 * hit - 0.18 * mass * impact;
    end.addScaledVector(new Vector3(-forward.z, 0, forward.x), 0.55 * (load - hit));
  }
  // A straight end gives the hardened edge a rigid spine during the swing.
  const spine = forward
    .clone()
    .setY(axe ? 0.27 + 0.64 * load - 1.1 * hit + 0.16 * impact : 0)
    .normalize();
  const run = end.clone().sub(root).dot(forward);
  const start = end.clone().addScaledVector(spine, -Math.min(axe ? 1.44 : 1.12, run * 0.57));
  const curve = new CubicBezierCurve3(
    root,
    root
      .clone()
      .setY(
        axe
          ? 3.8 + 0.74 * load - (0.72 + 0.95 * mass) * impact
          : Math.min(2.85, target.y + 0.52 * run),
      ),
    start.clone().addScaledVector(spine, -Math.min(0.85, run * 0.29)),
    start,
  );
  return { curve, end };
}

export function gripAt(t: number) {
  // Bite slowly on the first flank, then accelerate through the last turn.
  const close = clamp((t - 0.2) / 0.46, 0, 1);
  return close ** 3 * (4 - 3 * close) - smoothstep(t, 1.88, 2.38);
}

// Each arm keeps tracking through its own attack, so release blends back
// to the current target instead of returning to a stale pose.
function ambush(trial: Trial, path: Vector3[], frame: number, attack: Attack) {
  const { centers } = track(trial, path, frame, attack);
  const root = mounts[attack];
  const target = path[frame];
  const cue = trial.cues ?? { Grab: 54, Spike: 126, Axe: 192 };
  const t = (frame - (cue[attack] ?? Infinity)) / fps;
  const grab = attack === "Grab",
    axe = attack === "Axe";
  const finish = grab ? 2.38 : 1.72;
  const blend = smoothstep(t, 0, grab ? 0.23 : 0.45) * (1 - smoothstep(t, finish, finish + 0.64));
  const morph = grab ? 0 : smoothstep(t, 0.12, 0.56) * (1 - smoothstep(t, 1.56, 2.09));
  if (blend > 0) {
    let action;
    if (grab) {
      const grip = gripAt(t);
      const coil = helix(trial, target, trial.turns, -PI / 2);
      const entry = coil(0);
      const lead = new CubicBezierCurve3(
        root,
        root.clone().setY(Math.min(4.1, entry.y + 2.35)),
        entry.clone().addScaledVector(coil(0.001).sub(entry).normalize(), -1.1),
        entry,
      ).getPoints(80);
      action = wind(lead, coil, grip, 60 + 12 * trial.turns, (length) => length);
    } else {
      const { curve, end } = swing(root, target, trial.radius, axe, trial.headWeight, t);
      const lead = curve.getPoints(80);
      action = sample([...lead, end], Infinity, { at: arcLength(lead), joint: 108 });
    }
    centers.forEach((point, i) => {
      point.lerp(action.centers[i], blend);
      // Swing around the left flank before feeding the tip into the coil.
      if (grab) point.z -= 2.4 * blend * (1 - blend) * (i / (joints - 1)) ** 3;
    });
  }
  return { centers, length: arcLength(centers), morph };
}

// Keep the grip pinned. Yield with the whole front of the thrust or swing
// instead of pushing individual rings through their neighbours. Reserve the
// blade's full cutting depth, even where its centreline clears another arm.
function separate(
  moving: Vector3[],
  fixed: Vector3[],
  direction: number,
  blade: number,
  width: number,
) {
  let shift = 0;
  for (let i = 36; i < joints; i += 2) {
    const a = moving[i];
    const edge = i >= 108 ? blade : 0;
    const reach = width + edge * 0.58;
    for (let j = 0; j < joints; j += 2) {
      const b = fixed[j];
      const d2 = (a.x - b.x) ** 2 + (a.z - b.z) ** 2;
      if (d2 > (reach + 0.42) ** 2) continue;
      const need = width + edge * 1.02 - direction * (a.y - b.y);
      if (need > 0)
        shift = Math.max(
          shift,
          (need * (1 - smoothstep(Math.sqrt(d2), reach, reach + 0.42))) / smoothstep(i, 12, 76),
        );
    }
  }
  if (shift > 0)
    moving.forEach((p, i) => {
      if (i >= 12) p.y = Math.max(0.27, p.y + direction * shift * smoothstep(i, 12, 76));
    });
}

export function ensemble(trial: Trial, path: Vector3[], frame: number) {
  const grab = ambush(trial, path, frame, "Grab");
  const spike = ambush(trial, path, frame, "Spike");
  const axe = ambush(trial, path, frame, "Axe");
  const width = 0.29 + trial.flare * 0.12;
  separate(spike.centers, grab.centers, -1, 0, width);
  separate(axe.centers, grab.centers, 1, axe.morph, 0.29);
  separate(axe.centers, spike.centers, 1, axe.morph, width);
  spike.length = arcLength(spike.centers);
  axe.length = arcLength(axe.centers);
  return { Grab: grab, Spike: spike, Axe: axe };
}

export function solve(
  trial: Trial,
  path: Vector3[],
  frame: number,
  attack?: Attack,
): {
  centers: Vector3[];
  length: number;
  morph?: number;
} {
  if (trial.mode === "Ambush")
    return trial.arms === "All"
      ? ensemble(trial, path, frame)[attack ?? "Grab"]
      : ambush(trial, path, frame, trial.arms);
  if (trial.mode === "Track") return track(trial, path, frame);
  if (trial.mode === "Strike") return strike(trial, path, frame);
  return trial.mode === "Wrap" ? wrap(trial, path, frame) : chase(path, frame, trial);
}

export function thickness(u: number) {
  return (tube + 0.17 * (1 - smoothstep(u, 0, 0.26))) * (1 - 0.83 * smoothstep(u, 0.96, 1));
}
