import { lazy, Suspense, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { AnchoredDialogContent } from "@/components/variants/dialog";

const TendrilStudio = lazy(() => import("@/viewers/TendrilStudio"));

export function TendrilDialog({
  model,
  motion,
  onOpenChange,
}: {
  model?: string;
  motion?: string;
  onOpenChange?: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        setOpen(value);
        onOpenChange?.(value);
      }}
    >
      <DialogTrigger render={<Button variant="outline" />}>Add tentacles</DialogTrigger>
      <AnchoredDialogContent className="sm:max-w-5xl">
        <DialogTitle>Add tentacles</DialogTitle>
        <Suspense fallback={<p>Loading the studio…</p>}>
          {open && <TendrilStudio model={model} motion={motion} />}
        </Suspense>
      </AnchoredDialogContent>
    </Dialog>
  );
}
