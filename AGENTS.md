# Working on this repository

Overview and maintainer notes: [README.md](README.md). Code conventions: [src/packages/README.md](src/packages/README.md).

- **The collection plan is the one place to change what gets collected**: `src/packages/plan/lib/steps.ts`. The executor,
  `collect.sh` and `collect.ps1` all take their requests from it. Do not add a request in code or in an interpreter only.
  Every step says `why`.
- **The endpoint table in `SECURITY.md` is generated** from the plan, and the pipelines in `README.md` from
  `viewer/commands.ts`: run `npm run docs:endpoints`, never edit between the markers.
- **Never hand-edit `dist/`.** After a change under `src/`, `advice.md` or `assess/sheet*.psv`, run `npm run bundle` and
  commit `dist/`.
- **Patterns match raw JSON.** `keep` and `namedLike` patterns are applied to the response text: strings can hold `\"`
  and `\uXXXX` (SonarQube escapes `=`, `<`, `>`, `&`, `'`). Test them with such a fixture (`testkit/rich.ts`).
- **Parity must stay green**: `npm run check`, `npm run parity:collectors` and `npm run parity`. A collector script must
  give the same `data.json` as the executor; TypeScript must give the same results as the Python reference.
- **The interpreters** (`collectors/lib/interpreter.sh`, `.ps1`) behave alike: change both. The bash one must run on
  bash 3.2, the PowerShell one on Windows PowerShell 5.1 (ASCII only). CI tests bash on Linux and PowerShell 5.1 on
  Windows, not macOS's bash 3.2: after changing `interpreter.sh`, run `COLLECTOR_SHELLS=bash npm run parity:collectors`
  on a Mac.
- **The token** never goes to a file, output, URL or process argument. The page never asks for it and no command holds it.
- **The scripts take arguments** (`<address>`, `--cloud <org> [--region us]`; `-Url`, `-Org`, `-Region`), which win over
  the environment. Questions are asked on the terminal: `collect.sh` also runs as `curl ... | bash`, so it never reads
  its own input, and it stays inside one `{ }` block so that a cut download runs nothing.
- **The hosted page has no network**: it is the release's `code-trust-review.html`. Its policy lists the hash of every
  script and inline handler, of the dashboard too: a new one goes through `render/inline.ts`.
- **Commands a customer pastes** are built in `viewer/lib/commands.ts` (also shown in `README.md`): only values that a
  shell reads as plain text reach them.
- **Workflow**: edit `docs/workflows/ci.yml`; a person copies it to `.github/workflows/`.
- Releases are `collect.sh`, `collect.ps1`, `code-trust-review.html` and `SHA256SUMS`, from a `v*` tag. The same tag then
  publishes the viewer to GitHub Pages as `index.html`, and nothing else.
- No npm dependencies, and no customer data, real tokens, names or home paths in committed files.
