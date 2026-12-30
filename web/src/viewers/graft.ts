import {
  BufferGeometry,
  Color,
  DataTexture,
  LinearFilter,
  Float32BufferAttribute,
  MathUtils,
  Matrix4,
  MeshStandardMaterial,
  Skeleton,
  Uint16BufferAttribute,
  Vector3,
  type SkinnedMesh,
} from "three";
import type { Cut } from "./limb-cut";
import { restLength } from "./pursuit";
import type { Placed } from "./tendril";

const rows = 48;

// A packed glTF texture keeps a glossy or metallic finish from starting
// abruptly at the join. Its vertical axis follows the length of the limb.
function finish({ tendril, growth }: Placed, cut: Cut) {
  const material = new MeshStandardMaterial({
    name: tendril.socket.name,
    vertexColors: true,
    roughness: growth.roughness,
    metalness: growth.metalness,
  });
  if (cut.roughness === growth.roughness && cut.metalness === growth.metalness) return material;
  const pixels = new Uint8Array(4 * (rows + 1));
  for (let i = 0; i <= rows; i++) {
    const t = MathUtils.smoothstep(i / rows, 0, 0.32);
    const g = Math.round(255 * MathUtils.lerp(cut.roughness, growth.roughness, t));
    const b = Math.round(255 * MathUtils.lerp(cut.metalness, growth.metalness, t));
    pixels.set([255, g, b, 255], i * 4);
  }
  const map = new DataTexture(pixels, 1, rows + 1);
  map.magFilter = map.minFilter = LinearFilter;
  map.needsUpdate = true;
  material.roughness = material.metalness = 1;
  material.roughnessMap = material.metalnessMap = map;
  return material;
}

function sleeve({ tendril: { socket, bones }, growth }: Placed, cut: Cut) {
  const { ring, rim, radius, colors, tint, local } = cut;
  const count = ring.length;
  const toMesh = local
    .clone()
    .invert()
    .multiply(
      new Matrix4().compose(cut.center, socket.quaternion, new Vector3().setScalar(6 * radius)),
    );
  const inverse = socket.quaternion.clone().invert();
  const profile = rim.map((p) =>
    p
      .clone()
      .applyQuaternion(inverse)
      .divideScalar(6 * radius),
  );
  // Match the circle's phase to the irregular border so the transition
  // doesn't twist. The first rows retain the shape of the upper arm.
  const step = (2 * Math.PI) / count;
  let x = 0,
    z = 0;
  profile.forEach((p, j) => {
    x += p.x * Math.cos(j * step) + p.z * Math.sin(j * step);
    z += p.z * Math.cos(j * step) - p.x * Math.sin(j * step);
  });
  const phase = Math.atan2(z, x);
  const positions: number[] = [],
    indices: number[] = [],
    weights: number[] = [],
    paint: number[] = [];
  const base = growth.tint ? new Color(growth.tint) : tint;
  const width = growth.width / 80;
  for (let i = 1; i <= rows; i++) {
    const u = i / rows,
      blend = MathUtils.smoothstep(u, 0, 0.24 * cut.roundness);
    const at = u * (bones.length - 1),
      low = Math.floor(at);
    for (let column = 0; column <= count; column++) {
      const j = column % count;
      const angle = phase + step * j;
      const flute = Math.cos(angle * 6 + u * 15);
      const r =
        (1 - 0.88 * u) *
        (0.108 + 0.045 * (1 - MathUtils.smoothstep(u, 0, 0.24))) *
        width *
        (1 + 0.035 * flute);
      const p = new Vector3(Math.cos(angle) * r, 0, Math.sin(angle) * r);
      p.lerp(profile[j], 1 - blend);
      p.y += u * restLength;
      p.applyMatrix4(toMesh).toArray(positions, positions.length);
      indices.push(low, Math.ceil(at), 0, 0);
      weights.push(1 - (at - low), at - low, 0, 0);
      const color = base
        .clone()
        .multiplyScalar(0.85 + 0.13 * flute + 0.04 * Math.cos(i * 1.8 + angle * 2));
      colors[j]
        .clone()
        .lerp(tint, blend * (1 - cut.roundness))
        .lerp(color, MathUtils.smoothstep(u, 0, 0.32))
        .toArray(paint, paint.length);
    }
  }
  return { positions, indices, weights, paint, toMesh };
}

