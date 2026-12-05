/** Unix seconds now. */
export const nowSeconds = () => Math.floor(Date.now() / 1000);

const UNITS: [number, string, string][] = [
  [60, "m", "minute"],
  [60, "h", "hour"],
  [24, "d", "day"],
  [7, "w", "week"],
  [4.348, "mo", "month"],
  [12, "y", "year"],
];

function split(seconds: number, now: number): { n: number; short: string; long: string } | null {
  let n = Math.max(0, now - seconds) / 60;
  if (n < 1) return null;
  let unit = UNITS[0];
  for (let i = 1; i < UNITS.length && n >= UNITS[i][0]; i++) {
    n /= UNITS[i][0];
    unit = UNITS[i];
  }
  return { n: Math.floor(n), short: unit[1], long: unit[2] };
}

/** How long ago, in a few characters: "now", "5m", "3h", "2d", "3w", "5mo", "2y". */
export function ago(seconds: number, now = nowSeconds()): string {
  const s = split(seconds, now);
  return s ? `${s.n}${s.short}` : "now";
}

/** How long ago, in words: "just now", "1 minute ago", "3 hours ago". */
export function agoLong(seconds: number, now = nowSeconds()): string {
  const s = split(seconds, now);
  return s ? `${s.n} ${s.long}${s.n === 1 ? "" : "s"} ago` : "just now";
}

/** How long something has run: "<1 min", "12 min", "1 h 5 min". */
export function elapsed(since: number, now = nowSeconds()): string {
  const min = Math.max(0, Math.floor((now - since) / 60));
  return min < 1 ? "<1 min" : min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
}

/** "18:10" today, "Sat 04:00" within a week, "6 Dec" beyond. */
export function clock(seconds: number, now = nowSeconds()): string {
  const d = new Date(seconds * 1000);
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const days = Math.abs(seconds - now) / 86400;
  if (new Date(now * 1000).toDateString() === d.toDateString()) return time;
  if (days < 7) return `${d.toLocaleDateString([], { weekday: "short" })} ${time}`;
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}
