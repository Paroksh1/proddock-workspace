/** Date, number and range helpers. Pure functions, safe on server and client. */

export function tzOffsetMinutes(tz: string, at: Date): number {
  const part = new Intl.DateTimeFormat("en-GB", { timeZone: tz, timeZoneName: "longOffset" })
    .formatToParts(at)
    .find((p) => p.type === "timeZoneName")?.value;
  const m = part?.match(/GMT([+-])(\d{2}):?(\d{2})?/);
  if (!m) return 0;
  const sign = m[1] === "-" ? -1 : 1;
  return sign * (Number(m[2]) * 60 + Number(m[3] ?? 0));
}

/** YYYY-MM-DD of an instant as seen in a time zone. */
export function ymdInTz(at: Date, tz: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** The UTC instant of local midnight for a YYYY-MM-DD date in a time zone. */
export function zonedMidnight(ymd: string, tz: string): Date {
  const [y, m, d] = ymd.split("-").map(Number);
  const guess = new Date(Date.UTC(y, m - 1, d));
  const off = tzOffsetMinutes(tz, guess);
  const first = new Date(guess.getTime() - off * 60_000);
  const off2 = tzOffsetMinutes(tz, first);
  return off2 === off ? first : new Date(guess.getTime() - off2 * 60_000);
}

export function addDays(ymd: string, days: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return t.toISOString().slice(0, 10);
}

export type RangeKey = "today" | "week" | "7d" | "month" | "campaign" | "custom";

export const RANGE_OPTIONS: { value: RangeKey; label: string }[] = [
  { value: "today", label: "Today" },
  { value: "week", label: "This week" },
  { value: "7d", label: "Last 7 days" },
  { value: "month", label: "This month" },
  { value: "campaign", label: "Entire campaign" },
  { value: "custom", label: "Custom range" },
];

export interface ResolvedRange {
  key: RangeKey;
  from: Date;
  to: Date;
  fromYmd: string;
  toYmd: string; // inclusive last day
  label: string;
}

/** Resolve a named range in the workspace's time zone. `to` is exclusive. */
export function resolveRange(
  key: string | undefined,
  tz: string,
  opts: { campaignStart?: string | null; customFrom?: string; customTo?: string; now?: Date } = {},
): ResolvedRange {
  const now = opts.now ?? new Date();
  const today = ymdInTz(now, tz);
  const k = (RANGE_OPTIONS.some((r) => r.value === key) ? key : "campaign") as RangeKey;
  let fromYmd = today;
  let toYmd = today;
  if (k === "week") {
    const dow = new Date(today + "T00:00:00Z").getUTCDay(); // 0 = Sunday
    fromYmd = addDays(today, -((dow + 6) % 7)); // Monday
  } else if (k === "7d") {
    fromYmd = addDays(today, -6);
  } else if (k === "month") {
    fromYmd = today.slice(0, 8) + "01";
  } else if (k === "campaign") {
    fromYmd = opts.campaignStart ?? "2020-01-01";
  } else if (k === "custom") {
    const valid = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
    fromYmd = valid(opts.customFrom) ? opts.customFrom! : addDays(today, -6);
    toYmd = valid(opts.customTo) ? opts.customTo! : today;
    if (toYmd < fromYmd) [fromYmd, toYmd] = [toYmd, fromYmd];
  }
  const label =
    k === "custom"
      ? `${formatDate(fromYmd)} – ${formatDate(toYmd)}`
      : RANGE_OPTIONS.find((r) => r.value === k)!.label;
  return {
    key: k,
    from: zonedMidnight(fromYmd, tz),
    to: zonedMidnight(addDays(toYmd, 1), tz),
    fromYmd,
    toYmd,
    label,
  };
}

const dateFmtCache = new Map<string, Intl.DateTimeFormat>();
function fmt(opts: Intl.DateTimeFormatOptions, tz?: string) {
  const key = JSON.stringify(opts) + (tz ?? "");
  let f = dateFmtCache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat("en-GB", { ...opts, ...(tz ? { timeZone: tz } : {}) });
    dateFmtCache.set(key, f);
  }
  return f;
}

