import type { Asset, ImportJob } from "@/api";

/** The import steps that make each. A sound is described from its audio, everything else from its picture. */
const makes = { preview: ["render"], description: ["label", "listen"] };
export type Regenerated = keyof typeof makes;

/** The steps that make these for at least one of the assets. */
export const stepsFor = (what: Regenerated[], assets: Pick<Asset, "steps">[]) =>
  what
    .flatMap((each) => makes[each])
    .filter((step) => assets.some(({ steps }) => steps[step] && steps[step].state !== "none"));

/** How regenerating ended, for the bar under the results. */
export function regenerateOutcome({
  state,
  error,
  regenerating,
}: Pick<ImportJob, "state" | "error" | "regenerating">) {
  if (state === "failed") return `Could not regenerate: ${error}`;
  const { failed = 0, left = 0 } = regenerating ?? {};
  const rest = [failed && `${failed} failed`, left && `${left} left for the next import`]
    .filter(Boolean)
    .join(", ");
  if (state === "stopped") return `Stopped${rest && `: ${rest}`}`;
  return rest ? `Regenerated, but ${rest}. The import log says why` : "Regenerated";
}
