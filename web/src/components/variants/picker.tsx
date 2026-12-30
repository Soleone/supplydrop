import type { ComponentProps } from "react";
import { cn } from "cn";
import { Input } from "@/components/ui/input";
import { PopoverContent } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";

const widths = {
  word: "w-60 gap-1.5 p-1.5",
  grid: "w-88 p-2.5",
  list: "w-128 gap-2 p-2",
  text: "w-128 gap-3 p-4",
};

/** The popups of a thing's form, as wide as what they list. */
export function PickerContent({
  kind,
  ...props
}: Omit<ComponentProps<typeof PopoverContent>, "className"> & { kind: keyof typeof widths }) {
  return (
    <PopoverContent
      align="start"
      {...props}
      className={`${widths[kind]} max-w-[min(var(--available-width),calc(100vw-2rem))]`}
    />
  );
}

const bare =
  "-mx-3 w-[calc(100%+1.5rem)] border-transparent bg-transparent px-3 shadow-none hover:border-input dark:bg-transparent";

/** A name that reads as the page's title until it is typed in. */
export function TitleInput(props: Omit<ComponentProps<typeof Input>, "className">) {
  return (
    <Input
      {...props}
      className={cn(
        bare,
        "h-auto py-1 font-heading text-3xl font-semibold tracking-tight md:text-3xl",
      )}
    />
  );
}

export function ProseInput(props: Omit<ComponentProps<typeof Textarea>, "className">) {
  return (
    <Textarea
      rows={1}
      {...props}
      className={cn(
        bare,
        "min-h-0 max-w-prose resize-none py-1.5 text-base text-foreground/85 md:text-base",
      )}
    />
  );
}
