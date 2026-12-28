# CI for the TypeScript version

The full workflow draft is `docs/workflows/ci.yml`; copy it by hand to `.github/workflows/`. What it needs from the
repository:

- Node 22.18 or newer to build and test (users of `dist/` need Node 20 or newer).
- Deno, installed with the official `denoland/setup-deno` action (pinned to a commit SHA). It type checks the code and
  compiles the executables.
- No `npm ci`: there are no packages to install.

| Command | What it does |
| --- | --- |
| `npm run check` | typecheck (`deno check`, fails without Deno), package boundaries, tests including "dist is up to date" |
| `npm run coverage` | the tests again with coverage, written to `coverage/lcov.info` |
| `npm run build:exe` | the executables and `SHA256SUMS`, written to `dist-exe/` |

`npm run parity` compares with the Python version on the saved reviews in `out/`, which is not committed, so it is run
by hand and not in CI.

Worth adding to the workflow: one step with `node-version: "20"` that runs `node dist/code-trust-review.mjs --help`,
so the oldest supported Node is exercised.

## Once the npm registry is reachable

The registry was blocked when this was written, so there are no development dependencies: a small bundler on Node's
type stripping stands in for esbuild and `scripts/boundaries.mjs` for dependency-cruiser. To use the latter,
`npm install --save-dev --save-exact dependency-cruiser` and set `lint:boundaries` to
`depcruise --config .dependency-cruiser.cjs src`, after proving it fails on a deep import.
