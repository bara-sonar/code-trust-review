// Re-scores every saved review in out/ with Python and with TypeScript and compares the results.
// Works on temporary copies: nothing under out/ is changed. Usage: npm run parity [-- name-of-one-review]
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

const root = fileURLToPath(new URL("..", import.meta.url));
const out = join(root, "out");
const venv = join(root, ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
const python = [existsSync(venv) ? venv : "python3", join(root, "review.py")];
const typescript = [process.execPath, join(root, "dist", "code-trust-review.mjs")];

const temp = mkdtempSync(join(tmpdir(), "parity-"));
function rescore([command, script], name, side) {
  const folder = join(temp, side, name);
  mkdirSync(folder, { recursive: true });
  for (const file of ["data.json", "answers.toml"]) {
    if (existsSync(join(out, name, file))) copyFileSync(join(out, name, file), join(folder, file));
  }
  const printed = execFileSync(command, [script, "--customer", name, "--offline", "--out", folder], { encoding: "utf8" });
  const page = readFileSync(join(folder, "report.html"), "utf8");
  return { line: printed.split(/\r?\n/)[0], csv: readFileSync(join(folder, "answers.csv")),
    results: JSON.parse(/id='results'>(.*?)<\/script>/s.exec(page)[1]) };
}

const reviews = readdirSync(out).filter((name) => existsSync(join(out, name, "data.json"))).sort();
// A name given on the command line only selects among the folders found: it never becomes part of a path.
const wanted = process.argv[2];
const names = reviews.filter((name) => wanted === undefined || name === wanted);
if (wanted !== undefined && !names.length) {
  console.error(`no review of that name in out/; there is: ${reviews.join(", ")}`);
  process.exit(1);
}
let different = 0;
for (const name of names) {
  const [a, b] = [rescore(python, name, "python"), rescore(typescript, name, "typescript")];
  const s = a.results.summary;
  const checks = {
    "answers.csv": a.csv.equals(b.csv),
    "score line": a.line === b.line,
    "summary (score, health, domains, level, answered)": isDeepStrictEqual(a.results.summary, b.results.summary),
    "all results (findings, action plan)": isDeepStrictEqual(a.results, b.results),
  };
  const failed = Object.keys(checks).filter((check) => !checks[check]);
  different += failed.length ? 1 : 0;
  console.log(`${failed.length ? "DIFFERENT" : "identical"}  ${name}: ${a.line}`);
  console.log(`           TypeScript: ${b.line}`);
  console.log(`           answers.csv ${a.csv.length} / ${b.csv.length} bytes; score ${s.score}; level ${s.level}; answered ${s.answered}`);
  if (failed.length) console.log(`           differs in: ${failed.join(", ")}`);
}
rmSync(temp, { recursive: true, force: true });
console.log(`${names.length - different} of ${names.length} reviews identical (answers.csv, score line, full results)`);
process.exitCode = names.length && !different ? 0 : 1;
