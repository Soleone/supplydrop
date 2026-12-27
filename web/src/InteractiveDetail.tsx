import { CircleDot, Maximize, PersonStanding, RotateCcw, Trash2 } from "lucide-react";
import { OrbitControls } from "@react-three/drei";
import { Canvas } from "@react-three/fiber";
import { type ReactNode, Suspense, useMemo, useRef, useState } from "react";
import type { WebGLRenderer } from "three";
import type { Asset } from "@/api";
import { InteractiveNotes } from "@/InteractiveNotes";
import { InteractiveSettings } from "@/InteractiveSettings";
import snareExample from "@/interactives/snare.json";
import { behaviors } from "@/interactives/behaviors";
import {
  changedValues,
  defaultValues,
  type Interactive,
  interactiveOf,
  meshSlots,
  type Values,
} from "@/interactives/settings";
import { Thumb } from "@/Thumb";
import { IconButton } from "@/Tip";
import { Button } from "@/components/ui/button";
import type { ViewDirection } from "@/viewers/fit-camera";
import { type InteractiveControls, InteractiveModel } from "@/viewers/InteractiveModel";
import { Fit, Studio } from "@/viewers/ModelView";
import { ViewerErrorBoundary, WebGLContextGuard } from "@/viewers/ViewerErrorBoundary";

/** An interactive to play with: at work in 3D on the left, all its settings on the right. */
export default function InteractiveDetail({ asset, about }: { asset: Asset; about: ReactNode }) {
  const thing = interactiveOf(asset);
  return thing ? <Playing asset={asset} thing={thing} about={about} /> : about;
}

export function SnareExample() {
  return <Playing thing={snareExample as Interactive} />;
}

function Playing({
  asset,
  thing,
  about,
}: {
  asset?: Asset;
  thing: Interactive;
  about?: ReactNode;
}) {
  const [values, setValues] = useState(() => defaultValues(thing));
  const snare = thing.type === "TentacleSnare";
  const [phase, setPhase] = useState("Tracking");
  const [walker, setWalker] = useState(false);
  const [framed, setFramed] = useState(0);
  const controls = useRef<InteractiveControls>(null);
  // From the side and a little above, to see it open and what falls through.
  const direction = useRef<ViewDirection | null>(snare ? [0.32, 0.38, 1] : [0.75, 0.6, 1]);
  const renderer = useRef<WebGLRenderer>(null);
  const known = Boolean(behaviors[thing.type]);
  const changed = useMemo(() => changedValues(thing, values), [thing, values]);
  const meshes = meshSlots(thing, values)
    .map(({ path }) => values[path])
    .join("|");
  const solid = ["MovingPart", "HangingBridge"].includes(thing.type);
  const verb = {
    TentacleSnare: "Attack now",
    MovingPart: "Open or close",
    HangingBridge: "Shake",
    HangingStrand: "Push",
  }[thing.type];
  return (
    <div className="grid min-w-0 grid-cols-1 gap-5 md:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="flex min-w-0 flex-col gap-3 self-start md:sticky md:top-0">
        <div className="relative">
          {known ? (
            <ViewerErrorBoundary resetKey={meshes} label="Could not show this with these meshes">
              <Suspense
                fallback={
                  <div className="overflow-hidden rounded-lg">
                    {asset && <Thumb asset={asset} />}
                  </div>
                }
              >
                <Canvas
                  className="aspect-square w-full rounded-lg bg-muted"
                  frameloop="demand"
                  camera={{ fov: 35 }}
                  resize={{ offsetSize: true }}
                  // A note takes a picture of what is on screen.
                  gl={{ preserveDrawingBuffer: true }}
                  onCreated={({ gl }) => {
                    renderer.current = gl;
                  }}
                >
                  <WebGLContextGuard onLost={() => {}} />
                  <Suspense fallback={null}>
                    <Fit
                      refit={framed}
                      direction={direction}
                      reach={snare ? [6.1, 3.4, 0] : undefined}
                    >
                      <InteractiveModel
                        thing={thing}
                        pack={asset?.pack ?? "Interactives"}
                        values={values}
                        walker={walker}
                        controls={controls}
                        onPhase={setPhase}
                      />
                    </Fit>
                  </Suspense>
                  <Studio />
                  <OrbitControls makeDefault />
                </Canvas>
              </Suspense>
            </ViewerErrorBoundary>
          ) : (
            <div className="overflow-hidden rounded-lg">{asset && <Thumb asset={asset} />}</div>
          )}
          {known && (
            <div className="absolute right-2 bottom-2 rounded-lg bg-background/80 p-0.5 backdrop-blur">
              <IconButton
                label="Frame it again"
                size="icon-sm"
                onClick={() => setFramed((n) => n + 1)}
              >
                <Maximize />
              </IconButton>
            </div>
          )}
        </div>
        {known ? (
          <div className="flex flex-wrap items-center gap-2">
            {verb && (
              <Button
                size="sm"
                disabled={snare && phase !== "Tracking"}
                onClick={() => controls.current?.act()}
              >
                {verb}
              </Button>
            )}
            {["HangingBridge", "HangingStrand", "TentacleSnare"].includes(thing.type) && (
              <Button
                size="sm"
                variant={walker ? "secondary" : "outline"}
                aria-pressed={walker}
                onClick={() => setWalker((on) => !on)}
              >
                <PersonStanding />
                {snare ? "Move target" : "Walk through it"}
              </Button>
            )}
            {snare && <span className="text-xs text-muted-foreground">{phase}</span>}
            {solid && (
              <>
                <Button size="sm" variant="outline" onClick={() => controls.current?.dropBall()}>
                  <CircleDot />
                  Drop a ball
                </Button>
                <IconButton
                  label="Take the balls away"
                  size="icon-sm"
                  onClick={() => controls.current?.clearBalls()}
                >
                  <Trash2 />
                </IconButton>
              </>
            )}
            {Object.keys(changed).length > 0 && (
              <Button
                size="sm"
                variant="ghost"
                className="ml-auto"
                onClick={() => setValues(defaultValues(thing))}
              >
                <RotateCcw />
                {asset ? "Back to the game's settings" : "Reset example"}
              </Button>
            )}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            There is no preview for this type yet. Its settings are listed as the game has them.
          </p>
        )}
        <p className="text-sm">
          {asset
            ? (asset.metadata.description as string)
            : "Set Delay to zero for manual attacks. This example resets when closed. For project settings, scan Interactives and open BP_TentacleSnare."}
        </p>
      </div>
      <aside className="flex min-w-0 flex-col gap-4 text-sm">
        <InteractiveSettings thing={thing} values={values} changed={changed} onChange={setValues} />
        {asset && (
          <>
            <InteractiveNotes
              asset={asset}
              changed={changed}
              picture={() => renderer.current?.domElement.toDataURL("image/png")}
              onShow={(settings: Values) => setValues({ ...defaultValues(thing), ...settings })}
            />
            <details>
              <summary className="cursor-pointer text-muted-foreground">
                Tags, description and details
              </summary>
              <div className="mt-3 flex flex-col gap-4">{about}</div>
            </details>
          </>
        )}
      </aside>
    </div>
  );
}
