# Code Trust Review

Code Trust Review reads the configuration of your SonarQube Server or SonarQube Cloud through its Web API, answers the
questions of the **Sonar Code Trust Review** that the API can answer, and shows a dashboard with your Code Trust Score,
maturity level and action plan. What the API cannot see is listed under **Still to answer**; the score is final once all
56 questions are answered.

It takes two steps: run one readable script, then open one HTML file. There is nothing to install.

## 1. Download

From the [latest release](https://github.com/bara-sonar/code-trust-review/releases/latest), get two files into the same
folder:

| Your computer | Collector script | Viewer |
| --- | --- | --- |
| macOS or Linux | `collect.sh` | `code-trust-review.html` |
| Windows | `collect.ps1` | `code-trust-review.html` |

The scripts are plain text: read them, or have your security team read them, before you run them. They only send `GET`
requests to your SonarQube. `SHA256SUMS` in the release lists the checksums
(`shasum -a 256 -c SHA256SUMS --ignore-missing`, or `Get-FileHash collect.ps1` on Windows).

## 2. Create a token

1. In SonarQube, open **My Account > Security** (`<your address>/account/security`).
2. Generate a **user token** (on Server, type "User") with a short expiry, and copy it.

The account needs **Administer System** (Server) or **organization admin** (Cloud). With less, the questions that could
not be read stay under **Still to answer**. Revoke the token when you are done.

## 3. Collect

macOS or Linux (needs `curl`, which both normally have):

```
bash collect.sh
```

Windows:

```
powershell -ExecutionPolicy Bypass -File .\collect.ps1
```

The script asks for the address and then for the token. Paste the token at the hidden prompt: nothing shows. It writes
`code-trust-review-data.json` in the current folder. A large instance can take a while, because requests are made one at
a time.

### Server or Cloud

- **Server**: enter the address, for example `sonarqube.example.com` or `localhost:9000`. Without `http://` or
  `https://`, https is tried first; only if no connection can be made is http used, with a warning. A certificate that is
  not trusted never leads to http.
- **Cloud**: leave the address empty, then enter the region (`eu` for sonarcloud.io, `us` for sonarqube.us) and your
  organization key.

### Unattended

Set the values as environment variables and nothing is asked:

| Variable | Meaning |
| --- | --- |
| `SONAR_TOKEN` | the token |
| `SONAR_URL` | Server address |
| `SONAR_ORG`, `SONAR_REGION` | Cloud organization key, and `eu` (default) or `us` |
| `SONAR_SAMPLE` | how many of the most recently analyzed projects are examined one by one (default 30) |
| `SONAR_CA_FILE` | `collect.sh` only, see below |

### Proxy and certificates

- **Proxy**: set `HTTPS_PROXY` (and `HTTP_PROXY` for a plain http server); `NO_PROXY` lists hosts to reach directly.
  `collect.sh` passes them to curl, which reads the plain http one only in lower case (`http_proxy`). Without them,
  `collect.ps1` uses what Windows uses.
- **Private or self-signed certificate, `collect.sh`**: `SONAR_CA_FILE=/path/to/ca.pem bash collect.sh`. The file is
  used instead of curl's own certificates, so it must hold what signed your server's certificate.
- **Private or self-signed certificate, `collect.ps1`**: a file cannot be passed. Import the certificate authority into
  the Windows store: `certutil -user -addstore Root your-ca.pem`.

Certificate checks cannot be switched off.

## 4. Open the dashboard

Open `code-trust-review.html` in a browser and drop `code-trust-review-data.json` onto it. You can first enter a company
name, your number of developers (scores 1.2) and the number of repositories in your DevOps platform (scores 1.3): the
API cannot see the last two.

The file is read and scored in your browser. The page has no network access.

In the dashboard you can:

- answer the **Still to answer** questions, or correct an automatic answer; the score updates as you go and the answers
  are kept in that browser;
- **Download answers**, and **Load answers** on another computer (the developer and repository numbers are typed again
  when the file is opened);
- filter and sort the tables, export CSV and JSON, and print or save as PDF.

## What the data file contains

Treat `code-trust-review-data.json` as **confidential**. It holds the answers your SonarQube gave:

- configuration: settings, permissions, permission templates, quality gates and profiles, webhooks, DevOps integration,
  license and system information, plugins;
- names: project names and keys, group names, and user accounts (login, name, email address, last connection);
- activity: recent analyses and background tasks of projects.

It **never holds your token**: the token is kept in memory, sent only to your SonarQube, and never written to a file,
to the output or to a process's arguments. It holds no source code and no issues. Token names are not kept (only whether
one was made by SonarQube for IDE), and of the scanner context only whether analysis waits for the Quality Gate.

