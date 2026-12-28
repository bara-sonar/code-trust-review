// TOML for answers.toml (Node has no parser and the tool takes no dependencies). Pure: the dashboard page writes it too.
import { str, truthy } from "../../compat/python.ts";
import type { Overrides } from "../../model/review.ts";

export type TomlValue = string | number | boolean | TomlValue[] | TomlTable;
export type TomlTable = { [key: string]: TomlValue };

export const EXAMPLE = `# Optional. The report is complete without this file.
# Use it to override an automated answer or to answer a question the API cannot see.
# An answer here always wins and is shown as "override". Re-run with --offline to apply it.
#
# ["2.6"]
# answer = "Yes"            # "Yes" | "Partial" | "No" | "N/A"
# notes = "Convention is <team>_<repo>; outliers are legacy."
`;

const tomlValue = (value: unknown) =>
  typeof value === "boolean" ? String(value) : JSON.stringify(str(value)).replaceAll("\x7f", "\\u007f");
const tomlKey = (key: string) => (/^[A-Za-z0-9_-]+$/.test(key) ? key : tomlValue(key));

/** The text of answers.toml. Comments added by hand are not kept. */
export function answersToml(overrides: Overrides): string {
  const blocks = Object.entries(overrides)
    .filter(([, entry]) => entry && typeof entry === "object" && !Array.isArray(entry) && truthy(entry))
    .map(([ref, entry]) => `\n[${tomlValue(ref)}]\n` + Object.entries(entry as object).map(([k, v]) => `${tomlKey(k)} = ${tomlValue(v)}\n`).join(""));
  return EXAMPLE + blocks.join("");
}

const ESCAPES: Record<string, string> = { b: "\b", t: "\t", n: "\n", f: "\f", r: "\r", '"': '"', "\\": "\\" };
const BARE = /[A-Za-z0-9_-]/;

/** The number a bare word spells, or null. */
function asNumber(digits: string): number | null {
  if (/^(0x[0-9A-Fa-f]+|0o[0-7]+|0b[01]+)$/.test(digits)) return Number(digits);
  if (/^[+-]?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/.test(digits)) return Number(digits);
  if (!/^[+-]?(inf|nan)$/.test(digits)) return null;
  if (digits.endsWith("nan")) return Number.NaN;
  return digits.startsWith("-") ? -Infinity : Infinity;
}

