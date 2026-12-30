import { Check, Plus } from "lucide-react";
import { type ReactElement, type ReactNode, useState } from "react";
import { Input } from "@/components/ui/input";
import { Popover, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { PickerContent } from "@/components/variants/picker";

type Item = { value: string; label: string };

/** Picks one from a list that is searched by typing. With onNew, words it doesn't have can be added. */
export function WordPicker({
  title,
  items,
  value,
  placeholder,
  trigger,
  onPick,
  onNew,
  newLabel,
  children,
}: {
  title: string;
  items: Item[];
  value?: string;
  placeholder: string;
  /** The button that opens it, without its content. */
  trigger: ReactElement;
  onPick: (value: string) => void;
  onNew?: (words: string) => void;
  newLabel?: (words: string) => string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const words = typed.trim();
  const listed = items.filter(({ label }) => label.toLowerCase().includes(words.toLowerCase()));
  const fresh =
    onNew && words && !items.some(({ label }) => label.toLowerCase() === words.toLowerCase());
  const close = (act: () => void) => {
    act();
    setOpen(false);
  };
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setTyped("");
      }}
    >
      <PopoverTrigger render={trigger}>{children}</PopoverTrigger>
      <PickerContent kind="word">
        <PopoverTitle className="sr-only">{title}</PopoverTitle>
        <Input
          aria-label={placeholder}
          placeholder={placeholder}
          value={typed}
          onChange={(event) => setTyped(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            if (listed[0]) close(() => onPick(listed[0].value));
            else if (fresh) close(() => onNew(words));
          }}
        />
        <div className="max-h-60 overflow-y-auto">
          {listed.map((item) => (
            <Row key={item.value} onClick={() => close(() => onPick(item.value))}>
              {item.label}
              {item.value === value && <Check className="ml-auto size-4" />}
            </Row>
          ))}
          {fresh && (
            <Row onClick={() => close(() => onNew(words))}>
              <Plus className="size-4" /> {newLabel?.(words)}
            </Row>
          )}
          {!listed.length && !fresh && (
            <p className="px-2 py-1.5 text-muted-foreground">Nothing matches.</p>
          )}
        </div>
      </PickerContent>
    </Popover>
  );
}

const Row = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => (
  <button
    type="button"
    onClick={onClick}
    className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent"
  >
    {children}
  </button>
);
