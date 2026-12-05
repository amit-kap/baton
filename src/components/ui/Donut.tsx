import { cn } from "@amit-kap/glaze/lib/utils";

interface Props {
  /** 0 to 100; null draws the empty track only. */
  value: number | null;
  /** Where on the ring a small mark sits, 0 to 100 (the level at which Baton holds). */
  mark?: number;
  /** Pixels. */
  size?: number;
  stroke?: number;
  className?: string;
  children?: React.ReactNode;
}

/** A ring that fills clockwise from the top. Takes the text colour; children sit in the middle. */
export function Donut({ value, mark, size = 16, stroke = 3, className, children }: Props) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = value === null ? 0 : Math.min(100, Math.max(0, value));
  const angle = ((mark ?? 0) / 100) * 2 * Math.PI - Math.PI / 2;
  return (
    <span className={cn("relative inline-grid shrink-0 place-items-center", className)} style={{ width: size, height: size }}>
      <svg aria-hidden width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="absolute inset-0 -rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} className="stroke-current opacity-20" />
        {pct > 0 && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={`${(pct / 100) * c} ${c}`}
            className="stroke-current transition-[stroke-dasharray] duration-(--duration-moderate)"
          />
        )}
      </svg>
      {mark !== undefined && (
        <span
          aria-hidden
          className="absolute size-0.5 rounded-full bg-background"
          style={{ left: size / 2 + r * Math.cos(angle) - 1, top: size / 2 + r * Math.sin(angle) - 1 }}
        />
      )}
      {children}
    </span>
  );
}