## Alternative: the app, with Node

With Node 20 or newer you can run the same review as a local app, which collects and shows the dashboard in one go:

```
npx github:bara-sonar/code-trust-review
```

It opens a page in your browser, served on `127.0.0.1` only. Run with `--help` for the command line options
(`--url`, `--org`, `--customer`, `--token-file`, `--ca-file`, `--offline`). Results go to `out/<customer>/`
(`report.html`, `answers.csv`, `data.json`, `answers.toml`). The viewer also opens the app's `data.json`.

## How answers and scores work

Every answer says where it came from: **auto** (read from configuration), **heuristic** (inferred, and the evidence says
from what), **provided** (entered by you) or **override**. Blank questions are **not part of the score**.

- Yes = 1, Partial = 0.5, No = 0; N/A and blank are excluded. Questions 3.5, 3.6, 3.7, 5.1 and 5.8 are reverse-scored.
- Domain score = points earned / questions applicable: Strong 80% or more, Developing 50% or more, otherwise Weak.
  Below 60% is a focus area.
- **Code Trust Score** = the sum of the domain scores, out of the domains with at least one applicable question.
- Maturity starts at level 2; 1.4 passes to level 3, then 1.7 to level 4, then 1.9 to level 5, in that order.

The team sheet's own total does not invert the reverse-scored questions, so its total can differ; the answers agree.

---

## For maintainers

### Architecture

```
src/packages/plan        what to ask SonarQube, as data
   |-> collect           TypeScript executor: the app, npx and the command line; replays a script's file
   |-> collectors        generates dist/collect.sh and dist/collect.ps1: hand-written interpreter + the plan
checks -> scoring -> render -> report    data.json to answers, score and dashboard
viewer                   dist/code-trust-review.html: collect's replay + report, in the browser
```

The executor decides what to call from earlier answers. The scripts cannot, so they collect a bit extra and the executor,
run again in the viewer over the recorded responses, decides. Package conventions are in
[src/packages/README.md](src/packages/README.md).

`assess/` and `review.py` are the Python implementation, kept as the reference that `npm run parity` compares against.

### Setup

Node 24 or newer and Deno (`brew install deno`). No packages to install. Python 3.11 or newer for the reference
(`requirements-dev.txt` for coverage).

| Command | What it does |
| --- | --- |
| `npm run check` | typecheck, package boundaries, tests (including "dist is up to date" and bash/pwsh parity) |
| `npm run bundle` | rewrites all of `dist/` |
| `npm run build:collectors` | rewrites the two scripts and the viewer only |
| `npm run parity:collectors` | the scripts against the executor, on a fake SonarQube |
| `npm run parity` | TypeScript against Python on the saved reviews in `out/` (not committed) |
| `npm run coverage` | tests with coverage |
| `python -m unittest discover -s tests` | the Python tests |

### Adding or changing a check

1. Question text: `assess/sheet.psv` (and `assess/sheet-you.psv`, the "you" wording). Advice: `advice.md`.
2. Rule: `src/packages/checks/lib/review.ts`, and the same in `assess/checks.py` so that `npm run parity` stays green.
3. If it needs data that is not collected yet: add a step to `src/packages/plan/lib/steps.ts`, read it in
   `src/packages/collect/lib/collect.ts`, type it in `src/packages/model/data.ts`, and give the fake SonarQube
   (`src/packages/testkit/`) an answer for it. The interpreters need no change unless the step needs something new.
4. `npm run bundle`, `npm run check`, `npm run parity`.

`keep` and `namedLike` patterns in the plan are matched by the scripts against **raw JSON**, not parsed values: a string
may hold `\"` and `\uXXXX`, and SonarQube writes `=`, `<`, `>`, `&` and `'` that way.

### Generated files

Everything in `dist/` is generated from `src/`, `advice.md` and the sheet, and committed. Never edit it by hand: the
next build overwrites it, and the tests and CI fail when it differs from what the sources produce.

### CI and releasing

The workflow is kept in [docs/workflows/ci.yml](docs/workflows/ci.yml). After changing it, copy it by hand:

```
cp docs/workflows/ci.yml .github/workflows/ci.yml
```

To release, with that workflow in place on `main`:

```
git tag v1.0.0 && git push origin v1.0.0
```

The tag runs every check, then publishes a GitHub Release with `collect.sh`, `collect.ps1`, `code-trust-review.html` and
`SHA256SUMS`.

### API usage

`data.json` lists each endpoint called (`api_usage`), whether it is public, and which questions depend on it. Known
needs for internal or undocumented endpoints: who holds permissions, the Cloud CI name and automatic-analysis flag, the
Cloud DevOps binding, and the newest-projects sort the scripts use (`api/components/search_projects`).
