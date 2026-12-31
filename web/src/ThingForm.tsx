import {
  ArrowLeft,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  ImagePlus,
  Volume2,
} from "lucide-react";
import { lazy, type ReactNode, Suspense, useState } from "react";
import { type Asset, assetKey, type FetchJob, gamePhotoUrl } from "@/api";
import { AbilityCard } from "@/AbilityCard";
import { AbilityForm, AbilityPicker } from "@/AbilityPicker";
import { AssetPicker, audioOf, PlayButton } from "@/AssetPicker";
import { Button } from "@/components/ui/button";
import { ProseInput, TitleInput } from "@/components/variants/picker";
import {
  type Ability,
  defaultPhoto,
  framedItself,
  freeName,
  type GameThing,
  type LibraryGame,
  type LibraryPage,
  type Photo,
  photoPath,
  slug,
  startsWith,
  type Thing,
  whensOf,
} from "@/library";
import { HoldsList } from "@/HoldsList";
import { PhotoEditor } from "@/PhotoEditor";
import { type Editing, Shared } from "@/ThingFields";
import { ThingInGame } from "@/ThingInGame";
import { Thumb } from "@/Thumb";
import { IconButton } from "@/Tip";
import { ViewerErrorBoundary } from "@/viewers/ViewerErrorBoundary";
import { WordPicker } from "@/WordPicker";

const ModelView = lazy(() => import("@/viewers/ModelView"));
const NO_NEIGHBOURS: Asset[] = [];

