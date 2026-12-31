import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group";
import { Select, SelectGroup, SelectItem, SelectValue } from "@/components/ui/select";
import { AnchoredSelectContent, FixedSelectTrigger } from "@/components/variants/select";
import { type Field, type Path, same, type Thing, valueAt } from "@/library";
import { WordPicker } from "@/WordPicker";

/** A thing as it stands, and in a game's version also what is shared. */
export type Editing = {
  thing: Thing;
  shared?: Thing;
  set: (path: Path, value: unknown) => void;
};
const isChanged = ({ thing, shared }: Editing, path: Path) =>
  Boolean(shared) &&
  // An ability that only the game's version has is marked as a whole.
  (path[0] !== "does" || valueAt(shared, path.slice(0, 2)) !== undefined) &&
  !same(valueAt(shared, path), valueAt(thing, path));

/** What a game's own value replaces, with the way back. Nothing when it is the shared one. */
export function Shared({ label, path, editing }: { label: string; path: Path; editing: Editing }) {
  if (!isChanged(editing, path)) return null;
  const shared = valueAt(editing.shared, path);
  return (
    <span className="flex items-center gap-1 text-xs text-muted-foreground">
      {(typeof shared === "string" || typeof shared === "number") && (
        <span className="line-clamp-1">Shared: {shared}</span>
      )}
      <Button
        variant="link"
        size="xs"
        aria-label={`Reset ${label}`}
        onClick={() => editing.set(path, shared)}
      >
        Reset
      </Button>
    </span>
  );
}

/** One value of an ability, as its field says. */
export function AbilityField({
  field,
  path,
  editing,
  choices,
  things,
}: {
  field: Field;
  path: Path;
  editing: Editing;
  /** What the text or choice can be in the game, when it says. */
  choices?: string[];
  things: Thing[];
}) {
  const value = valueAt(editing.thing, path);
  const marked = isChanged(editing, path);
  return (
    <div
      className={`flex min-w-0 flex-col gap-1.5 ${field.type === "place" ? "col-span-full" : ""}`}
    >
      <span
        aria-hidden="true"
        className={`text-sm ${marked ? "font-medium text-primary" : "text-muted-foreground"}`}
      >
        {field.name}
      </span>
      {input()}
      <Shared label={field.name} path={path} editing={editing} />
    </div>
  );

  function input(): ReactNode {
    const set = (next: unknown) => editing.set(path, next);
    if (field.type === "place") {
      if (!Array.isArray(value))
        return (
          <Button variant="outline" className="self-start" onClick={() => set([0, 0, 0])}>
            Set a place
          </Button>
        );
      return (
        <span className="flex flex-wrap items-center gap-2">
          {["Forward", "Right", "Up"].map((axis, index) => (
            <span key={axis} className="w-32">
              <NumberInput
                label={`${field.name}, ${axis.toLowerCase()}`}
                unit={`m ${axis.toLowerCase()}`}
                value={value[index]}
                signed
                onChange={(next) =>
                  set(value.map((each: number, at) => (at === index ? next : each)))
                }
              />
            </span>
          ))}
          {field.optional && (
            <Button variant="ghost" onClick={() => set(undefined)}>
              Take it out
            </Button>
          )}
        </span>
      );
    }
    if (field.type === "thing") {
      const chosen = things.find(({ id }) => id === value);
      return (
        <WordPicker
          title={field.name}
          placeholder="Find an interactive"
          items={things.map(({ id, name }) => ({ value: id, label: name }))}
          value={value as string}
          trigger={
            <Button
              variant="outline"
              className="justify-start"
              aria-label={`${field.name}: ${chosen?.name ?? "none"}`}
            />
          }
          onPick={set}
        >
          <span className="truncate">{chosen?.name ?? (value as string) ?? "Choose one"}</span>
        </WordPicker>
      );
    }
    const options = field.type === "choice" ? field.options : field.type === "text" && choices;
    if (options)
      return (
        <Select value={(value as string) ?? null} onValueChange={set}>
          <FixedSelectTrigger aria-label={field.name}>
            <SelectValue placeholder="Choose one" />
          </FixedSelectTrigger>
          <AnchoredSelectContent>
            <SelectGroup>
              {options.map((option) => (
                <SelectItem key={option} value={option}>
                  {option}
                  {field.type === "choice" && choices && !choices.includes(option) && (
                    <span className="text-muted-foreground">, not in this game yet</span>
                  )}
                </SelectItem>
              ))}
            </SelectGroup>
          </AnchoredSelectContent>
        </Select>
      );
    if (field.type === "text")
      return (
        <Input
          aria-label={field.name}
          value={(value as string) ?? ""}
          onChange={(event) => set(event.currentTarget.value || undefined)}
        />
      );
    return (
      <NumberInput
        label={field.name}
        unit={field.unit}
        value={value as number | undefined}
        onChange={set}
      />
    );
  }
}

export function NumberInput({
  label,
  unit,
  value,
  signed,
  onChange,
}: {
  label: string;
  unit?: string;
  value?: number;
  signed?: boolean;
  onChange: (value: number) => void;
}) {
  // What is being typed may be no number yet, such as an emptied field.
  const [typed, setTyped] = useState<{ text: string; for?: number }>();
  return (
    <InputGroup>
      <InputGroupInput
        type="number"
        aria-label={label}
        min={signed ? undefined : 0}
        step="any"
        value={typed && typed.for === value ? typed.text : (value ?? "")}
        onChange={({ currentTarget }) => {
          const next = currentTarget.valueAsNumber;
          const valid = Number.isFinite(next) && (signed || next >= 0);
          setTyped({ text: currentTarget.value, for: valid ? next : value });
          if (valid) onChange(next);
        }}
        onBlur={() => setTyped(undefined)}
      />
      {unit && (
        <InputGroupAddon align="inline-end">
          <InputGroupText>{unit}</InputGroupText>
        </InputGroupAddon>
      )}
    </InputGroup>
  );
}
