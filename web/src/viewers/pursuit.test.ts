import { MathUtils, Vector3 } from "three";
import { expect, test } from "vite-plus/test";
import {
  demo,
  duration,
  ensemble,
  fps,
  joints,
  posts,
  restLength,
  solve,
  steer,
  thickness,
  type Trial,
} from "./pursuit";
import { makeRig } from "./pursuit-rig";

const wrap: Trial = {
  mode: "Wrap",
  arms: "All",
  barbs: false,
  flare: 0,
  shape: "Orb",
  turns: 2,
  radius: 0.8,
  weight: 0.7,
  headWeight: 0.75,
  curiosity: 0,
  bulbousTip: false,
};
const chase: Trial = { ...wrap, mode: "Chase" };

test("generate.target-room: contacts stay at fixed points on either moving surface through a lift", () => {
  for (const shape of ["Orb", "Canister"] as const)
    for (const radius of [0.5, 1])
      for (const turns of [1, 2, 3]) {
        const trial = { ...wrap, shape, radius, turns };
        const path = demo("Wrap");
        steer(trial, path, 130, new Vector3(-0.2, 0, 1.65));
        const at = (frame: number) =>
          solve(trial, path, frame).centers.map((p) => p.sub(path[frame]));
        const start = at(110);
        expect(path[165].y - path[110].y).toBeGreaterThan(1);
        let slip = 0;
        for (let f = 111; f <= 200; f += 2) {
          const pose = at(f);
          for (let i = 80; i < joints; i++) slip = Math.max(slip, pose[i].distanceTo(start[i]));
        }
        expect(slip).toBeLessThan(0.00001);
        for (const p of start.slice(-44, -6)) {
          const distance = shape === "Orb" ? p.length() : Math.hypot(p.x, p.z);
          expect(distance - radius).toBeCloseTo(0.11, 2);
        }
      }
});

test("generate.target-room: pursuit weaves around three columns, catches the target and retracts", () => {
  const path = demo("Chase");
  const { centers, length } = solve(chase, path, 9 * fps);
  expect(length).toBeGreaterThan(15 * restLength);
  expect(solve(chase, path, duration * fps).length).toBeLessThan(1);
  for (const [i, x] of posts.entries()) {
    const nearest = centers.reduce((a, b) => (Math.abs(a.x - x) < Math.abs(b.x - x) ? a : b));
    expect(nearest.z * (i === 1 ? 1 : -1)).toBeGreaterThan(2);
  }
  const caught = centers.slice(-40, -6);
  steer(chase, path, 217, new Vector3(5, 0, 3.4));
  const moved = solve(chase, path, 224).centers;
  expect(path[224].distanceTo(path[216])).toBeGreaterThan(0.5);
  for (let i = 108; i < joints; i++) {
    const before = centers[i].clone().sub(path[216]);
    expect(moved[i].sub(path[224]).distanceTo(before)).toBeLessThan(0.00001);
  }
  for (const p of caught) expect(p.distanceTo(path[9 * fps]) - chase.radius).toBeCloseTo(0.11, 2);
});

test("generate.target-room: edits preserve earlier poses and leave room for the arm and target", () => {
  const trial = { ...chase, shape: "Canister" as const, radius: 1 };
  const path = demo("Chase");
  const before = solve(trial, path, 75);
  steer(trial, path, 76, new Vector3(0, 0, 0));
  steer(trial, path, 110, new Vector3(-5, 0, -2));
  steer(trial, path, 148, new Vector3(4, 0, 2));
  expect(solve(trial, path, 75)).toEqual(before);
  expect(path[150].distanceTo(demo("Chase")[150])).toBeGreaterThan(1);
  let gap = Infinity;
  for (let frame = 76; frame <= duration * fps; frame++) {
    const target = path[frame];
    const { centers } = solve(trial, path, frame);
    centers.forEach((p, i) => {
      const w = thickness(i / (joints - 1));
      gap = Math.min(gap, Math.hypot(p.x - target.x, p.z - target.z) - trial.radius - w);
      for (const x of posts) gap = Math.min(gap, Math.hypot(p.x - x, p.z) - 0.68 - w);
    });
  }
  expect(gap).toBeGreaterThanOrEqual(-0.001);
});

