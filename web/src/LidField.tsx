import type { Lid } from "@/api";
import { Input } from "@/components/ui/input";
import { FilterSelect } from "@/FilterSelect";
import { Switch } from "@/components/ui/switch";

const sides = [
  { value: "", label: "Found" },
  { value: "-y", label: "Front" },
  { value: "x", label: "Right" },
  { value: "y", label: "Back" },
  { value: "-x", label: "Left" },
];

/** Whether a chest opens, where its lid begins and which side has the lock. */
export function LidField({
  value,
  made,
  onChange,
}: {
  value: Lid | null | undefined;
  /** Where the lid of the game mesh on screen begins. */
  made: Lid | undefined;
  onChange: (value: Lid | null) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5 text-sm">
      <label className="flex items-center justify-between gap-2">
        <span className="font-medium">Lid opens</span>
        <Switch checked={Boolean(value)} onCheckedChange={(on) => onChange(on ? {} : null)} />
      </label>
      {value && (
        <details>
          <summary className="cursor-pointer text-muted-foreground">If it opens wrong</summary>
          <div className="mt-2 flex flex-col gap-2">
            <label className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">Begins at % of the height</span>
              <Input
                type="number"
                min={20}
                max={95}
                step={0.5}
                className="w-20"
                placeholder={made?.seam ? String(Math.round(made.seam * 1000) / 10) : "Found"}
                value={value.seam ? Math.round(value.seam * 1000) / 10 : ""}
                onChange={({ target }) =>
                  onChange({
                    ...value,
                    seam: target.value ? Number(target.value) / 100 : undefined,
                  })
                }
              />
            </label>
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">Lock, seen on the full mesh</span>
              <FilterSelect
                label="Which side has the lock"
                items={sides}
                value={value.front ?? ""}
                onChange={(front) =>
                  onChange({ ...value, front: (front || undefined) as Lid["front"] })
                }
              />
            </div>
          </div>
        </details>
      )}
      <p className="text-xs text-muted-foreground">
        For a closed chest or box. The lid is cut off and both parts get an inside.
      </p>
    </div>
  );
}
