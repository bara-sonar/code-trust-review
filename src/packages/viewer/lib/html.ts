// dist/code-trust-review.html: one file, no network access (the policy below forbids it), nothing to install.
// The same file is the hosted page and the release asset.
import { createHash } from "node:crypto";

import { pageBundle, viewerBundle } from "../../bundler/bundle.ts";
import { DASHBOARD_SCRIPT, PRINT_HANDLER } from "../../render/inline.ts";
import { CSS } from "../../render/style.ts";

const REPOSITORY = "https://github.com/bara-sonar/code-trust-review";

const hash = (code: string) => `'sha256-${createHash("sha256").update(code).digest("base64")}'`;

/** Only these scripts run, and nothing is loaded or connected to. The dashboard is written into this same document,
 *  so its scripts are listed too. Styles stay 'unsafe-inline': the dashboard has style attributes. */
const policy = (scripts: string[]) => ["default-src 'none'", `script-src ${scripts.map(hash).join(" ")} 'unsafe-hashes' ${hash(PRINT_HANDLER)}`,
  "style-src 'unsafe-inline'", "img-src data:", "connect-src 'none'", "base-uri 'none'", "form-action 'none'"].join("; ");

const choice = (label: string, name: string, options: [string, string][]) =>
  `<div class="choice" role="group" aria-label="${label}">${options.map(([value, text]) =>
    `<button type="button" data-${name}="${value}" aria-pressed="false">${text}</button>`).join("")}</div>`;

export function viewerHtml(): string {
  const script = viewerBundle();
  return `<!doctype html>
<!-- Generated from src/ by "npm run bundle": do not edit. -->
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${policy([script, DASHBOARD_SCRIPT, pageBundle()])}">
<title>Code Trust Review</title><style>${CSS}
#drop{border:2px dashed var(--line);text-align:center;padding:2rem}
.about label,.field label{display:block;margin:.5rem 0}
.field input{display:block;width:100%;max-width:32rem;font:inherit;padding:6px 10px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink)}
.choice{display:flex;gap:8px;flex-wrap:wrap;margin:8px 0}
.block{margin:14px 0}.block .title{display:flex;gap:10px;justify-content:space-between;align-items:center;font-size:14px;font-weight:600}
pre{margin:6px 0;padding:10px 12px;border:1px solid var(--line);border-radius:8px;background:var(--bg);white-space:pre-wrap;overflow-wrap:anywhere}
pre code{background:none;padding:0}</style></head><body><main>
<header><h1>Code Trust Review</h1><p class="lead">See where your SonarQube setup stands on code trust. You run one command where your SonarQube can be reached, then open the file it writes here. The file is read and scored in this browser. This page cannot connect to anything, and it never asks for your token.</p></header>

<h2>1. Your SonarQube</h2>
<div class="card">${choice("Product", "product", [["server", "SonarQube Server"], ["cloud", "SonarQube Cloud"]])}
<div id="region" hidden>${choice("Region", "region", [["eu", "eu (sonarcloud.io)"], ["us", "us (sonarqube.us)"]])}</div></div>

<h2>2. Where it is</h2>
<div class="card field"><div id="server-field"><label>Address of your SonarQube <input id="address" autocomplete="off" spellcheck="false" placeholder="sonarqube.example.com"></label></div>
<div id="cloud-field" hidden><label>Your organization key <input id="org" autocomplete="off" spellcheck="false" placeholder="my-org"></label></div></div>

<h2>3. The computer you will run it on</h2>
<div class="card">${choice("Computer", "os", [["unix", "macOS or Linux"], ["windows", "Windows"]])}</div>

<h2>4. Run one command</h2>
<div class="card"><p>First create a <b>user token</b> with a short expiry under <b>My Account &gt; Security</b>, with an account that can administer <span id="what">your SonarQube</span>. Paste it only at the script's hidden prompt, and revoke it when you are done. <span id="token-page"></span></p>
<div id="commands" aria-live="polite"></div>
<p class="note">For your security team: <a href="${REPOSITORY}/blob/main/SECURITY.md" target="_blank" rel="noopener noreferrer">what is called, what is kept and how the token is handled</a>. For DevOps: <a href="${REPOSITORY}#for-devops-and-platform-engineers" target="_blank" rel="noopener noreferrer">proxies, certificates, pipelines and duration</a>. Scripts and checksums: <a href="${REPOSITORY}/releases/latest" target="_blank" rel="noopener noreferrer">latest release</a>.</p></div>

<h2>5. Open the result</h2>
<div class="card about"><label>Company name (optional) <input id="customer" maxlength="100"></label>
<label>Number of developers (optional) <input id="developers" inputmode="numeric"></label>
<label>Number of repositories in your DevOps platform (optional) <input id="repos" inputmode="numeric"></label></div>
<div class="card" id="drop"><p>Drop <b>code-trust-review-data.json</b> (or an app's data.json) here, or pick it:</p>
<input type="file" id="file" accept=".json,application/json"></div>
<p role="status" id="status"></p><button type="button" id="continue" hidden>Show the dashboard anyway</button>
<noscript><p>This page needs JavaScript.</p></noscript>
</main><script>${script}</script></body></html>
`;
}
