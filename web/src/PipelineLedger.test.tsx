import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vite-plus/test";
import type { DraftTake } from "@/api";
import { PipelineLedger } from "@/PipelineLedger";

const sampleTake: DraftTake = {
  id: "take-1",
  seconds: 420,
  usd: 1.85,
  tokens: { input: 24000, output: 6500, cached: 80000 },
  trace: {
    pipeline: "written",
    stages: [
      {
        id: "blender_agent",
        label: "Model, shade & rig in Blender (claude-opus-5-6)",
        compute: "paid_llm",
        provider: "claude",
        model: "claude-opus-5-6",
        effort: "medium",
        seconds: 400,
        tokens: { input: 24000, output: 6500, cached: 80000 },
        usd: 1.85,
        prompt: "Build a Mire Toad in Blender",
        context: [
          { label: "Core brief", source: "mesh/llm/brief.md", chars: 2621 },
          { label: "Gotchas playbook", source: "mesh/llm/gotchas.md", chars: 2430 },
        ],
      },
      {
        id: "qa_export",
        label: "Bake textures, export GLB & QA lint",
        compute: "local_cpu",
        provider: "blender",
        model: "blender-5.3",
        seconds: 20,
        metrics: { triangles: 46906, maxStretch: 1.24, lowestZ: 0 },
      },
    ],
  },
};

test("generate.pipeline-ledger: summarizes mode, time, tokens, cost and paid/local stage split", () => {
  const html = renderToStaticMarkup(<PipelineLedger take={sampleTake} />);
  expect(html).toContain("Language model");
  expect(html).toContain("110.5k tok");
  expect(html).toContain("$1.85");
  expect(html).toContain("1 paid");
  expect(html).toContain("1 local");
  expect(html).toContain("Stages &amp; prompts");
});

test("generate.pipeline-ledger: hides when a take has no timing, cost or trace data", () => {
  expect(renderToStaticMarkup(<PipelineLedger take={{ id: "empty" }} />)).toBe("");
});
