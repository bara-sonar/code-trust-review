// SonarQube timestamps, parsed as Python's strptime("%Y-%m-%dT%H:%M:%S%z") does. Pure.
const SHAPE = /^(\d{4})-(\d{1,2})-(\d{1,2})[Tt](\d{1,2}):(\d{1,2}):(\d{1,2})(Z|([+-])(\d\d):?(\d\d)(?::?\d\d(?:\.\d+)?)?)$/;

export type Time = { ms: number; date: string };

export function parseTime(text: unknown): Time | null {
  const m = typeof text === "string" ? SHAPE.exec(text) : null;
  if (!m) return null;
  const [year, month, day, hour, minute, second] = m.slice(1, 7).map(Number);
  const utc = new Date(Date.UTC(2000, month - 1, day, hour, minute, second));
  utc.setUTCFullYear(year, month - 1, day);
  if (utc.getUTCMonth() !== month - 1 || utc.getUTCDate() !== day || hour > 23 || minute > 59 || second > 59) return null;
  const offset = m[7] === "Z" ? 0 : (m[8] === "-" ? -1 : 1) * (Number(m[9]) * 60 + Number(m[10])) * 60000;
  return { ms: utc.getTime() - offset, date: `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}` };
}

export function daysAgo(text: unknown, now: Time): number | null;
export function daysAgo(text: unknown, now: Time, fallback: number): number;
export function daysAgo(text: unknown, now: Time, fallback: number | null = null): number | null {
  const then = text ? parseTime(text) : null;
  return then ? Math.floor((now.ms - then.ms) / 86400000) : fallback;
}

/** When the data was collected, so re-scoring old data gives the same ages. */
export function collectionTime(text: unknown): Time {
  const parsed = parseTime(text);
  if (parsed) return parsed;
  const now = new Date();
  return { ms: now.getTime(), date: now.toISOString().slice(0, 10) };
}
