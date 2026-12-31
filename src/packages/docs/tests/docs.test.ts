// The parts of SECURITY.md and README.md that are generated, so that they cannot drift from what runs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { PLAN } from "../../plan/plan.ts";
import { guide } from "../../viewer/commands.ts";
import { generated, withSection } from "../docs.ts";

const committed = (name: string) => readFileSync(new URL(`../../../../${name}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");

test("SECURITY.md and README.md are up to date with the plan and the page's commands", () => {
  for (const { file, name, content } of generated()) {
    const text = committed(file);
    assert.equal(text === withSection(text, name, content), true, `run npm run docs:endpoints (${file})`);
  }
});

test("the commands to paste in README.md are the ones the page shows", () => {
  for (const os of ["unix", "windows"] as const) {
    const made = guide({ product: "server", region: "eu", address: "sonarqube.example.com", org: "", os });
    assert.ok("methods" in made);
    assert.ok(committed("README.md").includes(`\n${made.methods[0].blocks[0].code}\n`), os);
  }
});

test("the endpoint table has a row for every endpoint of the plan, once", () => {
  const table = generated().find((s) => s.name === "endpoints")!.content;
  const rows = table.split("\n").filter((l) => l.startsWith("| `"));
  const paths = new Set(PLAN.map((s) => s.path.replace("@", "")));
  assert.equal(rows.length, paths.size);
  for (const path of paths) assert.equal(rows.filter((r) => r.startsWith(`| \`${path}\``)).length, 1, path);
});

test("a row names the product, the reason and the questions of its endpoint", () => {
  const table = generated().find((s) => s.name === "endpoints")!.content;
  assert.ok(table.includes("| `api/project_pull_requests/list` | Server, Cloud | pull request analysis | 1.6 |"));
  assert.match(table, /\| `users\/roles` \(API host\) \| Cloud \| /);
});

test("a section is replaced between its markers, and a file without them is an error", () => {
  const text = "a\n<!-- generated:x -->\nold\n<!-- /generated:x -->\nb\n";
  assert.equal(withSection(text, "x", "new"), "a\n<!-- generated:x -->\nnew\n<!-- /generated:x -->\nb\n");
  assert.throws(() => withSection("a", "x", "new"), /no markers/);
});
