import { Line, useGLTF } from "@react-three/drei";
import { type ThreeEvent, useFrame, useThree } from "@react-three/fiber";
import {
  type Ref,
  use,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";
import {
  Box3,
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  CapsuleGeometry,
  DoubleSide,
  Group,
  InstancedMesh,
  type Material,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  type Object3D,
  Vector3,
} from "three";
import { type Scene, loadScene } from "@/api";
import type { Behavior, Person } from "@/interactives/behavior";
import { behaviors } from "@/interactives/behaviors";
import { motionGuide } from "@/interactives/motion";
import { InteractiveStage, travelBounds } from "./InteractiveStage";
import { dropOf, snapPart } from "@/interactives/moving-part";
import { coverOf, type Interactive, meshSlots, type Values } from "@/interactives/settings";
import {
  boundsFromViewer,
  CUBE,
  fromViewer,
  type Place,
  pointToViewer,
  vector,
  rotator,
  toViewer,
} from "@/interactives/unreal";
import { bowlShape } from "@/viewers/bowl";
import { type Materials, usePinGltf, WithMaterials } from "@/viewers/ModelView";
import type { Physics } from "@/viewers/physics";

const PERSON = { radius: 34, height: 180, speed: 250 };
const personShape = new CapsuleGeometry(0.34, 1.8 - 0.68, 8, 24).translate(0, 0.9, 0);
const personMaterial = new MeshStandardMaterial({ color: "#9a9a9a", roughness: 0.7 });
const bowlMaterial = new MeshStandardMaterial({
  color: "#8b8f98",
  roughness: 0.8,
  transparent: true,
  opacity: 0.45,
  side: DoubleSide,
  flatShading: true,
});

/** How far below a hatch its floor is, so there is room to drop open (cm). */
const CLEARANCE = 60;

export type InteractiveControls = {
  frameBounds?: Box3;
  partBounds?: Box3;
  travelBounds?: Box3;
  snap?: (onTop: boolean) => Values;
  act: () => void;
  dropBall: () => void;
  clearBalls: () => void;
};

type Loaded = {
  url: string;
  scene: Scene;
  model: Object3D;
  /** The material that is set instead of the first of its own. */
  cover: Scene | null;
};

/** Copies of one mesh, moved many times a second without rendering React. */
class Copies {
  readonly group = new Group();
  private parts: { geometry: BufferGeometry; material: Material | Material[]; own: Matrix4 }[] = [];
  private drawn: InstancedMesh[] = [];
  private room = 0;

  constructor(model: Object3D, materials: Materials, cover?: Material) {
    model.updateMatrixWorld(true);
    const inverse = model.matrixWorld.clone().invert();
    model.traverse((object) => {
      const mesh = object as Mesh;
      if (!mesh.isMesh) return;
      const dressed = (own: Material) => materials[own.name] ?? own;
      this.parts.push({
        geometry: mesh.geometry,
        material: Array.isArray(mesh.material)
          ? mesh.material.map(dressed)
          : !this.parts.length && cover
            ? cover
            : dressed(mesh.material),
        own: inverse.clone().multiply(mesh.matrixWorld),
      });
    });
  }

  put(places: Place[]) {
    if (places.length > this.room) {
      this.free();
      this.room = Math.max(places.length, this.room * 2);
      this.drawn = this.parts.map(({ geometry, material }) => {
        const mesh = new InstancedMesh(geometry, material, this.room);
        mesh.frustumCulled = false;
        this.group.add(mesh);
        return mesh;
      });
    }
    const matrix = new Matrix4();
    this.drawn.forEach((mesh, part) => {
      places.forEach((place, i) =>
        mesh.setMatrixAt(i, toViewer(place, matrix).multiply(this.parts[part].own)),
      );
      mesh.count = places.length;
      mesh.visible = places.length > 0;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.boundingBox = null;
      mesh.boundingSphere = null;
    });
  }

  free() {
    for (const mesh of this.drawn) {
      this.group.remove(mesh);
      mesh.dispose();
    }
    this.drawn = [];
  }
}

/** A sheet that is shaped anew as it moves. */
class ClothSheet {
  private material = new MeshStandardMaterial({ roughness: 0.88, side: DoubleSide });
  readonly mesh = new Mesh(new BufferGeometry(), this.material);

  put({ corners, triangles, color }: ReturnType<NonNullable<Behavior["cloth"]>>) {
    const { geometry } = this.mesh;
    const points = corners.flatMap((corner) => pointToViewer(corner).toArray());
    const { position } = geometry.attributes;
    if (position) {
      (position.array as Float32Array).set(points);
      position.needsUpdate = true;
    } else {
      geometry.setAttribute("position", new Float32BufferAttribute(points, 3));
      geometry.setIndex(triangles);
    }
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    this.material.color = new Color(...(color as [number, number, number]));
  }

  free() {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}

const BARE: Scene = { model: null, animation: null, mesh: null, materials: {} };

const refOf = (value: string, pack: string) => {
  const [from, path] = value.split("\n");
  if (path) return { pack: from, path };
  // What a game takes from the plugin is in the plugin's own preview.
  return { pack: value.startsWith("/Interactives/") ? "Interactives" : pack, path: from };
};

/** An interactive at work: its meshes where its settings put them, someone walking through it and balls to drop on it. */
export function InteractiveModel({
  thing,
  pack,
  values,
  walker = false,
  controls,
  onPhase,
  aligning,
  guides,
}: {
  thing: Interactive;
  /** Where its own meshes are. */
  pack: string;
  values: Values;
  /** Someone walks to and fro through it. */
  walker?: boolean;
  controls?: Ref<InteractiveControls>;
  aligning?: boolean;
  guides?: boolean;
  onPhase?: (phase: string) => void;
}) {
  const slots = meshSlots(thing, values)
    .map(({ path }) => path)
    .filter((path) => values[path]);
  // Every mesh that was asked for, though a mesh can turn out to have no model.
  const found = slots.map((path) => use(loadScene(refOf(String(values[path]), pack), null)));
  const covers = slots.map((path) => {
    const cover = coverOf(thing, values, path);
    return cover ? use(loadScene(refOf(cover, pack), null)) : null;
  });
  const urls = found.map(({ model }) => model).filter((url) => url !== null);
  const files = useGLTF([...new Set(urls)], false, true);
  const unique = [...new Set(urls)];
  const loaded: Record<string, Loaded> = {};
  slots.forEach((path, i) => {
    const url = found[i].model;
    if (url)
      loaded[path] = {
        url,
        scene: found[i],
        model: files[unique.indexOf(url)].scene,
        cover: covers[i],
      };
  });
  const key = slots.map((path) => `${path}=${loaded[path]?.url}`).join("|");
  return (
    <Working
      key={key}
      thing={thing}
      values={values}
      loaded={loaded}
      walker={walker}
      controls={controls}
      aligning={aligning}
      guides={guides}
      onPhase={onPhase}
    />
  );
}

function Working({
  thing,
  values,
  loaded,
  walker,
  controls,
  onPhase,
  aligning,
  guides,
}: {
  thing: Interactive;
  values: Values;
  loaded: Record<string, Loaded>;
  walker: boolean;
  controls?: Ref<InteractiveControls>;
  aligning?: boolean;
  guides?: boolean;
  onPhase?: (phase: string) => void;
}) {
  const invalidate = useThree((state) => state.invalidate);
  const camera = useThree((state) => state.camera);
  const draw = useRef(new Map<string, (places: Place[]) => void>());
  const person = useRef<Mesh>(null);
  const balls = useRef<Group>(null);
  const physics = useRef<Physics | null>(null);
  const stride = useRef({ along: thing.type === "TentacleSnare" ? 0.5 : 0, way: 1 });
  const running = useRef<{ behavior: Behavior; values: Values } | null>(null);

  // Written so a slot without a model still has a size.
  const bounds = useMemo(() => {
    const boxes = Object.fromEntries(
      Object.entries(loaded).map(([path, { model }]) => [
        path,
        boundsFromViewer(new Box3().setFromObject(model, true)),
      ]),
    );
    return (slot: string) => boxes[slot] ?? CUBE;
    // The component is made anew when a mesh changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const behavior = useMemo(() => {
    const before = running.current;
    const same =
      before?.values.bStartsMoved === values.bStartsMoved &&
      before?.values.bStartOpen === values.bStartOpen &&
      before?.values.bStartAtTop === values.bStartAtTop;
    const made = behaviors[thing.type].make(
      thing,
      { ...values, ...(same && before?.behavior.resume?.()) },
      bounds,
    );
    running.current = { behavior: made, values };
    return made;
  }, [thing, values, bounds]);

  const arm = behavior.arm;
  useEffect(
    () => () => {
      if (!arm) return;
      arm.skeleton.dispose();
      arm.geometry.dispose();
      for (const material of [arm.material].flat()) material.dispose();
    },
    [arm],
  );
  const lastPhase = useRef("");

  // Something that drops open gets a floor further down and a bowl that leads things onto it.
  const hatch = useMemo(() => {
    if (thing.type !== "MovingPart") return null;
    const drop = dropOf(thing, values, bounds);
    if (drop < 20) return null;
    const [rest] = behaviors.MovingPart.make(
      thing,
      { ...values, bStartsMoved: false },
      bounds,
    ).parts().Part;
    const box = bounds("Part")
      .clone()
      .applyMatrix4(new Matrix4().compose(rest.at, rest.turn, rest.scale));
    return { box, floor: box.min.z - drop - CLEARANCE };
  }, [thing, values, bounds]);

  const cloth = useMemo(() => (behavior.cloth ? new ClothSheet() : null), [behavior]);
  useEffect(() => () => cloth?.free(), [cloth]);

  const place = () => {
    if (behavior.cloth) cloth?.put(behavior.cloth());
    const parts = behavior.parts();
    for (const [slot, put] of draw.current) put(parts[slot] ?? []);
  };
  useLayoutEffect(() => {
    place();
    physics.current?.replace(behavior, loaded, bounds);
    invalidate();
  });
  useEffect(() => () => physics.current?.free(), []);

  const floor = () =>
    hatch?.floor ??
    behavior.ground ??
    Math.min(
      ...Object.entries(behavior.parts()).flatMap(([slot, places]) =>
        places.map(({ at, scale }) => at.z + bounds(slot).min.z * scale.z),
      ),
    );

  const guide = useMemo(
    () =>
      controls && loaded.Part && thing.type === "MovingPart" && values["Part.RelativeLocation"]
        ? motionGuide(values, bounds("Part"))
        : undefined,
    [controls, loaded.Part, thing.type, values, bounds],
  );
  useImperativeHandle(controls, () => ({
    frameBounds: loaded.Frame ? bounds("Frame") : undefined,
    partBounds: loaded.Part ? bounds("Part") : undefined,
    travelBounds: travelBounds(thing.type, values, guide?.travel),
    snap:
      loaded.Frame && loaded.Part
        ? (onTop: boolean) => snapPart(values, bounds("Frame"), bounds("Part"), onTop)
        : undefined,
    act: () => {
      behavior.act(
        fromViewer(camera.getWorldDirection(new Vector3()).setY(0).normalize()).multiplyScalar(2.2),
      );
      invalidate();
    },
    dropBall: () => {
      void (async () => {
        // Two megabytes that only the first ball needs.
        const { startPhysics } = await import("@/viewers/physics");
        physics.current ??= await startPhysics(balls.current!);
        physics.current.replace(behavior, loaded, bounds);
        const box = new Box3();
        for (const [slot, places] of Object.entries(behavior.parts()))
          for (const { at } of places) if (loaded[slot]) box.expandByPoint(at);
        const over = behavior.over
          ? behavior.over()
          : hatch
            ? hatch.box.getCenter(new Vector3()).add(new Vector3(-70, 45, 170))
            : box.getCenter(new Vector3()).setZ(box.max.z + bounds("Part").max.z + 80);
        physics.current.drop(pointToViewer(over), floor() / 100, hatch?.box ?? null);
        invalidate();
      })();
    },
    clearBalls: () => {
      physics.current?.free();
      physics.current = null;
      invalidate();
    },
  }));

  useFrame((_, delta) => {
    const seconds = Math.min(delta, 0.05);
    let someone: Person | null = null;
    if ((walker || arm) && person.current && behavior.walk) {
      const [from, to] = behavior.walk;
      const long = from.distanceTo(to);
      const { current } = stride;
      if (walker) current.along += (current.way * PERSON.speed * seconds) / long;
      if (current.along > 1 || current.along < 0) {
        current.along = Math.min(1, Math.max(0, current.along));
        current.way = -current.way;
      }
      const on = from.clone().lerp(to, current.along);
      const at = behavior.stand?.(on) ?? on;
      person.current.position.copy(pointToViewer(at));
      const velocity = to
        .clone()
        .sub(from)
        .normalize()
        .multiplyScalar(walker ? PERSON.speed * current.way : 0);
      someone = { at, velocity, radius: PERSON.radius, height: PERSON.height };
    }
    let moves = false;
    let rolling = false;
    // Small steps, or on a slow computer a ball falls through what comes up to meet it.
    const steps = Math.ceil(seconds * 60);
    for (let i = 0; i < steps; i++) {
      moves = behavior.step(seconds / steps, someone);
      rolling = physics.current?.step(seconds / steps, behavior) ?? false;
    }
    place();
    const phase = behavior.phase?.();
    if (phase && phase !== lastPhase.current) {
      lastPhase.current = phase;
      onPhase?.(phase);
    }
    if (moves || someone || rolling) invalidate();
  });

  const click = (event: ThreeEvent<MouseEvent>) => {
    // Letting go after turning the view is a click too.
    if (event.delta > 4) return;
    event.stopPropagation();
    const direction = fromViewer(event.ray.direction.clone().setY(0).normalize());
    behavior.act(direction.multiplyScalar(2.2));
    invalidate();
  };

  return (
    <>
      {(guides || aligning) && guide && (
        <>
          {(aligning || (values["Motion.Turns"] as number[]).some(Boolean)) && (
            <Hinge values={values} bounds={bounds("Part")} />
          )}
          {guides && guide.path.length > 1 && (
            <Line
              points={guide.path.map(pointToViewer)}
              color={hingeColor}
              dashed
              dashSize={0.04}
              gapSize={0.025}
              lineWidth={2}
              depthTest={false}
              renderOrder={10}
            />
          )}
          {guides && guide.path.length > 1 && (
            <mesh position={pointToViewer(guide.path.at(-1)!)} renderOrder={11}>
              <sphereGeometry args={[0.024]} />
              <meshBasicMaterial color={hingeColor} depthTest={false} />
            </mesh>
          )}
        </>
      )}
      {guides && (thing.type === "CounterweightGate" || thing.type === "CrumbleFloor") && (
        <InteractiveStage type={thing.type} values={values} />
      )}
      <group onClick={click}>
        {arm && <primitive object={arm} />}
        {Object.entries(loaded).map(([slot, each]) => (
          <WithMaterials key={slot} scene={each.scene}>
            {(materials) => (
              <WithMaterials scene={each.cover ?? BARE}>
                {(covers) => (
                  <Slot
                    loaded={each}
                    materials={materials}
                    cover={Object.values(covers)[0]}
                    onReady={(put) => {
                      if (put) draw.current.set(slot, put);
                      else draw.current.delete(slot);
                    }}
                  />
                )}
              </WithMaterials>
            )}
          </WithMaterials>
        ))}
        {cloth && <primitive object={cloth.mesh} />}
      </group>
      {hatch && controls && <Bowl box={hatch.box} floor={hatch.floor} />}
      {(walker || arm) && behavior.walk && (
        <mesh ref={person} geometry={personShape} material={personMaterial} />
      )}
      <group ref={balls} />
    </>
  );
}

function Slot({
  loaded: { url, model },
  materials,
  cover,
  onReady,
}: {
  loaded: Loaded;
  materials: Materials;
  cover?: Material;
  onReady: (put: ((places: Place[]) => void) | null) => void;
}) {
  usePinGltf(url, model);
  const copies = useMemo(() => new Copies(model, materials, cover), [model, materials, cover]);
  const ready = useRef(onReady);
  useLayoutEffect(() => {
    ready.current((places) => copies.put(places));
    return () => {
      ready.current(null);
      copies.free();
    };
  }, [copies]);
  return <primitive object={copies.group} />;
}

function Bowl({ box, floor }: { box: Box3; floor: number }) {
  const { vertices, indices } = useMemo(() => bowlShape(box), [box]);
  const center = pointToViewer(box.getCenter(new Vector3()));
  return (
    <>
      <mesh material={bowlMaterial}>
        <bufferGeometry key={vertices.join()}>
          <bufferAttribute attach="attributes-position" args={[vertices, 3]} />
          <bufferAttribute attach="index" args={[indices, 1]} />
        </bufferGeometry>
      </mesh>
      <mesh position={[center.x, floor / 100 - 0.01, center.z]} material={bowlMaterial}>
        <cylinderGeometry args={[2.2, 2.2, 0.02, 64]} />
      </mesh>
    </>
  );
}

const hingeColor = new Color("orange");

function Hinge({ values, bounds }: { values: Values; bounds: Box3 }) {
  const origin = vector(values["Part.RelativeLocation"] as number[]);
  const pivot = pointToViewer(origin.add(vector(values["Motion.Pivot"] as number[])));
  const { x, y, z } = rotator(values["Motion.Turns"] as number[]);
  const size =
    bounds
      .getSize(new Vector3())
      .multiply(vector(values["Part.RelativeScale3D"] as number[]))
      .length() / 100;
  const axis = new Vector3(x, z, y).normalize().multiplyScalar(size * 0.55);
  return (
    <group position={pivot}>
      {axis.lengthSq() > 0 && (
        <Line
          points={[axis, axis.clone().negate()]}
          color={hingeColor}
          lineWidth={2}
          depthTest={false}
          renderOrder={10}
        />
      )}
      <mesh renderOrder={11}>
        <sphereGeometry args={[size * 0.018]} />
        <meshBasicMaterial color={hingeColor} depthTest={false} />
      </mesh>
    </group>
  );
}
