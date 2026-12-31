import { ArrowLeft, Box, Check, ChevronRight, LoaderCircle, TriangleAlert } from "lucide-react";
import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { ViewerErrorBoundary } from "@/viewers/ViewerErrorBoundary";
import {
  type Asset,
  type Draft,
  type DraftStep,
  type DraftTake,
  type Glow,
  type Mark,
  type MeshQuality,
  type MeshSnapshot,
  type MetahumanOptions,
  type MetahumanPreview,
  type MetahumanPreviewView,
  type Pivot,
  type TouchMode,
  SHOWCASE,
  changeDraft,
  changePicture,
  animateMesh,
  changeSpots,
  fixMesh,
  createPart,
  deleteDraft,
  lookUrl,
  stepsOf,
  generatedMesh,
  loadAsset,
  loadLinks,
  metahumanPreviewUrl,
  pickTake,
  referenceUrl,
  previewMetahuman,
  runDraft,
  saveDraft,
  stopMesh,
  swapHead,
  paintMesh,
  refinishMesh,
  touchMesh,
  takeUrl,
  giveCutout,
} from "@/api";
import { BuildField, anyShape } from "@/BuildField";
import { HeadChoices } from "@/HeadChoices";
import { HeadsField } from "@/HeadsField";
import { partLabel } from "@/mixes";
import { CheckResult } from "@/CheckResult";
import { Button } from "@/components/ui/button";
import { DirectionProvenance } from "@/DirectionBar";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { elapsed } from "@/FetchActivity";
import { GlowField } from "@/GlowField";
import { FilterSelect } from "@/FilterSelect";
import { ImageModelsField } from "@/ImageModelsField";
import { LlmField, chosenLlm } from "@/LlmField";
import { isOnlineModel, startNote } from "@/loaded-model";
import { JobProgress } from "@/JobProgress";
import {
  draftState,
  draftTitle,
  nextWaiting,
  pickedTake,
  reachedStep,
  takeBefore,
  usualSeconds,
} from "@/mesh-jobs";
import { ModelField } from "@/ModelField";
import { PackField, usePackTarget } from "@/PackTarget";
import { PictureInput } from "@/PictureInput";
import { Segments } from "@/Segments";
import { ReplayPanel } from "@/showcase/ReplayPanel";
import { SizeField, realSize } from "@/SizeField";
import { TriangleField } from "@/TriangleField";
import { WeightField } from "@/WeightField";
import { LidField } from "@/LidField";
import { Skins } from "@/Skins";
import { IconButton } from "@/Tip";

const TakeView = lazy(() => import("@/viewers/TakeView"));
const names: Record<DraftStep, string> = {
  image: "Picture",
  cutout: "Cutout",
  mesh: "Mesh",
  finish: "Game mesh",
};
const onwards = {
  image: "Use this picture",
  cutout: "Build the mesh",
  mesh: "Make the game mesh",
};
const sameGlow = (asked: Glow | null | undefined, made: DraftTake["glow"]) =>
  asked && made
    ? asked.strength === made.strength &&
      (!asked.colors || asked.colors.toSorted().join() === made.colors.toSorted().join())
    : !asked && !made;
const uses: { value: Pivot; label: string; origin: string }[] = [
  { value: "stands", label: "Stands or is held", origin: "the middle of its base" },
  { value: "hangs", label: "Hangs", origin: "the middle of its top" },
  { value: "wall", label: "On a wall", origin: "the middle of its back" },
  { value: "door", label: "Door", origin: "the bottom of its left side, seen from the front" },
  { value: "lid", label: "Lid", origin: "the bottom of its back, where the hinges are" },
];
const details: Record<MeshQuality, string> = { draft: "Rough", standard: "Full" };
const metahumanViewLabels: [MetahumanPreviewView, string][] = [
  ["full_front", "Full front"],
  ["full_34", "Full 3/4"],
  ["head_front", "Head front"],
  ["head_34", "Head 3/4"],
];
const metahumanMotionLabels: [MetahumanPreviewView, string][] = [
  ["motion_0", "Stride 1"],
  ["motion_1", "Stride 2"],
  ["motion_2", "Stride 3"],
  ["motion_3", "Stride 4"],
];

