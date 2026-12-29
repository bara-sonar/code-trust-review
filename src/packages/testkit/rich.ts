// A fake SonarQube that makes a collector page, fall back, meet refusals and choose projects: for comparing the
// collector scripts with the TypeScript executor.
import type { Route } from "./fakeSonar.ts";
import { cloudRoutes, ok, page, serverRoutes } from "./routes.ts";

/** Pages of `size`, whatever was asked for, with the size stated as SonarQube states it. */
const pages = (key: string, items: unknown[], size: number) => (q: Record<string, string>) => {
  const index = Number(q.p ?? q.pageIndex ?? 1);
  const paging = { pageIndex: index, pageSize: size, total: items.length };
  return ok({ [key]: items.slice((index - 1) * size, index * size), paging, page: paging });
};

const day = (i: number) => `2026-${String((i % 12) + 1).padStart(2, "0")}-${String((i % 27) + 1).padStart(2, "0")}T0${i % 10}:00:00+0000`;

/** Names that need escaping in JSON and encoding in an address. */
export const AWKWARD = 'R&D "strict" + 100% é中 {x}, a=b';

const PROJECTS = Array.from({ length: 70 }, (_, i) => ({ key: `org:p-${i}`, name: `Project "${i}", {a}`,
  ...(i % 7 ? { lastAnalysisDate: day(i) } : {}) }));

const newestFirst = (q: Record<string, string>) => {
  if (q.s !== "analysisDate") return [403, {}];
  const dated = PROJECTS.map((p) => ({ key: p.key, analysisDate: p.lastAnalysisDate ?? "" }));
  return pages("components", dated.sort((a, b) => b.analysisDate.localeCompare(a.analysisDate)), 500)(q);
};

/** As SonarQube's JSON writer does: = < > & ' inside strings as \uXXXX. The scripts read this raw text, the app the
 *  parsed values. */
const gson = (body: unknown) => ok(JSON.stringify(body).replace(/[=<>&']/g, (c) => "\\u00" + c.charCodeAt(0).toString(16).padStart(2, "0")));

function shared(): Record<string, Route> {
  return {
    "api/authentication/validate": ok({ valid: true }),
    "api/projects/search": pages("components", PROJECTS, 25),
    "api/components/search_projects": newestFirst,
    "api/qualitygates/list": gson({ qualitygates: [{ name: "Sonar way", isDefault: true, isBuiltIn: true },
      { name: AWKWARD, isDefault: false, isBuiltIn: false }] }),
    "api/permissions/groups": (q) => pages("groups", [{ name: "admins", permissions: ["admin"] }, { name: "b", permissions: [] },
      { name: "c", permissions: ["scan"] }], 2)(q),
    "api/project_pull_requests/list": [403, {}],
  };
}

export function richServerRoutes(): Record<string, Route> {
  // five recent or never seen, two long gone
  const users = Array.from({ length: 7 }, (_, i) => ({ login: `dev.${i}+x@example.com`,
    ...(i === 3 ? {} : { lastConnectionDate: i < 5 ? "2099-01-01T00:00:00+0000" : "2001-01-01T00:00:00+0000" }) }));
  return { ...serverRoutes(), ...shared(),
    "api/plugins/installed": ok({ plugins: [{ key: "extra", name: "Extra", type: "EXTERNAL" }, { key: "java", name: "Java", type: "BUNDLED" },
      { key: "SonarFoo", name: "Foo {beta}", type: "EXTERNAL" }, { key: "abc", name: "Short", type: "EXTERNAL" }] }),
    "api/plugins/updates": ok({ plugins: [] }),
    "api/rules/repositories": ok({ repositories: [{ key: "sonarfoo-java" }, { key: "java" }, { key: "extra" }, { key: "SonarFoo" },
      { key: "abcd" }, { key: "external_eslint" }] }),
    "api/rules/search": (q) => (q.facets
      ? ok({ rules: [], total: 3, facets: [{ property: "repositories", values: [{ val: "extra", count: 5 }, { val: "java", count: 9 }] }] })
      : pages("rules", [1, 2, 3].map((i) => ({ key: `java:S${q.qprofile}${i}` })), 2)(q)),
    "api/v2/users-management/users": pages("users", users, 3),
    "api/user_tokens/search": (q) => gson({ login: q.login,
      userTokens: [{ name: q.login < "dev.3" ? `Ann's "old" <laptop> = SonarQube for IDE` : "ci pipeline", createdAt: "x" }] }),
    "api/components/search": pages("components", [{ key: "pf", qualifier: "VW" }, { key: "app", qualifier: "APP" }], 1),
    "api/ce/activity": ok({ tasks: [{ id: "feature", executionTimeMs: 1, branch: "x", branchType: "BRANCH" }, { id: "t1", executionTimeMs: 4200 }] }),
    "api/ce/task": (q) => gson({ task: { id: q.id, scannerContext: `SECRET_ENV=abc\nsonar.qualitygate.wait=${q.id === "t1"}` } }),
    "api/notifications/list": [301, "", { Location: "/api/notifications/moved" }],
    "api/notifications/moved": ok({ notifications: [{ type: "NewAlerts" }] }),
    "api/system/upgrades": [500, "<html>\n\tbroken \"proxy\" \\ page</html>"],
  };
}

export function richCloudRoutes(): Record<string, Route> {
  return { ...cloudRoutes(), ...shared(),
    "users/groups": pages("groups", [{ id: "g1", name: "Owners" }, { id: "g2", name: "Members" }, { id: "g3", name: "x" }], 2),
  };
}
