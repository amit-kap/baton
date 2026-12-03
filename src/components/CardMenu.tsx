import { Fragment } from "react";
import { Check, Ellipsis, type LucideIcon } from "lucide-react";
import { Button } from "@amit-kap/glaze/components/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@amit-kap/glaze/components/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@amit-kap/glaze/components/dropdown-menu";

export interface MenuChoice {
  label: string;
  onSelect: () => void;
  /** Marks the current value. */
  current?: boolean;
}

export interface MenuEntry {
  label: string;
  icon: LucideIcon;
  onSelect?: () => void;
  /** A submenu instead of an action. */
  choices?: MenuChoice[];
  destructive?: boolean;
  separatorBefore?: boolean;
}

/** The same entries in both menu kits, so the button and right-click always agree. */
function Entries({ entries, kit }: { entries: MenuEntry[]; kit: "dropdown" | "context" }) {
  const K =
    kit === "dropdown"
      ? { Item: DropdownMenuItem, Sep: DropdownMenuSeparator, Sub: DropdownMenuSub, Trigger: DropdownMenuSubTrigger, Content: DropdownMenuSubContent }
      : { Item: ContextMenuItem, Sep: ContextMenuSeparator, Sub: ContextMenuSub, Trigger: ContextMenuSubTrigger, Content: ContextMenuSubContent };
  return entries.map((e) => {
    const Icon = e.icon;
    return (
      <Fragment key={e.label}>
        {e.separatorBefore && <K.Sep />}
        {e.choices ? (
          <K.Sub>
            <K.Trigger>
              <Icon />
              {e.label}
            </K.Trigger>
            <K.Content>
              {e.choices.map((c) => (
                <K.Item key={c.label} onClick={c.onSelect}>
                  {c.label}
                  {c.current && <Check className="ml-auto" />}
                </K.Item>
              ))}
            </K.Content>
          </K.Sub>
        ) : (
          <K.Item variant={e.destructive ? "destructive" : "default"} onClick={e.onSelect}>
            <Icon />
            {e.label}
          </K.Item>
        )}
      </Fragment>
    );
  });
}

/** The Ellipsis button at a card's top right; shown on hover or focus. */
export function CardMenuButton({ entries }: { entries: MenuEntry[] }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon-xs" aria-label="Card actions" />}
        className="absolute top-2 right-2 opacity-0 transition-opacity group-hover/card:opacity-100 group-focus-within/card:opacity-100 data-popup-open:opacity-100"
        onDoubleClick={(e) => e.stopPropagation()}
      >
        <Ellipsis />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48">
        <Entries entries={entries} kit="dropdown" />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Right-click on a card opens the same entries. */
export function CardContextMenu({ entries, children }: { entries: MenuEntry[]; children: React.ReactNode }) {
  return (
    <ContextMenu>
      <ContextMenuTrigger className="flex flex-col">{children}</ContextMenuTrigger>
      <ContextMenuContent className="min-w-48">
        <Entries entries={entries} kit="context" />
      </ContextMenuContent>
    </ContextMenu>
  );
}
