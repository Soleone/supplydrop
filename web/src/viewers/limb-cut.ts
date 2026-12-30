import {
  Bone,
  type Texture,
  Color,
  MeshStandardMaterial,
  type SkinnedMesh,
  Vector2,
  Vector3,
} from "three";

// A cut can cross UV islands and split normals. Follow coincident positions
// for connectivity, but keep the source vertex indices for skinning.
function border(index: ArrayLike<number>, ids: number[], removed: Set<number>) {
  const edges = new Set<number>();
  const stride = ids.length;
  for (const i of removed) {
    for (let j = 0; j < 3; j++) {
      const a = ids[index[i + j]],
        b = ids[index[i + ((j + 1) % 3)]];
      edges.add(b * stride + a);
    }
  }
  const next = new Map<number, number>();
  for (let i = 0; i < index.length; i += 3) {
    if (removed.has(i)) continue;
    for (let j = 0; j < 3; j++) {
      const a = index[i + j],
        b = index[i + ((j + 1) % 3)];
      if (!edges.has(ids[a] * stride + ids[b])) continue;
      if (next.has(ids[a])) return;
      next.set(ids[a], b);
    }
  }
  if (next.size < 6 || next.size > 160) return;
  const ring: number[] = [];
  const start = next.keys().next().value!;
  let id = start;
  do {
    const v = next.get(id);
    if (v === undefined) return;
    ring.push(v);
    next.delete(id);
    id = ids[v];
  } while (id !== start);
  if (!next.size) return ring;
}

// Sample the effective material at the cut, including packed metallic
// and roughness maps. A glTF factor of 1 can mean completely matte skin.
function rimMaterial(mesh: SkinnedMesh, material: MeshStandardMaterial, ring: number[]) {
  function samples(map: Texture | null) {
    if (!map) return;
    const uv = mesh.geometry.attributes[map.channel ? "uv" + map.channel : "uv"];
    const image = map.image as ImageBitmap;
    if (!uv || !image?.width) return;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;
    canvas.width = Math.min(image.width, 1024);
    canvas.height = Math.min(image.height, 1024);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    map.updateMatrix();
    return ring.map((i) => {
      const { x, y } = map.transformUv(new Vector2(uv.getX(i), uv.getY(i)));
      const [r, g, b] = ctx.getImageData(
        Math.floor(x * (canvas.width - 1)),
        Math.floor(y * (canvas.height - 1)),
        1,
        1,
      ).data;
      return new Color(r / 255, g / 255, b / 255);
    });
  }
  const { color } = mesh.geometry.attributes;
  const map = samples(material.map);
  const colors = ring.map((i, j) => {
    const c = material.color.clone();
    if (color && material.vertexColors) c.multiply(new Color().fromBufferAttribute(color, i));
    if (map) c.multiply(map[j].convertSRGBToLinear());
    return c;
  });
  const mean = (values: Color[] | undefined, channel: "r" | "g" | "b") =>
    values ? values.reduce((sum, c) => sum + c[channel], 0) / values.length : 1;
  const rough = samples(material.roughnessMap);
  const metal =
    material.metalnessMap === material.roughnessMap ? rough : samples(material.metalnessMap);
  return {
    colors,
    tint: new Color(mean(colors, "r"), mean(colors, "g"), mean(colors, "b")),
    roughness: material.roughness * mean(rough, "g"),
    metalness: material.metalness * mean(metal, "b"),
  };
}

export type Cut = NonNullable<ReturnType<typeof cutLimb>>;

