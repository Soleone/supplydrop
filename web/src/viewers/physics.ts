import RAPIER from "@dimforge/rapier3d-compat";
import {
  type Box3,
  type BufferGeometry,
  type Group,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  type Object3D,
  Quaternion,
  SphereGeometry,
  Vector3,
} from "three";
import type { Behavior } from "@/interactives/behavior";
import { type Place, toViewer } from "@/interactives/unreal";
import { bowlShape } from "@/viewers/bowl";

const RADIUS = 0.13;
const MOST = 16;
const ballShape = new SphereGeometry(RADIUS, 32, 16);
const ballMaterial = new MeshStandardMaterial({ color: "#c2572b", roughness: 0.45 });

type Meshes = Record<string, { model: Object3D }>;

/** Everything solid in the preview for balls to fall on. What the interactive moves pushes them, as in Unreal. */
export type Physics = {
  /** Takes the shapes of an interactive whose settings changed. */
  replace: (behavior: Behavior, meshes: Meshes, bounds: (slot: string) => Box3) => void;
  /** Lets a ball fall from a place above a floor, into a bowl around a hatch if there is one. */
  drop: (from: Vector3, floor: number, bowl: Box3 | null) => void;
  /** Moves on and says whether anything still rolls. */
  step: (seconds: number, behavior: Behavior) => boolean;
  free: () => void;
};

const parted = (matrix: Matrix4) => {
  const at = new Vector3();
  const turn = new Quaternion();
  const scale = new Vector3();
  matrix.decompose(at, turn, scale);
  return { at, turn, scale };
};

/** One mesh's triangles where an Unreal place puts them. */
function triangles(model: Object3D, place: Place) {
  const vertices: number[] = [];
  const indices: number[] = [];
  const placed = toViewer(place);
  model.updateMatrixWorld(true);
  const inverse = model.matrixWorld.clone().invert();
  model.traverse((object) => {
    const mesh = object as Mesh;
    if (!mesh.isMesh) return;
    const geometry: BufferGeometry = mesh.geometry;
    const position = geometry.getAttribute("position");
    const first = vertices.length / 3;
    const matrix = placed.clone().multiply(inverse).multiply(mesh.matrixWorld);
    const point = new Vector3();
    for (let i = 0; i < position.count; i++)
      vertices.push(...point.fromBufferAttribute(position, i).applyMatrix4(matrix).toArray());
    const { index } = geometry;
    for (let i = 0; i < (index?.count ?? position.count); i++)
      indices.push(first + (index ? index.getX(i) : i));
  });
  return [new Float32Array(vertices), new Uint32Array(indices)] as const;
}

export async function startPhysics(group: Group): Promise<Physics> {
  await RAPIER.init();
  const world = new RAPIER.World({ x: 0, y: -9.8, z: 0 });
  let fixed: RAPIER.Collider[] = [];
  let ground: RAPIER.Collider[] = [];
  let moving: { body: RAPIER.RigidBody; where: (behavior: Behavior) => Matrix4 }[] = [];
  const balls: { body: RAPIER.RigidBody; mesh: Mesh; at: Vector3 }[] = [];

  const box = (half: Vector3, where: (behavior: Behavior) => Matrix4, behavior: Behavior) => {
    const { at, turn } = parted(where(behavior));
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased()
        .setTranslation(at.x, at.y, at.z)
        .setRotation(turn),
    );
    world.createCollider(RAPIER.ColliderDesc.cuboid(half.x, half.y, half.z), body);
    moving.push({ body, where });
  };

  return {
    replace(behavior, meshes, bounds) {
      for (const collider of fixed) world.removeCollider(collider, true);
      for (const { body } of moving) world.removeRigidBody(body);
      fixed = [];
      moving = [];
      const { Frame, Part } = behavior.parts();
      if (Frame && meshes.Frame)
        fixed.push(
          world.createCollider(
            RAPIER.ColliderDesc.trimesh(...triangles(meshes.Frame.model, Frame[0])),
          ),
        );
      if (Part) {
        // As in the plugin, the part that moves is as solid as a box around it.
        const around = bounds("Part");
        const { x, y, z } = around.getSize(new Vector3()).multiply(Part[0].scale);
        const middle = around.getCenter(new Vector3());
        box(
          new Vector3(Math.abs(x), Math.abs(z), Math.abs(y)).multiplyScalar(0.005),
          (now) => {
            const [part] = now.parts().Part;
            const at = middle.clone().multiply(part.scale).applyQuaternion(part.turn).add(part.at);
            return toViewer({ ...part, at, scale: new Vector3(1, 1, 1) });
          },
          behavior,
        );
      }
      behavior.solids?.().forEach(({ half }, i) => {
        box(
          new Vector3(half.x, half.z, half.y).multiplyScalar(0.01),
          (now) => toViewer(now.solids!()[i].place),
          behavior,
        );
      });
      for (const { body } of balls) body.wakeUp();
    },
    drop(from, floor, bowl) {
      for (const collider of ground) world.removeCollider(collider, true);
      ground = [
        world.createCollider(
          RAPIER.ColliderDesc.cuboid(50, 0.5, 50).setTranslation(from.x, floor - 0.5, from.z),
        ),
      ];
      if (bowl) {
        const { vertices, indices } = bowlShape(bowl);
        ground.push(world.createCollider(RAPIER.ColliderDesc.trimesh(vertices, indices)));
      }
      if (balls.length === MOST) {
        const oldest = balls.shift()!;
        world.removeRigidBody(oldest.body);
        group.remove(oldest.mesh);
      }
      // A little to the side each time, so they don't pile up on one spot.
      const angle = balls.length * 2.4;
      const body = world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(from.x + Math.cos(angle) * 0.06, from.y, from.z + Math.sin(angle) * 0.06)
          .setCcdEnabled(true)
          .setAngularDamping(0.4),
      );
      world.createCollider(
        RAPIER.ColliderDesc.ball(RADIUS).setRestitution(0.35).setFriction(0.7).setDensity(600),
        body,
      );
      const mesh = new Mesh(ballShape, ballMaterial);
      group.add(mesh);
      balls.push({ body, mesh, at: from.clone() });
    },
    step(seconds, behavior) {
      if (!balls.length) return false;
      for (const { body, where } of moving) {
        const { at, turn } = parted(where(behavior));
        const was = body.translation();
        const wasTurned = body.rotation();
        // A ball at rest sleeps until what it lies on moves.
        if (
          at.distanceTo(new Vector3(was.x, was.y, was.z)) > 1e-5 ||
          turn.angleTo(new Quaternion(wasTurned.x, wasTurned.y, wasTurned.z, wasTurned.w)) > 1e-4
        )
          for (const ball of balls) ball.body.wakeUp();
        body.setNextKinematicTranslation(at);
        body.setNextKinematicRotation(turn);
      }
      world.timestep = seconds;
      world.step();
      for (const { body, mesh } of balls) {
        const { x, y, z } = body.translation();
        mesh.position.set(x, y, z);
        const turn = body.rotation();
        mesh.quaternion.set(turn.x, turn.y, turn.z, turn.w);
        mesh.visible = y > -40;
      }
      return balls.some(({ body, mesh }) => mesh.visible && !body.isSleeping());
    },
    free() {
      for (const { mesh } of balls) group.remove(mesh);
      world.free();
    },
  };
}