/** "7 Dec 2026" for a YYYY-MM-DD string or Date. */
export function formatDate(v: string | Date | null | undefined, tz?: string): string {
  if (!v) return "—";
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
    return fmt({ day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(v + "T00:00:00Z"));
  }
  const d = typeof v === "string" ? new Date(v) : v;
  if (Number.isNaN(d.getTime())) return "—";
  return fmt({ day: "numeric", month: "short", year: "numeric" }, tz).format(d);
}

export function formatLongDate(v: string | Date | null | undefined, tz?: string): string {
  if (!v) return "—";
  const d = typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(v + "T00:00:00Z") : new Date(v);
  return fmt({ day: "numeric", month: "long", year: "numeric", ...(typeof v === "string" && v.length === 10 ? { timeZone: "UTC" } : {}) }, typeof v === "string" && v.length === 10 ? undefined : tz).format(d);
}

/** "7 Dec 2026, 14:05" in the given time zone. */
export function formatDateTime(v: string | Date | null | undefined, tz?: string): string {
  if (!v) return "—";
  const d = typeof v === "string" ? new Date(v) : v;
  if (Number.isNaN(d.getTime())) return "—";
  return fmt({ day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }, tz).format(d);
}

export function formatTime(v: string | Date | null | undefined, tz?: string): string {
  if (!v) return "—";
  const d = typeof v === "string" ? new Date(v) : v;
  return fmt({ hour: "2-digit", minute: "2-digit", hour12: false }, tz).format(d);
}

export function timeAgo(v: string | Date | null | undefined, now = new Date()): string {
  if (!v) return "—";
  const d = typeof v === "string" ? new Date(v) : v;
  const s = Math.round((now.getTime() - d.getTime()) / 1000);
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const days = Math.round(h / 24);
  if (days < 7) return `${days} d ago`;
  return formatDate(d);
}

export function formatScore(total: number | null | undefined, max: number | null | undefined): string {
  if (total === null || total === undefined) return "—";
  const t = Number.isInteger(Number(total)) ? String(Number(total)) : Number(total).toFixed(1);
  if (max === null || max === undefined) return t;
  const mx = Number.isInteger(Number(max)) ? String(Number(max)) : Number(max).toFixed(1);
  return `${t}/${mx}`;
}

export function pct(num: number, den: number): string | null {
  if (!den) return null;
  return `${Math.round((num / den) * 1000) / 10}%`;
}

export function plural(n: number, one: string, many = one + "s"): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Value of a datetime-local input for an instant in a time zone. */
export function toLocalInput(v: Date | string | null | undefined, tz: string): string {
  if (!v) return "";
  const d = typeof v === "string" ? new Date(v) : v;
  const ymd = ymdInTz(d, tz);
  const hm = fmt({ hour: "2-digit", minute: "2-digit", hour12: false }, tz).format(d);
  return `${ymd}T${hm}`;
}

/** Parse a datetime-local input ("2026-12-07T14:05") interpreted in a time zone. */
export function fromLocalInput(v: string, tz: string): Date | null {
  const m = v.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/);
  if (!m) return null;
  const midnight = zonedMidnight(m[1], tz);
  return new Date(midnight.getTime() + (Number(m[2]) * 60 + Number(m[3])) * 60_000);
}

export function initials(name: string | null | undefined): string {
  if (!name) return "?";
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((s) => s[0]!.toUpperCase())
    .join("");
}

export function safeUrl(u: string | null | undefined): string | null {
  if (!u) return null;
  const v = u.trim();
  if (/^https?:\/\//i.test(v)) return v;
  if (/^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(v)) return "https://" + v;
  return null;
}

/** Current time for server-rendered pages. Each request renders once, so reading the clock here is deliberate. */
export function requestTime(): number {
  return Date.now();
}
