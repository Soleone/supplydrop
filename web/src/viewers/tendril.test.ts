import {
  AnimationClip,
  AnimationMixer,
  Bone,
  BufferGeometry,
  CylinderGeometry,
  MeshStandardMaterial,
  Float32BufferAttribute,
  Group,
  NumberKeyframeTrack,
  Raycaster,
  Skeleton,
  SkinnedMesh,
  Uint16BufferAttribute,
  Vector3,
  VectorKeyframeTrack,
} from "three";
import { expect, test } from "vite-plus/test";
import { anatomy } from "./anatomy";
import {
  setSkinRoots,
  replacePart,
  attach,
  type Growth,
  performanceFor,
  recordHybrid,
} from "./tendril";

// The clicked triangle bends at a joint and morphs at the same time.
function fixture() {
  const shape = new BufferGeometry();
  shape.setAttribute("position", new Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
  shape.setAttribute(
    "skinIndex",
    new Uint16BufferAttribute([0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0], 4),
  );
  shape.setAttribute(
    "skinWeight",
    new Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4),
  );
  shape.morphTargetsRelative = true;
  shape.morphAttributes.position = [new Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 1], 3)];
  const mesh = new SkinnedMesh(shape);
  mesh.name = "Body";
  const root = new Bone(),
    tip = new Bone();
  tip.name = "Fin";
  mesh.add(root);
  root.add(tip);
  mesh.bind(new Skeleton([root, tip]));
  const [hit] = new Raycaster(new Vector3(0.25, 0.5, 1), new Vector3(0, 0, -1)).intersectObject(
    mesh,
  );
  const body = new Group();
  body.add(mesh);
  body.position.x = 3;
  const clip = new AnimationClip("Swim", 1, [
    new VectorKeyframeTrack("Fin.position", [0, 0.5, 1], [0, 0, 0, 0, 0, 2, 0, 0, 0]),
    new NumberKeyframeTrack("Body.morphTargetInfluences", [0, 0.5, 1], [0, 1, 0]),
  ]);
  return { body, clip, hit, mesh, tip };
}

const growth: Growth = {
  motion: "Curl",
  contact: 55,
  distance: 48,
  height: 0,
  length: 50,
  width: 50,
  twist: 0,
  roughness: 0.3,
  metalness: 0,
};

test("generate.tendrils: the root and its outward direction follow skinning, morphs and the host transform", () => {
  const { body, clip, hit } = fixture();
  const tendril = attach(hit, 1)!;
  const take = performanceFor(body, clip);
  const placed = [{ growth, tendril }];
  take.pose(0.5, 2, placed);
  expect(tendril.socket.position.toArray()).toEqual([3.25, 0.5, 1]);
  const axis = new Vector3(0, 1, 0).applyQuaternion(tendril.socket.quaternion);
  expect(axis.distanceTo(new Vector3(-2, -1, 1).normalize())).toBeLessThan(1e-6);
  take.stop();
  performanceFor(body).pose(0.5, 2, placed);
  expect(tendril.socket.position.toArray()).toEqual([3.25, 0.5, 0]);
});

test("generate.tendrils: baked body, curl and retracting strand play together without the live solver", () => {
  const { body, clip, hit } = fixture();
  const a = attach(hit, 1)!,
    b = attach(hit, 2)!;
  const group = new Group().add(body, a.socket, b.socket);
  const placed = [
    { growth, tendril: a },
    { growth: { ...growth, motion: "Burst" as const, width: 13 }, tendril: b },
  ];
  const take = performanceFor(body, clip);
  const baked = recordHybrid(body, take, 2, placed);
  const tip = () => a.bones.at(-1)!.getWorldPosition(new Vector3());
  const rest = tip();
  const hidden = b.socket.scale.x;
  take.pose(1.5, 2, placed);
  const curled = tip();
  expect(curled.distanceTo(rest)).toBeGreaterThan(0.1);
  take.stop();
  const player = new AnimationMixer(group);
  player.clipAction(baked).play();
  player.setTime(0);
  expect(tip().distanceTo(rest)).toBeLessThan(1e-5);
  player.setTime(1.5);
  expect(tip().distanceTo(curled)).toBeLessThan(1e-5);
  expect(b.socket.scale.x).toBeGreaterThan(100 * hidden);
  expect(b.socket.position.z).toBeCloseTo(1);
  expect(
    hit.object instanceof SkinnedMesh && hit.object.getVertexPosition(2, new Vector3()).z,
  ).toBeCloseTo(1);
});

