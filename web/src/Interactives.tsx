import { useCallback, useEffect, useEffectEvent, useState } from "react";
import {
  acceptThing,
  type Asset,
  assetKey,
  changeSettings,
  type FetchJob,
  gamePhotoUrl,
  loadAsset,
  loadLibrary,
  saveToLibrary,
  updateGameAssets,
} from "@/api";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  changed,
  type Changes,
  countChanges,
  type GameThing,
  kindOf,
  type LibraryGame,
  type LibraryPage,
  merged,
  type Thing,
  valueAt,
  withValue,
} from "@/library";
import { FolderButton, SetupProblem } from "@/SettingRows";
import type { Editing } from "@/ThingFields";
import { ThingPage } from "@/ThingPage";
import { Thumb } from "@/Thumb";
import { TrapView } from "@/TrapView";

/** Which game's version is shown, or the shared one, and which thing is open. */
export type InteractivesPlace = { game?: string; thing?: string };

const kinds = [
  { value: "", label: "All" },
  { value: "item", label: "Items" },
  { value: "weapon", label: "Weapons" },
  { value: "npc", label: "NPCs" },
  { value: "trap", label: "Traps" },
];
const SHARED = "shared";
/** A thing as the chosen game has it, or as it is shared. */
type Shown = { thing: Thing; shared: Thing; used?: GameThing };
const photoPath = ["look", "photo"];

/** The things games share: items, weapons, NPCs and traps, each made from assets, and what every game changes. */
export function Interactives({
  place,
  onPlace,
  project,
  jobs,
}: {
  place: InteractivesPlace;
  onPlace: (change: InteractivesPlace) => void;
  /** The one chosen in Browse, shown first. */
  project: string;
  jobs: FetchJob[];
}) {
  const [page, setPage] = useState<LibraryPage>();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [kind, setKind] = useState("");
  // Unsaved edits by game and thing, so looking at another thing doesn't lose them.
  const [drafts, setDrafts] = useState<Record<string, Thing | Changes>>({});
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const read = useCallback(async (request: Promise<LibraryPage>) => {
    try {
      setPage(await request);
      setError("");
      return true;
    } catch (failed) {
      setError((failed as Error).message);
      return false;
    }
  }, []);
  useEffect(() => void read(loadLibrary()), [read]);

  const names = page?.games.map(({ name }) => name) ?? [];
  const gameName = place.game ?? (names.includes(project) ? project : (names[0] ?? SHARED));
  const game = page?.games.find(({ name }) => name === gameName);
  const job = jobs.find((each) => each.library && each.project === game?.name);
  const updated = useEffectEvent(async () => {
    const taken = job?.state === "done";
    if ((await read(loadLibrary())) && taken) setPreviews({});
  });
  const done = job?.endedAt;
  useEffect(() => {
    if (done) void updated();
  }, [done]);

  const things: Shown[] = [
    ...(page?.things ?? []).map((shared) => {
      const used = game?.things.find(({ id }) => id === shared.id);
      return { thing: used ? merged(used) : shared, shared, used };
    }),
    // A game can also make things of its own from a shared one.
    ...(game?.things ?? [])
      .filter(({ id }) => !page?.things.some((shared) => shared.id === id))
      .map((used) => ({ thing: merged(used), shared: used.base, used })),
  ];
  const assets = useAssets(
    things.flatMap(({ thing }) => [
      ...(thing.look ? [thing.look.mesh] : []),
      ...Object.values(thing.sounds ?? {}),
    ]),
  );
  const open = things.find(({ thing }) => thing.id === place.thing);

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
          Items, weapons, NPCs and traps are assets with rules: what a salve heals, how a sword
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
  return (
    <main className="flex flex-1 flex-col gap-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {open ? <span /> : <Choice label="Kind" items={kinds} value={kind} onChange={setKind} />}
        <Choice
          label="Whose version"
          items={[
            { value: SHARED, label: "Shared" },
            ...names.map((name) => ({ value: name, label: name })),
          ]}
          value={game?.name ?? SHARED}
          onChange={(next) => onPlace({ ...place, game: next })}
        />
      </div>
      <SetupProblem>{error || game?.error}</SetupProblem>
      {open ? (
        opened(open)
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] gap-3">
          {things
            .filter(({ thing }) => !kind || kindOf(thing.id) === kind)
            .map((each) => (
              <Tile
                key={each.thing.id}
                {...each}
                game={game}
                games={page.games}
                asset={each.thing.look && assets[assetKey(each.thing.look.mesh)]}
                onOpen={() => {
                  onPlace({ game: gameName, thing: each.thing.id });
                  scrollTo(0, 0);
                }}
              />
            ))}
        </ul>
      )}
    </main>
  );

  function opened({ thing, shared, used }: Shown) {
    const key = `${gameName}|${thing.id}`;
    const draft = drafts[key];
    const changes = (draft as Changes | undefined) ?? used?.changes;
    const shown = used ? merged({ ...used, changes: changes! }) : ((draft as Thing) ?? thing);
    const edit = (next: Thing | Changes) => setDrafts((all) => ({ ...all, [key]: next }));
    const withPath = (path: string[], value: unknown) =>
      used ? changed(used.base, changes!, path, value) : withValue(shown, path, value);
    const editing: Editing = {
      thing: shown,
      shared: used?.base,
      isChanged: (path) => Boolean(used) && valueAt(changes, path) !== undefined,
      set: (path, value) => edit(withPath(path, value)),
      reset: (path) => edit(withValue(changes!, path, undefined)),
    };
    const saved = used?.changes ?? shared;
    const value = draft ?? saved;
    const save = async (next: Thing | Changes) => {
      setSaving(true);
      const ok = await read(
        used
          ? saveToLibrary({
              game: gameName,
              id: used.id,
              was: used.changes,
              value: next as Changes,
            })
          : saveToLibrary({ was: shared, value: next as Thing }),
      );
      if (ok) setDrafts(({ [key]: _, ...rest }) => rest);
      setSaving(false);
      return ok;
    };
    const take = async () => {
      try {
        await updateGameAssets(gameName);
        setError("");
      } catch (failed) {
        setError((failed as Error).message);
      }
    };
    return (
      <ThingPage
        key={key}
        editing={editing}
        used={used}
        game={game}
        weapons={things.map((each) => each.thing)}
        asset={shown.look && assets[assetKey(shown.look.mesh)]}
        sounds={Object.entries(shown.sounds ?? {}).map(([name, sound]) => ({
          name,
          asset: assets[assetKey(sound)],
        }))}
        preview={previews[key]}
        job={job}
        unsaved={JSON.stringify(value) !== JSON.stringify(saved)}
        saving={saving}
        onSave={() => void save(value)}
        onAccept={async () => {
          setSaving(true);
          await read(acceptThing(gameName, shared.id));
          setSaving(false);
        }}
        onPose={async (photo, preview) => {
          const next = withPath(photoPath, photo) as Thing | Changes;
          if (!used) return edit(next);
          if (!(await save(next))) return;
          setPreviews((all) => ({ ...all, [key]: preview }));
          await take();
        }}
        onTake={() => void take()}
        onOpen={(id) => onPlace({ game: gameName, thing: id })}
        onBack={() => onPlace({ game: gameName })}
      />
    );
  }
}