export function cutLimb(mesh: SkinnedMesh, bone: Bone, segment: Vector3) {
  const { geometry, material, skeleton } = mesh;
  const index = geometry.index?.array;
  if (
    !index ||
    !(material instanceof MeshStandardMaterial) ||
    Object.keys(geometry.morphAttributes).length
  )
    return;
  const { position, skinWeight, skinIndex, normal } = geometry.attributes;
  if (!normal || geometry.attributes.color?.itemSize === 4) return;
  const local = skeleton.boneInverses[skeleton.bones.indexOf(bone)]
    .clone()
    .multiply(mesh.bindMatrix);
  const branch = new Set<number>();
  bone.traverse((n) => {
    if (n instanceof Bone) branch.add(skeleton.bones.indexOf(n));
  });
  const length = segment.length();
  const axis = segment.clone().normalize();
  const points: Vector3[] = [],
    ids: number[] = [],
    depth: number[] = [];
  const unique = new Map<string, number>();
  for (let i = 0; i < position.count; i++) {
    const p = new Vector3().fromBufferAttribute(position, i).applyMatrix4(local);
    points.push(p);
    const key = p
      .toArray()
      .map((x) => Math.round((x * 1e5) / length))
      .join(",");
    if (!unique.has(key)) unique.set(key, i);
    ids.push(unique.get(key)!);
    let weight = 0;
    for (let j = 0; j < 4; j++) {
      if (branch.has(skinIndex.getComponent(i, j))) weight += skinWeight.getComponent(i, j);
    }
    // Count the distal end even when the elbow or stinger folds back.
    depth.push(weight <= 0.5 ? -1 : p.length() > length * 1.45 ? Infinity : p.dot(axis) / length);
  }
  // Keep the shoulder. Try farther down a layered sleeve if a cut opens
  // more than one loop. Never bridge across disconnected shells.
  for (const distance of [0.4, 0.55, 0.7, 0.29, 0.9]) {
    const removed = new Set<number>();
    for (let i = 0; i < index.length; i += 3) {
      let votes = 0;
      for (let j = 0; j < 3; j++) if (depth[index[i + j]] > distance) votes++;
      if (votes >= 2) removed.add(i);
    }
    const ring = border(index, ids, removed);
    if (!ring) continue;
    const center = ring
      .reduce((sum, v) => sum.add(points[v]), new Vector3())
      .divideScalar(ring.length);
    let rim = ring.map((v) => points[v].clone().sub(center));
    const radius = rim.reduce((sum, v) => sum + v.length(), 0) / rim.length;
    const area = new Vector3();
    for (let i = 0; i < rim.length; i++)
      area.add(new Vector3().crossVectors(rim[(i + 1) % rim.length], rim[i]));
    if (!radius || area.dot(axis) < radius ** 2) continue;
    // Relax the zigzag left by the triangle cut, moving every UV
    // duplicate together. Keep the original mean radius at the base.
    for (let pass = 0; pass < 3; pass++)
      rim = rim.map((p, i) =>
        p
          .clone()
          .multiplyScalar(0.5)
          .addScaledVector(rim[(i + 1) % rim.length], 0.25)
          .addScaledVector(rim[(i + rim.length - 1) % rim.length], 0.25),
      );
    const scale = (radius * rim.length) / rim.reduce((sum, p) => sum + p.length(), 0);
    for (const p of rim) p.multiplyScalar(scale);
    const aliases = ring.map(() => [] as number[]);
    const slots = new Map(ring.map((v, j) => [ids[v], j]));
    ids.forEach((id, v) => {
      const j = slots.get(id);
      if (j !== undefined) aliases[j].push(v);
    });
    return {
      mesh,
      removed,
      ring,
      aliases,
      center,
      rim,
      radius,
      local,
      // A doubled sleeve can trace most of a circle twice in opposite
      // directions. Its small enclosed area calls for a shorter transition.
      roundness: Math.min(1, area.length() / (2 * Math.PI * radius ** 2)),
      normal: area.normalize(),
      removes(a: number, b: number, c: number) {
        for (const i of removed)
          if (index[i] === a && index[i + 1] === b && index[i + 2] === c) return true;
        return false;
      },
      ...rimMaterial(mesh, material, ring),
    };
  }
}
