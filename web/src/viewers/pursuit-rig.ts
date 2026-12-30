import {
  AnimationClip,
  Bone,
  BufferGeometry,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  MathUtils,
  Mesh,
  MeshStandardMaterial,
  NumberKeyframeTrack,
  Quaternion,
  QuaternionKeyframeTrack,
  Skeleton,
  SkinnedMesh,
  SphereGeometry,
  TorusGeometry,
  Uint16BufferAttribute,
  Vector3,
  VectorKeyframeTrack,
} from "three";
import {
  attacks,
  ensemble,
  type Attack,
  duration,
  fps,
  joints,
  restLength,
  solve,
  strikePose,
  thickness,
  type Trial,
} from "./pursuit";

const up = new Vector3(0, 1, 0);

// Store radial changes as morphs. Scaling a joint in the chain would
// scale every downstream joint and move the striking point off target.
const bands = 10;
function muscles(g: BufferGeometry, striking: boolean) {
  const positions = g.getAttribute("position");
  const rings = g.getAttribute("skinIndex");
  g.morphTargetsRelative = true;
  g.morphAttributes.position = [];
  function bulge(name: string, center: number, width: number, gain: number) {
    const offset = new Float32BufferAttribute(new Float32Array(positions.count * 3), 3);
    offset.name = name;
    for (let i = 0; i < positions.count; i++) {
      const u = rings.getX(i) / (joints - 1);
      // Let the contraction dissipate before it reaches the tapered end.
      const fade = name === "Head" ? 1 : 1 - MathUtils.smoothstep(u, 0.6, 0.82);
      const amount = fade * gain * Math.exp(-(((u - center) / width) ** 2));
      offset.setXYZ(i, positions.getX(i) * amount, 0, positions.getZ(i) * amount);
    }
    g.morphAttributes.position!.push(offset);
  }
  bulge("Head", 0.912, 0.066, 2.6);
  if (!striking) return;
  bulge("Shoulder", 0.33, 0.2, 0.46);
  for (let i = 0; i < bands; i++) bulge("Pulse_" + i, 0.12 + (0.61 * i) / (bands - 1), 0.118, 0.55);
}

// Reshape the existing last 36 rings, including their normals. No prop
// is attached or swapped at the moment the arm changes shape.
function edge(g: BufferGeometry, attack: "Spike" | "Flare" | "Axe" | "Barbs") {
  const positions = g.getAttribute("position");
  const blade = positions.clone();
  const colors = g.getAttribute("color");
  for (let i = 108; i < joints; i++) {
    const t = (i - 108) / 36;
    const fade = MathUtils.smoothstep(t, 0, 0.19);
    for (let j = 0; j < 24; j++) {
      const k = i * 24 + j;
      const a = (j * Math.PI) / 12;
      const x = Math.cos(a),
        z = Math.sin(a);
      if (attack === "Spike" || attack === "Flare") {
        const width =
          (attack === "Spike" ? 0.084 : 0.22) *
          (1 - t ** 1.6) *
          (0.72 + 0.28 * Math.abs(Math.cos(2 * a)));
        blade.setXYZ(
          k,
          MathUtils.lerp(positions.getX(k), x * width, fade),
          positions.getY(k),
          MathUtils.lerp(positions.getZ(k), z * width, fade),
        );
      } else {
        // Flare one side into a crescent with a concave heel and a fine bevel.
        const arc = Math.max(0, 1 - ((t - 0.61) / 0.39) ** 2);
        // Five teeth share a low spine. Use integer ring positions so each
        // tooth has a single sharp summit even at the lowest resolution.
        const tooth = Math.max(0, 1 - Math.abs(((i - 108) % 7) - 4) / 3.5);
        const barbs = 0.11 + tooth ** 1.65 * (0.62 + 0.36 * Math.sin(t * Math.PI));
        const beard = attack === "Barbs" ? barbs * fade : 0.98 * arc ** 0.3;
        const back = 0.14 * Math.sin(Math.PI * t) + 0.18 * Math.exp(-(((t - 0.56) / 0.09) ** 2));
        const f = (1 - x) / 2;
        blade.setXYZ(
          k,
          positions.getX(k) + back * (1 - f) - beard * f,
          positions.getY(k) +
            (attack === "Barbs"
              ? f * beard * 0.16
              : f *
                f *
                MathUtils.smoothstep(t, 0.22, 0.48) *
                (t - 0.61) *
                (t < 0.61 ? 0.48 : 1.38)),
          z * (0.058 + 0.065 * arc) * (1 - 0.76 * f) * (1 - MathUtils.smoothstep(t, 0.9, 1)),
        );
      }
      // Fade the repeating body markings into continuous bands across the
      // bevel. The palette follows the surface in exported GLBs too.
      if (attack === "Axe" || attack === "Spike") {
        const rim = attack === "Axe" ? -x : Math.abs(Math.cos(2 * a));
        const color = new Color(0x290d24)
          .lerp(new Color(0xb7213b), 0.55 + 0.38 * z * z)
          .lerp(new Color(0xffb766), MathUtils.smoothstep(rim, 0.84, 1));
        const c = new Color().fromBufferAttribute(colors, k).lerp(color, fade);
        colors.setXYZ(k, c.r, c.g, c.b);
      }
    }
  }
  const shaped = new BufferGeometry();
  shaped.setIndex(g.index);
  shaped.setAttribute("position", blade);
  shaped.computeVertexNormals();
  const normals = shaped.getAttribute("normal");
  for (const [name, attr] of [
    ["position", blade],
    ["normal", normals],
  ] as const) {
    const base = g.getAttribute(name);
    for (let i = 0; i < attr.count; i++)
      attr.setXYZ(
        i,
        attr.getX(i) - base.getX(i),
        attr.getY(i) - base.getY(i),
        attr.getZ(i) - base.getZ(i),
      );
    attr.name = attack;
    (g.morphAttributes[name] ??= []).push(attr);
  }
  g.morphTargetsRelative = true;
}

