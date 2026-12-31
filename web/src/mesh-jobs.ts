import { useCallback, useEffect, useRef, useState } from "react";
import {
  type Draft,
  type DraftStep,
  type DraftTake,
  type MeshJob,
  type MeshSnapshot,
  type Motion,
  stepsOf,
  SHOWCASE,
  loadMeshJobs,
} from "@/api";
import { isOnlineModel } from "@/loaded-model";
import { subscribeMeshChanges } from "@/server-events";

export const activeMesh = (job: MeshJob) => (!job.action || job.action === "draft") && !job.endedAt;

/** Assets in progress and mesh jobs, also those of the CLI. Wakes up on server events and polls while busy. */
export function useMeshJobs(soundsRunning: boolean) {
  const [state, setState] = useState<MeshSnapshot | null>(null);
  const [error, setError] = useState("");
  const lastJson = useRef("");
  const inFlight = useRef(false);
  const queued = useRef(false);
  const refresh = useCallback(async () => {
    if (inFlight.current) {
      queued.current = true;
      return;
    }
    inFlight.current = true;
    try {
      do {
        queued.current = false;
        try {
          const next = await loadMeshJobs();
          const serialized = JSON.stringify(next);
          if (serialized !== lastJson.current) {
            lastJson.current = serialized;
            setState(next);
          }
          setError((prev) => (prev ? "" : prev));
        } catch (problem) {
          setError((problem as Error).message);
        }
      } while (queued.current);
    } finally {
      inFlight.current = false;
    }
  }, []);
  const busy =
    soundsRunning ||
    state?.jobs.some((job) => !job.endedAt) ||
    state?.checking.length ||
    Object.values(state?.models ?? {}).some((models) => models.some(({ progress }) => progress)) ||
    state?.move.progress ||
    (state?.loaded.model && state.loaded.model.state !== "ready");
  useEffect(() => {
    const tick = () => {
      if (typeof document === "undefined" || !document.hidden) void refresh();
    };
    tick();
    const timer = setInterval(tick, busy ? (SHOWCASE ? 250 : 2000) : 15_000);
    return () => clearInterval(timer);
  }, [busy, refresh]);
  useEffect(() => {
    const onActive = () => {
      if (typeof document === "undefined" || !document.hidden) void refresh();
    };
    const unsubscribe = subscribeMeshChanges(onActive);
    document.addEventListener("visibilitychange", onActive);
    return () => {
      unsubscribe();
      document.removeEventListener("visibilitychange", onActive);
    };
  }, [refresh]);
  return { state, error, refresh };
}

/** The model last used, or else one on this machine before online models, which get sent the description. */
export const chosenModel = (
  models: MeshSnapshot["models"],
  type: "image" | "mesh",
  id = localStorage.getItem(`${type}Model`),
) =>
  models[type].find((model) => model.on && model.id === id) ??
  models[type].find((model) => model.on && !isOnlineModel(model)) ??
  models[type].find(({ on }) => on) ??
  models[type][0];

export const pickedTake = (draft: Draft, step: DraftStep) =>
  draft.takes[step].find((take) => take.id === draft.pick[step]);

/** What a take was like before marked spots of its mesh changed: that mesh, or the game mesh made from it. */
export function takeBefore({ takes }: Draft, take: DraftTake) {
  const mesh = takes.mesh.find(({ id }) => id === take.id || id === take.from);
  if (!mesh?.before) return;
  return mesh === take
    ? takes.mesh.find(({ id }) => id === mesh.before)
    : takes.finish.findLast(({ from }) => from === mesh.before);
}

/** The last step that has something to look at, and the first that has nothing yet. */
export const reachedStep = (draft: Draft) =>
  stepsOf(draft).findLast((step) => draft.pick[step]) ?? stepsOf(draft)[0];
export const nextStep = (draft: Draft) => stepsOf(draft).find((step) => !draft.pick[step]);

/** A skin is named after its mesh too, since "polished gold" could be anything. */
export const draftTitle = ({ prompt, skinOf }: Draft) =>
  skinOf ? `${skinOf.prompt.split(/[:,.]/)[0]}: ${prompt}` : prompt;

export type DraftState = "working" | "waiting" | "saved";

/** Whose turn it is. An asset saved once and changed since waits again. */
export function draftState(draft: Draft, jobs: MeshJob[]): DraftState {
  if (jobs.some((job) => job.draft === draft.id && !job.endedAt)) return "working";
  const last = draft.kind === "image" ? "image" : "finish";
  return draft.saved.some(({ take }) => take === draft.pick[last]) ? "saved" : "waiting";
}

const failedCheck = (draft: Draft) => pickedTake(draft, "finish")?.review?.ok === false;

/** The next asset of this kind that waits for the user, in the order of the list, and round to its start. */
export function nextWaiting(draft: Draft, { drafts, jobs }: Pick<MeshSnapshot, "drafts" | "jobs">) {
  const same = drafts.filter(({ kind }) => kind === draft.kind);
  const at = same.findIndex(({ id }) => id === draft.id);
  return [...same.slice(at + 1), ...same.slice(0, at)].find(
    (other) => draftState(other, jobs) === "waiting",
  );
}

/** Something went wrong with it, and nothing works on that yet. */
export const draftFailed = (draft: Draft, state: DraftState) =>
  state !== "working" && (Boolean(draft.error) || failedCheck(draft));

/** Whether every word is somewhere in an asset's description. */
export const draftMatches = (draft: Draft, words: string) =>
  words
    .toLowerCase()
    .split(/\s+/)
    .every((word) => draftTitle(draft).toLowerCase().includes(word));

/** What an asset wants from the user, in a few words. */
export function draftStatus(draft: Draft, state: DraftState, job?: MeshJob) {
  if (state === "working") return job?.progress ?? "Queued";
  if (draft.error) return "Failed";
  if (failedCheck(draft))
    return state === "saved" ? "In the pack, failed the check" : "Failed the check";
  if (state === "saved") return "In the pack";
  const next = nextStep(draft);
  if (next && draft.settings.llm) return "Not built yet";
  return (
    {
      image: "Not drawn yet",
      cutout: "Pick a picture",
      mesh: "Build the mesh",
      finish: "Check the mesh",
    }[next as "image"] ?? "Ready to save"
  );
}

export function motionStatus({ takes, error }: Motion, job?: MeshJob) {
  if (job) return job.progress;
  if (error) return "Failed";
  const saved = takes.filter((take) => take.saved).length;
  if (saved) return `${saved} in a pack`;
  return takes.length === 1 ? "1 take" : `${takes.length} takes`;
}

/** The middle time of earlier takes like this one, in seconds. */
export function usualSeconds(drafts: Draft[], step: DraftStep, like: Partial<DraftTake>) {
  return middle(
    drafts
      .flatMap((draft) => draft.takes[step])
      .filter((take) => take.model === like.model && take.quality === like.quality && !take.before)
      .flatMap((take) => take.seconds ?? []),
  );
}

const middle = (times: number[]): number | undefined =>
  times.toSorted((a, b) => a - b)[Math.floor(times.length / 2)];
