import { Hammer, Plus, Search, Trash2 } from "lucide-react";
import { useState } from "react";
import { AbilityIcon } from "@/AbilityIcon";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Popover, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { PickerContent } from "@/components/variants/picker";
import { type Ability, type LibraryGame, slug } from "@/library";
import { IconButton } from "@/Tip";

/** Finds an ability by its name or by what happens. */
export function AbilityPicker({
  abilities,
  game,
  first,
  onPick,
  onNew,
}: {
  abilities: Ability[];
  game?: LibraryGame;
  /** The thing does nothing yet. */
  first: boolean;
  onPick: (ability: Ability) => void;
  onNew: (name: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  const listed = abilities.filter(({ name, means }) =>
    words.every((word) => `${name} ${means}`.toLowerCase().includes(word)),
  );
  const pick = (ability: Ability) => {
    onPick(ability);
    setOpen(false);
  };
  const make = () => {
    onNew(typed.trim());
    setOpen(false);
  };
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setTyped("");
      }}
    >
      <PopoverTrigger
        render={
          <button
            type="button"
            className={`flex w-full items-center gap-3 rounded-xl border border-dashed border-input px-4 text-left text-sm font-medium transition-colors outline-none hover:border-ring hover:bg-card focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-expanded:border-ring aria-expanded:bg-card ${first ? "py-6" : "py-3"}`}
          />
        }
      >
        <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted">
          <Plus className="size-5" />
        </span>
        <span>
          Add an ability
          {first && (
            <span className="mt-0.5 block font-normal text-muted-foreground">
              Heal, throw, freeze, or something of your own. Stack as many as you like.
            </span>
          )}
        </span>
      </PopoverTrigger>
      <PickerContent kind="list">
        <PopoverTitle className="sr-only">Add an ability</PopoverTitle>
        <InputGroup>
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            aria-label="Search abilities"
            placeholder={`Search ${abilities.length} abilities, by name or what happens…`}
            value={typed}
            onChange={(event) => setTyped(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              if (listed[0]) pick(listed[0]);
              else make();
            }}
          />
        </InputGroup>
        <div className="max-h-80 overflow-y-auto">
          {listed.map((ability) => (
            <button
              key={ability.id}
              type="button"
              onClick={() => pick(ability)}
              className="flex w-full items-center gap-3 rounded-lg p-2 text-left outline-none hover:bg-accent focus-visible:bg-accent"
            >
              <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-primary">
                <AbilityIcon name={ability.icon} className="size-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{ability.name}</span>
                <span className="block truncate text-muted-foreground">{ability.means}</span>
              </span>
              {game && !game.error && !game.can[ability.id] && (
                <Hammer
                  role="img"
                  aria-label={`Not built in ${game.name} yet`}
                  className="size-3.5 shrink-0 text-warning"
                />
              )}
            </button>
          ))}
        </div>
        <Button variant="outline" size="lg" onClick={make}>
          <Plus data-icon="inline-start" />
          <span className="truncate">
            {typed.trim() ? `New ability “${typed.trim()}”` : "Something new"}
          </span>
        </Button>
      </PickerContent>
    </Popover>
  );
}

const row = "grid grid-cols-[minmax(0,1fr)_5rem_5rem_1.75rem] items-center gap-2";
type Number = { name: string; unit: string; start: number };

/** An ability in the user's own words, for every thing to use. */
export function AbilityForm({
  name: start,
  abilities,
  onAdd,
  onCancel,
}: {
  name: string;
  abilities: Ability[];
  /** Resolves to what went wrong, if anything. */
  onAdd: (ability: Ability) => Promise<string | undefined>;
  onCancel: () => void;
}) {
  const [name, setName] = useState(start);
  const [means, setMeans] = useState("");
  const [numbers, setNumbers] = useState<Number[]>([{ name: "", unit: "", start: 1 }]);
  const [failed, setFailed] = useState<string>();
  const [saving, setSaving] = useState(false);
  const edit = (index: number, change: Partial<Number>) =>
    setNumbers((all) => all.map((each, at) => (at === index ? { ...each, ...change } : each)));
  const id = slug(name);
  const taken = abilities.some((each) => each.id === id);
  return (
    <form
      className="flex flex-col gap-5 rounded-xl border border-ring bg-card p-5"
      onSubmit={async (event) => {
        event.preventDefault();
        setSaving(true);
        setFailed(
          await onAdd({
            id,
            name: name.trim(),
            means: means.trim(),
            fields: Object.fromEntries(
              numbers
                .filter((each) => slug(each.name))
                .map(({ name: called, unit, start: from }) => [
                  slug(called),
                  { name: called.trim(), ...(unit.trim() && { unit: unit.trim() }), start: from },
                ]),
            ),
          }),
        );
        setSaving(false);
      }}
    >
      <div>
        <h3 className="font-medium">New ability</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Say it in your own words. Every other thing can use it too, and an agent builds it from
          this.
        </p>
      </div>
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Name
        <Input
          required
          autoFocus={!start}
          placeholder="Turn to stone"
          value={name}
          onChange={(event) => setName(event.currentTarget.value)}
        />
        {taken && (
          <span className="font-normal text-destructive">There is already one called that.</span>
        )}
      </label>
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        What happens?
        <Textarea
          required
          autoFocus={Boolean(start)}
          placeholder="They turn grey and can't move. One hard hit breaks them for good."
          value={means}
          onChange={(event) => setMeans(event.currentTarget.value)}
        />
      </label>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-sm font-medium">Numbers you want to set</legend>
        {numbers.length > 0 && (
          <div aria-hidden="true" className={`${row} text-xs text-muted-foreground`}>
            <span>What</span>
            <span>Starts at</span>
            <span>Unit</span>
          </div>
        )}
        {numbers.map((each, index) => (
          <div key={index} className={row}>
            <Input
              aria-label="What it is"
              placeholder="Lasts"
              value={each.name}
              onChange={(event) => edit(index, { name: event.currentTarget.value })}
            />
            <Input
              aria-label="Starts at"
              type="number"
              min={0}
              step="any"
              value={each.start}
              onChange={(event) => edit(index, { start: event.currentTarget.valueAsNumber || 0 })}
            />
            <Input
              aria-label="Unit"
              placeholder="s"
              value={each.unit}
              onChange={(event) => edit(index, { unit: event.currentTarget.value })}
            />
            <IconButton
              type="button"
              label="Remove this number"
              size="icon-sm"
              onClick={() => setNumbers((all) => all.filter((_, at) => at !== index))}
            >
              <Trash2 />
            </IconButton>
          </div>
        ))}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="self-start"
          onClick={() => setNumbers((all) => [...all, { name: "", unit: "", start: 1 }])}
        >
          <Plus data-icon="inline-start" /> Another number
        </Button>
      </fieldset>
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          {failed}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={saving || taken || !id}>
          Add ability
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
