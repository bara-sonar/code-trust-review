// Type checks all of src, tests included, with Deno (no packages needed). Fails when Deno is missing.
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { findDeno } from "./deno.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const files = readdirSync(join(root, "src"), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts")).map((f) => join("src", f));
const deno = findDeno();
const run = deno && spawnSync(deno, ["check", "--no-config", "--no-lock", ...files], { cwd: root, stdio: ["ignore", "inherit", "pipe"], encoding: "utf8" });
if (!run || run.error) {
  console.error("typecheck: FAILED. Deno is needed: brew install deno");
  process.exit(1);
}
if (run.status) process.stderr.write(run.stderr);
console.log(run.status ? "typecheck: FAILED" : `typecheck: ok (deno check, ${files.length} files)`);
process.exit(run.status ?? 1);