test("generate.tendrils: replacing a limb retracts its skin in the take and restoring brings back its animation", () => {
  const { body, mesh, tip } = fixture();
  tip.name = "upperarm_l";
  const next = new Bone();
  next.position.x = 1;
  tip.add(next);
  body.updateMatrixWorld(true);
  const parts = anatomy(body);
  expect(parts.map((p) => p.label)).toEqual(["Left arm"]);
  const tendril = replacePart(parts[0], 1);
  const take = performanceFor(
    body,
    new AnimationClip("Raise", 1, [
      new VectorKeyframeTrack("upperarm_l.position", [0, 0.5, 1], [0, 0, 0, 0, 1, 0, 0, 0, 0]),
    ]),
  );
  const placed = [{ growth, tendril }];
  const baked = recordHybrid(body, take, 2, placed);
  take.pose(0.5, 2, placed);
  expect(tendril.socket.position.toArray()).toEqual([3, 1, 0]);
  const vertex = () => mesh.getVertexPosition(1, new Vector3());
  expect(vertex().x).toBeLessThan(0.002);
  take.pose(0.5, 2, []);
  expect(vertex().x).toBeCloseTo(1);
  expect(vertex().y).toBeCloseTo(1);
  take.stop();
  const player = new AnimationMixer(new Group().add(body, tendril.socket));
  player.clipAction(baked).play();
  player.setTime(0.5);
  body.updateMatrixWorld(true);
  expect(vertex().x).toBeLessThan(0.002);
  expect(vertex().y).toBeCloseTo(1);
});

test("generate.tendrils: the jaw opens with the tongue and closes after it rolls back in", () => {
  const { body, tip } = fixture();
  tip.name = "Jaw";
  body.updateMatrixWorld(true);
  const [part] = anatomy(body);
  expect(part.label).toBe("Tongue");
  const tendril = replacePart(part, 1);
  const take = performanceFor(body);
  const placed = [{ tendril, growth: { ...growth, motion: "Burst" as const } }];
  const closed = tip.quaternion.clone();
  take.pose(1.8, 2, placed);
  expect(tip.quaternion.angleTo(closed)).toBeGreaterThan(0.3);
  const extended = tendril.socket.scale.x;
  take.pose(3.9, 2, placed);
  expect(tip.quaternion.angleTo(closed)).toBeCloseTo(0);
  expect(tendril.socket.scale.x).toBeLessThan(extended * 0.01);
});

// A cylinder with split vertices at the UV seam. The lower half belongs
// to the torso, the upper half to the animated shoulder and elbow.
function sleeve(textured = false) {
  const source = new CylinderGeometry(0.18, 0.2, 2, 16, 12);
  if (!textured) source.deleteAttribute("uv");
  const material = new MeshStandardMaterial({ color: 0x327484, roughness: 0.7 });
  const mesh: SkinnedMesh = new SkinnedMesh(source, material);
  const torso = new Bone(),
    shoulder = new Bone(),
    elbow = new Bone();
  shoulder.name = "upperarm_l";
  elbow.position.y = 0.8;
  mesh.add(torso);
  torso.add(shoulder);
  shoulder.add(elbow);
  const indices: number[] = [],
    weights: number[] = [];
  const pos = source.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    indices.push(y > 0.7 ? 2 : y > 0 ? 1 : 0, 0, 0, 0);
    weights.push(1, 0, 0, 0);
  }
  source.setAttribute("skinIndex", new Uint16BufferAttribute(indices, 4));
  source.setAttribute("skinWeight", new Float32BufferAttribute(weights, 4));
  const skeleton = new Skeleton([torso, shoulder, elbow]);
  mesh.bind(skeleton);
  const body = new Group().add(mesh);
  const [part] = anatomy(body);
  const tendril = replacePart(part, 1);
  const take = performanceFor(
    body,
    new AnimationClip("Raise", 1, [
      new VectorKeyframeTrack("upperarm_l.position", [0, 0.5, 1], [0, 0, 0, 0.25, 0, 0, 0, 0, 0]),
    ]),
  );
  return { source, skeleton, material, mesh, body, part, tendril, take };
}

