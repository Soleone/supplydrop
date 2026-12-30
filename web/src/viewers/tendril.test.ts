import {
  AnimationClip,
  AnimationMixer,
  Bone,
  BufferGeometry,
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
import { replacePart, attach, type Growth, performanceFor, recordHybrid } from "./tendril";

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

const growth: Growth = { motion: "Curl", length: 50, width: 50, twist: 0 };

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
  const tip = () => a.arm.skeleton.bones.at(-1)!.getWorldPosition(new Vector3());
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