test("generate.target-room: the skin follows the solved rings through extreme extension", () => {
  for (const trial of [wrap, chase]) {
    const path = demo(trial.mode);
    const { group, pose, arm } = makeRig(trial);
    const v = new Vector3();
    for (const frame of [0, 96, 156, 217, 270]) {
      pose(path, frame);
      group.updateMatrixWorld(true);
      const { centers } = solve(trial, path, frame);
      for (let i = 0; i < joints; i++) {
        const bone = arm.skeleton.bones[i];
        expect(bone.getWorldPosition(v).distanceTo(centers[i])).toBeLessThan(0.00001);
        const r = arm.getVertexPosition(i * 24, v).distanceTo(centers[i]);
        const bound = arm.geometry.getAttribute("position").getX(i * 24);
        expect(r).toBeCloseTo(bound, 5);
      }
    }
  }
});

test("generate.target-room: height edits preserve the horizontal chase and bend the extending arm in space", () => {
  const path = demo("Chase");
  const before = path.map((p) => p.clone());
  steer(chase, path, 72, new Vector3(0, 4.8, 0), true);
  expect(path.slice(0, 72)).toEqual(before.slice(0, 72));
  expect(path.map(({ x, z }) => [x, z])).toEqual(before.map(({ x, z }) => [x, z]));
  expect(path[110].y).toBeCloseTo(4.8);
  steer(chase, path, 115, new Vector3(0, -2, 0), true);
  expect(path[150].y).toBeCloseTo(1.25);
  const low = solve(chase, path, 80);
  const high = solve(chase, path, 110);
  expect(high.length).toBeGreaterThan(low.length + 3);
  expect(Math.max(...high.centers.map((p) => p.y))).toBeGreaterThan(4);
  const travel = high.centers[80].clone().sub(low.centers[80]);
  expect(Math.min(...travel.toArray().map(Math.abs))).toBeGreaterThan(0.1);
});

test("generate.target-room: a square drag becomes a gradual turn on the skin", () => {
  const path = demo("Chase");
  steer(chase, path, 1, new Vector3(-6.3, 0, -3.45));
  steer(chase, path, 24, new Vector3(5.95, 0, -3.45));
  steer(chase, path, 96, new Vector3(5.95, 0, 3.45));
  // Even at the tightest point the bend must span multiple joints.
  let peak = 0;
  for (let frame = 120; frame < 165; frame++) {
    const { centers } = solve(chase, path, frame);
    for (let i = 1; i + 1 < joints; i++) {
      const incoming = centers[i].clone().sub(centers[i - 1]);
      const outgoing = centers[i + 1].clone().sub(centers[i]);
      peak = Math.max(peak, incoming.angleTo(outgoing));
    }
  }
  expect(peak).toBeLessThan(Math.PI / 4);
});

test("generate.target-room: a weighted arm trails a sideways pull, swings through and settles", () => {
  const trial = { ...wrap, weight: 1 };
  const stop = 5 * fps;
  const parked = demo("Wrap").map(() => new Vector3(1, 2, 0));
  const pulled = parked.map((p, i) => p.clone().setZ(MathUtils.clamp((i - stop) / 5, -1, 0)));
  const offset = (frame: number) => {
    const moving = solve(trial, pulled, frame).centers;
    const still = solve(trial, parked, frame).centers;
    expect(moving[0]).toEqual(still[0]);
    expect(moving.at(-1)!.distanceTo(still.at(-1)!)).toBeLessThan(0.00001);
    return moving[30].z - still[30].z;
  };
  // Seek out of order to check that playback history cannot change a pose.
  expect(offset(stop + 10)).toBeGreaterThan(0.02);
  expect(offset(stop)).toBeLessThan(-0.3);
  expect(Math.abs(offset(stop + 28))).toBeLessThan(0.01);
  const direct = { ...wrap, weight: 0 };
  expect(solve(direct, pulled, stop)).toEqual(solve(direct, parked, stop));
  const { pose, arm, group } = makeRig(direct);
  pose(parked, stop, trial);
  group.updateMatrixWorld(true);
  const middle = arm.skeleton.bones[30].getWorldPosition(new Vector3());
  expect(middle.y).toBeLessThan(solve(direct, parked, stop).centers[30].y - 0.2);
});