export function parseToml(source: string): TomlTable {
  const text = source.replaceAll("\r\n", "\n");
  let at = 0;
  const root: TomlTable = Object.create(null);
  const declared = new Set<object>(); // tables named by a [header]: not to be declared twice
  const closed = new Set<object>(); // inline tables: nothing is added to them afterwards

  const fail = (what: string): never => {
    const before = text.slice(0, at).split("\n");
    throw new RangeError(`${what} (at line ${before.length}, column ${before.at(-1)!.length + 1})`);
  };
  const eat = (token: string) => (text.startsWith(token, at) ? ((at += token.length), true) : false);
  const expect = (token: string) => eat(token) || fail(`Expected "${token}"`);
  const spaces = () => { while (text[at] === " " || text[at] === "\t") at++; };
  const comment = () => { if (text[at] === "#") while (at < text.length && text[at] !== "\n") at++; };
  /** Whitespace, comments and newlines. */
  const blank = () => { for (;;) { spaces(); comment(); if (!eat("\n")) return; } };
  const isTable = (v: unknown): v is TomlTable => v !== null && typeof v === "object" && !Array.isArray(v);

  /** The character of a \\uXXXX or \\UXXXXXXXX escape, whose digits start here. */
  const unicode = (size: number): string => {
    const hex = text.slice(at, at + size);
    const code = /^[0-9A-Fa-f]+$/.test(hex) && hex.length === size ? Number.parseInt(hex, 16) : Number.NaN;
    if (!(code <= 0x10ffff) || (code >= 0xd800 && code <= 0xdfff)) fail("Invalid unicode escape");
    at += hex.length;
    return String.fromCodePoint(code);
  };

  /** What follows a backslash in a basic string. */
  const escape = (multi: boolean): string => {
    const e = text[at++];
    if (e in ESCAPES) return ESCAPES[e];
    if (e === "u") return unicode(4);
    if (e === "U") return unicode(8);
    if (!multi || !/^[ \t]*\n/.test(text.slice(at - 1))) return fail("Invalid escape");
    at--; // a backslash at the end of a line swallows the line break and the indentation
    while (" \t\n".includes(text[at] ?? "x")) at++;
    return "";
  };

  const allowed = (c: string, multi: boolean) => {
    if (c === "\n" && !multi) fail("Unterminated string");
    if (c < " " && c !== "\t" && c !== "\n") fail("Illegal character in a string");
  };

  /** Past the closing quotes of a multi-line string: any quotes beyond the three belong to it. */
  const closing = (quote: string): string => {
    let extra = "";
    at += 3;
    while (text[at] === quote) { extra += quote; at++; }
    return extra;
  };

  const string = (): string => {
    const quote = text[at];
    const multi = eat(quote.repeat(3));
    if (!multi) at++;
    else eat("\n");
    let out = "";
    for (;;) {
      if (at >= text.length) fail("Unterminated string");
      if (multi && text.startsWith(quote.repeat(3), at)) return out + closing(quote);
      const c = text[at++];
      if (!multi && c === quote) return out;
      allowed(c, multi);
      out += c === "\\" && quote !== "'" ? escape(multi) : c;
    }
  };

  const key = (): string[] => {
    const parts: string[] = [];
    do {
      spaces();
      if (text[at] === '"' || text[at] === "'") parts.push(string());
      else {
        const start = at;
        while (BARE.test(text[at] ?? "")) at++;
        if (start === at) fail("Invalid statement");
        parts.push(text.slice(start, at));
      }
      spaces();
    } while (eat("."));
    return parts;
  };

  const descend = (from: TomlTable, parts: string[]): TomlTable => {
    let table = from;
    for (const part of parts) {
      let next: TomlValue = table[part] ?? (table[part] = Object.create(null) as TomlTable);
      if (Array.isArray(next)) next = next.at(-1)!;
      if (!isTable(next) || closed.has(next)) return fail("Cannot overwrite a value");
      table = next;
    }
    return table;
  };

  const assign = (table: TomlTable) => {
    const parts = key();
    expect("=");
    spaces();
    const target = descend(table, parts.slice(0, -1));
    const name = parts.at(-1)!;
    if (name in target) fail("Cannot overwrite a value");
    target[name] = value();
  };

  const array = (): TomlValue[] => {
    const items: TomlValue[] = [];
    for (;;) {
      blank();
      if (eat("]")) return items;
      items.push(value());
      blank();
      if (!eat(",")) { expect("]"); return items; }
    }
  };

  const inlineTable = (): TomlTable => {
    const table: TomlTable = Object.create(null);
    spaces();
    if (!eat("}")) {
      do { spaces(); assign(table); spaces(); } while (eat(","));
      expect("}");
    }
    closed.add(table);
    return table;
  };

  /** A boolean, number, date or time. */
  const scalar = (): TomlValue => {
    const word = /^[^\s,\]}#]+( \d\d:[^\s,\]}#]+)?/.exec(text.slice(at))?.[0] ?? "";
    at += word.length;
    if (word === "true" || word === "false") return word === "true";
    const digits = word.replace(/(?<=[0-9A-Fa-f])_(?=[0-9A-Fa-f])/g, "");
    const number = asNumber(digits);
    if (number !== null) return number;
    if (/^(\d{4}-\d\d-\d\d([Tt ]\d\d:\d\d:\d\d(\.\d+)?([Zz]|[+-]\d\d:\d\d)?)?|\d\d:\d\d:\d\d(\.\d+)?)$/.test(word)) return word;
    at -= word.length;
    return fail("Invalid value");
  };

  const value = (): TomlValue => {
    const c = text[at];
    if (c === '"' || c === "'") return string();
    if (eat("[")) return array();
    if (eat("{")) return inlineTable();
    return scalar();
  };

  /** A [table] or [[array of tables]] header, after its first bracket: the table that the following lines fill. */
  const header = (): TomlTable => {
    const many = eat("[");
    const parts = key();
    expect(many ? "]]" : "]");
    const parent = descend(root, parts.slice(0, -1));
    const name = parts.at(-1)!;
    if (many) {
      const list = (parent[name] ??= []);
      if (!Array.isArray(list)) return fail("Cannot overwrite a value");
      const table: TomlTable = Object.create(null);
      list.push(table);
      return table;
    }
    const table = descend(parent, [name]);
    if (declared.has(table)) fail("Cannot declare a table twice");
    declared.add(table);
    return table;
  };

  let table = root;
  for (;;) {
    blank();
    if (at >= text.length) break;
    if (eat("[")) table = header();
    else assign(table);
    spaces();
    comment();
    if (at < text.length) expect("\n");
  }
  return plain(root) as TomlTable;
}

/** Ordinary objects with own properties only (a "__proto__" key stays a plain key). */
function plain(value: TomlValue): TomlValue {
  if (Array.isArray(value)) return value.map(plain);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]));
}
