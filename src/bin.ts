// The entry point of dist/code-trust-review.mjs (the bundle adds the Node version check above this).
import { run as cli } from "./packages/cli/cli.ts";

export const run = () => cli(import.meta.url);
