import assert from "node:assert/strict";
import { test } from "node:test";

import { answersToml, parseToml } from "../toml.ts";

// Expected values are what Python's tomllib returns for the same text.
test("answer blocks, comments, strings and booleans", () => {
  const text = '# comment\n["2.6"]\nanswer = "Yes"  # "Yes" | "No"\nnotes = \'C:\\path\'\n\n["1.1"]\nanswer = true\n';
  assert.deepEqual(parseToml(text), { "2.6": { answer: "Yes", notes: "C:\\path" }, "1.1": { answer: true } });
});

test("escapes and multi-line strings", () => {
  assert.deepEqual(parseToml('a = "x\\n\\"y\\" \\u00e9 \\U0001F600"'), { a: 'x\n"y" é 😀' });
  assert.deepEqual(parseToml('a = """\none\ntwo \\\n   three"""\nb = \'\'\'\nraw\\n\'\'\''), { a: "one\ntwo three", b: "raw\\n" });
});

test("an unquoted dotted header is a nested table, as in TOML", () => {
  assert.deepEqual(parseToml('[2.6]\nanswer = "Yes"'), { "2": { "6": { answer: "Yes" } } });
});

test("numbers, arrays, inline tables and dotted keys", () => {
  assert.deepEqual(parseToml('n = 1_000\nf = -2.5\nl = [1, "a",\n  # c\n  [true],\n]\nt = { a.b = 1, c = "d" }\nx.y = 0x1F'),
    { n: 1000, f: -2.5, l: [1, "a", [true]], t: { a: { b: 1 }, c: "d" }, x: { y: 31 } });
});

test("broken files are refused", () => {
  for (const bad of ["[oops", "a = ", "a = Yes", 'a = "open', "a = 1\na = 2", '["1"]\n["1"]', "a = 1 b = 2", "= 1", 'a = "\\q"', "a = {b = 1,}"]) {
    assert.throws(() => parseToml(bad), RangeError, bad);
  }
});

test("saving writes the commented example and one block per answer, and reads back", () => {
  const text = answersToml({ "1.7": { answer: "Yes", notes: 'Enforced in "CI"\nsince May \u007f', source: "provided" }, "1.8": {} });
  assert.ok(text.startsWith("# Optional. The report is complete without this file.\n"));
  assert.ok(text.includes('\n["1.7"]\nanswer = "Yes"\nnotes = "Enforced in \\"CI\\"\\nsince May \\u007f"\nsource = "provided"\n'), text);
  assert.deepEqual(parseToml(text), { "1.7": { answer: "Yes", notes: 'Enforced in "CI"\nsince May \u007f', source: "provided" } });
  assert.deepEqual(parseToml(answersToml({})), {});
});