/** One asset with its steps in a row: look at what a step made, pick or redo it, and go on. */
export function AssetPage({
  draft,
  state,
  refresh,
  visible,
  onClose,
  onOther,
  onOpen,
  onAddToProject,
  onUseAsItem,
}: {
  draft: Draft;
  state: MeshSnapshot;
  refresh: () => Promise<void>;
  /** The 3D view only draws while it can be seen. */
  visible: boolean;
  onClose: () => void;
  /** Opens another asset in place of this one. */
  onOther: (id: string) => void;
  onOpen: (asset: Asset) => void;
  onAddToProject: (asset: { pack: string; path: string }, label: string) => void;
  onUseAsItem: (asset: Asset) => void;
}) {
  const job = state.jobs.find((entry) => entry.draft === draft.id && !entry.endedAt);
  const working = job?.step && job.step !== "save" ? job.step : undefined;
  const [chosen, setChosen] = useState<DraftStep | null>(null);
  const [edits, setEdits] = useState({});
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [previewMode, setPreviewMode] = useState<"unreal" | "motion" | "garment" | null>(null);
  // The spots marked on a mesh, with the take they are on.
  const [marked, setMarked] = useState<{ take: string; marks: Mark[] } | null>(null);
  const [markSize, setMarkSize] = useState(4);
  const [spotMode, setSpotMode] = useState<SpotMode>("change");
  const isImage = draft.kind === "image";
  const meshKind = draft.kind === "image" ? "prop" : draft.kind;
  const lastStep = isImage ? "image" : "finish";
  const step = chosen ?? working ?? reachedStep(draft);
  const steps = stepsOf(draft);
  const { llm } = draft.settings;
  const form = { ...draft, ...draft.settings, ...edits };
  const change = (next: Partial<typeof form>) => setEdits((previous) => ({ ...previous, ...next }));
  const limits = state.triangleLimits[meshKind];
  const locked = sending || Boolean(job);
  const saved = draft.saved.find(({ take }) => take === draft.pick[lastStep]);
  // Saving is a job of its own, so what comes after waits until the pack has the asset.
  const addNext = useRef(false);
  useEffect(() => {
    if (!saved || !addNext.current) return;
    addNext.current = false;
    onAddToProject(saved, draftTitle(draft));
  }, [saved, draft, onAddToProject]);

  const act = async (work: () => Promise<unknown>) => {
    setError("");
    setSending(true);
    try {
      if (Object.keys(edits).length) await changeDraft(draft.id, edits);
      await work();
      setEdits({});
    } catch (problem) {
      setError((problem as Error).message);
    } finally {
      await refresh();
      setSending(false);
    }
  };
  const hasRough = (model: string) =>
    Boolean(state.models.mesh.find(({ id }) => id === model)?.rough);
  const run = (from?: DraftStep, auto?: boolean) => {
    setChosen(null);
    void act(() => runDraft(draft.id, from, auto));
  };
  const open = ({ pack, path }: { pack: string; path: string }, how: (asset: Asset) => void) =>
    void loadAsset(pack, path).then(how, (problem: Error) => setError(problem.message));
  const takes = draft.takes[step];
  const current = pickedTake(draft, step);
  // Takes made from an earlier pick aren't choices now; picking that one again brings them back.
  const marks = step === "mesh" && marked && marked.take === current?.id ? marked.marks : undefined;
  const before = steps[steps.indexOf(step) - 1];
  const choices = before ? takes.filter((take) => take.from === draft.pick[before]) : takes;
  const after = steps[steps.indexOf(step) + 1];
  const goesOn = current && after && !draft.pick[after];
  const checking = state.checking.includes(draft.id);
  const following = nextWaiting(draft, state);
  const before3d = current && takeBefore(draft, current);
  const labels = takeLabels(choices, step, state);
  // The game mesh on screen no longer matches the fields beside it.
  const outdated =
    !llm &&
    step === "finish" &&
    Boolean(current) &&
    (form.triangles !== current?.triangles ||
      (form.size ?? null) !== (current?.size ?? null) ||
      (form.underside ?? "") !== (current?.underside ?? "") ||
      (form.pivot ?? "stands") !== (current?.pivot ?? "stands") ||
      Boolean(form.match) !== Boolean(current?.match) ||
      Boolean(form.glassy) !== Boolean(current?.glassy) ||
      Boolean(form.opens) !== Boolean(current?.opens) ||
      form.opens?.seam !== current?.opens?.seam ||
      form.opens?.front !== current?.opens?.front ||
      form.build !== current?.build ||
      (form.weight ?? "auto") !== (current?.weight ?? "auto") ||
      (form.heads ?? 1) !== (current?.heads ?? 1) ||
      (draft.kind === "character" &&
        (form.assembly ?? "freeform") !== (current?.assembly ?? "freeform")) ||
      !sameGlow(form.glow, current?.glow));
  const seconds =
    step === "mesh"
      ? usualSeconds(state.drafts, "mesh", {
          model: form.meshModel,
          quality: draft.skinOf ? undefined : form.quality,
        })
      : undefined;

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-3">
        <IconButton label="Back to all assets" onClick={onClose}>
          <ArrowLeft />
        </IconButton>
        <div className="min-w-0 flex-1 pt-0.5">
          <h1 className="line-clamp-2 text-lg font-semibold text-balance">{draftTitle(draft)}</h1>
          <DirectionProvenance direction={draft.direction} />
        </div>
        {following && !deleting && (
          <Button variant="outline" onClick={() => onOther(following.id)}>
            Next waiting
          </Button>
        )}
        {job && !SHOWCASE ? (
          <Button
            variant="outline"
            disabled={job.state === "stopping"}
            onClick={() => void act(() => stopMesh(job.id))}
          >
            Stop
          </Button>
        ) : deleting ? (
          <div className="flex items-center gap-2 text-sm">
            <span>
              {draft.saved.length ? "Delete its steps? The pack keeps the mesh." : "Delete it?"}
            </span>
            <Button variant="outline" onClick={() => setDeleting(false)}>
              Keep
            </Button>
            <Button
              variant="destructive"
              onClick={() => void act(() => deleteDraft(draft.id).then(onClose))}
            >
              Delete
            </Button>
          </div>
        ) : (
          !SHOWCASE && (
            <Button variant="ghost" onClick={() => setDeleting(true)}>
              Delete
            </Button>
          )
        )}
      </header>

      {steps.length > 1 && (
        <nav aria-label="Steps" className="flex items-center gap-1 overflow-x-auto p-1">
          {steps.map((name, index) => {
            const take = pickedTake(draft, name);
            return (
              <div key={name} className="flex min-w-40 flex-1 items-center gap-1">
                {index > 0 && (
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                )}
                <button
                  type="button"
                  disabled={!take && working !== name}
                  aria-current={step === name ? "step" : undefined}
                  onClick={() => setChosen(name)}
                  className="group flex min-w-0 flex-1 items-center gap-3 rounded-xl p-2 text-left text-sm transition-colors outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 disabled:hover:bg-transparent aria-[current=step]:bg-accent"
                >
                  <span className="grid size-12 shrink-0 place-items-center overflow-hidden rounded-lg bg-muted group-aria-[current=step]:bg-background">
                    {working === name ? (
                      <LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden />
                    ) : take?.picture ? (
                      <img
                        src={takeUrl(draft.id, take.id, "picture")}
                        alt=""
                        className="size-full object-contain"
                      />
                    ) : (
                      take && <Box className="size-5" strokeWidth={1.5} aria-hidden />
                    )}
                  </span>
                  <span className="flex min-w-0 flex-col">
                    <span className="font-medium">{names[name]}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {working === name ? "Working" : take ? madeWith(take, state) : "Not made yet"}
                    </span>
                  </span>
                </button>
              </div>
            );
          })}
        </nav>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <section aria-label={names[step]} className="flex min-w-0 flex-col gap-3">
          {job && (current || job.look) && <JobProgress job={job} state={state} />}
          {step === "image" && choices.length > 1 ? (
            // Up to four fit the window together, so they can be compared side by side.
            <ul
              className={`grid gap-3 ${choices.length === 3 ? "sm:grid-cols-3" : "grid-cols-2"} ${choices.length > 3 ? "max-w-[calc(100vh-14rem)]" : ""}`}
            >
              {choices.map((take, index) => (
                <li key={take.id}>
                  <TakeButton
                    draft={draft}
                    take={take}
                    name={`Picture ${index + 1}`}
                    label={
                      take.review?.ok === false ? `Rejected: ${take.review.reason}` : labels[index]
                    }
                    disabled={locked}
                    onPick={() => void act(() => pickTake(draft.id, step, take.id))}
                    picked={take.id === current?.id}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <>
              {step === "finish" && current?.metahuman && (
                <div className="flex items-center justify-between gap-3">
                  <Segments
                    label="Preview"
                    items={[
                      { value: "unreal" as const, label: "Unreal MetaHuman" },
                      ...(metahumanMotionLabels.some(([v]) => current.metahuman?.views[v])
                        ? [{ value: "motion" as const, label: "Walk motion" }]
                        : []),
                      { value: "garment" as const, label: "Garment 3D" },
                    ]}
                    value={
                      previewMode === "motion" &&
                      !metahumanMotionLabels.some(([v]) => current.metahuman?.views[v])
                        ? "unreal"
                        : (previewMode ?? "unreal")
                    }
                    onChange={(next) => setPreviewMode(next)}
                  />
                  <span className="truncate text-xs text-muted-foreground">
                    {[current.metahuman.preset, current.metahuman.hairColor]
                      .filter(Boolean)
                      .join(" / ")}
                  </span>
                </div>
              )}
              {step === "finish" &&
              current?.metahuman &&
              (previewMode ?? "unreal") !== "garment" ? (
                <ul className="grid gap-3 sm:grid-cols-2">
                  {(previewMode === "motion" &&
                  metahumanMotionLabels.some(([v]) => current.metahuman?.views[v])
                    ? metahumanMotionLabels
                    : metahumanViewLabels
                  )
                    .filter(([view]) => current.metahuman?.views[view])
                    .map(([view, label]) => (
                      <li key={view} className="flex flex-col gap-1.5">
                        <div className="relative aspect-square w-full overflow-hidden rounded-xl bg-muted">
                          <img
                            src={metahumanPreviewUrl(
                              draft.id,
                              current.id,
                              view,
                              current.metahuman?.updatedAt,
                            )}
                            alt={label}
                            className="size-full object-contain"
                          />
                        </div>
                        <span className="text-xs text-muted-foreground">{label}</span>
                      </li>
                    ))}
                </ul>
              ) : (
                <div className="relative grid aspect-square max-h-[70vh] w-full place-items-center overflow-hidden rounded-xl bg-muted">
                  {job?.look ? (
                    <img
                      src={lookUrl(draft.id, job.look)}
                      alt="What the language model saw last"
                      className="absolute inset-0 size-full object-contain"
                    />
                  ) : current?.scene ? (
                    visible && (
                      <ViewerErrorBoundary resetKey={current.id} label="Could not load 3D mesh">
                        <Suspense fallback={<LoaderCircle className="motion-safe:animate-spin" />}>
                          <TakeView
                            key={current.id}
                            url={takeUrl(draft.id, current.id, "scene")}
                            before={before3d && takeUrl(draft.id, before3d.id, "scene")}
                            clips={current.clips}
                            marking={
                              marks && !locked
                                ? {
                                    marks,
                                    radius: markSize / 100,
                                    room: spotMode === "change",
                                    onMark: (mark) =>
                                      setMarked({ take: current.id, marks: [...marks, mark] }),
                                  }
                                : undefined
                            }
                          />
                        </Suspense>
                      </ViewerErrorBoundary>
                    )
                  ) : current ? (
                    <div className="absolute inset-0 flex">
                      {(["picture", "back", "side"] as const)
                        .filter((side) => current[side])
                        .map((side) => (
                          <img
                            key={side}
                            src={takeUrl(draft.id, current.id, side)}
                            alt={
                              { picture: names[step], back: "Back", side: "The changed side" }[side]
                            }
                            className="size-full min-w-0 flex-1 object-contain"
                          />
                        ))}
                    </div>
                  ) : job ? (
                    <JobProgress job={job} state={state} />
                  ) : (
                    <p className="text-sm text-muted-foreground">Nothing made yet</p>
                  )}
                </div>
              )}
              {choices.length > 1 && (
                <ul className="flex flex-wrap gap-2">
                  {choices.map((take, index) => (
                    <li key={take.id}>
                      <Button
                        variant={take.id === current?.id ? "secondary" : "outline"}
                        aria-pressed={take.id === current?.id}
                        disabled={locked}
                        onClick={() => void act(() => pickTake(draft.id, step, take.id))}
                      >
                        {labels[index]}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
              {step === "mesh" && current && (
                <HeadChoices
                  draft={draft}
                  current={current}
                  disabled={locked}
                  onChoose={(head) => void act(() => swapHead(draft.id, head))}
                />
              )}
            </>
          )}
        </section>

        {SHOWCASE ? (
          <ReplayPanel
            draft={draft}
            step={step}
            state={state}
            locked={locked}
            onPick={(take) => void act(() => pickTake(draft.id, "image", take))}
            onRun={() => run()}
            onOpen={(asset) => open(asset, onOpen)}
          />
        ) : (
          <aside className="flex min-w-0 flex-col gap-4">
            {((!job && draft.error) ||
              checking ||
              current?.review ||
              current?.warnings?.length ||
              (step === lastStep && current) ||
              goesOn) && (
              <div className="flex flex-col gap-4 rounded-xl border bg-card p-4">
                {!job && draft.error && (
                  <p role="alert" className="line-clamp-6 wrap-anywhere text-sm text-destructive">
                    {draft.error.message}
                  </p>
                )}
                {checking && (
                  <p
                    role="status"
                    className="flex items-center gap-2 text-sm text-muted-foreground"
                  >
                    <LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden />
                    Checking it against the description
                  </p>
                )}
                {current?.review && <CheckResult review={current.review} />}
                {current?.warnings?.map((warning) => (
                  <p key={warning} className="flex gap-2 text-sm">
                    <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
                    {warning}
                  </p>
                ))}
                {!llm &&
                  !current?.animated &&
                  step === "finish" &&
                  current?.review?.ok === false && (
                    <div className="flex flex-col gap-2">
                      <Button size="lg" disabled={locked} onClick={() => run("mesh")}>
                        Build another mesh
                      </Button>
                      <p className="text-xs text-muted-foreground">
                        From the same picture. If that is wrong, go back to Picture and draw
                        another.
                      </p>
                    </div>
                  )}
                {step === lastStep && current && !saved && (
                  <SaveToPack
                    pack={draft.skinOf?.pack}
                    disabled={locked || outdated}
                    onSave={(target, add) => {
                      addNext.current = add;
                      void act(async () => saveDraft(draft.id, await target()));
                    }}
                  />
                )}
                {step === lastStep && saved && (
                  <div className="flex flex-col gap-2">
                    <Button size="lg" onClick={() => onAddToProject(saved, draftTitle(draft))}>
                      Add to project
                    </Button>
                    <Button size="lg" variant="outline" onClick={() => open(saved, onUseAsItem)}>
                      Use as item
                    </Button>
                    <Button size="lg" variant="outline" onClick={() => open(saved, onOpen)}>
                      Open in Browse
                    </Button>
                  </div>
                )}
                {step !== "finish" && step !== lastStep && goesOn && (
                  <div className="flex flex-col gap-2">
                    <Button size="lg" disabled={locked} onClick={() => run(after)}>
                      {draft.skinOf && step === "cutout" ? "Paint the mesh" : onwards[step]}
                    </Button>
                    {step !== "mesh" && (
                      <Button variant="ghost" disabled={locked} onClick={() => run(after, true)}>
                        Go on without stopping
                      </Button>
                    )}
                  </div>
                )}
              </div>
            )}

            {!llm && step === "finish" && saved && (
              <SavedSkins
                key={saved.path}
                {...saved}
                onOpen={onOpen}
                onCreated={(skin) => void refresh().then(() => onOther(skin.id))}
              />
            )}
            {!llm && !draft.skinOf && (step === "mesh" || step === "finish") && draft.pick.mesh && (
              <div className="flex flex-col gap-2 rounded-xl border bg-card p-4">
                <Button
                  variant="outline"
                  disabled={locked}
                  onClick={() => void act(() => paintMesh(draft.id).then(() => setChosen(null)))}
                >
                  Paint it again
                </Button>
                <p className="text-xs text-muted-foreground">
                  Gives the same shape new colors, when they came out patchy. The result is another
                  take on the Mesh step, so this one stays.
                </p>
              </div>
            )}
            {step === "finish" && draft.pick.mesh && current && !current.animated && !SHOWCASE && (
              <div className="flex flex-col gap-2 rounded-xl border bg-card p-4">
                <Button
                  variant="outline"
                  disabled={locked}
                  onClick={() => void act(() => refinishMesh(draft.id))}
                >
                  Finish it again
                </Button>
                <p className="text-xs text-muted-foreground">
                  Makes this game mesh again from the same mesh, for one made before an update of
                  Supplydrop. The result is another version, so this one stays.
                </p>
              </div>
            )}
            {step === "finish" && draft.pick.mesh && (
              <div className="flex flex-col gap-2 rounded-xl border bg-card p-4">
                <Button
                  variant="outline"
                  disabled={locked}
                  onClick={() => {
                    setMarked({ take: draft.pick.mesh!, marks: [] });
                    setChosen("mesh");
                  }}
                >
                  Mark a spot
                </Button>
                <p className="text-xs text-muted-foreground">
                  Changes, removes or smooths only that: another lock on a chest, a lump, a torn
                  tip. Everything else stays as it is.
                </p>
              </div>
            )}
            {step === "finish" && current && !SHOWCASE && (
              <FixForm
                key={current.id}
                picture={llm ? undefined : takeUrl(draft.id, draft.pick.image!, "picture")}
                animates={
                  Boolean(llm) ||
                  (draft.kind === "creature" &&
                    Boolean(state.models.llm?.some(({ installed }) => installed)))
                }
                state={state}
                checked={Boolean(form.check) && !draft.skinOf}
                disabled={locked}
                onFix={(text, where, animator) =>
                  void act(() =>
                    where === "picture"
                      ? changePicture(draft.id, text, true)
                      : where === "clips"
                        ? animateMesh(draft.id, text, animator)
                        : fixMesh(draft.id, text),
                  )
                }
              />
            )}
            {step === "mesh" && current && (
              <TouchUp
                marks={marks}
                size={markSize}
                mode={spotMode}
                disabled={locked}
                onSize={setMarkSize}
                onMode={setSpotMode}
                onMarks={(next) => setMarked(next && { take: current.id, marks: next })}
                onSend={(change) =>
                  void act(async () => {
                    await (spotMode === "change"
                      ? changeSpots(draft.id, change, marks!)
                      : touchMesh(draft.id, spotMode, marks!));
                    setChosen(null);
                  })
                }
              />
            )}
            {step === "image" && current && (
              <PictureRequest
                key={current.id}
                label="Change this picture"
                example={isImage ? "Make the ink darker" : "Make the lid flatter"}
                action="Change"
                disabled={locked}
                onSend={(text) => void act(() => changePicture(draft.id, text))}
              />
            )}
            {step === "image" && current && draft.kind === "prop" && !draft.skinOf && (
              <PictureRequest
                label="Make a part its own asset"
                example="The lid"
                action="Make the part"
                disabled={locked}
                onSend={(text) =>
                  void act(async () => {
                    const { draft: part } = await createPart(draft.id, text);
                    await refresh();
                    onOther(part.id);
                  })
                }
              />
            )}
            <fieldset
              disabled={locked}
              className="flex min-w-0 flex-col gap-5 rounded-xl border bg-card p-4"
            >
              {llm && (
                <>
                  {draft.reference && (
                    <div className="flex items-center gap-3 text-sm text-muted-foreground">
                      <img
                        src={referenceUrl(draft.id)}
                        alt="Your reference"
                        className="size-16 rounded-lg bg-muted object-contain"
                      />
                      <p>Built with your reference</p>
                    </div>
                  )}
                  <label className="flex flex-col gap-1.5 text-sm">
                    <span className="font-medium">Description</span>
                    <Textarea
                      rows={4}
                      maxLength={2000}
                      value={form.prompt}
                      onChange={(event) => change({ prompt: event.target.value })}
                    />
                  </label>
                  <LlmField
                    kind={meshKind}
                    value={form.llm!}
                    drafts={state.drafts}
                    onChange={(next) => change({ llm: next })}
                  />
                  <TriangleField
                    limits={limits}
                    value={form.triangles}
                    onChange={(triangles) => change({ triangles })}
                  />
                  <SizeField
                    kind={meshKind}
                    value={form.size}
                    made={current?.sizeCm}
                    estimatedBy={[]}
                    empty={realSize}
                    onChange={(size) => change({ size })}
                  />
                  <Button variant="outline" onClick={() => run("finish")}>
                    {current ? "Build another from scratch" : "Build it"}
                  </Button>
                  {current?.seconds !== undefined && (
                    <p className="text-xs text-muted-foreground tabular-nums">
                      This one took {elapsed(0, current.seconds * 1000)}
                      {current.usd !== undefined &&
                        ` and as much of your plan as $${current.usd.toFixed(2)} at API prices`}
                      .
                    </p>
                  )}
                </>
              )}
              {step === "image" && (
                <>
                  <label className="flex flex-col gap-1.5 text-sm">
                    <span className="font-medium">{draft.skinOf ? "Look" : "Description"}</span>
                    <Textarea
                      rows={4}
                      maxLength={2000}
                      value={form.prompt}
                      onChange={(event) => change({ prompt: event.target.value })}
                    />
                  </label>
                  {draft.skinOf ? (
                    <p className="text-xs text-muted-foreground">
                      The shape stays. Only colors and materials change.
                    </p>
                  ) : (
                    <>
                      <label className="flex flex-col gap-1.5 text-sm">
                        <span className="font-medium">Art style (optional)</span>
                        <Input
                          maxLength={500}
                          value={form.style}
                          placeholder="Hand-painted, chunky shapes, muted colors"
                          onChange={(event) => change({ style: event.target.value })}
                        />
                      </label>
                      {draft.reference && (
                        <div className="flex items-center gap-3 text-sm">
                          <img
                            src={referenceUrl(draft.id)}
                            alt=""
                            className="size-16 rounded-lg bg-muted object-contain"
                          />
                          <p>Drawn with your reference</p>
                        </div>
                      )}
                      <ImageModelsField
                        label="Draw with"
                        models={state.models.image.filter(
                          (model) => !draft.reference || isOnlineModel(model),
                        )}
                        value={form.imageModel}
                        extra={(form.imageModels ?? []).filter((id) => id !== form.imageModel)}
                        onChange={(imageModel) => {
                          const extra = (form.imageModels ?? []).filter(
                            (id) => id !== form.imageModel && id !== imageModel,
                          );
                          change({
                            imageModel,
                            imageModels: extra.length ? [imageModel, ...extra] : [imageModel],
                            takes: extra.length
                              ? 1
                              : state.models.image.find(({ id }) => id === imageModel)?.takes,
                          });
                        }}
                        onExtra={(extra) =>
                          change({
                            imageModels: [form.imageModel, ...extra],
                            takes: extra.length
                              ? 1
                              : state.models.image.find(({ id }) => id === form.imageModel)?.takes,
                          })
                        }
                      />
                      {isImage && (
                        <Segments
                          label="Shape"
                          items={[
                            { value: "square", label: "Square" },
                            { value: "portrait", label: "Portrait" },
                            { value: "landscape", label: "Landscape" },
                          ]}
                          value={form.aspect ?? "square"}
                          onChange={(aspect) => change({ aspect })}
                        />
                      )}
                      {!isImage &&
                        state.models.mesh.find(({ id }) => id === form.meshModel)?.back && (
                          <div className="flex flex-col gap-1.5 text-sm">
                            <label className="flex items-center justify-between gap-2">
                              <span className="font-medium">Draw the back too</span>
                              <Switch
                                checked={Boolean(form.back)}
                                onCheckedChange={(back) => change({ back })}
                              />
                            </label>
                            <p className="text-xs text-muted-foreground">
                              Otherwise the mesh model makes up the back.
                            </p>
                          </div>
                        )}
                    </>
                  )}
                  <div className="flex items-center gap-2">
                    <FilterSelect
                      label="How many pictures"
                      value={String(form.takes)}
                      onChange={(count) => change({ takes: Number(count) })}
                      items={(() => {
                        const selected = form.imageModels?.length
                          ? form.imageModels
                          : [form.imageModel];
                        const most = Math.min(
                          ...selected.map(
                            (id) => state.models.image.find((model) => model.id === id)?.most ?? 1,
                          ),
                        );
                        const suffix = selected.length > 1 ? " each" : "";
                        return Array.from({ length: most }, (_, i) => ({
                          value: String(i + 1),
                          label: i ? `${i + 1} pictures${suffix}` : `1 picture${suffix}`,
                        }));
                      })()}
                    />
                    <Button variant="outline" onClick={() => run("image")}>
                      {takes.length ? "Draw more" : "Draw"}
                    </Button>
                  </div>
                </>
              )}
              {step === "cutout" && (
                <p className="text-sm text-muted-foreground">
                  {draft.skinOf
                    ? "The outline is the original's, so the colors land in the right place."
                    : "Only this part becomes a mesh. If a piece is missing, use another picture or cut it out yourself."}
                </p>
              )}
              {step === "cutout" && !draft.skinOf && (
                <PictureInput
                  onChoose={({ data }) => void act(() => giveCutout(draft.id, data))}
                  onError={setError}
                >
                  Use my own cutout
                </PictureInput>
              )}
              {step === "mesh" && (
                <>
                  {draft.skinOf ? (
                    <p className="text-sm text-muted-foreground">
                      Sides the picture doesn't show are made up, and come out differently each
                      time.
                    </p>
                  ) : (
                    <>
                      <ModelField
                        label="Build with"
                        models={state.models.mesh}
                        value={form.meshModel}
                        note={startNote(state, form.meshModel)}
                        onChange={(meshModel) =>
                          change({
                            meshModel,
                            ...(!hasRough(meshModel) && { quality: "standard" }),
                          })
                        }
                      />
                      <Segments
                        label="Detail"
                        items={[
                          {
                            value: "draft",
                            label: details.draft,
                            disabled: !hasRough(form.meshModel),
                          },
                          { value: "standard", label: details.standard },
                        ]}
                        value={form.quality}
                        onChange={(quality) => change({ quality })}
                      />
                    </>
                  )}
                  <Button variant="outline" onClick={() => run("mesh")}>
                    {draft.skinOf ? "Paint another take" : "Build another take"}
                    {seconds !== undefined && (
                      <span className="font-normal text-muted-foreground">
                        about {elapsed(0, seconds * 1000)}
                      </span>
                    )}
                  </Button>
                </>
              )}
              {!llm && step === "finish" && (
                <>
                  <TriangleField
                    limits={limits}
                    value={form.triangles}
                    onChange={(triangles) => change({ triangles })}
                  />
                  {draft.kind === "character" && (
                    <Segments
                      label="Human assembly"
                      items={[
                        { value: "freeform", label: "Freeform" },
                        { value: "metahuman-garment", label: "MH Garment" },
                      ]}
                      value={
                        form.assembly === "metahuman-garment" ? "metahuman-garment" : "freeform"
                      }
                      onChange={(assembly) => change({ assembly })}
                    />
                  )}
                  {draft.kind === "creature" && form.build && (
                    <BuildField
                      builds={Object.keys(state.creatureBuilds).filter(
                        (build) =>
                          state.creatureBuilds[build] === state.creatureBuilds[form.build!],
                      )}
                      value={form.build}
                      onChange={(build) => change({ build })}
                    />
                  )}
                  {form.build && anyShape[form.build] && (
                    <WeightField
                      value={form.weight}
                      weighs={current?.weighs}
                      onChange={(weight) => change({ weight })}
                    />
                  )}
                  {form.parts && form.parts.length > 0 && (
                    <span className="text-sm text-muted-foreground">
                      With {form.parts.map((part) => partLabel(part).toLowerCase()).join(" and ")}{" "}
                      from other animals
                    </span>
                  )}
                  {form.build && !state.oneHeaded.includes(state.creatureBuilds[form.build]) && (
                    <HeadsField
                      counts={state.headCounts}
                      value={form.heads ?? 1}
                      onChange={(heads) => change({ heads })}
                    />
                  )}
                  {(draft.kind !== "character" || form.assembly !== "metahuman-garment") && (
                    <SizeField
                      kind={meshKind}
                      value={form.size}
                      made={current?.sizeCm}
                      estimatedBy={state.checkedBy}
                      onChange={(size) => change({ size })}
                    />
                  )}
                  {draft.kind === "prop" && (
                    <div className="flex flex-col gap-1.5 text-sm">
                      <span className="font-medium">Used as</span>
                      <FilterSelect
                        label="Used as"
                        items={uses}
                        value={form.pivot ?? "stands"}
                        onChange={(pivot) => change({ pivot: pivot as Pivot })}
                      />
                      <span className="text-xs text-muted-foreground">
                        Its origin is{" "}
                        {uses.find(({ value }) => value === (form.pivot ?? "stands"))?.origin}.
                      </span>
                    </div>
                  )}
                  {draft.kind === "prop" && (form.pivot ?? "stands") === "stands" && (
                    <LidField
                      value={form.opens}
                      made={current?.lid}
                      onChange={(opens) => change({ opens })}
                    />
                  )}
                  <details className="text-sm">
                    <summary className="cursor-pointer font-medium">
                      Fix the look
                      {lookFixes(form).length > 0 && (
                        <span className="font-normal text-muted-foreground">
                          {" "}
                          · {lookFixes(form).join(", ")}
                        </span>
                      )}
                    </summary>
                    <div className="mt-3 flex flex-col gap-4">
                      {draft.kind === "prop" && (
                        <label className="flex flex-col gap-1.5 text-sm">
                          <span className="font-medium">Underside</span>
                          <Input
                            maxLength={300}
                            placeholder="Plain weathered planks"
                            value={form.underside ?? ""}
                            onChange={(event) => change({ underside: event.target.value })}
                          />
                          <span className="text-xs text-muted-foreground">
                            The picture doesn't show it. Describe it to have it painted, or leave it
                            empty.
                          </span>
                        </label>
                      )}
                      <div className="flex flex-col gap-1.5 text-sm">
                        <label className="flex items-center justify-between gap-2">
                          <span className="font-medium">Colors of the picture</span>
                          <Switch
                            checked={Boolean(form.match)}
                            onCheckedChange={(match) => change({ match })}
                          />
                        </label>
                        <p className="text-xs text-muted-foreground">
                          Mesh models drift to darker and other colors. This corrects them.
                        </p>
                      </div>
                      {draft.kind === "prop" && (
                        <div className="flex flex-col gap-1.5 text-sm">
                          <label className="flex items-center justify-between gap-2">
                            <span className="font-medium">Glass instead of metal</span>
                            <Switch
                              checked={Boolean(form.glassy)}
                              onCheckedChange={(glassy) => change({ glassy })}
                            />
                          </label>
                          <p className="text-xs text-muted-foreground">
                            For bottles and potions that look like metal. Real metal parts turn to
                            glass too.
                          </p>
                        </div>
                      )}
                      <GlowField
                        value={form.glow}
                        made={current}
                        onChange={(glow) => change({ glow })}
                      />
                    </div>
                  </details>
                  <div className="flex flex-col gap-2">
                    <Button
                      variant={outdated ? "default" : "outline"}
                      disabled={!outdated}
                      onClick={() => run("finish")}
                    >
                      Remake the game mesh
                    </Button>
                    <p className="text-xs text-muted-foreground">
                      {outdated
                        ? `Uses the full mesh you already have, so it takes ${draft.kind === "creature" ? "a minute or two" : "under a minute"}.`
                        : "Change something above first. A wrong shape needs another mesh instead."}
                    </p>
                  </div>
                </>
              )}
            </fieldset>
            {step === "finish" &&
              draft.kind === "character" &&
              current?.assembly === "metahuman-garment" &&
              state.metahuman && (
                <MetahumanPreviewPanel
                  key={current.id}
                  options={state.metahuman}
                  current={current.metahuman}
                  disabled={locked || outdated}
                  onRender={(input) => {
                    setPreviewMode("unreal");
                    void act(() => previewMetahuman(draft.id, input));
                  }}
                />
              )}
            {error && (
              <p role="alert" className="wrap-anywhere text-sm text-destructive">
                {error}
              </p>
            )}
            {draftState(draft, state.jobs) === "saved" && (
              <p className="text-sm text-muted-foreground">
                Saved. Change any step to save another version.
              </p>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}

/** What is changed about how a game mesh looks, for when its settings are folded away. */
const lookFixes = ({ underside, match, glassy, glow }: Draft["settings"]) =>
  [underside && "underside", !match && "own colors", glassy && "glass", glow && "glow"].filter(
    (fix) => typeof fix === "string",
  );

function PictureRequest({
  label,
  example,
  action,
  disabled,
  onSend,
}: {
  label: string;
  example: string;
  action: string;
  disabled: boolean;
  onSend: (text: string) => void;
}) {
  const [text, setText] = useState("");
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSend(text);
      }}
    >
      <fieldset
        disabled={disabled}
        className="flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4"
      >
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium">{label}</span>
          <Textarea
            required
            rows={2}
            maxLength={500}
            value={text}
            placeholder={example}
            onChange={(event) => setText(event.target.value)}
          />
        </label>
        <Button type="submit" variant="outline" disabled={!text.trim()}>
          {action}
        </Button>
      </fieldset>
    </form>
  );
}

type FixPlace = "mesh" | "picture" | "clips";

/** Says what is wrong with a game mesh, and where: a fault that is in its picture comes back with every mesh. */
function FixForm({
  picture,
  animates,
  state,
  checked,
  disabled,
  onFix,
}: {
  /** None when a language model built it, which changes its code instead. */
  picture?: string;
  /** Whether a language model can change only its animations. */
  animates: boolean;
  state: MeshSnapshot;
  checked: boolean;
  disabled: boolean;
  /** animator is the language model for the animations of what it didn't build itself. */
  onFix: (text: string, where: FixPlace, animator?: string) => void;
}) {
  const [text, setText] = useState("");
  const [where, setWhere] = useState<FixPlace>("mesh");
  const [llm, setLlm] = useState(() => chosenLlm("creature", state.plannedBy));
  const clips = where === "clips";
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onFix(text, where, picture && clips ? llm : undefined);
      }}
    >
      <fieldset
        disabled={disabled}
        className="flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4"
      >
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium">{animates ? "Change something" : "Fix something"}</span>
          <Textarea
            required
            rows={2}
            maxLength={500}
            value={text}
            placeholder={
              clips
                ? "Add a death where it rolls onto its back"
                : "The tail should end in a dark tuft"
            }
            onChange={(event) => setText(event.target.value)}
          />
        </label>
        {animates && (
          <Segments
            label="What may change"
            items={[
              { value: "mesh", label: picture ? "Its shape and colors" : "Everything" },
              { value: "clips", label: "Only animations" },
            ]}
            value={clips ? "clips" : "mesh"}
            onChange={setWhere}
          />
        )}
        {picture && clips && (
          <LlmField kind="creature" value={llm} drafts={state.drafts} clips onChange={setLlm} />
        )}
        {picture && !clips && (
          <>
            <img
              src={picture}
              alt="The picture it was built from"
              className="max-h-48 w-full rounded-lg bg-muted object-contain"
            />
            <Segments
              label="Is this picture right?"
              items={[
                { value: "mesh", label: "Yes" },
                { value: "picture", label: "No" },
              ]}
              value={where}
              onChange={setWhere}
            />
          </>
        )}
        <Button type="submit" variant="outline" disabled={!text.trim()}>
          {!picture || clips
            ? "Change it"
            : where === "mesh"
              ? "Build another mesh"
              : "Change it and build again"}
        </Button>
        <p className="text-xs text-muted-foreground">
          {clips
            ? "Adds or changes animations. Its shape, colors and skeleton stay exactly the same."
            : !picture
              ? "The language model changes this in its code."
              : where === "picture"
                ? "Changes only this in the picture, then builds a new mesh from it."
                : checked
                  ? "Builds a new mesh from this picture and checks that this is right."
                  : "Builds a new mesh from this picture. Nothing checks it, so look for yourself."}{" "}
          The mesh you have stays.
        </p>
      </fieldset>
    </form>
  );
}

type SpotMode = "change" | TouchMode;
const spotActions: Record<SpotMode, { action: string; hint: string }> = {
  change: {
    action: "Change it",
    hint: "Draws it into the picture, then rebuilds only what is inside the red balls and what it drew a little past them. For something that goes around, mark every side.",
  },
  remove: {
    action: "Remove it",
    hint: "Cuts out what is red and closes the hole. What it cuts loose goes too, so for a whole part, mark only where it is attached.",
  },
  smooth: { action: "Smooth it", hint: "Flattens bumps smaller than the mark." },
};

/** Marks spots on the mesh beside it, to change, remove or smooth only those. */
function TouchUp({
  marks,
  size,
  mode,
  disabled,
  onSize,
  onMode,
  onMarks,
  onSend,
}: {
  /** Undefined until the user wants to mark something. */
  marks?: Mark[];
  size: number;
  mode: SpotMode;
  disabled: boolean;
  onSize: (size: number) => void;
  onMode: (mode: SpotMode) => void;
  onMarks: (marks: Mark[] | null) => void;
  onSend: (change: string) => void;
}) {
  const [text, setText] = useState("");
  if (!marks)
    return (
      <div className="flex flex-col gap-2 rounded-xl border bg-card p-4">
        <Button variant="outline" disabled={disabled} onClick={() => onMarks([])}>
          Mark a spot
        </Button>
      </div>
    );
  return (
    <fieldset
      disabled={disabled}
      className="flex min-w-0 flex-col gap-4 rounded-xl border bg-card p-4"
    >
      <p className="text-sm">Click the spot on the mesh. Drag to turn it, scroll to zoom.</p>
      <div className="flex items-center gap-3 text-sm">
        <span id="mark-size-label" className="font-medium">
          Size
        </span>
        <Slider
          aria-labelledby="mark-size-label"
          className="flex-1"
          min={1}
          max={30}
          step={0.5}
          value={[size]}
          onValueChange={(next) => onSize([next].flat()[0])}
        />
      </div>
      <Segments
        label="What to do with it"
        items={[
          { value: "change", label: "Change" },
          { value: "remove", label: "Remove" },
          { value: "smooth", label: "Smooth" },
        ]}
        value={mode}
        onChange={onMode}
      />
      {mode === "change" && (
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium">What should be there</span>
          <Textarea
            rows={2}
            maxLength={500}
            value={text}
            placeholder="A heavy iron ring instead of the hook"
            onChange={(event) => setText(event.target.value)}
          />
        </label>
      )}
      <p className="text-xs text-muted-foreground">{spotActions[mode].hint}</p>
      <div className="flex gap-2">
        <Button
          className="flex-1"
          disabled={!marks.length || (mode === "change" && !text.trim())}
          onClick={() => onSend(text)}
        >
          {spotActions[mode].action}
        </Button>
        <Button
          variant="outline"
          disabled={!marks.length}
          onClick={() => onMarks(marks.slice(0, -1))}
        >
          Undo
        </Button>
        <Button variant="ghost" onClick={() => onMarks(null)}>
          Cancel
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        The result is another take, so this one stays.
      </p>
    </fieldset>
  );
}

function MetahumanPreviewPanel({
  options,
  current,
  disabled,
  onRender,
}: {
  options: MetahumanOptions;
  current?: MetahumanPreview;
  disabled: boolean;
  onRender: (input: {
    preset: string;
    hair?: string;
    hairColor?: string;
    motion?: boolean;
  }) => void;
}) {
  const [preset, setPreset] = useState(
    current?.preset ??
      (options.presets.includes("Celeste") ? "Celeste" : (options.presets[0] ?? "Celeste")),
  );
  const [hair, setHair] = useState(current?.hair ?? "");
  const [hairColor, setHairColor] = useState(current?.hairColor ?? "");
  const [motion, setMotion] = useState(Boolean(current?.motion));

  return (
    <fieldset
      disabled={disabled}
      className="flex min-w-0 flex-col gap-4 rounded-xl border bg-card p-4"
    >
      <div className="flex flex-col gap-1">
        <span className="text-sm font-medium">Unreal MetaHuman preview</span>
        <span className="text-xs text-muted-foreground">
          Assemble this garment on a UE 5.9 MetaHuman preset and render 4 views.
        </span>
      </div>
      <label className="flex flex-col gap-1.5 text-sm">
        <span className="font-medium">Preset</span>
        <FilterSelect
          label="MetaHuman preset"
          value={preset}
          onChange={setPreset}
          items={options.presets.map((name) => ({ value: name, label: name }))}
        />
      </label>
      <label className="flex flex-col gap-1.5 text-sm">
        <span className="font-medium">Hairstyle</span>
        <FilterSelect
          label="Hairstyle"
          value={hair}
          onChange={setHair}
          items={[
            { value: "", label: "Preset default" },
            ...options.hairs.map((item) => ({ value: item.id, label: item.label })),
          ]}
        />
      </label>
      <label className="flex flex-col gap-1.5 text-sm">
        <span className="font-medium">Hair color</span>
        <FilterSelect
          label="Hair color"
          value={hairColor}
          onChange={setHairColor}
          items={[
            { value: "", label: "Preset default" },
            ...options.hairColors.map((color) => ({
              value: color,
              label: color[0].toUpperCase() + color.slice(1),
            })),
          ]}
        />
      </label>
      {options.hasMotionClip && (
        <div className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium">Motion check</span>
          <Segments
            label="Motion check"
            items={[
              { value: "static" as const, label: "A-pose only" },
              { value: "walk" as const, label: "A-pose + Walk" },
            ]}
            value={motion ? "walk" : "static"}
            onChange={(value) => setMotion(value === "walk")}
          />
        </div>
      )}
      <Button
        variant="outline"
        onClick={() =>
          onRender({
            preset,
            ...(hair && { hair }),
            ...(hairColor && { hairColor }),
            ...(options.hasMotionClip && motion && { motion: true }),
          })
        }
      >
        {current ? "Re-render in Unreal" : "Render in Unreal"}
      </Button>
    </fieldset>
  );
}

/** The looks of a saved mesh, as its details in Browse show them. */
function SavedSkins({
  pack,
  path,
  onOpen,
  onCreated,
}: {
  pack: string;
  path: string;
  onOpen: (asset: Asset) => void;
  onCreated: (draft: Draft) => void;
}) {
  const [shown, setShown] = useState<{ asset: Asset; skins: Asset[] } | null>(null);
  useEffect(() => {
    let current = true;
    void loadAsset(pack, path)
      .then(async (asset) => {
        const { skins } = await loadLinks(asset);
        if (current) setShown({ asset, skins });
      })
      // The mesh may have been deleted from its pack since.
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [pack, path]);
  if (!shown || !generatedMesh(shown.asset)?.master) return null;
  return (
    <Skins {...shown} onOpen={onOpen} onCreated={onCreated} className="rounded-xl bg-card p-4" />
  );
}

function SaveToPack({
  pack,
  disabled,
  onSave,
}: {
  pack?: string;
  disabled: boolean;
  onSave: (target: () => Promise<string>, add: boolean) => void;
}) {
  const choice = usePackTarget(pack);
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const { submitter } = event.nativeEvent as SubmitEvent;
        onSave(choice.resolve, (submitter as HTMLButtonElement | null)?.value === "add");
      }}
    >
      <PackField choice={choice} />
      <Button type="submit" size="lg" disabled={disabled || !choice.packs}>
        Save
      </Button>
      <Button
        type="submit"
        value="add"
        size="lg"
        variant="outline"
        disabled={disabled || !choice.packs}
      >
        Save and add to project
      </Button>
      {choice.error && (
        <p role="alert" className="wrap-anywhere text-sm text-destructive">
          {choice.error}
        </p>
      )}
    </form>
  );
}

/** Names takes by what tells them apart, so nothing is repeated under each one. */
function takeLabels(takes: DraftTake[], step: DraftStep, state: MeshSnapshot) {
  if (step === "finish")
    return takes.map((take, index) => {
      const same = takes.filter((other) => madeWith(other, state) === madeWith(take, state));
      return same.length > 1
        ? `Version ${index + 1}, ${madeWith(take, state)}`
        : madeWith(take, state);
    });
  const varies = (key: "model" | "quality") => new Set(takes.map((take) => take[key])).size > 1;
  return takes.map((take, index) =>
    [
      step === "mesh" && `Take ${index + 1}`,
      take.head !== undefined && `head ${take.head + 1}`,
      take.changes?.at(-1) ?? (varies("model") && madeWith({ ...take, quality: undefined }, state)),
      take.painted && "painted again",
      take.touched && `spot ${take.touched.at(-1) === "remove" ? "removed" : "smoothed"}`,
      varies("quality") && take.quality && `${details[take.quality].toLowerCase()} detail`,
    ]
      .filter(Boolean)
      .join(", "),
  );
}

function madeWith(take: DraftTake, { models }: MeshSnapshot) {
  if (take.triangles)
    return `${take.triangles.toLocaleString()} triangles${take.glow ? ", glows" : ""}${take.underside ? ", painted underside" : ""}`;
  if (take.model === "supplied") return "Your picture";
  const model = [...models.image, ...models.mesh].find(({ id }) => id === take.model)?.label;
  if (!model) return take.model ?? "Background removed";
  return take.quality === "draft" ? `${model}, rough` : model;
}

function TakeButton({
  draft,
  take,
  name,
  label,
  picked,
  disabled,
  onPick,
}: {
  draft: Draft;
  take: DraftTake;
  name: string;
  label: string;
  picked: boolean;
  disabled: boolean;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={name}
      aria-pressed={picked}
      disabled={disabled}
      onClick={onPick}
      className="group flex w-full flex-col gap-1.5 text-left text-sm outline-none"
    >
      <span className="relative block aspect-square w-full overflow-hidden rounded-xl bg-muted ring-1 ring-transparent transition-shadow group-hover:ring-ring group-focus-visible:ring-3 group-focus-visible:ring-ring group-aria-pressed:ring-2 group-aria-pressed:ring-primary">
        <img
          src={takeUrl(draft.id, take.id, take.side ? "side" : "picture")}
          alt=""
          className="size-full object-contain"
        />
        {picked && (
          <span className="absolute top-2 right-2 grid size-6 place-items-center rounded-full bg-primary text-primary-foreground">
            <Check className="size-4" aria-hidden />
          </span>
        )}
      </span>
      {label && <span className="line-clamp-2 text-xs text-muted-foreground">{label}</span>}
    </button>
  );
}
