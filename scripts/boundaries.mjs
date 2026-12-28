// The four package boundary rules (see src/packages/README.md). Stands in for dependency-cruiser.
//   1. entry-point boundary: another package imports only a package's root files
//   2. inside a package, anything may import anything
//   3. tests reach code only through entry points (testkit and their own helpers included)
//   4. no cycles
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { inside as insideRepo } from "./inside.mjs";

const SRC = insideRepo(process.argv[2] ?? fileURLToPath(new URL("../src", import.meta.url)));
const files = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts")).map((f) => join(SRC, f));
const parts = (file) => relative(SRC, file).split(sep);
const where = (file) => {
  const [top, name, inside, ...rest] = parts(file);
  if (top !== "packages") return { pkg: null, layer: "root" };
  return { pkg: name, layer: rest.length || inside === "lib" || inside === "tests" ? inside : "entry" };
};

const graph = new Map();
const problems = [];
for (const file of files) {
  const imports = [...readFileSync(file, "utf8").matchAll(/(?:^(?:import|export)\b[^"';]*?["'](\.[^"']+)["'])|(?:\bimport\(\s*["'](\.[^"']+)["']\s*\))/gm)]
    .map((m) => resolve(dirname(file), m[1] ?? m[2]));
  graph.set(file, imports);
  const from = where(file);
  for (const target of imports) {
    const shown = `${relative(SRC, file)} -> ${relative(SRC, target)}`;
    if (!existsSync(target)) problems.push(`unresolved: ${shown}`);
    const to = where(target);
    if (from.layer === "tests" && to.layer !== "entry") problems.push(`tests-only-through-entry-points: ${shown}`);
    else if (to.pkg !== from.pkg && to.pkg !== null && to.layer !== "entry") problems.push(`entry-point-boundary: ${shown}`);
  }
}

const state = new Map();
const visit = (file, trail) => {
  if (state.get(file) === "done") return;
  if (state.get(file) === "open") {
    problems.push(`no-cycles: ${[...trail.slice(trail.indexOf(file)), file].map((f) => relative(SRC, f)).join(" -> ")}`);
    return;
  }
  state.set(file, "open");
  for (const target of graph.get(file) ?? []) visit(target, [...trail, file]);
  state.set(file, "done");
};
for (const file of files) visit(file, []);

for (const problem of problems) console.error(problem);
console.log(problems.length ? `boundaries: ${problems.length} violation(s)` : `boundaries: ok (${files.length} files)`);
process.exitCode = problems.length ? 1 : 0;
