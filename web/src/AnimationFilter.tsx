import { useState } from "react";
import { X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";

type Animations = { withAnimation: string; minAnimations: string };
const NONE: Animations = { withAnimation: "", minAnimations: "" };

/** Keeps the characters that have the animations a game needs. */
export function AnimationFilter({
  value,
  onChange,
}: {
  value: Animations;
  onChange: (value: Animations) => void;
}) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(NONE);
  if (value.withAnimation || value.minAnimations)
    return (
      <Badge variant="secondary" render={<button type="button" onClick={() => onChange(NONE)} />}>
        {[
          value.withAnimation && `Can play ${value.withAnimation.split(",").join(", ")}`,
          value.minAnimations && `At least ${value.minAnimations} clips`,
        ]
          .filter(Boolean)
          .join(" · ")}
        <X />
      </Badge>
    );
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setForm(NONE);
        setOpen(next);
      }}
    >
      <PopoverTrigger render={<Button size="xs" variant="ghost" />}>Can play…</PopoverTrigger>
      <PopoverContent align="start">
        <PopoverTitle className="sr-only">Characters that can play</PopoverTitle>
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            setOpen(false);
            onChange({
              ...form,
              withAnimation: form.withAnimation
                .split(",")
                .map((words) => words.trim())
                .filter(Boolean)
                .join(","),
            });
          }}
        >
          <label className="flex flex-col gap-1.5">
            <span className="font-medium">Can play</span>
            <Input
              placeholder="hit, death"
              value={form.withAnimation}
              onChange={({ target }) => setForm({ ...form, withAnimation: target.value })}
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="font-medium">At least this many clips</span>
            <Input
              type="number"
              min={1}
              value={form.minAnimations}
              onChange={({ target }) => setForm({ ...form, minAnimations: target.value })}
            />
          </label>
          <Button
            type="submit"
            variant="outline"
            className="self-start"
            disabled={!form.withAnimation.trim() && !form.minAnimations}
          >
            Show them
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}