/** The catalog's assets by key, null for one it doesn't have. */
function useAssets(refs: { pack: string; path: string }[]) {
  const [assets, setAssets] = useState<Record<string, Asset | null>>({});
  const wanted = JSON.stringify([...new Set(refs.map(assetKey))].sort());
  useEffect(() => {
    let current = true;
    for (const key of JSON.parse(wanted) as string[]) {
      const [pack, path] = key.split("\n");
      void loadAsset(pack, path)
        .catch(() => null)
        .then((asset) => current && setAssets((all) => ({ ...all, [key]: asset })));
    }
    return () => {
      current = false;
    };
  }, [wanted]);
  return assets;
}

function Choice({
  label,
  items,
  value,
  onChange,
}: {
  label: string;
  items: { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <Tabs value={value} onValueChange={(next) => onChange(next as string)}>
      <TabsList aria-label={label}>
        {items.map((item) => (
          <TabsTrigger key={item.value} value={item.value}>
            {item.label}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}

function Tile({
  thing,
  shared,
  used,
  game,
  games,
  asset,
  onOpen,
}: Shown & {
  game?: LibraryGame;
  games: LibraryGame[];
  asset?: Asset | null;
  onOpen: () => void;
}) {
  const changes = used ? countChanges(used.changes) : 0;
  const users = games.filter(({ things }) => things.some((each) => each.extends === shared.id));
  const [note, marked] = !game
    ? [users.map(({ name }) => name).join(", ") || "Not in a game yet", false]
    : !used
      ? ["Not in this game", false]
      : used.news.length
        ? ["The library has a newer version", true]
        : changes
          ? [`${changes} ${changes === 1 ? "change" : "changes"} in this game`, true]
          : ["Same as shared", false];
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="flex w-full flex-col overflow-hidden rounded-lg border bg-card text-left hover:border-ring"
      >
        <span className="block aspect-square w-full overflow-hidden bg-muted">
          {thing.trap ? (
            <TrapView trap={thing.trap} />
          ) : game && used?.photo ? (
            <img
              src={gamePhotoUrl(game.name, thing.id, used.photo)}
              alt=""
              className="size-full object-contain"
            />
          ) : (
            asset && <Thumb asset={asset} />
          )}
        </span>
        <span className="px-3 py-2 text-sm">
          <span className="block font-medium">{thing.name}</span>
          <span className={`block text-xs ${marked ? "text-primary" : "text-muted-foreground"}`}>
            {note}
          </span>
        </span>
      </button>
    </li>
  );
}
