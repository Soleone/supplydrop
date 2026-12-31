import type { GenerationModel } from "@/api";
import { Checkbox } from "@/components/ui/checkbox";
import { ModelField } from "@/ModelField";

/** Picks one image model, with optional extra providers to draw side by side and compare. */
export function ImageModelsField({
  label,
  models,
  value,
  extra,
  onChange,
  onExtra,
}: {
  label: string;
  models: GenerationModel[];
  value: string;
  extra: string[];
  onChange: (value: string) => void;
  onExtra: (extra: string[]) => void;
}) {
  const others = models.filter((model) => model.on && model.id !== value);
  const activeExtra = extra.filter((id) => others.some((model) => model.id === id));

  return (
    <div className="flex flex-col gap-2.5">
      <ModelField
        label={label}
        models={models}
        value={value}
        onChange={(next) => {
          onChange(next);
          if (activeExtra.includes(next)) onExtra(activeExtra.filter((id) => id !== next));
        }}
      />
      {others.length > 0 && (
        <div className="flex flex-col gap-1.5 text-sm">
          <span className="text-xs text-muted-foreground">Also compare side by side</span>
          <div className="flex flex-wrap gap-x-4 gap-y-1.5">
            {others.map((model) => (
              <label key={model.id} className="flex items-center gap-2">
                <Checkbox
                  checked={activeExtra.includes(model.id)}
                  onCheckedChange={(checked) =>
                    onExtra(
                      checked
                        ? [...activeExtra, model.id]
                        : activeExtra.filter((id) => id !== model.id),
                    )
                  }
                />
                {model.label}
              </label>
            ))}
          </div>
          {activeExtra.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Draws from each selected provider in parallel so you can pick the best one.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
