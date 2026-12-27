import { Download, Pause, Play, RotateCcw, Scan } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Segments } from "@/Segments";
import { attacks, demo, duration, fps, restLength, steer, type Trial } from "./pursuit";
import { bake } from "./pursuit-rig";
import { room } from "./pursuit-room";

export default function TargetRoom() {
  const [trial, setTrial] = useState<Trial>({
    mode: "Wrap",
    arms: "All",
    barbs: false,
    flare: 0,
    shape: "Orb",
    radius: 0.8,
    turns: 2,
    weight: 0.7,
    headWeight: 0.75,
    curiosity: 1,
    bulbousTip: false,
  });
  const [path, setPath] = useState(() => demo("Wrap"));
  const [frame, setFrame] = useState(fps * 4);
  const [playing, setPlaying] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<ReturnType<typeof room> | null>(null);
  const measure = useRef<HTMLOutputElement>(null);

  useEffect(() => {
    const view = room(canvas.current!);
    stage.current = view;
    return () => {
      view.dispose();
      stage.current = null;
    };
  }, []);
  useEffect(() => {
    if (!playing) return;
    let id = 0;
    let last = performance.now();
    function tick(now: number) {
      const steps = Math.floor(((now - last) * fps) / 1000);
      if (steps > 0) {
        last += (steps * 1000) / fps;
        setFrame((value) => (value + steps) % (duration * fps + 1));
      }
      id = requestAnimationFrame(tick);
    }
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [playing]);
  useEffect(() => {
    const length = stage.current!.draw(trial, path, frame);
    measure.current!.value =
      (trial.mode === "Ambush" && trial.arms === "All" ? "Longest · " : "") +
      length.toFixed(1) +
      " m · " +
      (length / restLength).toFixed(1) +
      "×";
  }, [path, frame, trial]);

  const attackName = (name: string) => (trial.barbs && name === "Axe" ? "Barbs" : name);

  function restart(mode: Trial["mode"], manual = false) {
    setTrial({ ...trial, mode, arms: "All", cues: manual ? {} : undefined });
    setPath(demo(mode, manual));
    setFrame(0);
    setPlaying(!manual);
  }
  function aim(event: PointerEvent<HTMLCanvasElement>) {
    const goal = stage.current?.point(event.clientX, event.clientY, event.shiftKey);
    if (!goal) return;
    const next = path.map((p) => p.clone());
    // While paused, ease into the requested position over the preceding second.
    steer(trial, next, playing ? frame : Math.max(1, frame - fps), goal, event.shiftKey);
    setPath(next);
  }
  async function download() {
    setSaving(true);
    setError("");
    try {
      const href = URL.createObjectURL(await bake(trial, path));
      const link = document.createElement("a");
      link.href = href;
      link.download =
        "Tendril-" +
        trial.mode +
        (trial.mode === "Ambush" ? "-" + attackName(trial.arms) : "") +
        "-" +
        trial.shape +
        ".glb";
      link.click();
      setTimeout(() => URL.revokeObjectURL(href), 10000);
    } catch (problem) {
      setError((problem as Error).message);
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="flex min-w-0 flex-col gap-3 text-sm">
      <div className="grid grid-cols-2 items-end gap-4 sm:grid-cols-6">
        <div className="col-span-2 sm:col-span-3">
          <Segments
            label="Motion"
            value={trial.mode}
            items={[
              { value: "Wrap", label: "Wrap" },
              { value: "Chase", label: "Chase" },
              { value: "Track", label: "Track" },
              { value: "Strike", label: "Strike" },
              { value: "Ambush", label: "Ambush" },
            ]}
            onChange={restart}
          />
        </div>
        <Segments
          label="Target"
          value={trial.shape}
          items={[
            { value: "Orb", label: "Orb" },
            { value: "Canister", label: "Canister" },
          ]}
          onChange={(shape) => setTrial({ ...trial, shape })}
        />
        <div>
          <span className="flex justify-between font-medium">
            Radius <span className="tabular-nums">{Math.round(trial.radius * 100)} cm</span>
          </span>
          <div className="flex h-9">
            <Slider
              aria-label="Target radius"
              min={0.5}
              max={1}
              step={0.05}
              value={[trial.radius]}
              onValueChange={(v) => setTrial({ ...trial, radius: [v].flat()[0] })}
            />
          </div>
        </div>
        {trial.mode === "Wrap" ? (
          <Segments
            label="Turns"
            value={String(trial.turns)}
            items={["1", "2", "3"].map((value) => ({ value, label: value }))}
            onChange={(v) => setTrial({ ...trial, turns: Number(v) })}
          />
        ) : trial.mode !== "Chase" ? (
          <div>
            <span className="flex justify-between font-medium">
              Tip weight <span className="tabular-nums">{Math.round(trial.headWeight * 100)}%</span>
            </span>
            <div className="flex h-9">
              <Slider
                aria-label="Tip weight"
                min={0}
                max={1}
                step={0.05}
                value={[trial.headWeight]}
                onValueChange={(v) => setTrial({ ...trial, headWeight: [v].flat()[0] })}
              />
            </div>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            Lead it around the columns. It catches the target, coils and retracts.
          </p>
        )}
      </div>
      <div className="relative aspect-video max-h-[52dvh] w-full overflow-hidden rounded-lg bg-muted">
        <canvas
          ref={canvas}
          aria-label="Animated tentacle and moving target"
          className="absolute inset-0 size-full cursor-crosshair touch-none"
          onPointerDown={(event) => {
            if (event.button !== 0 || !event.isPrimary) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            aim(event);
          }}
          onPointerMove={(event) => {
            if (
              event.isPrimary &&
              event.buttons === 1 &&
              event.currentTarget.hasPointerCapture(event.pointerId)
            )
              aim(event);
          }}
        />
        <output
          ref={measure}
          className="pointer-events-none absolute top-3 left-3 rounded-md bg-background/90 px-2 py-1 font-mono text-xs tabular-nums"
          aria-live="off"
        />
      </div>
      <div className="flex items-center gap-3">
        <Button
          size="icon-sm"
          variant="outline"
          aria-label={playing ? "Pause" : "Play"}
          onClick={() => setPlaying(!playing)}
        >
          {playing ? <Pause /> : <Play />}
        </Button>
        <Slider
          aria-label="Time"
          min={0}
          max={duration * fps}
          step={1}
          value={[frame]}
          onValueChange={(value) => {
            setPlaying(false);
            setFrame([value].flat()[0]);
          }}
        />
        <span className="shrink-0 text-xs tabular-nums">
          {(frame / fps).toFixed(1)} / {duration} s
        </span>
        <Button
          variant="outline"
          size="icon-sm"
          aria-label="Reset view"
          title="Reset view"
          onClick={() => stage.current?.resetView()}
        >
          <Scan />
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="w-36">
          <span className="flex justify-between font-medium">
            Body weight <span className="tabular-nums">{Math.round(trial.weight * 100)}%</span>
          </span>
          <Slider
            aria-label="Motion weight"
            min={0}
            max={1}
            step={0.05}
            value={[trial.weight]}
            onValueChange={(v) => setTrial({ ...trial, weight: [v].flat()[0] })}
          />
        </div>
        {(trial.mode === "Track" || trial.mode === "Ambush") && (
          <div className="w-36">
            <span className="flex justify-between font-medium">
              Curiosity <span className="tabular-nums">{Math.round(trial.curiosity * 100)}%</span>
            </span>
            <Slider
              aria-label="Curiosity"
              min={0}
              max={1}
              step={0.05}
              value={[trial.curiosity]}
              onValueChange={(v) => setTrial({ ...trial, curiosity: [v].flat()[0] })}
            />
          </div>
        )}
        {trial.mode === "Ambush" && (
          <>
            <div className="w-60">
              <Segments
                label="Arms"
                value={trial.arms}
                items={(["All", ...attacks] as const).map((value) => ({
                  value,
                  label: attackName(value),
                }))}
                onChange={(arms) => {
                  setTrial({ ...trial, arms });
                  if (trial.cues) return;
                  setFrame({ All: 0, Grab: 36, Spike: 110, Axe: 174 }[arms]);
                  setPlaying(true);
                }}
              />
            </div>
            <div className="w-32">
              <Segments
                label="Grab turns"
                value={String(trial.turns)}
                items={["1", "2", "3"].map((value) => ({ value, label: value }))}
                onChange={(value) => setTrial({ ...trial, turns: Number(value) })}
              />
            </div>
            <div className="w-36">
              <span className="flex justify-between font-medium">
                Spike flare <span className="tabular-nums">{Math.round(trial.flare * 100)}%</span>
              </span>
              <Slider
                aria-label="Spike flare"
                min={0}
                max={1}
                step={0.05}
                value={[trial.flare]}
                onValueChange={(v) => setTrial({ ...trial, flare: [v].flat()[0] })}
              />
            </div>
            <div className="w-36">
              <Segments
                label="Right tip"
                value={trial.barbs ? "Barbs" : "Axe"}
                items={["Axe", "Barbs"].map((value) => ({ value, label: value }))}
                onChange={(value) => setTrial({ ...trial, barbs: value === "Barbs" })}
              />
            </div>
          </>
        )}
        {(trial.mode === "Strike" || trial.mode === "Track") && (
          <div className="w-36">
            <Segments
              label="Tip shape"
              value={trial.bulbousTip ? "Bulb" : "Taper"}
              items={[
                { value: "Taper", label: "Taper" },
                { value: "Bulb", label: "Bulb" },
              ]}
              onChange={(shape) => setTrial({ ...trial, bulbousTip: shape === "Bulb" })}
            />
          </div>
        )}
        <p className="min-w-48 flex-1 text-xs text-muted-foreground">
          Drag to steer. Shift-drag to change height. Right-drag to orbit. Scroll to zoom.
        </p>
        <div className="ml-auto flex gap-2">
          <Button variant="outline" onClick={() => restart(trial.mode)}>
            <RotateCcw />
            Reset demo
          </Button>
          <Button onClick={() => void download()} disabled={saving}>
            <Download />
            {saving ? "Baking…" : "Download GLB"}
          </Button>
        </div>
      </div>
      {trial.mode === "Ambush" && (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={() => restart("Ambush", true)}>
            {trial.cues ? "Clear cues" : "New cue take"}
          </Button>
          {trial.cues ? (
            <>
              {attacks.map((attack) => {
                const cue = trial.cues?.[attack];
                return (
                  <Button
                    key={attack}
                    variant="outline"
                    disabled={
                      frame / fps + (attack === "Grab" ? 3.02 : 2.36) > duration ||
                      (trial.arms !== "All" && trial.arms !== attack)
                    }
                    onClick={() => setTrial({ ...trial, cues: { ...trial.cues, [attack]: frame } })}
                  >
                    {attackName(attack)} {cue !== undefined && (cue / fps).toFixed(2) + " s"}
                  </Button>
                );
              })}
              <span className="text-xs text-muted-foreground">
                Set or move a cue at the playhead. Leave time for recovery.
              </span>
            </>
          ) : (
            <span className="text-xs text-muted-foreground">
              Start with a still target and choose when each arm attacks.
            </span>
          )}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
