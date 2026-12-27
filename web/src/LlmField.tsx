import { useEffect, useState } from "react";
import type { MeshKind, MeshSnapshot } from "@/api";
import { type AgentModel, ModelPicker, modelsOf } from "@/AgentChoice";
import { elapsed } from "@/FetchActivity";
import { usualSeconds } from "@/mesh-jobs";
import { Segments } from "@/Segments";
import { Looking, SetupProblem } from "@/SettingRows";
import { readSpec } from "@/setup";

type Builder = "claude" | "codex";

// What did best in mesh/llm/README.md: animals need the bigger model, props don't.
const usual: Record<Builder, Record<"prop" | "creature", string>> = {
  claude: {
    prop: "claude:claude-sonnet-5-6:medium",
    creature: "claude:claude-opus-5-6:medium",
  },
  codex: { prop: "codex:gpt-6.2-sol:medium", creature: "codex:gpt-6.2-sol:medium" },
};
const llmKind = (kind: MeshKind) => (kind === "creature" ? "creature" : "prop");

/** The language model last used for this kind, or else a good one of the agent that plans. */
export const chosenLlm = (kind: MeshKind, plannedBy: string[]) =>
  localStorage.getItem(`llm ${kind}`) ??
  usual[plannedBy[0] === "ChatGPT" ? "codex" : "claude"][llmKind(kind)];

/** Which language model writes the Blender code, and what that takes. */
export function LlmField({
  kind,
  value,
  drafts,
  clips = false,
  onChange,
}: {
  kind: MeshKind;
  value: string;
  drafts: MeshSnapshot["drafts"];
  /** It only makes animations, which takes less. */
  clips?: boolean;
  onChange: (spec: string) => void;
}) {
  const { agent, model, effort } = readSpec(value)!;
  const [found, setFound] = useState<{ agent: string; models?: AgentModel[]; problem?: string }>();
  useEffect(() => {
    let current = true;
    modelsOf(agent).then(
      (models) => current && setFound({ agent, models }),
      (error: Error) => current && setFound({ agent, problem: error.message }),
    );
    return () => {
      current = false;
    };
  }, [agent]);
  const choose = (spec: string) => {
    localStorage.setItem(`llm ${kind}`, spec);
    onChange(spec);
  };
  const { models, problem } = found?.agent === agent ? found : {};
  const seconds = usualSeconds(drafts, "finish", { model: value });
  const takes = clips
    ? "Takes 5 to 30 minutes."
    : seconds !== undefined
      ? `Usually takes ${elapsed(0, seconds * 1000)}.`
      : kind === "creature"
        ? "Takes 15 to 60 minutes."
        : "Takes 5 to 30 minutes.";
  return (
    <div className="flex flex-col gap-3">
      <Segments<Builder>
        label="Written by"
        items={[
          { value: "claude", label: "Claude" },
          { value: "codex", label: "ChatGPT" },
        ]}
        value={agent as Builder}
        onChange={(next) => choose(usual[next][llmKind(kind)])}
      />
      {problem ? (
        <SetupProblem>{problem}</SetupProblem>
      ) : models ? (
        <ModelPicker
          label="Model"
          models={models}
          value={{ model, effort }}
          disabled={false}
          onChange={(next) => choose(`${agent}:${next.model}:${next.effort}`)}
        />
      ) : (
        <Looking>Asking which models there are</Looking>
      )}
      <p className="text-xs text-muted-foreground">
        {takes} Uses a good part of your plan's limit:{" "}
        {clips ? "1 to 2" : kind === "creature" ? "2 to 5" : "0.50 to 2.50"} dollars at API prices.
      </p>
    </div>
  );
}
