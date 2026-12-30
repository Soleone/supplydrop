import { useEffect, useState } from "react";
import {
  type FetchPlan,
  type FetchTarget,
  type Nanite,
  type Projects,
  changeProjects,
  planFetch,
  startFetch,
} from "@/api";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { AnchoredDialogContent } from "@/components/variants/dialog";
import { FilterSelect } from "@/FilterSelect";
import { ProjectInteractives } from "@/ProjectInteractives";
import { ProjectSettings } from "@/ProjectSettings";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";

const size = (bytes: number) =>
  bytes < 1e6 ? `${Math.ceil(bytes / 1e3)} KB` : `${(bytes / 1e6).toFixed(1)} MB`;

export function ProjectsDialog({
  open,
  onOpenChange,
  projects,
  onChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projects: Projects;
  onChange: (projects: Projects) => void;
}) {
  const [path, setPath] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const change = async (what: Parameters<typeof changeProjects>[0]) => {
    if (pending) return;
    setPending(true);
    try {
      onChange(await changeProjects(what));
      setPath("");
      setError("");
    } catch (failed) {
      setError((failed as Error).message);
    } finally {
      setPending(false);
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setError("");
        onOpenChange(next);
      }}
    >
      <AnchoredDialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Projects</DialogTitle>
          <DialogDescription>
            Assets are only ever added to projects listed here. Agents can use the same names with
            supplydrop fetch --project.
          </DialogDescription>
        </DialogHeader>
        <ul className="flex flex-col gap-2">
          {projects.projects.map((project) => (
            <li key={project.name} className="flex flex-col gap-1">
              <div className="flex items-center gap-2">
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="font-medium">
                    {project.name}
                    <span className="font-normal text-muted-foreground">
                      {" "}
                      · {project.engine === null ? "file not found" : `Unreal ${project.engine}`}
                    </span>
                  </span>
                  <span className="text-xs break-all text-muted-foreground">{project.file}</span>
                </div>
                <Button
                  variant="ghost"
                  disabled={pending}
                  onClick={() => void change({ remove: project.name })}
                >
                  Remove
                </Button>
              </div>
              {project.engine !== null && (
                <ProjectSettings
                  key={JSON.stringify(project.settings)}
                  project={project}
                  disabled={pending}
                  onSave={(settings) =>
                    void change({ settings: { project: project.name, ...settings } })
                  }
                />
              )}
              {project.interactives !== undefined && (
                <ProjectInteractives
                  project={project}
                  disabled={pending}
                  onUse={() => void change({ interactives: project.name })}
                />
              )}
            </li>
          ))}
        </ul>
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (path.trim()) void change({ add: path.trim() });
          }}
        >
          <Input
            placeholder="Path to a .uproject or its folder, e.g. D:\Games\MyGame"
            value={path}
            onChange={(event) => setPath(event.target.value)}
          />
          <Button type="submit" disabled={pending}>
            Add
          </Button>
        </form>
        {error && <p className="text-destructive">{error}</p>}
      </AnchoredDialogContent>
    </Dialog>
  );
}

