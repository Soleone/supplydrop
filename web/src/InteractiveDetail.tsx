import { defaultValues, type Interactive, meshSlots, type Values } from "@soleone/interactives";
import { CircleDot, Maximize, PersonStanding, Redo2, RotateCcw, Trash2, Undo2 } from "lucide-react";
import { OrbitControls } from "@react-three/drei";
import { Canvas } from "@react-three/fiber";
import { type ReactNode, Suspense, useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { WebGLRenderer } from "three";
import { DEFAULT_IN } from "@/SearchIn";
import { type Asset, searchAssets, SHOWCASE } from "@/api";
import { InteractiveSave, type GameTargets } from "@/InteractiveSave";
import { InteractiveNotes } from "@/InteractiveNotes";
import { InteractiveSettings } from "@/InteractiveSettings";
import snareExample from "@/interactives/snare.json";
import { applyMotion, clearFrame } from "@/interactives/motion";
import { behaviors } from "@/interactives/behaviors";
import { changedValues, interactiveOf } from "@/interactives/settings";
import { draftKey, keepDraft, startTuning, tune } from "@/interactives/tuning";
import { Thumb } from "@/Thumb";
import { IconButton } from "@/Tip";
import { Button } from "@/components/ui/button";
import type { ViewDirection } from "@/viewers/fit-camera";
import { type InteractiveControls, InteractiveModel } from "@/viewers/InteractiveModel";
import { Fit, Studio } from "@/viewers/ModelView";
import { ViewerErrorBoundary, WebGLContextGuard } from "@/viewers/ViewerErrorBoundary";

/** An interactive to play with: at work in 3D on the left, all its settings on the right. */
export default function InteractiveDetail({
  asset,
  about,
  targets,
  onOpen,
}: {
  onOpen: (asset: Asset, within: Asset[]) => void;
  asset: Asset;
  about: ReactNode;
  targets: GameTargets;
}) {
  const thing = interactiveOf(asset);
  const draft = SHOWCASE ? undefined : draftKey(asset, targets.active);
  return thing ? (
    <Playing
      key={draft && draft + JSON.stringify(thing)}
      draft={draft}
      asset={asset}
      thing={thing}
      about={about}
      related={<Related asset={asset} type={thing.type} onOpen={onOpen} />}
      targets={targets}
    />
  ) : (
    about
  );
}

export function SnareExample() {
  return <Playing thing={snareExample as Interactive} />;
}

function Related({
  asset,
  type,
  onOpen,
}: {
  asset: Asset;
  type: string;
  onOpen: (asset: Asset, within: Asset[]) => void;
}) {
  const [siblings, setSiblings] = useState<Asset[]>([]);
  useEffect(() => {
    if (type !== "MovingPart" && type !== "CounterweightGate") return;
    const request = new AbortController();
    void searchAssets(
      {
        q: "",
        kind: "interactive",
        pack: "Interactives",
        skeleton: "",
        composites: "",
        in: DEFAULT_IN,
        tag: "",
        ids: "",
        labeled: "",
        withAnimation: "",
        minAnimations: "",
        offset: 0,
      },
      request.signal,
    ).then(
      ({ results }) => {
        if (!request.signal.aborted)
          setSiblings(
            results.filter(
              (other) =>
                interactiveOf(other)?.type === type &&
                (other.pack !== asset.pack || other.path !== asset.path),
            ),
          );
      },
      () => {
        /* The catalog may be unavailable while the current preview remains open. */
      },
    );
    return () => request.abort();
  }, [asset, type]);
  if (!siblings.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1">
      <span className="mr-1 text-xs text-muted-foreground">
        {type === "MovingPart" ? "Other openables" : "Other gates"} · A{type}
      </span>
      {siblings.map((other) => (
        <Button
          key={other.path}
          size="sm"
          variant="outline"
          onClick={() => onOpen(other, [asset, ...siblings])}
        >
          {other.name}
        </Button>
      ))}
    </div>
  );
}

function Playing({
  related,
  draft,
  asset,
  thing,
  about,
  targets,
}: {
  related?: ReactNode;
  draft?: string;
  targets?: GameTargets;
  asset?: Asset;
  thing: Interactive;
  about?: ReactNode;
}) {
  const [history, edit] = useReducer(tune, thing, (initial) => startTuning(initial, draft));
  const { current, preview } = history;
  useEffect(() => {
    if (draft) keepDraft(draft, thing, current);
  }, [draft, thing, current]);
  const values = preview ?? current;
  const setValues = (apply: Values) => edit({ apply });
  const snare = thing.type === "TentacleSnare";
  const [phase, setPhase] = useState("Tracking");
  const [walker, setWalker] = useState(false);
  const moving = thing.type === "MovingPart" && "Part.RelativeLocation" in values;
  const supports = thing.type === "CounterweightGate" || thing.type === "CrumbleFloor";
  const [guides, setGuides] = useState(true);
  const [aligning, setAligning] = useState(false);
  const [framed, setFramed] = useState(0);
  const controls = useRef<InteractiveControls>(null);
  // From the side and a little above, to see it open and what falls through.
  const direction = useRef<ViewDirection | null>(snare ? [0.32, 0.38, 1] : [0.75, 0.6, 1]);
  const refit = JSON.stringify([
    framed,
    ...Object.entries(current).filter(
      ([key]) =>
        key.startsWith("Part.") ||
        [
          "Frame",
          "Part",
          "Motion.Moves",
          "Motion.Turns",
          "Motion.Pivot",
          "Width",
          "Height",
          "Thickness",
          "Length",
          "Mode",
          "TopOffset",
          "PlatformWidth",
          "PlatformDepth",
          "CageHeight",
          "bCagePosts",
        ].includes(key),
    ),
  ]);
  const renderer = useRef<WebGLRenderer>(null);
  const kind = behaviors[thing.type];
  const known = Boolean(kind);
  const changed = useMemo(() => changedValues(thing, values), [thing, values]);
  const changeCount = Object.keys(changed).length;
  const meshes = meshSlots(thing, values)
    .map(({ path }) => values[path])
    .join("|");
  return (
    <div
      className="grid min-w-0 grid-cols-1 gap-5 md:grid-cols-[minmax(0,1fr)_20rem]"
      onKeyDown={(event) => {
        if ((!event.ctrlKey && !event.metaKey) || event.altKey || event.defaultPrevented) return;
        if (
          (event.target as HTMLElement).closest(
            "textarea, input:not([type=range]), [contenteditable]",
          )
        )
          return;
        const key = event.key.toLowerCase();
        if (key !== "z" && key !== "y") return;
        event.preventDefault();
        edit(key === "y" || event.shiftKey ? "redo" : "undo");
      }}
    >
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
                      refit={refit}
                      travelBounds={() => controls.current?.travelBounds}
                      direction={direction}
                      reach={snare ? [6.1, 3.4, 0] : undefined}
                    >
                      <InteractiveModel
                        thing={thing}
                        pack={asset?.pack ?? "Interactives"}
                        values={values}
                        aligning={aligning}
                        guides={guides}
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
            {kind.verb && (
              <Button
                disabled={snare && phase !== "Tracking"}
                size="sm"
                onClick={() => controls.current?.act()}
              >
                {kind.verb}
              </Button>
            )}
            {(moving || supports) && (
              <Button
                size="sm"
                variant={guides ? "secondary" : "outline"}
                aria-pressed={guides}
                onClick={() => setGuides(!guides)}
              >
                {moving ? "Motion guide" : "Preview supports"}
              </Button>
            )}
            {kind.walk && (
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
            {kind.balls && (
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
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            There is no preview for this type yet. Its settings are listed as the game has them.
          </p>
        )}
        <p className="text-sm">
          {asset
            ? moving && guides && ("Motion.Moves" in changed || "Motion.Turns" in changed)
              ? "The dotted line traces the moving edge. The dot marks where it stops."
              : (asset.metadata.description as string)
            : "Set Delay to zero for manual attacks. This example resets when closed. For project settings, scan Interactives and open BP_TentacleSnare."}
        </p>
        {related}
      </div>
      <aside className="flex min-w-0 flex-col gap-4 text-sm">
        <div className="sticky top-0 z-10 flex items-center gap-1 bg-background py-1">
          <span className="mr-auto text-xs text-muted-foreground">
            {changeCount ? `${draft ? "Draft · " : ""}${changeCount} changed` : "Original settings"}
          </span>
          <IconButton
            label="Undo change"
            size="icon-sm"
            disabled={!history.past.length}
            onClick={() => edit("undo")}
          >
            <Undo2 />
          </IconButton>
          <IconButton
            label="Redo change"
            size="icon-sm"
            disabled={!history.future.length}
            onClick={() => edit("redo")}
          >
            <Redo2 />
          </IconButton>
          <IconButton
            label={asset ? "Reset all settings" : "Reset example"}
            size="icon-sm"
            disabled={!changeCount}
            onClick={() => setValues(defaultValues(thing))}
          >
            <RotateCcw />
          </IconButton>
        </div>
        {asset && !SHOWCASE && targets && (
          <InteractiveSave targets={targets} asset={asset} thing={thing} changed={changed} />
        )}
        <InteractiveSettings
          thing={thing}
          values={values}
          changed={changed}
          onAlign={setAligning}
          onMotion={(kind) => {
            const bounds = controls.current?.partBounds;
            if (!bounds) return false;
            if (kind === "Clear frame") {
              const frame = controls.current?.frameBounds;
              if (!frame) return false;
              setValues(clearFrame(values, frame, bounds));
            } else setValues(applyMotion(values, defaultValues(thing), kind, bounds));
            setGuides(true);
            return true;
          }}
          snap={(onTop) => controls.current?.snap?.(onTop)}
          onChange={setValues}
          onPreview={(preview) => edit({ preview })}
        />
        {asset && (
          <>
            <InteractiveNotes
              asset={asset}
              thing={thing}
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
