import {
  AnimationClip,
  AnimationMixer,
  Color,
  Group,
  type Intersection,
  type KeyframeTrack,
  MathUtils,
  Matrix4,
  Mesh,
  NumberKeyframeTrack,
  Object3D,
  PropertyBinding,
  QuaternionKeyframeTrack,
  Quaternion,
  Triangle,
  Vector3,
  VectorKeyframeTrack,
} from "three";
import type { Part } from "./anatomy";
import { fps, restLength } from "./pursuit";
import { performGesture } from "./gesture";
import { graft } from "./graft";
import { armBones, bendArm, mountedArm } from "./pursuit-rig";

export type Growth = {
  motion: "Curl" | "Burst" | "Curious" | "Hit" | "Grab";
  contact: number;
  distance: number;
  height: number;
  length: number;
  width: number;
  twist: number;
  tint?: string;
  roughness: number;
  metalness: number;
};
type Tendril = ReturnType<typeof makeTendril>;

// Save the hit in the triangle, not in world space or relative to the nearest
// bone. Vertices may blend several bones and morph targets at once.
export function attach(hit: Intersection, id: number) {
  const { object, face, barycoord } = hit;
  if (!(object instanceof Mesh) || !face || !barycoord) return;
  const triangle = new Triangle();
  const x = new Vector3(),
    y = new Vector3(),
    z = new Vector3();
  const basis = new Matrix4();
  const follow = (socket: Group) => {
    const { a, b, c } = triangle;
    object.getVertexPosition(face.a, a).applyMatrix4(object.matrixWorld);
    object.getVertexPosition(face.b, b).applyMatrix4(object.matrixWorld);
    object.getVertexPosition(face.c, c).applyMatrix4(object.matrixWorld);
    socket.position
      .copy(a)
      .multiplyScalar(barycoord.x)
      .addScaledVector(b, barycoord.y)
      .addScaledVector(c, barycoord.z);
    triangle.getNormal(y);
    if (!y.lengthSq()) return;
    x.subVectors(b, a).normalize();
    z.crossVectors(x, y);
    socket.quaternion.setFromRotationMatrix(basis.makeBasis(x, y, z));
  };
  const anchoredOn = (part: Part) =>
    part.cut?.mesh === object && part.cut.removes(face.a, face.b, face.c);
  return makeTendril(id, follow, undefined, anchoredOn);
}

export function replacePart(part: Part, id: number) {
  return makeTendril(id, part.follow, part);
}

