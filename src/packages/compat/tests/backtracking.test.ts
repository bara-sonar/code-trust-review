// Text someone else can choose is read in linear time: a pattern that backtracked would take minutes on these inputs.
import assert from "node:assert/strict";
import { test } from "node:test";
import { aliased } from "../../bundler/bundle.ts";
import { parseAddress } from "../../client/client.ts";
import { folderName } from "../../pipeline/pipeline.ts";
import { parseAdvice } from "../../scoring/advice.ts";
import { FakeElement } from "../../testkit/dom.ts";
import { readForm } from "../../ui/server.ts";
import { commas, rstrip, strip } from "../python.ts";

const LONG = 100_000;

/** fn() must finish quickly; throwing is a fine way to finish. */
function quickly<T>(fn: () => T): T | undefined {
  const start = performance.now();
  try {
    return fn();
  } catch {
    return undefined;
  } finally {
    assert.ok(performance.now() - start < 1000, "took too long");
  }
}

test("import names with long runs of spaces", () => {
  assert.deepEqual(quickly(() => aliased("a" + " ".repeat(LONG) + "as b")), ["a", "b"]);
  quickly(() => aliased("a" + " ".repeat(LONG)));
});

test("addresses with long runs of slashes or an unfinished path", () => {
  assert.equal(quickly(() => rstrip("a" + "/".repeat(LONG), "/")), "a");
  quickly(() => parseAddress("host" + "/".repeat(LONG) + "x"));
  quickly(() => parseAddress("https://" + "a".repeat(LONG) + "#\n"));
});

test("customer names and quoted paths with long inner runs", () => {
  const dots = "a" + " .".repeat(LONG) + "b";
  assert.equal(quickly(() => strip(dots, " .")), dots);
  quickly(() => folderName("a" + ".".repeat(LONG) + "b"));
  quickly(() => readForm({ token: "abc", product: "server", url: "host", ca_file: "a" + '"'.repeat(400) + "b" }));
});

test("an advice heading followed by a long run of spaces", () => {
  const parsed = quickly(() => parseAdvice("## 1.1" + " ".repeat(LONG) + "Title"));
  assert.equal(parsed?.titles["1.1"], "Title");
});

test("a long selector in the fake page", () => {
  quickly(() => new FakeElement().closest("[data-".repeat(LONG / 10)));
});

test("thousands separators, without a pattern", () => {
  assert.deepEqual([0, 999, 1000, -1234567, 1234.5].map(commas), ["0", "999", "1,000", "-1,234,567", "1,234.5"]);
});
