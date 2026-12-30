import {
  Hammer,
  PackageSearch,
  Plus,
  RefreshCw,
  Search,
  Shapes,
  WandSparkles,
  X,
} from "lucide-react";
import { useDeferredValue } from "react";
import { type Asset, assetKey, gamePhotoUrl } from "@/api";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Facet } from "@/Facet";
import {
  type Ability,
  type GameThing,
  type LibraryGame,
  type LibraryPage,
  type Thing,
  unbuilt,
} from "@/library";
import { Tip } from "@/Tip";
import { motionOf, TrapView } from "@/TrapView";

/** A shared thing with what the game makes of it, or one the game made of a shared one. */
export type Listed = { thing: Thing; used?: GameThing; own?: boolean };
export const noFilters = { q: "", group: "", ability: "", unbuilt: false };
export type ThingFilters = typeof noFilters;

const nameOf = (abilities: Ability[], id: string) =>
  abilities.find((ability) => ability.id === id)?.name ?? id;
const usedBy = ({ does = {} }: Thing) => [
  ...new Set(Object.values(does).map(({ ability }) => ability)),
];

/** The things that match every word and, of each filter, one of its values. */
export function filterThings(
  things: Listed[],
  { q, group, ability, unbuilt: only }: ThingFilters,
  abilities: Ability[],
  game?: LibraryGame,
) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const [groups, chosen] = [group, ability].map((value) => value.split(",").filter(Boolean));
  return things.filter(({ thing }) => {
    const uses = usedBy(thing);
    const text = [
      thing.name,
      thing.id,
      thing.group,
      thing.description,
      ...uses.map((id) => nameOf(abilities, id)),
    ]
      .join(" ")
      .toLowerCase();
    return (
      words.every((word) => text.includes(word)) &&
      (!groups.length || groups.includes(thing.group ?? "")) &&
      (!chosen.length || chosen.some((id) => uses.includes(id))) &&
      (!only || !game || unbuilt(thing, game).length > 0)
    );
  });
}

export function ThingList({
  things,
  page: { abilities, assets },
  game,
  filters,
  onFilters,
  onNew,
  onOpen,
}: {
  things: Listed[];
  page: LibraryPage;
  game?: LibraryGame;
  filters: ThingFilters;
  onFilters: (next: ThingFilters) => void;
  onNew: () => void;
  /** With what is listed, to step through. */
  onOpen: (id: string, within: string[]) => void;
}) {
  const set = (change: Partial<ThingFilters>) => onFilters({ ...filters, ...change });
  const assetOf = ({ look }: Thing) => {
    const ref = look?.mesh ?? look?.picture;
    return ref && assets[assetKey(ref)];
  };
  const found = filterThings(things, useDeferredValue(filters), abilities, game);
  const count = (test: (thing: Thing) => boolean) =>
    things.filter(({ thing }) => test(thing)).length;
  const groups = [...new Set(things.flatMap(({ thing }) => thing.group ?? []))].sort();
  const filtered = Boolean(filters.q || filters.group || filters.ability || filters.unbuilt);
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <InputGroup className="w-full sm:w-80">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            aria-label="Search interactives"
            placeholder={`Search ${things.length} interactives…`}
            value={filters.q}
            onChange={(event) => set({ q: event.currentTarget.value })}
          />
          {filters.q && (
            <InputGroupAddon align="inline-end">
              <InputGroupButton
                size="icon-xs"
                aria-label="Clear search"
                onClick={() => set({ q: "" })}
              >
                <X />
              </InputGroupButton>
            </InputGroupAddon>
          )}
        </InputGroup>
        <Facet
          label="Groups"
          icon={Shapes}
          value={filters.group}
          onChange={(group) => set({ group })}
          items={groups.map((name) => ({
            value: name,
            label: name,
            count: count((thing) => thing.group === name),
          }))}
        />
        <Facet
          label="Abilities"
          icon={WandSparkles}
          value={filters.ability}
          onChange={(ability) => set({ ability })}
          items={abilities.map(({ id, name }) => ({
            value: id,
            label: name,
            count: count((thing) => usedBy(thing).includes(id)),
          }))}
        />
        {game && !game.error && (
          <Button
            variant={filters.unbuilt ? "secondary" : "outline"}
            aria-pressed={filters.unbuilt}
            onClick={() => set({ unbuilt: !filters.unbuilt })}
          >
            <Hammer data-icon="inline-start" /> Not in {game.name} yet
          </Button>
        )}
        <span className="text-sm text-muted-foreground tabular-nums" aria-live="polite">
          {filtered ? `${found.length} of ${things.length}` : ""}
        </span>
        <Button className="ml-auto" onClick={onNew}>
          <Plus data-icon="inline-start" /> New interactive
        </Button>
      </div>
      {found.length ? (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-3">
          {found.map((each) => (
            <Tile
              key={each.thing.id}
              {...each}
              game={game}
              abilities={abilities}
              asset={assetOf(each.thing)}
              onOpen={() =>
                onOpen(
                  each.thing.id,
                  found.map(({ thing }) => thing.id),
                )
              }
            />
          ))}
        </ul>
      ) : (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <PackageSearch />
            </EmptyMedia>
            <EmptyTitle>{things.length ? "Nothing matches" : "Nothing here yet"}</EmptyTitle>
            <EmptyDescription>
              {things.length
                ? "Try fewer words, or take a filter off."
                : "Make the first one: a salve, a sword, a trap. Every game can use it."}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            {things.length ? (
              <Button variant="outline" onClick={() => onFilters(noFilters)}>
                Clear search and filters
              </Button>
            ) : (
              <Button onClick={onNew}>New interactive</Button>
            )}
          </EmptyContent>
        </Empty>
      )}
    </>
  );
}

