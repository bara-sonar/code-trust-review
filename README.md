# Code Trust Review

Code Trust Review pulls configuration from a SonarQube Server or SonarQube Cloud instance through the Web API,
answers the review questions the API can answer, and writes a customer-ready dashboard and report with a
Code Trust Score, a maturity level and an action plan. One command gives a report; what the API cannot see is listed under
**Still to answer**, and the score is final once all 56 questions are answered.

The questions, sub-areas, "What a Yes looks like" texts and scoring follow the team's **Sonar Code Trust Review** sheet.
`assess/sheet.psv` is its Review tab, verbatim: change wording there.

Needs Python 3.11 or newer. No packages to install.

## Download

Get the file for your computer from the repository's **Releases** page. It is one program: nothing else to install.

| Computer | File |
| --- | --- |
| Windows | `code-trust-review-windows-x64.exe` |
| macOS, Apple silicon / Intel | `code-trust-review-macos-arm64` / `code-trust-review-macos-x64` |
| Linux, x64 / arm64 | `code-trust-review-linux-x64` / `code-trust-review-linux-arm64` |

Run it from a terminal, in the folder where you want `out/` to be created. A page opens in your browser.

- **macOS**: the programs are not signed, so clear the quarantine flag once, then run it:
  `xattr -d com.apple.quarantine code-trust-review-macos-arm64 && chmod +x code-trust-review-macos-arm64 && ./code-trust-review-macos-arm64`
- **Windows**: SmartScreen may say "Windows protected your PC". Choose **More info**, then **Run anyway**.
- **Linux**: `chmod +x code-trust-review-linux-x64 && ./code-trust-review-linux-x64`

`SHA256SUMS` in the same release lists the checksums.

With Node 20 or newer you can also run it without downloading a program:

```
npx github:bara-sonar/code-trust-review
```

## TypeScript version (preview)

The downloads above are the TypeScript version. From a clone: `node dist/code-trust-review.mjs`. The options, the
`out/<customer>/` files and `data.json` are the same as below, so either version can re-score the other's data.
Run through `npx` or as a downloaded program, `out/` is created in the current folder.

Differences from the Python version:

- Answers save as you choose them, and the report updates in place. Questions are put to you as "you"; the exports keep
  the sheet's own wording (the phrasing is in `assess/sheet-you.psv`).
- Table columns filter from a ▾ button: search the values, then include or exclude the matches; the view is kept in the address.
- `report.html` opened from disk can be edited: it rescores in the browser, keeps the answers in that browser, and
  exports them as `answers.toml` or JSON. The developer and repository numbers can only be changed in the app.
- Proxies come from `HTTP_PROXY`, `HTTPS_PROXY` and `NO_PROXY`; the macOS and Windows system proxy settings are not read.
- Before Node 22.15, only Node's built-in certificate authorities are trusted, not the computer's: use `--ca-file`.

To work on it: sources are in `src/packages/` (see [src/packages/README.md](src/packages/README.md)). Node 24 or newer
and Deno (`brew install deno`): `npm run check` (typecheck, boundaries, tests), `npm run bundle` (rewrites `dist/`),
`npm run coverage`, `npm run build:exe` (the programs, in `dist-exe/`; `-- --host` for this computer only),
`npm run parity` (compares both versions on the saved reviews in `out/`).

## Run it

```
git clone https://github.com/bara-sonar/code-trust-review.git && cd code-trust-review && python3 review.py
```

Needs Python 3.11 or newer (`python3 --version`; the macOS system Python is older, so install one from python.org). The command takes no arguments and asks
nothing in the terminal: it opens a page in your browser. If the page does not open, use the address it prints (it contains a one-time session key).
Press Ctrl+C, or use **Finish** on the page, to stop.

The page asks for:

- **Server**: the SonarQube address. **Cloud**: the region (EU `sonarcloud.io`, US `sonarqube.us`) and the organisation key.
- A **token** (below).
- Optionally a company name for the report (default: server host name or organisation key) and, for a self-signed server certificate, a certificate file.
- Optionally, **Additional details** (below).

The address can be a host or `host:port` (`sonarqube.example.com`, `localhost:9000`), with or without a path. Without `http://` or `https://`,
https is tried first; only if no connection can be made (refused, TLS handshake failure) is http used on the same host, and the page and the
report say so. An untrusted certificate never falls back to http. An address with a scheme is used as given.

### Additional details

Optional. These help tailor the report: the SonarQube API cannot see them.

- **Number of developers** (scores 1.2) and **number of repositories in your DevOps platform** (scores 1.3).
- The questions the API can never answer, grouped by domain: 2.8, 7.2, 7.3, 7.4, 7.6 and 8.2 to 8.4, each with what a Yes looks like
  and an optional note. A Yes / Partial / No / N/A answer is scored and marked "provided". Anything left blank stays under **Still to answer**.
