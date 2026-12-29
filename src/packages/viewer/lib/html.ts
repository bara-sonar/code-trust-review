// dist/code-trust-review.html: one file, no network access (the policy below forbids it), nothing to install.
import { viewerBundle } from "../../bundler/bundle.ts";
import { CSS } from "../../render/style.ts";

const POLICY = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'";

export const viewerHtml = (): string => `<!doctype html>
<!-- Generated from src/ by "npm run bundle": do not edit. -->
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${POLICY}">
<title>Code Trust Review</title><style>${CSS}
#drop{border:2px dashed var(--line);text-align:center;padding:2rem}
.about label{display:block;margin:.5rem 0}</style></head><body><main>
<header><h1>Code Trust Review</h1><p class="lead">Open the file the collector wrote. It is read and scored in this browser; nothing is sent anywhere.</p></header>
<div class="card about"><label>Company name (optional) <input id="customer" maxlength="100"></label>
<label>Number of developers (optional) <input id="developers" inputmode="numeric"></label>
<label>Number of repositories in your DevOps platform (optional) <input id="repos" inputmode="numeric"></label></div>
<div class="card" id="drop"><p>Drop <b>code-trust-review-data.json</b> (or an app's data.json) here, or pick it:</p>
<input type="file" id="file" accept=".json,application/json"></div>
<p role="status" id="status"></p><button type="button" id="continue" hidden>Show the dashboard anyway</button>
<noscript><p>This page needs JavaScript.</p></noscript>
</main><script>${viewerBundle()}</script></body></html>
`;
