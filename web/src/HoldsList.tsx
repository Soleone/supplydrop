import { Dices, Package, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Holding, LibraryGame, Thing } from "@/library";
import { type Editing, NumberInput, Shared } from "@/ThingFields";
import { IconButton } from "@/Tip";
import { WordPicker } from "@/WordPicker";

const kinds = ["thing", "item", "loot"] as const;

/** What it gives when it dies, opens or breaks. A game's version can also name that game's own things and loot tables. */
export function HoldsList({
  editing,
  things,
  game,
}: {
  editing: Editing;
  things: Thing[];
  /** The one whose version is being edited. */
  game?: LibraryGame;
}) {
  const holds = editing.thing.holds ?? [];
  const set = (next: Holding[]) =>
    // A game that takes the shared list away holds an empty one, since leaving it out would bring the shared one back.
    editing.set(["holds"], next.length || editing.shared?.holds ? next : undefined);
  const choices = [
    ...things.map(({ id, name }) => ({ value: `thing ${id}`, label: name })),
    ...(["item", "loot"] as const).flatMap((kind) =>
      (game?.choices[`holds.${kind}`] ?? []).map((id) => ({ value: `${kind} ${id}`, label: id })),
    ),
  ];
  const add = (picked: string) => {
    const [kind, id] = picked.split(" ");
    set([...holds, { [kind]: id }]);
  };
  return (
    <section className="flex flex-col items-start gap-3">
      <h2 className="font-heading text-lg font-medium">What it holds</h2>
      {holds.length > 0 && (
        <ul className="flex w-full flex-col divide-y rounded-xl border bg-card">
          {holds.map((line, at) => {
            const kind = kinds.find((each) => line[each] !== undefined)!;
            const id = line[kind]!;
            const name = (kind === "thing" && things.find((each) => each.id === id)?.name) || id;
            return (
              // Two lines can be alike, and a line has no state of its own.
              <li key={`${at} ${id}`} className="flex min-h-14 items-center gap-3 px-4 py-2">
                <span className="text-muted-foreground">
                  {kind === "loot" ? <Dices className="size-5" /> : <Package className="size-5" />}
                </span>
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{name}</span>
                {kind === "loot" ? (
                  <span className="text-sm text-muted-foreground">rolled once</span>
                ) : (
                  <span className="w-20">
                    <NumberInput
                      label={`How many of ${name}`}
                      value={line.count ?? 1}
                      onChange={(count) =>
                        Number.isInteger(count) &&
                        count > 0 &&
                        set(holds.with(at, { [kind]: id, ...(count > 1 && { count }) }))
                      }
                    />
                  </span>
                )}
                <IconButton
                  label={`Take out ${name}`}
                  size="icon-sm"
                  onClick={() => set(holds.toSpliced(at, 1))}
                >
                  <Trash2 />
                </IconButton>
              </li>
            );
          })}
        </ul>
      )}
      <WordPicker
        title="Add to what it holds"
        placeholder={game ? "Find a thing or loot table" : "Find an interactive"}
        items={choices}
        trigger={<Button variant="outline" />}
        onPick={add}
      >
        <Plus data-icon="inline-start" /> {holds.length ? "Add another" : "Add a thing"}
      </WordPicker>
      <Shared label="what it holds" path={["holds"]} editing={editing} />
    </section>
  );
}