function makeTendril(
  id: number,
  follow: (socket: Group) => void,
  part?: Part,
  anchoredOn?: (part: Part) => boolean,
) {
  const tongue = part?.label === "Tongue";
  const tail = part?.label === "Tail";
  const cut = part?.cut;
  const socket = new Group();
  socket.name = "Growth_" + id;
  const arm = cut ? undefined : mountedArm(tongue);
  const bones = arm?.skeleton.bones ?? armBones(25);
  const bend = bendArm(bones);
  if (arm) {
    arm.name = socket.name + "_Skin";
    socket.add(arm);
  } else if (cut) {
    socket.add(bones[0]);
    socket.position.copy(cut.center);
    socket.quaternion.copy(part.direction!);
  }
  const lead = cut?.normal.clone().applyQuaternion(socket.quaternion.clone().invert());
  const align = new Quaternion();
  if (lead) {
    const up = new Vector3(0, 1, 0);
    lead.lerp(up, 0.15).normalize();
    socket.quaternion.multiply(align.setFromUnitVectors(up, lead));
    align.invert();
  }
  const path = bones.map((bone, i) => {
    bone.name = socket.name + "_" + i;
    return new Vector3();
  });
  // Fix the target in the stage, even as a walking shoulder swings past it.
  if (!part) follow(socket);
  const origin = part?.origin ?? socket.position.clone();
  const heading = (
    part?.heading.clone() ?? new Vector3(0, 1, 0).applyQuaternion(socket.quaternion)
  ).setY(0);
  if (heading.lengthSq() < 0.01) heading.set(0, 0, 1);
  heading.normalize();
  function target(size: number, growth: Growth) {
    if (growth.motion === "Curl" || growth.motion === "Burst") return;
    const forward = heading
      .clone()
      .applyAxisAngle(Object3D.DEFAULT_UP, MathUtils.degToRad(growth.twist));
    const center = origin.clone().addScaledVector(forward, (size * growth.distance) / 100);
    center.y += (size * growth.height) / 100;
    // Approximate the radius where the first turn begins, at joint ten.
    const wrist = cut ? (0.069 * growth.width) / 80 : 0.065;
    return { center, forward, radius: size * 0.075, wrist };
  }
  const original = arm?.geometry.attributes.color.clone();
  let last: Growth | undefined;
  function finish(growth: Growth) {
    if (!arm || !original || last === growth) return;
    last = growth;
    arm.material.roughness = growth.roughness;
    arm.material.metalness = growth.metalness;
    const attr = arm.geometry.attributes.color;
    const tint = growth.tint && new Color(growth.tint);
    const color = new Color();
    for (let i = 0; i < attr.count; i++) {
      color.fromBufferAttribute(original, i);
      if (tint) {
        const light = 0.5 + color.r * 0.75;
        color.copy(tint).multiplyScalar(light);
      }
      attr.setXYZ(i, color.r, color.g, color.b);
    }
    attr.needsUpdate = true;
  }
  const scale = new Vector3();
  // A golden angle between neighbours avoids a synchronized fan.
  const offset = (id * 0.381966) % 1;
  function extension(phase: number, motion: Growth["motion"]) {
    if (motion !== "Burst") return 1;
    if (tongue)
      return (
        MathUtils.smoothstep(phase, 0.12, 0.34) * (1 - MathUtils.smoothstep(phase, 0.56, 0.85))
      );
    const t = phase - offset * 0.13;
    return MathUtils.smoothstep(t, 0.16, 0.26) * (1 - MathUtils.smoothstep(t, 0.58, 0.86));
  }
  const pose = (phase: number, size: number, growth: Growth, duration: number) => {
    if (!cut) follow(socket);
    finish(growth);
    const burst = growth.motion === "Burst";
    const out = extension(phase, growth.motion);
    const angle = (phase + offset) * Math.PI * 2;
    const width = growth.width / 100;
    const reach = (size * growth.length) / 100;
    let step = restLength / (path.length - 1) / width;
    if (cut) {
      // The root is part of the shoulder. Leave a rounded stump when
      // retracted and keep thickness independent of requested reach.
      const radius = cut.radius * part.bone.getWorldScale(scale).x;
      const shrink = 0.08 + 0.92 * out;
      socket.scale.setScalar(6 * cut.radius * shrink);
      step = (reach * out + radius * (1 - out)) / (6 * radius * shrink * (path.length - 1));
      path[0].set(0, 0, 0);
    } else {
      socket.scale.setScalar((reach / restLength) * width * Math.max(0.001, out));
      path[0].set(0, -0.12, 0);
    }
    const goal = target(size, growth);
    if (goal) {
      socket.updateWorldMatrix(true, false);
      performGesture(path, socket.matrixWorld, goal, growth, { phase, offset, duration });
      bend(path);
      return;
    }
    const turn = MathUtils.degToRad(growth.twist) + (tail ? 0 : offset * 2 * Math.PI);
    for (let i = 1; i < path.length; i++) {
      const u = i / (path.length - 1);
      const wave = angle * 2 - u * 6;
      const curl = (burst ? 0.42 : 1) * (1.25 * Math.sin(wave) * u + 2.35 * u ** 3);
      const yaw = turn + 0.52 * Math.sin(angle - 3 * u);
      let tilt = 0.76 * Math.sin(u * 2.7) + curl;
      // Leave the rump before curling the tip back toward the body.
      if (tail) tilt = 0.24 * Math.sin(u * 2.7) + curl * u ** 1.5;
      if (tongue) tilt = MathUtils.smoothstep(u, 0.18, 0.65) * (curl + 0.45 + 5.2 * (1 - out) * u);
      path[i].set(Math.cos(yaw) * Math.sin(tilt), Math.cos(tilt), Math.sin(yaw) * Math.sin(tilt));
      if (lead)
        path[i]
          .lerp(lead, 1 - MathUtils.smoothstep(u, 0, 0.28))
          .normalize()
          .applyQuaternion(align);
      path[i].multiplyScalar(step).add(path[i - 1]);
    }
    bend(path);
  };
  return { id, socket, bones, pose, part, extension, anchoredOn, target };
}

export type Placed = { tendril: Tendril; growth: Growth };

