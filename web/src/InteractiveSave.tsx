import { useEffect, useState } from "react";
import { type Asset, type FetchTarget, loadProjects, planFetch, startFetch } from "@/api";
import { fetchSummary } from "@/FetchActivity";
import { FilterSelect } from "@/FilterSelect";
import { type Interactive, presetEdits, type Values } from "@/interactives/settings";
import { useFetchJobs } from "@/server-events";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/** Puts what was tried into a game: as a new Blueprint, or into the game's own. */
export function InteractiveSave({
  asset,
  thing,
  changed,
}: {
  asset: Asset;
  thing: Interactive;
  changed: Values;
}) {
  const plugins = asset.pack === "Interactives";
  const own = thing.path.split(".")[0];
  const [games, setGames] = useState<string[]>();
  const [game, setGame] = useState("");
  const [itself, setItself] = useState(!plugins);
  const [to, setTo] = useState(plugins ? `/Game/Interactives/${thing.name}` : `${own}_2`);
  const [problem, setProblem] = useState("");
  const [started, setStarted] = useState<string>();
  const job = useFetchJobs().find(({ id }) => id === started);
  useEffect(() => {
    if (!plugins) return;
    void loadProjects().then(
      ({ projects }) => setGames(projects.filter((p) => p.interactives).map(({ name }) => name)),
      (error: Error) => setProblem(error.message),
    );
  }, [plugins]);
  const project = plugins ? game || games?.[0] : asset.pack;
  const save = async () => {
    setProblem("");
    const target: FetchTarget = {
      project: project!,
      interactives: {
        save: {
          pack: asset.pack,
          path: asset.path,
          values: changed,
          ...(!itself && { to: to.trim() }),
        },
      },
    };
    try {
      const { blockers } = await planFetch(target);
      if (blockers.length) throw new Error(blockers.join(". "));
      setStarted((await startFetch(target)).job.id);
    } catch (error) {
      setProblem((error as Error).message);
    }
  };
  const count = Object.keys(changed).length;

  return (
    <details className="rounded-lg border p-3">
      <summary className="cursor-pointer font-medium">
        {plugins ? "Use it in a game" : `Save it in ${asset.pack}`}
      </summary>
      <div className="mt-3 flex flex-col gap-3">
        {plugins && games?.length === 0 ? (
          <p className="text-muted-foreground">
            No game uses the Interactives plugin yet. Choose Manage projects in the list of projects
            and turn it on for one.
          </p>
        ) : (
          <>
            {plugins && games && (
              <div className="flex items-center justify-between gap-2">
                Game
                <FilterSelect
                  label="Game"
                  items={games.map((name) => ({ value: name, label: name }))}
                  value={project ?? ""}
                  onChange={setGame}
                />
              </div>
            )}
            {!plugins && (
              <FilterSelect
                label="Where to save"
                items={[
                  { value: "itself", label: `Change ${thing.name}` },
                  { value: "new", label: "Save as a new one" },
                ]}
                value={itself ? "itself" : "new"}
                onChange={(value) => setItself(value === "itself")}
              />
            )}
            {!itself && (
              <label className="flex flex-col gap-1.5">
                Name in the game
                <Input
                  value={to}
                  onChange={({ target }) => setTo(target.value)}
                  onKeyDown={(event) => event.stopPropagation()}
                />
              </label>
            )}
            {presetEdits(thing, changed, itself).map(({ name, presets, sharedKit }) => (
              <p key={name} className="text-xs text-muted-foreground">
                {sharedKit
                  ? `Changes ${presets.join(", ")} for all Blueprints using ${sharedKit}. Save as a new Blueprint to keep this variant separate.`
                  : `Creates a private copy of the kit for this Blueprint. Only its copy of ${presets.join(", ")} will change.`}
              </p>
            ))}
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">
                {count > 0
                  ? `With ${count} changed setting${count > 1 ? "s" : ""}`
                  : itself
                    ? "Nothing is changed yet"
                    : "As it is"}
              </span>
              <Button
                size="sm"
                disabled={!project || (itself && !count) || Boolean(job && !job.endedAt)}
                onClick={() => void save()}
              >
                Save
              </Button>
            </div>
          </>
        )}
        {(problem || job) && (
          <p
            role="status"
            className={problem || job?.error ? "text-destructive" : "text-xs text-muted-foreground"}
          >
            {problem || (job && fetchSummary(job))}
            {!problem && job?.error && `: ${job.error}`}
          </p>
        )}
      </div>
    </details>
  );
}
