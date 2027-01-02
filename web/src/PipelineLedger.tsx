import { ChevronDown, ChevronRight } from "lucide-react";
import { useState } from "react";
import type { DraftTake, PipelineCompute, PipelineStage } from "@/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { elapsed } from "@/FetchActivity";

const PIPELINE_LABEL = {
  written: "Language model",
  hybrid: "Hybrid (local mesh + LLM)",
  drawn: "Mesh model (local)",
} as const;

const COMPUTE_LABEL: Record<PipelineCompute, string> = {
  paid_llm: "Paid LLM",
  paid_image: "Paid image",
  local_gpu: "Local GPU",
  local_cpu: "Local CPU",
};

const isPaid = (compute: PipelineCompute) => compute === "paid_llm" || compute === "paid_image";

const formatTokens = (n: number) =>
  n >= 1_000_000
    ? `${(n / 1_000_000).toFixed(2)}M`
    : n >= 1_000
      ? `${(n / 1_000).toFixed(1)}k`
      : String(n);

function summarize(take: DraftTake) {
  const stages = take.trace?.stages ?? [];
  const totalSeconds = stages.length
    ? stages.reduce((sum, stage) => sum + (stage.seconds ?? 0), 0)
    : (take.seconds ?? 0) + (take.animated?.seconds ?? 0);
  const totalUsd = stages.length
    ? stages.reduce((sum, stage) => sum + (stage.usd ?? 0), 0)
    : (take.usd ?? 0) + (take.animated?.usd ?? 0);
  const tokens = stages.length
    ? stages.reduce(
        (acc, stage) => ({
          input: acc.input + (stage.tokens?.input ?? 0),
          output: acc.output + (stage.tokens?.output ?? 0),
          cached: acc.cached + (stage.tokens?.cached ?? 0),
        }),
        { input: 0, output: 0, cached: 0 },
      )
    : {
        input: (take.tokens?.input ?? 0) + (take.animated?.tokens?.input ?? 0),
        output: (take.tokens?.output ?? 0) + (take.animated?.tokens?.output ?? 0),
        cached: (take.tokens?.cached ?? 0) + (take.animated?.tokens?.cached ?? 0),
      };
  const paidStages = stages.filter((s) => isPaid(s.compute)).length;
  const localStages = stages.length - paidStages;
  return { stages, totalSeconds, totalUsd, tokens, paidStages, localStages };
}