export function performanceFor(body: Object3D, clip?: AnimationClip) {
  const mixer = new AnimationMixer(body);
  const action = clip && mixer.clipAction(clip);
  // Give even a fast gait time for one complete emergence and withdrawal.
  const cycle = clip?.duration || 4;
  const duration = Math.max(1, Math.round(4 / cycle)) * cycle;
  const changed: Part[] = [];
  let mounted: Placed[] | undefined;
  let undo: (() => void)[] = [];
  function mount(placed: Placed[]) {
    if (mounted === placed) return;
    // Scrubbing contact or aim changes the pose only. Keep the skin and
    // its textures until a limb or its surface actually changes.
    if (
      mounted?.length === placed.length &&
      mounted.every(({ tendril, growth }, i) => {
        const next = placed[i];
        return (
          tendril === next.tendril &&
          growth.width === next.growth.width &&
          growth.tint === next.growth.tint &&
          growth.roughness === next.growth.roughness &&
          growth.metalness === next.growth.metalness
        );
      })
    ) {
      mounted = placed;
      return;
    }
    undo.forEach((restore) => restore());
    mounted = placed;
    const groups = Map.groupBy(
      placed.filter((p) => p.tendril.part?.cut),
      (p) => p.tendril.part!.cut!.mesh,
    );
    undo = Array.from(groups, ([mesh, items]) => graft(mesh, items));
  }
  function restore() {
    for (const part of changed) part.restore();
    changed.length = 0;
  }
  function pose(time: number, size: number, placed: Placed[]) {
    restore();
    mount(placed);
    action?.play();
    mixer.setTime(time);
    for (const { tendril, growth } of placed) {
      if (!tendril.part || tendril.part.cut) continue;
      tendril.part.apply(tendril.extension(time / duration, growth.motion));
      changed.push(tendril.part);
    }
    body.updateMatrixWorld(true);
    for (const { tendril, growth } of placed)
      if (tendril.part?.cut) {
        tendril.pose(time / duration, size, growth, duration);
        tendril.socket.updateMatrixWorld(true);
      }
    for (const { tendril, growth } of placed)
      if (!tendril.part?.cut) tendril.pose(time / duration, size, growth, duration);
  }
  return {
    pose,
    duration,
    clip,
    stop: () => {
      restore();
      mount([]);
      mixer.stopAllAction();
    },
  };
}

// Sample both motions on the same clock. The downloaded clip needs no
// constraint system or Supplydrop code to keep the roots on the skin.
export function recordHybrid(
  body: Object3D,
  take: ReturnType<typeof performanceFor>,
  size: number,
  placed: Placed[],
) {
  const frames = Math.ceil(take.duration * fps);
  const samples = new Set(
    Array.from({ length: frames + 1 }, (_, i) => Math.fround((i * take.duration) / frames)),
  );
  // Include the exact contact frame even between regular samples.
  for (const { growth } of placed) {
    if (growth.motion === "Hit" || growth.motion === "Grab")
      samples.add(Math.fround((growth.contact / 100) * take.duration));
  }
  const times = [...samples].sort((a, b) => a - b);
  const tracks: KeyframeTrack[] = [];
  const sample: ((frame: number) => void)[] = [];
  function record(node: Object3D, property: string) {
    const key = node.uuid + "." + property;
    if (
      node instanceof Mesh &&
      property === "morphTargetInfluences" &&
      node.morphTargetInfluences
    ) {
      const weights = node.morphTargetInfluences;
      const track = new NumberKeyframeTrack(
        key,
        times,
        new Float32Array(times.length * weights.length),
      );
      tracks.push(track);
      sample.push((i) => track.values.set(weights, i * weights.length));
    } else if (property === "position" || property === "quaternion" || property === "scale") {
      const rotation = property === "quaternion";
      const Track = rotation ? QuaternionKeyframeTrack : VectorKeyframeTrack;
      const count = rotation ? 4 : 3;
      const track = new Track(key, times, new Float32Array(times.length * count));
      tracks.push(track);
      sample.push((i) => node[property].toArray(track.values, i * count));
    }
  }
  for (const track of take.clip?.tracks ?? []) {
    const { nodeName, propertyName } = PropertyBinding.parseTrackName(track.name);
    const node = PropertyBinding.findNode(body, nodeName);
    if (node instanceof Object3D) record(node, propertyName);
  }
  for (const {
    tendril: { socket, bones, part },
  } of placed) {
    if (
      part &&
      !part.cut &&
      !tracks.some((track) => track.name === part.bone.uuid + "." + part.property)
    )
      record(part.bone, part.property);
    record(socket, "position");
    record(socket, "quaternion");
    record(socket, "scale");
    for (const bone of bones) {
      record(bone, "position");
      record(bone, "quaternion");
    }
  }
  times.forEach((time, i) => {
    take.pose(i === times.length - 1 ? take.duration : time, size, placed);
    for (const write of sample) write(i);
  });
  const moves = new Set(placed.map(({ growth }) => growth.motion));
  const name = [take.clip?.name || "Tendrils", ...moves].join("-");
  return new AnimationClip(name, take.duration, tracks).optimize();
}

// GLTFExporter assumes joint zero is the root. A character can list its
// helpers first, with a shared parent that isn't itself a weighted bone.
export function setSkinRoots({
  nodes,
  skins = [],
}: {
  nodes: { children?: number[] }[];
  skins?: { joints: number[]; skeleton?: number }[];
}) {
  const parent = new Map<number, number>();
  nodes.forEach((node, i) => node.children?.forEach((child) => parent.set(child, i)));
  function ancestors(joint: number) {
    const path = [joint];
    while (parent.has(joint)) {
      joint = parent.get(joint)!;
      path.push(joint);
    }
    return path;
  }
  for (const skin of skins) {
    const paths = skin.joints.map(ancestors);
    skin.skeleton = paths[0].find((id) => paths.every((path) => path.includes(id)));
  }
}