- **Performance: projects to examine in depth** (default 30). The tool reads every project, and runs a deeper check on the most recently
  analysed ones (branches, pull requests, gate enforcement, New Code); more takes longer on large instances.

Answers are saved in `answers.toml` (the two numbers in `data.json`), so a later `--offline` rebuild keeps them.

**Check connection** tells you about a wrong address, an untrusted certificate, a rejected token or missing admin rights before you run.
The report opens in the browser when the run finishes; the files are also saved on this computer and the page shows where.

### Change answers in the report

In the report the app shows you, every **Still to answer** item has an answer control (Yes / Partial / No / N/A, plus a note),
and every finding has **Correct this answer**. 1.2 and 1.3 also take the number of developers and
repositories. **Save** stores the answer in `answers.toml`, scores the saved data again without contacting SonarQube, rewrites `report.html`,
`answers.csv` and the exports, and reloads the page. **Reset to automatic** removes your answer.

To come back later, run `python3 review.py` and choose **Open a previous review**: it lists the folders in `out/` and needs no token.
The `report.html` file opened from disk is read-only.

### Create the token

1. Sign in to SonarQube and open `<your server URL>/account/security` (Cloud: `https://sonarcloud.io/account/security` or `https://sonarqube.us/account/security`).
   This is **My Account > Security**.
2. Generate a **user token** (on Server, pick the type "User"), give it a short expiry, and copy it.
3. Paste it into the page. The account needs **Administer System** (Server) or **organisation admin** (Cloud).

The token is kept in memory for the run only. It is sent to your SonarQube and nowhere else, and is never saved. Revoke it when you are done.
The page is served on `127.0.0.1` only and needs the session key, so other computers, users and websites cannot drive it.

## Headless / CI

Any command-line argument skips the browser.

```
# SonarQube Server
export SONAR_TOKEN=<admin user token>         (PowerShell: $env:SONAR_TOKEN="..."; cmd: set SONAR_TOKEN=...)
python3 review.py --url sonarqube.customer.com --customer "Acme"       (https first, then http)

# SonarQube Cloud (EU: https://sonarcloud.io, US: https://sonarqube.us)
python3 review.py --url https://sonarqube.us --org <organisation-key> --customer "Acme"
```

Optional: `--developers 400` and `--repos 900` compare adoption (1.2) and coverage (1.3) with real headcount and repository counts
(without them the tool uses the share of active accounts and of projects analysed in the last 30 days);
`--sample 50` sets how many of the most recently analysed projects are examined in depth (default 30; every project is read either way,
and more takes longer on large instances); `--ca-file server.pem` trusts a self-signed certificate or private CA
(certificate verification cannot be switched off); `--token-file`, `--out` and `--advice` are listed by `--help`.

## Output

Output lands in `out/<customer>/`:

| File | What it is |
|---|---|
| `report.html` | The dashboard: one self-contained file (no scripts or fonts from the internet). Open it in a browser, or print it to PDF. |
| `answers.csv` | The columns of the sheet's Review tab, one row per question (see below). |
| `data.json` | Raw collected data, so you can re-score without calling the customer's server again. |
| `answers.toml` | An optional override file (see below). Created as a short commented example. |

The dashboard itself can also export the findings as CSV (same columns) and the full results as JSON (buttons at the bottom).

### Pasting into the team sheet

The CSV columns are Ref, Domain, Sub-area, Capability question, What a "Yes" looks like, Answer, Score, Evidence / Notes, Priority,
one row per question in sheet order, so **Answer** and **Evidence / Notes** can be pasted straight into the Review tab. Priority is left blank.
A note starting with `=`, `+`, `-` or `@` gets a leading `'` so a spreadsheet does not run it as a formula.

**Totals can differ:** the sheet's own Score formula does not invert the five reverse-scored questions (3.5, 3.6, 3.7, 5.1, 5.8), so the
sheet's total can differ from the tool's for those rows. The answers mean the same in both (No = full marks).

## What the dashboard shows

Overview (Code Trust Score, health score, points, questions applicable and unanswered, maturity level), maturity ladder with the exact
blocker for the next level, domain and sub-area scores, a ranked action plan (maturity blockers first, then weak domains, then the biggest
gaps), findings by domain (collapsible, filterable), **Still to answer**, tables of scores, projects, gates and profiles, and instance details.
Every table sorts by clicking a heading and has a filter per column (text contains, a list of values, or numbers such as `>100`, `<30`, `10-50`).
Printing hides the filter boxes and keeps the rows as filtered; the "N of M rows" line shows when some are hidden.
When SonarQube is reached over plain http, a **Platform notes** block on the overview says so and links to the TLS setup guide
(it is not a question and does not change any score). A print stylesheet gives a clean multi-page PDF.

