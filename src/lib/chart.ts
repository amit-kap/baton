/** Plain-SVG line chart maths: scales, gaps for missing values, the nearest point to a pointer. */

/** The top of a y-axis for values up to `max`: 1, 2, 5 or 10 times a power of ten. Never zero. */
export function niceMax(max: number): number {
  if (!(max > 0)) return 1;
  const pow = 10 ** Math.floor(Math.log10(max));
  const f = max / pow;
  const step = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
  return step * pow;
}

/** `count + 1` evenly spaced tick values from 0 to `top`. */
export function ticks(top: number, count = 4): number[] {
  return Array.from({ length: count + 1 }, (_, i) => (top * i) / count);
}

/** x for point `i` of `n`, spread from `left` to `right`; one point sits in the middle. */
export function xAt(i: number, n: number, left: number, right: number): number {
  return n <= 1 ? (left + right) / 2 : left + ((right - left) * i) / (n - 1);
}

/** y for `value` on a 0..top axis drawn between `bottom` (0) and `topPx` (top). */
export function yAt(value: number, top: number, bottom: number, topPx: number): number {
  return bottom - (Math.min(value, top) / top) * (bottom - topPx);
}

export interface Pt {
  x: number;
  y: number | null;
}

/** One SVG path per run of consecutive known values, so a null leaves a gap. A lone point has no path (its marker shows it). */
export function linePaths(points: Pt[]): string[] {
  const out: string[] = [];
  let run: string[] = [];
  const flush = () => {
    if (run.length > 1) out.push(run.join(" "));
    run = [];
  };
  for (const p of points) {
    if (p.y === null) flush();
    else run.push(`${run.length ? "L" : "M"}${round(p.x)} ${round(p.y)}`);
  }
  flush();
  return out;
}

const round = (n: number) => Math.round(n * 100) / 100;

/** Index of the x closest to `px`; -1 when there are none. */
export function nearestIndex(xs: number[], px: number): number {
  let best = -1;
  let dist = Infinity;
  xs.forEach((x, i) => {
    const d = Math.abs(x - px);
    if (d < dist) {
      dist = d;
      best = i;
    }
  });
  return best;
}

/** Which of `n` labels to draw so at most `max` show, always including the first and last. */
export function labelIndexes(n: number, max: number): number[] {
  if (n <= 0) return [];
  if (n <= max) return Array.from({ length: n }, (_, i) => i);
  const step = Math.ceil((n - 1) / (max - 1));
  const out: number[] = [];
  for (let i = 0; i < n; i += step) out.push(i);
  if (out[out.length - 1] !== n - 1) {
    // Drop a label that would crowd the last one.
    if (n - 1 - out[out.length - 1] < step / 2) out.pop();
    out.push(n - 1);
  }
  return out;
}