test("generate.target-room: the head winds up on target and lands on cue at either weight", () => {
  const trial: Trial = { ...wrap, mode: "Strike" };
  const path = demo("Strike");
  steer(trial, path, 33, new Vector3(2.6, 0, -1.6));
  steer(trial, path, 120, new Vector3(0, 3, 0), true);
  function gap(frame: number, headWeight: number) {
    const { centers } = solve({ ...trial, headWeight }, path, frame);
    const tip = centers.at(-1)!;
    const aim = path[frame].clone().sub(tip);
    expect(tip.clone().sub(centers.at(-2)!).angleTo(aim)).toBeLessThan(0.11);
    return aim.length() - trial.radius;
  }
  expect(gap(32, 1)).toBeGreaterThan(gap(12, 1) + 1);
  expect(gap(38, 1)).toBeGreaterThan(gap(38, 0) + 0.6);
  for (const weight of [0, 1])
    for (const hit of [45, 141, 237]) {
      expect(gap(hit, weight)).toBeCloseTo(0);
      expect(gap(hit + 3, weight)).toBeCloseTo(0);
      expect(gap(hit + 15, weight)).toBeGreaterThan(1);
    }
});

test("generate.target-room: a contraction travels down the arm while the tip keeps its taper", () => {
  const trial: Trial = { ...wrap, mode: "Strike", shape: "Canister" };
  const path = demo("Strike");
  const { arm, group, pose } = makeRig(trial);
  function radius(frame: number, ring: number, headWeight = 1, bulbousTip = false) {
    pose(path, frame, { ...trial, headWeight, bulbousTip });
    group.updateMatrixWorld(true);
    const center = arm.skeleton.bones[ring].getWorldPosition(new Vector3());
    return arm.getVertexPosition(ring * 24, new Vector3()).distanceTo(center);
  }
  expect(radius(32, 47)).toBeGreaterThan(1.4 * radius(0, 47));
  expect(radius(41, 80)).toBeGreaterThan(1.3 * radius(32, 80));
  expect(radius(45, 131)).toBeLessThan(radius(45, 115));
  expect(radius(45, 131)).toBeCloseTo(radius(45, 131, 0), 5);
  expect(radius(45, 131, 0, true)).toBeGreaterThan(2 * radius(45, 131));
  for (let frame = 40; frame <= 50; frame++) {
    pose(path, frame);
    group.updateMatrixWorld(true);
    let nearest = Infinity;
    for (let i = 120 * 24; i < joints * 24; i++) {
      const point = arm.getVertexPosition(i, new Vector3()).sub(path[frame]);
      nearest = Math.min(nearest, Math.hypot(point.x, point.z));
    }
    expect(nearest).toBeGreaterThan(trial.radius - 0.001);
    if (frame === 45) expect(nearest).toBeCloseTo(trial.radius, 3);
  }
});

