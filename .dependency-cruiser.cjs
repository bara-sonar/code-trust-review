// The same four rules as scripts/boundaries.mjs, for when dependency-cruiser is installed.
module.exports = {
  forbidden: [
    { name: "entry-point-boundary", severity: "error",
      from: { path: "^src/packages/([^/]+)/" },
      to: { path: "^src/packages/[^/]+/(lib|tests)/", pathNot: "^src/packages/$1/" } },
    { name: "tests-only-through-entry-points", severity: "error",
      from: { path: "^src/packages/[^/]+/tests/" }, to: { path: "^src/packages/[^/]+/(lib|tests)/" } },
    { name: "no-cycles", severity: "error", from: {}, to: { circular: true } },
  ],
  // inside a package anything may import anything: no rule
  options: { tsPreCompilationDeps: true, doNotFollow: { path: "node_modules" } },
};