function Tile({
  thing,
  used,
  own,
  game,
  abilities,
  asset,
  onOpen,
}: Listed & {
  game?: LibraryGame;
  abilities: Ability[];
  asset?: Asset | null;
  onOpen: () => void;
}) {
  const missing = game && !game.error ? unbuilt(thing, game) : [];
  const does = usedBy(thing).map((id) => nameOf(abilities, id));
  const motion = Object.values(thing.does ?? {})
    .map(motionOf)
    .find(Boolean);
  return (
    <li className="[contain-intrinsic-size:auto_15rem] [content-visibility:auto]">
      <button
        type="button"
        onClick={onOpen}
        className="group flex w-full flex-col overflow-hidden rounded-xl border bg-card text-left transition-colors outline-none hover:border-ring focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <span className="relative block aspect-square w-full overflow-hidden bg-muted">
          <span className="block size-full transition-transform duration-300 ease-out group-hover:scale-105 motion-reduce:transition-none">
            {game && used?.photo ? (
              <img
                src={gamePhotoUrl(game.name, used.photo)}
                alt=""
                loading="lazy"
                decoding="async"
                className="size-full object-contain"
              />
            ) : asset?.previews[0] ? (
              <img
                src={asset.previews[0]}
                alt=""
                loading="lazy"
                decoding="async"
                className="size-full object-contain"
              />
            ) : motion ? (
              <TrapView trap={motion} />
            ) : (
              <span className="grid size-full place-items-center text-xs text-muted-foreground">
                No look yet
              </span>
            )}
          </span>
          <span className="absolute top-2 right-2 flex gap-1">
            {used && used.news.length > 0 && (
              <Mark label={`${game!.name} has an older version`}>
                <RefreshCw className="size-3.5" />
              </Mark>
            )}
            {missing.length > 0 && (
              <Mark
                label={`${game!.name} still needs: ${missing.map((id) => nameOf(abilities, id)).join(", ")}`}
              >
                <Hammer className="size-3.5" />
              </Mark>
            )}
          </span>
        </span>
        <span className="flex w-full min-w-0 flex-col gap-0.5 px-3 py-2.5">
          <span className="truncate text-sm font-medium">{thing.name}</span>
          <span className="truncate text-xs text-muted-foreground">
            {own ? `Only in ${game!.name}` : does.join(", ") || "Does nothing yet"}
          </span>
        </span>
      </button>
    </li>
  );
}

const Mark = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <Tip label={label}>
    <span
      role="img"
      aria-label={label}
      className="grid size-6 place-items-center rounded-md bg-background/80 text-warning"
    >
      {children}
    </span>
  </Tip>
);
