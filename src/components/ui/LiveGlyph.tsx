import { cn } from "@amit-kap/glaze/lib/utils";

// Each dot's place in the wave: it runs corner to corner.
const DELAYS = [0, 1, 2, 1, 2, 3, 2, 3, 4];

/** Nine dots with a wave running through them: something is being worked on now. Takes the text colour. */
export function LiveGlyph({ className }: { className?: string }) {
  return (
    <span aria-hidden className={cn("live-glyph grid size-3 shrink-0 grid-cols-3 gap-px", className)}>
      {DELAYS.map((d, i) => (
        <span
          key={i}
          className="rounded-[1px] bg-current"
          style={{ animation: "live-dot 1.2s ease-in-out infinite", animationDelay: `${d * 110}ms` }}
        />
      ))}
    </span>
  );
}
