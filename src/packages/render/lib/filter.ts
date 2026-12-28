// Which rows a table shows: the include and exclude picks and the typed expression of each column. Pure.

/** A pick: a pattern found anywhere in a value (* is a wildcard), or, when exact, one whole value. */
export type Chip = { include: boolean; pattern: string; exact: boolean };
export type ColumnFilter = { chips: Chip[]; expression: string };
export type Kind = "text" | "choice" | "num";

export const PAGE = 50;
export const empty = (): ColumnFilter => ({ chips: [], expression: "" });

/** Case-insensitive substring; * stands for any run of characters. No regular expression, so no backtracking. */
export function contains(pattern: string): (value: string) => boolean {
  const parts = pattern.toLowerCase().split("*");
  return (value) => {
    const text = value.toLowerCase();
    let from = 0;
    return parts.every((part) => {
      const at = text.indexOf(part, from);
      from = at + part.length;
      return at >= 0;
    });
  };
}

const matches = (chip: Chip, value: string) => (chip.exact ? value === chip.pattern : contains(chip.pattern)(value));

export const excluded = (value: string, chips: Chip[]) => chips.some((c) => !c.include && matches(c, value));

/** A row passes when it matches at least one include (if there is any) and no exclude. */
export function picked(value: string, chips: Chip[]): boolean {
  const includes = chips.filter((c) => c.include);
  return (!includes.length || includes.some((c) => matches(c, value))) && !excluded(value, chips);
}

/** Excluded by a pattern, which ticking the one value cannot undo: its chip has to go. */
export const held = (value: string, chips: Chip[]) => chips.some((c) => !c.include && !c.exact && matches(c, value));

const NUMBER = /^\d+(?:\.\d+)?$/;
const OPERATORS: [string, (n: number, v: number) => boolean][] = [[">=", (n, v) => n >= v], ["<=", (n, v) => n <= v],
  [">", (n, v) => n > v], ["<", (n, v) => n < v], ["=", (n, v) => n === v]];

/** Number filters: 42, >100, >=100, <30, <=30 or 10-50. null when it is none of these. */
export function range(expression: string): ((n: number) => boolean) | null {
  const s = expression.replaceAll(" ", "").replaceAll(",", "");
  const ends = s.split("-");
  if (ends.length === 2 && ends.every((end) => NUMBER.test(end))) {
    const [a, b] = ends.map(Number);
    return (n) => n >= Math.min(a, b) && n <= Math.max(a, b);
  }
  const [operator, test] = OPERATORS.find(([o]) => s.startsWith(o)) ?? ["", (n: number, v: number) => n === v];
  const rest = s.slice(operator.length);
  if (!NUMBER.test(rest)) return null;
  const v = Number(rest);
  return (n) => test(n, v);
}

export function passes(value: string, filter: ColumnFilter, kind: Kind): boolean {
  if (!picked(value, filter.chips)) return false;
  const expression = filter.expression.trim();
  if (!expression) return true;
  if (kind !== "num") return value.toLowerCase().includes(expression.toLowerCase());
  const within = range(expression);
  return !within || within(Number.parseFloat(value.replaceAll(",", "")));
}

/** The distinct values with how many rows have each, commonest first and then by value. */
export function distinct(values: string[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "en", { numeric: true }));
}

/** Add a pattern pick, replacing the same pattern picked either way. */
export function add(chips: Chip[], chip: Chip): Chip[] {
  return [...chips.filter((c) => c.pattern !== chip.pattern || c.exact !== chip.exact), chip];
}

/** Tick or untick one value. */
export function toggle(chips: Chip[], value: string, on: boolean): Chip[] {
  const rest = chips.filter((c) => !(c.exact && c.pattern === value));
  const exact = (include: boolean): Chip => ({ include, pattern: value, exact: true });
  if (on) return picked(value, rest) ? rest : [...rest, exact(true)];
  // With other includes left, dropping this value's own include may be enough.
  if (rest.some((c) => c.include)) return picked(value, rest) ? [...rest, exact(false)] : rest;
  return [...chips.filter((c) => c.include || !c.exact || c.pattern !== value), exact(false)];
}

export const label = (column: string, chip: Chip) => {
  const pattern = chip.exact ? `"${chip.pattern}"` : chip.pattern;
  return `${column}: ${chip.include ? "+" : "−"} ${pattern}`;
};

/** Filters of every table, by table title and column heading, as they are kept in the address. */
export type State = Record<string, Record<string, ColumnFilter>>;
type Stored = Record<string, Record<string, [[number, string, number][], string]>>;

export function encode(state: State): string {
  const stored: Stored = {};
  for (const [table, columns] of Object.entries(state)) {
    for (const [column, f] of Object.entries(columns)) {
      if (!f.chips.length && !f.expression) continue;
      (stored[table] ??= {})[column] = [f.chips.map((c) => [Number(c.include), c.pattern, Number(c.exact)]), f.expression];
    }
  }
  return Object.keys(stored).length ? "f=" + encodeURIComponent(JSON.stringify(stored)) : "";
}

/** The filters in an address ("#f=…" or "#part&f=…"). Anything else in it, or damaged, is no filter. */
export function decode(hash: string): State {
  const found = hash.slice(1).split("&").find((part) => part.startsWith("f="));
  const state: State = {};
  if (!found) return state;
  try {
    for (const [table, columns] of Object.entries(JSON.parse(decodeURIComponent(found.slice(2))) as Stored)) {
      for (const [column, [chips, expression]] of Object.entries(columns)) {
        (state[table] ??= {})[column] = { expression: String(expression),
          chips: chips.map(([include, pattern, exact]) => ({ include: Boolean(include), pattern: String(pattern), exact: Boolean(exact) })) };
      }
    }
  } catch {
    return {};
  }
  return state;
}