test("generate.tendrils: a fused arm shares the shoulder border and moves with the rig, including after baking", () => {
  const { source, skeleton, material, mesh, body, part, tendril, take } = sleeve();
  const placed = [{ growth, tendril }];
  expect(part.cut?.tint.getHex()).toBe(material.color.getHex());
  const clip = recordHybrid(body, take, 2, placed);
  const { geometry } = mesh;
  const [host, arm] = geometry.groups;
  const index = geometry.index!.array;
  const hostVertices = new Set(index.slice(0, host.count));
  const armVertices = new Set(index.slice(arm.start));
  const shared = [...hostVertices].filter((v) => armVertices.has(v));
  expect(shared.length).toBeGreaterThanOrEqual(16);
  expect([...hostVertices].every((v) => source.attributes.position.getY(v) < 0.7)).toBe(true);
  expect(mesh.skeleton.bones).toContain(tendril.bones.at(-1));
  const point = (v: number) => mesh.getVertexPosition(v, new Vector3());
  const before = point(shared[0]);
  take.pose(0.5, 2, placed);
  const end = index.at(-1)!;
  const curled = point(end);
  expect(point(shared[0]).x - before.x).toBeCloseTo(0.25);
  expect(part.bone.scale.x).toBe(1);
  const player = new AnimationMixer(body);
  player.clipAction(clip).play();
  player.setTime(0.5);
  body.updateMatrixWorld(true);
  expect(point(end).distanceTo(curled)).toBeLessThan(1e-5);
  player.stopAllAction();
  take.pose(0.5, 2, []);
  expect(mesh.geometry).toBe(source);
  expect(mesh.skeleton).toBe(skeleton);
  expect(mesh.material).toBe(material);
  expect(tendril.socket.parent).toBeNull();
  take.stop();
});

test("generate.tendrils: a custom finish fades from the host without recoloring its skin", () => {
  const { mesh, material, take, tendril } = sleeve(true);
  take.pose(0, 2, [
    { tendril, growth: { ...growth, tint: "#ff0000", metalness: 0.68, roughness: 0.23 } },
  ]);
  const { groups, index, attributes } = mesh.geometry;
  const at = groups[1].start;
  const rim = index!.getX(at),
    tip = index!.array.at(-1)!;
  expect(attributes.color.getY(rim)).toBeCloseTo(material.color.g);
  expect(attributes.color.getY(tip)).toBe(0);
  expect(attributes.color.getX(tip)).toBeGreaterThan(0.5);
  expect(attributes.uv.getY(rim)).toBe(0);
  expect(attributes.uv.getY(tip)).toBe(1);
  const finish = (mesh.material as MeshStandardMaterial[])[1];
  const packed = finish.roughnessMap!.image as { data: Uint8Array };
  expect(packed.data[1] / 255).toBeCloseTo(material.roughness);
  expect(packed.data.at(-3)! / 255).toBeCloseTo(0.23);
  expect(packed.data.at(-2)! / 255).toBeCloseTo(0.68);
  const w = attributes.skinWeight;
  let worst = 0;
  for (let i = 0; i < w.count; i++)
    worst = Math.max(worst, Math.abs(w.getX(i) + w.getY(i) + w.getZ(i) + w.getW(i) - 1));
  expect(worst).toBeLessThan(1e-6);
  take.stop();
});

test("generate.tendrils: only an extra arm on the removed section prevents the cut", () => {
  const { mesh, part } = sleeve();
  const hit = (height: number) => {
    const ray = new Raycaster(new Vector3(0, height, 2), new Vector3(0, 0, -1));
    return attach(ray.intersectObject(mesh)[0], 2)!;
  };
  expect(hit(0.85).anchoredOn?.(part)).toBe(true);
  expect(hit(-0.6).anchoredOn?.(part)).toBe(false);
});

test("generate.tendrils: the exported rig includes sibling helper joints and nested tentacles", () => {
  const nodes = [{ children: [1, 2] }, {}, { children: [3] }, { children: [4] }, {}];
  const skins = [
    { joints: [1, 2, 4], skeleton: 1 },
    { joints: [3, 4], skeleton: 3 },
  ];
  setSkinRoots({ nodes, skins });
  expect(skins.map((s) => s.skeleton)).toEqual([0, 3]);
});

