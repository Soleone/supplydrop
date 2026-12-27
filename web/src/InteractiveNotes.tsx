import { Check, Eye } from "lucide-react";
import { useEffect, useState } from "react";
import { addNote, type Asset, finishNote, loadNotes, type Note } from "@/api";
import type { Values } from "@/interactives/settings";
import { IconButton } from "@/Tip";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

/** What you want changed, kept with a picture and the settings you had, for an agent or yourself later. */
export function InteractiveNotes({
  asset,
  changed,
  picture,
  onShow,
}: {
  asset: Asset;
  changed: Values;
  picture: () => string | undefined;
  onShow: (settings: Values) => void;
}) {
  const [notes, setNotes] = useState<Note[]>([]);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState("");
  useEffect(() => {
    void loadNotes().then(setNotes, () => {});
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
                onClick={() => onShow(note.settings)}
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
            ? `Kept with a picture and ${count} changed setting${count > 1 ? "s" : ""}`
            : "Kept with a picture"}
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
