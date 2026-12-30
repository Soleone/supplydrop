import { defaultValues, type Interactive, type Values } from "@soleone/interactives";
import { Check, Eye } from "lucide-react";
import { useEffect, useState } from "react";
import { addNote, type Asset, finishNote, loadNotes, type Note } from "@/api";
import { incompatibleSettings } from "@/interactives/settings";
import { IconButton } from "@/Tip";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

/** What you want changed, kept with a picture and the settings you had, for an agent or yourself later. */
export function InteractiveNotes({
  asset,
  thing,
  changed,
  picture,
  onShow,
}: {
  asset: Asset;
  thing: Interactive;
  changed: Values;
  picture: () => string | undefined;
  onShow: (settings: Values) => void;
}) {
  const [notes, setNotes] = useState<Note[]>([]);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState("");
  useEffect(() => {
    void loadNotes().then(setNotes, (error: Error) => setProblem(error.message));
  }, []);
  const save = (change: Promise<Note[]>) =>
    change.then(
      (next) => {
        setNotes(next);
        setProblem("");
        return true;
      },
      (error: Error) => {
        setProblem(error.message);
        return false;
      },
    );
  const show = (settings: Values) => {
    const stale = incompatibleSettings(thing, settings);
    if (stale.length) {
      setProblem(
        `This note no longer fits the Blueprint. Check ${stale.join(", ")}. Your draft is unchanged.`,
      );
      return;
    }
    setProblem("");
    onShow(settings);
  };
  const count = Object.keys(changed).length;
  const here = notes.filter(({ pack, path }) => pack === asset.pack && path === asset.path);
  return (
    <section className="flex flex-col gap-3 rounded-lg border p-3">
      <h3 className="text-xs font-medium text-muted-foreground">Notes</h3>
      {here.map((note) => (
        <div key={note.id} className="flex items-start justify-between gap-2">
          <p className="wrap-anywhere whitespace-pre-wrap">{note.text}</p>
          <span className="flex shrink-0">
            {Object.keys(note.settings).length > 0 && (
              <IconButton
                label="Show it with the settings of this note"
                size="icon-sm"
                onClick={() => show(note.settings)}
              >
                <Eye />
              </IconButton>
            )}
            <IconButton label="Done" size="icon-sm" onClick={() => void save(finishNote(note.id))}>
              <Check />
            </IconButton>
          </span>
        </div>
      ))}
      <Textarea
        aria-label="What should change"
        placeholder="What should change? Like: sags too much in the middle"
        value={text}
        onChange={({ target }) => setText(target.value)}
        // Its letters and arrows are not the popup's shortcuts.
        onKeyDown={(event) => event.stopPropagation()}
      />
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">
          {count > 0
            ? `Includes ${count} changed setting${count > 1 ? "s" : ""}`
            : "Includes a picture when available"}
        </span>
        <Button
          size="sm"
          disabled={!text.trim()}
          onClick={() =>
            void save(
              addNote({
                pack: asset.pack,
                path: asset.path,
                text,
                settings: changed,
                before: Object.fromEntries(
                  Object.entries(defaultValues(thing)).filter(([path]) =>
                    Object.hasOwn(changed, path),
                  ),
                ),
                picture: picture(),
              }),
            ).then((saved) => saved && setText(""))
          }
        >
          Leave note
        </Button>
      </div>
      {problem && (
        <p role="alert" className="text-destructive">
          {problem}
        </p>
      )}
    </section>
  );
}
