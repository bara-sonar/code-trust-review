// The tests with coverage, written to coverage/lcov.info with paths from the repository root.
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
mkdirSync(new URL("../coverage", import.meta.url), { recursive: true });
const run = spawnSync(process.execPath, ["--test", "--experimental-test-coverage",
  "--test-coverage-include=src/bin.ts", "--test-coverage-include=src/packages/*/*.ts", "--test-coverage-include=src/packages/*/lib/**/*.ts",
  "--test-coverage-exclude=src/packages/testkit/**",
  "--test-reporter=spec", "--test-reporter-destination=stdout",
  "--test-reporter=lcov", "--test-reporter-destination=coverage/lcov.info",
  "src/packages/*/tests/*.test.ts"], { cwd: root, stdio: "inherit" });
process.exit(run.status ?? 1);
