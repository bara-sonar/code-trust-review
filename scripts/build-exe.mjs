// Standalone executables in dist-exe/, plus SHA256SUMS: the built single file compiled with "deno compile", so nobody
// needs Node or Deno to run them. "--host" builds only this computer's (other targets download a runtime once).
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { findDeno } from "./deno.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const out = join(root, "dist-exe");
const TARGETS = [
  ["x86_64-unknown-linux-gnu", "linux-x64", "linux", "x64"],
  ["aarch64-unknown-linux-gnu", "linux-arm64", "linux", "arm64"],
  ["x86_64-apple-darwin", "macos-x64", "darwin", "x64"],
  ["aarch64-apple-darwin", "macos-arm64", "darwin", "arm64"],
  ["x86_64-pc-windows-msvc", "windows-x64.exe", "win32", "x64"],
];
// What the tool does: reach SonarQube and serve its page (net), its files and a CA file (read, write), proxy and browser
// settings (env), open the browser (run; not limited to one program, as BROWSER can name any), trust the computer's certificates and
// expand "~" in the CA file path (sys).
const PERMISSIONS = ["--allow-net", "--allow-read", "--allow-write", "--allow-env", "--allow-run", "--allow-sys=ca,homedir"];

const hostOnly = process.argv.includes("--host");
const wanted = TARGETS.filter(([, , os, arch]) => !hostOnly || (os === process.platform && arch === process.arch));
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const deno = findDeno();
const sums = [], failed = [];
for (const [target, suffix] of wanted) {
  const name = `code-trust-review-${suffix}`;
  const run = deno && spawnSync(deno, ["compile", "--no-config", "--no-lock", "--no-prompt", ...PERMISSIONS, "--target", target,
    "--output", join(out, name), join("dist", "code-trust-review.mjs")], { cwd: root, stdio: "inherit" });
  if (!run || run.error) {
    console.error("build:exe: FAILED. Deno is needed: brew install deno");
    process.exit(1);
  }
  if (run.status) failed.push(target);
  else sums.push(`${createHash("sha256").update(readFileSync(join(out, name))).digest("hex")}  ${name}`);
}

writeFileSync(join(out, "SHA256SUMS"), sums.map((line) => line + "\n").join(""));
console.log(`build:exe: ${sums.length} of ${wanted.length} executables in dist-exe/`);
if (failed.length) {
  console.error(`build:exe: FAILED for ${failed.join(", ")}. If the runtime download is blocked here, use --host; CI builds all.`);
  process.exit(1);
}