## How answers are produced

Answers come from the API. Nothing has to be filled in.

- **auto**: read directly from configuration.
- **heuristic**: inferred from a signal (thresholds are in `assess/checks.py`); the evidence says what was used.
- **provided**: entered under Additional details or in the report.
- **override**: set by hand in the optional `answers.toml`.
- **Still to answer**: the API holds no honest signal (for example which AI tools a team uses, or who owns security decisions),
  or the token could not read it. Blank questions are **not part of the score**. Each is shown with the question to raise, what a Yes looks like,
  what the tool saw, and why it matters (the text comes from `advice.md`).

Scoring, as in the sheet:

- Yes = 1, Partial = 0.5, No = 0; N/A and blank are excluded. Reverse-scored questions (3.5, 3.6, 3.7, 5.1, 5.8) are inverted.
- Domain and sub-area score = points earned / questions applicable. Strong 80% or more, Developing 50% or more, otherwise Weak;
  "not scored" when nothing is applicable. Band 1 to 5 in steps of 20%. Focus area below 60%.
- **Code Trust Score** = the sum of the domain scores, out of the number of domains with at least one applicable question (for example 5.42 / 8).
  **Health score** = that total divided by the domains in scope.
- With fewer than three analysed projects the overall rating reads "Provisional".

Maturity: start at level 2, then 1.4 passes to level 3, 1.7 to level 4 and 1.9 to level 5, strictly in that order. The dashboard names the
check that blocks the next level, the evidence, and what to do. If a gate question cannot be assessed it blocks and says so.
Change `summarise` in `assess/report.py` to use a different maturity model.

Signals worth knowing about:

- 1.2 adoption: accounts that signed in within 90 days against all accounts (or against `--developers`).
- 1.3 coverage: share of projects analysed in the last 30 days. The repository count is not in the public API (only an internal DevOps endpoint has it), so `--repos` is the way to compare.
- 1.8 / 6.3: global and per-project webhooks, plus DevOps binding. 1.10: IDE connection dates where exposed, else user tokens created by SonarQube for IDE (a proxy, labelled as such).
- 1.11 / 6.4: portfolios and applications and when they were last refreshed, plus webhooks. PDF report subscriptions are not exposed by a documented endpoint.
- 1.12: external issue imports (rule repositories starting `external_`) and third-party plugins. 2.8 / 2.9: plugin list, update centre status, and whether each plugin's rules are active in a profile in use. Who installed a plugin is not recorded.
- 3.9: whether several gates are in use with a deliberate split. 7.1 / 7.5: AI CodeFix setting, gates qualified for AI Code Assurance, projects labelled as containing AI code (when the server returns that field), AI profiles. 8.1: the SCA feature flag. Dependency findings are not read: no documented endpoint exposes them.

## Optional overrides

If the team knows better than the data, add a block to `out/<customer>/answers.toml` (the generated file shows the format),
then rebuild with `python review.py --customer "Acme" --offline`. Blocks written by the app carry `source = "provided"`, and saving from the app rewrites the file, so comments in it are not kept. An override always wins and is marked "override". It can also answer a "Still to answer" question, which then enters the score.

## Tests

```
python -m unittest discover -s tests -v   # run from the repository root

# with coverage (7.10 or newer, only needed for development and CI)
pip install coverage
coverage run -m unittest discover -s tests
coverage report
```

## Changing the advice

All advice text is in `advice.md`, one `## <ref>` section per question. Edit it, then rebuild with `--offline`.
The first docs.sonarsource.com link in a section becomes its Documentation link. For "Still to answer" questions the section is the "why it matters" text.

## API usage

`data.json` lists each endpoint called (`api_usage`), whether it is public, and which questions depend on it, for debugging.
It is not shown in the report.
On Server the classification comes from the instance's own `api/webservices/list`. On Cloud it comes from the
documented endpoint list at https://api-docs.sonarsource.com (kept in `assess/client.py`); anything else is "undocumented".

Known gaps that need internal or undocumented endpoints:

- Reading who holds permissions (`api/permissions/users`, `api/permissions/groups`) on both Server and Cloud.
  Cloud documents `users/roles` on the v2 API but it answers "not available" on plans without roles management.
- Cloud CI name and automatic-analysis flag (`api/navigation/component`).
- Cloud DevOps binding and member sync (`api/organizations/search`).

The token needs Administer System (Server) or organisation admin (Cloud) to read permissions, users,
plugins and settings. With a lesser token those questions move to "Still to answer".
