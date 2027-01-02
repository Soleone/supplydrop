import { Segments } from "@/Segments";

/** From a drawn picture, or written as code by a language model. */
export type Method = "drawn" | "written";
export type Methods = Record<Method, boolean>;

export const lastMethod = (): Method =>
  localStorage.getItem("buildMethod") === "drawn" ? "drawn" : "written";

/** How an asset is built, where there is a choice. */
export function MethodField({
  methods,
  value,
  onChange,
}: {
  methods: Methods;
  value: Method;
  onChange: (method: Method) => void;
}) {
  if (!methods.drawn || !methods.written) return null;
  return (
    <div className="flex flex-col gap-1.5">
      <Segments
        label="Pipeline"
        items={[
          { value: "written", label: "Language model (Recommended)" },
          { value: "drawn", label: "Mesh model (Local GPU)" },
        ]}
        value={value}
        onChange={(next) => {
          localStorage.setItem("buildMethod", next);
          onChange(next);
        }}
      />
      <p className="text-xs text-muted-foreground">
        {value === "written"
          ? "Paid LLM writes Blender code, bakes PBR textures, rigs and animates with QA checks. Highest quality, no local GPU needed."
          : "Draws a picture and builds the mesh on your local GPU with low token spend. You can still add LLM animations afterwards."}
      </p>
    </div>
  );
}
