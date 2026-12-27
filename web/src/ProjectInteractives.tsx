import { useState } from "react";
import { type Project, startFetch } from "@/api";
import { fetchSummary } from "@/FetchActivity";
import { useFetchJobs } from "@/server-events";
import { Button } from "@/components/ui/button";

/** The doors, chests, bridges and such a game has, which Unreal has to read out. */
export function ProjectInteractives({
  project,
  disabled,
  onUse,
}: {
  project: Project;
  disabled: boolean;
  /** Has the game use the plugin. */
  onUse: () => void;
}) {
  const [problem, setProblem] = useState("");
  const job = useFetchJobs().find((each) => each.project === project.name && each.interactives);
  const running = Boolean(job && !job.endedAt);
  return (
    <details className="text-sm">
      <summary className="cursor-pointer">
        Interactives
        <span className="text-muted-foreground">
          {" "}
          · {project.interactives ? "uses the plugin" : "not used"}
        </span>
      </summary>
      <div className="mt-3 flex flex-col items-start gap-2">
        <p className="text-xs text-muted-foreground">
          {project.interactives
            ? "Shows the doors, chests, bridges and others of this game in the library, with the settings it has now. Works with the project open in Unreal, or closed. Closed takes a few minutes."
            : "Doors, chests, elevators, bridges and others to use in this game. It uses the plugin where it is, without a copy. Close the project in Unreal first."}
        </p>
        <Button
          variant="outline"
          disabled={disabled || running}
          onClick={() => {
            if (!project.interactives) return onUse();
            setProblem("");
            startFetch({ project: project.name, interactives: {} }).catch((error: Error) =>
              setProblem(error.message),
            );
          }}
        >
          {project.interactives ? "Read them from Unreal" : "Use the plugin"}
        </Button>
        {(problem || job) && (
          <p role="status" className="text-xs text-muted-foreground">
            {problem || (job && fetchSummary(job))}
            {!problem && job?.error && `: ${job.error}`}
          </p>
        )}
      </div>
    </details>
  );
}
