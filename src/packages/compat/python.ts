// Python behaviour the sheet port depends on: truthiness, rounding and text formatting.
// Pure: no node: imports, because the dashboard page bundles it too.

/** Python truthiness: an empty list or object is false. */
export function truthy(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0;
  if (value !== null && typeof value === "object") return Object.keys(value).length > 0;
  return Boolean(value);
}

/** `a or b or c`: the first truthy value, else the last one. */
export function or<A, B>(a: A, b: B): NonNullable<A> | B;
export function or<A, B, C>(a: A, b: B, c: C): NonNullable<A> | NonNullable<B> | C;
export function or(...values: unknown[]): unknown {
  return values.find(truthy) ?? values[values.length - 1];
}

/** `obj.get(key, fallback)`: the fallback applies only when the key is absent. */
export function get<T extends object, K extends keyof T>(obj: T | null | undefined, key: K): T[K] | null;
export function get<T extends object, K extends keyof T, F>(obj: T | null | undefined, key: K, fallback: F): Exclude<T[K], undefined> | F;
export function get(obj: unknown, key: PropertyKey, fallback: unknown = null): unknown {
  return obj && Object.prototype.hasOwnProperty.call(obj, key) ? (obj as Record<PropertyKey, unknown>)[key] : fallback;
}

/** `f"{x:.{digits}f}"`: exact ties go to the even digit, unlike Number.toFixed. */
export function fixed(x: number, digits: number): string {
  const [whole, fraction] = Math.abs(x).toFixed(100).split(".");
  const rest = fraction.slice(digits);
  let kept = BigInt(whole + fraction.slice(0, digits));
  const half = "5".padEnd(rest.length, "0");
  if (rest > half || (rest === half && kept % 2n === 1n)) kept += 1n;
  const text = kept.toString().padStart(digits + 1, "0");
  const sign = x < 0 ? "-" : "";
  return sign + (digits ? `${text.slice(0, -digits)}.${text.slice(-digits)}` : text);
}

/** `round(x)`: half to even. */
export function round(x: number): number {
  return Number(fixed(x, 0));
}

/** `f"{x:g}"` for the small numbers used here. */
export function general(x: number): string {
  return String(Number(x.toPrecision(6)));
}

/** `f"{n:,}"` */
export function commas(n: number): string {
  const text = String(n);
  const start = text.startsWith("-") ? 1 : 0;
  let end = start;
  while (end < text.length && text[end] >= "0" && text[end] <= "9") end++;
  let whole = text.slice(start, end);
  for (let at = whole.length - 3; at > 0; at -= 3) whole = `${whole.slice(0, at)},${whole.slice(at)}`;
  return text.slice(0, start) + whole + text.slice(end);
}

/** `s.rstrip(chars)`. A loop, because a regex such as /x+$/ backtracks badly on long runs. */
export function rstrip(text: string, chars: string): string {
  let end = text.length;
  while (end > 0 && chars.includes(text[end - 1])) end--;
  return text.slice(0, end);
}

/** `s.strip(chars)` */
export function strip(text: string, chars: string): string {
  let start = 0;
  while (start < text.length && chars.includes(text[start])) start++;
  return rstrip(text.slice(start), chars);
}

/** `repr(value)` */
export function repr(value: unknown): string {
  if (typeof value === "string") {
    const quote = value.includes("'") && !value.includes('"') ? '"' : "'";
    const body = value.replaceAll("\\", "\\\\").replaceAll("\n", "\\n").replaceAll("\r", "\\r").replaceAll("\t", "\\t");
    return quote + (quote === "'" ? body.replaceAll("'", "\\'") : body) + quote;
  }
  if (Array.isArray(value)) return `[${value.map(repr).join(", ")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.entries(value).map(([k, v]) => `${repr(k)}: ${repr(v)}`).join(", ")}}`;
  }
  return str(value);
}

/** `str(value)` */
export function str(value: unknown): string {
  if (value === null || value === undefined) return "None";
  if (typeof value === "boolean") return value ? "True" : "False";
  return typeof value === "object" ? repr(value) : String(value);
}

/** `html.escape(value)` */
export function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#x27;");
}

export function lines(text: string): string[] {
  const out = text.split(/\r\n|\r|\n/);
  if (out[out.length - 1] === "") out.pop();
  return out;
}

export function compare<T extends string | number>(a: T, b: T): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** `Counter`: counts in first-seen order. */
export function count<T>(items: T[]): Map<T, number> {
  const out = new Map<T, number>();
  for (const item of items) out.set(item, (out.get(item) ?? 0) + 1);
  return out;
}

/** `Counter.most_common()`: highest count first, ties in first-seen order. */
export function mostCommon<T>(counter: Map<T, number>): [T, number][] {
  return [...counter].sort((a, b) => b[1] - a[1]);
}

/** sum() of floats as Python 3.12+ does it (Neumaier compensation): a plain loop can differ in the last digit. */
export function sum(values: number[]): number {
  let total = 0;
  let lost = 0;
  for (const value of values) {
    const next = total + value;
    lost += Math.abs(total) >= Math.abs(value) ? total - next + value : value - next + total;
    total = next;
  }
  return total + lost;
}