test("generate.target-room: dragging a strike close to the mount keeps a round bend", () => {
  const trial: Trial = { ...wrap, mode: "Strike", radius: 1, weight: 1, headWeight: 1 };
  const path = demo("Strike");
  steer(trial, path, 1, new Vector3(-0.2, 0, 1.65));
  steer(trial, path, 1, new Vector3(0, 3.5, 0), true);
  let peak = 0;
  for (let frame = 1; frame < 45; frame++) {
    const { centers } = solve(trial, path, frame);
    for (let i = 1; i + 1 < joints; i++) {
      const incoming = centers[i].clone().sub(centers[i - 1]);
      const outgoing = centers[i + 1].clone().sub(centers[i]);
      peak = Math.max(peak, incoming.angleTo(outgoing));
    }
  }
  expect(peak).toBeLessThan(Math.PI / 10);
});

test("generate.target-room: an ordinary tip turns first, then the suspended body catches up", () => {
  const trial: Trial = { ...wrap, mode: "Track" };
  const path = demo("Track").map(() => new Vector3(2, 1.8, 0));
  steer(trial, path, 10, new Vector3(2, 1.8, 1.55));
  const before = solve(trial, path, 0).centers;
  const turning = solve(trial, path, 17).centers;
  const settled = solve(trial, path, 60).centers;
  const tip = turning.at(-1)!;
  expect(tip.z - before.at(-1)!.z).toBeGreaterThan(0.6);
  expect(turning[48].distanceTo(before[48])).toBeLessThan(0.05);
  expect(turning[72].z - before[72].z).toBeGreaterThan(0);
  expect(turning[72].z - before[72].z).toBeLessThan(0.15);
  expect(settled[72].z).toBeGreaterThan(before[72].z + 0.2);
  expect(tip.z).toBeLessThan(solve({ ...trial, headWeight: 0 }, path, 17).centers.at(-1)!.z);
  expect(solve({ ...trial, bulbousTip: true }, path, 17).centers).toEqual(turning);
  for (const f of [0, 12, 17, 22, 60]) {
    const pose = solve(trial, path, f).centers;
    const aim = path[f].clone().sub(pose.at(-1)!);
    expect(pose[0]).toEqual(before[0]);
    expect(aim.length()).toBeGreaterThan(trial.radius);
    expect(pose.at(-1)!.clone().sub(pose.at(-2)!).angleTo(aim)).toBeLessThan(0.1);
  }
});

test("generate.target-room: a still target invites a tentative reach and a closer second look", () => {
  const trial: Trial = { ...wrap, mode: "Track", curiosity: 1 };
  const path = demo("Track");
  const pose = (f: number) => solve(trial, path, f).centers;
  const gap = (f: number) => pose(f).at(-1)!.distanceTo(path[f]) - trial.radius;
  const start = pose(0);
  const peek = pose(30);
  expect(peek[24].distanceTo(start[24])).toBeLessThan(0.02);
  expect(peek.at(-1)!.distanceTo(start.at(-1)!)).toBeGreaterThan(0.8);
  expect(gap(46)).toBeGreaterThan(gap(30) + 0.6);
  expect(gap(86)).toBeLessThan(gap(30) - 0.1);
  expect(pose(86).at(-1)!.y).toBeGreaterThan(peek.at(-1)!.y + 0.8);
  expect(solve({ ...trial, curiosity: 0 }, path, 86).centers).toEqual(start);
  steer(trial, path, 86, new Vector3(-0.2, 1.65, -1.1));
  expect(pose(30)).toEqual(peek);
  for (let f = 86; f < 120; f++) {
    const tip = pose(f).at(-1)!;
    expect(Math.hypot(tip.x - path[f].x, tip.z - path[f].z)).toBeGreaterThan(trial.radius + 0.1);
  }
  expect(gap(100)).toBeGreaterThan(gap(85) + 0.35);
});

