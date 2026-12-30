import { OrbitControls, useAnimations, useGLTF } from "@react-three/drei";
import { Canvas, type ThreeEvent, useThree } from "@react-three/fiber";
import { Grid3x3 } from "lucide-react";
import { Suspense, useEffect, useState } from "react";
import {
  type BufferAttribute,
  Color,
  type Mesh,
  type MeshStandardMaterial,
  type Object3D,
  type SkinnedMesh,
  Texture,
  type Vector3,
} from "three";
import type { Mark } from "@/api";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/Tip";
import { ClipSelect } from "@/viewers/ClipSelect";
import { Fit, Studio } from "@/viewers/ModelView";
import { WebGLContextGuard } from "@/viewers/ViewerErrorBoundary";

/** While this is set, a click on the mesh marks a spot. */
export type Marking = {
  marks: Mark[];
  radius: number;
  /** Shows the marks as balls, for something new that has to fit in them. */
  room: boolean;
  onMark: (mark: Mark) => void;
};
const markColor = new Color("red");
const activeTakes = new Map<string, number>();

/** A mesh that isn't in the catalog yet, straight from its file, lit like Browse's viewer. It draws only when something changes, or while a clip plays. */
export default function TakeView({
  url,
  before,
  clips,
  mount,
  marking,
}: {
  url: string;
  /** What it was before a change, to look at from the same side. */
  before?: string;
  clips?: string[];
  mount?: string;
  marking?: Marking;
}) {
  const [clip, setClip] = useState(clips?.[0]);
  const [wireframe, setWireframe] = useState(false);
  const [contextLost, setContextLost] = useState(false);
  const [showsBefore, setShowsBefore] = useState(false);
  // Stays loaded once it was shown, so switching back and forth is instant.
  const [hasBefore, setHasBefore] = useState(false);
  return (
    <div className="relative size-full">
      <Canvas
        frameloop={clip ? "always" : "demand"}
        camera={{ fov: 35 }}
        resize={{ offsetSize: true }}
      >
        <WebGLContextGuard onLost={setContextLost} />
        <Suspense fallback={null}>
          <Fit refit={mount ? url : `${url}|${clip}`} still={!clip} mount={mount}>
            <group visible={!showsBefore}>
              <Take
                url={url}
                clip={clip}
                wireframe={wireframe}
                marking={showsBefore ? undefined : marking}
              />
            </group>
          </Fit>
        </Suspense>
        {before && hasBefore && (
          <Suspense fallback={null}>
            <group visible={showsBefore}>
              <Take url={before} clip={clip} wireframe={wireframe} />
            </group>
          </Suspense>
        )}
        <Studio />
        {/* A view that keeps turning after a drag would move the spot away from the pointer. */}
        <OrbitControls makeDefault enableDamping={!marking} />
      </Canvas>
      {contextLost && (
        <div
          role="status"
          className="absolute inset-0 flex items-center justify-center bg-muted/90 p-4 text-center text-xs text-muted-foreground"
        >
          3D view paused while GPU resets…
        </div>
      )}
      <div className="absolute top-2 right-2 rounded-lg bg-background/80 p-0.5">
        <IconButton
          label="Wireframe"
          size="icon-sm"
          variant={wireframe ? "secondary" : "ghost"}
          onClick={() => setWireframe((on) => !on)}
        >
          <Grid3x3 />
        </IconButton>
      </div>
      {before && (
        <Button
          size="sm"
          variant={showsBefore ? "default" : "outline"}
          aria-pressed={showsBefore}
          className="absolute top-2 left-2"
          onClick={() => {
            setHasBefore(true);
            setShowsBefore((on) => !on);
          }}
        >
          Before
        </Button>
      )}
      {clips && clip && <ClipSelect clips={clips} value={clip} onChange={setClip} />}
    </div>
  );
}

