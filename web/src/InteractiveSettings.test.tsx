import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vite-plus/test";
import { TooltipProvider } from "@/components/soleone/tooltip/tooltip";
import { InteractiveSettings } from "./InteractiveSettings";
import catalog from "./interactives/fixtures/catalog.json";
import {
  changedValues,
  defaultValues,
  type Interactive,
  type Values,
} from "./interactives/settings";

function inspector(name: string, edits: Values = {}) {
  const thing = catalog.assets.find((asset) => asset.name === name)!.metadata
    .interactive as unknown as Interactive;
  const values = { ...defaultValues(thing), ...edits };
  return renderToStaticMarkup(
    <TooltipProvider>
      <InteractiveSettings
        thing={thing}
        values={values}
        changed={changedValues(thing, values)}
        onChange={vi.fn()}
        onPreview={vi.fn()}
      />
    </TooltipProvider>,
  );
}

test("preview.interactive-settings: the inspector uses Unreal property names and categories", () => {
  const strand = inspector("BP_HangingStrand", { Strand: "rope" });
  expect(strand).toContain('aria-label="Strand"');
  expect(strand).toContain(">rope</button>");
  expect(strand).toContain(">Swing</h3>");
  expect(strand).toContain(">Load Weight<");
  expect(inspector("BP_Trapdoor")).toContain(">Motion</h3>");
});

test("preview.interactive-mesh: the free end takes a library mesh before tuning and disappears when tied", () => {
  const strand = inspector("BP_HangingStrand", { LoadMesh: "Props\n/Game/SM_Lamp.SM_Lamp" });
  expect(strand).toContain("SM_Lamp");
  expect(strand.indexOf(">Load Mesh<")).toBeGreaterThan(0);
  expect(strand.indexOf(">Load Mesh<")).toBeLessThan(strand.indexOf(">Length<"));
  expect(inspector("BP_HangingStrand", { bTied: true })).not.toContain(">Load Mesh<");
});