/** Everything about one thing, in one place: its look, words, sound and what it does. */
export function ThingForm({
  editing,
  page,
  things,
  game,
  used,
  own,
  isNew,
  picked,
  position,
  preview,
  job,
  unsaved,
  saving,
  problem,
  onStep,
  onBack,
  onSave,
  onDiscard,
  onAbility,
  onPickAsset,
  onGenerate,
  onAccept,
  onOwn,
  onPose,
  onTake,
}: {
  editing: Editing;
  page: LibraryPage;
  things: Thing[];
  /** The one whose state is shown. */
  game?: LibraryGame;
  used?: GameThing;
  /** The game's version is being edited, not the shared one. */
  own: boolean;
  isNew: boolean;
  /** Assets chosen since the page was read. */
  picked: Record<string, Asset>;
  position?: { at: number; of: number };
  /** Stands in for the game's picture until that is taken. */
  preview?: string;
  /** The last time the game's assets were updated. */
  job?: FetchJob;
  unsaved: boolean;
  saving: boolean;
  /** Why the last save, or whatever was asked for, didn't work. */
  problem: string;
  onStep: (by: number) => void;
  onBack: () => void;
  onSave: () => void;
  onDiscard: () => void;
  onAbility: (ability: Ability) => Promise<string | undefined>;
  onPickAsset: (asset: Asset) => void;
  /** With a picture to make the model from, if it has one. */
  onGenerate: (picture?: Asset) => void;
  onAccept: () => void;
  onOwn: (own: boolean) => void;
  /** With what the preview shows at that angle. */
  onPose: (photo: Photo, preview: string) => void;
  onTake: () => void;
}) {
  const { thing } = editing;
  const { abilities } = page;
  const does = thing.does ?? {};
  const id = isNew ? slug(thing.name) : thing.id;
  const taken = isNew && page.things.some((each) => each.id === id);
  const [making, setMaking] = useState<string>();
  const [posing, setPosing] = useState<Photo>();
  const assetOf = (ref?: { pack: string; path: string }) =>
    ref && (picked[assetKey(ref)] ?? page.assets[assetKey(ref)]);
  const model = assetOf(thing.look?.mesh);
  const drawn = assetOf(thing.look?.picture);
  const sound = assetOf(thing.sounds?.use);
  const updating = Boolean(job && !job.endedAt);
  const add = (ability: Ability) => {
    const landing = Object.values(does).some(({ ability: other }) => other === "throw");
    editing.set(["does", freeName(does, ability.id)], {
      when: game?.can[ability.id]?.[0] ?? (landing ? "it lands" : "used"),
      ability: ability.id,
      values: startsWith(ability),
    });
  };
  const rename = (from: string, to: string) =>
    editing.set(
      ["does"],
      Object.fromEntries(
        Object.entries(does).map(([name, each]) => [
          name === from ? freeName(does, to) : name,
          each,
        ]),
      ),
    );
  const groups = [...new Set(things.flatMap(({ group }) => group ?? []))].sort();
  return (
    <main className="flex-1 pb-20">
      <div className="sticky top-12 z-20 border-b bg-background/95 backdrop-blur">
        <div className="mx-auto flex min-h-14 w-full max-w-6xl flex-wrap items-center gap-2 px-4 py-2">
          <Button variant="ghost" onClick={onBack}>
            <ArrowLeft data-icon="inline-start" /> All interactives
          </Button>
          {position && (
            <div className="flex items-center text-sm text-muted-foreground max-sm:hidden">
              <IconButton
                label="Previous"
                size="icon-sm"
                disabled={position.at === 0}
                onClick={() => onStep(-1)}
              >
                <ChevronLeft />
              </IconButton>
              <span className="tabular-nums">
                {position.at + 1} of {position.of}
              </span>
              <IconButton
                label="Next"
                size="icon-sm"
                disabled={position.at === position.of - 1}
                onClick={() => onStep(1)}
              >
                <ChevronRight />
              </IconButton>
            </div>
          )}
          <div className="ml-auto flex items-center gap-2">
            {isNew || unsaved ? (
              <>
                <Button variant="ghost" onClick={onDiscard}>
                  Discard
                </Button>
                <Button size="lg" disabled={!id || taken || saving} onClick={onSave}>
                  {saving
                    ? "Saving…"
                    : isNew
                      ? "Add to the library"
                      : own
                        ? `Save for ${game!.name}`
                        : "Save changes"}
                </Button>
              </>
            ) : (
              <>
                <span
                  role="status"
                  className="flex items-center gap-1.5 px-2 text-sm text-muted-foreground"
                >
                  <Check className="size-4" /> Saved
                </span>
                {game && !used && (
                  <Button disabled={saving} onClick={onAccept}>
                    Add to {game.name}
                  </Button>
                )}
                {used && used.news.length > 0 && (
                  <Button disabled={saving} onClick={onAccept}>
                    Update {game!.name}
                  </Button>
                )}
              </>
            )}
          </div>
          {problem && (
            <p role="alert" className="w-full text-sm text-destructive">
              {problem}
            </p>
          )}
        </div>
      </div>
      <div className="mx-auto grid w-full max-w-6xl grid-cols-1 items-start gap-x-12 gap-y-8 px-4 pt-8 lg:grid-cols-[22rem_minmax(0,1fr)]">
        <aside
          className={`flex min-w-0 flex-col gap-4 max-lg:mx-auto max-lg:w-full max-lg:max-w-md ${posing ? "" : "lg:sticky lg:top-34"}`}
        >
          {posing && model ? (
            <PhotoEditor
              asset={model}
              photo={posing}
              game={used ? game!.name : ""}
              busy={saving || updating}
              onChange={setPosing}
              onTake={(shown) => {
                setPosing(undefined);
                onPose(posing, shown);
              }}
              onClose={() => setPosing(undefined)}
            />
          ) : (
            <>
              <Stage
                look={thing.look?.mesh?.path}
                model={model}
                picture={drawn}
                onPick={(asset) => {
                  onPickAsset(asset);
                  editing.set(["look", "mesh"], { pack: asset.pack, path: asset.path });
                }}
                onGenerate={() => onGenerate(drawn ?? undefined)}
              />
              <Shared label="the model" path={["look", "mesh"]} editing={editing} />
              {thing.look?.mesh && (!used || used.pictured) && (
                <Aside
                  icon={
                    picture() ? (
                      <img
                        src={picture()}
                        alt={`${thing.name} in the inventory`}
                        className={`size-full object-contain ${updating && preview ? "motion-safe:animate-pulse" : ""}`}
                      />
                    ) : (
                      <Camera className="size-4" />
                    )
                  }
                  title="Inventory picture"
                  note={pictureNote()}
                >
                  {used?.behind && !unsaved && !updating && (
                    <Button size="sm" disabled={saving} onClick={onTake}>
                      Take it
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={updating || !model}
                    onClick={() =>
                      setPosing(
                        (used && framedItself(used) && !unsaved ? used.thing : thing).look?.photo ??
                          defaultPhoto,
                      )
                    }
                  >
                    Frame
                  </Button>
                </Aside>
              )}
              <Shared label="the picture" path={photoPath} editing={editing} />
              <Aside
                icon={<Volume2 className="size-4" />}
                title="Use sound"
                note={
                  sound?.name ??
                  (thing.sounds?.use ? (sound === null ? "Not in the catalog" : "…") : "None yet")
                }
              >
                {audioOf(sound) && <PlayButton file={audioOf(sound)!} name="the sound" />}
                <AssetPicker
                  what="sound"
                  trigger={<Button variant="outline" size="sm" />}
                  onPick={(asset) => {
                    onPickAsset(asset);
                    editing.set(["sounds", "use"], { pack: asset.pack, path: asset.path });
                  }}
                >
                  {thing.sounds?.use ? "Change" : "Choose"}
                </AssetPicker>
              </Aside>
              <Shared label="the sound" path={["sounds", "use"]} editing={editing} />
              {Object.entries(thing.unreal ?? {}).map(([property, path]) => (
                <p key={property} className="px-1 text-sm text-muted-foreground">
                  {game?.name} uses its own {path.split("/").at(-1)} as {property}.
                </p>
              ))}
            </>
          )}
        </aside>
        <div className="flex min-w-0 flex-col gap-10">
          <section className="flex flex-col items-start gap-1">
            {own && (
              <p className="mb-2 flex flex-wrap items-center gap-x-2 text-sm text-primary">
                Only {game!.name}'s version. Other games keep the shared one.
                <Button variant="link" size="sm" onClick={() => onOwn(false)}>
                  Back to the shared version
                </Button>
              </p>
            )}
            <TitleInput
              aria-label="Name"
              autoFocus={isNew}
              placeholder="Name it"
              value={thing.name}
              onChange={(event) => editing.set(["name"], event.currentTarget.value)}
            />
            {taken && (
              <p className="text-sm text-destructive">
                There is already a {thing.name}. Give this one another name.
              </p>
            )}
            <Shared label="the name" path={["name"]} editing={editing} />
            <ProseInput
              aria-label="Description"
              placeholder="What the player reads about it"
              value={thing.description ?? ""}
              onChange={(event) =>
                editing.set(["description"], event.currentTarget.value || undefined)
              }
            />
            <Shared label="the description" path={["description"]} editing={editing} />
            <div className="mt-2">
              <WordPicker
                title="Group"
                placeholder="Find or name a group"
                items={groups.map((group) => ({ value: group, label: group }))}
                value={thing.group}
                trigger={<Button variant="outline" />}
                onPick={(group) => editing.set(["group"], group)}
                onNew={(group) => editing.set(["group"], group)}
                newLabel={(group) => `New group “${group}”`}
              >
                <span className="text-muted-foreground">Group</span> {thing.group ?? "None"}
              </WordPicker>
            </div>
          </section>
          <section className="flex flex-col gap-3">
            <h2 className="font-heading text-lg font-medium">What it does</h2>
            {Object.keys(does).length > 0 && (
              <ol className="flex flex-col gap-3">
                {Object.entries(does).map(([name, each]) => (
                  <AbilityCard
                    key={name}
                    name={name}
                    does={each}
                    ability={abilities.find(({ id: known }) => known === each.ability)}
                    editing={editing}
                    explained={
                      Object.values(does).find(({ ability }) => ability === each.ability) === each
                    }
                    whens={whensOf(things)}
                    things={things.filter((other) => other.id !== thing.id)}
                    game={game}
                    onRename={
                      page.things.find((other) => other.id === thing.id)?.does?.[name] ||
                      used?.thing.does?.[name]
                        ? undefined
                        : (to) => rename(name, to)
                    }
                  />
                ))}
              </ol>
            )}
            {Object.entries(editing.shared?.does ?? {})
              .filter(([name]) => !does[name])
              .map(([name, each]) => (
                <p key={name} className="flex items-center gap-1 text-sm text-muted-foreground">
                  {abilities.find((ability) => ability.id === each.ability)?.name ?? name} is taken
                  out here.
                  <Button
                    variant="link"
                    size="sm"
                    onClick={() => editing.set(["does", name], each)}
                  >
                    Bring it back
                  </Button>
                </p>
              ))}
            {making !== undefined ? (
              <AbilityForm
                name={making}
                abilities={abilities}
                onCancel={() => setMaking(undefined)}
                onAdd={async (ability) => {
                  const failed = await onAbility(ability);
                  if (failed) return failed;
                  add(ability);
                  setMaking(undefined);
                }}
              />
            ) : (
              <AbilityPicker
                abilities={abilities}
                game={game}
                first={!Object.keys(does).length}
                onPick={add}
                onNew={setMaking}
              />
            )}
          </section>
          <HoldsList
            editing={editing}
            things={things.filter((other) => other.id !== thing.id)}
            game={own ? game : undefined}
          />
          {game && (!isNew || Object.keys(does).length > 0) && (
            <ThingInGame
              thing={isNew ? { ...thing, id } : thing}
              used={used}
              game={game}
              abilities={abilities}
              own={own}
              unsaved={unsaved || isNew}
              busy={saving}
              onAccept={onAccept}
              onOwn={onOwn}
            />
          )}
        </div>
      </div>
    </main>
  );

  function picture() {
    return preview ?? (game && used?.photo && gamePhotoUrl(game.name, used.photo));
  }
  function pictureNote() {
    if (!game || !used) return "Taken once a game uses it";
    if (updating) return `${game.name} is taking it, a minute or two`;
    if (used.behind)
      return job?.state === "failed"
        ? (job.error ?? "Taking it failed")
        : "Not taken yet at the new angle";
    return "Also shown when it is picked up";
  }
}

/** The model, large, and how to get one. */
function Stage({
  look,
  model,
  picture,
  onPick,
  onGenerate,
}: {
  look?: string;
  model?: Asset | null;
  /** Shown until there is a model. */
  picture?: Asset | null;
  onPick: (asset: Asset) => void;
  onGenerate: () => void;
}) {
  return (
    <div className="overflow-hidden rounded-2xl border bg-card">
      {model ? (
        <ViewerErrorBoundary resetKey={model.path}>
          <Suspense fallback={<div className="aspect-square bg-muted" />}>
            <ModelView asset={model} neighbours={NO_NEIGHBOURS} />
          </Suspense>
        </ViewerErrorBoundary>
      ) : !look && picture ? (
        <Thumb asset={picture} />
      ) : (
        <div className="flex aspect-square flex-col items-center justify-center gap-3 bg-muted px-6 text-center text-sm text-muted-foreground">
          <ImagePlus className="size-8" strokeWidth={1.5} />
          {look
            ? `${look.split(".").at(-1)} isn't in the catalog, so there is no view of it here.`
            : "Pick a model you have, or make one."}
        </div>
      )}
      <div className="grid grid-cols-2 gap-2 border-t p-3">
        <AssetPicker what="model" trigger={<Button variant="outline" />} onPick={onPick}>
          {look ? "Change model" : "Choose a model"}
        </AssetPicker>
        <Button variant="outline" onClick={onGenerate}>
          {!look && picture ? "Make one from it" : "Generate one"}
        </Button>
      </div>
    </div>
  );
}

function Aside({
  icon,
  title,
  note,
  children,
}: {
  icon: ReactNode;
  title: string;
  note: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border bg-card p-3">
      <span className="grid size-12 shrink-0 place-items-center overflow-hidden rounded-lg bg-muted text-muted-foreground">
        {icon}
      </span>
      <span className="min-w-32 flex-1 text-sm">
        <span className="block font-medium">{title}</span>
        <span className="line-clamp-2 text-muted-foreground">{note}</span>
      </span>
      <span className="flex items-center gap-1.5">{children}</span>
    </div>
  );
}