function Take({
  url,
  clip,
  wireframe,
  marking,
}: {
  url: string;
  clip?: string;
  wireframe: boolean;
  marking?: Marking;
}) {
  const { scene, animations } = useGLTF(url, false, true);
  const { actions } = useAnimations(animations, scene);
  const invalidate = useThree((state) => state.invalidate);
  useEffect(() => {
    scene.traverse((object) => {
      const material = (object as Mesh).material;
      if (!material) return;
      const list = Array.isArray(material) ? material : [material];
      for (const item of list as MeshStandardMaterial[]) item.wireframe = wireframe;
    });
    invalidate();
  }, [scene, wireframe, invalidate]);
  useEffect(() => {
    const action = clip && actions[clip];
    if (!action) return;
    // By the clock, so a take and the one before it move alike.
    const passed = performance.now() / 1000;
    action
      .reset()
      .startAt(action.getMixer().time - passed)
      .play();
    return () => void action.stop();
  }, [actions, clip]);
  // A take carries 4K textures, about 200 MB once decoded, and the loader would keep every one ever opened.
  // Deferring disposal avoids breaking React StrictMode remounts or shared takes.
  useEffect(() => {
    activeTakes.set(url, (activeTakes.get(url) ?? 0) + 1);
    return () => {
      const next = (activeTakes.get(url) ?? 1) - 1;
      if (next <= 0) activeTakes.delete(url);
      else activeTakes.set(url, next);
      setTimeout(() => {
        if (!activeTakes.has(url)) {
          useGLTF.clear(url);
          release(scene);
        }
      }, 0);
    };
  }, [url, scene]);
  const marks = marking?.marks;
  useEffect(() => {
    if (!marks?.length) return;
    const restore = tint(scene, marks);
    invalidate();
    return () => {
      restore();
      invalidate();
    };
  }, [scene, marks, invalidate]);
  const [pointer, setPointer] = useState<Vector3 | null>(null);
  if (!marking) return <primitive object={scene} />;
  return (
    <>
      <primitive
        object={scene}
        onPointerMove={(event: ThreeEvent<PointerEvent>) => setPointer(event.point)}
        onPointerOut={() => setPointer(null)}
        onClick={({ delta, point }: ThreeEvent<MouseEvent>) => {
          // Dragging turns the view and ends in a click too.
          if (delta > 4) return;
          marking.onMark([point.x, point.y, point.z, marking.radius]);
        }}
      />
      {pointer && <Ball position={pointer.toArray()} radius={marking.radius} />}
      {marking.room &&
        marking.marks.map(([x, y, z, radius], i) => (
          <Ball key={i} position={[x, y, z]} radius={radius} />
        ))}
    </>
  );
}

/** Never what the pointer hits, so the mesh behind it can be marked. */
function Ball({ position, radius }: { position: [number, number, number]; radius: number }) {
  return (
    <mesh position={position} raycast={() => null}>
      <sphereGeometry args={[radius, 32, 16]} />
      <meshBasicMaterial color={markColor} transparent opacity={0.3} depthWrite={false} />
    </mesh>
  );
}

/** Colors everything within the marks, which is what a touch-up changes. Returns what undoes it. */
function tint(scene: Object3D, marks: Mark[]) {
  const undo: (() => void)[] = [];
  scene.traverse((object) => {
    const { geometry } = object as Mesh;
    const colors = geometry?.getAttribute("color") as BufferAttribute | undefined;
    if (!colors) return;
    const points = geometry.getAttribute("position");
    const before = colors.array.slice();
    for (let i = 0; i < points.count; i++) {
      const inside = marks.some(
        ([x, y, z, radius]) =>
          (points.getX(i) - x) ** 2 + (points.getY(i) - y) ** 2 + (points.getZ(i) - z) ** 2 <
          radius ** 2,
      );
      if (inside) colors.setXYZ(i, markColor.r, markColor.g, markColor.b);
    }
    colors.needsUpdate = true;
    undo.push(() => {
      colors.array.set(before);
      colors.needsUpdate = true;
    });
  });
  return () => undo.forEach((restore) => restore());
}

export function release(scene: Object3D) {
  scene.traverse((object) => {
    (object as SkinnedMesh).skeleton?.dispose();
    const mesh = object as Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of materials as MeshStandardMaterial[]) {
      if (!material) continue;
      for (const value of Object.values(material)) if (value instanceof Texture) value.dispose();
      material.dispose();
    }
  });
}