test("generate.target-room: the grabbing arm snaps shut and carries the moving target while the others watch", () => {
  const trial: Trial = { ...wrap, mode: "Ambush", curiosity: 1 };
  const path = demo(trial.mode);
  const { arms, pose, group } = makeRig(trial);
  expect(arms).toHaveLength(3);
  const names = arms.flatMap((arm) => arm.skeleton.bones.map((b) => b.name));
  expect(new Set(names).size).toBe(3 * joints);
  function at(frame: number) {
    pose(path, frame);
    group.updateMatrixWorld(true);
    return arms.map((arm) => arm.skeleton.bones.map((b) => b.getWorldPosition(new Vector3())));
  }
  const start = at(54),
    grip = at(70),
    lifted = at(84);
  expect(grip[0][144].distanceTo(start[0][144])).toBeGreaterThan(1);
  expect(lifted[0][115].y - grip[0][115].y).toBeGreaterThan(0.8);
  for (const i of [80, 103, 125, 144]) {
    const local = grip[0][i].clone().sub(path[70]);
    expect(local.length()).toBeCloseTo(trial.radius + 0.113, 2);
    expect(lifted[0][i].clone().sub(path[84]).distanceTo(local)).toBeLessThan(0.001);
  }
  for (const k of [1, 2]) {
    expect(grip[k][144].distanceTo(path[70])).toBeGreaterThan(trial.radius + 0.3);
    expect(grip[k][144].distanceTo(start[k][144])).toBeGreaterThan(0.1);
    expect(grip[k][0]).toEqual(start[k][0]);
  }
});

test("generate.target-room: one tip pierces the far side, another grows a blade and cleaves", () => {
  const trial: Trial = { ...wrap, mode: "Ambush", curiosity: 1 };
  const path = demo(trial.mode);
  const { arms, pose, group } = makeRig(trial);
  const [, spike, axe] = arms;
  const at = (frame: number) => {
    pose(path, frame);
    group.updateMatrixWorld(true);
  };
  const width = () =>
    axe
      .getVertexPosition(130 * 24, new Vector3())
      .distanceTo(axe.getVertexPosition(130 * 24 + 12, new Vector3()));
  at(138);
  expect(spike.skeleton.bones[144].getWorldPosition(new Vector3()).x).toBeLessThan(-1);
  at(146);
  expect(spike.skeleton.bones[144].getWorldPosition(new Vector3()).x).toBeGreaterThan(
    path[146].x + trial.radius + 1,
  );
  expect(spike.morphTargetInfluences).toEqual([1, 0]);
  expect(width()).toBeLessThan(0.2);
  at(210);
  const raised = axe.getVertexPosition(130 * 24 + 12, new Vector3());
  expect(width()).toBeGreaterThan(1);
  expect(spike.morphTargetInfluences).toEqual([0, 0]);
  at(220);
  expect(raised.y - axe.getVertexPosition(130 * 24 + 12, new Vector3()).y).toBeGreaterThan(1.3);
  at(258);
  expect(width()).toBeLessThan(0.2);
  const solo = makeRig({ ...trial, arms: "Axe" });
  solo.pose(path, 210);
  solo.group.updateMatrixWorld(true);
  expect(solo.arms).toHaveLength(1);
  expect(solo.arm.getVertexPosition(130 * 24 + 12, new Vector3())).toEqual(raised);
});

test("generate.target-room: overlapping cues change only their own arms and survive seeking", () => {
  const trial: Trial = { ...wrap, mode: "Ambush", curiosity: 1, cues: { Spike: 30, Axe: 30 } };
  const path = demo(trial.mode, true);
  const idle = { ...trial, cues: {} };
  expect(solve(trial, path, 54, "Spike").morph).toBe(1);
  expect(solve(trial, path, 54, "Axe").morph).toBe(1);
  expect(solve(trial, path, 54, "Grab")).toEqual(solve(idle, path, 54, "Grab"));
  expect(solve(trial, path, 120, "Spike")).toEqual(solve(idle, path, 120, "Spike"));
  expect(solve(trial, path, 29, "Axe")).toEqual(solve(idle, path, 29, "Axe"));
});

