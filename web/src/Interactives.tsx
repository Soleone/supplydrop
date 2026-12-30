import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import {
  acceptThing,
  type Asset,
  changeSettings,
  type FetchJob,
  loadLibrary,
  nameFromAsset,
  saveAbility,
  saveThing,
  updateGameAssets,
} from "@/api";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { AnchoredDialogContent } from "@/components/variants/dialog";
import { Select, SelectGroup, SelectItem, SelectValue } from "@/components/ui/select";
import { AnchoredSelectContent, FixedSelectTrigger } from "@/components/variants/select";
import {
  framedItself,
  type LibraryPage,
  type Photo,
  photoPath,
  same,
  slug,
  type Thing,
  withValue,
} from "@/library";
import { FolderButton, SetupProblem } from "@/SettingRows";
import { ThingForm } from "@/ThingForm";
import { type Listed, noFilters, ThingList } from "@/ThingList";

/** Which thing is open, the game whose state is shown, and whether that game's own version is being edited. */
export type InteractivesPlace = { thing?: string; game?: string; own?: "1" };
/** Unsaved things, by whose version and id, so looking at something else doesn't lose them. */
export type ThingDrafts = Record<string, Thing>;

/** The thing being made. No id has a space. */
const NEW_THING = "a new one";
const newKey = `|${NEW_THING}`;
const blank: Thing = { id: "", name: "", does: {} };
const lookOf = ({ kind }: Asset) => (kind === "texture" ? "picture" : "mesh");

