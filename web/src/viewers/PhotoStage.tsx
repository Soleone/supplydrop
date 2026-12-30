import { Environment, Lightformer, useGLTF } from "@react-three/drei";
import { Canvas, useThree } from "@react-three/fiber";
import { type Ref, Suspense, use, useImperativeHandle, useLayoutEffect, useMemo } from "react";
import { Box3, type DirectionalLight, type Object3D, PerspectiveCamera, Vector3 } from "three";
import type { Asset, Scene } from "@/api";
import { type Photo, photoCamera, photoLens } from "@/library";
import { dress, type Materials, sceneOf, usePinGltf, WithMaterials } from "@/viewers/ModelView";

/** The thing as the game's photo studio will frame it. The game's own light makes the final picture. */
export default function PhotoStage({
  asset,
  photo,
  snapshot,
}: {
  asset: Asset;
  photo: Photo;
  /** Gives what it shows now, as an image URL. */
  snapshot: Ref<() => string>;
}) {
  return (
    <Canvas
      className="size-full"
      frameloop="demand"
      camera={{ fov: photoLens }}
      resize={{ offsetSize: true }}
    >
      <Suspense fallback={null}>
        <Posed asset={asset} photo={photo} snapshot={snapshot} />
        <Environment resolution={128}>
          <Lightformer intensity={0.8} position={[0, 5, 0]} rotation-x={Math.PI / 2} scale={10} />
          <Lightformer intensity={0.6} position={[-6, 1, 2]} rotation-y={Math.PI / 2} scale={8} />
          <Lightformer intensity={0.3} position={[6, 1, 2]} rotation-y={-Math.PI / 2} scale={8} />
        </Environment>
      </Suspense>
    </Canvas>
  );
}

function Posed({
  asset,
  photo,
  snapshot,
}: {
  asset: Asset;
  photo: Photo;
  snapshot: Ref<() => string>;
}) {
  const scene = use(sceneOf(asset));
  if (!scene.model) return null;
  return (
    <WithMaterials scene={scene}>
      {(materials) => (
        <Framed scene={scene} materials={materials} photo={photo} snapshot={snapshot} />
      )}
    </WithMaterials>
  );
}

function Framed({
  scene,
  materials,
  photo,
  snapshot,
}: {
  scene: Scene;
  materials: Materials;
  photo: Photo;
  snapshot: Ref<() => string>;
}) {
  const url = scene.model!;
  const { scene: source } = useGLTF(url, false, true);
  usePinGltf(url, source);
  const model = useMemo(() => {
    const copy: Object3D = source.clone(true);
    dress(copy, materials);
    return copy;
  }, [source, materials]);
  const box = useMemo(() => new Box3().setFromObject(model, true), [model]);
  const { gl, camera, scene: world, invalidate } = useThree();
  const lights = useMemo(() => new Map<string, DirectionalLight>(), []);
  useLayoutEffect(() => {
    const { position, turn, distance } = photoCamera(photo, box);
    camera.position.copy(position);
    camera.quaternion.copy(turn);
    if (camera instanceof PerspectiveCamera) {
      camera.near = distance / 100;
      camera.far = distance * 10;
      camera.updateProjectionMatrix();
    }
    const middle = box.getCenter(new Vector3());
    // They stand around the camera, so the light stays put while the thing turns.
    for (const [name, [x, y, z]] of Object.entries(lightPlaces)) {
      const light = lights.get(name);
      light?.position.copy(new Vector3(x, y, z).applyQuaternion(turn).add(middle));
      light?.target.position.copy(middle);
      light?.target.updateMatrixWorld();
    }
    invalidate();
  }, [photo, box, camera, lights, invalidate]);
  useImperativeHandle(
    snapshot,
    () => () => {
      // The browser keeps no picture of an idle canvas, so it is drawn right before it is read.
      gl.render(world, camera);
      return gl.domElement.toDataURL("image/png");
    },
    [gl, world, camera],
  );
  return (
    <>
      <primitive object={model} />
      {Object.entries(lightPlaces).map(([name, [, , , intensity]]) => (
        <directionalLight
          key={name}
          intensity={intensity}
          ref={(light) => {
            if (light) lights.set(name, light);
          }}
        />
      ))}
    </>
  );
}

/** To the camera's right, up and towards it, and how bright. */
const lightPlaces: Record<string, [number, number, number, number]> = {
  key: [-0.7, 0.9, 0.8, 2.4],
  fill: [1, -0.1, 0.9, 0.8],
  rim: [0.3, 0.7, -1, 1.6],
};