test("generate.tendrils: a walking shoulder feeds a fixed grip, including after baking and seeking backwards", () => {
  const { body, take, tendril } = sleeve();
  const grab = { ...growth, motion: "Grab" as const, contact: 50, height: 12, twist: 40 };
  const placed = [{ tendril, growth: grab }];
  const goal = tendril.target(2, grab)!;
  const at = (i: number) => tendril.bones[i].getWorldPosition(new Vector3());
  take.pose(2, 2, placed);
  const before = at(0);
  const grip = tendril.bones.slice(10).map((_, i) => at(i + 10));
  const angles = grip.map((p) => Math.atan2(p.z - goal.center.z, p.x - goal.center.x));
  let sweep = 0;
  for (let i = 1; i < angles.length; i++) {
    const delta = angles[i] - angles[i - 1];
    sweep += Math.atan2(Math.sin(delta), Math.cos(delta));
  }
  expect(Math.abs(sweep)).toBeCloseTo(3 * Math.PI);
  function holding() {
    expect(at(0).distanceTo(before)).toBeCloseTo(0.25);
    grip.forEach((p, i) => expect(at(10 + i).distanceTo(p)).toBeLessThan(1e-5));
  }
  take.pose(2.5, 2, placed);
  holding();
  take.pose(3.95, 2, placed);
  expect(at(24).distanceTo(goal.center)).toBeGreaterThan(2 * goal.radius);
  take.pose(2.5, 2, placed);
  holding();
  const clip = recordHybrid(body, take, 2, placed);
  const player = new AnimationMixer(body);
  player.clipAction(clip).play();
  player.setTime(2.5);
  holding();
  player.stopAllAction();
  take.stop();
});

test("generate.tendrils: independently timed hits interrupt an inspection and return to the live pose", () => {
  const { body, clip, hit } = fixture();
  body.updateMatrixWorld(true);
  const first = attach(hit, 1)!,
    second = attach(hit, 2)!;
  const take = performanceFor(body, clip);
  const strike = { ...growth, motion: "Hit" as const, contact: 50, twist: 65 };
  const goal = first.target(2, strike)!;
  const placed = [
    { tendril: first, growth: strike },
    { tendril: second, growth: { ...strike, contact: 75 } },
  ];
  const gap = (arm: typeof first) =>
    arm.bones.at(-1)!.getWorldPosition(new Vector3()).distanceTo(goal.center) - goal.radius;
  take.pose(2, 2, placed);
  expect(gap(first)).toBeCloseTo(0);
  expect(gap(second)).toBeGreaterThan(0.1);
  take.pose(3, 2, placed);
  expect(gap(second)).toBeCloseTo(0);
  const after = gap(first);
  const curious = [{ tendril: first, growth: { ...strike, motion: "Curious" as const } }];
  take.pose(3, 2, curious);
  expect(gap(first)).toBeCloseTo(after);
  take.pose(2, 2, curious);
  expect(gap(first)).toBeGreaterThan(0.05);
  take.stop();
});

test("generate.tendrils: an early tongue hit winds up across the loop and bakes contact between frames", () => {
  const { body, tip } = fixture();
  tip.name = "Jaw";
  body.updateMatrixWorld(true);
  const [part] = anatomy(body);
  const tongue = replacePart(part, 1);
  const take = performanceFor(body);
  const strike = { ...growth, motion: "Hit" as const, contact: 4.2, twist: 45 };
  const placed = [{ tendril: tongue, growth: strike }];
  const goal = tongue.target(2, strike)!;
  const end = () => tongue.bones.at(-1)!.getWorldPosition(new Vector3());
  take.pose(0, 2, placed);
  const start = end();
  take.pose(take.duration, 2, placed);
  expect(end().distanceTo(start)).toBeLessThan(1e-6);
  const clip = recordHybrid(body, take, 2, placed);
  take.stop();
  const player = new AnimationMixer(new Group().add(body, tongue.socket));
  player.clipAction(clip).play();
  const cue = Math.fround(take.duration * 0.042);
  expect(clip.tracks.some((track) => track.times.includes(cue))).toBe(true);
  player.setTime(cue);
  expect(end().distanceTo(goal.center)).toBeCloseTo(goal.radius, 5);
  expect(tip.quaternion.w).toBeLessThan(1);
  player.stopAllAction();
});