function StageRow({ stage }: { stage: PipelineStage }) {
  const [showPrompt, setShowPrompt] = useState(false);
  const hasDetails = Boolean(stage.prompt || stage.context?.length);
  const metrics = stage.metrics;
  const totalTokens = stage.tokens
    ? stage.tokens.input + stage.tokens.output + (stage.tokens.cached ?? 0)
    : 0;

  return (
    <div className="flex flex-col gap-1.5 border-t pt-2 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="font-medium text-foreground">{stage.label}</span>
        <Badge variant={isPaid(stage.compute) ? "secondary" : "outline"}>
          {COMPUTE_LABEL[stage.compute]}
        </Badge>
        {stage.seconds !== undefined && (
          <span className="ml-auto text-muted-foreground tabular-nums">
            {elapsed(0, stage.seconds * 1000)}
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground tabular-nums">
        {stage.model && (
          <span>
            {stage.model}
            {stage.effort ? ` (${stage.effort})` : ""}
          </span>
        )}
        {totalTokens > 0 && stage.tokens && (
          <span>
            {formatTokens(stage.tokens.input)} in · {formatTokens(stage.tokens.output)} out
            {stage.tokens.cached ? ` · ${formatTokens(stage.tokens.cached)} cached` : ""}
          </span>
        )}
        {stage.usd !== undefined && <span>${stage.usd.toFixed(2)}</span>}
      </div>
      {metrics && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground tabular-nums">
          {metrics.triangles !== undefined && (
            <span>{metrics.triangles.toLocaleString("en")} tris</span>
          )}
          {metrics.maxStretch !== undefined && <span>max stretch {metrics.maxStretch}x</span>}
          {metrics.lowestZ !== undefined && <span>min Z {metrics.lowestZ} m</span>}
          {metrics.loopErrM !== undefined && <span>loop err {metrics.loopErrM} m</span>}
          {metrics.over4Verts ? <span>{metrics.over4Verts} verts &gt;4 weights</span> : null}
          {metrics.overlaps?.length ? (
            <span className="text-destructive">overlaps: {metrics.overlaps.join(", ")}</span>
          ) : null}
        </div>
      )}
      {hasDetails && (
        <div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setShowPrompt((open) => !open)}
          >
            {showPrompt ? <ChevronDown /> : <ChevronRight />}
            Prompt &amp; context
          </Button>
          {showPrompt && (
            <div className="mt-1.5 flex flex-col gap-2 rounded-md border bg-muted/40 p-2 text-xs">
              {stage.context && stage.context.length > 0 && (
                <div className="flex flex-col gap-1">
                  <span className="font-medium text-foreground">Context pulled in</span>
                  <ul className="flex flex-col gap-0.5 text-muted-foreground">
                    {stage.context.map((item) => (
                      <li key={`${item.label}-${item.source}`}>
                        {item.label}: <span className="font-mono">{item.source}</span>
                        {item.chars !== undefined
                          ? ` (${item.chars.toLocaleString("en")} chars)`
                          : ""}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {stage.prompt && (
                <div className="flex flex-col gap-1">
                  <span className="font-medium text-foreground">Prompt</span>
                  <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-words rounded border bg-background p-2 font-mono text-xs text-foreground">
                    {stage.prompt}
                  </pre>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Unified, collapsible pipeline transparency ledger showing local vs paid compute, time, tokens, cost, prompts and context. */
export function PipelineLedger({ take }: { take?: DraftTake }) {
  const [open, setOpen] = useState(false);
  if (!take) return null;
  const { stages, totalSeconds, totalUsd, tokens, paidStages, localStages } = summarize(take);
  const totalTokens = tokens.input + tokens.output + tokens.cached;
  if (!stages.length && !totalSeconds && !totalUsd && !totalTokens) return null;

  const pipeline =
    take.trace?.pipeline ??
    (take.animated ? "hybrid" : take.usd !== undefined ? "written" : "drawn");

  return (
    <section
      aria-label="Pipeline ledger"
      className="flex flex-col gap-2 rounded-lg border p-2.5 text-xs"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-foreground">Pipeline</span>
        <Badge variant="outline">{PIPELINE_LABEL[pipeline]}</Badge>
        {totalSeconds > 0 && (
          <span className="text-muted-foreground tabular-nums">
            {elapsed(0, totalSeconds * 1000)}
          </span>
        )}
        {totalTokens > 0 && (
          <span className="text-muted-foreground tabular-nums">
            {formatTokens(totalTokens)} tok
          </span>
        )}
        {totalUsd > 0 && (
          <span className="text-muted-foreground tabular-nums">${totalUsd.toFixed(2)}</span>
        )}
        {stages.length > 0 && (
          <span className="text-muted-foreground">
            {paidStages} paid · {localStages} local
          </span>
        )}
        {stages.length > 0 && (
          <div className="ml-auto">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-expanded={open}
              onClick={() => setOpen((shown) => !shown)}
            >
              {open ? <ChevronDown /> : <ChevronRight />}
              {open ? "Hide stages" : "Stages & prompts"}
            </Button>
          </div>
        )}
      </div>
      {open && stages.length > 0 && (
        <div className="flex flex-col gap-2 pt-1">
          {stages.map((stage) => (
            <StageRow key={`${stage.id}-${stage.label}`} stage={stage} />
          ))}
        </div>
      )}
    </section>
  );
}