function skin(mode: Trial["mode"] | "Mounted", attack?: Attack, hooks = true) {
  const aimed = mode === "Strike" || mode === "Track";
  const vertices = [],
    colors = [],
    indices: number[] = [],
    weights: number[] = [],
    faces = [];
  const sides = 24;
  // A short appendage needs fewer joints than a room-length chase. Keep the
  // surface detail and blend intermediate rings between neighbouring bones.
  const stride = mode === "Mounted" ? 6 : 1;
  const count = (joints - 1) / stride + 1;
  function bindRing(ring: number) {
    const at = ring / stride;
    const low = Math.floor(at);
    indices.push(low, at === low ? 0 : low + 1, 0, 0);
    weights.push(1 - (at - low), at - low, 0, 0);
  }
  const ink = new Color(0x16091e),
    flesh = new Color(0xc42644),
    gold = new Color(0xffac57);
  for (let i = 0; i < joints; i++) {
    const u = i / (joints - 1);
    for (let j = 0; j < sides; j++) {
      const a = (2 * Math.PI * j) / sides;
      const ridge = 0.5 + 0.5 * Math.cos(a * 6 + u * 18);
      const ribs = 0.5 + 0.5 * Math.cos(2.1 * i + 1.7 * Math.cos(a * 2));
      const taper =
        mode === "Mounted"
          ? 1 - 0.8 * u
          : aimed || attack
            ? 1 - 0.45 * MathUtils.smoothstep(u, 0.55, 1)
            : 1;
      const r = taper * thickness(u) * (0.93 + 0.055 * ridge + 0.015 * ribs);
      vertices.push(r * Math.cos(a), u * restLength, r * Math.sin(a));
      const color = ink.clone().lerp(flesh, 0.03 + 0.63 * ridge ** 2 + 0.34 * ribs ** 2);
      if ((j + Math.floor(i / 8)) % 12 === 0 || (j % 6 === 1 && i % 6 === 0))
        color.lerp(gold, 0.85);

      colors.push(color.r, color.g, color.b);
      bindRing(i);
      const start = i * sides,
        v = start + j,
        w = start + ((j + 1) % sides);
      if (i > 0) faces.push(v - sides, v, w, w, w - sides, v - sides);
      if (j > 0 && j < sides - 1) {
        if (i === 0) faces.push(start, v, w);
        if (i === joints - 1) faces.push(start, w, v);
      }
    }
  }
  // Swept hooks grow in opposing rows at the root, clear of the gripping surface.
  for (let i = 5; hooks && i < 30; i += 4) {
    const u = i / (joints - 1),
      r = thickness(u);
    for (const side of [0, Math.PI]) {
      const angle = side + 0.44 + u * 3;
      const sin = Math.sin(angle),
        cos = Math.cos(angle);
      for (let band = 0; band <= 5; band++) {
        const s = band / 5,
          width = r * (0.41 * (1 - s) ** 1.6 + 0.009),
          reach = r * (0.77 + 1.34 * s);
        const start = vertices.length / 3;
        for (let j = 0; j < 8; j++) {
          const a = (j * Math.PI) / 4;
          const lateral = width * Math.sin(a);
          vertices.push(
            reach * cos - lateral * sin,
            u * restLength + width * Math.cos(a) - r * 0.95 * s * s,
            reach * sin + lateral * cos,
          );
          const color = ink.clone().lerp(gold, s ** 2);
          colors.push(color.r, color.g, color.b);
          bindRing(i);
          if (band) {
            const v = start + j,
              w = start + ((j + 1) % 8);
            faces.push(v - 8, w - 8, w, w, v, v - 8);
          }
        }
      }
    }
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(vertices, 3));
  g.setAttribute("color", new Float32BufferAttribute(colors, 3));
  g.setAttribute("skinIndex", new Uint16BufferAttribute(indices, 4));
  g.setAttribute("skinWeight", new Float32BufferAttribute(weights, 4));
  g.setIndex(faces);
  g.computeVertexNormals();
  if (attack && attack !== "Grab") {
    edge(g, attack);
    edge(g, attack === "Axe" ? "Barbs" : "Flare");
  }
  if (aimed) muscles(g, mode === "Strike");
  const mesh = new SkinnedMesh(
    g,
    new MeshStandardMaterial({ vertexColors: true, roughness: 0.29, metalness: 0.22 }),
  );
  mesh.name = attack ?? "Tendril";
  mesh.castShadow = true;
  mesh.frustumCulled = false;
  const bones = armBones(count, attack);
  mesh.add(bones[0]);
  mesh.updateMatrixWorld();
  mesh.bind(new Skeleton(bones));
  return mesh;
}

