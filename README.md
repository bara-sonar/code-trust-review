# Code Trust Review

Code Trust Review reads the configuration of your SonarQube Server or SonarQube Cloud through its Web API, answers the
questions of the **Sonar Code Trust Review** that the API can answer, and shows a dashboard with your Code Trust Score,
maturity level and action plan. What the API cannot see is listed under **Still to answer**; the score is final once all
56 questions are answered.

| You are | Read |
| --- | --- |
| running the review | [Run it](#run-it) |
| a DevOps or platform engineer | [For DevOps and platform engineers](#for-devops-and-platform-engineers) |
| reviewing its security | [SECURITY.md](SECURITY.md) |
| working on this repository | [For maintainers](#for-maintainers) |

## Run it

Open **<https://bara-sonar.github.io/code-trust-review/>**. Say whether you use Server or Cloud, give the address or
organization key, and the page shows the command to paste. Run it, then drop the file it writes back onto the page.
There is nothing to install. Your browser cannot run a script, and SonarQube does not let a web page call its API with a
token, so that one command is the only step outside the browser.

### 1. Create a token

In SonarQube, open **My Account > Security** (`<your address>/account/security`), generate a **user token** (on Server,
type "User") with a short expiry, and copy it. The account needs **Administer System** (Server) or **organization
admin** (Cloud). With less, the questions that could not be read stay under **Still to answer**. Revoke the token when
you are done.

### 2. Run the command

macOS or Linux (needs `curl`), with your address:

```
curl -fsSL https://github.com/bara-sonar/code-trust-review/releases/latest/download/collect.sh | bash -s -- sonarqube.example.com
```

For SonarQube Cloud, end it with your organization key instead: `bash -s -- --cloud my-org`, and add `--region us` for
sonarqube.us.

Windows, in PowerShell:

```
$f = "$env:TEMP\collect.ps1"; [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -UseBasicParsing https://github.com/bara-sonar/code-trust-review/releases/latest/download/collect.ps1 -OutFile $f; if ($?) { powershell -ExecutionPolicy Bypass -File $f -Url 'sonarqube.example.com' }
```

For SonarQube Cloud, use `-Org 'my-org'` (and `-Region us`) in place of `-Url`.

Prefer to read the script first? Download `collect.sh` or `collect.ps1` and `SHA256SUMS` from the
[latest release](https://github.com/bara-sonar/code-trust-review/releases/latest), check them
(`shasum -a 256 -c SHA256SUMS --ignore-missing`, or `Get-FileHash collect.ps1`), then run `bash collect.sh <address>`
(no `chmod` needed) or `powershell -ExecutionPolicy Bypass -File .\collect.ps1 -Url <address>`. Without arguments the
script asks for the address.

### 3. What to expect

- It asks for the token at a hidden prompt: nothing shows while you paste. The token is never part of a command.
- It prints what it is reading, one request at a time. A large instance can take several minutes.
- It writes `code-trust-review-data.json` in the current folder. "Not answered" requests are normal: some endpoints do
  not exist on every version or edition.
- Without `http://` or `https://` in a Server address, https is tried first; only if no connection can be made is http
  used, with a warning. A certificate that is not trusted never leads to http.

### 4. Open the dashboard

Drop the file onto the [hosted page](https://bara-sonar.github.io/code-trust-review/), or onto
`code-trust-review.html` from the release, opened from your disk: it is the same page. You can first enter a company
name, your number of developers (scores 1.2) and the number of repositories in your DevOps platform (scores 1.3): the
API cannot see the last two. The file is read and scored in your browser. The page has no network access.

In the dashboard you can answer the **Still to answer** questions or correct an automatic answer (the score updates, and
the answers are kept in that browser), **Download answers** and **Load answers** on another computer, filter and sort
the tables, export CSV and JSON, and print or save as PDF.

The data file is **confidential**: it holds configuration and the names of projects, groups and users. It never holds
your token or your source code. See [what it contains and how to redact it](SECURITY.md#what-the-data-file-contains).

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

## For DevOps and platform engineers

The collector is one bash or PowerShell script. It needs no installation and no inbound access: only HTTPS from the
machine that runs it to your SonarQube.

### Jump host, cron, CI

Set the values as environment variables and nothing is asked:

| Variable | Meaning |
| --- | --- |
| `SONAR_TOKEN` | the token, set from your secret store |
| `SONAR_URL` | Server address |
| `SONAR_ORG`, `SONAR_REGION` | Cloud organization key, and `eu` (default) or `us` |
| `SONAR_SAMPLE` | how many of the most recently analyzed projects are examined one by one (default 30) |
| `SONAR_CA_FILE` | `collect.sh` only, see below |

Arguments (`<address>`, `--cloud <org>`, `--region us`; `-Url`, `-Org`, `-Region` for PowerShell) win over the
variables. The token is never an argument.

The pipelines below keep the data file as an artifact for the person who opens the viewer. The file is confidential and
anyone who can read the pipeline can download it: use a private project and a short retention. To stay on a version you
have reviewed, replace `releases/latest/download` with `releases/download/<tag>`.

<!-- generated:pipelines -->
**GitHub Actions (a private repository; secret SONAR_REVIEW_TOKEN)**

```yaml
name: Code Trust Review
on: workflow_dispatch
permissions: {}
jobs:
  collect:
    runs-on: ubuntu-latest # or your self-hosted runner, if SonarQube is internal
    steps:
      - env:
          SONAR_TOKEN: ${{ secrets.SONAR_REVIEW_TOKEN }}
        run: |
          set -e
          r=https://github.com/bara-sonar/code-trust-review/releases/latest/download
          curl -fsSLO "$r/collect.sh"
          curl -fsSLO "$r/SHA256SUMS"
          sha256sum -c SHA256SUMS --ignore-missing
          bash collect.sh sonarqube.example.com
      - uses: actions/upload-artifact@043fb46d1a93c77aae656e7c1c64a875d1fc6a0a # v7.0.1
        with:
          name: code-trust-review-data
          path: code-trust-review-data.json
          retention-days: 3
          if-no-files-found: error
```

**GitLab CI (masked, protected CI/CD variable SONAR_TOKEN)**

```yaml
# SONAR_TOKEN reaches the job from the project's CI/CD variables
code-trust-review:
  image: buildpack-deps:bookworm-curl
  rules:
    - when: manual
  script:
    - |
      set -e
      r=https://github.com/bara-sonar/code-trust-review/releases/latest/download
      curl -fsSLO "$r/collect.sh"
      curl -fsSLO "$r/SHA256SUMS"
      sha256sum -c SHA256SUMS --ignore-missing
      bash collect.sh sonarqube.example.com
  artifacts:
    paths:
      - code-trust-review-data.json
    expire_in: 3 days
```

**Azure DevOps (secret variable SONAR_REVIEW_TOKEN)**

```yaml
trigger: none
pool:
  vmImage: ubuntu-latest # or your own agent pool
steps:
  - bash: |
      set -e
      r=https://github.com/bara-sonar/code-trust-review/releases/latest/download
      curl -fsSLO "$r/collect.sh"
      curl -fsSLO "$r/SHA256SUMS"
      sha256sum -c SHA256SUMS --ignore-missing
      bash collect.sh sonarqube.example.com
    env:
      SONAR_TOKEN: $(SONAR_REVIEW_TOKEN)
  - publish: code-trust-review-data.json
    artifact: code-trust-review-data
```

**Jenkins (secret text credential sonar-review-token)**

```groovy
pipeline {
  agent any // a Linux agent that can open your SonarQube
  stages {
    stage('Collect') {
      steps {
        withCredentials([string(credentialsId: 'sonar-review-token', variable: 'SONAR_TOKEN')]) {
          sh '''
            set -e
            r=https://github.com/bara-sonar/code-trust-review/releases/latest/download
            curl -fsSLO "$r/collect.sh"
            curl -fsSLO "$r/SHA256SUMS"
            sha256sum -c SHA256SUMS --ignore-missing
            bash collect.sh sonarqube.example.com
          '''
        }
      }
    }
  }
  post { success { archiveArtifacts artifacts: 'code-trust-review-data.json' } }
}
```
<!-- /generated:pipelines -->

### Proxy and certificates

- **Proxy**: set `HTTPS_PROXY` (and `HTTP_PROXY` for a plain http server); `NO_PROXY` lists hosts to reach directly.
  `collect.sh` passes them to curl, which reads the plain http one only in lower case (`http_proxy`). Without them,
  `collect.ps1` uses what Windows uses.
- **Private or self-signed certificate, `collect.sh`**: `SONAR_CA_FILE=/path/to/ca.pem`. The file is used instead of
  curl's own certificates, so it must hold what signed your server's certificate.
- **Private or self-signed certificate, `collect.ps1`**: a file cannot be passed. Import the certificate authority into
  the Windows store: `certutil -user -addstore Root your-ca.pem`.

Certificate checks cannot be switched off.

### Load and duration

Requests are made **one at a time**, never in parallel, and are not retried. A request that is refused or takes more
than 60 seconds is recorded as not answered. The number of requests is about:

| Part | Requests |
| --- | --- |
| instance settings, permissions, integrations | a few dozen, more with many groups, gates, profiles or portfolios |
| each project | 1 (above 300 projects: 1 per 100) |
| each user, Server only | 1, for at most 1,000 users |
| each project examined one by one (at most `SONAR_SAMPLE` + 10, so 40) | 10 to about 30 |

Duration is roughly the number of requests times your server's response time: 1,500 requests at 0.2 seconds each is
about 5 minutes. A lower `SONAR_SAMPLE` makes it shorter.

### Air-gapped

On a connected computer, download `collect.sh` or `collect.ps1`, `code-trust-review.html` and `SHA256SUMS` from the
release and check them. Copy them into the closed network and run the script there. Open the viewer from disk there, or
carry `code-trust-review-data.json` out, if your data handling rules allow it, and open it outside.

### Exit codes

| Code | Meaning |
| --- | --- |
| 0 | the data file was written (some optional requests may not have been answered) |
| 1 | stopped, with a message: bad argument, no token and nobody to ask, not reachable, token refused, `curl` missing, or the file could not be written |

A run that is interrupted (Ctrl+C) ends with the shell's own code (130 in bash) and writes no data file.

## For security reviewers

[SECURITY.md](SECURITY.md) has the data flow, what the token is used for, every endpoint called, what the data file
holds and the supply chain.

---

## For maintainers

### Architecture

```
src/packages/plan        what to ask SonarQube, as data
   |-> collect           TypeScript executor: the app, npx and the command line; replays a script's file
   |-> collectors        generates dist/collect.sh and dist/collect.ps1: hand-written interpreter + the plan
checks -> scoring -> render -> report    data.json to answers, score and dashboard
viewer                   dist/code-trust-review.html: the commands to run, then collect's replay + report, in the browser
docs                     the generated sections of SECURITY.md and README.md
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
| `npm run docs:endpoints` | rewrites the generated sections of `SECURITY.md` (endpoints) and `README.md` (pipelines) |
| `npm run parity:collectors` | the scripts against the executor, on a fake SonarQube |
| `npm run parity` | TypeScript against Python on the saved reviews in `out/` (not committed) |
| `npm run coverage` | tests with coverage |
| `python -m unittest discover -s tests` | the Python tests |

### Adding or changing a check

1. Question text: `assess/sheet.psv` (and `assess/sheet-you.psv`, the "you" wording). Advice: `advice.md`.
2. Rule: `src/packages/checks/lib/review.ts`, and the same in `assess/checks.py` so that `npm run parity` stays green.
3. If it needs data that is not collected yet: add a step (with its `why`) to `src/packages/plan/lib/steps.ts`, read it in
   `src/packages/collect/lib/collect.ts`, type it in `src/packages/model/data.ts`, and give the fake SonarQube
   (`src/packages/testkit/`) an answer for it. The interpreters need no change unless the step needs something new.
4. `npm run bundle`, `npm run docs:endpoints`, `npm run check`, `npm run parity`.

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

The tag runs every check, publishes a GitHub Release with `collect.sh`, `collect.ps1`, `code-trust-review.html` and
`SHA256SUMS`, then publishes the viewer as <https://bara-sonar.github.io/code-trust-review/>. The page goes out after the
release, so its commands never point at older scripts.

Once, in the repository settings: **Pages > Source: GitHub Actions**; under **Environments > github-pages**, allow
deployments from tags matching `v*`; and turn on **private vulnerability reporting** (Code security), which
`SECURITY.md` refers to.

### API usage

`data.json` lists each endpoint called (`api_usage`), whether it is public, and which questions depend on it. Known
needs for internal or undocumented endpoints: who holds permissions, the Cloud CI name and automatic-analysis flag, the
Cloud DevOps binding, and the newest-projects sort the scripts use (`api/components/search_projects`).
