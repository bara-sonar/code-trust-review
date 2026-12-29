# Working on this repository

Overview and maintainer notes: [README.md](README.md). Code conventions: [src/packages/README.md](src/packages/README.md).

- **The collection plan is the one place to change what gets collected**: `src/packages/plan/lib/steps.ts`. The executor,
  `collect.sh` and `collect.ps1` all take their requests from it. Do not add a request in code or in an interpreter only.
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
- **The token** never goes to a file, output, URL or process argument.
- **Workflow**: edit `docs/workflows/ci.yml`; a person copies it to `.github/workflows/`.
- Releases are `collect.sh`, `collect.ps1`, `code-trust-review.html` and `SHA256SUMS`, from a `v*` tag.
- No npm dependencies, and no customer data, real tokens, names or home paths in committed files.
