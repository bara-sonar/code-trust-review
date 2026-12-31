# Security

For the person who has to approve running Code Trust Review against a SonarQube.

In short: you run one readable script on your own machine. It sends `GET` requests to your SonarQube and writes one JSON
file. You open that file in a page that cannot connect to anything. Your machine sends your data nowhere: not to GitHub,
not to the authors of this tool, and not to Sonar (with SonarQube Cloud, the requests go to the Cloud service you already
use).

## Data flow

```
your computer  --GET, with your token-->  your SonarQube
      |
      +-- code-trust-review-data.json --> the viewer, in your browser (no network)
```

- The script connects only to the address you give (for SonarQube Cloud: `sonarcloud.io` or `sonarqube.us` and their
  `api.` host), through your proxy when one is set. It follows a redirect only to the same scheme, host and port.
- **GitHub** is where you get things from: the quick command downloads the script from the release, and the hosted page
  comes from GitHub Pages. GitHub sees that download, as it sees any other. Nothing about your SonarQube goes with it.
  To avoid even that, copy the files in by hand ([air-gapped](README.md#air-gapped)).
- **The viewer** makes no network calls. Its Content-Security-Policy is `default-src 'none'` and `connect-src 'none'`,
  and only the scripts whose hashes it lists can run. What you type on its first screen stays in the page. A policy does
  not stop you following a link: the page links to your SonarQube's token page, to GitHub and to Sonar's documentation.
- Answers you add in the dashboard are kept in the browser's local storage. On the hosted page that storage belongs to
  `bara-sonar.github.io`, which other pages on the same host can read; open `code-trust-review.html` from disk if that
  matters to you.
- The environment of the machine decides where requests go (`SONAR_URL`, `SONAR_API_URL`, `HTTPS_PROXY`): run it where
  you trust those.

## What the token is used for

The script only sends `GET` requests: it changes nothing. The token itself is an ordinary **user token** and carries all
the permissions of your account; SonarQube cannot make one read-only. That is why you should give it a short expiry and
revoke it when the run is done.

| Permission | Why |
| --- | --- |
| **Administer System** (Server) | system information, license, plugins, users and whether they use SonarQube for IDE, global settings, permissions |
| **Organization admin** (Cloud) | members, groups and roles, organization settings, permissions |
| **Browse** on the projects | their branches, pull requests, analyses and settings |

With fewer permissions the run still works: what could not be read stays under **Still to answer**.

## Token handling

- You type it at a hidden prompt, or your secret store sets `SONAR_TOKEN`. It is never a command line argument, and the
  web page never asks for it.
- It is sent only in the `Authorization` header to your SonarQube. It is never written to a file, the output or a URL.
- `collect.sh` hands the header to curl on its standard input (`curl --config -`), so it is not in any process's
  arguments. It removes `SONAR_TOKEN` from the environment of the programs it starts, and keeps shell tracing off.
- `collect.ps1` reads what you type as a `SecureString`. To send the header it then holds the token as ordinary text in
  the memory of that PowerShell process until it ends. It removes `SONAR_TOKEN` from that process's environment.
- If a server or proxy echoes the token in an answer, that answer is emptied before it is stored.

## Endpoints

Every request the collector can make. Some are asked only on some versions or editions, and the Server ones never on
Cloud. The Projects page's `api/components/search_projects` and a few others are internal to SonarQube. Your data file
shows the address of every request that was made. Generated from the collection plan (`src/packages/plan`); a test fails when this
table is out of date.

<!-- generated:endpoints -->
| Endpoint (all `GET`) | Product | Why it is asked | Questions |
| --- | --- | --- | --- |
| `api/authentication/validate` | Server, Cloud | checks the address and that the token works | none: needed to run |
| `api/webservices/list` | Server | tells which endpoints of your version are public or internal | none: needed to run |
| `api/system/status` | Server | server version | 1.1 |
| `api/system/upgrades` | Server | whether a newer version is available | 1.1 |
| `api/system/info` | Server | edition, authentication, high availability and other instance facts | 1.1, 1.5, 2.1, 2.5 |
| `api/plugins/installed` | Server | installed third-party plugins | 1.12, 2.7, 2.8, 2.9 |
| `api/alm_settings/list_definitions` | Server | which DevOps platforms are configured | 1.5 |
| `api/v2/dop-translation/project-bindings` | Server | which projects are bound to a repository | 1.5 |
| `api/v2/dop-translation/github-configurations` | Server | GitHub user provisioning | 2.5 |
| `api/v2/dop-translation/gitlab-configurations` | Server | GitLab user provisioning | 2.5 |
| `api/editions/show_license` | Server | licensed and used lines of code | facts shown in the dashboard |
| `api/features/list` | Server | which paid features are available | 8.1 |
| `api/v2/users-management/users` | Server | number of users, inactive accounts, provisioned accounts | 1.2, 1.10, 2.5 |
| `api/users/search` | Server | the same, on versions without the v2 call | 1.2, 1.10, 2.5 |
| `api/organizations/search` | Cloud | organization and its DevOps platform binding | 1.5, 2.5 |
| `organizations/organizations` (API host) | Cloud | organization id, which the next calls need | 1.2 |
| `users/users` (API host) | Cloud | number of users | 1.2 |
| `api/organizations/search_members` | Cloud | number of members, when the v2 call is not available | 1.2 |
| `users/groups` (API host) | Cloud | groups | 1.9, 2.2, 2.3 |
| `users/roles` (API host) | Cloud | which groups hold which organization roles | 1.9, 2.2, 2.3, 3.8, 5.7 |
| `sca/feature-enabled` (API host) | Cloud | whether dependency analysis is enabled | 8.1 |
| `api/settings/values` | Server, Cloud | a fixed list of global settings (authentication, exclusions, provisioning, AI CodeFix); its analysis exclusions; its New Code definition | 2.1, 2.5, 5.4, facts shown in the dashboard |
| `api/webhooks/list` | Server, Cloud | whether results are pushed to other tools; its webhooks | 1.8, 1.11, 6.3 |
| `api/notifications/list` | Server, Cloud | which notifications are set up | 1.8 |
| `api/rules/repositories` | Server, Cloud | which rule repositories exist, to recognise third-party plugins | 1.12, 2.9 |
| `api/issues/search` | Server, Cloud | whether other analyzers' findings are imported (a count per rule; the answer also holds one issue) | 1.12 |
| `api/user_groups/search` | Server, Cloud | groups and their sizes | 1.9, 2.3, 2.5 |
| `api/permissions/groups` | Server, Cloud | permissions held by groups; groups given permissions on it | 1.9, 2.2, 2.3, 3.8, 5.7 |
| `api/permissions/users` | Server, Cloud | permissions held by users; users given permissions on it directly | 1.9, 2.2, 2.3, 3.8, 5.7 |
| `api/permissions/search_templates` | Server, Cloud | permission templates | 2.4 |
| `api/projects/search` | Server, Cloud | the list of projects | 1.3, 2.6, 5.1, 5.2 |
| `api/components/search_projects` | Server, Cloud | the list of projects, for a token that may not use the call above; which projects were analyzed most recently (scripts only) | 1.3, 2.6, 5.1, 5.2 |
| `api/measures/component` | Server, Cloud | lines of code, languages and Quality Gate state of each project | 1.13, 3.5, 5.3, 5.4 |
| `api/measures/search` | Server, Cloud | the same in batches, above 300 projects | 1.13, 3.5, 5.3, 5.4 |
| `api/qualitygates/list` | Server, Cloud | Quality Gates | 3.1, 3.2, 3.6 |
| `api/qualitygates/show` | Server, Cloud | the conditions of each Quality Gate | 3.2, 3.3, 3.4 |
| `api/qualitygates/search` | Server, Cloud | which projects use each Quality Gate | 3.5, 3.7, 5.8 |
| `api/qualitygates/search_users` | Server, Cloud | users who may edit each Quality Gate | 3.8 |
| `api/qualitygates/search_groups` | Server, Cloud | groups who may edit each Quality Gate | 3.8 |
| `api/qualityprofiles/search` | Server, Cloud | Quality Profiles | 4.1, 4.2, 4.3 |
| `api/rules/search` | Server, Cloud | which rules are active in each profile; whether third-party plugin rules are active | 2.9, 4.1 |
| `api/plugins/updates` | Server | whether installed plugins have updates | 2.8 |
| `api/user_tokens/search` | Server | whether a user has a SonarQube for IDE token (only that yes or no is kept, no token values exist in the answer) | 1.10 |
| `api/components/search` | Server | portfolios and applications | 6.1, 6.2 |
| `api/views/show` | Server | what each portfolio holds | 6.2 |
| `api/components/show` | Server | when a portfolio was last recalculated | 1.11, 6.4 |
| `api/new_code_periods/show` | Server | the New Code definition; its New Code definition | 5.4 |
| `api/ce/activity` | Server, Cloud | recent analyses and their duration; its recent background tasks | 1.7, 5.3, facts shown in the dashboard |
| `api/project_branches/list` | Server, Cloud | branch analysis of a sampled project | 5.5 |
| `api/project_pull_requests/list` | Server, Cloud | pull request analysis | 1.6 |
| `api/project_analyses/search` | Server, Cloud | how often it is analyzed | 1.4, 5.4, 5.6 |
| `api/qualitygates/project_status` | Server, Cloud | its Quality Gate result | 3.5 |
| `api/navigation/component` | Cloud | the CI it is analyzed from, and automatic analysis | 1.4 |
| `api/ce/task` | Server, Cloud | whether the scanner waits for the Quality Gate (only that yes or no is kept) | 1.7 |
<!-- /generated:endpoints -->

When a Server address has no `http://` or `https://` and https cannot be reached, `api/authentication/validate` is
first asked over http without the token.

## What the data file contains

`code-trust-review-data.json` holds the address you used and the answers to the requests above. Treat it as
**confidential**:

- configuration: global and project settings, permissions, permission templates, Quality Gates and Profiles, DevOps
  integration, license, plugins;
- the system information of a Server, which describes the installation (for example database, paths, system
  properties and authentication setup); SonarQube hides the secrets it knows of, so review it before sharing;
- webhook names and URLs: if someone put a secret in a webhook URL, it can be in the file;
- names: project names and keys, branch and pull request names, group names, and user accounts (login, name, email
  address, last connection);
- activity: analyses and background tasks of projects;
- one issue record (its message, file path, line and author), returned by the request that counts imported issues.

It **never** holds your token, your source code or code snippets of issues. Token names are not kept (only whether one
was made by SonarQube for IDE), and of the scanner context only whether analysis waits for the Quality Gate.

### Review or redact it before sharing

It is plain JSON with one request and its answer per line, so it can be read in any editor. To remove answers, for
example the system information and the webhooks:

```
jq 'del(.responses[] | select(.url | test("api/system/info|api/webhooks/list")))' code-trust-review-data.json > redacted.json
```

The viewer opens the result and says how many answers are missing; those questions stay open. The address is also in the
`url` and `apiUrl` fields and in each request.

## Supply chain

- No runtime dependencies: nothing is installed or fetched while it runs. The scripts use `curl` and standard tools
  (bash), or only what Windows PowerShell has.
- Both scripts are generated from [the source](https://github.com/bara-sonar/code-trust-review) as single readable
  files, committed in `dist/`; CI fails when they differ from what the source produces.
- Releases are built by CI from a `v*` tag, with `SHA256SUMS`. The checksums come from the same release as the files:
  they catch a damaged or cut download, not a release that was itself replaced.
- The actions CI uses are pinned to full commit SHAs, and SonarQube Cloud's Quality Gate is enforced on changes pushed
  to `main` and on pull requests from this repository (not from forks, which get no credential).
- The quick command runs the latest release. For change control, download a tagged release, review it, and run that
  copy.

## Known limitations

- The scripts are not code-signed. On Windows they are run with `-ExecutionPolicy Bypass`, for that run only.
- When a Server address is given without `http://` or `https://` and no https connection can be made, http is used,
  with a warning: the token and the data then travel unencrypted. Give the address with `https://` to rule that out.
- There is no way to switch certificate checks off; a private certificate authority has to be provided or installed.
- A user token cannot be limited to reading.

## Reporting a security issue

Use **Report a vulnerability** on the repository's
[Security tab](https://github.com/bara-sonar/code-trust-review/security); it is private. Do not put a token or your data
file in the report, and do not open a public issue with the details. A problem in SonarQube itself goes to Sonar.
