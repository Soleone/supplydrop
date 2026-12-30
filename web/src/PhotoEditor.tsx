import { Camera } from "lucide-react";
import { lazy, type RefObject, Suspense, useEffect, useRef } from "react";
import type { Asset } from "@/api";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import {
  defaultPhoto,
  dragged,
  farthestShift,
  moved,
  type Photo,
  zoomed,
  zoomRange,
} from "@/library";
import { ViewerErrorBoundary } from "@/viewers/ViewerErrorBoundary";

const PhotoStage = lazy(() => import("@/viewers/PhotoStage"));

/** Turns, moves and zooms a thing until its inventory picture looks right, then takes it. */
export function PhotoEditor({
  asset,
  photo,
  game,
  busy,
  onChange,
  onTake,
  onClose,
}: {
  asset: Asset;
  photo: Photo;
  /** The game that takes the picture. Without one only the angle is kept, for every game that accepts it. */
  game: string;
  busy: boolean;
  onChange: (photo: Photo) => void;
  /** With what the preview shows, to stand in until the game's own picture is there. */
  onTake: (preview: string) => void;
  onClose: () => void;
}) {
  const snapshot = useRef<() => string>(null);
  const [pitch, yaw, roll] = photo.angle;
  const [right, up] = photo.shift;
  return (
    <section aria-label="Inventory picture" className="flex flex-col gap-3">
      <Frame photo={photo} onChange={onChange}>
        <ViewerErrorBoundary resetKey={asset.path}>
          <Suspense fallback={null}>
            <PhotoStage asset={asset} photo={photo} snapshot={snapshot} />
          </Suspense>
        </ViewerErrorBoundary>
      </Frame>
      <p className="text-sm text-muted-foreground">
        Drag to turn it, drag with the right button to move it, scroll to zoom. The game lights the
        picture itself.
      </p>
      <div className="grid grid-cols-2 gap-x-6 gap-y-3">
        <Turn label="Around" value={yaw} max={180} onChange={(to) => set([pitch, to, roll])} />
        <Turn label="From above" value={-pitch} max={89} onChange={(to) => set([-to, yaw, roll])} />
        <Turn label="Lean" value={roll} max={180} onChange={(to) => set([pitch, yaw, to])} />
        <Turn
          label="Zoom"
          unit="×"
          value={photo.zoom}
          min={zoomRange[0]}
          max={zoomRange[1]}
          step={0.05}
          onChange={(zoom) => onChange(zoomed(photo, zoom))}
        />
        <Turn
          label="Sideways"
          unit="%"
          value={right * 100}
          max={farthestShift * 100}
          onChange={(to) => onChange({ ...photo, shift: [to / 100, up] })}
        />
        <Turn
          label="Up"
          unit="%"
          value={up * 100}
          max={farthestShift * 100}
          onChange={(to) => onChange({ ...photo, shift: [right, to / 100] })}
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={busy} onClick={() => onTake(snapshot.current?.() ?? "")}>
          <Camera data-icon="inline-start" />
          {game ? "Take the picture" : "Use this angle"}
        </Button>
        <Button variant="ghost" onClick={() => onChange(defaultPhoto)}>
          Start over
        </Button>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </section>
  );

  function set(angle: Photo["angle"]) {
    onChange({ ...photo, angle });
  }
}

function Turn({
  label,
  value,
  max,
  min = -max,
  step = 1,
  unit = "°",
  onChange,
}: {
  label: string;
  value: number;
  max: number;
  min?: number;
  step?: number;
  unit?: string;
  onChange: (value: number) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <p aria-hidden="true" className="flex justify-between text-sm text-muted-foreground">
        {label}
        <span className="text-foreground tabular-nums">
          {Math.round(value * 100) / 100}
          {unit}
        </span>
      </p>
      <Slider
        aria-label={label}
        value={[value]}
        min={min}
        max={max}
        step={step}
        onValueChange={(next) => onChange(Array.isArray(next) ? next[0] : next)}
      />
    </div>
  );
}

/** The picture's square. The sliders do the same with the keyboard. */
function Frame({
  photo,
  onChange,
  children,
}: {
  photo: Photo;
  onChange: (photo: Photo) => void;
  children: React.ReactNode;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const now: RefObject<{ photo: Photo; onChange: (photo: Photo) => void }> = useRef({
    photo,
    onChange,
  });
  useEffect(() => {
    now.current = { photo, onChange };
  }, [photo, onChange]);
  useEffect(() => {
    // React listens to the wheel passively, which would scroll the page too.
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      now.current.onChange(
        zoomed(now.current.photo, now.current.photo.zoom * Math.exp(-event.deltaY / 800)),
      );
    };
    const element = frame.current!;
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, []);
  return (
    <div
      ref={frame}
      className="aspect-square w-full max-w-lg cursor-grab touch-none overflow-hidden rounded-lg border bg-background active:cursor-grabbing"
      onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
      onPointerMove={(event) => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const { width, height } = event.currentTarget.getBoundingClientRect();
        const { photo, onChange } = now.current;
        const drag = event.buttons & 2 ? moved : dragged;
        onChange(drag(photo, event.movementX / width, event.movementY / height));
      }}
      onContextMenu={(event) => event.preventDefault()}
    >
      {children}
    </div>
  );
}
