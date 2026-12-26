import { Copy, ImageIcon, MessageSquareTextIcon, NotebookPen, Star, Tag } from "lucide-react";
import type { ReactElement } from "react";
import { type Asset, SHOWCASE } from "@/api";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { type Regenerated, stepsFor } from "@/regenerate";

/** The right-click menu of the results, for everything selected. children is the element that holds the cards. */
export function AssetMenu({
  assets,
  list,
  onOpen,
  onCopy,
  onAddToList,
  onTag,
  onLabel,
  onRegenerate,
  children,
}: {
  assets: Asset[];
  list: string;
  /** Selects the card that was right-clicked, none for a gap. Returns whether anything is selected. */
  onOpen: (key: string | undefined) => boolean;
  onCopy: () => void;
  onAddToList: () => void;
  onTag: () => void;
  onLabel: () => void;
  onRegenerate: (what: Regenerated[]) => void;
  children: ReactElement;
}) {
  const applies = (what: Regenerated) => stepsFor([what], assets).length > 0;
  return (
    <ContextMenu
      onOpenChange={(open, details) => {
        if (!open) return;
        const card = (details.event.target as Element).closest<HTMLElement>("[data-asset-card]");
        if (!onOpen(card?.dataset.assetCard)) details.cancel();
      }}
    >
      <ContextMenuTrigger render={children} />
      <ContextMenuContent>
        <ContextMenuItem onClick={onCopy}>
          <Copy />
          Copy references
        </ContextMenuItem>
        <ContextMenuItem onClick={onAddToList}>
          <Star />
          Add to {list}
        </ContextMenuItem>
        {!SHOWCASE && (
          <>
            <ContextMenuItem onClick={onTag}>
              <Tag />
              Tag…
            </ContextMenuItem>
            <ContextMenuItem onClick={onLabel}>
              <NotebookPen />
              Label…
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem
              disabled={!applies("preview")}
              onClick={() => onRegenerate(["preview"])}
            >
              <ImageIcon />
              Regenerate preview
            </ContextMenuItem>
            <ContextMenuItem
              disabled={!applies("description")}
              onClick={() => onRegenerate(["description"])}
            >
              <MessageSquareTextIcon />
              Regenerate description
            </ContextMenuItem>
            {applies("preview") && applies("description") && (
              <ContextMenuItem inset onClick={() => onRegenerate(["preview", "description"])}>
                Regenerate both
              </ContextMenuItem>
            )}
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}