// All replacements on a body share one index buffer and skin. Keep the
// original buffers intact so undo, clip changes and surface hits stay exact.
export function graft(mesh: SkinnedMesh, placed: Placed[]) {
  const { geometry: source, material, skeleton } = mesh;
  const host = (material as MeshStandardMaterial).clone();
  const materials = [host];
  const bones = skeleton.bones.slice(),
    inverses = skeleton.boneInverses.slice();
  const { position, skinIndex, skinWeight, color, uv } = source.attributes;
  const coords: number[] = [];
  const seams: Seam[] = [];
  const positions: number[] = [],
    indices: number[] = [],
    weights: number[] = [],
    paint: number[] = [];
  for (let i = 0; i < position.count; i++) {
    coords.push(uv?.getX(i) ?? 0, uv?.getY(i) ?? 0);
    positions.push(position.getX(i), position.getY(i), position.getZ(i));
    for (let j = 0; j < 4; j++) {
      indices.push(skinIndex.getComponent(i, j));
      weights.push(skinWeight.getComponent(i, j));
    }
    const c = host.color.clone();
    if (color && host.vertexColors) c.multiply(new Color().fromBufferAttribute(color, i));
    c.toArray(paint, paint.length);
  }
  host.color.setScalar(1);
  host.vertexColors = true;
  const geometry = new BufferGeometry();
  const faces: number[] = [];
  const original = source.index!.array;
  for (let i = 0; i < original.length; i += 3) {
    if (!placed.some((p) => p.tendril.part!.cut!.removed.has(i)))
      faces.push(original[i], original[i + 1], original[i + 2]);
  }
  geometry.addGroup(0, faces.length, 0);
  for (const item of placed) {
    const {
      tendril: { part, socket, bones: chain },
    } = item;
    const cut = part!.cut!;
    part!.bone.add(socket);
    const { ring } = cut;
    const count = ring.length;
    const start = faces.length;
    const fromBone = cut.local.clone().invert();
    cut.aliases.forEach((vertices, j) => {
      const p = cut.rim[j].clone().add(cut.center).applyMatrix4(fromBone);
      for (const v of vertices) {
        p.toArray(positions, 3 * v);
        for (let k = 0; k < 4; k++) {
          indices[4 * v + k] = skinIndex.getComponent(ring[j], k);
          weights[4 * v + k] = skinWeight.getComponent(ring[j], k);
        }
      }
    });
    // Each material gets a cylindrical UV island with one longitudinal
    // split. Preserve the host's UVs where a vertex needs both values.
    const base = Array.from({ length: count + 1 }, (_, j) => {
      const v = ring[j % count];
      if (!uv && j < count) {
        coords[v * 2] = j / count;
        return v;
      }
      const id = positions.length / 3;
      positions.push(...positions.slice(v * 3, v * 3 + 3));
      indices.push(...indices.slice(v * 4, v * 4 + 4));
      weights.push(...weights.slice(v * 4, v * 4 + 4));
      cut.colors[j % count].toArray(paint, paint.length);
      coords.push(j / count, 0);
      return id;
    });
    let previous = base;
    const first = positions.length / 3;
    seams.push({ cut, base, first });
    const patch = sleeve(item, cut);
    for (const value of patch.positions) positions.push(value);
    for (const value of patch.indices) indices.push(value + bones.length);
    for (const value of patch.weights) weights.push(value);
    for (const value of patch.paint) paint.push(value);
    for (let i = 0; i < rows; i++) {
      const row = base.map((_, j) => {
        coords.push(j / count, (i + 1) / rows);
        return first + i * base.length + j;
      });
      for (let j = 0; j < count; j++) {
        faces.push(previous[j], row[j], row[j + 1], row[j + 1], previous[j + 1], previous[j]);
      }
      previous = row;
    }
    for (let j = 1; j < count - 1; j++) faces.push(previous[0], previous[j + 1], previous[j]);
    geometry.addGroup(start, faces.length - start, materials.length);
    materials.push(finish(item, cut));
    const bind = mesh.bindMatrix.clone().multiply(patch.toMesh);
    chain.forEach((bone, i) => {
      bones.push(bone);
      inverses.push(
        bind
          .clone()
          .multiply(new Matrix4().makeTranslation(0, (restLength * i) / (chain.length - 1), 0))
          .invert(),
      );
    });
  }
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new Float32BufferAttribute(coords, 2));
  geometry.setAttribute("color", new Float32BufferAttribute(paint, 3));
  for (const [name, attr] of Object.entries(source.attributes)) {
    if (
      geometry.hasAttribute(name) ||
      name === "normal" ||
      name === "skinIndex" ||
      name === "skinWeight"
    )
      continue;
    const values = new Float32Array((positions.length / 3) * attr.itemSize);
    for (let i = 0; i < attr.count; i++)
      for (let j = 0; j < attr.itemSize; j++)
        values[i * attr.itemSize + j] = attr.getComponent(i, j);
    geometry.setAttribute(name, new Float32BufferAttribute(values, attr.itemSize));
  }
  geometry.setIndex(faces);
  geometry.computeVertexNormals();
  blendSeams(source, geometry, seams, indices, weights);
  geometry.setAttribute("skinIndex", new Uint16BufferAttribute(indices, 4));
  geometry.setAttribute("skinWeight", new Float32BufferAttribute(weights, 4));
  mesh.geometry = geometry;
  mesh.material = materials;
  mesh.skeleton = new Skeleton(bones, inverses);
  const culling = mesh.frustumCulled;
  mesh.frustumCulled = false;
  return () => {
    for (const { tendril } of placed) tendril.socket.removeFromParent();
    mesh.skeleton.dispose();
    mesh.skeleton = skeleton;
    mesh.material = material;
    mesh.geometry = source;
    mesh.frustumCulled = culling;
    geometry.dispose();
    for (const m of materials) {
      if (m !== host) m.roughnessMap?.dispose();
      m.dispose();
    }
  };
}

