import { RotateCcw, Search, X } from "lucide-react";
import { useEffect, useState } from "react";
import { type Asset, assetKey, searchAssets } from "@/api";
import { DEFAULT_IN } from "@/SearchIn";
import { Thumb } from "@/Thumb";
import { Clipped, IconButton, Tip } from "@/Tip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const nameOf = (mesh: string) => mesh.split(/[/.\n]/).at(-1) || "None";

/** One mesh of an interactive, to swap for any other in the library. */
export function MeshChoice({
  label,
  help,
  value,
  own,
  onChange,
}: {
  label: string;
  help: string;
  /** An Unreal path, or the key of an asset from another pack; empty for none. */
  value: string;
  own: string;
  onChange: (mesh: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 flex-col">
          <Tip label={help}>
            <span className="w-fit cursor-help underline decoration-dotted underline-offset-4">
              {label}
            </span>
          </Tip>
          <Clipped text={nameOf(value)} className="text-xs text-muted-foreground" />
        </span>
        <span className="flex shrink-0 items-center gap-0.5">
          {value !== own && (
            <IconButton
              label="Back to the game's mesh"
              size="icon-sm"
              onClick={() => onChange(own)}
            >
              <RotateCcw />
            </IconButton>
          )}
          {value && value === own && (
            <IconButton label="Take it out" size="icon-sm" onClick={() => onChange("")}>
              <X />
            </IconButton>
          )}
          <Button variant="outline" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? "Done" : value ? "Try another" : "Choose mesh"}
          </Button>
        </span>
      </div>
      {open && <MeshSearch value={value} onPick={onChange} />}
    </div>
  );
}

function MeshSearch({ value, onPick }: { value: string; onPick: (key: string) => void }) {
  const [words, setWords] = useState("");
  const [found, setFound] = useState<Asset[] | null>();
  useEffect(() => {
    const request = new AbortController();
    const wait = setTimeout(() => {
      void searchAssets(
        {
          q: words,
          kind: "static-mesh",
          pack: "",
          skeleton: "",
          composites: "",
          in: DEFAULT_IN,
          tag: "",
          ids: "",
          labeled: "",
          withAnimation: "",
          minAnimations: "",
          offset: 0,
          limit: "24",
        },
        request.signal,
      ).then(
        ({ results }) =>
          setFound(results.filter(({ media }) => media.some((m) => m.role === "model"))),
        () => {
          if (!request.signal.aborted) setFound(null);
        },
      );
    }, 200);
    return () => {
      clearTimeout(wait);
      request.abort();
    };
  }, [words]);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <Search className="size-4 shrink-0 text-muted-foreground" />
        <Input
          autoFocus
          aria-label="Search meshes"
          placeholder="Search meshes"
          value={words}
          onChange={({ target }) => {
            setFound(undefined);
            setWords(target.value);
          }}
          onKeyDown={(event) => event.stopPropagation()}
        />
      </div>
      {!found?.length && (
        <p role="status" className="text-xs text-muted-foreground">
          {found === undefined
            ? "Searching…"
            : found === null
              ? "Could not search the library."
              : "No previewable meshes found."}
        </p>
      )}
      <div className="grid max-h-64 grid-cols-3 gap-2 overflow-y-auto p-1">
        {found?.map((asset) => (
          <button
            key={assetKey(asset)}
            type="button"
            className="flex min-w-0 flex-col gap-1 rounded-md text-left outline-none hover:bg-muted aria-pressed:ring-2 aria-pressed:ring-primary focus-visible:ring-2 focus-visible:ring-ring"
            aria-pressed={value === assetKey(asset)}
            onClick={() => onPick(assetKey(asset))}
          >
            <span className="overflow-hidden rounded-md">
              <Thumb asset={asset} />
            </span>
            <Clipped text={asset.name} className="text-xs" />
          </button>
        ))}
      </div>
    </div>
  );
}
