import { ArrowLeft, Play } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { type Asset, type FetchJob, gamePhotoUrl } from "@/api";
import { Attacks, Reach } from "@/Attacks";
import { Button } from "@/components/ui/button";
import {
  attacksOf,
  defaultPhoto,
  type GameThing,
  type LibraryGame,
  numbersOf,
  type Photo,
  type Thing,
} from "@/library";
import { PhotoEditor } from "@/PhotoEditor";
import { type Editing, LootField, NumberField, TextField } from "@/ThingFields";
import { TrapView } from "@/TrapView";
import { ViewerErrorBoundary } from "@/viewers/ViewerErrorBoundary";

const ModelView = lazy(() => import("@/viewers/ModelView"));
const NO_NEIGHBOURS: Asset[] = [];
const photoPath = ["look", "photo"];
const inWords = (value: unknown) =>
  value === undefined ? "nothing" : typeof value === "object" ? "changed" : JSON.stringify(value);

/** One thing: what it looks like and every number, as shared or as a game has it. */
export function ThingPage({
  editing,
  used,
  game,
  weapons,
  asset,
  sounds,
  preview,
  job,
  unsaved,
  saving,
  onSave,
  onAccept,
  onPose,
  onTake,
  onOpen,
  onBack,
}: {
  editing: Editing;
  /** As the game has it. Undefined for the shared one, and in a game that doesn't have it. */
  used?: GameThing;
  game?: LibraryGame;
  weapons: Thing[];
  /** Null when the catalog doesn't have its mesh. */
  asset?: Asset | null;
  sounds: { name: string; asset?: Asset | null }[];
  /** Stands in for the game's picture until that is taken. */
  preview?: string;
  /** The last time the game's assets were updated. */
  job?: FetchJob;
  unsaved: boolean;
  saving: boolean;
  onSave: () => void;
  onAccept: () => void;
  /** With what the preview shows at that angle. */
  onPose: (photo: Photo, preview: string) => void;
  onTake: () => void;
  onOpen: (id: string) => void;
  onBack: () => void;
}) {
  const { thing } = editing;
  const missing = Boolean(game) && !used;
  const attacks = attacksOf(thing, weapons);
  const [chosen, setChosen] = useState("");
  const attack = attacks.find(({ id }) => id === chosen) ?? attacks[0];
  const { weapon, sight, view } = thing.rules ?? {};
  const pictured = (thing.id.startsWith("item.") || thing.id.startsWith("weapon.")) && asset;
  const [posing, setPosing] = useState<Photo>();
  const updating = Boolean(job && !job.endedAt);
  const picture = preview ?? (game && used?.photo && gamePhotoUrl(game.name, thing.id, used.photo));
  const mesh = thing.look?.mesh.path.split(".").at(-1);
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
      <header className="flex flex-wrap items-center gap-3">
        <Button variant="ghost" size="icon" aria-label="Back to all interactives" onClick={onBack}>
          <ArrowLeft />
        </Button>
        <h1 className="font-heading text-xl font-medium">{thing.name}</h1>
        <span className="text-sm text-muted-foreground">{thing.id}</span>
        {!missing && (
          <Button className="ml-auto" disabled={!unsaved || saving} onClick={onSave}>
            {saving ? "Saving…" : unsaved ? `Save to ${game?.name ?? "the library"}` : "Saved"}
          </Button>
        )}
      </header>
      {missing && (
        <Notice action={`Add to ${game!.name}`} disabled={saving} onAction={onAccept}>
          {game!.name} doesn't use this yet.
        </Notice>
      )}
      {used && used.news.length > 0 && (
        <Notice action="Accept" disabled={saving || unsaved} onAction={onAccept}>
          The library changed:{" "}
          {used.news
            .map(({ field, before, after }) => `${field} ${inWords(before)} → ${inWords(after)}`)
            .join(", ")}
          . {game!.name} still has the old version.
          {unsaved && " Save your changes first."}
        </Notice>
      )}
      {!game && (
        <p className="text-sm text-muted-foreground">
          This is the shared version. Each game keeps its own until you accept the change there.
        </p>
      )}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
        {posing && asset ? (
          <PhotoEditor
            asset={asset}
            photo={posing}
            game={game?.name ?? ""}
            busy={saving || updating}
            onChange={setPosing}
            onTake={(shown) => {
              setPosing(undefined);
              onPose(posing, shown);
            }}
            onClose={() => setPosing(undefined)}
          />
        ) : (
          <div className="flex flex-col gap-6 *:overflow-hidden *:rounded-lg">
            {thing.trap ? (
              <TrapView trap={thing.trap} />
            ) : asset ? (
              <ViewerErrorBoundary resetKey={asset.path}>
                <Suspense fallback={<div className="aspect-square bg-muted" />}>
                  <ModelView asset={asset} neighbours={NO_NEIGHBOURS} />
                </Suspense>
              </ViewerErrorBoundary>
            ) : (
              <div className="grid aspect-square place-items-center bg-muted p-6 text-center text-sm text-muted-foreground">
                {asset === null
                  ? `${mesh} isn't in the catalog, so there is no view of it here.`
                  : thing.look
                    ? "Loading…"
                    : "It has no look yet."}
              </div>
            )}
            {attack && (
              <Reach
                reach={attack.attack.reach}
                sight={
                  typeof sight === "number"
                    ? { distance: sight, degrees: Number(view ?? 360) }
                    : undefined
                }
              />
            )}
          </div>
        )}
        <div inert={missing} className={`flex flex-col gap-6 ${missing ? "opacity-50" : ""}`}>
          <section>
            <TextField label="Name" path={["name"]} editing={editing} />
            {(thing.id.startsWith("item.") || thing.id.startsWith("weapon.")) && (
              <TextField label="Description" path={["description"]} editing={editing} long />
            )}
            {numbersOf(thing).map(({ path, label, unit }) => (
              <NumberField
                key={path.join(".")}
                label={label}
                unit={unit}
                path={path}
                editing={editing}
              />
            ))}
            {game && thing.id.startsWith("npc.") && (
              <LootField tables={game.tables} editing={editing} />
            )}
            {sounds.map(({ name, asset: sound }) => (
              <SoundRow key={name} name={name} sound={sound} />
            ))}
            {Object.entries(thing.unreal ?? {}).map(([property, path]) => (
              <Fact key={property} label={property}>
                {path.split("/").at(-1)} instead, {game?.name}'s own
              </Fact>
            ))}
          </section>
          {pictured && !posing && (
            <section className="flex items-center gap-4">
              {picture && (
                <img
                  src={picture}
                  alt={`${thing.name} in the inventory`}
                  className={`size-24 rounded-lg border bg-background object-contain ${updating && preview ? "motion-safe:animate-pulse" : ""}`}
                />
              )}
              <div className="flex flex-col items-start gap-2">
                <h2 className="text-sm font-medium">Inventory picture</h2>
                <p role="status" className="text-sm text-muted-foreground">
                  {updating
                    ? `${game?.name} is taking its pictures. This needs a minute or two.`
                    : used?.behind
                      ? `The angle is saved, but ${game?.name} hasn't taken the picture yet. ${job?.state === "failed" ? job.error : ""}`
                      : game
                        ? editing.isChanged(photoPath)
                          ? `At an angle of ${game.name}'s own.`
                          : "Also shown when it is picked up."
                        : "The angle every game starts from."}
                </p>
                <div className="flex flex-wrap gap-2">
                  {used?.behind && (
                    <Button size="sm" disabled={updating || saving || unsaved} onClick={onTake}>
                      Take the picture
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={updating}
                    onClick={() => setPosing(thing.look?.photo ?? defaultPhoto)}
                  >
                    Change the angle
                  </Button>
                  {game && editing.isChanged(photoPath) && (
                    <Button variant="ghost" size="sm" onClick={() => editing.reset(photoPath)}>
                      Reset
                    </Button>
                  )}
                </div>
              </div>
            </section>
          )}
          {attack && (
            <Attacks
              attacks={attacks}
              shown={attack}
              onChoose={setChosen}
              editing={thing.attacks && editing}
              onWeapon={
                !thing.attacks && typeof weapon === "string" ? () => onOpen(weapon) : undefined
              }
            />
          )}
        </div>
      </div>
    </div>
  );
}

function Notice({
  action,
  disabled,
  onAction,
  children,
}: {
  action: string;
  disabled: boolean;
  onAction: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted px-4 py-3 text-sm">
      <p className="min-w-0 flex-1">{children}</p>
      <Button size="sm" disabled={disabled} onClick={onAction}>
        {action}
      </Button>
    </div>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[7rem_minmax(0,1fr)] items-center gap-x-3 border-t py-2 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="flex min-w-0 items-center gap-2">{children}</span>
    </div>
  );
}

function SoundRow({ name, sound }: { name: string; sound?: Asset | null }) {
  const file = sound?.media.find(({ role }) => role === "audio")?.file;
  return (
    <Fact label={`${name[0].toUpperCase()}${name.slice(1)} sound`}>
      <span className="truncate">
        {sound?.name ?? (sound === null ? "Not in the catalog" : "")}
      </span>
      {file && (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Play the ${name} sound`}
          onClick={() => void new Audio(file).play()}
        >
          <Play />
        </Button>
      )}
    </Fact>
  );
}
