import { Trash2 } from "lucide-react";
import type { CSSProperties } from "react";
import { AbilityIcon } from "@/AbilityIcon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  type Ability,
  type Does,
  inWords,
  type LibraryGame,
  slug,
  type Thing,
  whenInWords,
} from "@/library";
import { AbilityField, type Editing, Shared } from "@/ThingFields";
import { IconButton } from "@/Tip";
import { motionOf, TrapView } from "@/TrapView";
import { WordPicker } from "@/WordPicker";

/** One thing it does: when, what happens, and its numbers. */
export function AbilityCard({
  name,
  does,
  ability,
  editing,
  explained,
  whens,
  things,
  game,
  onRename,
}: {
  /** What the entry is called, which is the ability's id when it has one of them. */
  name: string;
  does: Does;
  /** Undefined when the library doesn't have it. */
  ability?: Ability;
  editing: Editing;
  /** Says what the ability means, once for all entries that have it. */
  explained: boolean;
  whens: string[];
  things: Thing[];
  game?: LibraryGame;
  /** Until it is saved. Then games and their animations know it by its name. */
  onRename?: (name: string) => void;
}) {
  const path = ["does", name];
  const called = ability?.name ?? does.ability;
  const several =
    Object.values(editing.thing.does ?? {}).filter((each) => each.ability === does.ability).length >
    1;
  const title = several || name !== does.ability ? inWords(name) : called;
  const motion = motionOf(does);
  const fields = Object.entries(ability?.fields ?? {});
  return (
    <li className="overflow-hidden rounded-xl border bg-card">
      <div className={`flex gap-3 p-4 ${explained ? "items-start" : "items-center"}`}>
        <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/12 text-primary">
          <AbilityIcon name={ability?.icon} className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <WordPicker
              title={`When does it ${called.toLowerCase()}?`}
              placeholder="Find or write a moment"
              items={whens.map((when) => ({ value: when, label: whenInWords(when) }))}
              value={does.when}
              trigger={<Button variant="outline" size="sm" />}
              onPick={(when) => editing.set([...path, "when"], when)}
              onNew={(words) =>
                editing.set([...path, "when"], words.toLowerCase().replace(/^when\s+/, ""))
              }
              newLabel={(words) => whenInWords(words.toLowerCase().replace(/^when\s+/, ""))}
            >
              {whenInWords(does.when)}
            </WordPicker>
            {several && onRename ? (
              <span className="w-36">
                <Input
                  key={name}
                  aria-label="Its name"
                  defaultValue={inWords(name)}
                  onBlur={({ currentTarget }) => {
                    const next = slug(currentTarget.value);
                    if (next && next !== name) onRename(next);
                    else currentTarget.value = inWords(name);
                  }}
                />
              </span>
            ) : (
              <h3 className="font-medium">{title}</h3>
            )}
            {title !== called && <span className="text-sm text-muted-foreground">{called}</span>}
            {editing.shared && !editing.shared.does?.[name] && (
              <Badge variant="outline">Only here</Badge>
            )}
            <Shared label="when" path={[...path, "when"]} editing={editing} />
          </div>
          {(explained || !ability) && (
            <p className="mt-1.5 max-w-prose text-sm text-muted-foreground">
              {ability?.means ?? "The library doesn't have this ability."}
            </p>
          )}
        </div>
        <IconButton
          label={`Remove ${title}`}
          size="icon-sm"
          onClick={() => editing.set(path, undefined)}
        >
          <Trash2 />
        </IconButton>
      </div>
      {fields.length > 0 && (
        <div className="border-t bg-background/40 p-4 sm:pl-17">
          <div className="grid grid-cols-2 gap-x-3 gap-y-4 sm:grid-cols-3">
            {fields.map(([id, field]) => (
              <AbilityField
                key={id}
                field={field}
                path={[...path, "values", id]}
                editing={editing}
                choices={game?.choices[`${does.ability}.${id}`]}
                things={things}
              />
            ))}
          </div>
          {does.ability === "strike" && <Timing does={does} all={editing.thing.does!} />}
          {motion && (
            <div className="mt-4 max-w-sm overflow-hidden rounded-lg">
              <TrapView trap={motion} />
            </div>
          )}
        </div>
      )}
    </li>
  );
}

const phases = [
  ["windup", "Windup", "bg-muted-foreground/40"],
  ["active", "Hits for", "bg-primary"],
  ["recovery", "Recovery", "bg-muted-foreground/20"],
] as const;
const lasts = ({ values = {} }: Does) =>
  phases.reduce((sum, [id]) => sum + (Number(values[id]) || 0), 0);

/** A strike's phases, as long as they take next to the thing's longest strike. */
function Timing({ does, all }: { does: Does; all: Record<string, Does> }) {
  const longest = Math.max(
    ...Object.values(all)
      .filter(({ ability }) => ability === "strike")
      .map(lasts),
    1,
  );
  return (
    <>
      <div
        role="img"
        aria-label={phases
          .map(([id, name]) => `${name} ${Number(does.values?.[id])} ms`)
          .join(", ")}
        className="mt-4 flex h-2 w-[calc(var(--length)*100%)] gap-0.5 overflow-hidden rounded-full"
        style={{ "--length": lasts(does) / longest } as CSSProperties}
      >
        {phases.map(([id, , color]) => (
          <span
            key={id}
            className={`grow-(--length) basis-0 ${color}`}
            style={{ "--length": Number(does.values?.[id]) || 0 } as CSSProperties}
          />
        ))}
      </div>
      <p className="mt-2 text-xs text-muted-foreground tabular-nums">
        {lasts(does) / 1000} s in all. The bright part is when it can hit.
      </p>
    </>
  );
}
