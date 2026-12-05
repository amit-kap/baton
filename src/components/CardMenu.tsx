import { Fragment } from "react";
import { Check, Ellipsis, type LucideIcon } from "lucide-react";
import { Button } from "@amit-kap/glaze/components/button";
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

/** The menu entries; the button and right-click open the same menu. */
function Entries({ entries }: { entries: MenuEntry[] }) {
  const K = { Item: DropdownMenuItem, Sep: DropdownMenuSeparator, Sub: DropdownMenuSub, Trigger: DropdownMenuSubTrigger, Content: DropdownMenuSubContent };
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
export function CardMenuButton({
  entries,
  open,
  onOpenChange,
}: {
  entries: MenuEntry[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon-sm" aria-label="Card actions" />}
        className="absolute top-2 right-2 opacity-0 transition-opacity duration-(--duration-fast) group-hover/card:opacity-100 group-focus-within/card:opacity-100 data-popup-open:opacity-100"
        onDoubleClick={(e) => e.stopPropagation()}
      >
        <Ellipsis />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48">
        <Entries entries={entries} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
