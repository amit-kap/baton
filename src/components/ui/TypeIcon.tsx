import { Bot, Bug, Palette, SquarePlus, Tag, Wrench, type LucideIcon } from "lucide-react";
import { cn } from "@amit-kap/glaze/lib/utils";

/** What each item type is, in a word and a picture. */
export const TYPE_META: Record<string, { icon: LucideIcon; label: string }> = {
  bug: { icon: Bug, label: "Bug" },
  ux: { icon: Palette, label: "UX" },
  feat: { icon: SquarePlus, label: "Feature" },
  ax: { icon: Bot, label: "Agent experience" },
  chore: { icon: Wrench, label: "Chore" },
};

export const typeLabel = (type: string | null) => (type ? TYPE_META[type]?.label ?? type : "No type");

/** The icon of an item's type; named for assistive tech, with the name as its tooltip. */
export function TypeIcon({ type, size = 14, className }: { type: string | null; size?: number; className?: string }) {
  const Icon = (type && TYPE_META[type]?.icon) || Tag;
  const label = typeLabel(type);
  return (
    <span role="img" aria-label={label} title={label} className={cn("inline-flex shrink-0", className)}>
      <Icon size={size} aria-hidden />
    </span>
  );
}