export function armBones(count: number, attack?: Attack) {
  const bones: Bone[] = [];
  for (let i = 0; i < count; i++) {
    const bone = new Bone();
    bone.name = (attack ? attack + "_" : "Arm_0_") + i;
    if (i) bone.position.y = restLength / (count - 1);
    if (i) bones[i - 1].add(bone);
    bones.push(bone);
  }
  return bones;
}

function payload({ shape, radius: r }: Trial) {
  const target = new Group();
  target.name = "Target";
  const orb = shape === "Orb";
  const core = new Mesh(
    orb ? new SphereGeometry(r, 48, 32) : new CylinderGeometry(r, r, 2, 48),
    new MeshStandardMaterial({
      color: 0x3de2da,
      emissive: 0x074a54,
      roughness: 0.17,
      metalness: 0.38,
    }),
  );
  core.castShadow = true;
  target.add(core);
  const metal = new MeshStandardMaterial({ color: 0x385363, metalness: 0.65, roughness: 0.3 });
  const light = new MeshStandardMaterial({ color: 0xbbffff, emissive: 0x71ede9 });
  for (const sign of [-1, 1]) {
    const width = orb ? r * 0.59 : r * 1.04;
    const rim = new Mesh(new CylinderGeometry(width, width, 0.13, 48), metal);
    rim.position.y = sign * (orb ? 0.815 * r : 0.965);
    target.add(rim);
    const halo = new Mesh(new TorusGeometry(width, 0.016, 6, 48), light);
    halo.position.y = rim.position.y;
    halo.rotation.x = Math.PI / 2;
    target.add(halo);
  }
  return target;
}

export function makeArm(mode: Trial["mode"], attack?: Attack) {
  const arm = skin(mode, attack);
  const bend = bendArm(arm.skeleton.bones);
  function pose(
    path: Vector3[],
    frame: number,
    settings: Trial,
    poses?: ReturnType<typeof ensemble>,
  ) {
    const {
      centers,
      length,
      morph = 0,
    } = poses && attack ? poses[attack] : solve(settings, path, frame, attack);
    const weights = arm.morphTargetInfluences;
    if (weights && attack) {
      const mix = attack === "Spike" ? settings.flare : Number(settings.barbs);
      weights[0] = morph * (1 - mix);
      weights[1] = morph * mix;
    } else if (weights) {
      weights[0] = settings.bulbousTip ? 0.7 : 0;
      if (settings.mode === "Strike") {
        const { tension, impact, travel, pulse } = strikePose(frame, settings.headWeight);
        if (settings.bulbousTip) weights[0] += 0.3 * impact;
        weights[1] = tension;
        const at = travel * (bands - 1);
        for (let i = 0; i < bands; i++) weights[i + 2] = pulse * Math.max(0, 1 - Math.abs(i - at));
      }
    }
    bend(centers, !attack && weights ? path[frame] : undefined);
    return length;
  }
  return { arm, pose, bend };
}

