import {
  AnimationClip,
  AnimationMixer,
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
  Triangle,
  Vector3,
  VectorKeyframeTrack,
} from "three";
import type { Part } from "./anatomy";
import { fps, restLength } from "./pursuit";
import { mountedArm } from "./pursuit-rig";

export type Growth = { motion: "Curl" | "Burst"; length: number; width: number; twist: number };
type Tendril = NonNullable<ReturnType<typeof attach>>;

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
  return makeTendril(id, (socket) => {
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
  });
}

export function replacePart(part: Part, id: number) {
  return makeTendril(id, part.follow, part);
}

function makeTendril(id: number, follow: (socket: Group) => void, part?: Part) {
  const tongue = part?.label === "Tongue";
  const tail = part?.label === "Tail";
  const { arm, bend } = mountedArm(tongue);
  const socket = new Group();
  socket.name = "Growth_" + id;
  arm.name = socket.name + "_Skin";
  socket.add(arm);
  const path = arm.skeleton.bones.map((bone, i) => {
    bone.name = socket.name + "_" + i;
    return new Vector3();
  });
  // A golden angle between neighbours avoids a synchronized fan.
  const offset = (id * 0.381966) % 1;
  function extension(phase: number, motion: Growth["motion"]) {
    if (motion === "Curl") return 1;
    if (tongue)
      return (
        MathUtils.smoothstep(phase, 0.12, 0.34) * (1 - MathUtils.smoothstep(phase, 0.56, 0.85))
      );
    const t = phase - offset * 0.13;
    return MathUtils.smoothstep(t, 0.16, 0.26) * (1 - MathUtils.smoothstep(t, 0.58, 0.86));
  }
  const pose = (phase: number, size: number, growth: Growth) => {
    follow(socket);
    const burst = growth.motion === "Burst";
    const out = extension(phase, growth.motion);
    const angle = (phase + offset) * Math.PI * 2;
    const width = growth.width / 100;
    socket.scale.setScalar(
      ((size * growth.length) / 100 / restLength) * width * Math.max(0.001, out),
    );
    // Start inside the skin. Integrate a travelling bend along the length
    // so the cross-section can change without changing the reach.
    path[0].set(0, -0.12, 0);
    const step = restLength / (path.length - 1) / width;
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
      path[i]
        .set(Math.cos(yaw) * Math.sin(tilt), Math.cos(tilt), Math.sin(yaw) * Math.sin(tilt))
        .multiplyScalar(step)
        .add(path[i - 1]);
    }
    bend(path);
  };
  return { id, socket, arm, pose, part, extension };
}

export type Placed = { tendril: Tendril; growth: Growth };

export function performanceFor(body: Object3D, clip?: AnimationClip) {
  const mixer = new AnimationMixer(body);
  const action = clip && mixer.clipAction(clip);
  // Give even a fast gait time for one complete emergence and withdrawal.
  const cycle = clip?.duration || 4;
  const duration = Math.max(1, Math.round(4 / cycle)) * cycle;
  const changed: Part[] = [];
  function restore() {
    for (const part of changed) part.restore();
    changed.length = 0;
  }
  function pose(time: number, size: number, placed: Placed[]) {
    restore();
    action?.play();
    mixer.setTime(time);
    for (const { tendril, growth } of placed) {
      if (!tendril.part) continue;
      tendril.part.apply(tendril.extension(time / duration, growth.motion));
      changed.push(tendril.part);
    }
    body.updateMatrixWorld(true);
    for (const { tendril, growth } of placed) tendril.pose(time / duration, size, growth);
  }
  return {
    pose,
    duration,
    clip,
    stop: () => {
      restore();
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
  const times = Array.from({ length: frames + 1 }, (_, i) => (i * take.duration) / frames);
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
    tendril: { socket, arm, part },
  } of placed) {
    if (part && !tracks.some((track) => track.name === part.bone.uuid + "." + part.property))
      record(part.bone, part.property);
    record(socket, "position");
    record(socket, "quaternion");
    record(socket, "scale");
    for (const bone of arm.skeleton.bones) {
      record(bone, "position");
      record(bone, "quaternion");
    }
  }
  times.forEach((time, i) => {
    take.pose(time, size, placed);
    for (const write of sample) write(i);
  });
  return new AnimationClip(take.clip?.name || "Tendrils", take.duration, tracks).optimize();
}
