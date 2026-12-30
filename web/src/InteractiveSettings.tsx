import {
  defaultValues,
  type Interactive,
  inUse,
  meshSlots,
  type Placed,
  placedSettings,
  presetSetting,
  type Value,
  type Values,
} from "@soleone/interactives";
import { useState } from "react";
import { RotateCcw } from "lucide-react";
import { Color } from "three";
import { FilterSelect } from "@/FilterSelect";
import { motionKind, type MotionPreset } from "@/interactives/motion";
import { unseen } from "@/interactives/behaviors";
import { inputNumber, presetNames } from "@/interactives/settings";
import { MeshChoice } from "@/MeshChoice";
import { IconButton, Tip } from "@/Tip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";

/** Every setting the game's class has, as it declares them, to try out. Nothing here changes the game. */
export function InteractiveSettings({
  thing,
  values,
  changed,
  onAlign,
  onMotion,
  snap,
  onChange,
  onPreview,
}: {
  thing: Interactive;
  values: Values;
  changed: Values;
  onMotion: (kind: MotionPreset | "Clear frame") => boolean;
  onAlign: (open: boolean) => void;
  snap: (onTop: boolean) => Values | undefined;
  onChange: (values: Values) => void;
  onPreview: (values: Values) => void;
}) {
  const [motionFailed, setMotionFailed] = useState(false);
  const [snapFailed, setSnapFailed] = useState(false);
  const own = defaultValues(thing);
  const picker = presetSetting(thing);
  const pickerLabel = thing.settings.find(({ name }) => name === picker)?.label;
  const presets = presetNames(thing);
  const using = picker ? String(values[picker]) : undefined;
  const all = placedSettings(thing.settings).filter(
    ({ path, setting }) => setting.type !== "mesh" && path !== picker,
  );
  const set = (path: string, value: Value) => onChange({ ...values, [path]: value });
  const field = (placed: Placed) => (
    <SettingField
      key={placed.path}
      placed={placed}
      value={values[placed.path]}
      own={own[placed.path]}
      changed={placed.path in changed}
      disabled={
        !inUse(placed, values) ||
        (thing.type === "TentacleSnare" &&
          ((placed.path === "SnapTurns" && values.Attack !== "Grab") ||
            (placed.path === "SpikeFlare" && values.Attack !== "Spike")))
      }
      onChange={(value) => set(placed.path, value)}
      onPreview={(value) => onPreview({ ...values, [placed.path]: value })}
    />
  );
  const slots = meshSlots(thing, values);
  const shown = all.filter(({ setting }) => !unseen(thing.type, setting));
  const hidden = all.filter(
    ({ setting, preset }) => unseen(thing.type, setting) && (!preset || preset === using),
  );
  const transform = shown.filter(({ path }) => path.startsWith("Part."));
  const align = (onTop: boolean) => {
    const next = snap(onTop);
    setSnapFailed(!next);
    if (next) onChange(next);
  };
  const motion =
    thing.type === "MovingPart" && "Part.RelativeLocation" in values ? motionKind(values) : null;
  const ofPreset = shown.filter(({ preset }) => preset && preset === using);
  const groups = (fields: Placed[]) =>
    Object.entries(Object.groupBy(fields, ({ setting }) => setting.category)).map(
      ([category, items]) => (
        <section key={category} className="flex flex-col gap-3 rounded-lg border p-3">
          <h3 className="text-xs font-medium text-muted-foreground">
            {category.split("|").at(-1)}
          </h3>
          {motion && category === "Motion" && (
            <>
              <div role="group" aria-label="Motion preset" className="flex flex-wrap gap-1">
                {(["Swing", "Slide", "Lift"] as const).map((kind) => (
                  <Button
                    key={kind}
                    size="sm"
                    variant={motion === kind ? "default" : "outline"}
                    aria-pressed={motion === kind}
                    onClick={() => setMotionFailed(!onMotion(kind))}
                  >
                    {kind}
                  </Button>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                {motion === "Custom" && "Custom motion. "}Presets replace Moves and Turns.
              </p>
              {(motion === "Slide" || motion === "Lift") && values.Frame && (
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setMotionFailed(!onMotion("Clear frame"))}
                  >
                    Clear frame
                  </Button>
                  <span className="text-xs text-muted-foreground">
                    Offset the closed part to avoid the frame.
                  </span>
                </div>
              )}
              {motionFailed && (
                <p role="status">Wait for the required meshes to load or choose another mesh.</p>
              )}
            </>
          )}
          {items?.map(field)}
        </section>
      ),
    );
  return (
    <>
      {picker && pickerLabel && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-medium">{pickerLabel}</span>
          {presets.length <= 4 ? (
            <div role="group" aria-label={pickerLabel} className="flex flex-wrap gap-1">
              {presets.map((name) => (
                <Button
                  key={name}
                  size="sm"
                  variant={name === using ? "default" : "outline"}
                  aria-pressed={name === using}
                  onClick={() => set(picker, name)}
                >
                  {name}
                </Button>
              ))}
            </div>
          ) : (
            <FilterSelect
              label={pickerLabel}
              items={presets.map((name) => ({ value: name, label: name }))}
              value={using!}
              onChange={(name) => set(picker, name)}
            />
          )}
        </div>
      )}
      {slots.length > 0 && (
        <section className="flex flex-col gap-3 rounded-lg border p-3">
          <h3 className="text-xs font-medium text-muted-foreground">Meshes</h3>
          {slots.map(({ path, label, help }) => (
            <MeshChoice
              key={path}
              label={label}
              help={help}
              value={String(values[path])}
              own={String(own[path])}
              onChange={(mesh) => set(path, mesh)}
            />
          ))}
          {transform.length > 0 && (
            <details onToggle={(event) => onAlign(event.currentTarget.open)}>
              <summary className="cursor-pointer font-medium">Align Part</summary>
              <div className="mt-3 flex flex-col gap-3">
                <p className="text-xs text-muted-foreground">
                  Position the closed part relative to Frame in cm. Zero offset matches mesh
                  origins. Snapping also sets Motion → Pivot at an edge.
                </p>
                <div className="flex flex-wrap gap-1">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => set("Part.RelativeLocation", [0, 0, 0])}
                  >
                    Zero offset
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => align(true)}>
                    Snap on top
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => align(false)}>
                    Center inside
                  </Button>
                </div>
                {snapFailed && <p role="status">Both Frame and Part need a loaded mesh to snap.</p>}
                {transform.map(field)}
              </div>
            </details>
          )}
        </section>
      )}
      {groups(shown.filter(({ preset, path }) => !preset && !path.startsWith("Part.")))}
      {ofPreset.length > 0 && (
        <details className="rounded-lg border p-3">
          <summary className="cursor-pointer font-medium">Kit · {using}</summary>
          <p className="mt-2 text-xs text-muted-foreground">
            Try changes here. Saving to an existing game kit affects every {using} that uses it.
          </p>
          <div className="mt-3 flex flex-col gap-3">{groups(ofPreset)}</div>
        </details>
      )}
      {hidden.length > 0 && (
        <details>
          <summary className="cursor-pointer text-muted-foreground">
            {hidden.length} more in Unreal that don't show here
          </summary>
          <ul className="mt-2 flex flex-col gap-1.5 text-muted-foreground">
            {hidden.map(({ path, setting }) => (
              <li key={path}>
                <span className="text-foreground">{setting.label}</span>
                {setting.help && setting.help !== setting.label && ` · ${firstLine(setting.help)}`}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

const firstLine = (help: string) => help.split("\n")[0];

const axes = { vector: ["X", "Y", "Z"], rotator: ["Roll", "Pitch", "Yaw"] };

const stepFor = (span: number) => (span <= 2 ? 0.01 : span <= 20 ? 0.1 : 1);

function SettingField({
  placed: { setting },
  value,
  own,
  changed,
  disabled,
  onChange,
  onPreview,
}: {
  placed: Placed;
  value: Value;
  own: Value;
  changed: boolean;
  disabled: boolean;
  onChange: (value: Value) => void;
  onPreview: (value: number) => void;
}) {
  const { label, help } = setting;
  // Unreal makes up a tooltip from the name when the class has none.
  const name =
    help && help !== label ? (
      <Tip label={help}>
        <span className="cursor-help underline decoration-dotted underline-offset-4">{label}</span>
      </Tip>
    ) : (
      <span>{label}</span>
    );
  const back = changed && (
    <IconButton label="Back to the game's value" size="icon-xs" onClick={() => onChange(own)}>
      <RotateCcw />
    </IconButton>
  );
  if (setting.type === "switch")
    return (
      <div className="flex items-center justify-between gap-2">
        <span className="flex min-h-6 items-center gap-1">
          {name}
          {back}
        </span>
        <Switch
          aria-label={label}
          checked={value as boolean}
          disabled={disabled}
          onCheckedChange={onChange}
        />
      </div>
    );
  if (setting.type === "vector" || setting.type === "rotator") {
    const parts = value as [number, number, number];
    return (
      <div className="flex flex-col gap-1.5">
        <span className="flex min-h-6 items-center gap-1">
          {name}
          {back}
        </span>
        <div className="grid grid-cols-3 gap-2">
          {axes[setting.type].map((axis, i) => (
            <label key={axis} className="flex min-w-0 flex-col gap-1">
              <span className="text-xs text-muted-foreground">{axis}</span>
              <NumberInput
                label={`${label} ${axis}`}
                value={parts[i]}
                disabled={disabled}
                step={setting.name === "RelativeScale3D" ? 0.01 : 1}
                onChange={(next) => onChange(parts.with(i, next) as typeof parts)}
              />
            </label>
          ))}
        </div>
      </div>
    );
  }
  if (setting.type === "choice" || setting.type === "color")
    return (
      <div className="flex items-center justify-between gap-2">
        <span className="flex min-h-6 items-center gap-1">
          {name}
          {back}
        </span>
        {setting.type === "choice" ? (
          <FilterSelect
            label={label}
            items={setting.options}
            value={value as string}
            onChange={onChange}
          />
        ) : (
          <input
            type="color"
            aria-label={label}
            className="h-7 w-12 cursor-pointer rounded-md border bg-transparent disabled:opacity-50"
            disabled={disabled}
            value={`#${new Color(...(value as [number, number, number])).getHexString()}`}
            onChange={({ target }) =>
              onChange(new Color(target.value).toArray() as [number, number, number])
            }
          />
        )}
      </div>
    );
  if (setting.type !== "number" && setting.type !== "integer") return null;
  const number = value as number;
  const min = setting.sliderMin ?? setting.min ?? 0;
  const max = setting.sliderMax ?? setting.max ?? min + (own ? Math.abs(own as number) * 3 : 10);
  const step = setting.type === "integer" ? 1 : stepFor(max - min);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="flex min-h-6 items-center gap-1">
          {name}
          {back}
        </span>
        <span className="w-20 shrink-0">
          <NumberInput
            label={label}
            value={number}
            disabled={disabled}
            step={step}
            setting={setting}
            onChange={onChange}
          />
        </span>
      </div>
      <Slider
        aria-label={label}
        min={Math.min(min, number)}
        max={Math.max(max, number)}
        step={step}
        disabled={disabled}
        value={[number]}
        onValueChange={(next) => onPreview([next].flat()[0])}
        onValueCommitted={(next) => onChange([next].flat()[0])}
      />
    </div>
  );
}

function NumberInput({
  label,
  value,
  onChange,
  setting,
  ...props
}: {
  label: string;
  value: number;
  disabled: boolean;
  step: number;
  setting?: Placed["setting"];
  onChange: (value: number) => void;
}) {
  const displayed = Math.round(value * 1000) / 1000;
  return (
    <Input
      aria-label={label}
      type="number"
      // Typing goes through values that make no sense yet, so it counts once it is left or Enter is pressed.
      key={value}
      defaultValue={displayed}
      min={setting?.min}
      max={setting?.max}
      onBlur={({ target }) => {
        const typed = target.valueAsNumber;
        if (typed === displayed) return;
        const next = Number.isFinite(typed) ? inputNumber(typed, setting) : value;
        target.value = String(next === value ? displayed : next);
        if (next !== value) onChange(next);
      }}
      onKeyDown={(event) => {
        // The arrows of the field, not those that step to another asset.
        event.stopPropagation();
        if (event.key === "Enter") event.currentTarget.blur();
      }}
      {...props}
    />
  );
}
