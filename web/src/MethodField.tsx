import { Segments } from "@/Segments";

/** From a drawn picture, or written as code by a language model. */
export type Method = "drawn" | "written";
export type Methods = Record<Method, boolean>;

export const lastMethod = (): Method =>
  localStorage.getItem("buildMethod") === "written" ? "written" : "drawn";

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
        label="Built by"
        items={[
          { value: "drawn", label: "Mesh model" },
          { value: "written", label: "Language model" },
        ]}
        value={value}
        onChange={(next) => {
          localStorage.setItem("buildMethod", next);
          onChange(next);
        }}
      />
      <p className="text-xs text-muted-foreground">
        {value === "written"
          ? "Writes Blender code, looks at what it makes and improves it. Needs no graphics card. Best at hard surfaces, moving parts and animals."
          : "Draws a picture first and builds it in 3D on your graphics card."}
      </p>
    </div>
  );
}
