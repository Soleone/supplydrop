import { Play, Search } from "lucide-react";
import { type ReactElement, type ReactNode, useEffect, useState } from "react";
import { type Asset, assetKey, searchAssets } from "@/api";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Popover, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { PickerContent } from "@/components/variants/picker";
import { SEARCH_ALL } from "@/SearchIn";
import { Thumb } from "@/Thumb";
import { IconButton } from "@/Tip";

const everything = {
  pack: "",
  skeleton: "",
  composites: "",
  in: SEARCH_ALL,
  tag: "",
  ids: "",
  labeled: "",
  withAnimation: "",
  minAnimations: "",
  offset: 0,
  limit: "40",
};
const kinds = { model: ["static-mesh", "skeletal-mesh"], sound: ["sound"] };

export const audioOf = (asset?: Asset | null) =>
  asset?.media.find(({ role }) => role === "audio")?.file;

/** Finds a model or a sound in the catalog. */
export function AssetPicker({
  what,
  trigger,
  onPick,
  children,
}: {
  what: keyof typeof kinds;
  trigger: ReactElement;
  onPick: (asset: Asset) => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={trigger}>{children}</PopoverTrigger>
      <PickerContent kind={what === "model" ? "grid" : "list"}>
        <PopoverTitle className="sr-only">Choose a {what}</PopoverTitle>
        <Found
          what={what}
          onPick={(asset) => {
            onPick(asset);
            setOpen(false);
          }}
        />
      </PickerContent>
    </Popover>
  );
}

function Found({ what, onPick }: { what: keyof typeof kinds; onPick: (asset: Asset) => void }) {
  const [typed, setTyped] = useState("");
  const [found, setFound] = useState<{ for: string; assets: Asset[]; error?: string }>();
  useEffect(() => {
    const stop = new AbortController();
    const wait = setTimeout(async () => {
      try {
        const pages = await Promise.all(
          kinds[what].map((kind) => searchAssets({ ...everything, q: typed, kind }, stop.signal)),
        );
        setFound({ for: typed, assets: pages.flatMap(({ results }) => results) });
      } catch (failed) {
        if (!stop.signal.aborted)
          setFound({ for: typed, assets: [], error: (failed as Error).message });
      }
    }, 200);
    return () => {
      clearTimeout(wait);
      stop.abort();
    };
  }, [typed, what]);
  const searching = found?.for !== typed;
  return (
    <>
      <InputGroup>
        <InputGroupAddon>
          <Search />
        </InputGroupAddon>
        <InputGroupInput
          aria-label={`Search ${what}s`}
          placeholder={`Search your ${what}s…`}
          value={typed}
          onChange={(event) => setTyped(event.currentTarget.value)}
        />
      </InputGroup>
      <div
        aria-busy={searching}
        className={`h-72 overflow-y-auto p-0.5 transition-opacity ${searching ? "opacity-60" : ""}`}
      >
        {what === "model" ? (
          <div className="grid grid-cols-4 gap-2">
            {found?.assets.map((asset) => (
              <button
                key={assetKey(asset)}
                type="button"
                aria-label={asset.name}
                title={asset.name}
                onClick={() => onPick(asset)}
                className="aspect-square overflow-hidden rounded-lg border bg-muted outline-none hover:border-ring focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <Thumb asset={asset} />
              </button>
            ))}
          </div>
        ) : (
          found?.assets.map((asset) => (
            <div key={assetKey(asset)} className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => onPick(asset)}
                className="min-w-0 flex-1 truncate rounded-md px-2 py-1.5 text-left outline-none hover:bg-accent focus-visible:bg-accent"
              >
                {asset.name}
              </button>
              {audioOf(asset) && <PlayButton file={audioOf(asset)!} name={asset.name} />}
            </div>
          ))
        )}
        {!searching && !found.assets.length && (
          <p className="p-4 text-center text-muted-foreground">
            {found.error ?? `No ${what} like that in your catalog.`}
          </p>
        )}
      </div>
    </>
  );
}

export const PlayButton = ({ file, name }: { file: string; name: string }) => (
  <IconButton
    label={`Play ${name}`}
    size="icon-sm"
    onClick={() => void new Audio(file).play().catch(() => {})}
  >
    <Play />
  </IconButton>
);
