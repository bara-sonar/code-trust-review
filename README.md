# SonarQube Platform Assessment

Automates the Platform Assessment: pulls configuration from a SonarQube instance through the Web API,
answers the review questions it can, and writes a dashboard with advice for every finding.

Needs Python 3.11 or newer. No packages to install.

## Run it

```
# SonarQube Server
set SONAR_TOKEN=<admin user token>            (PowerShell: $env:SONAR_TOKEN="..."; macOS/Linux: export SONAR_TOKEN=...)
python review.py --url https://sonarqube.customer.com --customer "Acme"

# SonarQube Cloud (EU: https://sonarcloud.io, US: https://sonarqube.us)
python review.py --url https://sonarqube.us --org <organisation-key> --customer "Acme"
```

Optional: `--developers 400` and `--repos 900` let the tool score adoption (1.2) and coverage (1.3);
`--sample 50` widens the per-project deep dive; `--ca-file server.pem` trusts a self-signed certificate or private CA
(certificate verification cannot be switched off).

Output lands in `out/<customer>/`:

| File | What it is |
|---|---|
| `report.html` | The dashboard. Open it in a browser. |
| `answers.toml` | Questions the API cannot answer. Fill these in with the team. |
| `answers.csv` | Every answer in question order, for pasting into a spreadsheet. |
| `data.json` | Raw collected data, so you can re-score without calling the customer's server again. |

## During and after the review

1. Open `out/<customer>/answers.toml`, set `answer = "Yes" | "Partial" | "No" | "N/A"` and add notes.
   You can also override any automated answer by adding a block for its ref.
2. Rebuild: `python review.py --customer "Acme" --offline`

## Tests

```
python -m unittest discover -s tests -v

# with coverage (7.10 or newer, only needed for development and CI)
pip install coverage
coverage run -m unittest discover -s tests
coverage report
```

## Changing the advice

All advice text is in `advice.md`, one `## <ref>` section per question. Edit it, then rebuild with `--offline`.

## How answers are produced

- **auto**: read directly from configuration.
- **heuristic**: inferred (thresholds are in `assess/checks.py`); confirm with the team.
- **manual**: from `answers.toml`.
- **pending**: not answered yet; excluded from the score, like N/A.

Scoring: Yes = 1, Partial = 0.5, No = 0, N/A excluded, reverse-scored questions inverted.
The level shown is the highest maturity gate passed in order (1.4 → 3, 1.7 → 4, 1.9 → 5), starting from 2.
This level rule is a simple default; change `summarise` in `assess/report.py` to use a different maturity model.

## API usage

The bottom of every dashboard lists each endpoint called, whether it is public, and which questions depend on it.
On Server the classification comes from the instance's own `api/webservices/list`. On Cloud it comes from the
documented endpoint list at https://api-docs.sonarsource.com (kept in `assess/client.py`); anything else is "undocumented".

Known gaps that need internal or undocumented endpoints:

- Reading who holds permissions (`api/permissions/users`, `api/permissions/groups`) on both Server and Cloud.
  Cloud documents `users/roles` on the v2 API but it answers "not available" on plans without roles management.
- Cloud CI name and automatic-analysis flag (`api/navigation/component`).
- Cloud DevOps binding and member sync (`api/organizations/search`).

The token needs Administer System (Server) or organisation admin (Cloud) to read permissions, users,
plugins and settings. With a lesser token those questions fall back to pending.
