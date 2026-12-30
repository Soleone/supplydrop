import { useState } from "react";
import { type Asset, type DraftKind, SHOWCASE } from "@/api";
import { AgentDialog } from "@/AgentDialog";
import { AssetComposer } from "@/AssetComposer";
import { AssetGrid } from "@/AssetGrid";
import { AssetPage } from "@/AssetPage";
import type { Brief, Layer, Library } from "@/direction";
import type { useMeshJobs } from "@/mesh-jobs";
import { lastMethod } from "@/MethodField";
import { ModelsDialog } from "@/ModelsDialog";
import { SetUpModels } from "@/ModelSetup";
import { Segments } from "@/Segments";
import { SetComposer } from "@/SetComposer";
import { TentacleComposer, TentacleJobs, tentacleForms } from "@/TentacleComposer";
import { ReplayComposer } from "@/showcase/ReplayComposer";

/** Describe an asset on the left; every asset made so far on the right. An open one takes the whole page. */
export function GenerateMesh({
  kind,
  visible,
  asset,
  onAsset,
  picture,
  onPicture,
  library,
  onSaveBrief,
  meshes: { state, error: offline, refresh },
  onOpen,
  onAddToProject,
  onUseAsItem,
}: {
  kind: DraftKind;
  visible: boolean;
  asset?: string;
  onAsset: (id?: string) => void;
  /** One to fill the form in with. */
  picture?: Asset;
  onPicture: () => void;
  library: Library;
  onSaveBrief: (layer: Layer, draft: Brief) => Promise<void>;
  meshes: ReturnType<typeof useMeshJobs>;
  onOpen: (asset: Asset) => void;
  onAddToProject: (asset: { pack: string; path: string }, label: string) => void;
  onUseAsItem: (asset: Asset) => void;
}) {
  const [error, setError] = useState("");
  const [choice, setChoice] = useState<"one" | "set" | "tentacles">("one");
  const [form, setForm] = useState(tentacleForms[0]);
  const [chosenMethod, setMethod] = useState(lastMethod);
  const [choosing, setChoosing] = useState(false);
  if (picture && choice !== "one") setChoice("one");
  if (!state) return offline && <p role="alert">{offline}</p>;
  const isImage = kind === "image";
  const drawn = isImage
    ? state.models.image.some(({ on }) => on)
    : state.models.mesh.some(({ installed }) => installed);
  const written =
    !isImage &&
    kind !== "character" &&
    Boolean(state.models.llm?.some(({ installed }) => installed));
  const tentacles = !SHOWCASE && kind === "creature" && state.hasBlender;
  const fromModels = drawn || written;
  const amount = !fromModels ? "tentacles" : choice === "tentacles" && !tentacles ? "one" : choice;
  if ((!isImage && state.setup) || !(fromModels || tentacles))
    return <SetUpModels state={state} refresh={refresh} />;
  const methods = { drawn, written };
  const other = chosenMethod === "drawn" ? "written" : "drawn";
  const method = methods[chosenMethod] ? chosenMethod : other;
  const draft = state.drafts.find(({ id }) => id === asset);
  const problem = error || offline;
  return (
    <>
      {/* Here rather than in Settings, so what was typed stays in sight. */}
      <AgentDialog open={choosing} onOpenChange={setChoosing} onChange={refresh} />
      {draft && (
        <AssetPage
          key={draft.id}
          draft={draft}
          state={state}
          refresh={refresh}
          visible={visible}
          onClose={() => onAsset()}
          onOther={onAsset}
          onOpen={onOpen}
          onAddToProject={onAddToProject}
          onUseAsItem={onUseAsItem}
        />
      )}
      {/* Stays while an asset is open, so what was typed or planned isn't lost. */}
      <div
        className={draft ? "hidden" : "grid items-start gap-8 lg:grid-cols-[24rem_minmax(0,1fr)]"}
      >
        {SHOWCASE && !isImage ? (
          <ReplayComposer
            kind={kind}
            state={state}
            onCreated={(id) => refresh().then(() => onAsset(id))}
          />
        ) : (
          <div className="flex flex-col gap-4">
            {!isImage && (
              <Segments
                label="Make"
                items={[
                  { value: "one", label: "One", disabled: !fromModels },
                  { value: "set", label: "A set", disabled: !fromModels },
                  ...(tentacles ? [{ value: "tentacles" as const, label: "Tentacles" }] : []),
                ]}
                value={amount}
                onChange={setChoice}
              />
            )}
            {amount === "tentacles" && (
              <TentacleComposer form={form} onForm={setForm} refresh={refresh} />
            )}
            <div hidden={amount !== "one"}>
              <AssetComposer
                key={kind}
                kind={kind}
                given={picture}
                onGiven={onPicture}
                methods={methods}
                method={method}
                onMethod={setMethod}
                library={library}
                onSaveBrief={onSaveBrief}
                state={state}
                onCreated={() => void refresh()}
                onChooseAgent={() => setChoosing(true)}
              />
            </div>
            {!isImage && (
              <div hidden={amount !== "set"}>
                <SetComposer
                  key={kind}
                  kind={kind}
                  methods={methods}
                  method={method}
                  onMethod={setMethod}
                  library={library}
                  state={state}
                  onCreated={() => void refresh()}
                  onChooseAgent={() => setChoosing(true)}
                />
              </div>
            )}
          </div>
        )}
        <section aria-label="Assets" className="flex min-w-0 flex-col gap-4">
          {problem && (
            <p role="alert" className="wrap-anywhere text-sm text-destructive">
              {problem}
            </p>
          )}
          {amount === "tentacles" ? (
            <TentacleJobs
              form={form}
              visible={visible && !draft}
              state={state}
              refresh={refresh}
              onOpen={onOpen}
            />
          ) : (
            <AssetGrid
              key={kind}
              kind={kind}
              state={state}
              onOpen={onAsset}
              onError={setError}
              refresh={refresh}
            >
              <ModelsDialog models={state.models} move={state.move} refresh={refresh} />
            </AssetGrid>
          )}
        </section>
      </div>
    </>
  );
}
