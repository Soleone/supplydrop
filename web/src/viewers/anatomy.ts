import { cutLimb, type Cut } from "./limb-cut";
import { Matrix4, Bone, type Group, type Object3D, Quaternion, SkinnedMesh, Vector3 } from "three";

const up = new Vector3(0, 1, 0);

export type Part = {
  label: string;
  origin: Vector3;
  heading: Vector3;
  cut?: Cut;
  direction?: Quaternion;
  bone: Bone;
  property: "scale" | "quaternion";
  apply: (open: number) => void;
  restore: () => void;
  follow: (socket: Group) => void;
};

function limb(meshes: SkinnedMesh[], label: string, bone: Bone, next: Bone): Part {
  const hosts = meshes.filter((m) => m.skeleton.bones.includes(bone));
  const cut =
    label !== "Tongue" && hosts.length === 1 ? cutLimb(hosts[0], bone, next.position) : undefined;
  const axis = next.position.clone().normalize();
  const direction = new Quaternion().setFromUnitVectors(up, axis);
  if (label === "Tail" && bone.position.lengthSq()) {
    // A hanging tail points down between the legs. Start farther out from
    // the hip and bend upward, retaining the animated sway of the root.
    const outward = bone.position
      .clone()
      .normalize()
      .applyQuaternion(bone.quaternion.clone().invert());
    axis.lerp(outward, 0.68).normalize();
    const rise = up
      .clone()
      .applyQuaternion(bone.getWorldQuaternion(new Quaternion()).invert())
      .projectOnPlane(axis)
      .normalize();
    if (rise.lengthSq())
      direction.setFromRotationMatrix(
        new Matrix4().makeBasis(rise, axis, rise.clone().cross(axis)),
      );
  }
  const scale = new Vector3();
  return {
    label,
    origin: bone.getWorldPosition(new Vector3()),
    heading: axis.applyQuaternion(bone.getWorldQuaternion(new Quaternion())),
    bone,
    property: "scale",
    cut,
    direction,
    apply() {
      scale.copy(bone.scale);
      bone.scale.setScalar(0.001);
    },
    restore() {
      bone.scale.copy(scale);
    },
    follow(socket) {
      bone.getWorldPosition(socket.position);
      bone.getWorldQuaternion(socket.quaternion).multiply(direction);
    },
  };
}

// Generated jaws usually carry their tongue as part of the lower jaw.
// Estimate the line of the mouth from the vertices the hinge actually moves.
function mouth(jaw: Bone, meshes: SkinnedMesh[]): Part | undefined {
  const pivot = jaw.getWorldPosition(new Vector3());
  const direction = new Vector3(),
    point = new Vector3();
  let reach = 0;
  for (const mesh of meshes) {
    const joint = mesh.skeleton.bones.indexOf(jaw);
    if (joint < 0) continue;
    const { skinIndex, skinWeight } = mesh.geometry.attributes;
    for (let i = 0; i < skinIndex.count; i++) {
      for (let j = 0; j < 4; j++) {
        if (skinIndex.getComponent(i, j) !== joint || skinWeight.getComponent(i, j) < 0.45)
          continue;
        mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld).sub(pivot);
        direction.add(point);
        reach = Math.max(reach, point.length());
      }
    }
  }
  if (!direction.lengthSq()) return;
  direction.normalize();
  const axis = direction.clone().cross(up).normalize();
  if (!axis.lengthSq()) return;
  const inverse = jaw.getWorldQuaternion(new Quaternion()).invert();
  axis.applyQuaternion(inverse);
  direction.applyQuaternion(inverse);
  const aim = new Quaternion().setFromUnitVectors(up, direction);
  const rest = jaw.quaternion.clone(),
    animated = new Quaternion(),
    lift = new Quaternion();
  const tongues = meshes.filter(
    (mesh) => !Array.isArray(mesh.material) && /^tongue(\.\d+)?$/i.test(mesh.material.name),
  );
  return {
    label: "Tongue",
    origin: pivot,
    heading: direction.clone().applyQuaternion(jaw.getWorldQuaternion(new Quaternion())),
    bone: jaw,
    property: "quaternion",
    apply(open) {
      animated.copy(jaw.quaternion);
      jaw.quaternion.copy(rest).multiply(lift.setFromAxisAngle(axis, -0.38 * open));
      lift.setFromAxisAngle(axis, 0.25 * open);
      for (const tongue of tongues) tongue.visible = false;
    },
    restore() {
      jaw.quaternion.copy(animated);
      for (const tongue of tongues) tongue.visible = true;
    },
    follow(socket) {
      jaw.getWorldPosition(socket.position);
      jaw.getWorldQuaternion(socket.quaternion).multiply(lift).multiply(aim);
      socket.translateY(reach * 0.68);
    },
  };
}

export function anatomy(body: Object3D) {
  const meshes: SkinnedMesh[] = [];
  body.traverseVisible((node) => {
    if (node instanceof SkinnedMesh) meshes.push(node);
  });
  const bones = [...new Set(meshes.flatMap((mesh) => mesh.skeleton.bones))];
  const parts: Part[] = [];
  for (const bone of bones) {
    const name = bone.name.toLowerCase().replace(/^mixamorig_?/, "");
    const children = bone.children.filter((child) => child instanceof Bone);
    const next = children.find(
      (child) => child.position.lengthSq() > 0 && !/twist|correct/i.test(child.name),
    );
    if (!next) continue;
    if (/^(b_)?tail_?0?1(_\d+)?$|^tail$/.test(name)) {
      parts.push(limb(meshes, "Tail", bone, next));
    } else if (/^tongue(_?0?1)?$/.test(name)) {
      parts.push(limb(meshes, "Tongue", bone, next));
    } else if (
      /^(left|right)(upper)?arm$|^upperarm_[lr]$/.test(name) &&
      !children.some((child) => /fan|tertial/i.test(child.name))
    ) {
      const side = name.startsWith("left") || name.endsWith("_l") ? "Left" : "Right";
      const claw = next.children.some((child) => /claw/i.test(child.name));
      parts.push(limb(meshes, side + (claw ? " claw" : " arm"), bone, next));
    } else if (/^b_(left|right)upperarm_\d+$/.test(name)) {
      parts.push(
        limb(meshes, name.includes("left") ? "Left foreleg" : "Right foreleg", bone, next),
      );
    }
  }
  const jaw = bones.find((b) => /^(b_)?jaw$/i.test(b.name));
  if (jaw && !parts.some((part) => part.label === "Tongue")) {
    const tongue = mouth(jaw, meshes);
    if (tongue) parts.push(tongue);
  }
  return parts;
}