/** Shows what adding to a project would download and copy, and starts it on confirm. */
export function AddDialog({
  target,
  label,
  canApply,
  onClose,
  onStarted,
}: {
  target: FetchTarget | null;
  label: string;
  canApply: boolean;
  onClose: () => void;
  onStarted: () => void;
}) {
  const [plan, setPlan] = useState<{
    target: FetchTarget;
    plan?: FetchPlan;
    error?: string;
    nanite?: Nanite;
    closed?: boolean;
  }>();
  const [options, setOptions] = useState<{
    target: FetchTarget | null;
    meshOnly: boolean;
    maxTex: string;
  }>({ target: null, meshOnly: false, maxTex: "default" });
  const meshOnly = options.target === target ? options.meshOnly : false;
  const maxTex = options.target === target ? options.maxTex : "default";
  const [starting, setStarting] = useState(false);
  useEffect(() => {
    setStarting(false);
    if (!target) return;
    let current = true;
    const req = {
      ...(meshOnly && { meshOnly: true }),
      ...(maxTex !== "default" && { maxTex: Number(maxTex) }),
    };
    planFetch({ ...target, ...req }).then(
      (found) => current && setPlan({ target, plan: found }),
      (failed: Error) => current && setPlan({ target, error: failed.message }),
    );
    return () => {
      current = false;
    };
  }, [target, meshOnly, maxTex]);
  const shown = plan?.target === target ? plan : undefined;
  const review = shown?.plan?.review;
  const blocked = !shown?.plan || (review ? !shown.closed : shown.plan.blockers.length > 0);
  const action = review?.recover
    ? "Recover update"
    : review
      ? "Update in Unreal"
      : "Add to project";
  const start = async () => {
    if (!target || starting) return;
    setStarting(true);
    try {
      await startFetch({
        ...target,
        nanite: shown?.nanite,
        update: review?.token,
        ...(meshOnly && { meshOnly: true }),
        ...(maxTex !== "default" && { maxTex: Number(maxTex) }),
      });
      onStarted();
    } catch (failed) {
      setPlan((prev) =>
        prev?.target === target ? { ...prev, error: (failed as Error).message } : prev,
      );
    } finally {
      setStarting(false);
    }
  };
  return (
    <Dialog open={target !== null} onOpenChange={(open) => open || onClose()}>
      <AnchoredDialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="break-all">
            {review
              ? `${action}: ${label} in ${target?.project}`
              : `Add ${label} to ${target?.project}`}
          </DialogTitle>
          <DialogDescription>
            {review ? (
              <>
                Close the project and keep it closed until the job finishes.{" "}
                {review.recover
                  ? "Recover the interrupted update before choosing another export."
                  : `Replace the mesh, its material and its textures in place. Keep scene references and the Nanite setting (${review.nanite ? "on" : "off"}).`}
              </>
            ) : shown?.plan?.generated && !shown.plan.packs.length ? (
              "The project’s own Unreal Editor imports this, so keep it open until the job finishes. Nothing is overwritten."
            ) : (
              "Fab downloads whole packs unless the needed files were kept from a previous fetch. Only the files these assets need are copied into Content. Nothing is overwritten. You can leave Unreal open. Fetches run one at a time."
            )}
            {!review &&
              shown?.plan?.generated &&
              shown.plan.packs.length > 0 &&
              " Keep the project open in Unreal: its editor imports the generated ones."}
          </DialogDescription>
        </DialogHeader>
        {!shown && <p className="text-muted-foreground">Working out what is needed…</p>}
        {shown?.error && <p className="text-destructive">{shown.error}</p>}
        {shown?.plan && (
          <div className="flex flex-col gap-3">
            {shown.plan.present &&
            shown.plan.packs.length + (shown.plan.generated?.length ?? 0) > 0 ? (
              <p>Already in the project, and left as they are: {shown.plan.present}</p>
            ) : null}
            {shown.plan.generated?.map((item) => (
              <p key={item.path} className="wrap-anywhere">
                {item.path} · {item.kind}
                {review &&
                  !review.recover &&
                  item.triangles &&
                  ` · ${item.triangles.toLocaleString()} triangles (${item.route})`}
                {review && <span className="block text-muted-foreground">{item.to}</span>}
              </p>
            ))}
            {!review && shown.plan.generated?.some((item) => item.kind === "static-mesh") && (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                Nanite for generated props
                <FilterSelect
                  label="Nanite for generated props"
                  value={shown.nanite ?? "inherit"}
                  onChange={(value) => setPlan({ ...shown, nanite: value as Nanite })}
                  items={[
                    { value: "inherit", label: "Use Unreal default" },
                    { value: "on", label: "On" },
                    { value: "off", label: "Off" },
                  ]}
                />
              </div>
            )}
            {shown.plan.packs.map((pack) => {
              const parts = pack.breakdown
                ? (
                    [
                      ["Meshes", pack.breakdown.meshes],
                      ["Textures", pack.breakdown.textures],
                      ["Materials", pack.breakdown.materials],
                      ["Other", pack.breakdown.other],
                    ] as const
                  )
                    .filter(([, entry]) => entry.count > 0)
                    .map(([name, entry]) => `${name}: ${size(entry.bytes)} (${entry.count})`)
                : [];
              return (
                <div key={pack.pack} className="flex flex-col gap-1">
                  <p className="font-medium">{pack.title ?? pack.pack}</p>
                  <p className="text-muted-foreground">
                    {pack.picked.length} picked · {pack.packages.length} required packages (
                    {size(pack.bytes)}), made for Unreal{" "}
                    {pack.engineVersion?.replace("UE_", "") ?? "unknown"}; the project uses{" "}
                    {shown.plan?.engine}
                  </p>
                  {parts.length > 0 && (
                    <p className="text-xs text-muted-foreground">{parts.join(" · ")}</p>
                  )}
                  {pack.heavyTextures && pack.heavyTextures.count > 0 && (
                    <p className="text-xs text-destructive">
                      Heavy textures: {pack.heavyTextures.count} ({size(pack.heavyTextures.bytes)})
                      over 2048px or 10 MB
                    </p>
                  )}
                  {pack.largestDependencies && pack.largestDependencies.length > 0 && (
                    <details className="text-xs text-muted-foreground">
                      <summary className="cursor-pointer">Largest dependencies</summary>
                      <ul className="mt-1 flex flex-col gap-0.5 pl-4">
                        {pack.largestDependencies.map((dep) => (
                          <li key={dep.package} className="break-all">
                            {dep.package} · {dep.kind} · {size(dep.bytes)}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                  <p className="text-muted-foreground">
                    {pack.downloadBytes === null
                      ? `Fab download size unknown${pack.indexedPackBytes === null ? "" : ` · ${size(pack.indexedPackBytes)} of indexed pack files`}`
                      : `Estimated Fab download: ${size(pack.downloadBytes)}`}
                  </p>
                </div>
              );
            })}
            {shown.plan.shared && (
              <details className="text-muted-foreground">
                <summary className="cursor-pointer">
                  Uses {shown.plan.shared.length}{" "}
                  {shown.plan.shared.length === 1 ? "file" : "files"} the project already has
                </summary>
                <ul className="mt-1 flex max-h-40 flex-col gap-0.5 overflow-y-auto pl-4 text-xs break-all">
                  {shown.plan.shared.map((name) => (
                    <li key={name}>{name}</li>
                  ))}
                </ul>
              </details>
            )}
            {!review && shown.plan.packs.length > 0 && (
              <div className="flex flex-col gap-2 text-sm">
                <label className="flex items-center gap-2">
                  <Checkbox
                    checked={meshOnly}
                    onCheckedChange={(checked) =>
                      setOptions({ target, meshOnly: checked === true, maxTex })
                    }
                  />
                  Mesh only (skip materials and textures)
                </label>
                {!meshOnly && (
                  <div className="flex flex-wrap items-center gap-2">
                    Max texture size
                    <FilterSelect
                      label="Max texture size"
                      value={maxTex}
                      onChange={(value) => setOptions({ target, meshOnly, maxTex: value })}
                      items={[
                        {
                          value: "default",
                          label:
                            maxTex === "default" && shown.plan.maxTex
                              ? `Project default (${shown.plan.maxTex}px)`
                              : "Project default",
                        },
                        { value: "0", label: "Original size" },
                        { value: "1024", label: "1024px" },
                        { value: "2048", label: "2048px" },
                        { value: "4096", label: "4096px" },
                      ]}
                    />
                  </div>
                )}
              </div>
            )}
            {!review && shown.plan.blockers.length > 0 && (
              <ul className="list-disc pl-5 text-destructive">
                {shown.plan.blockers.map((blocker) => (
                  <li key={blocker}>{blocker}</li>
                ))}
              </ul>
            )}
            {review && (
              <label className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={shown.closed ?? false}
                  onCheckedChange={(closed) => setPlan({ ...shown, closed })}
                />
                I’ve closed this project in Unreal.
              </label>
            )}
          </div>
        )}
        {!canApply && (
          <p className="text-muted-foreground">
            To add from here, start serve with --stage-worker, --scratch and --cache.
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={blocked || !canApply || starting} onClick={() => void start()}>
            {starting ? "Starting…" : action}
          </Button>
        </DialogFooter>
      </AnchoredDialogContent>
    </Dialog>
  );
}
