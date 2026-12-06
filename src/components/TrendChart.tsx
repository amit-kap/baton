import { useEffect, useRef, useState } from "react";
import { labelIndexes, linePaths, nearestIndex, niceMax, ticks, xAt, yAt } from "../lib/chart";
import { fmtRate, weekLabel, type WeekPoint } from "../lib/stats";

const H = 200;
const PAD = { top: 12, right: 16, bottom: 28, left: 40 };
const FALLBACK_W = 640;

/**
 * Needs input per 10 items by week: one neutral line, plain SVG.
 * One series, so there is no legend (the section title names it) and no categorical
 * palette to validate: hue belongs to board state, never to data (DESIGN.md).
 * A hover or focus shows a crosshair and a tooltip; weeks with no items leave a gap.
 */
export function TrendChart({ weeks }: { weeks: WeekPoint[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(FALLBACK_W);
  const [active, setActive] = useState<number | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(240, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const n = weeks.length;
  const left = PAD.left;
  const right = w - PAD.right;
  const bottom = H - PAD.bottom;
  const top = niceMax(Math.max(0, ...weeks.map((p) => p.value ?? 0)));
  const xs = weeks.map((_, i) => xAt(i, n, left + 8, right - 8));
  const ys = weeks.map((p) => (p.value === null ? null : yAt(p.value, top, bottom, PAD.top)));
  const paths = linePaths(xs.map((x, i) => ({ x, y: ys[i] })));
  const labels = new Set(labelIndexes(n, Math.max(2, Math.floor((right - left) / 72))));
  const point = active === null ? null : weeks[active];

  return (
    <div ref={box} className="relative w-full" onPointerLeave={() => setActive(null)}>
      <svg role="img" aria-label="Needs input per 10 items, by week" width={w} height={H} className="block overflow-visible">
        {ticks(top).map((t) => {
          const y = yAt(t, top, bottom, PAD.top);
          return (
            <g key={t}>
              <line x1={left} x2={right} y1={y} y2={y} className="stroke-border" strokeWidth={1} />
              <text x={left - 8} y={y} textAnchor="end" dominantBaseline="central" className="fill-muted-foreground text-xs tabular-nums">
                {Number.isInteger(t) ? t : t.toFixed(1)}
              </text>
            </g>
          );
        })}
        {weeks.map((p, i) =>
          labels.has(i) ? (
            <text key={p.weekStart} x={xs[i]} y={bottom + 18} textAnchor="middle" className="fill-muted-foreground text-xs tabular-nums">
              {weekLabel(p.weekStart)}
            </text>
          ) : null,
        )}
        {active !== null && <line x1={xs[active]} x2={xs[active]} y1={PAD.top} y2={bottom} className="stroke-muted-foreground" strokeWidth={1} />}
        {paths.map((d) => (
          <path key={d} d={d} fill="none" className="stroke-foreground" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
        ))}
        {weeks.map((p, i) =>
          ys[i] === null ? null : (
            <circle
              key={p.weekStart}
              cx={xs[i]}
              cy={ys[i] ?? 0}
              r={active === i ? 5 : 4}
              tabIndex={0}
              aria-label={`Week of ${weekLabel(p.weekStart)}: ${fmtRate(p.value)} per 10 items, ${p.asks} asks over ${p.items} items`}
              onFocus={() => setActive(i)}
              onBlur={() => setActive(null)}
              className="fill-foreground stroke-background outline-none"
              strokeWidth={2}
            />
          ),
        )}
        {/* The pointer snaps to the nearest week, so aim at a week, not at the line. */}
        <rect
          x={left}
          y={0}
          width={Math.max(0, right - left)}
          height={bottom}
          fill="transparent"
          onPointerMove={(e) => {
            const r = e.currentTarget.ownerSVGElement?.getBoundingClientRect();
            if (r) setActive(nearestIndex(xs, e.clientX - r.left));
          }}
        />
      </svg>
      {point && active !== null && (
        <div
          role="status"
          className="pointer-events-none absolute z-10 rounded-md bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md ring-1 ring-border"
          style={{ left: Math.min(Math.max(xs[active] + 12, 0), w - 168), top: 0, width: 156 }}
        >
          <div className="text-muted-foreground">Week of {weekLabel(point.weekStart)}</div>
          <div className="text-sm font-medium tabular-nums">{point.value === null ? "No items" : `${fmtRate(point.value)} per 10 items`}</div>
          <div className="text-muted-foreground tabular-nums">
            {point.asks} asks / {point.items} items
          </div>
        </div>
      )}
    </div>
  );
}