type Seam = { cut: Cut; base: number[]; first: number };
function blendSeams(
  source: BufferGeometry,
  geometry: BufferGeometry,
  seams: Seam[],
  indices: number[],
  weights: number[],
) {
  const { normal, skinWeight, skinIndex } = source.attributes;
  const normals = geometry.attributes.normal;
  for (let i = 0; i < normal.count; i++)
    normals.setXYZ(i, normal.getX(i), normal.getY(i), normal.getZ(i));
  for (const { cut, base, first } of seams) {
    const { ring, aliases } = cut;
    for (let i = 0; i < rows; i++) {
      const start = first + i * base.length;
      const end = start + ring.length;
      const n = new Vector3()
        .fromBufferAttribute(normals, start)
        .add(new Vector3().fromBufferAttribute(normals, end))
        .normalize();
      for (const v of [start, end]) normals.setXYZ(v, n.x, n.y, n.z);
    }
    aliases.forEach((vertices, j) => {
      const n = new Vector3().fromBufferAttribute(normals, first + j);
      n.lerp(new Vector3().fromBufferAttribute(normal, ring[j]), 0.35).normalize();
      for (const v of vertices) normals.setXYZ(v, n.x, n.y, n.z);
      normals.setXYZ(base[j], n.x, n.y, n.z);
      if (j === 0) normals.setXYZ(base[ring.length], n.x, n.y, n.z);
      // Ease from the shoulder's four influences onto the moving
      // chain over the first rows without exceeding four per vertex.
      const v = ring[j];
      const top = [0, 1, 2, 3]
        .sort((a, b) => skinWeight.getComponent(v, b) - skinWeight.getComponent(v, a))
        .slice(0, 2);
      const sum = top.reduce((s, k) => s + skinWeight.getComponent(v, k), 0);
      if (!sum) return;
      for (let k = 0; k < 3; k++) {
        const at = (first + k * base.length + j) * 4;
        const mix = 0.52 * (1 - k / 3) ** 2;
        top.forEach((slot, l) => {
          weights[at + l] *= 1 - mix;
          indices[at + l + 2] = skinIndex.getComponent(v, slot);
          weights[at + l + 2] = (mix * skinWeight.getComponent(v, slot)) / sum;
        });
        if (j === 0) {
          const end = at + ring.length * 4;
          indices.copyWithin(end, at, at + 4);
          weights.copyWithin(end, at, at + 4);
        }
      }
    });
  }
}
