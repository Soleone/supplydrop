import { lazy, Suspense, useEffect, useState } from "react";
import {
  type Asset,
  type MeshSnapshot,
  generatedMesh,
  generateTentacles,
  loadAsset,
  stopMesh,
} from "@/api";
import { BuildPreview } from "@/BuildPreview";
import { Button } from "@/components/ui/button";
import { Dialog, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { AnchoredDialogContent } from "@/components/variants/dialog";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { FilterSelect } from "@/FilterSelect";
import { JobProgress } from "@/JobProgress";
import { PackField, usePackTarget } from "@/PackTarget";
import { TendrilDialog } from "@/TendrilDialog";
import { Segments } from "@/Segments";

const SnareExample = lazy(() =>
  import("@/InteractiveDetail").then((m) => ({ default: m.SnareExample })),
);
const TargetRoom = lazy(() => import("@/viewers/TargetRoom"));
const TakeView = lazy(() => import("@/viewers/TakeView"));

export const tentacleForms = [
  { value: "octopus", label: "Octopus", arms: 8, detail: "cups", palette: "coral" },
  { value: "eldritch", label: "Eldritch eye", arms: 5, detail: "barbs", palette: "abyss" },
  { value: "ground", label: "Ground tentacle", arms: 1, detail: "cups", palette: "abyss" },
  { value: "ceiling", label: "Ceiling tentacle", arms: 1, detail: "barbs", palette: "reef" },
  { value: "tail", label: "Tentacle tail", arms: 1, detail: "barbs", palette: "abyss" },
  { value: "jellyfish", label: "Jellyfish", arms: 9, detail: "smooth", palette: "reef" },
];

type Form = (typeof tentacleForms)[number];

export function TentacleComposer({
  form,
  onForm,
  refresh,
}: {
  form: Form;
  onForm: (form: Form) => void;
  refresh: () => Promise<void>;
}) {
  const [arms, setArms] = useState(form.arms);
  const [detail, setDetail] = useState(form.detail);
  const [palette, setPalette] = useState(form.palette);
  const [cm, setCm] = useState("200");
  const [reach, setReach] = useState(1.45);
  const choice = usePackTarget();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const mounted = form.value === "ground" || form.value === "ceiling";

  async function create() {
    setPending(true);
    setError("");
    try {
      await generateTentacles({
        form: form.value,
        arms,
        detail,
        palette,
        reach,
        size: Number(cm) / 100,
        pack: await choice.resolve(),
      });
      await refresh();
    } catch (problem) {
      setError((problem as Error).message);
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      className="rounded-xl border bg-card p-4 text-sm"
      onSubmit={(event) => {
        event.preventDefault();
        if (!pending) void create();
      }}
    >
      <fieldset disabled={pending} className="flex min-w-0 flex-col gap-5">
        <div className="flex flex-col items-start gap-2">
          <span className="font-medium">Body</span>
          <FilterSelect
            label="Body"
            items={tentacleForms}
            value={form.value}
            onChange={(value) => {
              const next = tentacleForms.find((item) => item.value === value)!;
              onForm(next);
              setArms(next.arms);
              setDetail(next.detail);
              setPalette(next.palette);
            }}
          />
          <p className="text-xs text-muted-foreground">
            {form.value === "tail"
              ? "Attach the root to a hip or spine socket in your game. The base stays fixed."
              : mounted
                ? "Place the base on the surface. Emerge and Retract pass through it."
                : "Each arm bends independently. Swim also moves the body."}
          </p>
        </div>
        {form.arms > 1 && form.value !== "octopus" && (
          <div className="flex items-center gap-3">
            <span className="font-medium">Arms</span>
            <Slider
              aria-label="Arms"
              min={1}
              max={10}
              value={[arms]}
              onValueChange={(next) => setArms([next].flat()[0])}
            />
            <span className="tabular-nums">{arms}</span>
          </div>
        )}
        <Segments
          label="Surface"
          value={detail}
          onChange={setDetail}
          items={[
            { value: "cups", label: "Suckers" },
            { value: "barbs", label: "Barbs" },
            { value: "smooth", label: "Smooth" },
          ]}
        />
        <Segments
          label="Palette"
          value={palette}
          onChange={setPalette}
          items={[
            { value: "coral", label: "Coral" },
            { value: "abyss", label: "Abyss" },
            { value: "reef", label: "Reef" },
          ]}
        />
        <div className="flex items-center gap-3">
          <span className="font-medium">Stretch</span>
          <Slider
            aria-label="Stretch"
            min={1}
            max={1.8}
            step={0.05}
            value={[reach]}
            onValueChange={(next) => setReach([next].flat()[0])}
          />
          <span className="tabular-nums">{reach.toFixed(2)}×</span>
        </div>
        <label className="flex flex-col gap-1.5 font-medium">
          Longest side at rest (cm)
          <Input
            required
            type="number"
            min={10}
            max={10000}
            step="any"
            value={cm}
            onChange={(event) => setCm(event.target.value)}
          />
        </label>
        <PackField choice={choice} />
        <Button type="submit" size="lg" disabled={!choice.packs}>
          Generate and save
        </Button>
        {(choice.error || error) && (
          <p role="alert" className="wrap-anywhere text-destructive">
            {choice.error || error}
          </p>
        )}
      </fieldset>
    </form>
  );
}

export function TentacleJobs({
  form,
  visible,
  state,
  refresh,
  onOpen,
}: {
  form: Form;
  visible: boolean;
  state: MeshSnapshot;
  refresh: () => Promise<void>;
  onOpen: (asset: Asset) => void;
}) {
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const [roomOpen, setRoomOpen] = useState(false);
  const [snareOpen, setSnareOpen] = useState(false);
  const jobs = state.jobs.filter((job) => job.action === "tentacles");
  const { pack, path } =
    jobs.find((job) => job.recipe?.form === form.value && job.results.length)?.results[0] ?? {};
  const [preview, setPreview] = useState<Asset>();
  useEffect(() => {
    if (!pack || !path) return;
    let stale = false;
    loadAsset(pack, path).then(
      (asset) => {
        if (!stale) setPreview(asset);
      },
      (problem: Error) => {
        if (!stale) setError(problem.message);
      },
    );
    return () => {
      stale = true;
    };
  }, [pack, path]);
  const model =
    preview?.pack === pack &&
    preview?.path === path &&
    preview?.media.find((entry) => entry.role === "model");
  const failed = (problem: Error) => setError(problem.message);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">
          {form.label} · {model ? "Latest result" : "Example"}
        </h3>
        <div className="flex flex-wrap gap-2">
          <TendrilDialog onOpenChange={setAdding} />
          <Dialog open={snareOpen} onOpenChange={setSnareOpen}>
            <DialogTrigger render={<Button variant="outline" />}>Live snare</DialogTrigger>
            <AnchoredDialogContent className="sm:max-w-5xl">
              <DialogTitle>Live snare</DialogTitle>
              <Suspense fallback={<p>Loading the snare…</p>}>
                <SnareExample />
              </Suspense>
            </AnchoredDialogContent>
          </Dialog>
          <Dialog open={roomOpen} onOpenChange={setRoomOpen}>
            <DialogTrigger render={<Button variant="outline" />}>Target room</DialogTrigger>
            <AnchoredDialogContent className="sm:max-w-5xl">
              <DialogTitle>Target room</DialogTitle>
              <Suspense fallback={<p>Loading the room…</p>}>
                <TargetRoom />
              </Suspense>
            </AnchoredDialogContent>
          </Dialog>
        </div>
      </div>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {visible && !adding && !roomOpen && !snareOpen && !model && (
        <>
          <BuildPreview build={form.value} />
          <p className="text-sm text-muted-foreground">
            This example shows how the body moves. Generate to see your settings and play all the
            clips.
          </p>
        </>
      )}
      {visible && !adding && !roomOpen && !snareOpen && preview && model && (
        <div className="aspect-video overflow-hidden rounded-xl bg-muted">
          <Suspense>
            <TakeView
              mount={form.arms === 1 ? form.value : undefined}
              key={model.file}
              url={model.file}
              clips={Object.keys(generatedMesh(preview)?.clips ?? {})}
            />
          </Suspense>
        </div>
      )}
      {jobs.map((job) => {
        const [saved] = job.results;
        return (
          <div key={job.id} className="flex flex-col gap-2 rounded-xl border bg-card p-4 text-sm">
            <div className="flex items-center justify-between gap-3">
              <span>{job.prompt}</span>
              {saved && (
                <Button
                  variant="outline"
                  onClick={() => void loadAsset(saved.pack, saved.path).then(onOpen, failed)}
                >
                  Open creature
                </Button>
              )}
              {!job.endedAt && (
                <Button
                  variant="outline"
                  onClick={() => void stopMesh(job.id).then(refresh, failed)}
                >
                  Stop
                </Button>
              )}
            </div>
            {job.endedAt ? (
              <p className="wrap-anywhere text-muted-foreground">
                {job.error ?? saved?.path ?? job.progress}
              </p>
            ) : (
              <JobProgress job={job} state={state} />
            )}
          </div>
        );
      })}
    </>
  );
}
