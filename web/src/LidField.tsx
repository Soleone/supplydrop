import type { Lid } from "@/api";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";

/** Whether a chest opens, and where its lid begins. */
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
              onChange({ ...value, seam: target.value ? Number(target.value) / 100 : undefined })
            }
          />
        </label>
      )}
      <p className="text-xs text-muted-foreground">
        For a closed chest or box. The lid is cut off and both parts get an inside.
      </p>
    </div>
  );
}
