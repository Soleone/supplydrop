import { type ReactNode, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectGroup, SelectItem, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { AnchoredSelectContent, FixedSelectTrigger } from "@/components/variants/select";
import { type Path, type Thing, valueAt } from "@/library";

/** A thing as it stands, and in a game also what is shared. */
export type Editing = {
  thing: Thing;
  shared?: Thing;
  isChanged: (path: Path) => boolean;
  set: (path: Path, value: unknown) => void;
  reset: (path: Path) => void;
};

/** One value. In a game a changed one is marked, says what is shared, and can go back to it. */
function Row({
  label,
  path,
  editing,
  stacked,
  children,
}: {
  label: string;
  path: Path;
  editing: Editing;
  stacked?: boolean;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  const marked = editing.isChanged(path);
  const shared = valueAt(editing.shared, path) as string | number | undefined;
  return (
    <div
      className={
        stacked
          ? "flex min-w-0 flex-col gap-1.5"
          : "grid grid-cols-[7rem_minmax(0,1fr)] items-center gap-x-3 border-t py-2"
      }
    >
      <label
        htmlFor={id}
        className={`text-sm ${marked ? "font-medium text-primary" : "text-muted-foreground"}`}
      >
        {label}
      </label>
      {children(id)}
      {marked && (
        <p className="col-start-2 flex items-center text-xs text-muted-foreground">
          <span className="line-clamp-1">Shared: {shared ?? "nothing"}</span>
          <Button
            variant="link"
            size="xs"
            aria-label={`Reset ${label}`}
            onClick={() => editing.reset(path)}
          >
            Reset
          </Button>
        </p>
      )}
    </div>
  );
}

type FieldProps = { label: string; path: Path; editing: Editing };

export function NumberField({
  label,
  unit,
  path,
  editing,
  stacked,
}: FieldProps & { unit?: string; stacked?: boolean }) {
  const value = Number(valueAt(editing.thing, path) ?? 0);
  // What is being typed may be no number yet, such as an emptied field.
  const [typed, setTyped] = useState<{ text: string; for: number }>();
  return (
    <Row label={label} path={path} editing={editing} stacked={stacked}>
      {(id) => (
        <span className="flex items-center gap-2 text-sm">
          <Input
            id={id}
            type="number"
            min="0"
            step="any"
            className="max-w-28"
            value={typed && typed.for === value ? typed.text : value}
            onChange={({ target }) => {
              const next = target.valueAsNumber;
              const valid = next >= 0;
              setTyped({ text: target.value, for: valid ? next : value });
              if (valid) editing.set(path, next);
            }}
            onBlur={() => setTyped(undefined)}
          />
          <span className="text-muted-foreground">{unit}</span>
        </span>
      )}
    </Row>
  );
}

export function TextField({ label, path, editing, long }: FieldProps & { long?: boolean }) {
  const value = (valueAt(editing.thing, path) as string | undefined) ?? "";
  const Field = long ? Textarea : Input;
  return (
    <Row label={label} path={path} editing={editing}>
      {(id) => (
        <Field
          id={id}
          value={value}
          onChange={({ target }: { target: { value: string } }) =>
            editing.set(path, target.value || undefined)
          }
        />
      )}
    </Row>
  );
}

const NOTHING = "nothing";

export function LootField({ tables, editing }: { tables: string[]; editing: Editing }) {
  const path = ["rules", "loot"];
  const items = [
    { value: NOTHING, label: "Nothing" },
    ...tables.map((table) => ({ value: table, label: table })),
  ];
  return (
    <Row label="Drops" path={path} editing={editing}>
      {(id) => (
        <Select
          items={items}
          value={(valueAt(editing.thing, path) as string) ?? NOTHING}
          onValueChange={(next) => editing.set(path, next === NOTHING ? undefined : next)}
        >
          <FixedSelectTrigger id={id}>
            <SelectValue />
          </FixedSelectTrigger>
          <AnchoredSelectContent>
            <SelectGroup>
              {items.map(({ value, label }) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectGroup>
          </AnchoredSelectContent>
        </Select>
      )}
    </Row>
  );
}