test("generate.target-room: simultaneous arms steer clear while the grip stays pinned", () => {
  const trial: Trial = {
    ...wrap,
    mode: "Ambush",
    cues: { Grab: 36, Spike: 36, Axe: 36 },
    curiosity: 1,
  };
  const path = demo("Ambush", true);
  for (const flare of [0, 1]) {
    trial.flare = flare;
    if (flare) steer(trial, path, 1, new Vector3(-1.1, 1.25, 1.65));
    steer(trial, path, 1, new Vector3(0, 1.25, 0), true);
    let clearance = Infinity,
      floor = Infinity;
    for (let frame = 36; frame <= 110; frame++) {
      const { Grab, Spike, Axe } = ensemble(trial, path, frame);
      for (const point of Spike.centers.slice(36)) floor = Math.min(floor, point.y);
      for (const [fixed, moving] of [
        [Grab, Spike],
        [Grab, Axe],
        [Spike, Axe],
      ]) {
        for (let i = 0; i < joints; i += 2)
          for (let j = 0; j < joints; j += 2) {
            clearance = Math.min(clearance, fixed.centers[i].distanceTo(moving.centers[j]));
          }
      }
    }
    expect(clearance).toBeGreaterThan(0.25 + flare * 0.1);
    expect(floor).toBeGreaterThan(0.2);
    const { Grab } = ensemble(trial, path, 64);
    expect(Grab.centers[144]).toEqual(solve({ ...trial, arms: "Grab" }, path, 64).centers[144]);
  }
});

test("generate.target-room: grab accelerates into the requested number of turns", () => {
  const path = demo("Ambush", true);
  for (const turns of [1, 2, 3]) {
    const trial: Trial = { ...wrap, mode: "Ambush", arms: "Grab", turns };
    const tip = (frame: number) => solve(trial, path, frame).centers[144];
    expect(tip(66).y - tip(63).y).toBeGreaterThan(2 * (tip(62).y - tip(59).y));
    const grip = solve(trial, path, 70).centers.slice(144 - (60 + 12 * turns));
    const angles = grip.map((p) => Math.atan2(p.x - path[70].x, p.z - path[70].z));
    let angle = 0;
    for (let i = 1; i < angles.length; i++)
      angle += MathUtils.euclideanModulo(angles[i] - angles[i - 1], 2 * Math.PI);
    expect(angle / (2 * Math.PI)).toBeCloseTo(turns, 2);
  }
});

test("generate.target-room: spike flare blends and five separate barbs replace the blade", () => {
  const trial: Trial = { ...wrap, mode: "Ambush" };
  const path = demo(trial.mode);
  const { arms, pose, group } = makeRig(trial);
  const [, spike, axe] = arms;
  const width = (arm: typeof spike, i: number) =>
    arm
      .getVertexPosition(i * 24, new Vector3())
      .distanceTo(arm.getVertexPosition(i * 24 + 12, new Vector3()));
  pose(path, 146);
  group.updateMatrixWorld(true);
  const needle = width(spike, 116);
  pose(path, 146, { ...trial, flare: 0.5 });
  expect(spike.morphTargetInfluences).toEqual([0.5, 0.5]);
  const mid = width(spike, 116);
  pose(path, 146, { ...trial, flare: 1 });
  expect(width(spike, 116)).toBeGreaterThan(2 * needle);
  expect(mid).toBeCloseTo((needle + width(spike, 116)) / 2);
  pose(path, 210, { ...trial, barbs: true });
  group.updateMatrixWorld(true);
  expect(axe.morphTargetInfluences).toEqual([0, 1]);
  for (let i = 112; i <= 140; i += 7)
    expect(width(axe, i)).toBeGreaterThan(width(axe, i - 3) + 0.25);
  const height = (frame: number, headWeight: number) =>
    solve({ ...trial, arms: "Axe", headWeight }, path, frame).centers[144].y;
  expect(height(216, 1)).toBeGreaterThan(height(216, 0) + 0.3);
  expect(height(220, 1)).toBeLessThan(height(220, 0));
  expect(height(222, 1)).toBeGreaterThan(height(220, 1));
});
