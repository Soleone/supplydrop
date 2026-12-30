import { Bot, Check, Copy, Hammer, PackagePlus, RefreshCw, Terminal } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { PickerContent } from "@/components/variants/picker";
import {
  type Ability,
  commandOf,
  fieldInWords,
  type GameThing,
  type LibraryGame,
  same,
  type Thing,
  unbuilt,
} from "@/library";

const say = (value: unknown) =>
  value === undefined
    ? "nothing"
    : typeof value === "string" || typeof value === "number"
      ? value
      : "changed";

/** What one game makes of the thing: whether it uses it, how far behind it is, and which abilities it lacks. */
export function ThingInGame({
  thing,
  used,
  game,
  abilities,
  own,
  unsaved,
  busy,
  onAccept,
  onOwn,
}: {
  thing: Thing;
  used?: GameThing;
  game: LibraryGame;
  abilities: Ability[];
  /** The game's version is the one being edited. */
  own: boolean;
  unsaved: boolean;
  busy: boolean;
  onAccept: () => void;
  onOwn: (own: boolean) => void;
}) {
  const nameOf = (id: string) => abilities.find((ability) => ability.id === id)?.name ?? id;
  const missing = game.error ? [] : unbuilt(thing, game);
  const briefs = game.toBuild.filter(({ ability }) => missing.includes(ability));
  const hasOwn = Boolean(used && !same({ ...used.base, id: used.id }, used.thing));
  return (
    <section className="flex flex-col gap-3">
      <h2 className="font-heading text-lg font-medium">In {game.name}</h2>
      <div className="flex flex-col divide-y rounded-xl border bg-card">
        {game.error && (
          <p role="alert" className="p-4 text-sm text-destructive">
            {game.error}
          </p>
        )}
        {!used ? (
          <Line
            icon={<PackagePlus className="size-5" />}
            tone="plain"
            title={`${game.name} doesn't use it yet`}
            action={
              <Button disabled={busy || unsaved} onClick={onAccept}>
                Add to {game.name}
              </Button>
            }
          >
            {unsaved
              ? "Save it first."
              : "It keeps a copy, so later changes here reach it only when you say so."}
          </Line>
        ) : used.news.length ? (
          <Line
            icon={<RefreshCw className="size-5" />}
            tone="waiting"
            title={`${game.name} still has the older version`}
            action={
              <Button disabled={busy || unsaved} onClick={onAccept}>
                Update {game.name}
              </Button>
            }
          >
            <ul>
              {used.news.map(({ field, before, after }) => (
                <li key={field}>
                  {fieldInWords(
                    field,
                    { ...used.base, does: { ...used.base.does, ...thing.does } },
                    abilities,
                  )}
                  : {say(before)} → {say(after)}
                </li>
              ))}
            </ul>
          </Line>
        ) : (
          <Line
            icon={<Check className="size-5" />}
            tone="done"
            title={
              hasOwn
                ? `${game.name} uses it with changes of its own`
                : `${game.name} uses it as it is`
            }
          >
            {hasOwn
              ? "They stay when the shared one changes."
              : "It can also have numbers of its own."}
          </Line>
        )}
        {missing.length > 0 && (
          <Line
            icon={<Hammer className="size-5" />}
            tone="waiting"
            title="Not all of it works there yet"
            action={
              <Told
                title="What the agent gets"
                note="It builds each ability once. Everything that uses it works from then on."
                text={briefs.map(({ brief }) => brief).join("\n\n---\n\n") || "Save it first."}
              >
                <Bot data-icon="inline-start" /> Let an agent build{" "}
                {missing.length > 1 ? "them" : "it"}
              </Told>
            }
          >
            <span className="flex flex-wrap items-center gap-1.5">
              Still to build
              {missing.map((id) => (
                <Badge key={id} variant="outline">
                  {nameOf(id)}
                </Badge>
              ))}
            </span>
          </Line>
        )}
        <div className="flex flex-wrap gap-2 p-3">
          {used && (
            <Button variant="ghost" size="sm" onClick={() => onOwn(!own)}>
              {own ? "Back to the shared version" : `Change it only for ${game.name}`}
            </Button>
          )}
          {!own && (
            <Told
              quiet
              title="How an agent makes this thing"
              note="The form and the command do the same. The agent in Supplydrop can do it too."
              text={commandOf(thing)}
            >
              <Terminal data-icon="inline-start" /> Command
            </Told>
          )}
        </div>
      </div>
    </section>
  );
}

const tones = {
  plain: "bg-muted text-muted-foreground",
  waiting: "bg-warning/12 text-warning",
  done: "bg-success/12 text-success",
};

function Line({
  icon,
  tone,
  title,
  action,
  children,
}: {
  icon: ReactNode;
  tone: keyof typeof tones;
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3 p-4">
      <span className={`grid size-10 shrink-0 place-items-center rounded-lg ${tones[tone]}`}>
        {icon}
      </span>
      <div className="min-w-48 flex-1 text-sm">
        <p className="font-medium">{title}</p>
        <div className="mt-0.5 text-muted-foreground">{children}</div>
      </div>
      {action}
    </div>
  );
}

/** Text to hand to an agent, behind a button. */
function Told({
  title,
  note,
  text,
  quiet,
  children,
}: {
  title: string;
  note: string;
  text: string;
  quiet?: boolean;
  children: ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <Popover onOpenChange={() => setCopied(false)}>
      <PopoverTrigger
        render={<Button variant={quiet ? "ghost" : "outline"} size={quiet ? "sm" : "default"} />}
      >
        {children}
      </PopoverTrigger>
      <PickerContent kind="text" side="top" align="end">
        <div>
          <PopoverTitle>{title}</PopoverTitle>
          <p className="mt-0.5 text-muted-foreground">{note}</p>
        </div>
        <pre className="max-h-72 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap">
          {text}
        </pre>
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() =>
            void navigator.clipboard.writeText(text).then(
              () => setCopied(true),
              () => {},
            )
          }
        >
          {copied ? <Check data-icon="inline-start" /> : <Copy data-icon="inline-start" />}
          {copied ? "Copied" : "Copy"}
        </Button>
      </PickerContent>
    </Popover>
  );
}