export function mountedArm(tongue: boolean) {
  return skin("Mounted", undefined, !tongue);
}

export function bendArm(bones: Bone[]) {
  const tangent = new Vector3(),
    prior = new Vector3(),
    rotation = new Quaternion(),
    inverse = new Quaternion();
  return function bend(centers: Vector3[], aim?: Vector3, roll = 0) {
    prior.copy(up);
    rotation.identity();
    for (let i = 0; i < bones.length; i++) {
      // Transport the cross-section along the curve. A straight segment has
      // no curvature normal, so deriving a frame from curvature would flip it.
      tangent
        .subVectors(centers[Math.min(i + 1, bones.length - 1)], centers[Math.max(i - 1, 0)])
        .normalize();
      if (aim && i === bones.length - 1) tangent.subVectors(aim, centers[i]).normalize();
      inverse.copy(rotation).invert();
      const bone = bones[i];
      if (i) bone.position.subVectors(centers[i], centers[i - 1]).applyQuaternion(inverse);
      else bone.position.copy(centers[i]);
      rotation.premultiply(bone.quaternion.setFromUnitVectors(prior, tangent)).normalize();
      if (i === 0 && roll) rotation.multiply(new Quaternion().setFromAxisAngle(up, roll));
      bone.quaternion.multiplyQuaternions(inverse, rotation);
      prior.copy(tangent);
    }
  };
}

export function makeRig(trial: Trial) {
  const group = new Group(),
    target = payload(trial);
  const parts =
    trial.mode === "Ambush"
      ? (trial.arms === "All" ? attacks : [trial.arms]).map((action) => makeArm(trial.mode, action))
      : [makeArm(trial.mode)];
  const arms = parts.map((part) => part.arm);
  group.add(...arms, target);
  function pose(path: Vector3[], frame: number, settings = trial) {
    target.position.copy(path[frame]);
    const poses = parts.length > 1 ? ensemble(settings, path, frame) : undefined;
    return Math.max(...parts.map((part) => part.pose(path, frame, settings, poses)));
  }
  return { group, arms, arm: arms[0], target, pose };
}

// Bake the same solved poses the user saw. Scenery and camera stay out of the asset.
export async function bake(trial: Trial, path: Vector3[]) {
  const { group, arms, target, pose } = makeRig(trial);
  const objects = [target, ...arms.flatMap((arm) => arm.skeleton.bones)];
  const tracks = objects.map(() => ({ position: [] as number[], rotation: [] as number[] }));
  const contractions = arms.map(() => [] as number[]);
  const times = path.map((_, i) => i / fps);
  for (let i = 0; i < path.length; i++) {
    pose(path, i);
    arms.forEach((arm, k) => {
      if (arm.morphTargetInfluences) contractions[k].push(...arm.morphTargetInfluences);
    });
    objects.forEach((obj, k) => {
      const { position, rotation } = tracks[k];
      obj.position.toArray(position, i * 3);
      obj.quaternion.toArray(rotation, i * 4);
    });
  }
  const clip = new AnimationClip(
    trial.mode,
    duration,
    objects.flatMap((obj, k) => {
      const position = new VectorKeyframeTrack(obj.name + ".position", times, tracks[k].position);
      return obj === target
        ? [position]
        : [
            position,
            new QuaternionKeyframeTrack(obj.name + ".quaternion", times, tracks[k].rotation),
          ];
    }),
  );
  arms.forEach((arm, k) => {
    if (contractions[k].length)
      clip.tracks.push(
        new NumberKeyframeTrack(arm.name + ".morphTargetInfluences", times, contractions[k]),
      );
  });
  pose(path, 0);
  group.updateMatrixWorld(true);
  const { GLTFExporter } = await import("three/addons/exporters/GLTFExporter.js");
  const buffer = await new GLTFExporter().parseAsync(group, { binary: true, animations: [clip] });
  return new Blob([buffer as ArrayBuffer], { type: "model/gltf-binary" });
}
