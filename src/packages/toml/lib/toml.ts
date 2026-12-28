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
  typeof value === "boolean" ? String(value) : JSON.stringify(str(value)).replace(/\x7f/g, "\\u007f");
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

export function parseToml(source: string): TomlTable {
  const text = source.replace(/\r\n/g, "\n");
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

  const string = (): string => {
    const quote = text[at];
    const multi = eat(quote.repeat(3));
    if (!multi) at++;
    else eat("\n");
    let out = "";
    for (;;) {
      if (at >= text.length) fail("Unterminated string");
      if (multi && text.startsWith(quote.repeat(3), at)) {
        at += 3;
        while (text[at] === quote) { out += quote; at++; }
        return out;
      }
      const c = text[at++];
      if (!multi && c === quote) return out;
      if (c === "\n" && !multi) fail("Unterminated string");
      if (c < " " && c !== "\t" && c !== "\n") fail("Illegal character in a string");
      if (c !== "\\" || quote === "'") { out += c; continue; }
      const e = text[at++];
      if (e in ESCAPES) out += ESCAPES[e];
      else if (e === "u" || e === "U") {
        const hex = text.slice(at, at + (e === "u" ? 4 : 8));
        const code = /^[0-9A-Fa-f]+$/.test(hex) && hex.length === (e === "u" ? 4 : 8) ? parseInt(hex, 16) : NaN;
        if (!(code <= 0x10ffff) || (code >= 0xd800 && code <= 0xdfff)) fail("Invalid unicode escape");
        out += String.fromCodePoint(code);
        at += hex.length;
      } else if (multi && /^[ \t]*\n/.test(text.slice(at - 1))) {
        at--;
        while (" \t\n".includes(text[at] ?? "x")) at++;
      } else fail("Invalid escape");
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

  const value = (): TomlValue => {
    const c = text[at];
    if (c === '"' || c === "'") return string();
    if (eat("[")) {
      const items: TomlValue[] = [];
      for (;;) {
        blank();
        if (eat("]")) return items;
        items.push(value());
        blank();
        if (!eat(",")) { expect("]"); return items; }
      }
    }
    if (eat("{")) {
      const table: TomlTable = Object.create(null);
      spaces();
      if (!eat("}")) {
        do { spaces(); assign(table); spaces(); } while (eat(","));
        expect("}");
      }
      closed.add(table);
      return table;
    }
    const word = /^[^\s,\]}#]+( \d\d:[^\s,\]}#]+)?/.exec(text.slice(at))?.[0] ?? "";
    at += word.length;
    if (word === "true" || word === "false") return word === "true";
    const digits = word.replace(/(?<=[0-9A-Fa-f])_(?=[0-9A-Fa-f])/g, "");
    if (/^(0x[0-9A-Fa-f]+|0o[0-7]+|0b[01]+)$/.test(digits)) return Number(digits);
    if (/^[+-]?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/.test(digits)) return Number(digits);
    if (/^[+-]?(inf|nan)$/.test(digits)) return digits.endsWith("nan") ? NaN : digits.startsWith("-") ? -Infinity : Infinity;
    if (/^(\d{4}-\d\d-\d\d([Tt ]\d\d:\d\d:\d\d(\.\d+)?([Zz]|[+-]\d\d:\d\d)?)?|\d\d:\d\d:\d\d(\.\d+)?)$/.test(word)) return word;
    at -= word.length;
    return fail("Invalid value");
  };

  let table = root;
  for (;;) {
    blank();
    if (at >= text.length) break;
    if (eat("[")) {
      const array = eat("[");
      const parts = key();
      expect(array ? "]]" : "]");
      const parent = descend(root, parts.slice(0, -1));
      const name = parts.at(-1)!;
      if (array) {
        const list = (parent[name] ??= []);
        if (!Array.isArray(list)) return fail("Cannot overwrite a value");
        list.push((table = Object.create(null) as TomlTable));
      } else {
        table = descend(parent, [name]);
        if (declared.has(table)) fail("Cannot declare a table twice");
        declared.add(table);
      }
    } else assign(table);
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
