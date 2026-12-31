# Packages

Each folder is one deep module.

- Files at the package root are its entry points: small, and the only thing other packages may import.
- `lib/` holds the implementation. `tests/` holds its tests.
- Anything inside a package may import anything else inside it.
- Tests import entry points only.
- No barrel files that re-export whole packages, and no cycles.
- Dependencies come in as arguments (`collect` takes a client, the client takes a transport). `scoring` and `checks` are pure.
- The viewer runs most packages in the browser (`viewer`, `report`, `collect`, `client`, `plan`, `checks`, `scoring`,
  `render`, `toml`, `model`, `content`, `compat`): no `node:` imports there. The bundler swaps in two stand-ins,
  `client/lib/browser-transport.ts` and constants for `content/lib/embedded.ts`, and fails on any other.

## Packages

| Package | What it holds |
| --- | --- |
| `plan` | every SonarQube request, as data |
| `collect` | the executor of the plan, and the replay of a collector script's file |
| `collectors` | the generator of `collect.sh` and `collect.ps1`, and their hand-written interpreters |
| `viewer` | the offline page: the commands to run, then the data file to the dashboard |
| `docs` | the generated sections of `SECURITY.md` and `README.md` |
| `report` | data and answers to the dashboard page |
| `checks`, `scoring`, `render` | the rules, the score, the HTML |
| `client` | Web API client; the transport is injected |
| `pipeline`, `cli`, `ui` | the Node app: files, command line, local web page |
| `bundler` | builds the single files in `dist/` |
| `model`, `content`, `toml`, `compat` | types, texts, `answers.toml`, Python-compatible helpers |
| `testkit` | the fake SonarQube and fake page used by tests |

`npm run lint:boundaries` enforces this; `npm run check` also runs the typecheck (Deno: `brew install deno`) and the tests.
After a change under `src/`, `advice.md` or `assess/sheet*.psv`, run `npm run bundle` and commit `dist/`.
The boundary check is `scripts/boundaries.mjs` and the bundler is our own, because there are no packages to install;
`.dependency-cruiser.cjs` states the same rules for when dependency-cruiser can be added.
