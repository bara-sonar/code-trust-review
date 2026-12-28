# Packages

Each folder is one deep module.

- Files at the package root are its entry points: small, and the only thing other packages may import.
- `lib/` holds the implementation. `tests/` holds its tests.
- Anything inside a package may import anything else inside it.
- Tests import entry points only.
- No barrel files that re-export whole packages, and no cycles.
- Dependencies come in as arguments (`collect` takes a client, the client takes a transport). `scoring` and `checks` are pure.
- `scoring`, `render` and `compat` also run in the browser: no `node:` imports there.

`npm run lint:boundaries` enforces this; `npm run check` also runs the typecheck (Deno: `brew install deno`) and the tests.
After a change under `src/`, `advice.md` or `assess/sheet*.psv`, run `npm run bundle` and commit `dist/`.