/** The things games share, each a look, words and what it does, and what every game makes of them. */
export function Interactives({
  place,
  onPlace,
  project,
  jobs,
  drafts,
  onDrafts,
  picked,
  onPicked,
  revision,
  from,
  onFrom,
  onGenerate,
}: {
  place: InteractivesPlace;
  onPlace: (change: InteractivesPlace) => void;
  /** The one chosen in Browse, whose state is shown first. */
  project: string;
  jobs: FetchJob[];
  /** Kept outside, so they survive a visit to Generate. */
  drafts: ThingDrafts;
  onDrafts: (change: (drafts: ThingDrafts) => ThingDrafts) => void;
  /** Assets chosen since the page was read, by assetKey. Kept with the drafts that use them. */
  picked: Record<string, Asset>;
  onPicked: (asset: Asset) => void;
  /** Changes when the agent changed the library. */
  revision: number;
  /** An image or mesh to make a new thing of. */
  from?: Asset;
  /** It has been used, or not after all. */
  onFrom: () => void;
  onGenerate: (picture?: Asset) => void;
}) {
  const [page, setPage] = useState<LibraryPage>();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [filters, setFilters] = useState(noFilters);
  const [within, setWithin] = useState<string[]>([]);
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const listedTo = useRef(0);
  const read = useCallback(async (request: Promise<LibraryPage>) => {
    try {
      const next = await request;
      setPage(next);
      setError("");
      return next;
    } catch (failed) {
      setError((failed as Error).message);
    }
  }, []);
  useEffect(() => void read(loadLibrary()), [read, revision]);
  // A thing opens at its top, and the list comes back where it was.
  useEffect(() => {
    const frame = requestAnimationFrame(() => scrollTo(0, place.thing ? 0 : listedTo.current));
    return () => cancelAnimationFrame(frame);
  }, [place.thing]);

  const waiting = drafts[newKey];
  // One being made that has no such look yet gets it. Any other isn't changed without asking.
  const clash =
    from && (waiting?.look?.mesh ?? waiting?.look?.[lookOf(from)]) ? waiting : undefined;
  const fits = !clash?.look?.mesh || (from && lookOf(from) === "mesh");
  const make = (asset: Asset, thing: Thing) => {
    const { pack, path } = asset;
    onPicked(asset);
    onDrafts((all) => ({
      ...all,
      [newKey]: withValue(
        { ...thing, name: thing.name || nameFromAsset(asset.name), group: thing.group ?? "Item" },
        ["look", lookOf(asset)],
        { pack, path },
      ),
    }));
    onPlace({ game: place.game, thing: NEW_THING });
    onFrom();
  };
  const ready = Boolean(page?.folder);
  const start = useEffectEvent(() => {
    if (from && ready && !clash) make(from, waiting ?? blank);
  });
  useEffect(() => start(), [from, ready]);

  const games = page?.games ?? [];
  const game =
    games.find(({ name }) => name === place.game) ??
    games.find(({ name }) => name === project) ??
    games[0];
  const job = jobs.find((each) => each.library && each.project === game?.name);
  const done = job?.endedAt;
  const updated = useEffectEvent(async () => {
    const taken = job?.state === "done";
    if ((await read(loadLibrary())) && taken) setPreviews({});
  });
  useEffect(() => {
    if (done) void updated();
  }, [done]);

  if (!page)
    return (
      <main className="flex-1 p-4 text-sm text-muted-foreground">
        {error ? <SetupProblem>{error}</SetupProblem> : "Loading…"}
      </main>
    );
  if (!page.folder)
    return (
      <main className="flex flex-1 flex-col items-center justify-center gap-4 p-4 text-center">
        <h1 className="font-heading text-lg font-medium">
          Make a thing once, use it in every game
        </h1>
        <p className="max-w-prose text-sm text-muted-foreground">
          Items, weapons, NPCs and traps are assets that do something: a salve heals, a sword
          swings. Choose the folder that keeps them.
        </p>
        <FolderButton
          label="Choose the folder"
          name="Shared items, weapons, NPCs and traps"
          size="default"
          onPick={(library) => void read(changeSettings({ library }).then(() => loadLibrary()))}
        />
        <SetupProblem>{error}</SetupProblem>
      </main>
    );

  const things: Listed[] = [
    ...page.things.map((thing) => ({
      thing,
      used: game?.things.find(({ id }) => id === thing.id),
    })),
    // A game can also make things of its own from a shared one.
    ...(game?.things ?? [])
      .filter(({ id }) => !page.things.some((thing) => thing.id === id))
      .map((used) => ({ thing: used.thing, used, own: true })),
  ].sort((a, b) => a.thing.name.localeCompare(b.thing.name, undefined, { numeric: true }));
  const isNew = place.thing === NEW_THING;
  const open = isNew ? { thing: blank } : things.find(({ thing }) => thing.id === place.thing);
  const go = (thing?: string, own = false) =>
    onPlace({ thing, game: place.game, ...(own && { own: "1" }) });

  return (
    <>
      {from && clash && (
        <Dialog open onOpenChange={(stays) => stays || onFrom()}>
          <AnchoredDialogContent>
            <DialogHeader>
              <DialogTitle>{clash.name || "Another one"} isn't saved yet</DialogTitle>
              <DialogDescription>
                {fits
                  ? `Give it this ${lookOf(from) === "mesh" ? "model" : "picture"} instead, or drop it and start a new one.`
                  : "It has a model, so it doesn't need a picture. Drop it and start a new one?"}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="ghost" onClick={onFrom}>
                Cancel
              </Button>
              <Button variant="outline" onClick={() => make(from, blank)}>
                Drop it, start new
              </Button>
              {fits && <Button onClick={() => make(from, clash)}>Give it this look</Button>}
            </DialogFooter>
          </AnchoredDialogContent>
        </Dialog>
      )}
      {!open && (error || game?.error || games.length > 1) && (
        <div className="flex flex-wrap items-center gap-3 px-4 pt-4">
          {games.length > 1 && (
            <Select
              value={game?.name}
              onValueChange={(next) => onPlace({ ...place, game: next as string })}
            >
              <FixedSelectTrigger aria-label="Game">
                <SelectValue />
              </FixedSelectTrigger>
              <AnchoredSelectContent>
                <SelectGroup>
                  {games.map(({ name }) => (
                    <SelectItem key={name} value={name}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </AnchoredSelectContent>
            </Select>
          )}
          <SetupProblem>{error || game?.error}</SetupProblem>
        </div>
      )}
      {open ? (
        form(open)
      ) : (
        <main className="flex flex-1 flex-col gap-4 p-4">
          <ThingList
            things={things}
            page={page}
            game={game}
            filters={filters}
            onFilters={setFilters}
            onNew={() => go(NEW_THING)}
            onOpen={(id, listed) => {
              listedTo.current = scrollY;
              setWithin(listed);
              go(id);
            }}
          />
        </main>
      )}
    </>
  );

  function form({ thing: listed, used, own: onlyThere }: Listed) {
    const own = Boolean(used && (onlyThere || place.own));
    const saved = own ? used!.thing : listed;
    const key = `${own ? game!.name : ""}|${isNew ? NEW_THING : saved.id}`;
    const thing = drafts[key] ?? saved;
    const at = within.indexOf(saved.id);
    const forget = () => onDrafts(({ [key]: _saved, ...rest }) => rest);
    const save = async (next: Thing, its = own, was = saved) => {
      setSaving(true);
      const saw = await read(
        saveThing({ ...(its && { game: game!.name }), was: isNew ? null : was, thing: next }),
      );
      if (saw) forget();
      setSaving(false);
      return saw;
    };
    const accept = async () => {
      setSaving(true);
      const saw = await read(acceptThing(game!.name, used?.extends ?? saved.id));
      setSaving(false);
      return saw;
    };
    const take = async () => {
      try {
        await updateGameAssets(game!.name);
        setError("");
      } catch (failed) {
        setError((failed as Error).message);
      }
    };
    return (
      <ThingForm
        key={key}
        editing={{
          thing,
          shared: own ? used!.base : undefined,
          set: (path, value) =>
            onDrafts((all) => ({ ...all, [key]: withValue(all[key] ?? saved, path, value) })),
        }}
        page={page!}
        things={things.map((each) => each.thing)}
        game={game}
        used={used}
        own={own}
        isNew={isNew}
        picked={picked}
        position={at < 0 ? undefined : { at, of: within.length }}
        preview={previews[saved.id]}
        job={job}
        unsaved={!same(thing, saved)}
        saving={saving}
        problem={error}
        onStep={(by) => go(within[at + by])}
        onBack={() => go()}
        onSave={async () => {
          const name = thing.name.trim();
          const next = { ...thing, name, id: isNew ? slug(name) : thing.id };
          if ((await save(next)) && isNew) go(next.id);
        }}
        onDiscard={() => {
          forget();
          if (isNew) go();
        }}
        onAbility={async (ability) => {
          try {
            setPage(await saveAbility(ability));
          } catch (failed) {
            return (failed as Error).message;
          }
        }}
        onPickAsset={onPicked}
        onGenerate={onGenerate}
        onAccept={() => void accept()}
        onOwn={(next) => go(saved.id, next)}
        onPose={async (photo: Photo, preview) => {
          // Without a game to take it, or with other edits open, the angle waits to be saved with them.
          if (!used || drafts[key])
            return onDrafts((all) => ({ ...all, [key]: withValue(thing, photoPath, photo) }));
          // The picture is the game's. When its angle is too, that is the one that changes.
          const its = own || framedItself(used);
          const was = its ? used.thing : saved;
          const wasCurrent = its || !used.news.length;
          if (!(await save(withValue(was, photoPath, photo), its, was)) || !wasCurrent) return;
          // Asking for the game's picture is asking the game to take the new angle.
          if (!its && !(await accept())) return;
          setPreviews((all) => ({ ...all, [saved.id]: preview }));
          await take();
        }}
        onTake={() => void take()}
      />
    );
  }
}
