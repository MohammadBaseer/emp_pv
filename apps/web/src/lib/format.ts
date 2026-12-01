const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export function timeAgo(at: number | undefined, now = Date.now()): string {
  if (!at) return "Never";
  const d = now - at;
  if (d < 0) {
    const f = -d;
    if (f < HOUR) return `in ${Math.max(1, Math.round(f / MIN))} min`;
    if (f < DAY) return `in ${Math.round(f / HOUR)} h`;
    return `in ${Math.round(f / DAY)} d`;
  }
  if (d < MIN) return "Just now";
  if (d < HOUR) return `${Math.round(d / MIN)} min ago`;
  if (d < DAY) return `${Math.round(d / HOUR)} h ago`;
  if (d < 2 * DAY) return "Yesterday";
  return `${Math.round(d / DAY)} days ago`;
}

export function formatDateTime(at: number): string {
  return new Date(at).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function formatDate(at: number): string {
  return new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

export function money(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

export function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join("");
}

export function plural(n: number, word: string, pluralWord = `${word}s`): string {
  return `${n} ${n === 1 ? word : pluralWord}`;
}

/** Deterministic pseudo-random bar heights for the activity waveform. */
export function waveformBars(seed: string, count = 24): number[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  const bars: number[] = [];
  for (let i = 0; i < count; i++) {
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    bars.push(0.2 + ((h >>> 0) % 1000) / 1250);
  }
  return bars;
}
