#!/usr/bin/env node
// Code Trust Review. Generated from src/ by "npm run bundle": do not edit.
import * as __crypto from "node:crypto";
import * as __fs from "node:fs";
import * as __http from "node:http";
import * as __https from "node:https";
import * as __tls from "node:tls";
import * as __path from "node:path";
import * as __url from "node:url";
import * as __os from "node:os";
import * as __child_process from "node:child_process";

const __node = process.versions.node;
if (Number(__node.split(".")[0]) < 20) {
  console.error("This tool needs Node 20 or newer; you have " + __node + ". Install Node 20+ from nodejs.org, then run: npx github:bara-sonar/code-trust-review");
  process.exit(1);
}

// ---- packages/client/lib/errors.ts
const __m0 = (() => {
// What a transport throws. Pure: the browser's copy of the transport uses these too.

/** connect: no connection (refused, unknown host, timed out connecting); tls: the handshake failed; cert: not trusted;
 *  timeout and read: after the connection was made. */
class TransportError extends Error {
  kind                                                 ;

  constructor(kind                        , message        ) {
    super(message);
    this.kind = kind;
    this.name = kind === "timeout" ? "TimeoutError" : kind === "read" ? "OSError" : "URLError";
  }
}

/** The CA file the person named cannot be used. */
class CaFileError extends Error {
           name = "CaFileError";
}
return { TransportError, CaFileError };
})();

// ---- packages/client/lib/transport.ts
const __m1 = (() => {
// The one place that touches the network: a GET over http(s), with the system's certificates and proxy variables.
const { X509Certificate } = __crypto;
const { readFileSync } = __fs;
const http = __http;
const https = __https;
                                     
const tls = __tls;

const { CaFileError, TransportError } = __m0;

                                                                                           
                                                                          
                                                                                                 
                                                                                    

const CERT = /CERT|SELF_SIGNED|UNABLE_TO_(VERIFY|GET)|HOSTNAME_MISMATCH|INVALID_CA|INVALID_PURPOSE|PATH_LENGTH/;

/** The certificates of a PEM file. */
function certificates(file        )           {
  try {
    const found = readFileSync(file, "utf8").match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? [];
    if (!found.length) throw new Error(`No PEM certificate in ${file}`);
    for (const pem of found) new X509Certificate(pem); // throws on a damaged certificate
    return found;
  } catch (e) {
    throw new CaFileError((e         ).message);
  }
}

/** The certificates to trust: Node's, the operating system's (where this Node can read them) and an extra PEM file.
 *  Verification itself is never switched off. */
function trusted(caFile                )                       {
  // absent before Node 22.15, whatever the type definitions say
  const get = (tls                                                                    ).getCACertificates;
  const extra = caFile ? certificates(caFile) : [];
  let system           = [];
  try {
    system = get ? get("system") : [];
  } catch (e) { // verification stays on, with fewer certificates trusted
    console.error(`The computer's certificates could not be read (${(e         ).message}); trusting the built-in ones.`);
  }
  if (!extra.length && !system.length) return undefined;
  return [...(get ? get("default") : tls.rootCertificates), ...system, ...extra];
}

/** The proxy for this URL from http_proxy / https_proxy / no_proxy, as urllib reads them. */
function proxyFor(url     )             {
  const env = (name        ) => process.env[name] ?? process.env[name.toUpperCase()];
  const proxy = env(`${url.protocol.slice(0, -1)}_proxy`);
  if (!proxy) return null;
  const excluded = (env("no_proxy") ?? "").split(",").map((h) => h.trim().replace(/^\./, "").toLowerCase()).filter(Boolean);
  const skip = excluded.some((h) => h === "*" || [url.hostname, url.host].some((x) => x === h || x.endsWith("." + h)));
  return skip ? null : new URL(proxy.includes("://") ? proxy : `http://${proxy}`);
}

const proxyAuth = (proxy     )                         => proxy.username
  ? { "Proxy-Authorization": "Basic " + Buffer.from(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`).toString("base64") }
  : {};

/** A TCP connection to host:port through an HTTP proxy (CONNECT). */
function tunnel(proxy     , url     , timeout        )                      {
  return new Promise((resolve, reject) => {
    const target = `${url.hostname}:${url.port || 443}`;
    const req = http.request({ host: proxy.hostname, port: proxy.port || 80, method: "CONNECT", path: target, agent: false,
      headers: { Host: target, ...proxyAuth(proxy) } });
    req.setTimeout(timeout, () => req.destroy(new Error("proxy timed out")));
    req.on("error", (e) => reject(new TransportError("connect", e.message)));
    req.on("connect", (res, socket) => {
      if (res.statusCode === 200) resolve(socket);
      else {
        socket.destroy();
        reject(new TransportError("connect", `Tunnel connection failed: ${res.statusCode}`));
      }
    });
    req.end();
  });
}

const nodeTransport            = async (address, { headers, timeout, ca }) => {
  const url = new URL(address);
  const secure = url.protocol === "https:";
  const proxy = proxyFor(url);
  const sent                         = { ...headers };
  const options                       = { headers: sent, agent: false, ca, rejectUnauthorized: true };
  if (proxy && secure) {
    const socket = await tunnel(proxy, url, timeout);
    const servername = /^[\d.]+$|:/.test(url.hostname) ? undefined : url.hostname;
    options.createConnection = () => tls.connect({ socket, host: url.hostname.replace(/^\[|\]$/g, ""), servername, ca, rejectUnauthorized: true });
  }
  if (proxy && !secure) { // plain http: ask the proxy for the whole address
    Object.assign(options, { protocol: "http:", host: proxy.hostname, port: proxy.port || 80, path: url.href });
    Object.assign(sent, { Host: url.host, ...proxyAuth(proxy) });
  }
  return new Promise((resolve, reject) => {
    let connected = false;
    const failed = (e                       ) => {
      if (e instanceof TransportError) return reject(e);
      const code = String(e.code ?? "");
      const kind = CERT.test(code) ? "cert" : connected ? "read" : /SSL|TLS|EPROTO/.test(code) ? "tls" : "connect";
      reject(new TransportError(kind, e.message));
    };
    const answered = (res                      ) => {
      const chunks           = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("error", failed);
      res.on("end", () => resolve({ status: res.statusCode , headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
    };
    const send = secure ? https : http;
    const req = proxy && !secure ? send.request(options, answered) : send.request(url, options, answered);
    req.on("socket", (socket) => socket.once(secure ? "secureConnect" : "connect", () => { connected = true; }));
    req.setTimeout(timeout, () => req.destroy(new TransportError(connected ? "timeout" : "connect", "timed out")));
    req.on("error", failed);
    req.end();
  });
};
return { CaFileError: __m0.CaFileError, TransportError: __m0.TransportError, trusted, nodeTransport };
})();

// ---- packages/client/transport.ts
const __m2 = (() => {

return { CaFileError: __m1.CaFileError, nodeTransport: __m1.nodeTransport, TransportError: __m1.TransportError };
})();

// ---- packages/compat/python.ts
const __m3 = (() => {
// Python behaviour the sheet port depends on: truthiness, rounding and text formatting.
// Pure: no node: imports, because the dashboard page bundles it too.

/** Python truthiness: an empty list or object is false. */
function truthy(value         )          {
  if (Array.isArray(value)) return value.length > 0;
  if (value !== null && typeof value === "object") return Object.keys(value).length > 0;
  return Boolean(value);
}

/** `a or b or c`: the first truthy value, else the last one. */
                                                         
                                                                                   
function or(...values           )          {
  return values.find(truthy) ?? values[values.length - 1];
}

/** `obj.get(key, fallback)`: the fallback applies only when the key is absent. */
                                                                                                         
                                                                                                                                          
function get(obj         , key             , fallback          = null)          {
  return obj && Object.prototype.hasOwnProperty.call(obj, key) ? (obj                                )[key] : fallback;
}

/** `f"{x:.{digits}f}"`: exact ties go to the even digit, unlike Number.toFixed. */
function fixed(x        , digits        )         {
  const [whole, fraction] = Math.abs(x).toFixed(100).split(".");
  const rest = fraction.slice(digits);
  let kept = BigInt(whole + fraction.slice(0, digits));
  const half = "5".padEnd(rest.length, "0");
  if (rest > half || (rest === half && kept % 2n === 1n)) kept += 1n;
  const text = kept.toString().padStart(digits + 1, "0");
  const sign = x < 0 ? "-" : "";
  return sign + (digits ? `${text.slice(0, -digits)}.${text.slice(-digits)}` : text);
}

/** `round(x)`: half to even. */
function round(x        )         {
  return Number(fixed(x, 0));
}

/** `f"{x:g}"` for the small numbers used here. */
function general(x        )         {
  return String(Number(x.toPrecision(6)));
}

/** `f"{n:,}"` */
function commas(n        )         {
  const text = String(n);
  const start = text.startsWith("-") ? 1 : 0;
  let end = start;
  while (end < text.length && text[end] >= "0" && text[end] <= "9") end++;
  let whole = text.slice(start, end);
  for (let at = whole.length - 3; at > 0; at -= 3) whole = `${whole.slice(0, at)},${whole.slice(at)}`;
  return text.slice(0, start) + whole + text.slice(end);
}

/** `s.rstrip(chars)`. A loop, because a regex such as /x+$/ backtracks badly on long runs. */
function rstrip(text        , chars        )         {
  let end = text.length;
  while (end > 0 && chars.includes(text[end - 1])) end--;
  return text.slice(0, end);
}

/** `s.strip(chars)` */
function strip(text        , chars        )         {
  let start = 0;
  while (start < text.length && chars.includes(text[start])) start++;
  return rstrip(text.slice(start), chars);
}

/** `repr(value)` */
function repr(value         )         {
  if (typeof value === "string") {
    const quote = value.includes("'") && !value.includes('"') ? '"' : "'";
    const body = value.replaceAll("\\", "\\\\").replaceAll("\n", "\\n").replaceAll("\r", "\\r").replaceAll("\t", "\\t");
    return quote + (quote === "'" ? body.replaceAll("'", "\\'") : body) + quote;
  }
  if (Array.isArray(value)) return `[${value.map(repr).join(", ")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.entries(value).map(([k, v]) => `${repr(k)}: ${repr(v)}`).join(", ")}}`;
  }
  return str(value);
}

/** `str(value)` */
function str(value         )         {
  if (value === null || value === undefined) return "None";
  if (typeof value === "boolean") return value ? "True" : "False";
  return typeof value === "object" ? repr(value) : String(value);
}

/** `html.escape(value)` */
function escapeHtml(value        )         {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#x27;");
}

function lines(text        )           {
  const out = text.split(/\r\n|\r|\n/);
  if (out[out.length - 1] === "") out.pop();
  return out;
}

function compare                           (a   , b   )         {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** `Counter`: counts in first-seen order. */
function count   (items     )                 {
  const out = new Map           ();
  for (const item of items) out.set(item, (out.get(item) ?? 0) + 1);
  return out;
}

/** `Counter.most_common()`: highest count first, ties in first-seen order. */
function mostCommon   (counter                )                {
  return [...counter].sort((a, b) => b[1] - a[1]);
}

/** sum() of floats as Python 3.12+ does it (Neumaier compensation): a plain loop can differ in the last digit. */
function sum(values          )         {
  let total = 0;
  let lost = 0;
  for (const value of values) {
    const next = total + value;
    lost += Math.abs(total) >= Math.abs(value) ? total - next + value : value - next + total;
    total = next;
  }
  return total + lost;
}
return { truthy, or, get, fixed, round, general, commas, rstrip, strip, repr, str, escapeHtml, lines, compare, count, mostCommon, sum };
})();

// ---- packages/client/lib/documented.ts
const __m4 = (() => {
// Read endpoints documented for SonarQube Cloud at https://api-docs.sonarsource.com (v1 and v2), checked 2026-12.
// Cloud's own api/webservices/list does not flag internal endpoints, so this list is the reference there.
const CLOUD_DOCUMENTED_V1 = new Set(`authentication/validate ce/activity ce/activity_status ce/component ce/task components/search components/show components/tree duplications/show favorites/search hotspots/search hotspots/show issues/authors issues/changelog issues/search issues/tags languages/list measures/component measures/component_tree measures/search_history metrics/domains metrics/search metrics/types notifications/list permissions/search_templates project_analyses/search project_badges/measure project_badges/quality_gate project_branches/list project_links/search project_pull_requests/list project_tags/search projects/search qualitygates/get_by_project qualitygates/list qualitygates/project_status qualitygates/search qualitygates/show qualityprofiles/changelog qualityprofiles/inheritance qualityprofiles/projects qualityprofiles/search rules/repositories rules/search rules/show rules/tags settings/list_definitions settings/values sources/raw sources/scm sources/show user_groups/search user_groups/users user_tokens/search users/groups webhooks/deliveries webhooks/list webservices/list`.split(" "));
const CLOUD_DOCUMENTED_V2 = new Set(["@users/users", "@users/groups", "@users/roles", "@organizations/organizations",
  "@projects/projects", "@github-configurations"]);
return { CLOUD_DOCUMENTED_V1, CLOUD_DOCUMENTED_V2 };
})();

// ---- packages/client/lib/client.ts
const __m5 = (() => {
// Tiny SonarQube Web API client that records every endpoint it touches.
const { compare, get, rstrip, truthy } = __m3;
const { CLOUD_DOCUMENTED_V1, CLOUD_DOCUMENTED_V2 } = __m4;
const { nodeTransport, TransportError, trusted } = __m1;

// Endpoints that need ?organization= on SonarQube Cloud.
const ORG_PREFIXES = ["api/projects/search", "api/components/search", "api/qualitygates/", "api/qualityprofiles/search",
  "api/permissions/", "api/user_groups/", "api/rules/search", "api/organizations/search_members",
  "api/webhooks/list", "api/issues/search", "api/navigation/organization", "api/project_tags/", "api/billing/"];
const REDIRECTS = [301, 302, 303, 307, 308];

/** Whether SonarQube Cloud wants ?organization= on this endpoint. */
const orgScoped = (path        ) => ORG_PREFIXES.some((p) => path.startsWith(p));

/** The run was stopped; no further requests are made. */
class Cancelled extends Error {
           name = "Cancelled";
}

                                                             
/** One item of a paged list, or the fields of an answer. */
                                           
                                                                        

/** scheme://netloc/path as written, without normalising what the person typed. */
function split(url        ) {
  const m = /^(?:([A-Za-z][A-Za-z0-9+.-]*):)?\/\/([^/?#]*)((?:\/[^?#]*)?)(\?[^#]*)?(#.*)?$/.exec(url);
  if (!m) return null;
  const [, scheme = "", netloc, path, query = "", fragment = ""] = m;
  const userinfo = netloc.slice(0, netloc.lastIndexOf("@") + 1);
  const address = netloc.slice(userinfo.length);
  const parts = /^\[([^\]]*)\](?::(.*))?$/.exec(address) ?? /^([^:\[\]]*)(?::(.*))?$/.exec(address);
  return parts && { scheme: scheme.toLowerCase(), netloc, path, userinfo, hostname: parts[1].toLowerCase(), port: parts[2] ?? "",
    query: query.slice(1), fragment: fragment.slice(1) };
}

function hostname(address        )                {
  return split(address.includes("://") ? address : "//" + address)?.hostname || null;
}

/** [scheme or null, address] for what a person typed: a bare host or host:port, or a full URL, with any context path.
 *  Throws a RangeError with a plain message. */
function parseAddress(typed        )                          {
  const text = rstrip(typed.trim(), "/");
  const explicit = text.includes("://");
  const parts = split(explicit ? text : "//" + text);
  if (!parts || !/^\d*$/.test(parts.port) || Number(parts.port) > 65535 || (explicit && !["http", "https"].includes(parts.scheme))
    || !parts.hostname || /\s/.test(text)) {
    throw new RangeError("Enter the server address, for example sonarqube.example.com (http:// or https:// is optional).");
  }
  if (parts.userinfo.length > 1 || parts.query || parts.fragment) {
    throw new RangeError("Enter only the address of the SonarQube home page: no user name, password, ? or #.");
  }
  return [explicit ? parts.scheme : null, text];
}

                                                                                                                                             

class Client {
  url        ;
  apiUrl        ;
  token               ;
  org               ;
  timeout        ; // seconds
  error                                            = null; // behind the latest failed call
  triedHttps = false; // set by connect() when it fell back to http
  cancelled = false;
  calls = new Map                                                                         ();
          catalog = new Map                 (); // path -> true if flagged internal by api/webservices/list
          ca                      ;
          transport           ;

  constructor(url        , token               , { org = null, caFile = null, timeout = 60, apiUrl = null, transport = nodeTransport }                = {}) {
    this.url = rstrip(url, "/");
    const parts = split(this.url);
    if (!parts || !["http", "https"].includes(parts.scheme) || !parts.netloc) {
      throw new RangeError(`URL must start with http:// or https://, got '${url}'`);
    }
    // SonarQube Cloud's newer API lives on api.<host>
    this.apiUrl = rstrip(apiUrl || `${parts.scheme}://api.${parts.netloc}${parts.path}`, "/");
    this.token = token;
    this.org = org;
    this.timeout = timeout;
    this.transport = transport;
    this.ca = trusted(caFile);
  }

          record(path        , outcome                 , refs        ) {
    let c = this.calls.get(path);
    if (!c) this.calls.set(path, (c = { ok: 0, fail: {}, refs: new Set() }));
    if (outcome === 200) c.ok += 1;
    else c.fail[String(outcome)] = (c.fail[String(outcome)] ?? 0) + 1;
    for (const ref of refs.split(",")) if (ref) c.refs.add(ref);
  }

  /** The response, following redirects on the same origin only: the token never travels to another one. */
          async request(address        ) {
    const headers                         = { Accept: "application/json" };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    let url = address;
    for (let hop = 0; ; hop++) {
      const r = await this.transport(url, { headers, timeout: this.timeout * 1000, ca: this.ca });
      if (!REDIRECTS.includes(r.status) || !r.headers.location || hop >= 10) return r;
      let next     ;
      try {
        next = new URL(r.headers.location, url);
      } catch {
        return r; // reported as the redirect it is
      }
      if (next.origin !== new URL(url).origin) return r;
      url = next.href;
    }
  }

  /** GET and decode JSON. Returns null on any error (the error is recorded, never thrown; Cancelled excepted). */
  async get          (path        , refs = "", params         = {})                    {
    if (this.cancelled) throw new Cancelled();
    const query = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined) query.append(k, String(v));
    if (this.org && orgScoped(path) && !query.has("organization")) query.append("organization", this.org);
    let full = path.startsWith("@") ? `${this.apiUrl}/${path.slice(1)}` : `${this.url}/${path}`;
    if (query.size) full += `?${query}`;
    try {
      const r = await this.request(full);
      if (r.status < 200 || r.status >= 300) {
        this.error = { status: r.status, headers: r.headers };
        this.record(path, r.status, refs);
        return null;
      }
      this.record(path, 200, refs);
      try {
        return JSON.parse(r.body)     ; // the edge: callers name the shape and read it defensively
      } catch {
        return { _text: r.body }     ;
      }
    } catch (e) { // network, TLS, timeout
      this.error = e         ;
      this.record(path, (e         ).name, refs);
      return null;
    }
  }

  /** All pages of a classic (p/ps) endpoint. null when the first page fails. */
  async paged          (path        , key        , refs = "", options         = {})                      {
    const { ps = 500, cap = 20000, ...params } = options;
    const out      = [];
    let p = 1;
    while (out.length < Number(cap)) {
      const d = await this.get(path, refs, { p, ps, ...params });
      if (!d || !(key in d)) {
        if (p === 1) return null;
        break;
      }
      const items = d[key]       ;
      out.push(...items);
      const paging = (truthy(d.paging) ? d.paging : d)                      ;
      if (out.length >= Number(get(paging, "total", out.length)) || !items.length) break;
      p++;
    }
    return out;
  }

  /** All pages of a v2 (pageIndex/pageSize) endpoint. null when the first page fails. */
  async pagedV2          (path        , key        , refs = "", params         = {})                      {
    const out      = [];
    for (let p = 1; ; p++) {
      const d = await this.get(path, refs, { pageIndex: p, pageSize: path.startsWith("@") ? 100 : 500, ...params });
      if (!d || !(key in d)) {
        if (p === 1) return null;
        break;
      }
      const items = d[key]       ;
      out.push(...items);
      if (out.length >= ((d.page                                  )?.total ?? 0) || !items.length) break;
    }
    return out;
  }

  async loadCatalog() {
    if (this.org) return;
                                                                                                         
    const d = await this.get         ("api/webservices/list", "", { include_internals: "true" });
    for (const ws of d?.webServices ?? []) for (const a of ws.actions ?? []) this.catalog.set(`${ws.path}/${a.key}`, Boolean(a.internal));
  }

  classify(path        )         {
    if (path.startsWith("api/v2/")) return "v2";
    if (path.startsWith("@")) return CLOUD_DOCUMENTED_V2.has(path) ? "public (v2)" : "undocumented";
    if (this.org) return CLOUD_DOCUMENTED_V1.has(path.slice(4)) ? "public" : "undocumented";
    if (this.catalog.has(path)) return this.catalog.get(path) ? "internal" : "public";
    return "unlisted";
  }

  usage() {
    const numbers = (ref        ) => ref.split(".").map((x) => (/^\d+$/.test(x) ? Number(x) : 0));
    const byRef = (a        , b        ) => {
      const x = numbers(a);
      const y = numbers(b);
      for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] - y[i];
      return x.length - y.length;
    };
    return [...this.calls].sort(([a], [b]) => compare(a, b)).map(([path, c]) =>
      ({ path, kind: this.classify(path), ok: c.ok, fail: c.fail, refs: [...c.refs].sort(byRef) }));
  }
}

/** A connection never made, or a TLS handshake that failed; an untrusted certificate is not one. */
const noConnection = (error         ) => error instanceof TransportError && (error.kind === "connect" || error.kind === "tls");

/** [client, answer of api/authentication/validate; null on failure, see client.error].
 *
 *  An explicit scheme is used as given. Without one, https is tried first and, only when no connection can be made,
 *  http on the same host. A certificate that is not trusted never leads to http, and SonarQube Cloud is https only. */
async function connect(typed        , token        , options                = {})                                 {
  const [scheme, address] = parseAddress(typed);
  const client = new Client(scheme ? address : "https://" + address, token, options);
  const answer = await client.get("api/authentication/validate");
  if (scheme || options.org || answer !== null || !noConnection(client.error)) return [client, answer];
  const plain = "http://" + address;
  const without = { ...options, org: null };
  // Ask without the token first: an http port that only redirects must not receive it unencrypted.
  const probe = new Client(plain, null, without);
  const status = () => (probe.error                    )?.status ?? 0;
  const refused = (await probe.get("api/authentication/validate")) === null && (noConnection(probe.error) || (status() >= 300 && status() < 400));
  const next = refused ? probe : new Client(plain, token, without);
  next.triedHttps = true;
  return [next, refused ? null : await next.get("api/authentication/validate")];
}

/** The message when neither https nor http answered, else null. */
function unreachable(client        )                {
  if (!(client.triedHttps && noConnection(client.error))) return null;
  const where = client.url.slice(client.url.indexOf("://") + 3);
  return `Could not reach ${where} over https or http. Check the address, and that this computer can open it (VPN, proxy).`;
}
return { orgScoped, Cancelled, hostname, parseAddress, Client, noConnection, connect, unreachable };
})();

// ---- packages/client/client.ts
const __m6 = (() => {

return { Cancelled: __m5.Cancelled, Client: __m5.Client, connect: __m5.connect, hostname: __m5.hostname, noConnection: __m5.noConnection, orgScoped: __m5.orgScoped, parseAddress: __m5.parseAddress, unreachable: __m5.unreachable };
})();

// ---- packages/compat/time.ts
const __m7 = (() => {
// SonarQube timestamps, parsed as Python's strptime("%Y-%m-%dT%H:%M:%S%z") does. Pure.
const SHAPE = /^(\d{4})-(\d{1,2})-(\d{1,2})[Tt](\d{1,2}):(\d{1,2}):(\d{1,2})(Z|([+-])(\d\d):?(\d\d)(?::?\d\d(?:\.\d+)?)?)$/;

                                                

function parseTime(text         )              {
  const m = typeof text === "string" ? SHAPE.exec(text) : null;
  if (!m) return null;
  const [year, month, day, hour, minute, second] = m.slice(1, 7).map(Number);
  const utc = new Date(Date.UTC(2000, month - 1, day, hour, minute, second));
  utc.setUTCFullYear(year, month - 1, day);
  if (utc.getUTCMonth() !== month - 1 || utc.getUTCDate() !== day || hour > 23 || minute > 59 || second > 59) return null;
  const offset = m[7] === "Z" ? 0 : (m[8] === "-" ? -1 : 1) * (Number(m[9]) * 60 + Number(m[10])) * 60000;
  return { ms: utc.getTime() - offset, date: `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}` };
}

                                                                 
                                                                            
function daysAgo(text         , now      , fallback                = null)                {
  const then = text ? parseTime(text) : null;
  return then ? Math.floor((now.ms - then.ms) / 86400000) : fallback;
}

/** When the data was collected, so re-scoring old data gives the same ages. */
function collectionTime(text         )       {
  const parsed = parseTime(text);
  if (parsed) return parsed;
  const now = new Date();
  return { ms: now.getTime(), date: now.toISOString().slice(0, 10) };
}
return { parseTime, daysAgo, collectionTime };
})();

// ---- packages/plan/lib/steps.ts
const __m8 = (() => {
// Everything the collector asks SonarQube, as data. The TypeScript executor (collect) and the generated
// collector scripts (collectors) both take their requests from here. Pure.
//
// The executor uses id, path, refs, params and page, and decides in code what to call. The scripts cannot
// decide, so each step also says how they make at least the same calls: collect a bit extra, and leave the
// choice to the executor when it reads their responses.

/** classic: p/ps. v2: pageIndex/pageSize. key: the list in the answer. cap: most items read ({take}: the sample). */
                                                                                                  

/** Scripts: one call per value ({item}) found in the answers of an earlier step. */
                    
                                                                  
                                                             
                                          
                                                                            
                                                                  
                                            
  

/** Scripts: replace an answer by one of two small ones, so that nothing else of it is kept. */
                                                              

                    
             
                                                  
                                                  
                                                     
                            
                                                                                                       
                
                                                
              
                                                                                           
              
  

/** Scripts: a value taken once, after a step: the first of the keys that step's answers hold. With namedLike, all
 *  values named like the "key" of an object of another step that matches, sorted and comma-joined. */
                                                                                                               

/** Scripts: which projects get the per-project steps. All listed ones when few, else the newest by server-side sort. */
                                                                         

const SAMPLE = 30;

const SETTING_KEYS = ["sonar.forceAuthentication", "sonar.exclusions", "sonar.global.exclusions", "sonar.test.exclusions",
  "sonar.coverage.exclusions", "sonar.cpd.exclusions", "sonar.inclusions", "sonar.issue.ignore.multicriteria",
  "sonar.scim.enabled", "provisioning.github.enabled", "provisioning.gitlab.enabled",
  "sonar.auth.github.enabled", "sonar.auth.gitlab.enabled", "sonar.auth.saml.enabled",
  "sonar.auth.bitbucket.enabled", "sonar.qualitygate.ignoreSmallChanges", "sonar.ai.suggestions.enabled"].join(",");
const PROJECT_SETTING_KEYS = "sonar.exclusions,sonar.coverage.exclusions,sonar.cpd.exclusions,sonar.inclusions";
const METRIC_KEYS = "ncloc,ncloc_language_distribution,alert_status,new_lines";

const classic = (key        , ps = 500, cap                = 20000)         => ({ style: "classic", key, ps, cap });
const v2 = (key        , ps = 500)         => ({ style: "v2", key, ps, cap: 20000 });
const PROJECT_LISTS = ["projects", "projects-listed"];
const perProject = (id        , path        , refs        , why        , rest               )       => ({ id, path, refs, why, scope: "project", ...rest });

const INSTANCE         = [
  { id: "validate", path: "api/authentication/validate", refs: "", why: "checks the address and that the token works" },
  { id: "catalog", path: "api/webservices/list", refs: "", why: "tells which endpoints of your version are public or internal", only: "server", params: { include_internals: "true" } },

  // Server
  { id: "status", path: "api/system/status", refs: "1.1", why: "server version", only: "server" },
  { id: "upgrades", path: "api/system/upgrades", refs: "1.1", why: "whether a newer version is available", only: "server" },
  { id: "sysinfo", path: "api/system/info", refs: "1.1,1.5,2.1,2.5", why: "edition, authentication, high availability and other instance facts", only: "server" },
  { id: "plugins", path: "api/plugins/installed", refs: "2.7,2.8,2.9,1.12", why: "installed third-party plugins", only: "server" },
  { id: "alm", path: "api/alm_settings/list_definitions", refs: "1.5", why: "which DevOps platforms are configured", only: "server" },
  { id: "bindings", path: "api/v2/dop-translation/project-bindings", refs: "1.5", why: "which projects are bound to a repository", only: "server", page: v2("projectBindings") },
  { id: "github-configurations", path: "api/v2/dop-translation/github-configurations", refs: "2.5", why: "GitHub user provisioning", only: "server" },
  { id: "gitlab-configurations", path: "api/v2/dop-translation/gitlab-configurations", refs: "2.5", why: "GitLab user provisioning", only: "server" },
  { id: "license", path: "api/editions/show_license", refs: "license", why: "licensed and used lines of code", only: "server" },
  { id: "features", path: "api/features/list", refs: "8.1", why: "which paid features are available", only: "server" },
  { id: "users-v2", path: "api/v2/users-management/users", refs: "1.2,1.10,2.5", why: "number of users, inactive accounts, provisioned accounts", only: "server", page: v2("users") },
  { id: "users-v1", path: "api/users/search", refs: "1.2,1.10,2.5", why: "the same, on versions without the v2 call", only: "server", page: classic("users"), unless: "users-v2" },

  // Cloud: documented v2 API first; the DevOps binding is only exposed by the undocumented v1 call.
  { id: "organization", path: "api/organizations/search", refs: "1.5,2.5", why: "organization and its DevOps platform binding", only: "cloud", params: { organizations: "{org}", member: "true" } },
  { id: "orgs", path: "@organizations/organizations", refs: "1.2", why: "organization id, which the next calls need", only: "cloud", params: { organizationKey: "{org}" } },
  { id: "users-cloud", path: "@users/users", refs: "1.2", why: "number of users", only: "cloud", params: { organizationIds: "{orgId}" }, page: v2("users", 100) },
  { id: "members", path: "api/organizations/search_members", refs: "1.2", why: "number of members, when the v2 call is not available", only: "cloud", page: classic("users"), unless: "users-cloud" },
  { id: "groups-cloud", path: "@users/groups", refs: "1.9,2.2,2.3", why: "groups", only: "cloud", params: { organizationIds: "{orgId}" }, page: v2("groups", 100) },
  { id: "roles", path: "@users/roles", refs: "1.9,2.2,2.3,3.8,5.7", why: "which groups hold which organization roles", only: "cloud",
    params: { resourceType: "organization", resourceId: "{orgId}", principalType: "group", principalIds: "{item}" },
    each: { from: ["groups-cloud"], pick: "id", join: 0 } },
  { id: "sca", path: "@sca/feature-enabled", refs: "8.1", why: "whether dependency analysis is enabled", only: "cloud", params: { organization: "{org}" } },

  // Configuration
  { id: "settings", path: "api/settings/values", refs: "2.1,2.5,misc", why: "a fixed list of global settings (authentication, exclusions, provisioning, AI CodeFix)", params: { keys: SETTING_KEYS } },
  { id: "webhooks", path: "api/webhooks/list", refs: "1.8,1.11,6.3", why: "whether results are pushed to other tools" },
  { id: "notifications", path: "api/notifications/list", refs: "1.8", why: "which notifications are set up" },
  { id: "rule-repositories", path: "api/rules/repositories", refs: "1.12,2.9", why: "which rule repositories exist, to recognise third-party plugins" },
  { id: "external-issues", path: "api/issues/search", refs: "1.12", why: "whether other analyzers' findings are imported (a count per rule; the answer also holds one issue)", params: { ps: "1", facets: "rules" } },

  // Permissions
  { id: "groups", path: "api/user_groups/search", refs: "1.9,2.3,2.5", why: "groups and their sizes", page: classic("groups") },
  { id: "permission-groups", path: "api/permissions/groups", refs: "1.9,2.2,2.3,3.8", why: "permissions held by groups", page: classic("groups", 100) },
  { id: "permission-users", path: "api/permissions/users", refs: "1.9,2.2,2.3,3.8", why: "permissions held by users", page: classic("users", 100) },
  { id: "templates", path: "api/permissions/search_templates", refs: "2.4", why: "permission templates" },

  // Projects. A non-admin token falls back to the internal endpoint the Projects page uses.
  { id: "projects", path: "api/projects/search", refs: "1.3,2.6,5.1,5.2", why: "the list of projects", page: classic("components") },
  { id: "projects-listed", path: "api/components/search_projects", refs: "1.3,2.6,5.1,5.2", why: "the list of projects, for a token that may not use the call above", params: { f: "analysisDate" },
    page: classic("components"), unless: "projects" },
  // One public call per project; big instances use the internal batch endpoint.
  { id: "measures", path: "api/measures/component", refs: "1.13,3.5,5.3,5.4", why: "lines of code, languages and Quality Gate state of each project", params: { component: "{item}", metricKeys: METRIC_KEYS },
    each: { from: PROJECT_LISTS, pick: "key", atMost: 300 } },
  { id: "measures-batch", path: "api/measures/search", refs: "1.13,3.5,5.3,5.4", why: "the same in batches, above 300 projects", params: { projectKeys: "{item}", metricKeys: METRIC_KEYS },
    each: { from: PROJECT_LISTS, pick: "key", over: 300, join: 100 } },

  // Quality gates and profiles
  { id: "gates", path: "api/qualitygates/list", refs: "3.1,3.2,3.6", why: "Quality Gates" },
  { id: "gate", path: "api/qualitygates/show", refs: "3.2,3.3,3.4", why: "the conditions of each Quality Gate", params: { name: "{item}" }, each: { from: ["gates"], pick: "name" } },
  { id: "gate-projects", path: "api/qualitygates/search", refs: "3.5,3.7,5.8", why: "which projects use each Quality Gate", params: { gateName: "{item}", selected: "selected" },
    page: classic("results"), each: { from: ["gates"], pick: "name" } },
  { id: "gate-users", path: "api/qualitygates/search_users", refs: "3.8", why: "users who may edit each Quality Gate", params: { gateName: "{item}", selected: "selected" },
    each: { from: ["gates"], pick: "name" } },
  { id: "gate-groups", path: "api/qualitygates/search_groups", refs: "3.8", why: "groups who may edit each Quality Gate", params: { gateName: "{item}", selected: "selected" },
    each: { from: ["gates"], pick: "name" } },
  { id: "profiles", path: "api/qualityprofiles/search", refs: "4.1,4.2,4.3", why: "Quality Profiles" },
  { id: "profile-rules", path: "api/rules/search", refs: "4.1", why: "which rules are active in each profile", params: { qprofile: "{item}", activation: "true", f: "name" },
    page: classic("rules", 500, 10000), each: { from: ["profiles"], pick: "key" } },

  // Server extras
  { id: "plugin-updates", path: "api/plugins/updates", refs: "2.8", why: "whether installed plugins have updates", only: "server" },
  { id: "plugin-rules", path: "api/rules/search", refs: "2.9", why: "whether third-party plugin rules are active", only: "server",
    params: { qprofile: "{item}", activation: "true", repositories: "{repositories}", ps: "1", facets: "repositories" },
    each: { from: ["profiles"], pick: "key" } },
  // Token names are not kept: only whether one was made by SonarQube for IDE.
  // keep and namedLike patterns are matched against the raw JSON, not parsed values: a string can hold \" and
  // \uXXXX (SonarQube writes = < > & ' that way).
  { id: "user-tokens", path: "api/user_tokens/search", refs: "1.10", why: "whether a user has a SonarQube for IDE token (only that yes or no is kept, no token values exist in the answer)", only: "server", params: { login: "{item}" },
    each: { from: ["users-v2", "users-v1"], pick: "login", limit: 1000 },
    keep: { match: '"name" *: *"([^"\\\\]|\\\\.)*(sonar ?lint|for ide|connected)', yes: '{"userTokens":[{"name":"SonarQube for IDE"}]}', no: '{"userTokens":[]}' } },

  // Portfolios and applications
  { id: "views", path: "api/components/search", refs: "6.1,6.2", why: "portfolios and applications", only: "server", params: { qualifiers: "VW,APP" }, page: classic("components") },
  { id: "view", path: "api/views/show", refs: "6.2", why: "what each portfolio holds", only: "server", params: { key: "{item}" }, each: { from: ["views"], pick: "key" } },
  { id: "view-refreshed", path: "api/components/show", refs: "1.11,6.4", why: "when a portfolio was last recalculated", only: "server", params: { component: "{item}" },
    each: { from: ["views"], pick: "key", limit: 25 } },
  { id: "new-code", path: "api/new_code_periods/show", refs: "5.4", why: "the New Code definition", only: "server" },
  { id: "activity", path: "api/ce/activity", refs: "5.3,misc", why: "recent analyses and their duration", only: "server", params: { ps: "500", status: "SUCCESS,FAILED", type: "REPORT" } },

  // Scripts only: which projects they look at closely. The executor never asks it.
  { id: "newest", path: "api/components/search_projects", refs: "", why: "which projects were analyzed most recently (scripts only)", params: { s: "analysisDate", asc: "false", f: "analysisDate" },
    page: classic("components", 500, "{take}") },
];

const PER_PROJECT         = [
  perProject("branches", "api/project_branches/list", "5.5", "branch analysis of a sampled project", { params: { project: "{project}" } }),
  perProject("pull-requests", "api/project_pull_requests/list", "1.6", "pull request analysis", { params: { project: "{project}" } }),
  perProject("analyses", "api/project_analyses/search", "1.4,5.4,5.6", "how often it is analyzed", { params: { project: "{project}", ps: "100" } }),
  perProject("project-webhooks", "api/webhooks/list", "1.8,6.3", "its webhooks", { params: { project: "{project}" } }),
  perProject("gate-status", "api/qualitygates/project_status", "3.5", "its Quality Gate result", { params: { projectKey: "{project}" } }),
  perProject("project-settings", "api/settings/values", "misc", "its analysis exclusions", { params: { component: "{project}", keys: PROJECT_SETTING_KEYS } }),
  perProject("project-users", "api/permissions/users", "5.7", "users given permissions on it directly", { params: { projectKey: "{project}" }, page: classic("users", 100) }),
  perProject("project-groups", "api/permissions/groups", "5.7", "groups given permissions on it", { params: { projectKey: "{project}" }, page: classic("groups", 100) }),
  // SonarQube Cloud keeps the New Code definition in settings, and knows whether a project is analysed automatically.
  perProject("leak-period", "api/settings/values", "5.4", "its New Code definition",
    { only: "cloud", params: { component: "{project}", keys: "sonar.leak.period,sonar.leak.period.type" } }),
  perProject("navigation", "api/navigation/component", "1.4", "the CI it is analyzed from, and automatic analysis", { only: "cloud", params: { component: "{project}" } }),
  perProject("project-new-code", "api/new_code_periods/show", "5.4", "its New Code definition", { only: "server", params: { project: "{project}" } }),
  perProject("tasks", "api/ce/activity", "1.7,5.3", "its recent background tasks", { params: { component: "{project}", ps: "20", type: "REPORT" } }),
  // The scanner context can hold environment details: only the one flag read from it is kept.
  // The pattern reads the raw JSON, where SonarQube writes "=" as \u003d.
  perProject("task", "api/ce/task", "1.7", "whether the scanner waits for the Quality Gate (only that yes or no is kept)", { params: { id: "{item}", additionalFields: "scannerContext" }, each: { from: ["tasks"], pick: "id" },
    keep: { match: "sonar\\.qualitygate\\.wait(=|\\\\u003d)true", yes: '{"task":{"scannerContext":"sonar.qualitygate.wait=true"}}', no: '{"task":{}}' } }),
];

const PLAN                  = [...INSTANCE, ...PER_PROJECT];

const VARS                 = [
  { name: "orgId", after: "orgs", pick: ["uuidV4", "id"] }, // v2 calls take the UUID
  // the rule repositories of third-party plugins; none: no call
  { name: "repositories", after: "rule-repositories", pick: ["key"], namedLike: { step: "plugins", match: '"type" *: *"EXTERNAL"' } },
];

const DEEP_DIVE           = { all: PROJECT_LISTS, newest: "newest", margin: 10 };

const byId = new Map(PLAN.map((s) => [s.id, s]));

function step(id        )       {
  const found = byId.get(id);
  if (!found) throw new Error(`no step ${id} in the collection plan`);
  return found;
}
return { SAMPLE, PLAN, VARS, DEEP_DIVE, step };
})();

// ---- packages/plan/plan.ts
const __m9 = (() => {

return { DEEP_DIVE: __m8.DEEP_DIVE, PLAN: __m8.PLAN, SAMPLE: __m8.SAMPLE, step: __m8.step, VARS: __m8.VARS };
})();

// ---- packages/collect/lib/collect.ts
const __m10 = (() => {
// Pull everything the review needs from a SonarQube Server or Cloud instance into one object.
// The object is data.json: every key is present, null meaning "could not be read".
                                                           
const { compare, get, or, truthy } = __m3;
const { collectionTime, daysAgo } = __m7;
                                                                                                                 
const { SAMPLE, step } = __m9;

                                                                                                              
                                                                   
                                                                                                               
                                                      

const IDE_TOKEN = /sonar\s?lint|for ide|connected/i;
const LEAK_TYPES                         = { previous_version: "PREVIOUS_VERSION", days: "NUMBER_OF_DAYS", date: "SPECIFIC_DATE", version: "SPECIFIC_VERSION" };

const list =    (value                        )      => (or(value, []) ?? [])       ;
const settingValue = (s         )          => get(s, "value", get(s, "values", get(s, "fieldValues")));
const lastSeen = (u      ) => or(get(u, "sonarQubeLastConnectionDate"), get(u, "lastConnectionDate"));
const sorted = (items                  ) => [...new Set(items)].sort(compare);

/** Run fn over the items, at most `limit` at a time; results keep the order of the items and are handed over in it. */
async function parallel      (limit        , items     , fn                         , each                      )               {
  const results      = new Array(items.length);
  const done            = [];
  let next = 0;
  let handed = 0;
  let failed = false;
  const worker = async () => {
    while (next < items.length && !failed) {
      const i = next++;
      try {
        results[i] = await fn(items[i]);
      } catch (e) {
        failed = true;
        throw e;
      }
      done[i] = true;
      for (; done[handed]; handed++) each?.(results[handed]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** A plugin usually ships one rule repository named like itself. */
function related(pluginKey        , repoKey        )          {
  const a = pluginKey.toLowerCase();
  const b = repoKey.toLowerCase();
  return a === b || (a.length >= 4 && (b.startsWith(a) || a.startsWith(b)));
}

/** Keys of installed plugins the update centre offers a newer version for (null when unreadable). */
async function pluginUpdates(c        ) {
  const r = await ask                                                      (c, "plugin-updates");
  return r === null ? null : (r.plugins ?? []).filter((p) => truthy(p.updates)).map((p) => p.key);
}

/** Active rule count per third-party plugin across the profiles in use; null for a plugin means no rule repository
 *  matched it. Returns null when nothing could be read. */
async function pluginRules(c        , plugins                             , repos                                      , profiles           ) {
  const external = list(plugins).filter((p) => p.type === "EXTERNAL");
  if (!external.length || !repos) return null;
  const match = external.map((p)                     => {
    const key = or(p.key, p.name);
    return [key, repos.filter((r) => related(key, r.key)).map((r) => r.key)];
  });
  const wanted = sorted(match.flatMap(([, rs]) => rs));
  if (!wanted.length) return Object.fromEntries(match.map(([k]) => [k, null]));
  const counts = new Map                ();
  let read = false;
  for (const p of profiles.filter((x) => x.isDefault || truthy(x.projectCount)).slice(0, 40)) {
    const r = await ask                                        (c, "plugin-rules", { item: p.key, repositories: wanted.join(",") });
    if (r === null) continue;
    read = true;
    for (const f of r.facets ?? []) {
      if (f.property === "repositories") for (const v of f.values ?? []) counts.set(v.val, (counts.get(v.val) ?? 0) + v.count);
    }
  }
  return read ? Object.fromEntries(match.map(([k, rs]) => [k, rs.length ? rs.reduce((n, r) => n + (counts.get(r) ?? 0), 0) : null])) : null;
}

/** How many recently active users hold a token created by SonarQube for IDE (a Connected Mode proxy). */
async function ideTokens(c        , users                           , now      ) {
  const logins = list(users).filter((u) => truthy(u.login) && (!truthy(lastSeen(u)) || daysAgo(lastSeen(u), now, 9999) <= 90))
    .map((u) => u.login ).slice(0, 150);
  if (!logins.length) return null;
  const tokens = async (login        ) => {
    const r = await ask                                      (c, "user-tokens", { item: login });
    return r === null ? null : (r.userTokens ?? []).some((t) => IDE_TOKEN.test(t.name ?? ""));
  };
  const found = (await parallel(6, logins, tokens)).filter((x) => x !== null);
  return found.length ? { checked: found.length, ide: found.filter(Boolean).length } : null;
}

                                                                                                        
                                                                                
                         

                                                           
                                                           
/** What the plan's placeholders stand for in one request. */
                                                      

/** The path and parameters of one step of the plan. */
function request(id        , fill      ) {
  const s = step(id);
  const params = Object.fromEntries(Object.entries(s.params ?? {}).map(([key, value]) =>
    [key, value.replace(/\{(\w+)\}/g, (_all, name) => fill[name] ?? "")]));
  return { ...s, params };
}

/** The answer of one step. */
function ask          (c        , id        , fill       = {}) {
  const { path, refs, params } = request(id, { org: c.org, ...fill });
  return c.get   (path, refs, params);
}

/** All pages of one step. null when the first page fails. */
function pages          (c        , id        , fill       = {}) {
  const { path, refs, params, page } = request(id, { org: c.org, ...fill });
  const { style, key, ps, cap } = page ;
  return style === "v2" ? c.pagedV2   (path, key, refs, { pageSize: ps, ...params }) : c.paged   (path, key, refs, { ps, cap: cap          , ...params });
}

/** d.get(key) of a step's answer: null when the call failed or the key is absent. */
const field = async    (c        , id        , key        , fill       = {})                    =>
  ((await ask(c, id, fill))?.[key] ?? null)            ;

async function serverInstance(c        , d            ) {
  d.status = await ask                                   (c, "status");
  d.upgrades = await ask                                     (c, "upgrades");
  d.sysinfo = await ask                                    (c, "sysinfo");
  d.plugins = await field(c, "plugins", "plugins");
  d.alm = await ask(c, "alm");
  d.bindings = await pages(c, "bindings");
  d.github_cfg = await field(c, "github-configurations", "githubConfigurations");
  d.gitlab_cfg = await field(c, "gitlab-configurations", "gitlabConfigurations");
  d.license = await ask                                    (c, "license");
  d.features = await ask(c, "features");
  let users = await pages      (c, "users-v2");
  if (!truthy(users)) users = await pages      (c, "users-v1");
  d.users = users;
}

async function cloudInstance(c        , d            ) {
  d.organization = await ask                                         (c, "organization");
  const orgs = await ask                                    (c, "orgs");
  const found                                   = or(orgs, [{}])[0];
  const org = { ...found, id: or(found.uuidV4, found.id) ?? null }; // v2 calls take the UUID
  d.org_v2 = truthy(orgs) ? org : null;
  d.users = await cloudUsers(c, org.id);
  if (truthy(org.id)) await cloudRoles(c, d, org.id );
  const sca = await ask                       (c, "sca");
  d.features = scaFeatures(sca);
}

async function cloudUsers(c        , orgId               ) {
  const users = truthy(orgId) ? await pages      (c, "users-cloud", { orgId }) : null;
  for (const u of list(users)) {
    const last = u.lastConnectionDate;
    u.sonarQubeLastConnectionDate = last ? last.slice(0, 19) + "+0000" : null;
  }
  return truthy(users) ? users : pages      (c, "members");
}

/** Documented, but only enabled on some plans; recorded so the report shows whether it worked. */
async function cloudRoles(c        , d            , orgId        ) {
  const groups = await pages(c, "groups-cloud", { orgId });
  d.roles_v2 = truthy(groups) ? await ask(c, "roles", { orgId, item: groups .map((g) => g.id).join(",") }) : null;
}

function scaFeatures(sca                              ) {
  if (truthy(sca?.enabled)) return ["sca"];
  return truthy(sca) ? [] : null;
}

async function configuration(c        , d            ) {
  const values = await ask                          (c, "settings");
  d.settings = values === null ? null : Object.fromEntries((values.settings ?? []).map((s) => [s.key, settingValue(s)]));
  d.webhooks = await field(c, "webhooks", "webhooks");
  d.notifications = await field(c, "notifications", "notifications");
  d.rule_repos = await field(c, "rule-repositories", "repositories");
  d.external_issues = await externalIssues(c);
}

/** The external_* rule repositories are built in everywhere; only issues actually imported from them show a tool feeding Sonar. */
async function externalIssues(c        ) {
  const issues = await ask                                        (c, "external-issues");
  const facet = (issues?.facets ?? []).find((f) => f.property === "rules");
  if (!facet) return null;
  const repoOf = (v                 ) => v.val.split(":")[0];
  const external = sorted(facet.values .map(repoOf).filter((r) => r.startsWith("external_")));
  return Object.fromEntries(external.map((repo) => [repo, facet.values .filter((v) => repoOf(v) === repo).reduce((n, v) => n + v.count, 0)]));
}

async function permissions(c        , d            ) {
  d.groups = await pages(c, "groups");
  d.perm_groups = await pages(c, "permission-groups");
  d.perm_users = await pages(c, "permission-users");
  d.templates = await ask                                      (c, "templates");
}

/** null = could not be listed. */
async function listProjects(c        ) {
  const found = await pages         (c, "projects");
  if (truthy(found)) return found;
  const fallback = await pages         (c, "projects-listed");
  return fallback === null ? found : fallback.map((p) => ({ ...p, lastAnalysisDate: p.analysisDate ?? null }));
}

const metricValue = (m         )                =>
  m.value ?? (or(m.period?.value, (or(m.periods, [{}                      ])[0]).value) ?? null);

function addMeasures(measures          , component        , found           ) {
  const mine = measures.get(component) ?? {};
  measures.set(component, mine);
  for (const m of found) mine[m.metric] = metricValue(m);
}

async function projectMeasures(c        , keys          )                    {
  const measures           = new Map();
  const { atMost } = step("measures").each ;
  if (keys.length <= atMost ) {
    const answers = await parallel(8, keys, (item) => ask                                          (c, "measures", { item }));
    keys.forEach((k, i) => addMeasures(measures, k, answers[i]?.component?.measures ?? []));
    return measures;
  }
  const { join } = step("measures-batch").each ;
  const chunks = Array.from({ length: Math.ceil(keys.length / join ) }, (_, i) => keys.slice(i * join , (i + 1) * join ));
  const answers = await parallel(8, chunks, (ch) =>
    ask                                                    (c, "measures-batch", { item: ch.join(",") }));
  for (const r of answers) for (const m of r?.measures ?? []) addMeasures(measures, m.component, [m]);
  return measures;
}

async function qualityGates(c        ) {
  const gates = await field        (c, "gates", "qualitygates");
  for (const g of list(gates)) await gateDetails(c, g);
  return gates;
}

async function gateDetails(c        , g      ) {
  const fill = { item: g.name };
  const shown                = (await ask      (c, "gate", fill)) ?? {};
  g.conditions = get(shown, "conditions", get(g, "conditions", []));
  g.caycStatus = get(shown, "caycStatus", get(g, "caycStatus"));
  if (!g.isDefault) {
    const selected = await pages        (c, "gate-projects", fill);
    g.projects = selected === null ? null : selected.map((p) => p.key);
  }
  if (g.isBuiltIn) return;
  for (const [key, what] of [["delegUsers", "users"], ["delegGroups", "groups"]]         ) {
    const r = await ask                                           (c, `gate-${what}`, fill);
    g[key] = r === null ? null : (r[what] ?? []).length;
  }
}

/** Lines of code per language, over all projects. */
function languageLines(measures          ) {
  const langLoc = new Map                ();
  const parts = [...measures.values()].flatMap((m) => (or(m.ncloc_language_distribution, "") ?? "").split(";"));
  for (const part of parts.filter((x) => x.includes("="))) {
    const [lang, n] = part.split("=");
    langLoc.set(lang, (langLoc.get(lang) ?? 0) + Number(n));
  }
  return langLoc;
}

/** Up to five languages with at least 5% of the code, largest first. */
function mainLanguages(langLoc                     ) {
  const total = [...langLoc.values()].reduce((a, b) => a + b, 0) || 1;
  return [...langLoc].sort((a, b) => b[1] - a[1]).filter(([, n]) => n / total >= 0.05).map(([l]) => l).slice(0, 5);
}

async function ruleKeys(c        , qprofile        ) {
  const rules = await pages                 (c, "profile-rules", { item: qprofile });
  return rules === null ? null : new Set        (rules.map((r) => r.key));
}

function sonarWayOf(profiles           )                      {
  const builtin = profiles.filter((p) => p.isBuiltIn && p.name.toLowerCase().startsWith("sonar way")).sort((a, b) => a.name.length - b.name.length);
  return builtin.find((p) => ["sonar way", "sonar way core"].includes(p.name.toLowerCase())) ?? builtin[0];
}

/** A custom profile in use that does not inherit from a built-in one. */
function standsAlone(p         , byKey                      )          {
  let root = p;
  while (byKey.has(root.parentKey )) root = byKey.get(root.parentKey ) ;
  return !(p.isBuiltIn || !(p.isDefault || p.projectCount  > 0) || root.isBuiltIn);
}

/** null when either rule list is unreadable: the review then leaves the question pending. */
async function profileDelta(c        , profile         , sonarWay         ) {
  const base = await ruleKeys(c, sonarWay.key);
  const own = await ruleKeys(c, profile.key);
  if (base === null || own === null) return null;
  const missing = (from             , what             ) => [...from].filter((k) => !what.has(k)).length;
  return { missing: missing(base, own), extra: missing(own, base), sonarWay: base.size };
}

async function profileDeltas(c        , profiles           , languages          ) {
  const deltas                                            = {};
  const byKey = new Map(profiles.map((p) => [p.key, p]));
  for (const lang of languages) {
    const mine = profiles.filter((p) => p.language === lang);
    const sonarWay = sonarWayOf(mine);
    if (!sonarWay) continue;
    for (const p of mine.filter((x) => standsAlone(x, byKey))) {
      const delta = await profileDelta(c, p, sonarWay);
      if (delta) deltas[p.key] = delta;
    }
  }
  return deltas;
}

async function serverExtras(c        , d            , profiles           ) {
  d.plugin_updates = await pluginUpdates(c);
  d.plugin_rules = await pluginRules(c, d.plugins, d.rule_repos, profiles);
  d.ide_tokens = await ideTokens(c, d.users, collectionTime(d.collectedAt));
}

async function portfolios(c        ) {
  const views = await pages      (c, "views");
  if (views === null) return null;
  for (const v of views) {
    if (v.qualifier === "VW") v.selectionMode = await field(c, "view", "selectionMode", { item: v.key });
  }
  // freshness: when the portfolio or application was last refreshed
  for (const v of views.slice(0, step("view-refreshed").each .limit)) {
    const shown = await ask                                           (c, "view-refreshed", { item: v.key });
    v.analysisDate = shown?.component?.analysisDate ?? null;
  }
  return views;
}

async function serverOnly(c        , d            ) {
  const views = await portfolios(c);
  if (views !== null) d.views = views;
  d.ncd = await ask                                (c, "new-code");
  d.ce = await field        (c, "activity", "tasks");
}

async function sampleAnalyses(c        , project        )                              {
  const analyses = await field                                                                  (c, "analyses", "analyses", { project });
  return analyses === null ? null : analyses.map((a) => ({ date: a.date, version: a.projectVersion ?? null, ci: a.detectedCI ?? null }));
}

async function sampleSettings(c        , project        ) {
  const own = await ask                          (c, "project-settings", { project });
  return own === null ? null : Object.fromEntries((own.settings ?? []).filter((x) => !x.inherited)
    .map((x) => [x.key, get(x, "values", get(x, "value"))]));
}

async function samplePermissions(c        , s        ) {
  for (const [key, what] of [["permUsers", "users"], ["permGroups", "groups"]]         ) {
    const found = await pages        (c, `project-${what}`, { project: s.key });
    s[key] = found === null ? null : found.filter((x) => truthy(x.permissions)).length;
  }
}

async function cloudNewCode(c        , s        ) {
  const found = await ask                                                  (c, "leak-period", { project: s.key });
  s.ncd = leakPeriod(found);
  const nav                                                 = (await ask(c, "navigation", { project: s.key })) ?? {};
  s.autoscan = nav.autoscanEnabled ?? null;
  for (const a of list(s.analyses)) a.ci = or(a.ci, nav.ciName) ?? null;
}

function leakPeriod(found                                                         )                {
  if (found === null) return null;
  const leak = Object.fromEntries((found.settings ?? []).map((x) => [x.key, x.value ?? null]         ));
  const type = leak["sonar.leak.period.type"]                             ;
  return { type: LEAK_TYPES[type ?? ""] ?? (type || "?").toUpperCase(), value: leak["sonar.leak.period"] ?? null };
}

/** The newest task may be a feature branch or a PR; the pipeline that guards merges runs on the main branch. */
function mainTask(tasks        , branches                    )       {
  const mainBranch = list(branches).find((b) => b.isMain)?.name ?? null;
  return tasks.find((t) => [null, "BRANCH"].includes(t.branchType ?? null) && [null, mainBranch].includes(t.branch ?? null)) ?? tasks[0];
}

async function sampleTasks(c        , s        ) {
  const tasks = await field        (c, "tasks", "tasks", { project: s.key });
  s.durations = tasks === null ? null : tasks.filter((t) => truthy(t.executionTimeMs)).map((t) => t.executionTimeMs );
  if (!tasks?.length) return;
  const task = mainTask(tasks, s.branches);
  const shown = await field                             (c, "task", "task", { item: task.id });
  s.qgWait = (shown?.scannerContext ?? "").includes("sonar.qualitygate.wait=true");
}

async function deepDive(c        , cloud         , p         )                  {
  const project = p.key;
  const s         = { key: project, name: get(p, "name", project)           };
  s.branches = await field                                 (c, "branches", "branches", { project });
  s.prs = await field           (c, "pull-requests", "pullRequests", { project });
  s.analyses = await sampleAnalyses(c, project);
  const hooks = await ask(c, "project-webhooks", { project });
  s.webhooks = hooks === null ? null : get(hooks, "webhooks", [])             ;
  s.gateStatus = await field                                   (c, "gate-status", "projectStatus", { project });
  s.settings = await sampleSettings(c, project);
  await samplePermissions(c, s);
  if (cloud) await cloudNewCode(c, s);
  else s.ncd = await ask                            (c, "project-new-code", { project });
  await sampleTasks(c, s);
  return s;
}

/** Run the collection plan and shape the answers into data.json. The client, and so the HTTP adapter, is injected. */
async function collect(c        , sampleSize = SAMPLE, { log = console.log, progress, collectedAt }        = {})                      {
  const cloud = Boolean(c.org);
  const d             = { cloud, url: c.url, org: c.org, collectedAt: collectedAt ?? new Date().toISOString().slice(0, 19) + "+0000" };
  if (c.url.toLowerCase().startsWith("http://")) d.transport = { scheme: "http", tried_https: c.triedHttps };
  await c.loadCatalog();

  log("instance…");
  await (cloud ? cloudInstance(c, d) : serverInstance(c, d));
  await configuration(c, d);

  log("permissions…");
  await permissions(c, d);

  log("projects…");
  d.projects = await listProjects(c);
  const projects = list(d.projects);
  const measures = await projectMeasures(c, projects.map((p) => p.key));
  d.measures = Object.fromEntries(measures)                            ;

  log("quality gates…");
  d.gates = await qualityGates(c);

  log("quality profiles…");
  d.profiles = await field           (c, "profiles", "profiles");
  const profiles = list(d.profiles);
  const langLoc = languageLines(measures);
  d.lang_loc = Object.fromEntries(langLoc);
  d.main_langs = mainLanguages(langLoc);
  d.profile_deltas = await profileDeltas(c, profiles, d.main_langs);
  if (!cloud) await serverExtras(c, d, profiles);

  log("portfolios & applications…");
  d.views = null;
  if (!cloud) await serverOnly(c, d);

  log(`deep-dive on the ${sampleSize} most recently analysed projects…`);
  const analysed = projects.filter((p) => truthy(p.lastAnalysisDate)).sort((a, b) => compare(b.lastAnalysisDate , a.lastAnalysisDate ));
  const chosen = analysed.slice(0, sampleSize);
  const sample           = [];
  d.sample = sample;
  progress?.(0, chosen.length);
  await parallel(6, chosen, (p) => deepDive(c, cloud, p), (s) => {
    sample.push(s);
    progress?.(sample.length, chosen.length);
  });
  d.api_usage = c.usage();
  return d;
}
return { collect };
})();

// ---- packages/collect/collect.ts
const __m11 = (() => {

return { collect: __m10.collect };
})();

// ---- packages/model/data.ts
const __m12 = (() => {
// data.json: what collect writes and the checks read. Every field may be absent or null ("could not be read").
                                                                                 
                                                                                 
                                                                                     
                                                                                                                                    
                                                                                  
                                                                               
                                                                               
                                                                    
                                                                                                                                               
                                                                                                                                   
                                       
                                                                                                                                  
                                                                                                                     
                                                                                                                                     
                                                                        
                                                                                
                                                                               
                                                                                                                                        
                                                         
                                                                                     
                                                                                                     
                                                                                                                    
                                                                             
                                                                                                                

/** The per-project deep dive. */
                                                                                                                                    
                                                                                                                                    
                                                                                                                               

                          
                                                                                                                                 
                                                                
                                       
                                                                                                                                           
                                                                                                            
                                                                                                                   
                                                                    
                                                                                                           
                                                                           
                                                                              
                                                                                                                      
                                                                           
                                                                                                           
                                                                                         
                                                                                       
                                                          
                                                                          
                                                                                                           
                                                                         
                                                                                                                    
  

const LISTS = ["plugins", "plugin_updates", "bindings", "github_cfg", "gitlab_cfg", "users", "webhooks", "notifications", "rule_repos",
  "groups", "perm_groups", "perm_users", "projects", "gates", "profiles", "main_langs", "views", "ce", "sample"]         ;
const OBJECTS = ["provided", "transport", "status", "upgrades", "sysinfo", "plugin_rules", "alm", "license", "ide_tokens", "organization",
  "settings", "external_issues", "templates", "measures", "profile_deltas", "lang_loc", "ncd"]         ;

/** Parsed JSON as review data. Throws a RangeError naming the first part that has the wrong shape. */
function reviewData(json         )             {
  const isObject = (v         )                               => v !== null && typeof v === "object" && !Array.isArray(v);
  if (!isObject(json)) throw new RangeError("data.json: not a review");
  const absent = (v         ) => v === null || v === undefined || (Array.isArray(v) && !v.length);
  for (const key of LISTS) {
    const value = json[key];
    if (!absent(value) && !(Array.isArray(value) && value.every((x) => x !== null))) throw new RangeError(`data.json: "${key}" should be a list`);
  }
  for (const key of OBJECTS) {
    if (!absent(json[key]) && !isObject(json[key])) throw new RangeError(`data.json: "${key}" should be an object`);
  }
  return json              ;
}
return { reviewData };
})();

// ---- packages/scoring/lib/score.ts
const __m13 = (() => {
// The sheet's scoring, level logic and action plan. Pure: the dashboard page bundles this same file.
const { compare, fixed, get, lines, or, repr, round, str, sum, truthy } = __m3;
                                                                                                                                
                                           

const VALUE                                  = { Yes: 1, Partial: 0.5, No: 0 };
const SPELLINGS                         = { yes: "Yes", no: "No", partial: "Partial", "n/a": "N/A", na: "N/A" };
const LEVELS                         = { 2: "Foundation", 3: "Automated", 4: "Enforced", 5: "Governed" };
const STALE_DAYS = 28;
const MIN_ANALYSED = 3; // fewer analysed projects than this and the score describes configuration, not practice

                   
                                                                                                                           
                                                                                             
                                                                  
  

/** Normalise an answers.toml value. null means the question was left blank. */
function manualAnswer(ref        , value         )         {
  if (value === null || value === undefined) return null;
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "string") {
    if (!value.trim()) return null;
    const spelled = SPELLINGS[value.trim().toLowerCase()];
    if (spelled) return spelled;
  }
  throw new RangeError(`[${ref}]: answer ${repr(value)} is not one of "Yes", "Partial", "No" or "N/A"`);
}

/** The note of an answers.toml block. Older versions stored free-text answers as "text": keep them as notes. */
function noteOf(entry          )         {
  return (["text", "notes"]         ).map((k) => str(or(get(entry, k), "")).trim()).filter(Boolean).join(" · ");
}

function rating(score               )                {
  return score === null ? null : score >= 0.8 ? "Strong" : score >= 0.5 ? "Developing" : "Weak";
}

/** The sheet's domain band, 1 to 5. */
function band(score               )                {
  return score === null ? null : score < 0.2 ? 1 : score < 0.4 ? 2 : score < 0.6 ? 3 : score < 0.8 ? 4 : 5;
}

function focus(score               )                {
  return score === null ? null : score < 0.6 ? "Yes – prioritise" : "No";
}

function firstLink(text        )                {
  return /\]\((https:\/\/docs\.sonarsource\.com[^)\s]*)\)/.exec(text)?.[1] ?? null;
}

/** The answers.toml block of one question. */
function block(manual           , ref     )           {
  const man           = or(get(manual, ref), {});
  if (typeof man !== "object" || Array.isArray(man)) throw new RangeError(`[${ref}]: expected a block with answer = "...", got ${repr(man)}`);
  return man;
}

/** 0 to 1, reverse-scored questions inverted; null when the answer does not count. */
function points(answer               , reverse         )                {
  const value = answer === null ? undefined : VALUE[answer];
  if (value === undefined) return null;
  return reverse ? 1 - value : value;
}

function statusOf(score               , answer               )         {
  if (score !== null) return "scored";
  return answer === "N/A" ? "na" : "unanswered";
}

/** One row per question. status: scored, na, or unanswered (blank, so not in the score).
 *  manual is answers.toml: entries the app wrote carry source = "provided", hand-written ones are shown as "override". */
function buildRows(questions            , auto                   , manual           ,
  advice                        , why                         = {}, titles                         = {})        {
  return questions.map(([ref, domain, sub, question, flags, looks]) => {
    const fl = flags.split(" ").filter(Boolean);
    let [answer, evidence] = auto[ref] ?? [null, ""];
    let source         = fl.includes("H") ? "heuristic" : "auto";
    const man = block(manual, ref);
    const notes = noteOf(man);
    const given = manualAnswer(ref, get(man, "answer"));
    if (given) [answer, source] = [given, man.source === "provided" ? "provided" : "override"];
    const reverse = fl.includes("R");
    const score = points(answer, reverse);
    const status = statusOf(score, answer);
    if (status === "unanswered") source = "not visible";
    const gate = fl.find((f) => f.startsWith("G"));
    const text = advice[ref] ?? "";
    return { ref, domain, sub, question, answer, evidence, notes, source, reverse, score, status, looks,
      gate: gate ? Number(gate.slice(1)) : null, link: firstLink(text), advice: score !== null && score < 1 ? text : "",
      title: titles[ref] || question, why: status === "unanswered" ? (why[ref] ?? "") : "" };
  });
}

                                                                                                                             
                                              

/** One domain or sub-area, scored as the sheet does: earned / applicable. */
function tally(rows       )        {
  const scored = rows.filter((r) => r.status === "scored").map((r) => r.score );
  const points = sum(scored);
  const score = scored.length ? points / scored.length : null;
  return { sum: points, n: scored.length, total: rows.length, unanswered: rows.filter((r) => r.status === "unanswered").length,
    score, rating: rating(score), band: band(score), focus: focus(score) };
}

function grouped                            (rows       , key   )                     {
  const out = new Map               ();
  for (const r of rows) {
    if (!out.has(r[key])) out.set(r[key], []);
    out.get(r[key]) .push(r);
  }
  return out;
}

/** analysed = number of projects with at least one analysis (null when the project list is unknown).
 *  total_score is the sheet's Code Trust Score (sum of the domain scores, out of out_of); score is the health score. */
function summarise(rows       , analysed                = null) {
  const domains = new Map                                              ();
  for (const [name, mine] of grouped(rows, "domain")) {
    domains.set(name, { ...tally(mine), subs: new Map([...grouped(mine, "sub")].map(([s, x]) => [s, tally(x)])) });
  }
  const inScope = [...domains.values()].filter((d) => d.score !== null).map((d) => d.score );
  const totalScore = sum(inScope);
  const outOf = inScope.length;
  const score = outOf ? totalScore / outOf : null;
  let level = 2;
  let blocked             = null;
  for (const r of rows.filter((x) => x.gate).sort((a, b) => a.gate  - b.gate )) {
    if (r.score === 1 && blocked === null) level = r.gate ;
    else if (blocked === null) blocked = r;
  }
  const scored = rows.filter((r) => r.status === "scored");
  const unanswered = rows.filter((r) => r.status === "unanswered").length;
  const provisional = score !== null && analysed !== null && analysed < MIN_ANALYSED;
  return { score, total_score: outOf ? totalScore : null, out_of: outOf, points: scored.reduce((a, r) => a + r.score , 0),
    applicable: scored.length, answered: rows.length - unanswered, unanswered, na: rows.filter((r) => r.status === "na").length,
    total: rows.length, provided: scored.filter((r) => r.source === "provided").length,
    rating: (provisional ? "Provisional" : rating(score))                                 , provisional, analysed, domains, level, level_name: LEVELS[level] ?? "",
    next_level: blocked ? blocked.gate : null, next_name: blocked ? (LEVELS[blocked.gate ] ?? "") : "", blocked: blocked               };
}

                                                   

/** What a change of answers did, for the person who made it. */
function changeText(before         , after         )         {
  const [old, fresh] = [headline(before), headline(after)];
  let text = old !== fresh ? `Updated: score ${old} → ${fresh}` : `Updated: score unchanged at ${fresh}`;
  if (before.level !== after.level) text += `, maturity level ${before.level} → ${after.level}`;
  return text;
}

/** '5.42 / 8', the way the sheet states the Code Trust Score. */
function headline(s         )         {
  return s.total_score === null ? "n/a" : `${fixed(s.total_score, 2)} / ${s.out_of}`;
}

function progress(s         )         {
  const final = !s.unanswered ? "the score is final." : "the score is final when all are answered.";
  return `${s.answered} of ${s.total} questions answered; ${final}`;
}

/** Highest-impact actions: gate blockers first (in level order), then weak domains, then by score gap. */
function actionPlan(rows       , summary         , limit = 8) {
  const items                                                                           = [];
  for (const r of rows) {
    if (r.status !== "scored" || r.score  >= 1) continue;
    const d = summary.domains.get(r.domain) ;
    let tier = 2;
    let why = "Closes the largest remaining gaps";
    if (r.gate) [tier, why] = [0, `Needed for level ${r.gate} (${LEVELS[r.gate] ?? ""})`];
    else if (d.rating === "Weak") [tier, why] = [1, `${r.domain} is a weak area`];
    items.push({ key: [tier, r.gate ?? 0, -(1 - r.score ), d.score ?? 1, r.ref], why, r });
  }
  items.sort((a, b) => {
    for (let i = 0; i < a.key.length; i++) if (a.key[i] !== b.key[i]) return compare(a.key[i]          , b.key[i]          );
    return 0;
  });
  return items.slice(0, limit).map(({ why, r }) => ({ ref: r.ref, title: r.question, answer: r.answer, domain: r.domain, reason: why,
    evidence: r.evidence, advice: r.advice, link: r.link, gate: r.gate }));
}

/** Three plain-English lines for the overview. */
function meaning(s         )           {
  if (s.score === null) {
    return ["Nothing could be scored from the API with this token.", "Use an administrator token to read permissions, users and settings.", ""];
  }
  const first = `Code Trust Score ${headline(s)} (health score ${round(s.score * 100)}%, ${(s.rating ?? "").toLowerCase()}). ${progress(s)}`;
  let lead           = [];
  if (s.provisional) {
    const n = s.analysed;
    lead = [n === 0 ? "Analysis has not started: no project has been analysed yet."
      : `Analysis is too thin to judge: only ${n} project(s) analysed (at least ${MIN_ANALYSED} are needed for a meaningful read).`,
    `Provisional Code Trust Score ${headline(s)}. ${progress(s)} It reflects configuration and defaults, not how the tool is used. Do not read it as maturity.`];
  }
  const scored = [...s.domains].filter(([, d]) => d.score !== null);
  const best = scored.reduce((a, b) => (b[1].score  > a[1].score  ? b : a), scored[0]);
  const worst = scored.reduce((a, b) => (b[1].score  < a[1].score  ? b : a), scored[0]);
  const second = best[0] !== worst[0]
    ? `Strongest area: ${best[0]} (${round(best[1].score  * 100)}%). Biggest opportunity: ${worst[0]} (${round(worst[1].score  * 100)}%).`
    : `Only ${best[0]} could be scored (${round(best[1].score  * 100)}%).`;
  const b = s.blocked;
  const third = b ? `You are at level ${s.level} (${s.level_name}). The next step is level ${b.gate}: ${b.question}`
    : `You have passed every maturity check (level ${s.level}, ${s.level_name}).`;
  return lead.length ? [...lead, second, third] : [first, second, third];
}

const FINDING = ["ref", "domain", "sub", "title", "question", "looks", "answer", "status", "score", "source", "evidence", "notes",
  "advice", "why", "link", "gate"]         ;

/** Everything the dashboard shows, as plain data (embedded in the page and exportable). */
function results(customer        , rows       , s         , facts         , plan                               , generated        ) {
  const scores = (x       ) => ({ score: x.score, rating: x.rating ?? "not scored", band: x.band, focus: x.focus, points: x.sum,
    scored: x.n, total: x.total, unanswered: x.unanswered });
  return {
    customer, generated, facts,
    summary: { codeTrustScore: s.total_score, outOf: s.out_of, healthScore: s.score, score: s.score, rating: s.rating, level: s.level,
      levelName: s.level_name, nextLevel: s.next_level, points: s.points, scored: s.applicable, answered: s.answered,
      unanswered: s.unanswered, notApplicable: s.na, total: s.total, blocker: s.blocked ? s.blocked.ref : null,
      domains: [...s.domains].map(([name, d]) => ({ name, ...scores(d), subAreas: [...d.subs].map(([sub, x]) => ({ name: sub, ...scores(x) })) })) },
    actionPlan: plan,
    findings: rows.map((r) => Object.fromEntries(FINDING.map((k) => [k, r[k]]))),
  };
}
return { LEVELS, STALE_DAYS, manualAnswer, noteOf, rating, band, focus, buildRows, summarise, changeText, headline, progress, actionPlan, meaning, results };
})();

// ---- packages/scoring/score.ts
const __m14 = (() => {

return { actionPlan: __m13.actionPlan, band: __m13.band, buildRows: __m13.buildRows, changeText: __m13.changeText, focus: __m13.focus, headline: __m13.headline, LEVELS: __m13.LEVELS, manualAnswer: __m13.manualAnswer, meaning: __m13.meaning, noteOf: __m13.noteOf, progress: __m13.progress, rating: __m13.rating, results: __m13.results, STALE_DAYS: __m13.STALE_DAYS, summarise: __m13.summarise };
})();

// ---- packages/checks/lib/facts.ts
const __m15 = (() => {
// What the dashboard says about the instance itself, outside the questions. Pure.
const { commas, get, or, str, truthy } = __m3;
const { daysAgo } = __m7;
                                                            
const { STALE_DAYS } = __m14;

                                                                                                                                 
                         
                                                                 
                                                                                                                                         
                                                                                                                                  
                                                                                                                               
                           
                                                                                          

const obj =                   (value                      )             => (or(value, {}) ?? {})              ;
const list =    (value                        )      => (or(value, []) ?? [])       ;
const loc = (d            )         => Object.values(d.measures ?? {}).reduce((n, v) => n + Math.trunc(Number(or(v.ncloc, 0))), 0);
const externalPlugins = (d            ) => list(d.plugins).filter((p) => p.type === "EXTERNAL").map((p) => p.name);

/** Facts for the 'Instance details' panel. */
function basics(d            )                     {
  const system                          = obj(d.sysinfo).System ?? {};
  const lic = obj(d.license);
  let alm            = Object.entries(obj(d.alm)).filter(([, v]) => truthy(v)).map(([k]) => k);
  if (d.cloud) {
    const org = list(obj(d.organization).organizations)[0] ?? {};
    alm = truthy(org.alm) ? [org.alm .key] : [];
  }
  const excluded = Object.entries(obj(d.settings)).filter(([k, v]) => k.includes("clusion") && truthy(v));
  const sample = list(d.sample);
  const licensed = (["loc", "maxLoc"]         ).every((k) => typeof lic[k] === "number");
  return [
    ["Instance", String(d.url) + (truthy(d.org) ? ` (organisation ${d.org})` : "")],
    ["Installed version", d.cloud ? "SonarQube Cloud" : `${str(get(obj(d.status), "version", "?"))} ${str(get(system, "Edition", ""))}`.trim()],
    ["Lines of code", `${commas(loc(d))} (sum of main branches)` + (licensed ? `; licence: ${commas(lic.loc          )} of ${commas(lic.maxLoc          )}` : "")],
    ["Total projects", String(list(d.projects).length)],
    ["DevOps platform(s)", alm.filter(truthy).join(", ") || "none configured"],
    ["User accounts", truthy(d.users) ? String(d.users .length) : "not readable"],
    ["Third-party plugins", externalPlugins(d).join(", ") || "none"],
    ["Global exclusions", excluded.map(([k, v]) => `${k}=${str(v)}`).join("; ") || "none"],
    ["Project-level exclusions", `${sample.filter((x) => truthy(x.settings)).length} of ${sample.length} sampled projects override exclusion settings`],
    ["Collected", get(d, "collectedAt", "")          ],
  ];
}

/** Things worth knowing that no review question covers: shown on the overview, never scored. */
function platformNotes(d            )         {
  const t = obj(d.transport);
  if (t.scheme !== "http") return [];
  const tried = truthy(t.tried_https) ? " An https connection was tried first and failed." : "";
  return [{ title: "SonarQube is reached over plain http",
    text: "Tokens, passwords and source code travel unencrypted between SonarQube, scanners and browsers." + tried +
      " Put SonarQube behind TLS, for example with a reverse proxy that serves https.",
    link: "https://docs.sonarsource.com/sonarqube-server/server-installation/network-security/securing-behind-proxy" }];
}

/** Headline numbers for the dashboard overview. */
function facts(d            )        {
  const system                          = obj(d.sysinfo).System ?? {};
  return { product: d.cloud ? "SonarQube Cloud" : "SonarQube Server",
    edition: d.cloud ? "" : get(system, "Edition", ""),
    version: d.cloud ? "" : get(obj(d.status), "version", "")          ,
    loc: loc(d),
    projects: list(d.projects).length,
    analysed: (d.projects ?? null) === null ? null : d.projects .filter((x) => x.lastAnalysisDate).length,
    users: truthy(d.users) ? d.users .length : null };
}

/** Clean as You Code column. A built-in gate that nothing uses is neutral: the status says nothing about the instance. */
function gateCayc(g      )         {
  if (g.isBuiltIn && !g.isDefault && Array.isArray(g.projects) && !g.projects.length) return "built-in, unused";
  return or(g.caycStatus, "unknown");
}

const result = (status         )                     => (status === "OK" ? "Passed" : status === "ERROR" ? "Failed" : undefined);

/** Rows for the sortable project, gate and profile tables. */
function buildTables(d            , now      )         {
  const measures = d.measures ?? {};
  const sample = new Map(list(d.sample).map((s) => [s.key, s]));
  const gates = list(d.gates);
  const fallback = gates.find((g) => g.isDefault)?.name ?? "";
  const gateOf = new Map                ();
  for (const g of gates) if (!g.isDefault) for (const k of list(g.projects)) gateOf.set(k, g.name);
  const projects = list(d.projects).map((p) => {
    const k = p.key;
    const m = obj(measures[k]);
    const age = daysAgo(p.lastAnalysisDate, now);
    return { key: k, name: get(p, "name", k)          , loc: Math.trunc(Number(or(m.ncloc, 0))), days: age, stale: age === null || age > STALE_DAYS,
      gate: result(m.alert_status) ?? result(obj(sample.get(k)?.gateStatus).status) ?? "Unknown", gateName: gateOf.get(k) ?? fallback };
  }).sort((a, b) => b.loc - a.loc);
  const deltas = d.profile_deltas ?? {};
  return {
    projects,
    gates: gates.map((g) => ({ name: g.name, kind: g.isBuiltIn ? "Built-in" : "Custom", default: truthy(g.isDefault),
      conditions: list(g.conditions).length, projects: (g.projects ?? null) === null ? null : g.projects .length, cayc: gateCayc(g) })),
    profiles: list(d.profiles).map((p) => ({ name: p.name, language: p.language, kind: p.isBuiltIn ? "Built-in" : "Custom",
      default: truthy(p.isDefault), projects: get(p, "projectCount", 0)          , inherits: truthy(p.parentKey),
      missing: obj(deltas[p.key]).missing ?? null })),
  };
}
return { basics, platformNotes, facts, buildTables };
})();

// ---- packages/checks/facts.ts
const __m16 = (() => {

return { basics: __m15.basics, buildTables: __m15.buildTables, facts: __m15.facts, platformNotes: __m15.platformNotes };
})();

// ---- packages/checks/lib/review.ts
const __m17 = (() => {
// The rule that answers each review question from collected data. Pure.
//
// A rule returns [answer, evidence] where answer is "Yes", "Partial", "No", "N/A" or null.
// null means "no honest signal in the API": the question is left out of the score and shown under
// "Still to answer". answers.toml can still override any answer.
const { commas, compare, count, fixed, get, mostCommon, or, round, str, truthy } = __m3;
const { collectionTime, daysAgo, parseTime } = __m7;
                                                                                                                                                  
                                                                       
                                                       

const NO_ANALYSIS = "No analysed projects yet.";
const MIN_ACCOUNTS = 3; // below this, "100% of accounts are active" says nothing about adoption
const EVERYONE = new Set(["anyone", "sonar-users", "members"]);

const share = (n        , total        ) => (total ? n / total : 0);
const pct = (x        ) => `${round(x * 100)}%`;
const grade = (x        , yes        , partial        )         => (x >= yes ? "Yes" : x >= partial ? "Partial" : "No");
const lower = (items          ) => items.map((x) => x.toLowerCase());
const everyone = (items          ) => lower(items).some((x) => EVERYONE.has(x));
const lastSeen = (u      ) => or(get(u, "sonarQubeLastConnectionDate"), get(u, "lastConnectionDate"));
const int = (value         ) => Math.trunc(Number(value));
const obj =                   (value                      )             => (or(value, {}) ?? {})              ;
const list =    (value                        )      => (or(value, []) ?? [])       ;
const distinct =    (items     ) => [...new Set(items)];

function names(items                   , n = 6)         {
  const all = [...items];
  return all.slice(0, n).map(str).join(", ") + (all.length > n ? ` (+${all.length - n} more)` : "");
}

/** Groups and users as readable text: 'the sonar-administrators group; no individual users'. */
function who(groups          , users          , n = 6)         {
  const g = groups.length ? (groups.length === 1 ? `the ${names(groups, n)} group` : `the groups ${names(groups, n)}`) : "no groups";
  const u = users.length ? (users.length === 1 ? `the user ${names(users, n)}` : `the users ${names(users, n)}`) : "no individual users";
  return `${g}; ${u}`;
}

function median(values          )         {
  const s = [...values].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
}

/** Python raises on a missing key; keep that, so the rule reports an error instead of scoring NaN. */
function need                                     (object                      , key   )                    {
  if (!object || !(key in object)) {
    const e = new Error(`'${String(key)}'`);
    e.name = "KeyError";
    throw e;
  }
  return object[key]                     ;
}

const newConditions = (g               ) => list           (g.conditions).filter((c) => c.metric.startsWith("new_"));

/** Why a condition can never fail, or null. */
function neverFails(c           )                {
  const m = c.metric;
  const e = Number(or(get(c, "error", 0), 0));
  if ((m.endsWith("coverage") && c.op === "LT" && e <= 0) || (m.includes("hotspots_reviewed") && e <= 0)) return `${m} < 0% never fails`;
  return m.includes("duplicated_lines_density") && e >= 100 ? `${m} > 100% never fails` : null;
}

/** Placeholder or inconsistent conditions of one custom gate. */
function gateIssues(g      )           {
  const by = new Map(list           (g.conditions).map((c) => [c.metric, c]));
  const issues = [...by.values()].map(neverFails).filter((x) => x !== null).map((x) => `'${g.name}': ${x}`);
  for (const prefix of ["new_", ""]) {
    const sec = by.get(prefix + "security_rating");
    const rel = by.get(prefix + "reliability_rating");
    if (sec && rel && Number(need(sec, "error")) > Number(need(rel, "error"))) issues.push(`'${g.name}': security rating is looser than reliability`);
  }
  return issues;
}

class Review {
          questions            ;
          d            ;
          developers                           ;
          repos                           ;
          now;
          sample          ;
          projects           ;
          projectsUnknown         ; // null = the call failed; [] = read fine, nothing there
          analysed           ;
          noAnalysis         ;
          gates        ;
          customGates        ;
          defaultGate             ;
          overridden             ;
          unknownGates        ;
          extPlugins          ;

  /** Note: fills in the default gate's project list in `d`, which the dashboard tables read. */
  constructor(questions            , d            , developers                , repos                ) {
    this.questions = questions;
    this.d = d;
    this.developers = developers;
    this.repos = repos;
    this.now = collectionTime(d.collectedAt);
    this.sample = list(d.sample);
    this.projects = list(d.projects);
    this.projectsUnknown = d.projects === null || d.projects === undefined;
    this.analysed = this.projects.filter((p) => p.lastAnalysisDate);
    this.noAnalysis = !this.projectsUnknown && !this.analysed.length;
    this.gates = list(d.gates);
    this.customGates = this.gates.filter((g) => !g.isBuiltIn);
    this.defaultGate = this.gates.find((g) => g.isDefault) ?? null;
    this.overridden = new Set(this.gates.filter((g) => !g.isDefault).flatMap((g) => list(g.projects)));
    this.unknownGates = this.gates.filter((g) => !g.isDefault && (g.projects === null || g.projects === undefined));
    if (this.defaultGate) this.defaultGate.projects = this.projects.map((p) => p.key).filter((k) => !this.overridden.has(k));
    this.extPlugins = list(d.plugins).filter((p) => p.type === "EXTERNAL");
  }

          holders(perm        )                       {
    const has = (x        ) => (get(x, "permissions", []            )            ).includes(perm);
    return [list(this.d.perm_groups).filter(has).map((x) => x.name ),
      list(this.d.perm_users).filter(has).map((x) => String(get(x, "login", get(x, "name"))))];
  }

  /** A value of the "System" section of api/system/info. */
          system(key        )          {
    return (obj(this.d.sysinfo).System ?? {})[key];
  }

          edition()         {
    return String(or(this.system("Edition"), "")).toLowerCase();
  }

          organisation() {
    return list(obj(this.d.organization).organizations)[0] ?? {};
  }

          almBound()          {
    if (this.d.cloud) return truthy(this.organisation().alm);
    return Object.values(obj(this.d.alm)).some(truthy);
  }

  /** [global webhooks, sampled projects with their own webhook, projects read]; null when nothing could be read. */
          webhookCounts()                                  {
    const w = this.d.webhooks ?? null;
    const known = this.sample.filter((s) => (s.webhooks ?? null) !== null);
    if (w === null && !known.length) return null;
    return [list(w).length, known.filter((s) => truthy(s.webhooks)).length, known.length];
  }

          aiSignals()           {
    const s = obj(this.d.settings);
    const out           = [];
    // Recent versions ship a built-in AI-qualified gate ("Sonar way for Agentic AI"), so an AI gate only counts
    // once a project uses it or someone has made their own.
    const aiGates = this.gates.filter((g) => g.isAiCodeSupported && (truthy(g.projects) || !g.isBuiltIn)).map((g) => g.name);
    if (aiGates.length) out.push(`quality gates qualified for AI Code Assurance (${names(aiGates)})`);
    const flagged = this.projects.filter((p) => truthy(p.containsAiCode));
    if (flagged.length) out.push(`${flagged.length} project(s) labelled as containing AI-generated code`);
    if (str(get(s, "sonar.ai.suggestions.enabled", "")).toUpperCase().startsWith("ENABLED")) out.push("AI CodeFix is enabled");
    const aiProfiles = list(this.d.profiles)
      .filter((p) => p.name.toLowerCase().split(/\s+/).includes("ai") && (truthy(p.projectCount) || p.isDefault)).map((p) => p.name);
    if (aiProfiles.length) out.push(`AI-specific quality profiles in use (${names(distinct(aiProfiles))})`);
    return out;
  }

  run()           {
    const out           = {};
    for (const [ref] of this.questions) {
      const rule = (this                                                          )["q" + ref.replace(".", "_")];
      try {
        out[ref] = rule ? rule.call(this) : [null, ""];
      } catch (thrown) { // one broken rule must not sink the report
        const e = thrown         ;
        out[ref] = [null, `rule error: ${e.name}: ${e.message}`];
      }
    }
    return out;
  }

  /** Sampled projects for which this list could be fetched (null means the call failed). */
          with                        (field   ) {
    return this.sample.filter((s) => (s[field] ?? null) !== null)                                                     ;
  }

  // ---- 1. Preliminary -------------------------------------------------------------
  q1_1()          {
    const d = this.d;
    if (d.cloud) return ["Yes", "SonarQube Cloud (always current)."];
    const v = get(obj(d.status), "version", "?")          ;
    const edition = get(obj(d.sysinfo).System ?? {}, "Edition", "?");
    const up = obj(d.upgrades);
    const ev = `Version ${str(v)}, ${str(edition)} edition.`;
    if ("installedVersionActive" in up) {
      if (truthy(up.installedVersionActive)) {
        const newer = (get(up, "upgrades") ?? []).map((u) => u.version ?? null);
        return ["Yes", ev + " Still an active version." + (newer.length ? ` Newer available: ${names(newer, 3)}.` : "")];
      }
      return ["No", ev + ` No longer active (latest LTA: ${str(get(up, "latestLTA", get(up, "latestLTS", "?")))}).`];
    }
    const major = int(/^\d+/.exec(v)?.[0] ?? 0);
    if (major && major < 25) return ["No", ev + " Pre-2025 release line."];
    return [null, ev + " Update centre could not confirm whether this is still an active release."];
  }

  q1_2()          {
    const users = list(this.d.users);
    if (!users.length) return [null, "User list not available to this token."];
    if (users.length < MIN_ACCOUNTS && !this.developers) {
      return [null, `Only ${users.length} user account(s): too few to judge adoption. Add the number of developers to compare with headcount.`];
    }
    const dated = users.some((u) => truthy(lastSeen(u)));
    const a30 = users.filter((u) => daysAgo(lastSeen(u), this.now, 9999) <= 30).length;
    const a90 = users.filter((u) => daysAgo(lastSeen(u), this.now, 9999) <= 90).length;
    if (!dated && !this.developers) return [null, `${users.length} user accounts; last sign-in dates are not exposed here.`];
    const ev = `${users.length} user accounts, ${a30} signed in during the last 30 days and ${a90} during the last 90.`;
    if (this.developers) {
      const r = share(dated ? a90 : users.length, this.developers);
      return [grade(r, 0.75, 0.4), ev + ` That is ${pct(r)} of the ${this.developers} developers you gave.`];
    }
    const r = share(a90, users.length);
    return [grade(r, 0.6, 0.3), ev + ` ${pct(r)} of accounts are active. Add the number of developers to judge adoption against headcount.`];
  }

  q1_3()          {
    if (this.projectsUnknown) return [null, "Project list not readable."];
    if (!this.projects.length) return ["No", "No projects analysed yet: the organisation has 0 projects."];
    const analysed = this.analysed;
    const recent = analysed.filter((p) => daysAgo(p.lastAnalysisDate, this.now, 9999) <= 30);
    const ev = `${analysed.length} of ${this.projects.length} projects have been analysed; ${recent.length} in the last 30 days.`;
    if (this.repos) {
      const r = share(analysed.length, this.repos);
      return [grade(r, 0.75, 0.4), ev + ` That is ${pct(r)} of the ${this.repos} repositories you gave.`];
    }
    const bound = list(this.d.bindings).length;
    const note = bound ? ` ${bound} projects are bound to a DevOps repository; binding data only covers repositories already imported, ` +
      "so it cannot show repositories that were never onboarded." : "";
    const r = share(recent.length, this.projects.length);
    return [grade(r, 0.7, 0.4), ev + ` Signal used: share of projects analysed in the last 30 days (${pct(r)}); the repository count is not in the public API (add the number of repositories to compare).${note}`];
  }

  q1_4()          {
    if (!this.sample.length) return [null, NO_ANALYSIS];
    const sample = this.with("analyses");
    if (!sample.length) return [null, "Analysis history not readable."];
    const cis           = [];
    let auto = 0;
    for (const s of sample) {
      const recent = s.analyses.slice(0, 10).map((a) => a.ci ?? null);
      const good = recent.filter((x)              => !!x && !["undetected", "unknown"].includes(x.toLowerCase()));
      if (recent.length && good.length >= recent.length / 2) {
        auto += 1;
        cis.push(...distinct(good));
      }
    }
    const r = share(auto, sample.length);
    const counted = count(cis);
    let ev = `${auto}/${sample.length} sampled projects are analysed from a detected CI` +
      (counted.size ? ` (${names(mostCommon(counted).map(([c]) => c))}).` : ".");
    if (counted.get("Autoscan")) ev += " 'Autoscan' is SonarQube Cloud automatic analysis: automated, but it cannot fail a pipeline or import coverage.";
    return [grade(r, 0.75, 0.25), ev];
  }

  /** Cloud only: neither source of organisation details answered. */
          orgUnreadable()          {
    return !(truthy(obj(this.d.organization).organizations) || truthy(this.d.nav_org));
  }

          navAlm() {
    return obj(obj(this.d.nav_org).organization).alm;
  }

  q1_5()          {
    const d = this.d;
    if (d.cloud) {
      if (this.orgUnreadable()) return [null, "Organisation details not readable with this token."];
      const alm = or(obj(this.organisation().alm).key, obj(this.navAlm()).key);
      return alm ? ["Yes", `Organisation is bound to ${str(alm)}.`] : ["No", "Organisation is not bound to a DevOps platform."];
    }
    if ((d.alm ?? null) === null) return [null, "DevOps platform settings not readable with this token."];
    const configured = Object.entries(d.alm ).filter(([, v]) => truthy(v)).map(([k]) => k);
    const onboarding                          = obj(d.sysinfo).Onboarding ?? {};
    const bound = list(d.bindings).length || Object.entries(onboarding)
      .filter(([k]) => k.startsWith("Bound Projects")).reduce        ((n, [, v]) => n + (v          ), 0);
    if (!configured.length) return ["No", "No DevOps platform integration is configured; analysis is token-only."];
    const listed = `Configured: ${names(configured)}.`;
    if (this.projectsUnknown) return [null, `${listed} Project list not readable, so binding coverage is unknown.`];
    if (!this.projects.length) return [null, `${listed} No projects yet, so binding coverage cannot be judged.`];
    if ((d.bindings ?? null) === null && !truthy(onboarding)) return [null, `${listed} Project bindings not readable, so binding coverage is unknown.`];
    const r = share(bound, this.projects.length);
    return [r >= 0.5 ? "Yes" : "Partial", `${listed} ${bound}/${this.projects.length} projects bound (${pct(r)}).`];
  }

  q1_6()          {
    if (!this.sample.length) return [null, NO_ANALYSIS];
    const known = this.with("prs");
    if (!known.length) {
      if (!this.d.cloud && this.edition() === "community") {
        return ["No", "Pull request analysis is not available on this instance (edition without PR analysis)."];
      }
      return [null, "Pull request lists not readable with this token."];
    }
    const n = known.filter((s) => truthy(s.prs)).length;
    const r = share(n, known.length);
    return [grade(r, 0.5, 0.01), `${n}/${known.length} sampled projects have analysed pull requests. Decoration inside the PR depends on the DevOps binding (see 1.5).`];
  }

  q1_7()          {
    const known = this.sample.filter((s) => "qgWait" in s);
    if (!known.length) return [null, "Scanner context not readable, so it is unknown whether a failed gate breaks the build."];
    const n = known.filter((s) => truthy(s.qgWait)).length;
    const r = share(n, known.length);
    const ev = `${n}/${known.length} sampled projects scan with sonar.qualitygate.wait=true (pipeline fails on a red gate).`;
    if (r >= 0.5) return ["Yes", ev];
    if (n) return ["Partial", ev];
    if (this.almBound() && this.sample.some((s) => truthy(s.prs))) {
      return ["Partial", ev + " Pull requests are analysed on a bound DevOps platform, so the result can be a required status check; whether it is required is not visible from Sonar."];
    }
    return ["No", ev + " No sign that a red gate stops a pipeline or a merge (branch protection is not visible from Sonar)."];
  }

  q1_8()          {
    const counts = this.webhookCounts();
    if (!counts) return [null, "Webhooks not readable with this token."];
    const [glob, proj, known] = counts;
    const notes = list(this.d.notifications);
    const note = notes.length ? ` The token's own account has ${notes.length} notification subscription(s); other users' subscriptions are not visible.` : "";
    if (glob || proj) return ["Yes", `${glob} global webhook(s); ${proj} of ${known} sampled projects have their own.${note}`];
    if (this.almBound() && !this.d.cloud && Array.isArray(this.d.bindings) && !this.d.bindings.length) {
      return ["No", "No webhooks, and although a DevOps platform is configured no project is bound to it, so results reach neither pull requests nor a team channel." + note];
    }
    if (this.almBound()) {
      if (this.noAnalysis || !this.sample.length) {
        return [null, "No webhooks, and no project has been analysed yet, so there are no results to reach pull requests or a team channel." + note];
      }
      return ["Partial", "No webhooks. Results can reach pull requests through the DevOps binding, but nothing notifies a team channel." + note];
    }
    return ["No", "No webhooks and no DevOps binding: failed gates only reach people who subscribed to email notifications." + note];
  }

  q1_9()          {
    const [gg, gu] = this.holders("gateadmin");
    const [pg, pu] = this.holders("profileadmin");
    if (!(gg.length || gu.length || pg.length || pu.length)) return [null, "Global permissions not readable with this token."];
    const ev = `Quality Gate admin: ${who(gg, gu)}. Quality Profile admin: ${who(pg, pu)}.`;
    if (everyone([...gg, ...pg])) return ["No", ev + " Every user can change gates or profiles."];
    if (distinct([...gg, ...pg]).length <= 3 && distinct([...gu, ...pu]).length <= 5) return ["Yes", ev + " Confirm the teams know who this is."];
    return ["Partial", ev + " Ownership is spread over many holders."];
  }

  q1_10()          {
    const users = list(this.d.users);
    if (users.length && users.some((u) => "sonarLintLastConnectionDate" in u)) {
      const active = or(users.filter((u) => daysAgo(lastSeen(u), this.now, 9999) <= 90), users);
      const ide = users.filter((u) => daysAgo(u.sonarLintLastConnectionDate, this.now, 9999) <= 90);
      if (active.length < MIN_ACCOUNTS) return [null, `Only ${active.length} active user(s): too few to judge IDE adoption.`];
      const r = share(ide.length, active.length);
      return [grade(r, 0.3, 0.001), `${ide.length} of ${active.length} active users connected an IDE (Connected Mode) in the last 90 days (${pct(r)}).`];
    }
    const tokens = this.d.ide_tokens;
    if (tokens && truthy(tokens.checked)) {
      if (tokens.checked < MIN_ACCOUNTS) return [null, `Only ${tokens.checked} active user(s) to check for IDE tokens: too few to judge IDE adoption.`];
      const r = share(tokens.ide, tokens.checked);
      return [grade(r, 0.3, 0.001), `${tokens.ide} of ${tokens.checked} active users hold a user token created by SonarQube for IDE ` +
        `(${pct(r)}). Token names are a proxy for Connected Mode, not a measure of IDE use.`];
    }
    return [null, "Neither IDE connection dates nor user token names are exposed to this token, so there is no honest signal."];
  }

  q1_11()          {
    const vw = this.d.views ?? null;
    const webhooks = this.webhookCounts();
    const fresh = list(vw).filter((v) => daysAgo(v.analysisDate, this.now, 9999) <= 45);
    const hooks = webhooks && (webhooks[0] || webhooks[1]);
    const signals = [...(fresh.length ? [`${fresh.length} portfolio(s)/application(s) refreshed in the last 45 days`] : []),
      ...(hooks ? ["webhooks send results to other systems"] : [])];
    if (signals.length) {
      const text = signals.join("; ");
      return [signals.length > 1 ? "Yes" : "Partial", text[0].toUpperCase() + text.slice(1).toLowerCase() + ". Which non-developer teams read them needs confirming."];
    }
    if (vw !== null && webhooks !== null && (truthy(vw) || !["community", "developer"].includes(this.edition()))) {
      return ["No", "No portfolio or application refreshed recently and no webhooks: reporting is only used inside the Sonar UI."];
    }
    return [null, "No portfolio or webhook signal available on this edition or token."];
  }

  q1_12()          {
    // The external_* rule repositories are built-in importers present on every instance, so their existence
    // proves nothing. Only issues actually imported from them (or a plugin) count.
    const imported = Object.entries(this.d.external_issues ?? {});
    const found           = [];
    if (imported.length) found.push("imported external issues (" + names(imported.sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`)) + ")");
    if (this.extPlugins.length) found.push(`third-party plugins (${names(this.extPlugins.map((p) => p.name))})`);
    if (found.length) return ["Yes", "Other analysis tools feed Sonar: " + found.join("; ") + "."];
    return [null, "No imported external issues or third-party plugins seen. The external_* rule repositories exist on every instance, so they are not evidence. " +
      "Tools that run outside Sonar are not visible."];
  }

  q1_13()          {
    const loc = Object.entries(this.d.lang_loc ?? {});
    if (!loc.length) return [null, this.noAnalysis ? NO_ANALYSIS + " No language distribution available." : "No language distribution available."];
    const total = loc.reduce((n, [, v]) => n + v, 0);
    const top = loc.sort((a, b) => b[1] - a[1]).slice(0, 5);
    return ["Yes", "By lines of code: " + top.map(([l, n]) => `${l} ${pct(n / total)}`).join(", ") + "."];
  }

  // ---- 2. Administration ----------------------------------------------------------
  q2_1()          {
    if (this.d.cloud) return ["N/A", "SonarQube Cloud always requires authentication for private projects."];
    const v = obj(this.d.settings)["sonar.forceAuthentication"] ?? this.system("Force authentication") ?? null;
    if (v === null) return [null, "Setting not readable with this token."];
    const value = str(v).toLowerCase();
    return [value === "true" ? "Yes" : "No", `sonar.forceAuthentication = ${value}.`];
  }

  q2_2()          {
    const g = list(this.d.perm_groups).filter((x) => truthy(x.permissions));
    const u = list(this.d.perm_users).filter((x) => truthy(x.permissions));
    if (!g.length && !u.length) return [null, "Global permissions not readable with this token."];
    const ev = `${g.length} groups and ${u.length} individual users hold global permissions` +
      (u.length ? ` (users: ${names(u.map((x) => get(x, "login", "?")))}).` : ".");
    const answer = u.length <= 1 ? "Yes" : u.length <= Math.max(3, g.length) ? "Partial" : "No";
    return [answer, ev + " The rationale for each assignment needs confirming with the team."];
  }

  q2_3()          {
    if (!(truthy(this.d.perm_groups) || truthy(this.d.perm_users))) return [null, "Global permissions not readable with this token."];
    const parts           = [];
    const problems           = [];
    const labels = [["admin", "Administer System"], ["gateadmin", "Quality Gate admin"], ["profileadmin", "Quality Profile admin"], ["scan", "Execute Analysis"]];
    for (const [perm, label] of labels) {
      const [g, u] = this.holders(perm);
      parts.push(`${label}: ${who(g, u, 4)}`);
      problems.push(...this.permissionProblems(perm, label, g, u));
    }
    let ev = parts.join("; ") + ".";
    const unsized = this.holders("admin")[0].length > 0 && !truthy(this.d.groups);
    if (unsized) ev += " Group member counts were unreadable, so the number of administrators is unknown.";
    if (!problems.length) return [unsized ? "Partial" : "Yes", ev];
    const severe = problems.filter((p) => !p.includes("Execute Analysis is granted to every user"));
    return [severe.length ? "No" : "Partial", ev + " Issues: " + problems.join("; ") + "."];
  }

  /** What is wrong with who holds one global permission (groups g, users u). */
          permissionProblems(perm        , label        , g          , u          )           {
    const problems           = [];
    if (lower(g).includes("anyone")) problems.push(`${label} is granted to Anyone (unauthenticated)`);
    if (perm !== "scan" && everyone(g)) problems.push(`${label} is granted to every user`);
    if (perm === "admin") {
      const size = new Map                (list(this.d.groups).map((x) => [x.name, get(x, "membersCount", 0)          ]));
      const n = g.reduce((total, x) => total + (size.get(x) ?? 0), 0) + u.length;
      if (n > 10) problems.push(`${n} people can administer the system`);
    }
    if (perm === "scan" && everyone(g)) problems.push("Execute Analysis is granted to every user rather than CI service accounts");
    return problems;
  }

  q2_4()          {
    const t = obj(this.d.templates).permissionTemplates ?? null;
    if (t === null) return [null, "Permission templates not readable with this token."];
    const patterned = t.filter((x) => truthy(x.projectKeyPattern)).map((x) => x.name);
    const ev = `${t.length} template(s): ${names(t.map((x) => x.name))}.` +
      (patterned.length ? ` Key patterns on: ${names(patterned)}.` : " None uses a project key pattern.");
    if (t.length > 1 || patterned.length) return ["Yes", ev];
    return ["Partial", ev + " Only the default template exists; check it has been tailored."];
  }

  q2_5()          {
    const d = this.d;
    const s = obj(d.settings);
    if (d.cloud) {
      if (this.orgUnreadable()) return [null, "Organisation details not readable with this token."];
      const alm         = or(this.organisation().alm, this.navAlm(), {});
      if (truthy(alm.membersSync)) return ["Yes", `Members are synchronised from ${str(alm.key)}.`];
      return truthy(alm.key) ? ["Partial", `Bound to ${str(alm.key)} but member sync is off.`] : ["No", "Organisation is not bound to a DevOps platform."];
    }
    const prov = this.system("External Users and Groups Provisioning");
    const auto = [...list(d.github_cfg), ...list(d.gitlab_cfg)].filter((c) => c.provisioningType === "AUTO_PROVISIONING");
    const managed = list(d.groups).filter((g) => truthy(g.managed));
    const scim = str(get(s, "sonar.scim.enabled", "")).toLowerCase() === "true";
    if (truthy(prov) || auto.length || managed.length || scim) {
      return ["Yes", `Users and groups are provisioned automatically (${str(or(prov, scim ? "SCIM" : "DevOps platform"))}); ${managed.length} managed groups.`];
    }
    if (!(truthy(d.users) || truthy(d.groups) || truthy(d.settings))) return [null, "Users, groups and settings not readable with this token."];
    const providers = count(list(d.users).map((u) => u.externalProvider ?? null).filter((p) => p !== null && p !== "sonarqube"));
    if (providers.size) return ["Partial", `Users sign in through ${names(providers.keys())} (just-in-time), but groups and permissions are not synchronised.`];
    return ["No", "No external provisioning: users and groups are managed by hand in SonarQube."];
  }

  q2_6()          {
    if (this.projectsUnknown) return [null, "Project list not readable."];
    const keys           = this.projects.map((p) => p.key);
    if (keys.length < 5) return ["N/A", keys.length ? `Only ${keys.length} projects: too few to judge a convention.` : "No projects yet: nothing to judge."];
    // the shape of a key: its separator characters, and whether it has upper case
    const shape = (k        ) => JSON.stringify([distinct([...k.replace(/[A-Za-z0-9]/g, "")]).sort(compare).join(""), k !== k.toLowerCase()]);
    const [[common, n]] = mostCommon(count(keys.map(shape)));
    const [seps, upper] = JSON.parse(common);
    const r = share(n, keys.length);
    const odd = keys.filter((k) => shape(k) !== common);
    const ev = `${pct(r)} of keys share one shape (separators '${seps || "none"}', ${upper ? "mixed" : "lower"} case).`;
    return [grade(r, 0.8, 0.5), ev + (odd.length ? ` Outliers: ${names(odd, 5)}.` : "")];
  }

  q2_7()          {
    if (this.d.cloud) return ["N/A", "Plugins do not exist on SonarQube Cloud."];
    if ((this.d.plugins ?? null) === null) return [null, "Plugin list not readable with this token."];
    if (!this.extPlugins.length) return ["N/A", "No third-party plugins installed."];
    return ["Yes", "Installed: " + names(this.extPlugins.map((p) => `${p.name} ${str(get(p, "version", ""))}`.trim()), 12) + "."];
  }

          noPlugins()          {
    return truthy(this.d.cloud) || ((this.d.plugins ?? null) !== null && !this.extPlugins.length);
  }

  q2_8()          {
    if (this.noPlugins()) return ["N/A", "No third-party plugins."];
    if (!this.extPlugins.length) return [null, "Plugin list not readable with this token."];
    const behind = new Set(list(this.d.plugin_updates));
    const listed = this.extPlugins.map((p) => `${p.name} ${str(get(p, "version", ""))}`.trim() +
      (behind.has(or(p.key, p.name)) ? " (update available)" : ""));
    return [null, "Installed: " + names(listed, 12) + ". The API does not record who installed a plugin or why."];
  }

  q2_9()          {
    if (this.noPlugins()) return ["N/A", "No third-party plugins."];
    const rules = this.d.plugin_rules ?? null;
    if (!this.extPlugins.length || rules === null) return [null, "Could not tell which plugin rules are active in a quality profile."];
    const entries = Object.entries(rules);
    const idle = entries.filter(([, v]) => v === 0).map(([k]) => k);
    const unmatched = entries.filter(([, v]) => v === null).map(([k]) => k);
    const used = entries.filter(([, v]) => truthy(v)).length;
    const ev = `${used} plugin(s) have rules active in a profile in use` + (idle.length ? `; no active rules for ${names(idle)}` : "") +
      (unmatched.length ? `; rule repository not found for ${names(unmatched)}` : "") + ".";
    if (idle.length) return [used ? "Partial" : "No", ev + " Plugins with no active rules are candidates for removal."];
    if (unmatched.length) return used ? ["Partial", ev] : [null, ev];
    return ["Yes", ev + " Whether each is still needed is a question for the team."];
  }

  // ---- 3. Quality Gates -----------------------------------------------------------
  q3_1()          {
    const g = this.defaultGate;
    if (!g) return [null, "Quality gates not readable."];
    if (truthy(g.isBuiltIn)) return ["Yes", `Default gate is the built-in '${g.name}'.`];
    const cayc = g.caycStatus ?? null;
    if (cayc === null) return [null, `Default gate is custom: '${g.name}', but its Clean as You Code status is not readable.`];
    return [cayc === "non-compliant" ? "No" : "Yes", `Default gate is custom: '${g.name}' (Clean as You Code status: ${cayc}).`];
  }

  q3_2()          {
    const cg = this.customGates;
    if (!this.gates.length) return [null, "Quality gates not readable."];
    if (!cg.length) return ["N/A", "No custom gates."];
    const unknown = cg.filter((g) => (g.caycStatus ?? null) === null).map((g) => g.name);
    if (unknown.length) return [null, `Clean as You Code status not readable for: ${names(unknown)}.`];
    const bad = cg.filter((g) => g.caycStatus === "non-compliant").map((g) => g.name);
    const ev = `${cg.length - bad.length}/${cg.length} custom gates keep the Sonar way conditions.` + (bad.length ? ` Not extending it: ${names(bad)}.` : "");
    return [!bad.length ? "Yes" : bad.length < cg.length ? "Partial" : "No", ev];
  }

          used()         {
    return this.gates.filter((g) => truthy(g.projects));
  }

  q3_3()          {
    if (!this.gates.length) return [null, "Quality gates not readable."];
    if (this.noAnalysis) {
      const n = newConditions(obj(this.defaultGate)).length;
      return [null, `No project is analysed yet, so no gate is in use. The default gate has ${n} New Code condition(s).`];
    }
    const used = or(this.used(), this.defaultGate ? [this.defaultGate] : []);
    if (!used.length) return [null, "Quality gates not readable."];
    const none           = [];
    const heavy           = [];
    for (const g of used) {
      const fresh = newConditions(g).length;
      if (!fresh) none.push(g.name);
      else if (list(g.conditions).length - fresh > fresh) heavy.push(g.name);
    }
    if (none.length) return ["No", `Gates in use without any New Code condition: ${names(none)}.`];
    for (const g of this.unknownGates) { // may or may not be in use
      const fresh = newConditions(g).length;
      if (!fresh || list(g.conditions).length - fresh > fresh) return this.unknownUsage();
    }
    if (heavy.length) return ["Partial", `Gates dominated by overall-code conditions: ${names(heavy)}.`];
    return ["Yes", `All ${used.length} gate(s) in use focus on New Code.`];
  }

  q3_4()          {
    if (!this.gates.length) return [null, "Quality gates not readable."];
    if (!this.customGates.length) return ["N/A", "No custom gates."];
    const issues = this.customGates.flatMap(gateIssues);
    if (issues.length) {
      const affected = distinct(issues.map((i) => i.split(":")[0])).length;
      return [affected >= this.customGates.length / 2 ? "No" : "Partial", "Placeholder or inconsistent conditions: " + names(issues, 8) + "."];
    }
    return ["Yes", `No placeholder conditions found in ${this.customGates.length} custom gate(s).`];
  }

          unknownUsage()          {
    return [null, `Project list not readable for gate(s): ${names(this.unknownGates.map((g) => g.name))}.`];
  }

  q3_5()          {
    if (this.unknownGates.length) return this.unknownUsage();
    if (this.noAnalysis) return [null, NO_ANALYSIS];
    const m = obj(this.d.measures);
    const rows           = [];
    let total = 0;
    let fail = 0;
    for (const g of this.gates) {
      const st = (get(g, "projects") ?? []).map((k) => obj(m[k]).alert_status).filter(truthy);
      if (st.length) {
        const f = st.filter((s) => s === "ERROR").length;
        total += st.length;
        fail += f;
        rows.push(`'${g.name}' ${f}/${st.length} failing`);
      }
    }
    if (!total) { // no alert_status measure (SonarQube Cloud): fall back to the sampled projects
      const st = this.sample.map((s) => obj(s.gateStatus).status).filter((x) => truthy(x) && x !== "NONE");
      if (!st.length) return [null, "No gate status available."];
      total = st.length;
      fail = st.filter((x) => x === "ERROR").length;
      rows.push(`${fail}/${total} sampled projects failing`);
    }
    const causes = count(this.sample.flatMap((s) => list(obj(s.gateStatus).conditions).filter((c) => c.status === "ERROR").map((c) => need(c, "metricKey"))));
    const r = share(fail, total);
    const ev = `${pct(r)} of projects fail their gate (${rows.join("; ")}).` +
      (causes.size ? ` Most common failing conditions: ${names(mostCommon(causes).slice(0, 4).map(([k]) => k))}.` : "");
    return [r > 0.5 ? "Yes" : r > 0.25 ? "Partial" : "No", ev];
  }

  q3_6()          {
    if (!this.gates.length) return [null, "Quality gates not readable."];
    const n = this.customGates.length;
    if (!n && this.noAnalysis) return ["N/A", "No custom gates, and no project is analysed yet: nothing to clean up."];
    return [n > 5 ? "Yes" : n > 3 ? "Partial" : "No", n ? `${n} custom gate(s): ${names(this.customGates.map((g) => g.name))}.` : "No custom gates."];
  }

  q3_7()          {
    if (!this.gates.length) return [null, "Quality gates not readable."];
    if (!this.customGates.length) {
      if (this.noAnalysis) return ["N/A", "No custom gates, and no project is analysed yet: nothing to judge."];
      return ["No", "No custom gates, so none can be unused."];
    }
    if (this.unknownGates.length) return this.unknownUsage();
    const unused = this.customGates.filter((g) => !g.isDefault && !truthy(g.projects)).map((g) => g.name);
    return unused.length ? ["Yes", `Custom gates with no project: ${names(unused)}.`] : ["No", "Every custom gate is used by at least one project."];
  }

  q3_8()          {
    const [g, u] = this.holders("gateadmin");
    if (!(g.length || u.length)) return [null, "Global permissions not readable with this token."];
    const deleg = this.customGates.filter((x) => truthy(x.delegUsers) || truthy(x.delegGroups)).map((x) => x.name);
    const ev = `Gates can be edited by ${who(g, u)}.` + (deleg.length ? ` Per-gate delegation on: ${names(deleg)}.` : "");
    if (everyone(g)) return ["No", ev + " That includes every user."];
    return [g.length <= 2 && u.length <= 3 ? "Yes" : "Partial", ev + " Whether changes are reviewed needs confirming with the team."];
  }

  q3_9()          {
    if (!this.gates.length || this.unknownGates.length || this.projectsUnknown) return [null, "Gate assignment is not readable."];
    if (!this.projects.length) return [null, "No projects yet, so no gate is assigned to anything."];
    const sizes = new Map                (this.gates.map((g) => [g.name, list(g.projects).length]));
    const used = [...sizes].filter(([, c]) => c);
    if (used.length < 2) return ["No", `Every project uses one gate (${names(used.map(([n]) => n)) || "none"}), so there are no levels of conditions.`];
    const small = Math.min(...used.map(([, c]) => c));
    const ev = `${used.length} gates are in use: ` + [...used].sort((a, b) => b[1] - a[1]).map(([n, c]) => `${n} ${c}`).join(", ") + " projects.";
    if (small >= Math.max(2, 0.05 * this.projects.length)) return ["Yes", ev + " The split looks deliberate; confirm the levels are documented."];
    return ["Partial", ev + " At least one gate covers only a handful of projects, which looks more like an exception than a level."];
  }

  // ---- 4. Quality Profiles --------------------------------------------------------
          langProfiles()                        {
    const main = list(this.d.main_langs);
    return [main, list(this.d.profiles).filter((p) => !main.length || main.includes(p.language))];
  }

  /** In-use custom profiles whose top-most parent is not built-in. */
          copied(profiles           )            {
    const byKey = new Map(list(this.d.profiles).map((p) => [p.key, p]));
    const root = (p         ) => {
      while (byKey.has(p.parentKey )) p = byKey.get(p.parentKey ) ;
      return p;
    };
    return profiles.filter((p) => !p.isBuiltIn && (p.isDefault || truthy(p.projectCount)) && !root(p).isBuiltIn);
  }

  q4_1()          {
    const [main, ps] = this.langProfiles();
    if (!ps.length) return [null, "Quality profiles not readable."];
    const deltas = obj(this.d.profile_deltas);
    const copied = this.copied(ps);
    if (!copied.length && this.noAnalysis) return [null, "No copied profiles, and no project is analysed yet, so profile governance cannot be judged."];
    if (!copied.length) return ["Yes", `Profiles in use for ${names(main) || "all languages"} are built-in or inherit from Sonar way.`];
    const unknown = copied.filter((p) => !truthy(obj(deltas[p.key]).sonarWay)).map((p) => p.name);
    if (unknown.length) return [null, `Copied (non-inherited) profiles in use, but they could not be compared with Sonar way: ${names(unknown)}.`];
    const notes           = [];
    let worst         = "Partial";
    for (const p of copied) {
      const dl = deltas[p.key] ;
      const age = daysAgo(or(p.userUpdatedAt, p.rulesUpdatedAt), this.now);
      const miss = share(dl.missing, dl.sonarWay);
      notes.push(`'${p.name}' (${p.language}) misses ${dl.missing} of ${dl.sonarWay} Sonar way rules, adds ${dl.extra}, last edited ${age ?? "?"} days ago`);
      if (miss > 0.1 || (age ?? 0) > 365) worst = "No";
    }
    return [worst, "Copied (non-inherited) profiles in use: " + notes.join("; ") + "."];
  }

  q4_2()          {
    const [main, ps] = this.langProfiles();
    if (!ps.length) return [null, "Quality profiles not readable."];
    const custom = ps.filter((p) => !p.isBuiltIn);
    const unused = custom.filter((p) => !p.isDefault && !truthy(p.projectCount)).map((p) => `${p.name} (${p.language})`);
    const perLang = count(custom.map((p) => p.language));
    const ev = `${custom.length} custom profile(s) across ${names(main) || "all languages"}.`;
    if (unused.length) return ["No", ev + ` Unused: ${names(unused)}.`];
    if (this.noAnalysis) return [null, ev + " No project is analysed yet, so profile use cannot be judged."];
    if (!custom.length) return ["Yes", ev + " Every project uses the built-in profiles."];
    const many = [...perLang].filter(([, n]) => n > 3).map(([l]) => l);
    return many.length ? ["Partial", ev + ` More than three for: ${names(many)}.`] : ["Yes", ev + " All are in use."];
  }

  q4_3()          {
    const [, ps] = this.langProfiles();
    if (!ps.length) return [null, "Quality profiles not readable."];
    const custom = ps.filter((p) => !p.isBuiltIn);
    const multi = [...count(custom.map((p) => p.language))].filter(([, n]) => n > 1).map(([l]) => l);
    if (!multi.length) return ["N/A", "No language has more than one custom profile."];
    const rel = custom.filter((p) => multi.includes(p.language));
    const inherited = rel.filter((p) => truthy(p.parentKey));
    return [grade(share(inherited.length, rel.length), 0.99, 0.01), `${inherited.length}/${rel.length} custom profiles for ${names(multi)} inherit from a parent.`];
  }

  // ---- 5. Projects ----------------------------------------------------------------
  q5_1()          {
    if (this.projectsUnknown) return [null, "Project list not readable."];
    if (!this.projects.length) return [null, NO_ANALYSIS];
    const stale = this.projects.filter((p) => daysAgo(p.lastAnalysisDate, this.now, 99999) > 28);
    const never = stale.filter((p) => !p.lastAnalysisDate);
    const r = share(stale.length, this.projects.length);
    const oldest = stale.filter((p) => p.lastAnalysisDate).sort((a, b) => compare(a.lastAnalysisDate , b.lastAnalysisDate ));
    const ev = `${stale.length}/${this.projects.length} projects (${pct(r)}) not analysed in the last 4 weeks, ${never.length} never analysed.` +
      (oldest.length ? ` Oldest: ${names(oldest.map((p) => p.key), 5)}.` : "");
    return [!stale.length ? "No" : r <= 0.2 ? "Partial" : "Yes", ev];
  }

  q5_2()          {
    const ages = this.projects.map((p) => daysAgo(p.lastAnalysisDate, this.now)).filter((a) => a !== null);
    if (!ages.length) {
      if (this.projectsUnknown) return [null, "Project list not readable."];
      return ["No", this.projects.length ? "No project has ever been analysed." : "No project has ever been analysed: the organisation has 0 projects."];
    }
    const week = ages.filter((a) => a <= 7).length;
    const latest = ages.reduce((a, b) => Math.min(a, b), Infinity);
    return [latest <= 3 ? "Yes" : latest <= 14 ? "Partial" : "No", `Most recent analysis ${latest} day(s) ago; ${week} projects analysed in the last 7 days.`];
  }

  q5_3()          {
    const m = Object.entries(this.d.measures ?? {});
    if (!m.some(([, v]) => truthy(v.ncloc))) return [null, this.noAnalysis ? NO_ANALYSIS : "No size data."];
    // largest first; equal sizes by key, descending
    const byValue = (a                  , b                  ) => b[0] - a[0] || compare(b[1], a[1]);
    const sizes = m.map(([k, v])                   => [int(or(v.ncloc, 0)), k]).sort(byValue);
    const huge = sizes.filter(([n]) => n >= 500_000);
    const dur = this.longestAnalyses();
    const slow = [...dur].map(([k, v])                   => [v / 60000, k]).sort(byValue).slice(0, 3);
    let ev = huge.length ? `${huge.length} project(s) over 500k LOC (${names(huge.map(([n, k]) => `${k} ${commas(n)}`), 4)}).`
      : `No project over 500k LOC (largest: ${sizes[0][1]} ${commas(sizes[0][0])}).`;
    if (slow.length) ev += " Slowest server-side processing: " + slow.map(([mn, k]) => `${k} ${fixed(mn, 1)} min`).join(", ") + ".";
    ev += " Scanner-side duration is only visible in CI logs.";
    if (huge.length && !dur.size) return [null, ev + " No analysis durations were readable, so performance cannot be judged."];
    const worst = slow.length ? slow[0][0] : 0;
    return [worst > 30 ? "No" : worst > 15 ? "Partial" : "Yes", ev];
  }

  /** The longest server-side processing of each project, in milliseconds. */
          longestAnalyses()                      {
    const dur = new Map                ();
    const longest = (key        , ms        ) => dur.set(key, Math.max(dur.get(key) ?? 0, ms));
    for (const t of list(this.d.ce)) if (truthy(t.executionTimeMs) && truthy(t.componentKey)) longest(t.componentKey , t.executionTimeMs );
    for (const s of this.sample) if (truthy(s.durations)) longest(s.key, s.durations .reduce((a, b) => Math.max(a, b), -Infinity));
    return dur;
  }

  q5_4()          {
    if (!this.sample.length) return [null, NO_ANALYSIS];
    const m = obj(this.d.measures);
    const known = this.sample.map((s)                    => [s, or(s.ncd, this.d.ncd, {})])
      .filter(([s, ncd]) => (ncd.type ?? null) !== null && ncd.type !== "?"
        // versions unknown, or one analysis: "the version never changes" cannot be told yet
        && !(ncd.type === "PREVIOUS_VERSION" && list(s.analyses).length < 2));
    if (!known.length) return [null, "New Code definition not readable, or every sampled project has too few analyses to judge it."];
    const notes           = [];
    let ok = 0;
    for (const [s, ncd] of known) {
      const t = ncd.type;
      const val = ncd.value ?? null;
      const versions = new Set(list(s.analyses).map((a) => a.version ?? null).filter((v) => v !== null && v !== "not provided"));
      const measured = obj(m[s.key]);
      const fresh = int(or(measured.new_lines, 0));
      let bad                = null;
      if (t === "PREVIOUS_VERSION" && versions.size < 2) bad = "Previous version, but the version never changes";
      else if (t === "NUMBER_OF_DAYS" && int(or(val, 0)) > 90) bad = `${val}-day window`;
      else if (t === "SPECIFIC_ANALYSIS") bad = "pinned to a specific analysis";
      else if (fresh > 10000 && fresh > 0.3 * int(or(measured.ncloc, 1))) bad = "New Code covers a large share of the project";
      notes.push(bad ?? `${t} (fine)`);
      if (!bad) ok += 1;
    }
    const r = share(ok, known.length);
    return [grade(r, 0.8, 0.5), `${ok}/${known.length} sampled projects have a sensible New Code definition. Breakdown: ` +
      mostCommon(count(notes)).map(([k, v]) => `${k}: ${v}`).join("; ") + "."];
  }

  q5_5()          {
    if (!this.sample.length) return [null, NO_ANALYSIS];
    const sample = this.with("branches");
    if (!sample.length) return [null, "Branch lists not readable."];
    const n = sample.filter((s) => s.branches.length > 1).length;
    return [grade(share(n, sample.length), 0.5, 0.01), `${n}/${sample.length} sampled projects analyse branches other than main.`];
  }

  q5_6()          {
    if (!this.sample.length) return [null, NO_ANALYSIS];
    const sample = this.with("analyses");
    if (!sample.length) return [null, "Analysis history not readable."];
    const gaps           = [];
    let versioned = 0;
    for (const s of sample) {
      const times = s.analyses.map((a) => {
        const t = parseTime(need(a, "date"));
        if (!t) {
          const e = new Error(`time data '${a.date}' does not match format '%Y-%m-%dT%H:%M:%S%z'`);
          e.name = "ValueError";
          throw e;
        }
        return t.ms;
      }).sort((a, b) => a - b);
      if (times.length > 1) gaps.push(median(times.slice(1).map((b, i) => (b - times[i]) / 1000 / 86400)));
      if (new Set(s.analyses.map((a) => a.version ?? null).filter((v) => v !== null && v !== "not provided")).size >= 2) versioned += 1;
    }
    const med = gaps.length ? median(gaps) : null;
    const regular = med !== null && med <= 7;
    const vr = share(versioned, sample.length);
    const ev = (med !== null ? `Median gap between main-branch analyses: ${fixed(med, 1)} days. ` : "Too few analyses to measure cadence. ") +
      `${versioned}/${sample.length} sampled projects change their version between analyses.`;
    return [regular && vr >= 0.5 ? "Yes" : regular || vr >= 0.5 ? "Partial" : "No", ev];
  }

  q5_7()          {
    const s = this.sample.filter((x) => (x.permUsers ?? null) !== null && (x.permGroups ?? null) !== null);
    if (this.noAnalysis) return [null, NO_ANALYSIS];
    if (!s.length || !s.some((x) => x.permUsers || x.permGroups)) return [null, "Project permissions not readable with this token."];
    const good = s.filter((x) => x.permUsers  <= 1 && x.permGroups  >= 1).length;
    return [grade(share(good, s.length), 0.8, 0.5), `${good}/${s.length} sampled projects are permissioned through groups (at most one individual user grant). Whether the groups map to team ownership needs confirming.`];
  }

  q5_8()          {
    if (!this.gates.length || this.projectsUnknown) return [null, "Quality gates or project list not readable."];
    if (!this.projects.length) return [null, "No projects yet, so there is nothing to override."];
    if (this.unknownGates.length) return this.unknownUsage();
    const r = share(this.overridden.size, this.projects.length);
    const by = this.gates.filter((g) => !g.isDefault && truthy(g.projects)).map((g) => `'${g.name}' ${g.projects .length}`);
    if (!this.overridden.size) return ["No", "Every project uses the default gate."];
    return [r <= 0.1 ? "Partial" : "Yes", `${this.overridden.size} project(s) (${pct(r)}) use a non-default gate: ${names(by)}.`];
  }

  // ---- 6. Reporting ---------------------------------------------------------------
  q6_1()          {
    if (this.d.cloud) return [null, "Portfolios on SonarQube Cloud are an Enterprise feature on the new API: not collected yet."];
    const v = this.d.views ?? null;
    const unavailable = this.noPortfolios();
    if (unavailable) return unavailable;
    if (v === null) return [null, "Portfolio list not readable."];
    if (!v.length) return ["No", "No portfolios or applications exist."];
    const kinds = count(v.map((x) => x.qualifier));
    return ["Partial", `${kinds.get("VW") ?? 0} portfolios and ${kinds.get("APP") ?? 0} applications exist. Who maintains them and the reporting need must be confirmed, then set to Yes.`];
  }

          noPortfolios()                 {
    const edition = this.edition();
    if (!["community", "developer"].includes(edition) || truthy(this.d.views)) return null;
    return ["N/A", `Portfolios are not available in ${edition[0].toUpperCase() + edition.slice(1)} edition.`];
  }

  q6_2()          {
    if (this.d.cloud) return ["N/A", "SonarQube Server only."];
    const unavailable = this.noPortfolios();
    if (unavailable) return unavailable;
    if ((this.d.views ?? null) === null) return [null, "Portfolio list not readable."];
    const vw = list(this.d.views).filter((x) => x.qualifier === "VW");
    if (!vw.length) return ["N/A", "No portfolios."];
    const modes = count(vw.map((x) => or(x.selectionMode, "?")));
    const auto = [...modes].filter(([k]) => ["REGEXP", "TAGS", "REST"].includes(k)).reduce((n, [, c]) => n + c, 0);
    return [grade(share(auto, vw.length), 0.6, 0.01), "Selection modes: " + mostCommon(modes).map(([k, n]) => `${k} ${n}`).join(", ") + "."];
  }

  q6_3()          {
    const counts = this.webhookCounts();
    if (counts && (counts[0] || counts[1])) return ["Yes", `${counts[0]} global webhook(s) and ${counts[1]} project webhook(s) send results to other systems.`];
    return [null, "No webhooks seen. Reporting through the Web API leaves no trace on the Sonar side."];
  }

  q6_4()          {
    const vw = list(this.d.views).filter((v) => v.qualifier === "VW" || v.qualifier === "APP");
    if (!vw.length) return [null, "No portfolios or applications to judge."];
    const dated = vw.filter((v) => v.analysisDate);
    if (!dated.length) return [null, `${vw.length} portfolio(s)/application(s), but their refresh dates are not exposed.`];
    const fresh = dated.filter((v) => daysAgo(v.analysisDate, this.now, 9999) <= 45);
    return [grade(share(fresh.length, dated.length), 0.6, 0.01), `${fresh.length} of ${dated.length} portfolios/applications were refreshed in the last 45 days.`];
  }

  // ---- 7/8: AI and SCA ------------------------------------------------------------
  q7_1()          {
    const signals = this.aiSignals();
    if (signals.length) return ["Yes", "Signs of AI-assisted development: " + signals.join("; ") + "."];
    return [null, "Nothing in the configuration shows whether AI assistants are used."];
  }

  q7_5()          {
    if (this.edition() === "community") return ["N/A", "Sonar AI features are not part of the Community Build."];
    const signals = this.aiSignals();
    if (signals.length) return ["Yes", "Sonar AI features are in use: " + signals.join("; ") + "."];
    // Features switched on prove awareness; none switched on does not prove the opposite, so ask.
    return [null, "No Sonar AI feature is switched on (AI CodeFix, AI Code Assurance gates or labels), which says nothing about awareness."];
  }

  q8_1()          {
    const f = this.d.features;
    if (Array.isArray(f) && f.some((x) => str(x).toLowerCase().includes("sca"))) {
      return ["Yes", "The SCA feature is enabled on this instance. Dependency findings themselves are not read: no documented endpoint exposes them."];
    }
    return [null, "SCA is " + (Array.isArray(f) ? "not enabled" : "not detectable") + " on this instance."];
  }
}
return { who, Review };
})();

// ---- packages/checks/review.ts
const __m18 = (() => {

return { Review: __m17.Review, who: __m17.who };
})();

// ---- packages/model/review.ts
const __m19 = (() => {
// The words of the sheet, as types.
const DOMAIN_NAMES = ["1. Preliminary Questions", "2. Administration", "3. Quality Gates", "4. Quality Profiles",
  "5. Projects", "6. Reporting (Leaders)", "7. AI Usage", "8. Advanced Security"]         ;
                                                   

const ANSWERS = ["Yes", "Partial", "No", "N/A"]         ;
                                              
/** null = no answer. */
                                   

/** A question number of the sheet, "3.5". */
                                        
/** What a check found: the answer and the evidence for it. */
                                       
                                            

                                                    
                                                                                    
                                                      

/** One block of answers.toml. Hand-written files may carry anything, so the answer is checked when it is read. */
                                                                                               
                                                 

const isRef = (text        )              => /^\d+\.\d+$/.test(text);
return { DOMAIN_NAMES, ANSWERS, isRef };
})();

// ---- packages/scoring/lib/sheet.ts
const __m20 = (() => {
const { lines } = __m3;
const { DOMAIN_NAMES, isRef } = __m19;

const DOMAINS                         = Object.fromEntries(DOMAIN_NAMES.map((name) => [name.split(".")[0], name]));

// R = reverse-scored, G3/G4/G5 = maturity gate, H = heuristic, D = no API signal exists (offered under Additional details)
const FLAGS                         = { "1.2": "H", "1.3": "H", "1.4": "G3 H", "1.6": "H", "1.7": "G4 H", "1.8": "H", "1.9": "G5 H",
  "1.10": "H", "1.11": "H", "1.12": "H", "2.2": "H", "2.3": "H", "2.4": "H", "2.6": "H", "2.8": "D", "2.9": "H", "3.4": "H",
  "3.5": "R H", "3.6": "R", "3.7": "R", "3.8": "H", "3.9": "H", "4.1": "H", "5.1": "R", "5.3": "H", "5.4": "H", "5.6": "H", "5.7": "H",
  "5.8": "R", "6.1": "H", "6.3": "H", "6.4": "H", "7.1": "H", "7.2": "D", "7.3": "D", "7.4": "D", "7.5": "H", "7.6": "D", "8.1": "H",
  "8.2": "D", "8.3": "D", "8.4": "D" };

// Extra hint in the note box.
const NOTE_HINTS                         = { "8.1": "Note: SCA tools used today (optional)",
  "8.2": "Note: how current SCA findings are used (optional)" };

/** [ref, domain, sub-area, question, flags, what a "Yes" looks like] */
                                                                     

/** The questions from the sheet's Review tab (Ref | Sub-area | Question | What a "Yes" looks like), in sheet order. */
function parseSheet(text        )             {
  return lines(text).map((line) => {
    const [ref, area, question, looks] = line.split(" | ");
    if (!isRef(ref) || !DOMAINS[ref.split(".")[0]]) throw new RangeError(`sheet.psv: "${line}" does not start with a question number`);
    return [ref, DOMAINS[ref.split(".")[0]], area, question, FLAGS[ref] ?? "", looks];
  });
}

/** What the person filling in the review is asked, per question. */
                                                                                

/** "ref | question | looks" lines, one for every ref, in any order. */
function parsePrompts(text        , refs       )          {
  const found = new Map(text.split("\n").filter(Boolean).map((line) => {
    const [ref, question, looks] = line.split("|").map((part) => part.trim());
    return [ref, { question, looks }];
  }));
  return Object.fromEntries(refs.map((ref) => {
    const prompt = found.get(ref);
    if (!prompt?.question || !prompt.looks) throw new Error(`sheet-you.psv: no phrasing for ${ref}`);
    return [ref, prompt];
  }));
}
return { DOMAINS, NOTE_HINTS, parseSheet, parsePrompts };
})();

// ---- packages/scoring/sheet.ts
const __m21 = (() => {

return { DOMAINS: __m20.DOMAINS, NOTE_HINTS: __m20.NOTE_HINTS, parsePrompts: __m20.parsePrompts, parseSheet: __m20.parseSheet };
})();

// ---- packages/content/lib/embedded.ts
const __m22 = (() => {
const SHEET_TEXT = "1.1 | Platform & adoption | What version of SonarQube is installed? | The installed version is a current LTA or LATEST release on Server (or a supported Cloud plan), with no end-of-life release in production. Record the version in Notes.\n1.2 | Platform & adoption | Who is using the tool, and how many developers/teams? | The users are identified and adoption covers most of the engineering organisation. Record the teams and developer count in Notes.\n1.3 | Platform & adoption | Are many/all projects in the organisation being analysed? | Most (>75%) of the organisation's repositories are analysed; the project count in Sonar is broadly in line with the repo count in the DevOps platform.\n1.4 | CI & DevOps integration | Is analysis automated as part of CI pipeline execution? | Analysis runs on every push to monitored branches without human action.   [GATE → Level 3]\n1.5 | CI & DevOps integration | What DevOps platform(s) are you using (e.g., GitHub)? | A DevOps platform (GitHub, GitLab, Azure DevOps or Bitbucket) is identified and integrated with Sonar, not just a standalone token-based scanner. Record it in Notes.\n1.6 | CI & DevOps integration | Are you analysing Pull Requests and seeing the results in your DevOps platform? | Pull Requests are analysed and reviewers see the Sonar status and issues inside the PR, with New Code scoped to the change.\n1.7 | Gate enforcement & ownership | Are Quality Gates failing pipelines or blocking merges? | A failing Quality Gate breaks the build, or technically blocks the merge on protected branches.   [GATE → Level 4]\n1.8 | Gate enforcement & ownership | Who gets notified when a Quality Gate fails? | A failing gate notifies the author and the team directly, not a shared inbox nobody reads. Record who is notified in Notes.\n1.9 | Gate enforcement & ownership | Who administers Quality Gates and Quality Profiles? | A named owner or team administers Quality Gates and Quality Profiles, and the teams know who it is.   [GATE → Level 5]\n1.10 | Tooling & reach | Do developers use the SonarQube IDE extension, and are they connecting the IDE to the server? | Developers use SonarQube for IDE and it is bound to the server (Connected Mode), so they see the same rules and issues as in CI.\n1.11 | Tooling & reach | Outside of developers and teams, who is using Sonar reporting? | Stakeholders beyond developers (leadership, QA, security) use Sonar reporting and act on it. Record who in Notes.\n1.12 | Tooling & reach | Are you using any security or analysis tools? | Other security, analysis or testing tools (and legacy CIs) are identified and listed in Notes. Answer N/A if there are none.\n1.13 | Tooling & reach | What is the primary language across most of your projects? | The primary language is identified, fully supported by the analysers in use, and the focus of the Quality Profiles. Record it in Notes.\n2.1 | Authentication & permissions | Is forced user authentication enabled (Admin > Configuration > Security)? | Forced authentication is on and anonymous access is disabled.\n2.2 | Authentication & permissions | Global permissions: users vs groups, and what is the rationale for assignments? | Global permissions are assigned to groups rather than individual users, and the rationale for each assignment is known.\n2.3 | Authentication & permissions | Who has Execute Analysis, Quality Gate/Profile admin, and Administer System permissions? | Only a small, named set of users or groups holds Execute Analysis, Quality Gate/Profile admin and Administer System permissions. Record who in Notes.\n2.4 | Templates & conventions | Are permission templates in use? | Permission templates set default project permissions instead of manual per-project setup.\n2.5 | Templates & conventions | Are they integrated with GitHub for syncing? | Permissions or groups are synced with GitHub (or the DevOps platform / IdP in use).\n2.6 | Templates & conventions | Is the project key convention appropriate and consistent? | Project keys follow a documented, consistent convention.\n2.7 | Marketplace | Are any 3rd party plugins in use? | The third-party plugins in use are listed in Notes. Answer N/A if no third-party plugins are installed.\n2.8 | Marketplace | Who installed them, and why? | Each plugin has a known installer and a documented reason for being installed. Record both in Notes.\n2.9 | Marketplace | Are they truly needed, or creating noise? | Each plugin adds clear value; unneeded or noisy plugins have been removed.\n3.1 | Gate foundations | Is the default Quality Gate Sonar Way? | The default Quality Gate is Sonar Way, or a controlled extension of it.\n3.2 | Gate foundations | Do custom gates extend Sonar Way? | Custom gates are built as extensions of Sonar Way and set up by a known owner. Answer N/A if no custom gates exist.\n3.3 | Gate foundations | Are there conditions on New Code? | Gate conditions apply to New Code; overall-code criteria are relaxed or absent.\n3.4 | Condition quality | Are the additional criteria meaningful? | Conditions beyond Sonar Way are meaningful: no 0% coverage or 0% hotspot-review placeholders, and security no looser than reliability.\n3.5 | Condition quality | Are gates too strict (do projects fail because of the conditions)? | Yes = gates are too strict: many projects fail only because of their conditions. Reverse-scored: answer No (gates are achievable and most projects pass) for full marks.\n3.6 | Condition quality | Is there a large number of custom gates (consider clean-up)? | Yes = there are many custom gates that need clean-up. Reverse-scored: answer No (a small, deliberate set of gates) for full marks.\n3.7 | Condition quality | Are any gates not used at all? | Yes = some gates are not used by any project. Reverse-scored: answer No (every gate is in use) for full marks.\n3.8 | Condition quality | Are gate definitions well controlled? | Gate definitions are controlled: only the owning group can change them, and changes are reviewed.\n3.9 | Condition quality | Is there a hierarchy or levels of conditions? | Gates are organised in levels with documented intent (e.g. a standard gate and a stricter one for critical applications).\n4.1 | Profile governance | If copied/non-inherited profiles exist, how are rules selected, and is there a periodic review? | Profiles inherit from Sonar Way, or the rules in copied profiles are chosen deliberately, the deltas are known and justified, and a periodic review exists.\n4.2 | Profile governance | Are there too many profiles, and are they all actively used (consider clean-up)? | The number of profiles is sensible and every profile is actively used. Answer No if there are too many or some are unused; focus on the customer's main languages.\n4.3 | Profile governance | If multiple profiles exist, how are rules organised (hierarchy)? | Profiles are organised in a documented parent-child hierarchy. Answer N/A if only one profile exists per language.\n5.1 | Activity & freshness | Are any projects scanned more than 4 weeks ago, and why? | Yes = some projects were last scanned more than 4 weeks ago. Reverse-scored: answer No (no stale projects) for full marks, or Partial if a few exist and the reasons are known.\n5.2 | Activity & freshness | How recent is the most recent scan? | The newest analyses are from the last few days, showing that analysis is continuous (sort by last analysis, newest first).\n5.3 | Activity & freshness | Are there any huge projects, and is analysis performance acceptable? | Any very large projects are analysed with acceptable performance: no complaints about scan duration and no project excluded because scans are too slow.\n5.4 | Analysis setup | Does the New Code period/definition make sense (on a representative active project)? | On a representative active project, the New Code definition is deliberate and aligned to the sprint or release cycle (typically under ~10k LOC in the period).\n5.5 | Analysis setup | Are branches present? | Branches other than the main branch exist and are analysed as part of the dev workflow.\n5.6 | Analysis setup | What is the frequency of analysis and the versioning approach (Activity tab)? | Analysis runs at a regular cadence and versions are set consistently per release (Activity tab).\n5.7 | Permissions & overrides | Are project permissions based on users or groups, and are they meaningful? | Project permissions are assigned through groups tied to team ownership, and are meaningful.\n5.8 | Permissions & overrides | Are there any project-level Quality Gate overrides? | Yes = projects override the Quality Gate with their own. Reverse-scored: answer No (no overrides) for full marks, or Partial if overrides exist but are justified.\n6.1 | Portfolios & Applications | Are Portfolios/Applications used, who creates and maintains them, and what is the selection method and reporting need? | Portfolios or Applications exist, with a named creator/maintainer, a clear selection method and a defined reporting need.\n6.2 | Portfolios & Applications | If using Portfolios, is pattern matching on project keys/names used (SQS only)? | Portfolios are populated by pattern matching on project keys/names rather than manual selection. Answer N/A if not on SonarQube Server.\n6.3 | Reporting use | Are there other reporting mechanisms (e.g., custom reporting via the web API)? | Other reporting exists, such as custom reports built on the Web API or a BI tool. Describe it in Notes.\n6.4 | Reporting use | Are report capabilities utilised effectively? | Reports are consumed by stakeholders, drive decisions and are reviewed on a regular cadence.\n7.1 | Current AI usage | Do they use AI in their process? | AI assistants or agents are used in the development process and identified. Answer N/A if no AI is used.\n7.2 | Current AI usage | If so, what AI? | The AI tools in use are named (e.g. Copilot, Cursor, coding agents). Record them in Notes. Answer N/A if no AI is used.\n7.3 | Current AI usage | How is it used? | How AI is used is understood (autocomplete, agentic coding, review, remediation). Record it in Notes. Answer N/A if no AI is used.\n7.4 | AI roadmap & Sonar fit | Do they have any initiatives for implementing/expanding AI? | A funded initiative or roadmap exists to implement or expand AI in development.\n7.5 | AI roadmap & Sonar fit | Are they aware of our AI features? | The customer knows Sonar's AI features (AI Code Assurance, AI CodeFix, MCP Server, agent features).\n7.6 | AI roadmap & Sonar fit | Would there be interest in a demo or enablement session? | The customer agrees to a demo or enablement session on Sonar's AI features.\n8.1 | SCA awareness & plans | Are they aware of our SCA features? | The customer knows Sonar's SCA features and what they cover.\n8.2 | SCA awareness & plans | Are there any initiatives for implementing open source security in the dev workflow? | A planned or active initiative exists to bring open source security into the dev workflow.\n8.3 | Security ownership & interest | Which team is responsible for security decisions? | A team or owner responsible for security decisions is identified and engaged. Record the team in Notes.\n8.4 | Security ownership & interest | Would they be interested in a demo of SCA? | The customer agrees to a demo of SCA.\n";
const SHEET_YOU_TEXT = "1.1 | What version of SonarQube do you have installed? | You run a current LTA or LATEST release on Server (or a supported Cloud plan), with no end-of-life release in production. Record the version in Notes.\n1.2 | Who is using the tool in your organisation, and how many developers and teams? | You know who your users are, and adoption covers most of your engineering organisation. Record the teams and developer count in Notes.\n1.3 | Are many or all of your projects being analysed? | Most (>75%) of your repositories are analysed; your project count in Sonar is broadly in line with the repository count in your DevOps platform.\n1.4 | Is analysis automated as part of your CI pipeline execution? | Analysis runs on every push to your monitored branches without human action.   [GATE → Level 3]\n1.5 | What DevOps platform(s) are you using (e.g., GitHub)? | You have a DevOps platform (GitHub, GitLab, Azure DevOps or Bitbucket) identified and integrated with Sonar, not just a standalone token-based scanner. Record it in Notes.\n1.6 | Are you analysing Pull Requests and seeing the results in your DevOps platform? | Your Pull Requests are analysed and reviewers see the Sonar status and issues inside the PR, with New Code scoped to the change.\n1.7 | Are your Quality Gates failing pipelines or blocking merges? | A failing Quality Gate breaks your build, or technically blocks the merge on your protected branches.   [GATE → Level 4]\n1.8 | Who gets notified when a Quality Gate fails? | A failing gate notifies the author and the team directly, not a shared inbox nobody reads. Record who is notified in Notes.\n1.9 | Who administers your Quality Gates and Quality Profiles? | A named owner or team administers your Quality Gates and Quality Profiles, and your teams know who it is.   [GATE → Level 5]\n1.10 | Do your developers use the SonarQube IDE extension, and connect the IDE to the server? | Your developers use SonarQube for IDE and it is bound to the server (Connected Mode), so the same rules and issues show up as in CI.\n1.11 | Outside of developers and teams, who is using Sonar reporting in your organisation? | Stakeholders beyond developers (leadership, QA, security) use Sonar reporting and act on it. Record who in Notes.\n1.12 | Are you using any security or analysis tools? | You have listed in Notes your other security, analysis or testing tools (and legacy CIs). Answer N/A if there are none.\n1.13 | What is the primary language across most of your projects? | Your primary language is identified, fully supported by the analysers in use, and the focus of your Quality Profiles. Record it in Notes.\n2.1 | Is forced user authentication enabled (Admin > Configuration > Security)? | Forced authentication is on and anonymous access is disabled.\n2.2 | How do you assign global permissions, to users or to groups, and what is your rationale? | Your global permissions are assigned to groups rather than individual users, and you know the rationale for each assignment.\n2.3 | Who has Execute Analysis, Quality Gate/Profile admin, and Administer System permissions? | Only a small, named set of users or groups holds Execute Analysis, Quality Gate/Profile admin and Administer System permissions. Record who in Notes.\n2.4 | Are you using permission templates? | Permission templates set your default project permissions instead of manual per-project setup.\n2.5 | Is SonarQube integrated with GitHub to sync your users and permissions? | Your permissions or groups are synced with GitHub (or the DevOps platform / IdP you use).\n2.6 | Is your project key convention appropriate and consistent? | Your project keys follow a documented, consistent convention.\n2.7 | Do you use any third-party plugins? | You have listed in Notes the third-party plugins you use. Answer N/A if no third-party plugins are installed.\n2.8 | Who installed your third-party plugins, and why? | Each plugin has a known installer and a documented reason for being installed. Record both in Notes.\n2.9 | Are your third-party plugins truly needed, or are any creating noise? | Each plugin adds clear value; you have removed unneeded or noisy plugins.\n3.1 | Is your default Quality Gate Sonar Way? | Your default Quality Gate is Sonar Way, or a controlled extension of it.\n3.2 | Do your custom gates extend Sonar Way? | Your custom gates are built as extensions of Sonar Way and set up by a known owner. Answer N/A if no custom gates exist.\n3.3 | Do your gates have conditions on New Code? | Your gate conditions apply to New Code; overall-code criteria are relaxed or absent.\n3.4 | Are your additional gate criteria meaningful? | Your conditions beyond Sonar Way are meaningful: no 0% coverage or 0% hotspot-review placeholders, and security no looser than reliability.\n3.5 | Are your gates too strict (do projects fail because of the conditions)? Here, No is the good answer. | Yes means your gates are too strict: many projects fail only because of their conditions. No is the good answer: choose No (your gates are achievable and most projects pass) for full marks.\n3.6 | Do you have a large number of custom gates that need a clean-up? Here, No is the good answer. | Yes means you have many custom gates that need clean-up. No is the good answer: choose No (a small, deliberate set of gates) for full marks.\n3.7 | Do you have any gates that are not used at all? Here, No is the good answer. | Yes means some of your gates are not used by any project. No is the good answer: choose No (every gate is in use) for full marks.\n3.8 | Are your gate definitions well controlled? | Your gate definitions are controlled: only the owning group can change a gate, and changes are reviewed.\n3.9 | Do you have a hierarchy or levels of conditions? | Your gates are organised in levels with documented intent (e.g. a standard gate and a stricter one for critical applications).\n4.1 | If you have copied (non-inherited) profiles, how are the rules in those profiles selected, and is there a periodic review? | Your profiles inherit from Sonar Way, or the rules in your copied profiles are chosen deliberately, you know and can justify the differences, and you have a periodic review.\n4.2 | Do you have too many profiles, and is every one actively used (consider clean-up)? | Your number of profiles is sensible and every profile is actively used. Answer No if there are too many or some are unused; focus on your main languages.\n4.3 | If you have multiple profiles, how are the rules organised (hierarchy)? | Your profiles are organised in a documented parent-child hierarchy. Answer N/A if you have only one profile per language.\n5.1 | Do you have any projects last scanned more than 4 weeks ago, and why? Here, No is the good answer. | Yes means some of your projects were last scanned more than 4 weeks ago. No is the good answer: choose No (no stale projects) for full marks, or Partial if a few exist and you know the reasons.\n5.2 | How recent is your most recent scan? | Your newest analyses are from the last few days, showing that analysis is continuous (sort by last analysis, newest first).\n5.3 | Do you have any huge projects, and is analysis performance acceptable? | Your very large projects are analysed with acceptable performance: no complaints about scan duration and no project excluded because scans are too slow.\n5.4 | Does your New Code period/definition make sense (on a representative active project)? | On a representative active project, your New Code definition is deliberate and aligned to your sprint or release cycle (typically under ~10k LOC in the period).\n5.5 | Do you analyse branches? | Branches other than the main branch exist and are analysed as part of your development workflow.\n5.6 | How often do you run analysis, and how do you version your projects (Activity tab)? | Your analysis runs at a regular cadence and versions are set consistently per release (Activity tab).\n5.7 | Are your project permissions based on users or groups, and are those groups meaningful? | Your project permissions are assigned through groups tied to team ownership, and are meaningful.\n5.8 | Do any of your projects override the Quality Gate? Here, No is the good answer. | Yes means projects override the Quality Gate with their own. No is the good answer: choose No (no overrides) for full marks, or Partial if overrides exist but are justified.\n6.1 | Do you use Portfolios or Applications? Who creates and maintains these, how are projects selected, and what reporting need is behind it? | You have Portfolios or Applications, with a named creator/maintainer, a clear selection method and a defined reporting need.\n6.2 | If you use Portfolios, do you use pattern matching on project keys/names (SonarQube Server only)? | Your Portfolios are populated by pattern matching on project keys/names rather than manual selection. Answer N/A if you are not on SonarQube Server.\n6.3 | Do you have other reporting mechanisms (e.g., custom reporting via the web API)? | You have other reporting, such as custom reports built on the Web API or a BI tool. Describe it in Notes.\n6.4 | Do you use the report capabilities effectively? | Your reports are read by stakeholders, drive decisions and are reviewed on a regular cadence.\n7.1 | Do you use AI in your development process? | You use AI assistants or agents in your development process and know which ones. Answer N/A if you use no AI.\n7.2 | If so, what AI do you use? | You can name the AI tools you use (e.g. Copilot, Cursor, coding agents). Record the tools in Notes. Answer N/A if you use no AI.\n7.3 | How do you use AI? | You understand how AI is used in your organisation (autocomplete, agentic coding, review, remediation). Record it in Notes. Answer N/A if you use no AI.\n7.4 | Do you have any initiatives for implementing or expanding AI? | You have a funded initiative or roadmap to implement or expand AI in development.\n7.5 | Are you aware of Sonar's AI features? | You know Sonar's AI features (AI Code Assurance, AI CodeFix, MCP Server, agent features).\n7.6 | Would you be interested in a demo or enablement session? | You would like a demo or enablement session on Sonar's AI features.\n8.1 | Are you aware of Sonar's SCA features? | You know Sonar's SCA features and what is covered.\n8.2 | Do you have any initiatives for implementing open source security in your development workflow? | You have a planned or active initiative to bring open source security into your development workflow.\n8.3 | Which team in your organisation is responsible for security decisions? | A team or owner responsible for security decisions is identified and engaged. Record the team in Notes.\n8.4 | Would you be interested in a demo of SCA? | You would like a demo of SCA.\n";
const ADVICE_TEXT = "# Advice text for the Code Trust Review dashboard\n\nEdit freely. Each `## <ref>` section is shown under its question whenever the answer scores\nbelow full marks (No or Partial; for reverse-scored questions, Yes or Partial). For questions the API cannot answer\n(shown under \"Still to answer\") the `why:` line under the heading is the neutral \"why it matters\" text (it never asserts a failure). The first docs.sonarsource.com link becomes the Documentation link.\nSupported formatting: paragraphs, `-` bullets, **bold**, `code` and [links](https://docs.sonarsource.com).\nAfter editing, re-run `python review.py --customer \"<name>\" --offline` to rebuild the dashboard.\n\n# 1. Preliminary Questions\n\n## 1.1 Version\nwhy: The version decides which security fixes, rules and features are available, and how far the next upgrade has to travel.\nPlan an upgrade to the current LTA or latest release. Releases outside the active window get no\nsecurity fixes and miss new rules, languages and AI features.\n\n- Agree a target version and date, and test the upgrade on a staging copy first.\n- From a pre-2025 version, upgrade through each intermediate LTA.\n\nSee: [Update guide](https://docs.sonarsource.com/sonarqube-server/server-update-and-maintenance/update/determine-path)\n\n## 1.2 Adoption by developers\nwhy: Value comes from the people who use the results. Knowing who is on the platform, and which teams are not, shows whether the tool reaches the engineering organisation.\nMany accounts have not signed in recently, so adoption is narrower than the engineering organisation. Identify which teams are missing and why\n(onboarding friction, no CI template, unsupported language) and agree a rollout plan with a named sponsor.\n\n## 1.3 Project coverage\nwhy: A project that is not analysed is a blind spot. Coverage tells you whether the results represent the whole estate or only part of it.\nFew projects were analysed recently. Use DevOps platform import or a shared CI template so that new repositories are analysed by default,\nand prioritise business-critical services first. If you know the repository count, add it to the assessment to compare against it.\n\nSee: [Analysing source code](https://docs.sonarsource.com/sonarqube-server/analyzing-source-code)\n\n## 1.4 CI automation\nwhy: Analysis that runs in CI is repeatable and can gate changes. Manual scans depend on individuals and drift out of date.\nAnalysis is not consistently triggered from CI. Manual or ad-hoc scans go stale and cannot gate changes.\n\n- Add the scan step to the shared pipeline template so every push to a monitored branch is analysed.\n- Use a dedicated CI token rather than personal tokens.\n\nSee: [The analysis process in CI](https://docs.sonarsource.com/sonarqube-server/discovering/analysis-overview/process-steps)\n\n## 1.5 DevOps platform integration\nwhy: Binding to the DevOps platform is what puts results on pull requests and keeps permissions aligned, so it shapes the daily developer experience.\nConfigure the DevOps platform integration (Administration > Configuration > DevOps Platform Integrations)\nand bind projects to their repositories. Binding is what enables pull request decoration, automatic\nbranch detection and permission sync.\n\nSee: [DevOps platform integration](https://docs.sonarsource.com/sonarqube-server/discovering/devops-platforms)\n\n## 1.6 Pull request analysis\nwhy: Pull requests are where developers can still fix issues cheaply. Whether results appear there decides how early problems are caught.\nPull requests are not analysed, or results are not visible where developers review code.\n\n- Enable PR analysis in CI and bind the project so the Quality Gate status and issues appear in the PR.\n- Community Build cannot analyse pull requests: it needs Developer Edition or above.\n\nSee: [Pull request analysis](https://docs.sonarsource.com/sonarqube-server/discovering/code-analysis/pull-request-analysis)\n\n## 1.7 Gate enforcement\nwhy: A quality gate only changes behaviour if something acts on it. How a red gate is handled shows whether the gate is a rule or a suggestion.\nA failing Quality Gate does not stop anything today, so it is advisory only.\n\n- Fail the pipeline with `sonar.qualitygate.wait=true`, or\n- make the Sonar check a required status on protected branches so a red gate blocks the merge.\n\nStart with New Code conditions only, so teams are not blocked by legacy debt.\n\nSee: [Quality gates](https://docs.sonarsource.com/sonarqube-server/quality-standards-administration/managing-quality-gates/introduction)\n\n## 1.8 Notifications\nwhy: Results help only if they reach the people who can act on them. How notifications are routed decides how quickly a failure gets noticed.\nMake sure a failed gate reaches the author and the owning team directly (PR decoration, a team channel through webhooks, or personal notifications)\nrather than a shared mailbox nobody reads.\n\n- Add a webhook to the team's chat tool so failed gates and new issues are visible where the team already works.\n- Make sure projects are bound to the DevOps platform so results appear on the pull request.\n\nSee: [Webhooks](https://docs.sonarsource.com/sonarqube-server/discovering/integrations/webhooks)\n\n## 1.9 Gate and profile ownership\nwhy: Gates and profiles define the standard for every project. Knowing who owns them tells you who can change that standard and who is accountable for it.\nQuality Gates and Quality Profiles need a clear owner. Restrict the Administer Quality Gates and\nAdminister Quality Profiles permissions to one small named group, and publish who that is and how\nteams request a change.\n\n## 1.10 IDE usage\nwhy: Issues found in the IDE are the cheapest to fix. IDE usage shows how much feedback reaches developers before code is committed.\nFew developers use SonarQube for IDE in Connected Mode, so issues are found late in CI.\nPromote the extension, share the connection settings, and include it in developer onboarding.\n\nSee: [Connected Mode](https://docs.sonarsource.com/sonarqube-server/user-guide/connected-mode)\n\n## 1.11 Reporting audience\nwhy: Who reads the results decides whether they influence planning and risk decisions or stay within the developer team.\nReporting does not seem to reach beyond developers. Introduce the relevant views to engineering leadership, QA and security:\nportfolios, PDF reports, and security reports.\n\nSee: [Portfolios](https://docs.sonarsource.com/sonarqube-server/user-guide/viewing-reports/portfolios)\n\n## 1.12 Other tools\nwhy: Other analysis and security tools may overlap with Sonar or cover gaps it does not. A short inventory helps avoid duplicate effort and blind spots.\nCapture the other security and analysis tools in use. Overlapping tools are a consolidation opportunity, and gaps (SCA, secrets, IaC) are worth closing.\nTools that report into Sonar as external issues are visible to the dashboard; tools that run on their own are not.\n\n## 1.13 Primary language\nwhy: The main language determines which analyzers, rules and edition features matter most for this team.\nConfirm the primary language is fully supported in your edition and that its Quality\nProfile is the one receiving the most attention.\n\n# 2. Administration\n\n## 2.1 Forced authentication\nwhy: This setting decides whether source code and findings are visible to anyone who can reach the server, or only to signed-in users.\nTurn on **Force user authentication** (Administration > Configuration > Security). With it off,\nanyone who can reach the server can browse projects and source code without signing in.\n\n## 2.2 Global permissions through groups\nwhy: How global permissions are granted affects how easily access can be reviewed and withdrawn when people change roles or leave.\nGlobal permissions are granted to individual users. Move them to groups, so access follows team\nmembership and leavers lose access automatically. Document the reason for each group's permissions.\n\n## 2.3 Sensitive permissions\nwhy: Powerful permissions can change settings, gates and analysis results for everyone. Knowing who holds them is a basic governance question.\nTighten who holds the powerful permissions.\n\n- **Administer System**: a handful of platform owners only.\n- **Administer Quality Gates / Profiles**: the governance group only, never `sonar-users` or Anyone.\n- **Execute Analysis**: CI service accounts, not every user. Remove it from `sonar-users` once pipelines use a dedicated token.\n\n## 2.4 Permission templates\nwhy: Permission templates decide how access is set up for new projects, which determines whether administration scales or stays manual.\nDefine permission templates, with project key patterns, so new projects get the right team\npermissions automatically instead of being configured one at a time.\n\n## 2.5 User and group sync\nwhy: How users and groups are provisioned decides how much manual administration is needed and how quickly access follows organisational change.\nUsers and groups are managed by hand. Enable automatic provisioning from GitHub (or GitLab / SCIM)\nso users, groups and project permissions mirror the DevOps platform and stay current without admin effort.\n\n## 2.6 Project key convention\nwhy: A consistent key convention makes projects easy to find and lets templates and portfolios select them automatically.\nProject keys are inconsistent. Agree a convention such as `<org>_<repo>` (what DevOps import\ngenerates), apply it to new projects, and rename outliers when convenient. A predictable key is\nwhat makes permission templates and portfolio pattern matching work.\n\n## 2.7 Third-party plugins\nwhy: Third-party plugins are not supported by Sonar and can affect upgrades, so it is useful to know which ones are installed and why.\nList every third-party plugin with its purpose. Plugins are unsupported by Sonar, can block upgrades,\nand are not available on SonarQube Cloud.\n\nSee: [Installing plugins](https://docs.sonarsource.com/sonarqube-server/server-installation/plugins)\n\n## 2.8 Plugin ownership\nwhy: An owner for each plugin means someone decides when to update or retire it, which keeps upgrades from being blocked unexpectedly.\nEvery third-party plugin should have a named owner and a reason to exist. Plugins are unsupported by Sonar and can block upgrades,\nso agree who decides when to update or remove each one.\n\n## 2.9 Plugin value\nwhy: Each plugin carries maintenance cost. Whether it is still used, or replaced by built-in capability, decides if it is worth keeping.\nA plugin with no active rule in any quality profile in use adds nothing but upgrade risk: remove it. For the others, check each against built-in capabilities\nfirst: many needs (branch analysis, extra languages, auth) are covered natively in current editions.\n\nSee: [Installing plugins](https://docs.sonarsource.com/sonarqube-server/server-installation/plugins)\n\n# 3. Quality Gates\n\n## 3.1 Default gate\nwhy: The default gate is what every new project gets unless someone chooses otherwise, so it sets the baseline standard.\nThe default gate is a custom gate that does not keep the Sonar way conditions. Make Sonar way the\ndefault, or a gate that extends it, so every new project starts with Clean as You Code standards.\n\nSee: [Quality gates](https://docs.sonarsource.com/sonarqube-server/quality-standards-administration/managing-quality-gates/introduction-to-quality-gates)\n\n## 3.2 Custom gates extend Sonar way\nwhy: Gates that build on Sonar way keep its New Code conditions and stay aligned with Sonar's recommended approach as it evolves.\nRebuild custom gates as copies of Sonar way with extra conditions added, rather than from scratch,\nso the New Code conditions are never lost.\n\n## 3.3 New Code conditions\nwhy: Conditions on new code let teams keep their changes clean without being blocked by legacy debt.\nGates in use rely on overall-code conditions. Move the gate to New Code conditions: teams can always\nkeep new code clean, while overall conditions fail for legacy reasons and get ignored.\n\n## 3.4 Meaningful conditions\nwhy: A condition only helps if it can fail for a real reason. It is worth checking that each one reflects an actual standard.\nRemove placeholder conditions that can never fail (0% coverage, 0% hotspots reviewed, 100% duplication)\nand make security at least as strict as reliability. A condition that never fails gives false assurance.\n\n## 3.5 Gates too strict\nwhy: How often gates fail shows whether they are calibrated to a standard teams can meet, which affects whether anyone trusts them.\nMost projects fail their gate, so a red gate has become normal. Look at which conditions fail most\noften, relax or remove overall-code conditions, and aim for a gate that a team doing the right thing passes.\n\n## 3.6 Too many custom gates\nwhy: The number of gates shows how deliberate the quality policy is. Many variants are harder to keep consistent and explain.\nConsolidate to a small deliberate set, for example one standard gate and one stricter gate for\ncritical applications. Every extra gate is another definition to keep consistent.\n\n## 3.7 Unused gates\nwhy: Unused gates add noise and can be assigned by mistake, so it helps to know whether any are left over.\nDelete the gates no project uses. They add confusion and tend to be picked up by mistake.\n\n## 3.8 Control of gate definitions\nwhy: Whoever can edit a gate can change the standard for every project that uses it, so control of the definitions is a governance question.\nLimit who can edit gates to the owning group and agree a lightweight review for changes, so\nstandards are not weakened quietly to get a release out.\n\n## 3.9 Levels of gates\nwhy: Different projects carry different risk. Whether the gates reflect that, and by a clear rule, shows how deliberate the approach is.\nMost organisations benefit from two or three documented levels (for example standard, strict for critical services, relaxed for legacy code) with a clear rule\nfor which projects use which. One gate for everything is simple but cannot reflect different risk; many ad-hoc gates are hard to govern.\n\nSee: [Quality gates](https://docs.sonarsource.com/sonarqube-server/quality-standards-administration/managing-quality-gates/introduction-to-quality-gates)\n\n# 4. Quality Profiles\n\n## 4.1 Copied profiles\nwhy: A profile copied from Sonar way stops receiving new rules, so it affects how current the analysis is.\nProfiles were copied from Sonar way rather than extended, so they stopped receiving new rules at the\nmoment they were copied.\n\n- Replace each copy with a profile that **extends** Sonar way, then re-apply the deliberate changes.\n- Review the missing rules: they are usually unintentional.\n- Put a profile review on the calendar after each upgrade.\n\nSee: [Quality profiles](https://docs.sonarsource.com/sonarqube-server/quality-standards-administration/managing-quality-profiles/introduction)\n\n## 4.2 Number of profiles\nwhy: The number of profiles shows how consistent the rule set is across teams and how much there is to maintain.\nRemove unused profiles and consolidate near-duplicates. Aim for one profile per language, plus\nexceptions only where there is a documented reason.\n\n## 4.3 Profile hierarchy\nwhy: A hierarchy lets a rule change be made once and flow down, which keeps profiles consistent and cheap to maintain.\nWhere several profiles exist for a language, organise them as a parent profile with children that\ninherit from it, so a rule change is made once and flows down.\n\n# 5. Projects\n\n## 5.1 Stale projects\nwhy: Projects that are no longer analysed dilute reports and, if retired, use licence capacity for no benefit.\nMany projects have not been analysed in over four weeks. For each one decide: still active (fix the\npipeline), or retired (delete it to free licence LOC and remove noise from reporting).\n\n## 5.2 Recency of analysis\nwhy: How recent the latest analysis is shows whether analysis is part of everyday delivery.\nThe most recent analysis is old, which suggests analysis is not part of everyday delivery. See 1.4.\n\n## 5.3 Large projects and performance\nwhy: Analysis time affects how often teams are willing to analyse, so performance on the largest projects matters for adoption.\nAnalysis of the largest projects is slow. Review exclusions (generated code, vendored libraries,\ntest data), scanner memory and CI caching, and consider splitting a monorepo into separate projects.\n\n## 5.4 New Code definition\nwhy: The New Code definition decides what counts as new code, and therefore what a gate holds teams to.\nThe New Code definition does not match how the team ships.\n\n- **Previous version** only works if the version changes at each release.\n- Otherwise use **Reference branch** for feature-branch workflows, or **Number of days** matched to the sprint (for example 30).\n- A very large New Code period makes the gate behave like an overall-code gate.\n\nSee: [New Code](https://docs.sonarsource.com/sonarqube-server/project-administration/adjusting-analysis/configuring-new-code-calculation)\n\n## 5.5 Branch analysis\nwhy: Analysing more than the main branch finds issues before they reach it. It also affects which edition features are needed.\nOnly the main branch is analysed. Analyse long-lived and release branches too (commercial editions),\nso issues are found before merging.\n\n## 5.6 Analysis frequency and versioning\nwhy: Regular analysis with meaningful versions makes trends, the Activity history and the New Code period reliable.\nAnalysis is irregular or the project version never changes. Analyse on every push, and pass the real\nrelease version with `sonar.projectVersion` so the Activity tab and New Code definition are meaningful.\n\n## 5.7 Project permissions\nwhy: How project access is granted decides how easy it is to review who can see and change each project.\nProject permissions are granted to individual users. Grant them to groups that match team ownership,\nideally through a permission template or DevOps platform sync.\n\nSee: [Project permissions](https://docs.sonarsource.com/sonarqube-server/project-administration/setting-project-permissions)\n\n## 5.8 Project-level gate overrides\nwhy: Projects that deviate from the default gate may have good reasons. Knowing the reasons shows whether the standard is applied consistently.\nSome projects use their own gate instead of the default. Check each override is justified and\ndocumented; unexplained overrides are usually a way around a failing gate.\n\n# 6. Reporting\n\n## 6.1 Portfolios and Applications\nwhy: Portfolios and Applications give leadership an aggregated view. Whether they exist and who maintains them shows who the reporting is for.\nPortfolios or Applications are not used, or have no clear owner. Set up portfolios that mirror the\norganisation (business unit, product, team) and name who maintains them and who reads them.\n\nSee: [Managing portfolios](https://docs.sonarsource.com/sonarqube-server/project-administration/managing-portfolios)\n\n## 6.2 Portfolio selection\nwhy: How portfolios are populated decides whether they stay accurate as projects are added and retired.\nPortfolios are populated by hand, so they drift out of date. Switch to regular-expression or tag\nselection so new projects join the right portfolio automatically. This depends on a consistent\nproject key convention (2.6).\n\n## 6.3 Other reporting\nwhy: Stakeholders often want the data in tools they already use. How results leave Sonar shows whether they reach those people.\nResults do not leave the Sonar UI. If stakeholders need data elsewhere, use the Web API or webhooks to feed existing dashboards rather than manual exports.\n\nSee: [Web API](https://docs.sonarsource.com/sonarqube-server/extension-guide/web-api)\n\n## 6.4 Use of reports\nwhy: Reports only influence decisions if someone reads them on a schedule. The cadence and audience show whether they do.\nPortfolios and applications exist but are not refreshed regularly, so they cannot drive decisions. Check that member projects are analysed often,\nthen agree a regular review (for example monthly) with a named audience and two or three metrics that matter to them.\n\nSee: [Managing portfolios](https://docs.sonarsource.com/sonarqube-server/project-administration/managing-portfolios)\n\n# 7. AI usage\n\n## 7.1 AI in the process\nwhy: AI-assisted development changes how much code is produced and how it is reviewed. Where it is used tells you where verification matters most.\nNothing in the configuration shows AI-assisted development yet, though adoption usually grows quickly. Ask which assistants teams use today.\nAI-generated code needs the same verification as human code, so it helps to plan where Sonar sits in that workflow.\n\nSee: [AI Code Assurance](https://docs.sonarsource.com/sonarqube-server/quality-standards-administration/ai-code-assurance/monitor-projects-with-ai-code)\n\n## 7.2 Which AI\nwhy: An inventory of AI tools shows how much code they generate and which workflows need verification.\nAsk which AI tools are in use (assistants, agents, review bots). An inventory matters because each tool changes how much code is generated and how it should be verified.\n\n## 7.3 How AI is used\nwhy: The way AI is used, from autocomplete to agents, changes where in the workflow code should be checked.\nAutocomplete, agentic coding, review and remediation each change where Sonar should sit in the workflow, from the IDE to the pull request to the pipeline.\n\n## 7.4 AI initiatives\nwhy: Planned AI programmes are the best moment to build verification in, before working habits are set.\nIf an AI programme is planned, bring in how Sonar verifies AI-generated code early. It is much easier to add a verification step before habits form than afterwards.\n\n## 7.5 Awareness of Sonar AI features\nwhy: Sonar offers features for AI-generated code. Knowing whether the team is aware of them shows what could be adopted.\nNo Sonar AI feature is switched on. Review AI Code Assurance (labelling projects that contain AI code and applying a stricter gate), AI CodeFix, the SonarQube MCP Server and the agent features.\n\nSee: [Enable AI CodeFix](https://docs.sonarsource.com/sonarqube-server/project-administration/ai-features/enable-ai-codefix)\n\n## 7.6 Demo or enablement session\nwhy: A short session on the team's own AI use case is a practical way to judge whether these features fit.\nA short session focused on the team's own AI use case is the quickest way to see whether these features fit.\n\n# 8. Advanced Security\n\n## 8.1 Awareness of SCA\nwhy: Dependency risk is a major source of vulnerabilities. Awareness of software composition analysis shows whether it is being addressed.\nAdvanced Security (software composition analysis) is not enabled. It covers vulnerable dependencies, licence risk and SBOMs in the same workflow as code analysis.\nWorth asking whether anyone is looking at dependency risk today.\n\nSee: [Advanced Security](https://docs.sonarsource.com/sonarqube-server/advanced-security/introduction)\n\n## 8.2 Open source security initiatives\nwhy: Initiatives such as audits, customer requirements or regulation usually drive and fund security work, so they shape priorities.\nAsk what drives dependency risk decisions today and whether an audit, customer requirement or regulation is coming. Those are usually what funds the work.\n\n## 8.3 Security ownership\nwhy: The people who decide on security findings are the audience for security results and approvals of related gate changes.\nKnowing who decides on security findings tells you who should see Sonar's security results, and who can approve changes to security-related gate conditions.\n\n## 8.4 SCA demo\nwhy: Trying software composition analysis on a real project is the clearest way to judge its value.\nTrying SCA on one of the team's own projects is more convincing than a presentation.\n";
const PAGE = "(() => {\n\"use strict\";\n// ---- packages/compat/python.ts\nconst __m0 = (() => {\n// Python behaviour the sheet port depends on: truthiness, rounding and text formatting.\n// Pure: no node: imports, because the dashboard page bundles it too.\n\n/** Python truthiness: an empty list or object is false. */\nfunction truthy(value         )          {\n  if (Array.isArray(value)) return value.length > 0;\n  if (value !== null && typeof value === \"object\") return Object.keys(value).length > 0;\n  return Boolean(value);\n}\n\n/** `a or b or c`: the first truthy value, else the last one. */\n                                                         \n                                                                                   \nfunction or(...values           )          {\n  return values.find(truthy) ?? values[values.length - 1];\n}\n\n/** `obj.get(key, fallback)`: the fallback applies only when the key is absent. */\n                                                                                                         \n                                                                                                                                          \nfunction get(obj         , key             , fallback          = null)          {\n  return obj && Object.prototype.hasOwnProperty.call(obj, key) ? (obj                                )[key] : fallback;\n}\n\n/** `f\"{x:.{digits}f}\"`: exact ties go to the even digit, unlike Number.toFixed. */\nfunction fixed(x        , digits        )         {\n  const [whole, fraction] = Math.abs(x).toFixed(100).split(\".\");\n  const rest = fraction.slice(digits);\n  let kept = BigInt(whole + fraction.slice(0, digits));\n  const half = \"5\".padEnd(rest.length, \"0\");\n  if (rest > half || (rest === half && kept % 2n === 1n)) kept += 1n;\n  const text = kept.toString().padStart(digits + 1, \"0\");\n  const sign = x < 0 ? \"-\" : \"\";\n  return sign + (digits ? `${text.slice(0, -digits)}.${text.slice(-digits)}` : text);\n}\n\n/** `round(x)`: half to even. */\nfunction round(x        )         {\n  return Number(fixed(x, 0));\n}\n\n/** `f\"{x:g}\"` for the small numbers used here. */\nfunction general(x        )         {\n  return String(Number(x.toPrecision(6)));\n}\n\n/** `f\"{n:,}\"` */\nfunction commas(n        )         {\n  const text = String(n);\n  const start = text.startsWith(\"-\") ? 1 : 0;\n  let end = start;\n  while (end < text.length && text[end] >= \"0\" && text[end] <= \"9\") end++;\n  let whole = text.slice(start, end);\n  for (let at = whole.length - 3; at > 0; at -= 3) whole = `${whole.slice(0, at)},${whole.slice(at)}`;\n  return text.slice(0, start) + whole + text.slice(end);\n}\n\n/** `s.rstrip(chars)`. A loop, because a regex such as /x+$/ backtracks badly on long runs. */\nfunction rstrip(text        , chars        )         {\n  let end = text.length;\n  while (end > 0 && chars.includes(text[end - 1])) end--;\n  return text.slice(0, end);\n}\n\n/** `s.strip(chars)` */\nfunction strip(text        , chars        )         {\n  let start = 0;\n  while (start < text.length && chars.includes(text[start])) start++;\n  return rstrip(text.slice(start), chars);\n}\n\n/** `repr(value)` */\nfunction repr(value         )         {\n  if (typeof value === \"string\") {\n    const quote = value.includes(\"'\") && !value.includes('\"') ? '\"' : \"'\";\n    const body = value.replaceAll(\"\\\\\", \"\\\\\\\\\").replaceAll(\"\\n\", \"\\\\n\").replaceAll(\"\\r\", \"\\\\r\").replaceAll(\"\\t\", \"\\\\t\");\n    return quote + (quote === \"'\" ? body.replaceAll(\"'\", \"\\\\'\") : body) + quote;\n  }\n  if (Array.isArray(value)) return `[${value.map(repr).join(\", \")}]`;\n  if (value !== null && typeof value === \"object\") {\n    return `{${Object.entries(value).map(([k, v]) => `${repr(k)}: ${repr(v)}`).join(\", \")}}`;\n  }\n  return str(value);\n}\n\n/** `str(value)` */\nfunction str(value         )         {\n  if (value === null || value === undefined) return \"None\";\n  if (typeof value === \"boolean\") return value ? \"True\" : \"False\";\n  return typeof value === \"object\" ? repr(value) : String(value);\n}\n\n/** `html.escape(value)` */\nfunction escapeHtml(value        )         {\n  return value.replaceAll(\"&\", \"&amp;\").replaceAll(\"<\", \"&lt;\").replaceAll(\">\", \"&gt;\").replaceAll('\"', \"&quot;\").replaceAll(\"'\", \"&#x27;\");\n}\n\nfunction lines(text        )           {\n  const out = text.split(/\\r\\n|\\r|\\n/);\n  if (out[out.length - 1] === \"\") out.pop();\n  return out;\n}\n\nfunction compare                           (a   , b   )         {\n  return a < b ? -1 : a > b ? 1 : 0;\n}\n\n/** `Counter`: counts in first-seen order. */\nfunction count   (items     )                 {\n  const out = new Map           ();\n  for (const item of items) out.set(item, (out.get(item) ?? 0) + 1);\n  return out;\n}\n\n/** `Counter.most_common()`: highest count first, ties in first-seen order. */\nfunction mostCommon   (counter                )                {\n  return [...counter].sort((a, b) => b[1] - a[1]);\n}\n\n/** sum() of floats as Python 3.12+ does it (Neumaier compensation): a plain loop can differ in the last digit. */\nfunction sum(values          )         {\n  let total = 0;\n  let lost = 0;\n  for (const value of values) {\n    const next = total + value;\n    lost += Math.abs(total) >= Math.abs(value) ? total - next + value : value - next + total;\n    total = next;\n  }\n  return total + lost;\n}\nreturn { truthy, or, get, fixed, round, general, commas, rstrip, strip, repr, str, escapeHtml, lines, compare, count, mostCommon, sum };\n})();\n\n// ---- packages/scoring/lib/score.ts\nconst __m1 = (() => {\n// The sheet's scoring, level logic and action plan. Pure: the dashboard page bundles this same file.\nconst { compare, fixed, get, lines, or, repr, round, str, sum, truthy } = __m0;\n                                                                                                                                \n                                           \n\nconst VALUE                                  = { Yes: 1, Partial: 0.5, No: 0 };\nconst SPELLINGS                         = { yes: \"Yes\", no: \"No\", partial: \"Partial\", \"n/a\": \"N/A\", na: \"N/A\" };\nconst LEVELS                         = { 2: \"Foundation\", 3: \"Automated\", 4: \"Enforced\", 5: \"Governed\" };\nconst STALE_DAYS = 28;\nconst MIN_ANALYSED = 3; // fewer analysed projects than this and the score describes configuration, not practice\n\n                   \n                                                                                                                           \n                                                                                             \n                                                                  \n  \n\n/** Normalise an answers.toml value. null means the question was left blank. */\nfunction manualAnswer(ref        , value         )         {\n  if (value === null || value === undefined) return null;\n  if (typeof value === \"boolean\") return value ? \"Yes\" : \"No\";\n  if (typeof value === \"string\") {\n    if (!value.trim()) return null;\n    const spelled = SPELLINGS[value.trim().toLowerCase()];\n    if (spelled) return spelled;\n  }\n  throw new RangeError(`[${ref}]: answer ${repr(value)} is not one of \"Yes\", \"Partial\", \"No\" or \"N/A\"`);\n}\n\n/** The note of an answers.toml block. Older versions stored free-text answers as \"text\": keep them as notes. */\nfunction noteOf(entry          )         {\n  return ([\"text\", \"notes\"]         ).map((k) => str(or(get(entry, k), \"\")).trim()).filter(Boolean).join(\" · \");\n}\n\nfunction rating(score               )                {\n  return score === null ? null : score >= 0.8 ? \"Strong\" : score >= 0.5 ? \"Developing\" : \"Weak\";\n}\n\n/** The sheet's domain band, 1 to 5. */\nfunction band(score               )                {\n  return score === null ? null : score < 0.2 ? 1 : score < 0.4 ? 2 : score < 0.6 ? 3 : score < 0.8 ? 4 : 5;\n}\n\nfunction focus(score               )                {\n  return score === null ? null : score < 0.6 ? \"Yes – prioritise\" : \"No\";\n}\n\nfunction firstLink(text        )                {\n  return /\\]\\((https:\\/\\/docs\\.sonarsource\\.com[^)\\s]*)\\)/.exec(text)?.[1] ?? null;\n}\n\n/** The answers.toml block of one question. */\nfunction block(manual           , ref     )           {\n  const man           = or(get(manual, ref), {});\n  if (typeof man !== \"object\" || Array.isArray(man)) throw new RangeError(`[${ref}]: expected a block with answer = \"...\", got ${repr(man)}`);\n  return man;\n}\n\n/** 0 to 1, reverse-scored questions inverted; null when the answer does not count. */\nfunction points(answer               , reverse         )                {\n  const value = answer === null ? undefined : VALUE[answer];\n  if (value === undefined) return null;\n  return reverse ? 1 - value : value;\n}\n\nfunction statusOf(score               , answer               )         {\n  if (score !== null) return \"scored\";\n  return answer === \"N/A\" ? \"na\" : \"unanswered\";\n}\n\n/** One row per question. status: scored, na, or unanswered (blank, so not in the score).\n *  manual is answers.toml: entries the app wrote carry source = \"provided\", hand-written ones are shown as \"override\". */\nfunction buildRows(questions            , auto                   , manual           ,\n  advice                        , why                         = {}, titles                         = {})        {\n  return questions.map(([ref, domain, sub, question, flags, looks]) => {\n    const fl = flags.split(\" \").filter(Boolean);\n    let [answer, evidence] = auto[ref] ?? [null, \"\"];\n    let source         = fl.includes(\"H\") ? \"heuristic\" : \"auto\";\n    const man = block(manual, ref);\n    const notes = noteOf(man);\n    const given = manualAnswer(ref, get(man, \"answer\"));\n    if (given) [answer, source] = [given, man.source === \"provided\" ? \"provided\" : \"override\"];\n    const reverse = fl.includes(\"R\");\n    const score = points(answer, reverse);\n    const status = statusOf(score, answer);\n    if (status === \"unanswered\") source = \"not visible\";\n    const gate = fl.find((f) => f.startsWith(\"G\"));\n    const text = advice[ref] ?? \"\";\n    return { ref, domain, sub, question, answer, evidence, notes, source, reverse, score, status, looks,\n      gate: gate ? Number(gate.slice(1)) : null, link: firstLink(text), advice: score !== null && score < 1 ? text : \"\",\n      title: titles[ref] || question, why: status === \"unanswered\" ? (why[ref] ?? \"\") : \"\" };\n  });\n}\n\n                                                                                                                             \n                                              \n\n/** One domain or sub-area, scored as the sheet does: earned / applicable. */\nfunction tally(rows       )        {\n  const scored = rows.filter((r) => r.status === \"scored\").map((r) => r.score );\n  const points = sum(scored);\n  const score = scored.length ? points / scored.length : null;\n  return { sum: points, n: scored.length, total: rows.length, unanswered: rows.filter((r) => r.status === \"unanswered\").length,\n    score, rating: rating(score), band: band(score), focus: focus(score) };\n}\n\nfunction grouped                            (rows       , key   )                     {\n  const out = new Map               ();\n  for (const r of rows) {\n    if (!out.has(r[key])) out.set(r[key], []);\n    out.get(r[key]) .push(r);\n  }\n  return out;\n}\n\n/** analysed = number of projects with at least one analysis (null when the project list is unknown).\n *  total_score is the sheet's Code Trust Score (sum of the domain scores, out of out_of); score is the health score. */\nfunction summarise(rows       , analysed                = null) {\n  const domains = new Map                                              ();\n  for (const [name, mine] of grouped(rows, \"domain\")) {\n    domains.set(name, { ...tally(mine), subs: new Map([...grouped(mine, \"sub\")].map(([s, x]) => [s, tally(x)])) });\n  }\n  const inScope = [...domains.values()].filter((d) => d.score !== null).map((d) => d.score );\n  const totalScore = sum(inScope);\n  const outOf = inScope.length;\n  const score = outOf ? totalScore / outOf : null;\n  let level = 2;\n  let blocked             = null;\n  for (const r of rows.filter((x) => x.gate).sort((a, b) => a.gate  - b.gate )) {\n    if (r.score === 1 && blocked === null) level = r.gate ;\n    else if (blocked === null) blocked = r;\n  }\n  const scored = rows.filter((r) => r.status === \"scored\");\n  const unanswered = rows.filter((r) => r.status === \"unanswered\").length;\n  const provisional = score !== null && analysed !== null && analysed < MIN_ANALYSED;\n  return { score, total_score: outOf ? totalScore : null, out_of: outOf, points: scored.reduce((a, r) => a + r.score , 0),\n    applicable: scored.length, answered: rows.length - unanswered, unanswered, na: rows.filter((r) => r.status === \"na\").length,\n    total: rows.length, provided: scored.filter((r) => r.source === \"provided\").length,\n    rating: (provisional ? \"Provisional\" : rating(score))                                 , provisional, analysed, domains, level, level_name: LEVELS[level] ?? \"\",\n    next_level: blocked ? blocked.gate : null, next_name: blocked ? (LEVELS[blocked.gate ] ?? \"\") : \"\", blocked: blocked               };\n}\n\n                                                   \n\n/** What a change of answers did, for the person who made it. */\nfunction changeText(before         , after         )         {\n  const [old, fresh] = [headline(before), headline(after)];\n  let text = old !== fresh ? `Updated: score ${old} → ${fresh}` : `Updated: score unchanged at ${fresh}`;\n  if (before.level !== after.level) text += `, maturity level ${before.level} → ${after.level}`;\n  return text;\n}\n\n/** '5.42 / 8', the way the sheet states the Code Trust Score. */\nfunction headline(s         )         {\n  return s.total_score === null ? \"n/a\" : `${fixed(s.total_score, 2)} / ${s.out_of}`;\n}\n\nfunction progress(s         )         {\n  const final = !s.unanswered ? \"the score is final.\" : \"the score is final when all are answered.\";\n  return `${s.answered} of ${s.total} questions answered; ${final}`;\n}\n\n/** Highest-impact actions: gate blockers first (in level order), then weak domains, then by score gap. */\nfunction actionPlan(rows       , summary         , limit = 8) {\n  const items                                                                           = [];\n  for (const r of rows) {\n    if (r.status !== \"scored\" || r.score  >= 1) continue;\n    const d = summary.domains.get(r.domain) ;\n    let tier = 2;\n    let why = \"Closes the largest remaining gaps\";\n    if (r.gate) [tier, why] = [0, `Needed for level ${r.gate} (${LEVELS[r.gate] ?? \"\"})`];\n    else if (d.rating === \"Weak\") [tier, why] = [1, `${r.domain} is a weak area`];\n    items.push({ key: [tier, r.gate ?? 0, -(1 - r.score ), d.score ?? 1, r.ref], why, r });\n  }\n  items.sort((a, b) => {\n    for (let i = 0; i < a.key.length; i++) if (a.key[i] !== b.key[i]) return compare(a.key[i]          , b.key[i]          );\n    return 0;\n  });\n  return items.slice(0, limit).map(({ why, r }) => ({ ref: r.ref, title: r.question, answer: r.answer, domain: r.domain, reason: why,\n    evidence: r.evidence, advice: r.advice, link: r.link, gate: r.gate }));\n}\n\n/** Three plain-English lines for the overview. */\nfunction meaning(s         )           {\n  if (s.score === null) {\n    return [\"Nothing could be scored from the API with this token.\", \"Use an administrator token to read permissions, users and settings.\", \"\"];\n  }\n  const first = `Code Trust Score ${headline(s)} (health score ${round(s.score * 100)}%, ${(s.rating ?? \"\").toLowerCase()}). ${progress(s)}`;\n  let lead           = [];\n  if (s.provisional) {\n    const n = s.analysed;\n    lead = [n === 0 ? \"Analysis has not started: no project has been analysed yet.\"\n      : `Analysis is too thin to judge: only ${n} project(s) analysed (at least ${MIN_ANALYSED} are needed for a meaningful read).`,\n    `Provisional Code Trust Score ${headline(s)}. ${progress(s)} It reflects configuration and defaults, not how the tool is used. Do not read it as maturity.`];\n  }\n  const scored = [...s.domains].filter(([, d]) => d.score !== null);\n  const best = scored.reduce((a, b) => (b[1].score  > a[1].score  ? b : a), scored[0]);\n  const worst = scored.reduce((a, b) => (b[1].score  < a[1].score  ? b : a), scored[0]);\n  const second = best[0] !== worst[0]\n    ? `Strongest area: ${best[0]} (${round(best[1].score  * 100)}%). Biggest opportunity: ${worst[0]} (${round(worst[1].score  * 100)}%).`\n    : `Only ${best[0]} could be scored (${round(best[1].score  * 100)}%).`;\n  const b = s.blocked;\n  const third = b ? `You are at level ${s.level} (${s.level_name}). The next step is level ${b.gate}: ${b.question}`\n    : `You have passed every maturity check (level ${s.level}, ${s.level_name}).`;\n  return lead.length ? [...lead, second, third] : [first, second, third];\n}\n\nconst FINDING = [\"ref\", \"domain\", \"sub\", \"title\", \"question\", \"looks\", \"answer\", \"status\", \"score\", \"source\", \"evidence\", \"notes\",\n  \"advice\", \"why\", \"link\", \"gate\"]         ;\n\n/** Everything the dashboard shows, as plain data (embedded in the page and exportable). */\nfunction results(customer        , rows       , s         , facts         , plan                               , generated        ) {\n  const scores = (x       ) => ({ score: x.score, rating: x.rating ?? \"not scored\", band: x.band, focus: x.focus, points: x.sum,\n    scored: x.n, total: x.total, unanswered: x.unanswered });\n  return {\n    customer, generated, facts,\n    summary: { codeTrustScore: s.total_score, outOf: s.out_of, healthScore: s.score, score: s.score, rating: s.rating, level: s.level,\n      levelName: s.level_name, nextLevel: s.next_level, points: s.points, scored: s.applicable, answered: s.answered,\n      unanswered: s.unanswered, notApplicable: s.na, total: s.total, blocker: s.blocked ? s.blocked.ref : null,\n      domains: [...s.domains].map(([name, d]) => ({ name, ...scores(d), subAreas: [...d.subs].map(([sub, x]) => ({ name: sub, ...scores(x) })) })) },\n    actionPlan: plan,\n    findings: rows.map((r) => Object.fromEntries(FINDING.map((k) => [k, r[k]]))),\n  };\n}\nreturn { LEVELS, STALE_DAYS, manualAnswer, noteOf, rating, band, focus, buildRows, summarise, changeText, headline, progress, actionPlan, meaning, results };\n})();\n\n// ---- packages/scoring/score.ts\nconst __m2 = (() => {\n\nreturn { actionPlan: __m1.actionPlan, band: __m1.band, buildRows: __m1.buildRows, changeText: __m1.changeText, focus: __m1.focus, headline: __m1.headline, LEVELS: __m1.LEVELS, manualAnswer: __m1.manualAnswer, meaning: __m1.meaning, noteOf: __m1.noteOf, progress: __m1.progress, rating: __m1.rating, results: __m1.results, STALE_DAYS: __m1.STALE_DAYS, summarise: __m1.summarise };\n})();\n\n// ---- packages/toml/lib/toml.ts\nconst __m3 = (() => {\n// TOML for answers.toml (Node has no parser and the tool takes no dependencies). Pure: the dashboard page writes it too.\nconst { str, truthy } = __m0;\n                                                       \n\n                                                                            \n                                                     \n\nconst EXAMPLE = `# Optional. The report is complete without this file.\n# Use it to override an automated answer or to answer a question the API cannot see.\n# An answer here always wins and is shown as \"override\". Re-run with --offline to apply it.\n#\n# [\"2.6\"]\n# answer = \"Yes\"            # \"Yes\" | \"Partial\" | \"No\" | \"N/A\"\n# notes = \"Convention is <team>_<repo>; outliers are legacy.\"\n`;\n\nconst tomlValue = (value         ) =>\n  typeof value === \"boolean\" ? String(value) : JSON.stringify(str(value)).replaceAll(\"\\x7f\", \"\\\\u007f\");\nconst tomlKey = (key        ) => (/^[A-Za-z0-9_-]+$/.test(key) ? key : tomlValue(key));\n\n/** The text of answers.toml. Comments added by hand are not kept. */\nfunction answersToml(overrides           )         {\n  const blocks = Object.entries(overrides)\n    .filter(([, entry]) => entry && typeof entry === \"object\" && !Array.isArray(entry) && truthy(entry))\n    .map(([ref, entry]) => `\\n[${tomlValue(ref)}]\\n` + Object.entries(entry          ).map(([k, v]) => `${tomlKey(k)} = ${tomlValue(v)}\\n`).join(\"\"));\n  return EXAMPLE + blocks.join(\"\");\n}\n\nconst ESCAPES                         = { b: \"\\b\", t: \"\\t\", n: \"\\n\", f: \"\\f\", r: \"\\r\", '\"': '\"', \"\\\\\": \"\\\\\" };\nconst BARE = /[A-Za-z0-9_-]/;\n\n/** The number a bare word spells, or null. */\nfunction asNumber(digits        )                {\n  if (/^(0x[0-9A-Fa-f]+|0o[0-7]+|0b[01]+)$/.test(digits)) return Number(digits);\n  if (/^[+-]?(0|[1-9]\\d*)(\\.\\d+)?([eE][+-]?\\d+)?$/.test(digits)) return Number(digits);\n  if (!/^[+-]?(inf|nan)$/.test(digits)) return null;\n  if (digits.endsWith(\"nan\")) return Number.NaN;\n  return digits.startsWith(\"-\") ? -Infinity : Infinity;\n}\n\nfunction parseToml(source        )            {\n  const text = source.replaceAll(\"\\r\\n\", \"\\n\");\n  let at = 0;\n  const root            = Object.create(null);\n  const declared = new Set        (); // tables named by a [header]: not to be declared twice\n  const closed = new Set        (); // inline tables: nothing is added to them afterwards\n\n  const fail = (what        )        => {\n    const before = text.slice(0, at).split(\"\\n\");\n    throw new RangeError(`${what} (at line ${before.length}, column ${before.at(-1) .length + 1})`);\n  };\n  const eat = (token        ) => (text.startsWith(token, at) ? ((at += token.length), true) : false);\n  const expect = (token        ) => eat(token) || fail(`Expected \"${token}\"`);\n  const spaces = () => { while (text[at] === \" \" || text[at] === \"\\t\") at++; };\n  const comment = () => { if (text[at] === \"#\") while (at < text.length && text[at] !== \"\\n\") at++; };\n  /** Whitespace, comments and newlines. */\n  const blank = () => { for (;;) { spaces(); comment(); if (!eat(\"\\n\")) return; } };\n  const isTable = (v         )                 => v !== null && typeof v === \"object\" && !Array.isArray(v);\n\n  /** The character of a \\\\uXXXX or \\\\UXXXXXXXX escape, whose digits start here. */\n  const unicode = (size        )         => {\n    const hex = text.slice(at, at + size);\n    const code = /^[0-9A-Fa-f]+$/.test(hex) && hex.length === size ? Number.parseInt(hex, 16) : Number.NaN;\n    if (!(code <= 0x10ffff) || (code >= 0xd800 && code <= 0xdfff)) fail(\"Invalid unicode escape\");\n    at += hex.length;\n    return String.fromCodePoint(code);\n  };\n\n  /** What follows a backslash in a basic string. */\n  const escape = (multi         )         => {\n    const e = text[at++];\n    if (e in ESCAPES) return ESCAPES[e];\n    if (e === \"u\") return unicode(4);\n    if (e === \"U\") return unicode(8);\n    if (!multi || !/^[ \\t]*\\n/.test(text.slice(at - 1))) return fail(\"Invalid escape\");\n    at--; // a backslash at the end of a line swallows the line break and the indentation\n    while (\" \\t\\n\".includes(text[at] ?? \"x\")) at++;\n    return \"\";\n  };\n\n  const allowed = (c        , multi         ) => {\n    if (c === \"\\n\" && !multi) fail(\"Unterminated string\");\n    if (c < \" \" && c !== \"\\t\" && c !== \"\\n\") fail(\"Illegal character in a string\");\n  };\n\n  /** Past the closing quotes of a multi-line string: any quotes beyond the three belong to it. */\n  const closing = (quote        )         => {\n    let extra = \"\";\n    at += 3;\n    while (text[at] === quote) { extra += quote; at++; }\n    return extra;\n  };\n\n  const string = ()         => {\n    const quote = text[at];\n    const multi = eat(quote.repeat(3));\n    if (!multi) at++;\n    else eat(\"\\n\");\n    let out = \"\";\n    for (;;) {\n      if (at >= text.length) fail(\"Unterminated string\");\n      if (multi && text.startsWith(quote.repeat(3), at)) return out + closing(quote);\n      const c = text[at++];\n      if (!multi && c === quote) return out;\n      allowed(c, multi);\n      out += c === \"\\\\\" && quote !== \"'\" ? escape(multi) : c;\n    }\n  };\n\n  const key = ()           => {\n    const parts           = [];\n    do {\n      spaces();\n      if (text[at] === '\"' || text[at] === \"'\") parts.push(string());\n      else {\n        const start = at;\n        while (BARE.test(text[at] ?? \"\")) at++;\n        if (start === at) fail(\"Invalid statement\");\n        parts.push(text.slice(start, at));\n      }\n      spaces();\n    } while (eat(\".\"));\n    return parts;\n  };\n\n  const descend = (from           , parts          )            => {\n    let table = from;\n    for (const part of parts) {\n      let next            = table[part] ?? (table[part] = Object.create(null)             );\n      if (Array.isArray(next)) next = next.at(-1) ;\n      if (!isTable(next) || closed.has(next)) return fail(\"Cannot overwrite a value\");\n      table = next;\n    }\n    return table;\n  };\n\n  const assign = (table           ) => {\n    const parts = key();\n    expect(\"=\");\n    spaces();\n    const target = descend(table, parts.slice(0, -1));\n    const name = parts.at(-1) ;\n    if (name in target) fail(\"Cannot overwrite a value\");\n    target[name] = value();\n  };\n\n  const array = ()              => {\n    const items              = [];\n    for (;;) {\n      blank();\n      if (eat(\"]\")) return items;\n      items.push(value());\n      blank();\n      if (!eat(\",\")) { expect(\"]\"); return items; }\n    }\n  };\n\n  const inlineTable = ()            => {\n    const table            = Object.create(null);\n    spaces();\n    if (!eat(\"}\")) {\n      do { spaces(); assign(table); spaces(); } while (eat(\",\"));\n      expect(\"}\");\n    }\n    closed.add(table);\n    return table;\n  };\n\n  /** A boolean, number, date or time. */\n  const scalar = ()            => {\n    const word = /^[^\\s,\\]}#]+( \\d\\d:[^\\s,\\]}#]+)?/.exec(text.slice(at))?.[0] ?? \"\";\n    at += word.length;\n    if (word === \"true\" || word === \"false\") return word === \"true\";\n    const digits = word.replace(/(?<=[0-9A-Fa-f])_(?=[0-9A-Fa-f])/g, \"\");\n    const number = asNumber(digits);\n    if (number !== null) return number;\n    if (/^(\\d{4}-\\d\\d-\\d\\d([Tt ]\\d\\d:\\d\\d:\\d\\d(\\.\\d+)?([Zz]|[+-]\\d\\d:\\d\\d)?)?|\\d\\d:\\d\\d:\\d\\d(\\.\\d+)?)$/.test(word)) return word;\n    at -= word.length;\n    return fail(\"Invalid value\");\n  };\n\n  const value = ()            => {\n    const c = text[at];\n    if (c === '\"' || c === \"'\") return string();\n    if (eat(\"[\")) return array();\n    if (eat(\"{\")) return inlineTable();\n    return scalar();\n  };\n\n  /** A [table] or [[array of tables]] header, after its first bracket: the table that the following lines fill. */\n  const header = ()            => {\n    const many = eat(\"[\");\n    const parts = key();\n    expect(many ? \"]]\" : \"]\");\n    const parent = descend(root, parts.slice(0, -1));\n    const name = parts.at(-1) ;\n    if (many) {\n      const list = (parent[name] ??= []);\n      if (!Array.isArray(list)) return fail(\"Cannot overwrite a value\");\n      const table            = Object.create(null);\n      list.push(table);\n      return table;\n    }\n    const table = descend(parent, [name]);\n    if (declared.has(table)) fail(\"Cannot declare a table twice\");\n    declared.add(table);\n    return table;\n  };\n\n  let table = root;\n  for (;;) {\n    blank();\n    if (at >= text.length) break;\n    if (eat(\"[\")) table = header();\n    else assign(table);\n    spaces();\n    comment();\n    if (at < text.length) expect(\"\\n\");\n  }\n  return plain(root)             ;\n}\n\n/** Ordinary objects with own properties only (a \"__proto__\" key stays a plain key). */\nfunction plain(value           )            {\n  if (Array.isArray(value)) return value.map(plain);\n  if (value === null || typeof value !== \"object\") return value;\n  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]));\n}\nreturn { EXAMPLE, answersToml, parseToml };\n})();\n\n// ---- packages/toml/toml.ts\nconst __m4 = (() => {\n\nreturn { answersToml: __m3.answersToml, EXAMPLE: __m3.EXAMPLE, parseToml: __m3.parseToml };\n})();\n\n// ---- packages/render/lib/filter.ts\nconst __m5 = (() => {\n// Which rows a table shows: the include and exclude picks and the typed expression of each column. Pure.\n\n/** A pick: a pattern found anywhere in a value (* is a wildcard), or, when exact, one whole value. */\n                                                                         \n                                                                 \n                                             \n\nconst PAGE = 50;\nconst empty = ()               => ({ chips: [], expression: \"\" });\n\n/** Case-insensitive substring; * stands for any run of characters. No regular expression, so no backtracking. */\nfunction contains(pattern        )                             {\n  const parts = pattern.toLowerCase().split(\"*\");\n  return (value) => {\n    const text = value.toLowerCase();\n    let from = 0;\n    return parts.every((part) => {\n      const at = text.indexOf(part, from);\n      from = at + part.length;\n      return at >= 0;\n    });\n  };\n}\n\nconst matches = (chip      , value        ) => (chip.exact ? value === chip.pattern : contains(chip.pattern)(value));\n\nconst excluded = (value        , chips        ) => chips.some((c) => !c.include && matches(c, value));\n\n/** A row passes when it matches at least one include (if there is any) and no exclude. */\nfunction picked(value        , chips        )          {\n  const includes = chips.filter((c) => c.include);\n  return (!includes.length || includes.some((c) => matches(c, value))) && !excluded(value, chips);\n}\n\n/** Excluded by a pattern, which ticking the one value cannot undo: its chip has to go. */\nconst held = (value        , chips        ) => chips.some((c) => !c.include && !c.exact && matches(c, value));\n\nconst NUMBER = /^\\d+(?:\\.\\d+)?$/;\nconst OPERATORS                                                = [[\">=\", (n, v) => n >= v], [\"<=\", (n, v) => n <= v],\n  [\">\", (n, v) => n > v], [\"<\", (n, v) => n < v], [\"=\", (n, v) => n === v]];\n\n/** Number filters: 42, >100, >=100, <30, <=30 or 10-50. null when it is none of these. */\nfunction range(expression        )                                  {\n  const s = expression.replaceAll(\" \", \"\").replaceAll(\",\", \"\");\n  const ends = s.split(\"-\");\n  if (ends.length === 2 && ends.every((end) => NUMBER.test(end))) {\n    const [a, b] = ends.map(Number);\n    return (n) => n >= Math.min(a, b) && n <= Math.max(a, b);\n  }\n  const [operator, test] = OPERATORS.find(([o]) => s.startsWith(o)) ?? [\"\", (n        , v        ) => n === v];\n  const rest = s.slice(operator.length);\n  if (!NUMBER.test(rest)) return null;\n  const v = Number(rest);\n  return (n) => test(n, v);\n}\n\nfunction passes(value        , filter              , kind      )          {\n  if (!picked(value, filter.chips)) return false;\n  const expression = filter.expression.trim();\n  if (!expression) return true;\n  if (kind !== \"num\") return value.toLowerCase().includes(expression.toLowerCase());\n  const within = range(expression);\n  return !within || within(Number.parseFloat(value.replaceAll(\",\", \"\")));\n}\n\n/** The distinct values with how many rows have each, commonest first and then by value. */\nfunction distinct(values          )                     {\n  const counts = new Map                ();\n  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);\n  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], \"en\", { numeric: true }));\n}\n\n/** Add a pattern pick, replacing the same pattern picked either way. */\nfunction add(chips        , chip      )         {\n  return [...chips.filter((c) => c.pattern !== chip.pattern || c.exact !== chip.exact), chip];\n}\n\n/** Tick or untick one value. */\nfunction toggle(chips        , value        , on         )         {\n  const rest = chips.filter((c) => !(c.exact && c.pattern === value));\n  const exact = (include         )       => ({ include, pattern: value, exact: true });\n  if (on) return picked(value, rest) ? rest : [...rest, exact(true)];\n  // With other includes left, dropping this value's own include may be enough.\n  if (rest.some((c) => c.include)) return picked(value, rest) ? [...rest, exact(false)] : rest;\n  return [...chips.filter((c) => c.include || !c.exact || c.pattern !== value), exact(false)];\n}\n\nconst label = (column        , chip      ) => {\n  const pattern = chip.exact ? `\"${chip.pattern}\"` : chip.pattern;\n  return `${column}: ${chip.include ? \"+\" : \"−\"} ${pattern}`;\n};\n\n/** Filters of every table, by table title and column heading, as they are kept in the address. */\n                                                                 \n                                                                                   \n\nfunction encode(state       )         {\n  const stored         = {};\n  for (const [table, columns] of Object.entries(state)) {\n    for (const [column, f] of Object.entries(columns)) {\n      if (!f.chips.length && !f.expression) continue;\n      (stored[table] ??= {})[column] = [f.chips.map((c) => [Number(c.include), c.pattern, Number(c.exact)]), f.expression];\n    }\n  }\n  return Object.keys(stored).length ? \"f=\" + encodeURIComponent(JSON.stringify(stored)) : \"\";\n}\n\n/** The filters in an address (\"#f=…\" or \"#part&f=…\"). Anything else in it, or damaged, is no filter. */\nfunction decode(hash        )        {\n  const found = hash.slice(1).split(\"&\").find((part) => part.startsWith(\"f=\"));\n  const state        = {};\n  if (!found) return state;\n  try {\n    for (const [table, columns] of Object.entries(JSON.parse(decodeURIComponent(found.slice(2)))          )) {\n      for (const [column, [chips, expression]] of Object.entries(columns)) {\n        (state[table] ??= {})[column] = { expression: String(expression),\n          chips: chips.map(([include, pattern, exact]) => ({ include: Boolean(include), pattern: String(pattern), exact: Boolean(exact) })) };\n      }\n    }\n  } catch {\n    return {};\n  }\n  return state;\n}\nreturn { PAGE, empty, contains, excluded, picked, held, range, passes, distinct, add, toggle, label, encode, decode };\n})();\n\n// ---- packages/render/lib/picker.ts\nconst __m6 = (() => {\n// The filter popover of each table column, the chips it leaves, and the rows they hide. Runs in the browser.\n/// <reference lib=\"dom\" />\nconst { escapeHtml: esc } = __m0;\nconst { add, contains, decode, distinct, empty, encode, excluded, held, label, PAGE, passes, picked, range, toggle } = __m5;\n\n                                                                            \n\n/** Wire every table of the page. Returns what to call after some tables were drawn again. */\nfunction tableFilters()                          {\n  const state = decode(location.hash);\n  let open              = null;\n  let popover                     = null;\n\n  const all = (root                    , selector        ) => [...root.querySelectorAll             (selector)];\n  const boxes = () => all(document, \".datatable\");\n  const box = (table        ) => boxes().find((b) => b.dataset.table === table) ;\n  const heads = (b         ) => all(b, \"th\");\n  const headName = (th         ) => th.querySelector(\".head-name\") .textContent ;\n  const kind = (th             ) => th.dataset.type        ;\n  const rows = (b         ) => all(b, \"tbody tr\");\n  const values = (b         , column        ) => rows(b).map((r) => r.querySelectorAll(\"td\")[column].textContent );\n  const filterOf = (table        , column        )               => ((state[table] ??= {})[column] ??= empty());\n  const current = () => {\n    const b = box(open .table);\n    const th = heads(b)[open .column];\n    return { b, th, name: headName(th), filter: filterOf(open .table, headName(th)) };\n  };\n  const control = (selector        ) => popover .querySelector                   (selector) ;\n\n  /** Hide the rows that do not pass, and show what is filtered: count, badges, chips and the line for print. */\n  function paint(b             ) {\n    const columns = heads(b).map((th) => ({ th, name: headName(th), kind: kind(th), filter: state[b.dataset.table ]?.[headName(th)] ?? empty() }));\n    let shown = 0;\n    for (const row of rows(b)) {\n      const cells = row.querySelectorAll(\"td\");\n      row.hidden = !columns.every((c, i) => passes(cells[i].textContent , c.filter, c.kind));\n      if (!row.hidden) shown += 1;\n    }\n    b.querySelector(\".count\") .textContent = `${shown} of ${rows(b).length} rows`;\n    const chips                                                   = [];\n    columns.forEach((c, i) => {\n      const mine = c.filter.chips.map((chip, n) => ({ column: i, chip: n, text: label(c.name, chip) }));\n      const expression = c.filter.expression.trim();\n      if (expression && (c.kind !== \"num\" || range(expression))) mine.push({ column: i, chip: -1, text: `${c.name}: ${expression}` });\n      chips.push(...mine);\n      const badge = c.th.querySelector             (\".on-count\") ;\n      badge.textContent = String(mine.length);\n      badge.hidden = !mine.length;\n    });\n    const row = b.querySelector             (\".chiprow\") ;\n    row.hidden = !chips.length;\n    row.querySelector(\"td\") .innerHTML = chips.map((c) =>\n      `<button type='button' class='pickchip' data-column='${c.column}' data-remove='${c.chip}' aria-label='Remove filter ${esc(c.text)}'>` +\n      `${esc(c.text)} <span aria-hidden='true'>✕</span></button>`).join(\"\");\n    b.querySelector(\".printfilters\") .textContent = chips.length ? \"Filtered by: \" + chips.map((c) => c.text).join(\"; \") : \"\";\n  }\n\n  function remember() {\n    const first = location.hash.slice(1).split(\"&\")[0];\n    const anchor = first.startsWith(\"f=\") ? \"\" : first;\n    try {\n      history.replaceState(null, \"\", \"#\" + [anchor, encode(state)].filter(Boolean).join(\"&\"));\n    } catch {\n      // some viewers of saved files do not allow it: the filters then last as long as the page\n    }\n  }\n\n  function changed(b             ) {\n    paint(b);\n    remember();\n  }\n\n  const found = () => distinct(values(current().b, open .column)).filter(([value]) => contains(open .search)(value));\n\n  function option(value        , n        , at        , filter              , focus        )         {\n    const on = picked(value, filter.chips);\n    const locked = held(value, filter.chips) ? \" aria-disabled='true' title='Left out by a filter chip: remove the chip to bring it back'\" : \"\";\n    const tab = at === focus ? 0 : -1;\n    return `<li role='option' tabindex='${tab}' data-at='${at}' aria-selected='${on}' aria-checked='${on}'${locked}>` +\n      `<span class='box' aria-hidden='true'>${on ? \"☑\" : \"☐\"}</span><span class='value'>${esc(value)}</span><span class='n'>${n}</span></li>`;\n  }\n\n  /** The values, their pages and the two buttons: what a search or a pick changes. */\n  function list(focus = -1) {\n    const { filter } = current();\n    const matching = found();\n    const last = Math.max(0, Math.ceil(matching.length / PAGE) - 1);\n    open .page = Math.min(open .page, last);\n    const from = open .page * PAGE;\n    const shown = matching.slice(from, from + PAGE);\n    const listbox = popover .querySelector             (\"[role=listbox]\") ;\n    listbox.innerHTML = shown.map(([value, n], i) => option(value, n, i, filter, Math.max(focus, 0))).join(\"\");\n    control(\".shown\").textContent = matching.length ? `Showing ${from + 1}–${from + shown.length} of ${matching.length}` : \"No matching values\";\n    control(\"[data-act=prev]\").disabled = open .page === 0;\n    control(\"[data-act=next]\").disabled = open .page === last;\n    for (const act of [\"include\", \"exclude\"]) control(`[data-act=${act}]`).disabled = !open .search.trim();\n    if (focus >= 0) all(listbox, \"[role=option]\")[focus]?.focus();\n  }\n\n  function close(returnFocus         ) {\n    if (!open) return;\n    const button = box(open.table)?.querySelectorAll             (\".pick\")[open.column];\n    popover .remove();\n    button?.setAttribute(\"aria-expanded\", \"false\");\n    if (returnFocus) button?.focus();\n    [open, popover] = [null, null];\n  }\n\n  function show(button             ) {\n    const b = button.closest             (\".datatable\") ;\n    const column = all(b, \".pick\").indexOf(button);\n    close(false);\n    open = { table: b.dataset.table , column, search: \"\", page: 0 };\n    const { th, name, filter } = current();\n    const num = kind(th) === \"num\";\n    const expression = `<label>${num ? \"Range\" : \"Rows containing\"}<input type='text' data-expr autocomplete='off' value='${esc(filter.expression)}' ` +\n      `placeholder='${num ? \"&gt;100, &lt;30 or 10-50\" : \"text\"}'></label>`;\n    popover = document.createElement(\"div\");\n    popover.className = \"popover card noprint\";\n    popover.setAttribute(\"role\", \"dialog\");\n    popover.setAttribute(\"aria-label\", `Filter ${open.table} by ${name}`);\n    popover.innerHTML = (num ? expression : \"\") +\n      `<input type='search' data-search autocomplete='off' placeholder='Search values (* is a wildcard)' aria-label='Search values of ${esc(name)}'>` +\n      \"<div class='acts'><button type='button' data-act='include'>Include matching</button><button type='button' data-act='exclude'>Exclude matching</button></div>\" +\n      `<ul role='listbox' aria-multiselectable='true' aria-label='Values of ${esc(name)}'></ul>` +\n      \"<div class='pages'><button type='button' data-act='prev'>Prev</button><span class='shown' role='status'></span><button type='button' data-act='next'>Next</button></div>\" +\n      (num ? \"\" : expression);\n    document.body.appendChild(popover);\n    // Under its button, floating over the page, and never past the right edge.\n    const at = button.getBoundingClientRect();\n    popover.style.top = `${at.bottom + scrollY + 4}px`;\n    popover.style.left = `${Math.max(8, Math.min(at.left, innerWidth - 308)) + scrollX}px`;\n    button.setAttribute(\"aria-expanded\", \"true\");\n    list();\n    popover.querySelector             (num ? \"[data-expr]\" : \"[data-search]\") .focus();\n  }\n\n  function tick(chosen             ) {\n    const { b, filter } = current();\n    const at = Number(chosen.dataset.at);\n    const [value] = found()[open .page * PAGE + at];\n    if (held(value, filter.chips)) return;\n    filter.chips = toggle(filter.chips, value, excluded(value, filter.chips) || !picked(value, filter.chips));\n    changed(b);\n    list(at);\n  }\n\n  function act(name        ) {\n    const { b, filter } = current();\n    if (name === \"include\" || name === \"exclude\") {\n      filter.chips = add(filter.chips, { include: name === \"include\", pattern: open .search.trim(), exact: false });\n      changed(b);\n    } else open .page += name === \"next\" ? 1 : -1;\n    list();\n  }\n\n  function inPopover(target             ) {\n    const button = target.closest             (\"[data-act]\");\n    const chosen = target.closest             (\"[role=option]\");\n    if (button) act(button.dataset.act );\n    else if (chosen) tick(chosen);\n  }\n\n  /** A chip's cross, or \"Clear filters\". */\n  function remove(target             ) {\n    const b = target.closest             (\".datatable\");\n    const chip = target.closest             (\"[data-remove]\");\n    if (b && chip) {\n      const filter = filterOf(b.dataset.table , headName(heads(b)[Number(chip.dataset.column)]));\n      if (chip.dataset.remove === \"-1\") filter.expression = \"\";\n      else filter.chips.splice(Number(chip.dataset.remove), 1);\n      changed(b);\n    } else if (b && target.closest(\".clear\")) {\n      delete state[b.dataset.table ];\n      changed(b);\n    }\n  }\n\n  document.addEventListener(\"click\", (e) => {\n    const target = e.target               ;\n    if (popover && target.closest(\".popover\")) return inPopover(target);\n    const pick = target.closest             (\".pick\");\n    if (pick) {\n      const same = open && box(open.table).querySelectorAll(\".pick\")[open.column] === pick;\n      return same ? close(true) : show(pick);\n    }\n    close(false);\n    remove(target);\n  });\n\n  document.addEventListener(\"input\", (e) => {\n    const target = e.target                    ;\n    if (!open || !target.closest(\".popover\")) return;\n    if (target.matches(\"[data-search]\")) {\n      open.search = target.value;\n      open.page = 0;\n      list();\n    } else if (target.matches(\"[data-expr]\")) {\n      const { b, th, filter } = current();\n      filter.expression = target.value;\n      target.setAttribute(\"aria-invalid\", String(kind(th) === \"num\" && Boolean(target.value.trim()) && !range(target.value)));\n      changed(b);\n    }\n  });\n\n  /** Arrows move among the values, starting from the search box. */\n  function move(target             , by        )          {\n    const options = all(popover , \"[role=option]\");\n    const from = options.indexOf(target.closest             (\"[role=option]\") );\n    if (!options.length || (from < 0 && !(by > 0 && target.matches(\"[data-search]\")))) return false;\n    const next = options[from < 0 ? 0 : Math.max(0, Math.min(options.length - 1, from + by))];\n    for (const o of options) o.setAttribute(\"tabindex\", o === next ? \"0\" : \"-1\");\n    next.focus();\n    return true;\n  }\n\n  const STEPS                         = { ArrowDown: 1, ArrowUp: -1 };\n  document.addEventListener(\"keydown\", (e) => {\n    if (!open) return;\n    const target = e.target               ;\n    const chosen = target.closest             (\"[role=option]\");\n    if (e.key === \"Escape\") close(true);\n    else if (chosen && (e.key === \"Enter\" || e.key === \" \")) tick(chosen);\n    else if (!(e.key in STEPS && move(target, STEPS[e.key]))) return;\n    e.preventDefault();\n  });\n\n  // A link to another part of the page replaces the address: put the filters back beside it.\n  addEventListener(\"hashchange\", () => {\n    if (!location.hash.includes(\"f=\")) remember();\n  });\n\n  const refresh = () => {\n    close(false);\n    boxes().forEach(paint);\n  };\n  refresh();\n  scrollToAnchor();\n  return { refresh };\n}\n\n/** An address that names a part of the page and filters is not one the browser can jump to by itself. */\nfunction scrollToAnchor() {\n  const [anchor, saved] = location.hash.slice(1).split(\"&\");\n  if (saved) document.getElementById(anchor)?.scrollIntoView();\n}\nreturn { tableFilters };\n})();\n\n// ---- packages/render/lib/autosave.ts\nconst __m7 = (() => {\n// Answering saves on its own, and the page is updated in place: nothing reloads, scrolls or takes the focus.\n// Runs in the browser, for the served report and the saved one; only how an answer is kept differs.\n/// <reference lib=\"dom\" />\n                                            \nconst { tableFilters } = __m6;\n\n                                                                                        \n                                                            \n\n                                           \n\nconst PAUSE = 600;\nconst SECTIONS = [\"overview\", \"maturity\", \"domains\", \"plan\"]         ;\n\nfunction autosave(save                                    ) {\n  const filters = tableFilters();\n  const kept = new Map                (); // what was last saved per question, so that nothing is saved twice\n  const waiting = new Map                                                ();\n  let queue                   = Promise.resolve(); // one save at a time, in the order typed\n  let score = document.querySelector             (\".headline\")?.dataset.score;\n  let fade                               ;\n\n  const part =                                  (form         , selector        ) => form.querySelector   (selector) ;\n\n  function read(form                 , reset         )         {\n    const values         = { ref: form.dataset.ref , reset };\n    if (!reset) for (const e of [...form.elements]                      ) if (e.name) values[e.name] = e.value;\n    return values;\n  }\n\n  function status(form         , text        , error = \"\") {\n    part(form, \"[data-save]\").textContent = text;\n    part(form, \"[data-retry]\").hidden = !error;\n    part(form, \".err\").textContent = error;\n  }\n\n  function send(form                 , reset = false) {\n    clearTimeout(waiting.get(form));\n    waiting.delete(form);\n    if (reset) for (const e of [...form.elements]                      ) if (e.name) e.value = \"\";\n    status(form, \"Saving…\");\n    queue = queue.then(async () => {\n      const values = read(form, reset);\n      const written = JSON.stringify(values);\n      if (kept.get(values.ref) !== written) {\n        const { update, error } = await save(values);\n        if (update) apply(update);\n        if (error) return status(form, \"Not saved,\", error);\n        kept.set(values.ref, written);\n      }\n      status(form, \"Saved\");\n    }).catch(() => status(form, \"Not saved,\", \"Something went wrong. Reload the page and try again.\"));\n  }\n\n  /** Change only what an answer can change. The forms stay as they are, with their focus and what is typed. */\n  function apply(update            ) {\n    const focused = document.activeElement;\n    const before = focused?.getBoundingClientRect().top;\n    for (const id of SECTIONS) {\n      document.getElementById(id) .outerHTML = update.sections[id];\n      wire(document.getElementById(id) );\n    }\n    filters.refresh();\n    document.querySelector(\"footer\") .outerHTML = update.sections.footer;\n    document.getElementById(\"results\") .textContent = update.data;\n    for (const [domain, html] of Object.entries(update.heads)) document.querySelector(`[data-head=\"${domain}\"]`) .innerHTML = html;\n    for (const [ref, item] of Object.entries(update.items)) {\n      const box = document.getElementById(\"q-\" + ref);\n      if (!box) continue;\n      box.dataset.s = item.status;\n      // A finding and a question still to answer show different parts.\n      const set = (selector        , change                          ) => {\n        const e = box.querySelector             (selector);\n        if (e) change(e);\n      };\n      set(\"[data-chip]\", (e) => (e.innerHTML = item.chip));\n      set(\"[data-source]\", (e) => (e.textContent = item.source));\n      set(\"[data-evidence]\", (e) => (e.innerHTML = item.evidence));\n      set(\"[data-seen]\", (e) => (e.innerHTML = item.seen));\n      set(\"[data-answered]\", (e) => (e.hidden = !item.answered));\n      set(\"[data-reset]\", (e) => (e.hidden = !item.reset));\n      set(\"[data-advice]\", (e) => {\n        const open = e.querySelector(\"details\")?.open;\n        e.innerHTML = item.advice;\n        const details = e.querySelector(\"details\");\n        if (open && details) details.open = true;\n      });\n    }\n    // Content above the cursor may have grown or shrunk: keep the control being used where it is on screen.\n    if (focused && before !== undefined) scrollBy({ top: focused.getBoundingClientRect().top - before, behavior: \"instant\" });\n    flag(update.score);\n  }\n\n  /** Said in the bar under the headline, which stays on screen, instead of going there. */\n  function flag(now        ) {\n    const note = document.querySelector             (\"[data-flash]\") ;\n    if (score !== undefined && score !== now) {\n      note.textContent = `Now ${now} (was ${score})`;\n      note.hidden = false;\n      clearTimeout(fade);\n      fade = setTimeout(() => (note.hidden = true), 6000);\n    }\n    score = now;\n  }\n\n  const formOf = (target                    ) => (target           ).closest                 (\"form.edit\");\n\n  // \"change\" is a choice being made, or a typed field being left.\n  document.addEventListener(\"change\", (e) => {\n    const form = formOf(e.target);\n    if (form) send(form);\n  });\n  document.addEventListener(\"input\", (e) => {\n    const form = formOf(e.target);\n    if (!form || (e.target                    ).name === \"answer\") return;\n    clearTimeout(waiting.get(form));\n    waiting.set(form, setTimeout(() => send(form), PAUSE));\n  });\n  document.addEventListener(\"keydown\", (e) => {\n    const form = formOf(e.target);\n    if (!form || e.key !== \"Enter\" || (e.target           ).closest(\"[data-reset],[data-retry]\")) return;\n    e.preventDefault();\n    send(form);\n  });\n  document.addEventListener(\"submit\", (e) => formOf(e.target) && e.preventDefault());\n  document.addEventListener(\"click\", (e) => {\n    const reset = (e.target           ).closest(\"[data-reset]\");\n    const button = reset ?? (e.target           ).closest(\"[data-retry]\");\n    const form = button && formOf(button);\n    if (form) send(form, Boolean(reset));\n  });\n  addEventListener(\"pagehide\", () => [...waiting.keys()].forEach((form) => send(form)));\n\n  /** Call after whole sections, forms included, were drawn again. */\n  return () => {\n    filters.refresh();\n    kept.clear();\n  };\n}\nreturn { autosave };\n})();\n\n// ---- packages/model/review.ts\nconst __m8 = (() => {\n// The words of the sheet, as types.\nconst DOMAIN_NAMES = [\"1. Preliminary Questions\", \"2. Administration\", \"3. Quality Gates\", \"4. Quality Profiles\",\n  \"5. Projects\", \"6. Reporting (Leaders)\", \"7. AI Usage\", \"8. Advanced Security\"]         ;\n                                                   \n\nconst ANSWERS = [\"Yes\", \"Partial\", \"No\", \"N/A\"]         ;\n                                              \n/** null = no answer. */\n                                   \n\n/** A question number of the sheet, \"3.5\". */\n                                        \n/** What a check found: the answer and the evidence for it. */\n                                       \n                                            \n\n                                                    \n                                                                                    \n                                                      \n\n/** One block of answers.toml. Hand-written files may carry anything, so the answer is checked when it is read. */\n                                                                                               \n                                                 \n\nconst isRef = (text        )              => /^\\d+\\.\\d+$/.test(text);\nreturn { DOMAIN_NAMES, ANSWERS, isRef };\n})();\n\n// ---- packages/scoring/lib/sheet.ts\nconst __m9 = (() => {\nconst { lines } = __m0;\nconst { DOMAIN_NAMES, isRef } = __m8;\n\nconst DOMAINS                         = Object.fromEntries(DOMAIN_NAMES.map((name) => [name.split(\".\")[0], name]));\n\n// R = reverse-scored, G3/G4/G5 = maturity gate, H = heuristic, D = no API signal exists (offered under Additional details)\nconst FLAGS                         = { \"1.2\": \"H\", \"1.3\": \"H\", \"1.4\": \"G3 H\", \"1.6\": \"H\", \"1.7\": \"G4 H\", \"1.8\": \"H\", \"1.9\": \"G5 H\",\n  \"1.10\": \"H\", \"1.11\": \"H\", \"1.12\": \"H\", \"2.2\": \"H\", \"2.3\": \"H\", \"2.4\": \"H\", \"2.6\": \"H\", \"2.8\": \"D\", \"2.9\": \"H\", \"3.4\": \"H\",\n  \"3.5\": \"R H\", \"3.6\": \"R\", \"3.7\": \"R\", \"3.8\": \"H\", \"3.9\": \"H\", \"4.1\": \"H\", \"5.1\": \"R\", \"5.3\": \"H\", \"5.4\": \"H\", \"5.6\": \"H\", \"5.7\": \"H\",\n  \"5.8\": \"R\", \"6.1\": \"H\", \"6.3\": \"H\", \"6.4\": \"H\", \"7.1\": \"H\", \"7.2\": \"D\", \"7.3\": \"D\", \"7.4\": \"D\", \"7.5\": \"H\", \"7.6\": \"D\", \"8.1\": \"H\",\n  \"8.2\": \"D\", \"8.3\": \"D\", \"8.4\": \"D\" };\n\n// Extra hint in the note box.\nconst NOTE_HINTS                         = { \"8.1\": \"Note: SCA tools used today (optional)\",\n  \"8.2\": \"Note: how current SCA findings are used (optional)\" };\n\n/** [ref, domain, sub-area, question, flags, what a \"Yes\" looks like] */\n                                                                     \n\n/** The questions from the sheet's Review tab (Ref | Sub-area | Question | What a \"Yes\" looks like), in sheet order. */\nfunction parseSheet(text        )             {\n  return lines(text).map((line) => {\n    const [ref, area, question, looks] = line.split(\" | \");\n    if (!isRef(ref) || !DOMAINS[ref.split(\".\")[0]]) throw new RangeError(`sheet.psv: \"${line}\" does not start with a question number`);\n    return [ref, DOMAINS[ref.split(\".\")[0]], area, question, FLAGS[ref] ?? \"\", looks];\n  });\n}\n\n/** What the person filling in the review is asked, per question. */\n                                                                                \n\n/** \"ref | question | looks\" lines, one for every ref, in any order. */\nfunction parsePrompts(text        , refs       )          {\n  const found = new Map(text.split(\"\\n\").filter(Boolean).map((line) => {\n    const [ref, question, looks] = line.split(\"|\").map((part) => part.trim());\n    return [ref, { question, looks }];\n  }));\n  return Object.fromEntries(refs.map((ref) => {\n    const prompt = found.get(ref);\n    if (!prompt?.question || !prompt.looks) throw new Error(`sheet-you.psv: no phrasing for ${ref}`);\n    return [ref, prompt];\n  }));\n}\nreturn { DOMAINS, NOTE_HINTS, parseSheet, parsePrompts };\n})();\n\n// ---- packages/scoring/sheet.ts\nconst __m10 = (() => {\n\nreturn { DOMAINS: __m9.DOMAINS, NOTE_HINTS: __m9.NOTE_HINTS, parsePrompts: __m9.parsePrompts, parseSheet: __m9.parseSheet };\n})();\n\n// ---- packages/render/lib/css.ts\nconst __m11 = (() => {\nconst CSS = String.raw`\n:root{--bg:#f5f6f8;--card:#fff;--ink:#17202b;--mute:#566170;--line:#dfe3e9;--accent:#1d4f91;--accent-ink:#fff;\n--strong:#16794a;--dev:#9a5b00;--weak:#b3261e;--na:#5d6876}\n@media(prefers-color-scheme:dark){:root{--bg:#10141a;--card:#1a2029;--ink:#e8ecf1;--mute:#a0abb9;--line:#2b3440;--accent:#8db6ee;--accent-ink:#10141a;\n--strong:#4cc38a;--dev:#f0a83c;--weak:#f2786d;--na:#98a3b2}}\n*{box-sizing:border-box}html{scroll-behavior:smooth}\nbody{margin:0;background:var(--bg);color:var(--ink);font:15px/1.55 system-ui,-apple-system,\"Segoe UI\",Roboto,sans-serif}\nmain{max-width:1120px;margin:0 auto;padding:24px 18px 64px}\nh1{font-size:28px;margin:0;line-height:1.2}h2{font-size:20px;margin:40px 0 4px}h3{font-size:16px;margin:0}\n.lead{color:var(--mute);margin:2px 0 14px}.mute{color:var(--mute)}\nnav{position:sticky;top:0;z-index:5;background:var(--bg);border-bottom:1px solid var(--line);margin:0 -18px;padding:8px 18px;display:flex;gap:16px;overflow-x:auto;white-space:nowrap}\nnav a{color:var(--mute);text-decoration:none;font-size:14px}nav a:hover{color:var(--accent)}\n.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:16px 18px}\n.hero{display:grid;grid-template-columns:auto 1fr;gap:22px;align-items:center;margin-top:16px}\n.ring{width:132px;height:132px}.ring text{fill:var(--ink)}.ring text:not(.m){font-size:26px;font-weight:700}.headline{text-align:center}.headline b{display:block}\n.badge{display:inline-block;background:var(--accent);color:var(--accent-ink);border-radius:99px;padding:3px 14px;font-weight:600;font-size:14px}\n.means{margin:10px 0 0;padding-left:18px}.means li{margin:3px 0}\n.facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin-top:12px}\n.facts div{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:9px 12px}\n.facts b{display:block;font-size:19px}.facts span{font-size:12.5px;color:var(--mute)}\n.ladder{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:12px 0}\n.step{border:1px solid var(--line);border-radius:8px;padding:8px 10px;font-size:13.5px;background:var(--card)}\n.step b{display:block}.step.done{border-color:var(--strong)}.step.now{border:2px solid var(--accent)}.step.todo{color:var(--mute)}\n.blocker{border-left:4px solid var(--accent);margin-top:8px}\n.grid2{display:grid;grid-template-columns:1fr 1fr;gap:14px}\n@media(max-width:760px){.grid2,.hero{grid-template-columns:1fr}.ladder{grid-template-columns:1fr 1fr}.ring{margin:0 auto}}\n.chip{display:inline-block;border-radius:99px;padding:0 9px;font-size:12.5px;font-weight:600;border:1px solid currentColor;white-space:nowrap}\n.Strong{color:var(--strong)}.Developing{color:var(--dev)}.Weak{color:var(--weak)}.Yes,.good{color:var(--strong)}.Partial{color:var(--dev)}.No,.bad{color:var(--weak)}.NA{color:var(--na)}\nsvg .track{fill:var(--line)}svg .Strong{fill:var(--strong)}svg .Developing{fill:var(--dev)}svg .Weak{fill:var(--weak)}svg text{fill:var(--ink);font:13px system-ui,sans-serif}svg .m{fill:var(--mute)}\n.plan{counter-reset:p;list-style:none;padding:0;margin:12px 0}\n.plan>li{counter-increment:p;position:relative;padding-left:44px;margin:10px 0}\n.plan>li::before{content:counter(p);position:absolute;left:0;top:14px;width:30px;height:30px;border-radius:50%;background:var(--accent);color:var(--accent-ink);text-align:center;line-height:30px;font-weight:700}\n.plan .card{padding:12px 16px}.why{font-size:12.5px;color:var(--mute);text-transform:uppercase;letter-spacing:.04em}\n.ev{color:var(--mute);font-size:14px;margin:4px 0}.adv p,.adv ul{margin:5px 0}.adv ul{padding-left:20px}\ndetails.dom{background:var(--card);border:1px solid var(--line);border-radius:10px;margin:10px 0}\ndetails.dom>summary{cursor:pointer;padding:12px 16px;font-weight:600;list-style:none;display:flex;gap:10px;align-items:center;flex-wrap:wrap}\ndetails.dom>summary::-webkit-details-marker{display:none}details.dom>summary::before{content:\"\\25B8\";color:var(--mute)}details.dom[open]>summary::before{content:\"\\25BE\"}\ndetails.dom .body{padding:0 16px 8px}\n.f{border-top:1px solid var(--line);padding:10px 0}.f h3{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap;font-size:15px}\n.looks{font-size:13.5px;margin:4px 0}.src{font-size:12px;color:var(--mute);font-weight:400}.ref{color:var(--mute);font-weight:400}\n.f details summary{cursor:pointer;color:var(--accent);font-size:14px}\n.toolbar{display:flex;gap:8px;flex-wrap:wrap;margin:12px 0}\nbutton,.btn{font:inherit;font-size:14px;padding:5px 14px;border:1px solid var(--line);border-radius:99px;background:var(--card);color:var(--ink);cursor:pointer}\nbutton.on{background:var(--accent);color:var(--accent-ink);border-color:var(--accent)}button:focus-visible,a:focus-visible,summary:focus-visible{outline:2px solid var(--accent);outline-offset:2px}\n.disc{margin:10px 0}.disc dl{display:grid;grid-template-columns:130px 1fr;gap:4px 12px;margin:8px 0 0;font-size:14px}.disc dt{color:var(--mute)}.disc dd{margin:0}\n@media(max-width:560px){.disc dl{grid-template-columns:1fr}}\n.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:13.5px}\nth,td{text-align:left;padding:7px 9px;border-bottom:1px solid var(--line);vertical-align:top}\nth{color:var(--mute);font-weight:600;white-space:nowrap}table.sortable th{cursor:pointer}table.sortable th:hover{color:var(--accent)}\n.pick{border:0;background:none;color:var(--mute);padding:0 3px;font-size:13px;vertical-align:baseline}\n.pick[aria-expanded=true]{color:var(--accent)}\n.on-count{display:inline-block;min-width:16px;border-radius:99px;background:var(--accent);color:var(--accent-ink);font-size:11px;line-height:16px;margin-left:3px}\n.chiprow td{padding:6px 9px}.pickchip{font-size:12.5px;padding:1px 10px;margin:2px 6px 2px 0;border-color:var(--accent);font-weight:400}\n.popover{position:absolute;z-index:8;width:300px;padding:10px;display:flex;flex-direction:column;gap:8px;box-shadow:0 8px 28px #0005;font-size:13.5px}\n.popover label{color:var(--mute);font-size:12.5px}.popover input{display:block;width:100%;font:inherit;font-size:13.5px;padding:5px 8px;border:1px solid var(--line);border-radius:6px;background:var(--card);color:var(--ink)}\n.popover input[aria-invalid=true]{border-color:var(--weak)}.popover .acts,.popover .pages{display:flex;gap:6px;justify-content:space-between;align-items:center}\n.popover button{font-size:12.5px;padding:3px 10px}.popover button:disabled{opacity:.45;cursor:default}\n.popover ul{list-style:none;margin:0;padding:0;max-height:260px;overflow-y:auto}\n.popover li{display:flex;gap:8px;padding:3px 4px;border-radius:5px;cursor:pointer;align-items:baseline}\n.popover li:hover,.popover li:focus-visible{background:var(--line);outline:none}.popover li[aria-disabled=true]{opacity:.55;cursor:default}\n.popover .value{flex:1;overflow-wrap:anywhere}.popover .n{color:var(--mute);font-variant-numeric:tabular-nums}\n.tabletools{margin:4px 0 6px}.clear{border:0;padding:0;background:none;color:var(--accent);text-decoration:underline;font-size:13px;margin-left:10px}\n.printfilters{display:none;margin:0 0 6px}\ntd.n{white-space:nowrap;font-variant-numeric:tabular-nums}code{font-size:12.5px;background:var(--line);padding:1px 4px;border-radius:3px}a{color:var(--accent)}\n.note{color:var(--mute);font-size:13px}\n[hidden]{display:none!important}\nform.edit{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px}\nform.edit input,form.edit select{font:inherit;font-size:14px;padding:5px 8px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink)}\nform.edit input[name=notes]{flex:1;min-width:180px}form.edit label{font-size:14px}form.edit input[name=count]{width:90px}\n.flash{font-size:14px;font-weight:600;color:var(--accent);margin-left:auto}.save{font-size:13px;color:var(--mute)}.head{display:contents}\n.platform{border-left:4px solid var(--dev);margin-top:12px}.platform p{margin:4px 0 0}\nfooter{margin-top:40px;color:var(--mute);font-size:13px}\n@media print{\n @page{margin:14mm}\n body{background:#fff;color:#000;font-size:11pt}main{max-width:none;padding:0}\n nav,.noprint,.toolbar{display:none!important}\n .popover,.pick,.chiprow{display:none!important}.printfilters{display:block}\n .card,.f,.disc,.plan>li,details.dom,tr,.step{break-inside:avoid}\n h2{break-after:avoid;margin-top:22px}\n #maturity,#tables{break-before:page}\n details.dom>summary::before{content:\"\"}a{color:#000;text-decoration:none}\n .card,details.dom{border-color:#bbb}\n}\n`;\nreturn { CSS };\n})();\n\n// ---- packages/render/lib/markdown.ts\nconst __m12 = (() => {\nconst { escapeHtml: esc, lines } = __m0;\n\n/** Just enough Markdown for advice.md: paragraphs, '-' bullets, **bold**, `code`, [links](url). */\nfunction md(text        )         {\n  const inline = (s        ) => esc(s)\n    .replace(/\\*\\*(.+?)\\*\\*/g, \"<strong>$1</strong>\")\n    .replace(/`(.+?)`/g, \"<code>$1</code>\")\n    .replace(/\\[([^\\[\\]]+)\\]\\((https?:\\/\\/[^)\\s]+)\\)/g, '<a href=\"$2\" target=\"_blank\" rel=\"noopener\">$1</a>');\n  const out           = [];\n  const para           = [];\n  const items           = [];\n  const flush = () => {\n    if (para.length) out.push(`<p>${inline(para.splice(0).join(\" \"))}</p>`);\n    if (items.length) out.push(`<ul>${items.splice(0).map((i) => `<li>${inline(i)}</li>`).join(\"\")}</ul>`);\n  };\n  for (const line of lines(text)) {\n    const s = line.trim();\n    if (s.startsWith(\"- \") || s.startsWith(\"* \")) {\n      if (para.length) flush();\n      items.push(s.slice(2));\n    } else if (!s) flush();\n    else {\n      if (items.length) flush();\n      para.push(s);\n    }\n  }\n  flush();\n  return out.join(\"\");\n}\nreturn { md };\n})();\n\n// ---- packages/render/lib/script.ts\nconst __m13 = (() => {\n// The script of the dashboard page: the findings buttons, sorting and downloads.\nconst JS = String.raw`\nconst $=(s,r=document)=>[...r.querySelectorAll(s)];\nconst results=()=>JSON.parse(document.getElementById('results').textContent);\n// Also called for sections the offline report redraws after an edit.\nfunction wire(root){\n $('.filters button',root).forEach(b=>b.onclick=()=>{\n  $('.filters button').forEach(x=>x.classList.toggle('on',x===b));\n  const f=b.dataset.f;\n  $('.f').forEach(e=>e.hidden=!(f==='all'||e.dataset.s===f));\n  $('details.dom').forEach(d=>{d.hidden=!$('.f',d).some(e=>!e.hidden)})});\n $('table.sortable',root).forEach(t=>$('th',t).forEach((th,i)=>th.onclick=e=>{\n  if(e.target.closest('button'))return;\n  const dir=th.dataset.d==='1'?-1:1;$('th',t).forEach(x=>x.dataset.d='');th.dataset.d=dir===1?'1':'-1';\n  const tb=t.tBodies[0],val=r=>{const c=r.cells[i];return c.dataset.v!==undefined?c.dataset.v:c.textContent};\n  [...tb.rows].sort((a,b)=>{const x=val(a),y=val(b),nx=parseFloat(x),ny=parseFloat(y);\n   return (isNaN(nx)||isNaN(ny)?x.localeCompare(y):nx-ny)*dir}).forEach(r=>tb.appendChild(r))}));}\nwire(document);\nfunction save(name,mime,text){const a=document.createElement('a');a.href='data:'+mime+';charset=utf-8,'+encodeURIComponent(text);a.download=name;a.click()}\n// A leading quote stops a spreadsheet from running a note as a formula.\nconst q=v=>{let s=String(v==null?'':v);if(/^[=+@-]/.test(s))s=\"'\"+s;return '\"'+s.replace(/\"/g,'\"\"')+'\"'};\ndocument.getElementById('dl-csv').onclick=()=>{\n const h=['Ref','Domain','Sub-area','Capability question','What a \"Yes\" looks like','Answer','Score','Evidence / Notes','Priority'];\n save('findings.csv','text/csv',[h.map(q).join(',')].concat(results().findings.map(f=>[f.ref,f.domain,f.sub,f.question,f.looks,f.answer,f.score,[f.evidence,f.notes].filter(x=>x).join(' '),''].map(q).join(','))).join('\\r\\n'))};\ndocument.getElementById('dl-json').onclick=()=>save('assessment.json','application/json',JSON.stringify(results(),null,1));\nwindow.onbeforeprint=()=>$('details').forEach(d=>{d.dataset.o=d.open?'1':'';d.open=true});\nwindow.onafterprint=()=>$('details').forEach(d=>{d.open=d.dataset.o==='1'});\n`;\nreturn { JS };\n})();\n\n// ---- packages/render/lib/table.ts\nconst __m14 = (() => {\n// A sortable table with a filter on every column (see picker.ts).\nconst { commas, escapeHtml: esc, general, round, str } = __m0;\n\n/** [header, key, kind], kind being text, choice, num or pct. */\n                                              \n\nconst pct = (x               ) => (x === null ? \"n/a\" : `${round(x * 100)}%`);\n\nfunction shownValue(v         , kind        )         {\n  if (v === null || v === undefined || v === \"\") return \"–\";\n  if (kind === \"pct\") return pct(v          );\n  if (typeof v === \"boolean\") return v ? \"yes\" : \"no\";\n  if (kind === \"num\" && typeof v === \"number\") return Number.isInteger(v) ? commas(v) : general(v);\n  return str(v);\n}\n\n/** A column heading with the button that opens its filter. */\nconst heading = (title        , header        , kind        ) =>\n  `<th scope='col' data-type='${kind}'><span class='head-name'>${esc(header)}</span> <button type='button' class='pick noprint' aria-haspopup='dialog' ` +\n  `aria-expanded='false' aria-label='Filter ${esc(title)} by ${esc(header)}'>▾<span class='on-count' hidden></span></button></th>`;\n\n/** Cells carry data-v for sorting. */\nfunction table(title        , cols          , rows                   , note = \"\")         {\n  const records = rows                             ;\n  const cells = records.map((r) => cols.map(([, key, kind]) => shownValue(r[key], kind)));\n  const kinds = cols.map(([, , kind]) => (kind === \"pct\" ? \"num\" : kind));\n  const head = cols.map(([h], i) => heading(title, h, kinds[i])).join(\"\");\n  const body = records.map((r, n) => \"<tr>\" + cols.map(([, key], i) =>\n    `<td class='${kinds[i] === \"num\" ? \"n\" : \"\"}' data-v='${esc(str(r[key] ?? -1))}'>${esc(cells[n][i])}</td>`).join(\"\") + \"</tr>\").join(\"\");\n  return `<div class='datatable' data-table='${esc(title)}'><h3 style='margin-top:22px'>${esc(title)}</h3>` + (note ? `<p class='note'>${esc(note)}</p>` : \"\") +\n    `<div class='note tabletools'><span class='count' role='status'>${rows.length} of ${rows.length} rows</span>` +\n    `<button type='button' class='clear noprint' aria-label='Clear filters for ${esc(title)}'>Clear filters</button></div><p class='printfilters note'></p>` +\n    `<div class='card scroll'><table class='sortable'><thead><tr>${head}</tr><tr class='chiprow' hidden><td colspan='${cols.length}'></td></tr></thead>` +\n    `<tbody>${body}</tbody></table></div></div>`;\n}\nreturn { pct, table };\n})();\n\n// ---- packages/render/lib/page.ts\nconst __m15 = (() => {\n// The single-file HTML dashboard: no external scripts, fonts or images. Pure: the page bundles it to redraw after an edit.\nconst { commas, escapeHtml: esc, fixed, general, or, str, truthy } = __m0;\nconst { actionPlan, headline, LEVELS, manualAnswer, meaning, noteOf, progress, results } = __m2;\n                                                                 \n                                                                      \nconst { NOTE_HINTS } = __m10;\nconst { CSS } = __m11;\nconst { md } = __m12;\nconst { JS } = __m13;\nconst { pct, table } = __m14;\n\n                                                                             \n\n/** The answer controls. counts: the developer and repository numbers can be changed too (only the app can re-read them). */\n                                                                                                                   \n\n                                                                                                                                         \n                                                                                \n\n/** The question and \"what a Yes looks like\" as put to the reader; the sheet's words without a phrasing. */\nconst prompt = (v      , r     ) => v.prompts?.[r.ref] ?? r;\n\nconst NO_FACTS             = { product: \"SonarQube\", edition: \"\", version: \"\", loc: 0, projects: 0, users: null };\nconst json = (value         ) => JSON.stringify(value).replaceAll(\"<\", \"\\\\u003c\");\n\n/** Advice as HTML without the trailing 'See:' line (it is shown as a Documentation link). */\nconst adv = (text        ) => md(text.split(\"\\n\").filter((l) => !l.startsWith(\"See:\")).join(\"\\n\"));\n\nconst docs = (link        ) => ` <a href='${esc(link)}' target='_blank' rel='noopener'>Documentation</a>`;\n\nfunction chip(r     )         {\n  const a = r.answer;\n  let cls = a === \"N/A\" ? \"NA\" : a;\n  if (r.reverse && (a === \"Yes\" || a === \"No\")) cls = a === \"No\" ? \"good\" : \"bad\";\n  return `<span class=\"chip ${esc(cls ?? \"\")}\">${esc(a ?? \"\")}</span>`;\n}\n\n/** The arc is the health score; the number is the sheet's Code Trust Score. */\nconst scoreLine = (s         ) => `${headline(s)} · level ${s.level}`;\n\nfunction ring(s         )         {\n  const r = 52;\n  const c = 2 * 3.14159 * 52;\n  const on = (s.score || 0) * c;\n  const colour = ({ Strong: \"strong\", Developing: \"dev\", Provisional: \"na\" }                          )[s.rating ?? \"\"] ?? \"weak\";\n  const total = s.total_score === null ? \"n/a\" : fixed(s.total_score, 2);\n  return `<svg class=\"ring\" viewBox=\"0 0 132 132\" role=\"img\" aria-label=\"Code Trust Score ${headline(s)}\"><circle cx=\"66\" cy=\"66\" r=\"${r}\" fill=\"none\" stroke=\"var(--line)\" stroke-width=\"12\"/>` +\n    `<circle cx=\"66\" cy=\"66\" r=\"${r}\" fill=\"none\" stroke=\"var(--${colour})\" stroke-width=\"12\" stroke-dasharray=\"${fixed(on, 1)} ${fixed(c, 1)}\" transform=\"rotate(-90 66 66)\" stroke-linecap=\"round\"/>` +\n    `<text x=\"66\" y=\"70\" text-anchor=\"middle\" font-size=\"26\" font-weight=\"700\">${total}</text>` +\n    `<text class=\"m\" x=\"66\" y=\"90\" text-anchor=\"middle\" font-size=\"12\">out of ${s.out_of}</text>` +\n    (s.rating === \"Provisional\" ? '<text class=\"m\" x=\"66\" y=\"104\" text-anchor=\"middle\" font-size=\"11\">provisional</text>' : \"\") + \"</svg>\";\n}\n\nfunction domainBars(summary         )         {\n  const out = [`<svg viewBox=\"0 0 640 ${40 * summary.domains.size + 8}\" width=\"100%\" role=\"img\" aria-label=\"Score by domain\">`];\n  [...summary.domains].forEach(([name, dm], i) => {\n    const y = 8 + i * 40;\n    out.push(`<text x=\"0\" y=\"${y + 15}\">${esc(name)}</text><rect class=\"track\" x=\"210\" y=\"${y + 3}\" width=\"300\" height=\"16\" rx=\"8\"/>`);\n    if (dm.score === null) out.push(`<text class=\"m\" x=\"218\" y=\"${y + 16}\" font-size=\"12\">Not scored</text>`);\n    else {\n      out.push(`<rect class=\"${dm.rating}\" x=\"210\" y=\"${y + 3}\" width=\"${fixed(Math.max(dm.score * 300, 6), 0)}\" height=\"16\" rx=\"8\"/>` +\n        `<text x=\"552\" y=\"${y + 16}\" text-anchor=\"end\" font-weight=\"600\">${pct(dm.score)}</text><text class=\"m\" x=\"560\" y=\"${y + 16}\" font-size=\"12\">${dm.rating}</text>`);\n    }\n    out.push(`<text class=\"m\" x=\"0\" y=\"${y + 31}\" font-size=\"12\">${dm.n} of ${dm.total} questions scored</text>`);\n  });\n  return out.join(\"\") + \"</svg>\";\n}\n\n/** The sheet's summary: every domain, then every sub-area. */\nfunction scoreTables(summary         )         {\n  const cols           = [[\"Points earned\", \"sum\", \"num\"], [\"Applicable\", \"n\", \"num\"], [\"Unanswered\", \"unanswered\", \"num\"], [\"Score\", \"score\", \"pct\"]];\n  const tail           = [[\"Rating\", \"rating\", \"choice\"], [\"Focus area\", \"focus\", \"choice\"]];\n  const row = (x       , names                        ) => ({ ...x, rating: x.rating ?? \"not scored\", ...names });\n  const domains = [...summary.domains].map(([n, dm]) => row(dm, { domain: n }));\n  const subs = [...summary.domains].flatMap(([n, dm]) => [...dm.subs].map(([s, x]) => row(x, { domain: n, sub: s })));\n  return table(\"Domain scores\", [[\"Domain\", \"domain\", \"text\"], ...cols, [\"Band (1-5)\", \"band\", \"num\"], ...tail], domains) +\n    table(\"Sub-area scores\", [[\"Domain\", \"domain\", \"choice\"], [\"Sub-area\", \"sub\", \"text\"], ...cols, ...tail], subs);\n}\n\nconst tiles = (items                    ) =>\n  \"<div class='facts'>\" + items.map(([k, v]) => `<div><b>${esc(v)}</b><span>${esc(k)}</span></div>`).join(\"\") + \"</div>\";\n\nfunction platformNotes(notes        )         {\n  if (!notes.length) return \"\";\n  return \"<div class='card platform'><h3>Platform notes</h3>\" + notes.map((n) =>\n    `<p><strong>${esc(n.title)}.</strong> ${esc(n.text)}${docs(n.link)}</p>`).join(\"\") + \"</div>\";\n}\n\nfunction overview(v      , facts            )         {\n  const s = v.summary;\n  const next = v.rows.find((r) => r.ref === s.blocked?.ref);\n  const asked = next ? { ...s, blocked: { ...s.blocked , question: prompt(v, next).question } } : s;\n  const lines = meaning(asked).filter(Boolean).map((x) => `<li>${esc(x)}</li>`).join(\"\");\n  const about                     = [[\"Product\", `${facts.product}` + (facts.edition ? ` ${facts.edition}` : \"\")],\n    [\"Version\", str(or(facts.version, facts.product.endsWith(\"Cloud\") ? \"Always current\" : \"unknown\"))],\n    [\"Lines of code\", commas(facts.loc)], [\"Projects\", commas(facts.projects)],\n    [\"User accounts\", facts.users === null ? \"unknown\" : commas(facts.users)]];\n  const badge = `<span class='badge'>Maturity level ${s.level} · ${esc(s.level_name)}</span>`;\n  const means = `<ul class='means'>${lines}</ul>`;\n  return \"<section id='overview'><div class='card hero'><div class='headline' data-score='\" + esc(scoreLine(s)) + \"'>\" + ring(s) + \"<b>Code Trust Score</b></div><div>\" +\n    (s.provisional ? means + badge : badge + means) + \"</div></div>\" +\n    `<p class='progress'><strong>${esc(progress(s))}</strong></p>` +\n    tiles([[\"Health score\", pct(s.score)], [\"Points earned\", general(s.points)], [\"Questions applicable\", String(s.applicable)],\n      [`Unanswered (out of ${s.total})`, String(s.unanswered)]]) +\n    tiles(about) + platformNotes(v.notes ?? []) + \"</section>\";\n}\n\nfunction header(v      )         {\n  const collected = str(Object.fromEntries(v.basics).Collected ?? \"\");\n  return `<header><h1>Code Trust Review</h1><p class='lead'>${esc(v.customer)}` +\n    (collected ? ` · data collected ${esc(collected.slice(0, 10))}` : \"\") + \"</p></header>\";\n}\n\nfunction maturity(v      )         {\n  const s = v.summary;\n  const steps = Object.entries(LEVELS).map(([key, name]) => {\n    const lv = Number(key);\n    return `<div class='step ${lv < s.level ? \"done\" : lv === s.level ? \"now\" : \"todo\"}'><b>Level ${lv}</b>${esc(name)}` +\n      `${lv === s.level ? \" (you are here)\" : \"\"}</div>`;\n  }).join(\"\");\n  const b = s.blocked;\n  let box        ;\n  if (!b) box = \"<div class='card blocker'><b>All maturity checks passed.</b> Keep the evidence below healthy and review it each quarter.</div>\";\n  else {\n    const ev = esc(b.evidence) || \"This could not be assessed from the API.\";\n    const todo = b.advice ? adv(b.advice) : \"<p class='note'>Confirm the current practice with your team, then close the gap.</p>\";\n    box = `<div class='card blocker'><div class='why'>To reach level ${b.gate} (${esc(LEVELS[b.gate ] ?? \"\")})</div>` +\n      `<h3>${esc(b.ref)} ${esc(v.prompts?.[b.ref]?.question ?? b.question)}</h3><p class='ev'><strong>What we saw:</strong> ${ev}</p>` +\n      `<div class='adv'><strong>What to do:</strong>${todo}</div></div>`;\n  }\n  return \"<section id='maturity'><h2>Maturity</h2><p class='lead'>Level 2 is the starting point. Each next level needs one check to pass, in order: \" +\n    \"automated analysis in CI (level 3), a gate that enforces it (level 4), and clear ownership of gates and profiles (level 5).</p>\" +\n    `<div class='ladder'>${steps}</div>${box}</section>`;\n}\n\nconst domainsSection = (s         ) =>\n  `<section id='domains'><h2>Score by domain</h2><p class='lead'>Domain score = points earned / questions applicable. Strong is 80% or more, Developing 50% or more, otherwise Weak; below 60% is a focus area. The Code Trust Score is the sum of the domain scores.</p><div class='card'>${domainBars(s)}</div>${scoreTables(s)}</section>`;\n\nfunction planSection(v      , plan                               )         {\n  if (!plan.length) return \"<section id='plan'><h2>Action plan</h2><p class='lead'>Nothing scored below full marks.</p></section>\";\n  const out = plan.map((a) => `<li><div class='card'><div class='why'>${esc(a.reason)}</div><h3>${esc(v.prompts?.[a.ref]?.question ?? a.title)}</h3>` +\n    `<p class='ev'>${esc(a.evidence)}</p>` + (a.advice ? `<div class='adv'>${adv(a.advice)}</div>` : \"\") +\n    `<div>${a.link ? docs(a.link) : \"\"}</div></div></li>`).join(\"\");\n  return \"<section id='plan'><h2>Action plan</h2><p class='lead'>The most useful changes first: maturity blockers, then weak areas, then the biggest gaps.</p><ol class='plan'>\" +\n    out + \"</ol></section>\";\n}\n\n// The parts of one question that an answer can change. Shared by the page and by the update after an edit.\nconst answered = (r     ) => r.status !== \"unanswered\";\nconst attention = (r     ) => (r.status === \"scored\" && r.score  < 1 ? \"attn\" : \"pass\");\nconst shownChip = (r     ) => (r.answer ? chip(r) : \"<span class='chip NA'>Blank</span>\");\nconst evidenceLine = (r     ) => [r.evidence, r.notes].filter(Boolean).map((x) => esc(x)).join(\" · \");\nconst seenLine = (r     ) => (esc(r.evidence) || \"Nothing in the configuration points either way.\") + (r.notes ? \" · \" + esc(r.notes) : \"\");\nconst adviceBlock = (r     ) =>\n  r.advice ? `<details><summary>What to do</summary><div class='adv'>${adv(r.advice)}${r.link ? docs(r.link) : \"\"}</div></details>` : \"\";\nconst domainHead = (dm       ) =>\n  (dm.score !== null ? `<span class='chip ${dm.rating}'>${dm.rating} ${pct(dm.score)}</span>` : \"<span class='chip NA'>Not scored</span>\") +\n  `<span class='src'>${dm.n} of ${dm.total} scored</span>`;\n\n/** The developer or repository number behind a question, when this report can change it. */\nfunction countOf(ref        , edit         )                            {\n  if (!edit.counts || (ref !== \"1.2\" && ref !== \"1.3\")) return null;\n  return ref === \"1.2\" ? edit.developers : edit.repos;\n}\n\nconst resettable = (ref     , edit         ) => truthy(or(edit.overrides[ref], {})) || truthy(countOf(ref, edit));\n\n/** The answer controls of one question. There is no Save button: answering saves. */\nfunction editor(r     , edit                            , discuss         )         {\n  if (!edit) return \"\";\n  const ref = r.ref;\n  const entry = (or(edit.overrides[ref], {}) ?? {})            ;\n  const current = manualAnswer(ref, entry.answer);\n  const options = [\"Yes\", \"Partial\", \"No\", \"N/A\"].map((o) => `<option${o === current ? \" selected\" : \"\"}>${o}</option>`).join(\"\");\n  const control = `<select name='answer' aria-label='Answer to ${ref}'><option value=''>${discuss ? \"Blank\" : \"Automatic\"}</option>${options}</select>`;\n  let count = \"\";\n  if (edit.counts && (ref === \"1.2\" || ref === \"1.3\")) {\n    const label = ref === \"1.2\" ? \"Number of developers\" : \"Number of repositories\";\n    count = `<label>${label} <input name='count' inputmode='numeric' value='${esc(String(countOf(ref, edit) || \"\"))}'></label>`;\n  }\n  const form = `<form class='edit' data-ref='${ref}'>${count}${control}` +\n    `<input name='notes' maxlength='500' placeholder='${esc(NOTE_HINTS[ref] ?? \"Note (optional)\")}' value='${esc(noteOf(entry))}' aria-label='Note for ${ref}'>` +\n    \"<span class='save' role='status'><span data-save></span> <button type='button' data-retry hidden>retry</button></span>\" +\n    `<button type='button' data-reset${resettable(ref, edit) ? \"\" : \" hidden\"}>Reset to automatic</button><span class='err bad' role='alert'></span></form>`;\n  if (discuss) return `<div class='noprint'>${form}</div>`;\n  return `<details class='noprint'><summary class='correct'>Correct this answer</summary>${form}</details>`;\n}\n\nfunction findingsSection(v      )         {\n  const o = [\"<section id='findings'><h2>Findings by domain</h2><p class='lead'>Every answered question. Source: <em>auto</em> is read directly, \" +\n    \"<em>heuristic</em> is inferred, <em>provided</em> is what you told us, <em>override</em> was set by hand in answers.toml.</p>\" +\n    \"<div class='toolbar filters noprint'><button class='on' data-f='all'>All</button><button data-f='attn'>Needs attention</button><button data-f='pass'>Passed</button></div>\"];\n  for (const [name, dm] of v.summary.domains) {\n    const mine = v.rows.filter((r) => r.domain === name && answered(r));\n    o.push(`<details class='dom' open><summary>${esc(name)} <span class='head' data-head='${esc(name)}'>${domainHead(dm)}</span></summary><div class='body'>`);\n    if (!mine.length) o.push(\"<p class='note'>No question in this domain is answered yet. See Still to answer.</p>\");\n    for (const r of mine) {\n      const gate = r.gate ? ` <span class='src'>maturity check for level ${r.gate}</span>` : \"\";\n      const body = `<p class='looks'><strong>What a Yes looks like:</strong> ${esc(prompt(v, r).looks)}</p>` +\n        `<p class='ev' data-evidence>${evidenceLine(r)}</p><div data-advice>${adviceBlock(r)}</div>` + editor(r, v.edit, false);\n      o.push(`<article class='f' id='q-${r.ref}' data-s='${attention(r)}'><h3><span data-chip>${chip(r)}</span><span><span class='ref'>${esc(r.ref)}</span> ${esc(prompt(v, r).question)}</span>` +\n        `<span class='src' data-source>${esc(r.source)}</span>${gate}</h3>${body}</article>`);\n    }\n    o.push(\"</div></details>\");\n  }\n  return o.join(\"\") + \"</section>\";\n}\n\nfunction discussSection(v      )         {\n  const items = v.rows.filter((r) => !answered(r));\n  const o = [\"<section id='discuss'><h2>Still to answer</h2><p class='lead'>Blank questions are not part of the score, and the score is final only when none are left. \" +\n    \"The SonarQube API cannot answer these honestly: these are questions for your team and your Sonar advisor.</p>\"];\n  for (const r of items) {\n    o.push(`<div class='card disc' id='q-${r.ref}'><h3><span class='ref'>${esc(r.ref)}</span> ${esc(r.title === r.question ? prompt(v, r).question : r.title)} <span class='src'>${esc(r.domain)}</span> ` +\n      `<span class='chip good' data-answered hidden>Answered</span></h3><dl><dt>Question to raise</dt><dd>${esc(prompt(v, r).question)}</dd>` +\n      `<dt>What a Yes looks like</dt><dd>${esc(prompt(v, r).looks)}</dd>` +\n      `<dt>What we saw</dt><dd data-seen>${seenLine(r)}</dd>` +\n      `<dt>Why it matters</dt><dd class='adv'>${r.why ? md(r.why) : \"Worth a short conversation.\"}</dd></dl>` +\n      `${editor(r, v.edit, true)}</div>`);\n  }\n  if (!items.length) o.push(\"<p class='note'>Every question is answered.</p>\");\n  return o.join(\"\") + \"</section>\";\n}\n\nfunction tablesSection(t        )         {\n  const cap = 200;\n  const pr = t.projects;\n  return \"<section id='tables'><h2>Data views</h2><p class='lead'>Click a column heading to sort, or its ▾ button to filter: \" +\n    \"search the values, then include or exclude the matches. Filters on one table combine.</p>\" +\n    table(\"Projects\", [[\"Project\", \"key\", \"text\"], [\"Name\", \"name\", \"text\"], [\"Lines of code\", \"loc\", \"num\"], [\"Days since analysis\", \"days\", \"num\"],\n      [\"Stale (over 4 weeks)\", \"stale\", \"choice\"], [\"Gate result\", \"gate\", \"choice\"], [\"Quality gate\", \"gateName\", \"choice\"]], pr.slice(0, cap),\n    pr.length > cap ? `Largest ${cap} of ${pr.length} projects shown; filters search these ${cap} only.` : `${pr.length} projects.`) +\n    table(\"Quality gates\", [[\"Gate\", \"name\", \"text\"], [\"Type\", \"kind\", \"choice\"], [\"Default\", \"default\", \"choice\"], [\"Conditions\", \"conditions\", \"num\"],\n      [\"Projects\", \"projects\", \"num\"], [\"Clean as You Code\", \"cayc\", \"choice\"]], t.gates,\n    \"Clean as You Code is shown as 'built-in, unused' for built-in gates no project uses: that status says nothing about your setup.\") +\n    table(\"Quality profiles\", [[\"Profile\", \"name\", \"text\"], [\"Language\", \"language\", \"choice\"], [\"Type\", \"kind\", \"choice\"], [\"Default\", \"default\", \"choice\"],\n      [\"Projects\", \"projects\", \"num\"], [\"Inherits\", \"inherits\", \"choice\"], [\"Sonar way rules missing\", \"missing\", \"num\"]], t.profiles) +\n    \"</section>\";\n}\n\nconst basicsSection = (basics                    ) =>\n  \"<section id='basics'><h2>Instance details</h2><div class='card disc'><dl>\" +\n  basics.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(str(v))}</dd>`).join(\"\") + \"</dl></div></section>\";\n\nfunction footer(v      )         {\n  const s = v.summary;\n  const how = !v.offline ? \"\" : \" Answers you change here are kept in this browser: download answers.toml to keep these answers with the review, \" +\n    \"or start the tool again and choose Open a previous review.\";\n  return `<footer>Generated from the SonarQube Web API. Scores count only applicable answers (${s.applicable} of ${s.total}; ${s.unanswered} unanswered).${how}</footer>`;\n}\n\n/** The parts of the page that depend on the answers, as HTML, plus the exportable data behind them. */\nfunction sections(v      ) {\n  const facts = v.facts ?? NO_FACTS;\n  const plan = actionPlan(v.rows, v.summary);\n  const data = json({ ...results(v.customer, v.rows, v.summary, facts, plan, v.generated ?? \"\"), platformNotes: v.notes ?? [] });\n  return { overview: overview(v, facts), maturity: maturity(v), domains: domainsSection(v.summary), plan: planSection(v, plan),\n    findings: findingsSection(v), discuss: discussSection(v), footer: footer(v), data };\n}\n\n/** What an edit changes on an open page: whole sections without controls, and the parts of each question. */\nfunction pageUpdate(v      ) {\n  const { overview, maturity, domains, plan, footer, data } = sections(v);\n  const items = Object.fromEntries(v.rows.map((r) => [r.ref, { status: attention(r), chip: shownChip(r), source: r.source,\n    evidence: evidenceLine(r), advice: adviceBlock(r), seen: seenLine(r), answered: answered(r),\n    reset: v.edit ? resettable(r.ref, v.edit) : false }]));\n  const heads = Object.fromEntries([...v.summary.domains].map(([name, dm]) => [name, domainHead(dm)]));\n  return { sections: { overview, maturity, domains, plan, footer }, data, heads, items, score: scoreLine(v.summary) };\n}\n\n                                                       \n\n                           \n                  \n                                             \n                                                     \n                                                                               \n                                                            \n  \n\n/** The one inline event handler of the dashboard: a policy that restricts scripts has to name it. */\nconst PRINT = \"window.print()\";\n\nconst NAV = [[\"overview\", \"Overview\"], [\"maturity\", \"Maturity\"], [\"domains\", \"Domains\"], [\"plan\", \"Action plan\"], [\"findings\", \"Findings\"],\n  [\"discuss\", \"Still to answer\"], [\"tables\", \"Data\"]];\n\nfunction render(p      )         {\n  const part = sections(p);\n  const nav = NAV.map(([i, t]) => `<a href='#${i}'>${t}</a>`).join(\"\") + \"<span class='flash' role='status' data-flash hidden></span>\";\n  const exports = p.offline ? \"<button id='dl-toml'>Download answers (answers.toml)</button><button id='dl-answers'>Download answers (JSON)</button>\" +\n    \"<button id='ld-answers'>Load answers</button><input type='file' id='ld-file' accept='.toml,.json' hidden><span role='status' id='ld-status'></span>\" : \"\";\n  return \"<!doctype html><html lang='en'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'>\" +\n    `<title>Code Trust Review – ${esc(p.customer)}</title><style>${CSS}</style></head><body><main>` +\n    header(p) + part.overview + `<nav class='noprint'>${nav}</nav>` + part.maturity + part.domains + part.plan + part.findings + part.discuss +\n    tablesSection(p.tables ?? { projects: [], gates: [], profiles: [] }) + basicsSection(p.basics) +\n    \"<div class='toolbar noprint'><button id='dl-csv'>Download findings (CSV)</button><button id='dl-json'>Download full results (JSON)</button>\" +\n    exports + `<button onclick='${PRINT}'>Print or save as PDF</button></div>` + part.footer +\n    `<script type='application/json' id='results'>${part.data}<\\/script><script>${JS}<\\/script>` +\n    (p.served ? `<div id='served' data-folder='${esc(p.served.folder)}' hidden></div><script>${p.served.script}<\\/script>` : \"\") +\n    (p.offlineScript ? `<script type='application/json' id='model'>${json(p.offlineScript.model)}<\\/script><script>${p.offlineScript.script}<\\/script>` : \"\") +\n    \"</main></body></html>\";\n}\nreturn { sections, pageUpdate, PRINT, render };\n})();\n\n// ---- packages/render/lib/rescore.ts\nconst __m16 = (() => {\n// What the saved report does with edits made in the browser: the same scoring and drawing as the app. Pure.\n                                                         \n                                                                           \nconst { truthy } = __m0;\nconst { buildRows, summarise } = __m2;\n                                                                \nconst { parseToml } = __m4;\nconst { sections } = __m15;\n\n                                                                                                                      \n                                                                                                                 \n                                                                                                        \n\n/** One edit per question: the new block (null = back to automatic) and the block it replaced. */\n                                                                             \n\nconst storageKey = (m       ) => `code-trust-review:${m.customer}:${m.collectedAt}`;\nconst baseOf = (m       , ref        ) => JSON.stringify(m.manual[ref] ?? null);\n\nfunction edit(m       , edits       , ref        , answer        , notes        )        {\n  const entry           = {};\n  if (answer.trim()) entry.answer = answer.trim();\n  if (notes.trim()) entry.notes = notes.trim();\n  return { ...edits, [ref]: { entry: truthy(entry) ? { ...entry, source: \"provided\" } : null, base: baseOf(m, ref) } };\n}\n\n/** answers.toml as it would be after the edits. An edit made against an answer the report no longer has is dropped. */\nfunction overridesAfter(m       , edits       )            {\n  const out                           = { ...m.manual };\n  for (const [ref, { entry, base }] of Object.entries(edits)) {\n    if (base !== baseOf(m, ref)) continue;\n    if (entry) out[ref] = entry;\n    else delete out[ref];\n  }\n  return out;\n}\n\n/** The edits after loading a downloaded answers.toml or answers.json: what the file answers replaces what is here. */\nfunction loadedAnswers(m       , edits       , text        )        {\n  const unusable = \"That file is not a downloaded answers.toml or answers.json.\";\n  let loaded         ;\n  try {\n    loaded = text.trimStart().startsWith(\"{\") ? JSON.parse(text) : parseToml(text.replace(/^\\uFEFF/, \"\"));\n  } catch {\n    throw new RangeError(unusable);\n  }\n  const refs = new Set        (m.questions.map((q) => q[0]));\n  const found = Object.entries(loaded                           )\n    .filter(([ref, entry]) => refs.has(ref) && entry !== null && typeof entry === \"object\" && !Array.isArray(entry));\n  if (!found.length) throw new RangeError(unusable);\n  const next = { ...edits };\n  for (const [ref, entry] of found) next[ref] = { entry: entry            , base: baseOf(m, ref) };\n  rescore(m, next); // an unusable answer fails here, before anything is kept\n  return next;\n}\n\nfunction rescore(m       , edits       ) {\n  const overrides = overridesAfter(m, edits);\n  const rows = buildRows(m.questions, m.auto, overrides, m.advice, m.why, m.titles);\n  const summary = summarise(rows, m.analysed);\n  const view = { rows, summary, basics: m.basics, customer: m.customer, facts: m.facts, generated: m.generated,\n    notes: m.notes, prompts: m.prompts, edit: { overrides, counts: false }, offline: true };\n  return { rows, summary, overrides, view, parts: sections(view) };\n}\nreturn { storageKey, edit, overridesAfter, loadedAnswers, rescore };\n})();\n\n// ---- packages/render/offline.ts\nconst __m17 = (() => {\n// Runs in the saved report.html: keeps edits in this browser and rescores without any server.\n/// <reference lib=\"dom\" />\nconst { changeText } = __m2;\nconst { answersToml } = __m4;\nconst { autosave } = __m7;\nconst { pageUpdate } = __m15;\nconst { edit, loadedAnswers, overridesAfter, rescore, storageKey } = __m16;\n\n                                           \n                                                                      \n\n/** Wire up the page. Called on load in the browser. */\nfunction start() {\n  const model        = JSON.parse(document.getElementById(\"model\") .textContent );\n  const key = storageKey(model);\n\n  let edits        = {};\n  try {\n    edits = JSON.parse(localStorage.getItem(key) ) || {};\n  } catch {\n    // storage switched off or unreadable: edits last as long as the page is open\n  }\n\n  const draw = () => {\n    const { parts } = rescore(model, edits);\n    for (const id of [\"overview\", \"maturity\", \"domains\", \"plan\", \"findings\", \"discuss\"]         ) {\n      document.getElementById(id) .outerHTML = parts[id];\n      wire(document.getElementById(id) );\n    }\n    document.querySelector(\"footer\") .outerHTML = parts.footer;\n    document.getElementById(\"results\") .textContent = parts.data;\n  };\n  // Edits kept from an earlier visit are drawn once, before anything is being typed.\n  if (Object.keys(edits).length) draw();\n\n  const redrawn = autosave(async (values) => {\n    const before = rescore(model, edits).summary;\n    const text = (name        ) => String(values[name] ?? \"\");\n    edits = edit(model, edits, values.ref, text(\"answer\"), text(\"notes\"));\n    const { view, summary } = rescore(model, edits);\n    const update = pageUpdate(view);\n    try {\n      localStorage.setItem(key, JSON.stringify(edits));\n    } catch {\n      return { update, error: \"This browser is not keeping the answer: download answers.toml before closing the page.\" };\n    }\n    return { update, message: changeText(before, summary) };\n  });\n\n  const picker = document.getElementById(\"ld-file\")                    ;\n  const said = document.getElementById(\"ld-status\") ;\n  document.getElementById(\"ld-answers\") .onclick = () => picker.click();\n  picker.onchange = async () => {\n    const file = picker.files?.[0];\n    if (!file) return;\n    try {\n      edits = loadedAnswers(model, edits, await file.text());\n      draw();\n      redrawn();\n      said.textContent = \"Answers loaded.\";\n      localStorage.setItem(key, JSON.stringify(edits));\n    } catch (e) {\n      said.textContent = e instanceof RangeError ? e.message : \"Answers loaded, but this browser is not keeping them.\";\n    }\n    picker.value = \"\";\n  };\n  document.getElementById(\"dl-toml\") .onclick = () => save(\"answers.toml\", \"text/plain\", answersToml(overridesAfter(model, edits)));\n  document.getElementById(\"dl-answers\") .onclick = () => save(\"answers.json\", \"application/json\", JSON.stringify(overridesAfter(model, edits), null, 1));\n}\n\nif (typeof document !== \"undefined\") start();\nreturn { start };\n})();\n})();\n";
const pageScript = () => PAGE;
const EDIT = "(() => {\n\"use strict\";\n// ---- packages/compat/python.ts\nconst __m0 = (() => {\n// Python behaviour the sheet port depends on: truthiness, rounding and text formatting.\n// Pure: no node: imports, because the dashboard page bundles it too.\n\n/** Python truthiness: an empty list or object is false. */\nfunction truthy(value         )          {\n  if (Array.isArray(value)) return value.length > 0;\n  if (value !== null && typeof value === \"object\") return Object.keys(value).length > 0;\n  return Boolean(value);\n}\n\n/** `a or b or c`: the first truthy value, else the last one. */\n                                                         \n                                                                                   \nfunction or(...values           )          {\n  return values.find(truthy) ?? values[values.length - 1];\n}\n\n/** `obj.get(key, fallback)`: the fallback applies only when the key is absent. */\n                                                                                                         \n                                                                                                                                          \nfunction get(obj         , key             , fallback          = null)          {\n  return obj && Object.prototype.hasOwnProperty.call(obj, key) ? (obj                                )[key] : fallback;\n}\n\n/** `f\"{x:.{digits}f}\"`: exact ties go to the even digit, unlike Number.toFixed. */\nfunction fixed(x        , digits        )         {\n  const [whole, fraction] = Math.abs(x).toFixed(100).split(\".\");\n  const rest = fraction.slice(digits);\n  let kept = BigInt(whole + fraction.slice(0, digits));\n  const half = \"5\".padEnd(rest.length, \"0\");\n  if (rest > half || (rest === half && kept % 2n === 1n)) kept += 1n;\n  const text = kept.toString().padStart(digits + 1, \"0\");\n  const sign = x < 0 ? \"-\" : \"\";\n  return sign + (digits ? `${text.slice(0, -digits)}.${text.slice(-digits)}` : text);\n}\n\n/** `round(x)`: half to even. */\nfunction round(x        )         {\n  return Number(fixed(x, 0));\n}\n\n/** `f\"{x:g}\"` for the small numbers used here. */\nfunction general(x        )         {\n  return String(Number(x.toPrecision(6)));\n}\n\n/** `f\"{n:,}\"` */\nfunction commas(n        )         {\n  const text = String(n);\n  const start = text.startsWith(\"-\") ? 1 : 0;\n  let end = start;\n  while (end < text.length && text[end] >= \"0\" && text[end] <= \"9\") end++;\n  let whole = text.slice(start, end);\n  for (let at = whole.length - 3; at > 0; at -= 3) whole = `${whole.slice(0, at)},${whole.slice(at)}`;\n  return text.slice(0, start) + whole + text.slice(end);\n}\n\n/** `s.rstrip(chars)`. A loop, because a regex such as /x+$/ backtracks badly on long runs. */\nfunction rstrip(text        , chars        )         {\n  let end = text.length;\n  while (end > 0 && chars.includes(text[end - 1])) end--;\n  return text.slice(0, end);\n}\n\n/** `s.strip(chars)` */\nfunction strip(text        , chars        )         {\n  let start = 0;\n  while (start < text.length && chars.includes(text[start])) start++;\n  return rstrip(text.slice(start), chars);\n}\n\n/** `repr(value)` */\nfunction repr(value         )         {\n  if (typeof value === \"string\") {\n    const quote = value.includes(\"'\") && !value.includes('\"') ? '\"' : \"'\";\n    const body = value.replaceAll(\"\\\\\", \"\\\\\\\\\").replaceAll(\"\\n\", \"\\\\n\").replaceAll(\"\\r\", \"\\\\r\").replaceAll(\"\\t\", \"\\\\t\");\n    return quote + (quote === \"'\" ? body.replaceAll(\"'\", \"\\\\'\") : body) + quote;\n  }\n  if (Array.isArray(value)) return `[${value.map(repr).join(\", \")}]`;\n  if (value !== null && typeof value === \"object\") {\n    return `{${Object.entries(value).map(([k, v]) => `${repr(k)}: ${repr(v)}`).join(\", \")}}`;\n  }\n  return str(value);\n}\n\n/** `str(value)` */\nfunction str(value         )         {\n  if (value === null || value === undefined) return \"None\";\n  if (typeof value === \"boolean\") return value ? \"True\" : \"False\";\n  return typeof value === \"object\" ? repr(value) : String(value);\n}\n\n/** `html.escape(value)` */\nfunction escapeHtml(value        )         {\n  return value.replaceAll(\"&\", \"&amp;\").replaceAll(\"<\", \"&lt;\").replaceAll(\">\", \"&gt;\").replaceAll('\"', \"&quot;\").replaceAll(\"'\", \"&#x27;\");\n}\n\nfunction lines(text        )           {\n  const out = text.split(/\\r\\n|\\r|\\n/);\n  if (out[out.length - 1] === \"\") out.pop();\n  return out;\n}\n\nfunction compare                           (a   , b   )         {\n  return a < b ? -1 : a > b ? 1 : 0;\n}\n\n/** `Counter`: counts in first-seen order. */\nfunction count   (items     )                 {\n  const out = new Map           ();\n  for (const item of items) out.set(item, (out.get(item) ?? 0) + 1);\n  return out;\n}\n\n/** `Counter.most_common()`: highest count first, ties in first-seen order. */\nfunction mostCommon   (counter                )                {\n  return [...counter].sort((a, b) => b[1] - a[1]);\n}\n\n/** sum() of floats as Python 3.12+ does it (Neumaier compensation): a plain loop can differ in the last digit. */\nfunction sum(values          )         {\n  let total = 0;\n  let lost = 0;\n  for (const value of values) {\n    const next = total + value;\n    lost += Math.abs(total) >= Math.abs(value) ? total - next + value : value - next + total;\n    total = next;\n  }\n  return total + lost;\n}\nreturn { truthy, or, get, fixed, round, general, commas, rstrip, strip, repr, str, escapeHtml, lines, compare, count, mostCommon, sum };\n})();\n\n// ---- packages/render/lib/filter.ts\nconst __m1 = (() => {\n// Which rows a table shows: the include and exclude picks and the typed expression of each column. Pure.\n\n/** A pick: a pattern found anywhere in a value (* is a wildcard), or, when exact, one whole value. */\n                                                                         \n                                                                 \n                                             \n\nconst PAGE = 50;\nconst empty = ()               => ({ chips: [], expression: \"\" });\n\n/** Case-insensitive substring; * stands for any run of characters. No regular expression, so no backtracking. */\nfunction contains(pattern        )                             {\n  const parts = pattern.toLowerCase().split(\"*\");\n  return (value) => {\n    const text = value.toLowerCase();\n    let from = 0;\n    return parts.every((part) => {\n      const at = text.indexOf(part, from);\n      from = at + part.length;\n      return at >= 0;\n    });\n  };\n}\n\nconst matches = (chip      , value        ) => (chip.exact ? value === chip.pattern : contains(chip.pattern)(value));\n\nconst excluded = (value        , chips        ) => chips.some((c) => !c.include && matches(c, value));\n\n/** A row passes when it matches at least one include (if there is any) and no exclude. */\nfunction picked(value        , chips        )          {\n  const includes = chips.filter((c) => c.include);\n  return (!includes.length || includes.some((c) => matches(c, value))) && !excluded(value, chips);\n}\n\n/** Excluded by a pattern, which ticking the one value cannot undo: its chip has to go. */\nconst held = (value        , chips        ) => chips.some((c) => !c.include && !c.exact && matches(c, value));\n\nconst NUMBER = /^\\d+(?:\\.\\d+)?$/;\nconst OPERATORS                                                = [[\">=\", (n, v) => n >= v], [\"<=\", (n, v) => n <= v],\n  [\">\", (n, v) => n > v], [\"<\", (n, v) => n < v], [\"=\", (n, v) => n === v]];\n\n/** Number filters: 42, >100, >=100, <30, <=30 or 10-50. null when it is none of these. */\nfunction range(expression        )                                  {\n  const s = expression.replaceAll(\" \", \"\").replaceAll(\",\", \"\");\n  const ends = s.split(\"-\");\n  if (ends.length === 2 && ends.every((end) => NUMBER.test(end))) {\n    const [a, b] = ends.map(Number);\n    return (n) => n >= Math.min(a, b) && n <= Math.max(a, b);\n  }\n  const [operator, test] = OPERATORS.find(([o]) => s.startsWith(o)) ?? [\"\", (n        , v        ) => n === v];\n  const rest = s.slice(operator.length);\n  if (!NUMBER.test(rest)) return null;\n  const v = Number(rest);\n  return (n) => test(n, v);\n}\n\nfunction passes(value        , filter              , kind      )          {\n  if (!picked(value, filter.chips)) return false;\n  const expression = filter.expression.trim();\n  if (!expression) return true;\n  if (kind !== \"num\") return value.toLowerCase().includes(expression.toLowerCase());\n  const within = range(expression);\n  return !within || within(Number.parseFloat(value.replaceAll(\",\", \"\")));\n}\n\n/** The distinct values with how many rows have each, commonest first and then by value. */\nfunction distinct(values          )                     {\n  const counts = new Map                ();\n  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);\n  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], \"en\", { numeric: true }));\n}\n\n/** Add a pattern pick, replacing the same pattern picked either way. */\nfunction add(chips        , chip      )         {\n  return [...chips.filter((c) => c.pattern !== chip.pattern || c.exact !== chip.exact), chip];\n}\n\n/** Tick or untick one value. */\nfunction toggle(chips        , value        , on         )         {\n  const rest = chips.filter((c) => !(c.exact && c.pattern === value));\n  const exact = (include         )       => ({ include, pattern: value, exact: true });\n  if (on) return picked(value, rest) ? rest : [...rest, exact(true)];\n  // With other includes left, dropping this value's own include may be enough.\n  if (rest.some((c) => c.include)) return picked(value, rest) ? [...rest, exact(false)] : rest;\n  return [...chips.filter((c) => c.include || !c.exact || c.pattern !== value), exact(false)];\n}\n\nconst label = (column        , chip      ) => {\n  const pattern = chip.exact ? `\"${chip.pattern}\"` : chip.pattern;\n  return `${column}: ${chip.include ? \"+\" : \"−\"} ${pattern}`;\n};\n\n/** Filters of every table, by table title and column heading, as they are kept in the address. */\n                                                                 \n                                                                                   \n\nfunction encode(state       )         {\n  const stored         = {};\n  for (const [table, columns] of Object.entries(state)) {\n    for (const [column, f] of Object.entries(columns)) {\n      if (!f.chips.length && !f.expression) continue;\n      (stored[table] ??= {})[column] = [f.chips.map((c) => [Number(c.include), c.pattern, Number(c.exact)]), f.expression];\n    }\n  }\n  return Object.keys(stored).length ? \"f=\" + encodeURIComponent(JSON.stringify(stored)) : \"\";\n}\n\n/** The filters in an address (\"#f=…\" or \"#part&f=…\"). Anything else in it, or damaged, is no filter. */\nfunction decode(hash        )        {\n  const found = hash.slice(1).split(\"&\").find((part) => part.startsWith(\"f=\"));\n  const state        = {};\n  if (!found) return state;\n  try {\n    for (const [table, columns] of Object.entries(JSON.parse(decodeURIComponent(found.slice(2)))          )) {\n      for (const [column, [chips, expression]] of Object.entries(columns)) {\n        (state[table] ??= {})[column] = { expression: String(expression),\n          chips: chips.map(([include, pattern, exact]) => ({ include: Boolean(include), pattern: String(pattern), exact: Boolean(exact) })) };\n      }\n    }\n  } catch {\n    return {};\n  }\n  return state;\n}\nreturn { PAGE, empty, contains, excluded, picked, held, range, passes, distinct, add, toggle, label, encode, decode };\n})();\n\n// ---- packages/render/lib/picker.ts\nconst __m2 = (() => {\n// The filter popover of each table column, the chips it leaves, and the rows they hide. Runs in the browser.\n/// <reference lib=\"dom\" />\nconst { escapeHtml: esc } = __m0;\nconst { add, contains, decode, distinct, empty, encode, excluded, held, label, PAGE, passes, picked, range, toggle } = __m1;\n\n                                                                            \n\n/** Wire every table of the page. Returns what to call after some tables were drawn again. */\nfunction tableFilters()                          {\n  const state = decode(location.hash);\n  let open              = null;\n  let popover                     = null;\n\n  const all = (root                    , selector        ) => [...root.querySelectorAll             (selector)];\n  const boxes = () => all(document, \".datatable\");\n  const box = (table        ) => boxes().find((b) => b.dataset.table === table) ;\n  const heads = (b         ) => all(b, \"th\");\n  const headName = (th         ) => th.querySelector(\".head-name\") .textContent ;\n  const kind = (th             ) => th.dataset.type        ;\n  const rows = (b         ) => all(b, \"tbody tr\");\n  const values = (b         , column        ) => rows(b).map((r) => r.querySelectorAll(\"td\")[column].textContent );\n  const filterOf = (table        , column        )               => ((state[table] ??= {})[column] ??= empty());\n  const current = () => {\n    const b = box(open .table);\n    const th = heads(b)[open .column];\n    return { b, th, name: headName(th), filter: filterOf(open .table, headName(th)) };\n  };\n  const control = (selector        ) => popover .querySelector                   (selector) ;\n\n  /** Hide the rows that do not pass, and show what is filtered: count, badges, chips and the line for print. */\n  function paint(b             ) {\n    const columns = heads(b).map((th) => ({ th, name: headName(th), kind: kind(th), filter: state[b.dataset.table ]?.[headName(th)] ?? empty() }));\n    let shown = 0;\n    for (const row of rows(b)) {\n      const cells = row.querySelectorAll(\"td\");\n      row.hidden = !columns.every((c, i) => passes(cells[i].textContent , c.filter, c.kind));\n      if (!row.hidden) shown += 1;\n    }\n    b.querySelector(\".count\") .textContent = `${shown} of ${rows(b).length} rows`;\n    const chips                                                   = [];\n    columns.forEach((c, i) => {\n      const mine = c.filter.chips.map((chip, n) => ({ column: i, chip: n, text: label(c.name, chip) }));\n      const expression = c.filter.expression.trim();\n      if (expression && (c.kind !== \"num\" || range(expression))) mine.push({ column: i, chip: -1, text: `${c.name}: ${expression}` });\n      chips.push(...mine);\n      const badge = c.th.querySelector             (\".on-count\") ;\n      badge.textContent = String(mine.length);\n      badge.hidden = !mine.length;\n    });\n    const row = b.querySelector             (\".chiprow\") ;\n    row.hidden = !chips.length;\n    row.querySelector(\"td\") .innerHTML = chips.map((c) =>\n      `<button type='button' class='pickchip' data-column='${c.column}' data-remove='${c.chip}' aria-label='Remove filter ${esc(c.text)}'>` +\n      `${esc(c.text)} <span aria-hidden='true'>✕</span></button>`).join(\"\");\n    b.querySelector(\".printfilters\") .textContent = chips.length ? \"Filtered by: \" + chips.map((c) => c.text).join(\"; \") : \"\";\n  }\n\n  function remember() {\n    const first = location.hash.slice(1).split(\"&\")[0];\n    const anchor = first.startsWith(\"f=\") ? \"\" : first;\n    try {\n      history.replaceState(null, \"\", \"#\" + [anchor, encode(state)].filter(Boolean).join(\"&\"));\n    } catch {\n      // some viewers of saved files do not allow it: the filters then last as long as the page\n    }\n  }\n\n  function changed(b             ) {\n    paint(b);\n    remember();\n  }\n\n  const found = () => distinct(values(current().b, open .column)).filter(([value]) => contains(open .search)(value));\n\n  function option(value        , n        , at        , filter              , focus        )         {\n    const on = picked(value, filter.chips);\n    const locked = held(value, filter.chips) ? \" aria-disabled='true' title='Left out by a filter chip: remove the chip to bring it back'\" : \"\";\n    const tab = at === focus ? 0 : -1;\n    return `<li role='option' tabindex='${tab}' data-at='${at}' aria-selected='${on}' aria-checked='${on}'${locked}>` +\n      `<span class='box' aria-hidden='true'>${on ? \"☑\" : \"☐\"}</span><span class='value'>${esc(value)}</span><span class='n'>${n}</span></li>`;\n  }\n\n  /** The values, their pages and the two buttons: what a search or a pick changes. */\n  function list(focus = -1) {\n    const { filter } = current();\n    const matching = found();\n    const last = Math.max(0, Math.ceil(matching.length / PAGE) - 1);\n    open .page = Math.min(open .page, last);\n    const from = open .page * PAGE;\n    const shown = matching.slice(from, from + PAGE);\n    const listbox = popover .querySelector             (\"[role=listbox]\") ;\n    listbox.innerHTML = shown.map(([value, n], i) => option(value, n, i, filter, Math.max(focus, 0))).join(\"\");\n    control(\".shown\").textContent = matching.length ? `Showing ${from + 1}–${from + shown.length} of ${matching.length}` : \"No matching values\";\n    control(\"[data-act=prev]\").disabled = open .page === 0;\n    control(\"[data-act=next]\").disabled = open .page === last;\n    for (const act of [\"include\", \"exclude\"]) control(`[data-act=${act}]`).disabled = !open .search.trim();\n    if (focus >= 0) all(listbox, \"[role=option]\")[focus]?.focus();\n  }\n\n  function close(returnFocus         ) {\n    if (!open) return;\n    const button = box(open.table)?.querySelectorAll             (\".pick\")[open.column];\n    popover .remove();\n    button?.setAttribute(\"aria-expanded\", \"false\");\n    if (returnFocus) button?.focus();\n    [open, popover] = [null, null];\n  }\n\n  function show(button             ) {\n    const b = button.closest             (\".datatable\") ;\n    const column = all(b, \".pick\").indexOf(button);\n    close(false);\n    open = { table: b.dataset.table , column, search: \"\", page: 0 };\n    const { th, name, filter } = current();\n    const num = kind(th) === \"num\";\n    const expression = `<label>${num ? \"Range\" : \"Rows containing\"}<input type='text' data-expr autocomplete='off' value='${esc(filter.expression)}' ` +\n      `placeholder='${num ? \"&gt;100, &lt;30 or 10-50\" : \"text\"}'></label>`;\n    popover = document.createElement(\"div\");\n    popover.className = \"popover card noprint\";\n    popover.setAttribute(\"role\", \"dialog\");\n    popover.setAttribute(\"aria-label\", `Filter ${open.table} by ${name}`);\n    popover.innerHTML = (num ? expression : \"\") +\n      `<input type='search' data-search autocomplete='off' placeholder='Search values (* is a wildcard)' aria-label='Search values of ${esc(name)}'>` +\n      \"<div class='acts'><button type='button' data-act='include'>Include matching</button><button type='button' data-act='exclude'>Exclude matching</button></div>\" +\n      `<ul role='listbox' aria-multiselectable='true' aria-label='Values of ${esc(name)}'></ul>` +\n      \"<div class='pages'><button type='button' data-act='prev'>Prev</button><span class='shown' role='status'></span><button type='button' data-act='next'>Next</button></div>\" +\n      (num ? \"\" : expression);\n    document.body.appendChild(popover);\n    // Under its button, floating over the page, and never past the right edge.\n    const at = button.getBoundingClientRect();\n    popover.style.top = `${at.bottom + scrollY + 4}px`;\n    popover.style.left = `${Math.max(8, Math.min(at.left, innerWidth - 308)) + scrollX}px`;\n    button.setAttribute(\"aria-expanded\", \"true\");\n    list();\n    popover.querySelector             (num ? \"[data-expr]\" : \"[data-search]\") .focus();\n  }\n\n  function tick(chosen             ) {\n    const { b, filter } = current();\n    const at = Number(chosen.dataset.at);\n    const [value] = found()[open .page * PAGE + at];\n    if (held(value, filter.chips)) return;\n    filter.chips = toggle(filter.chips, value, excluded(value, filter.chips) || !picked(value, filter.chips));\n    changed(b);\n    list(at);\n  }\n\n  function act(name        ) {\n    const { b, filter } = current();\n    if (name === \"include\" || name === \"exclude\") {\n      filter.chips = add(filter.chips, { include: name === \"include\", pattern: open .search.trim(), exact: false });\n      changed(b);\n    } else open .page += name === \"next\" ? 1 : -1;\n    list();\n  }\n\n  function inPopover(target             ) {\n    const button = target.closest             (\"[data-act]\");\n    const chosen = target.closest             (\"[role=option]\");\n    if (button) act(button.dataset.act );\n    else if (chosen) tick(chosen);\n  }\n\n  /** A chip's cross, or \"Clear filters\". */\n  function remove(target             ) {\n    const b = target.closest             (\".datatable\");\n    const chip = target.closest             (\"[data-remove]\");\n    if (b && chip) {\n      const filter = filterOf(b.dataset.table , headName(heads(b)[Number(chip.dataset.column)]));\n      if (chip.dataset.remove === \"-1\") filter.expression = \"\";\n      else filter.chips.splice(Number(chip.dataset.remove), 1);\n      changed(b);\n    } else if (b && target.closest(\".clear\")) {\n      delete state[b.dataset.table ];\n      changed(b);\n    }\n  }\n\n  document.addEventListener(\"click\", (e) => {\n    const target = e.target               ;\n    if (popover && target.closest(\".popover\")) return inPopover(target);\n    const pick = target.closest             (\".pick\");\n    if (pick) {\n      const same = open && box(open.table).querySelectorAll(\".pick\")[open.column] === pick;\n      return same ? close(true) : show(pick);\n    }\n    close(false);\n    remove(target);\n  });\n\n  document.addEventListener(\"input\", (e) => {\n    const target = e.target                    ;\n    if (!open || !target.closest(\".popover\")) return;\n    if (target.matches(\"[data-search]\")) {\n      open.search = target.value;\n      open.page = 0;\n      list();\n    } else if (target.matches(\"[data-expr]\")) {\n      const { b, th, filter } = current();\n      filter.expression = target.value;\n      target.setAttribute(\"aria-invalid\", String(kind(th) === \"num\" && Boolean(target.value.trim()) && !range(target.value)));\n      changed(b);\n    }\n  });\n\n  /** Arrows move among the values, starting from the search box. */\n  function move(target             , by        )          {\n    const options = all(popover , \"[role=option]\");\n    const from = options.indexOf(target.closest             (\"[role=option]\") );\n    if (!options.length || (from < 0 && !(by > 0 && target.matches(\"[data-search]\")))) return false;\n    const next = options[from < 0 ? 0 : Math.max(0, Math.min(options.length - 1, from + by))];\n    for (const o of options) o.setAttribute(\"tabindex\", o === next ? \"0\" : \"-1\");\n    next.focus();\n    return true;\n  }\n\n  const STEPS                         = { ArrowDown: 1, ArrowUp: -1 };\n  document.addEventListener(\"keydown\", (e) => {\n    if (!open) return;\n    const target = e.target               ;\n    const chosen = target.closest             (\"[role=option]\");\n    if (e.key === \"Escape\") close(true);\n    else if (chosen && (e.key === \"Enter\" || e.key === \" \")) tick(chosen);\n    else if (!(e.key in STEPS && move(target, STEPS[e.key]))) return;\n    e.preventDefault();\n  });\n\n  // A link to another part of the page replaces the address: put the filters back beside it.\n  addEventListener(\"hashchange\", () => {\n    if (!location.hash.includes(\"f=\")) remember();\n  });\n\n  const refresh = () => {\n    close(false);\n    boxes().forEach(paint);\n  };\n  refresh();\n  scrollToAnchor();\n  return { refresh };\n}\n\n/** An address that names a part of the page and filters is not one the browser can jump to by itself. */\nfunction scrollToAnchor() {\n  const [anchor, saved] = location.hash.slice(1).split(\"&\");\n  if (saved) document.getElementById(anchor)?.scrollIntoView();\n}\nreturn { tableFilters };\n})();\n\n// ---- packages/render/lib/autosave.ts\nconst __m3 = (() => {\n// Answering saves on its own, and the page is updated in place: nothing reloads, scrolls or takes the focus.\n// Runs in the browser, for the served report and the saved one; only how an answer is kept differs.\n/// <reference lib=\"dom\" />\n                                            \nconst { tableFilters } = __m2;\n\n                                                                                        \n                                                            \n\n                                           \n\nconst PAUSE = 600;\nconst SECTIONS = [\"overview\", \"maturity\", \"domains\", \"plan\"]         ;\n\nfunction autosave(save                                    ) {\n  const filters = tableFilters();\n  const kept = new Map                (); // what was last saved per question, so that nothing is saved twice\n  const waiting = new Map                                                ();\n  let queue                   = Promise.resolve(); // one save at a time, in the order typed\n  let score = document.querySelector             (\".headline\")?.dataset.score;\n  let fade                               ;\n\n  const part =                                  (form         , selector        ) => form.querySelector   (selector) ;\n\n  function read(form                 , reset         )         {\n    const values         = { ref: form.dataset.ref , reset };\n    if (!reset) for (const e of [...form.elements]                      ) if (e.name) values[e.name] = e.value;\n    return values;\n  }\n\n  function status(form         , text        , error = \"\") {\n    part(form, \"[data-save]\").textContent = text;\n    part(form, \"[data-retry]\").hidden = !error;\n    part(form, \".err\").textContent = error;\n  }\n\n  function send(form                 , reset = false) {\n    clearTimeout(waiting.get(form));\n    waiting.delete(form);\n    if (reset) for (const e of [...form.elements]                      ) if (e.name) e.value = \"\";\n    status(form, \"Saving…\");\n    queue = queue.then(async () => {\n      const values = read(form, reset);\n      const written = JSON.stringify(values);\n      if (kept.get(values.ref) !== written) {\n        const { update, error } = await save(values);\n        if (update) apply(update);\n        if (error) return status(form, \"Not saved,\", error);\n        kept.set(values.ref, written);\n      }\n      status(form, \"Saved\");\n    }).catch(() => status(form, \"Not saved,\", \"Something went wrong. Reload the page and try again.\"));\n  }\n\n  /** Change only what an answer can change. The forms stay as they are, with their focus and what is typed. */\n  function apply(update            ) {\n    const focused = document.activeElement;\n    const before = focused?.getBoundingClientRect().top;\n    for (const id of SECTIONS) {\n      document.getElementById(id) .outerHTML = update.sections[id];\n      wire(document.getElementById(id) );\n    }\n    filters.refresh();\n    document.querySelector(\"footer\") .outerHTML = update.sections.footer;\n    document.getElementById(\"results\") .textContent = update.data;\n    for (const [domain, html] of Object.entries(update.heads)) document.querySelector(`[data-head=\"${domain}\"]`) .innerHTML = html;\n    for (const [ref, item] of Object.entries(update.items)) {\n      const box = document.getElementById(\"q-\" + ref);\n      if (!box) continue;\n      box.dataset.s = item.status;\n      // A finding and a question still to answer show different parts.\n      const set = (selector        , change                          ) => {\n        const e = box.querySelector             (selector);\n        if (e) change(e);\n      };\n      set(\"[data-chip]\", (e) => (e.innerHTML = item.chip));\n      set(\"[data-source]\", (e) => (e.textContent = item.source));\n      set(\"[data-evidence]\", (e) => (e.innerHTML = item.evidence));\n      set(\"[data-seen]\", (e) => (e.innerHTML = item.seen));\n      set(\"[data-answered]\", (e) => (e.hidden = !item.answered));\n      set(\"[data-reset]\", (e) => (e.hidden = !item.reset));\n      set(\"[data-advice]\", (e) => {\n        const open = e.querySelector(\"details\")?.open;\n        e.innerHTML = item.advice;\n        const details = e.querySelector(\"details\");\n        if (open && details) details.open = true;\n      });\n    }\n    // Content above the cursor may have grown or shrunk: keep the control being used where it is on screen.\n    if (focused && before !== undefined) scrollBy({ top: focused.getBoundingClientRect().top - before, behavior: \"instant\" });\n    flag(update.score);\n  }\n\n  /** Said in the bar under the headline, which stays on screen, instead of going there. */\n  function flag(now        ) {\n    const note = document.querySelector             (\"[data-flash]\") ;\n    if (score !== undefined && score !== now) {\n      note.textContent = `Now ${now} (was ${score})`;\n      note.hidden = false;\n      clearTimeout(fade);\n      fade = setTimeout(() => (note.hidden = true), 6000);\n    }\n    score = now;\n  }\n\n  const formOf = (target                    ) => (target           ).closest                 (\"form.edit\");\n\n  // \"change\" is a choice being made, or a typed field being left.\n  document.addEventListener(\"change\", (e) => {\n    const form = formOf(e.target);\n    if (form) send(form);\n  });\n  document.addEventListener(\"input\", (e) => {\n    const form = formOf(e.target);\n    if (!form || (e.target                    ).name === \"answer\") return;\n    clearTimeout(waiting.get(form));\n    waiting.set(form, setTimeout(() => send(form), PAUSE));\n  });\n  document.addEventListener(\"keydown\", (e) => {\n    const form = formOf(e.target);\n    if (!form || e.key !== \"Enter\" || (e.target           ).closest(\"[data-reset],[data-retry]\")) return;\n    e.preventDefault();\n    send(form);\n  });\n  document.addEventListener(\"submit\", (e) => formOf(e.target) && e.preventDefault());\n  document.addEventListener(\"click\", (e) => {\n    const reset = (e.target           ).closest(\"[data-reset]\");\n    const button = reset ?? (e.target           ).closest(\"[data-retry]\");\n    const form = button && formOf(button);\n    if (form) send(form, Boolean(reset));\n  });\n  addEventListener(\"pagehide\", () => [...waiting.keys()].forEach((form) => send(form)));\n\n  /** Call after whole sections, forms included, were drawn again. */\n  return () => {\n    filters.refresh();\n    kept.clear();\n  };\n}\nreturn { autosave };\n})();\n\n// ---- packages/render/served.ts\nconst __m4 = (() => {\n// Only in the copy the app serves: each answer is posted to the app, which saves it and scores the review again.\n/// <reference lib=\"dom\" />\nconst { autosave } = __m3;\n\n/** Wire up the page. Called on load in the browser. */\nfunction start() {\n  const folder = document.getElementById(\"served\") .dataset.folder;\n\n  autosave(async (values) => {\n    try {\n      const sent = await fetch(\"/api/edit\", { method: \"POST\", keepalive: true, headers: { \"Content-Type\": \"application/json\" },\n        body: JSON.stringify({ folder, ...values }) });\n      return await sent.json();\n    } catch {\n      return { error: \"The tool is no longer running. Start it again, and open this review from the address it prints.\" };\n    }\n  });\n}\n\nif (typeof document !== \"undefined\") start();\nreturn { start };\n})();\n})();\n";
const editScript = () => EDIT;
return { SHEET_TEXT, SHEET_YOU_TEXT, ADVICE_TEXT, pageScript, editScript };
})();

// ---- packages/content/sheet.ts
const __m23 = (() => {
const { parsePrompts, parseSheet } = __m21;
const { SHEET_TEXT, SHEET_YOU_TEXT } = __m22;

/** [ref, domain, sub-area, question, flags, what a "Yes" looks like], in sheet order */
const QUESTIONS = parseSheet(SHEET_TEXT);

/** The same questions put to the person filling in the review. Exports keep the sheet's own words. */
const PROMPTS          = parsePrompts(SHEET_YOU_TEXT, QUESTIONS.map((q)      => q[0]));

/** Offered under "Additional details" on the setup screen: what the API can never answer. */
const NO_SIGNAL = QUESTIONS.filter((q) => q[4].split(" ").includes("D"));
return { QUESTIONS, PROMPTS, NO_SIGNAL };
})();

// ---- packages/content/texts.ts
const __m24 = (() => {

return { ADVICE_TEXT: __m22.ADVICE_TEXT, editScript: __m22.editScript, pageScript: __m22.pageScript };
})();

// ---- packages/render/lib/css.ts
const __m25 = (() => {
const CSS = String.raw`
:root{--bg:#f5f6f8;--card:#fff;--ink:#17202b;--mute:#566170;--line:#dfe3e9;--accent:#1d4f91;--accent-ink:#fff;
--strong:#16794a;--dev:#9a5b00;--weak:#b3261e;--na:#5d6876}
@media(prefers-color-scheme:dark){:root{--bg:#10141a;--card:#1a2029;--ink:#e8ecf1;--mute:#a0abb9;--line:#2b3440;--accent:#8db6ee;--accent-ink:#10141a;
--strong:#4cc38a;--dev:#f0a83c;--weak:#f2786d;--na:#98a3b2}}
*{box-sizing:border-box}html{scroll-behavior:smooth}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:1120px;margin:0 auto;padding:24px 18px 64px}
h1{font-size:28px;margin:0;line-height:1.2}h2{font-size:20px;margin:40px 0 4px}h3{font-size:16px;margin:0}
.lead{color:var(--mute);margin:2px 0 14px}.mute{color:var(--mute)}
nav{position:sticky;top:0;z-index:5;background:var(--bg);border-bottom:1px solid var(--line);margin:0 -18px;padding:8px 18px;display:flex;gap:16px;overflow-x:auto;white-space:nowrap}
nav a{color:var(--mute);text-decoration:none;font-size:14px}nav a:hover{color:var(--accent)}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:16px 18px}
.hero{display:grid;grid-template-columns:auto 1fr;gap:22px;align-items:center;margin-top:16px}
.ring{width:132px;height:132px}.ring text{fill:var(--ink)}.ring text:not(.m){font-size:26px;font-weight:700}.headline{text-align:center}.headline b{display:block}
.badge{display:inline-block;background:var(--accent);color:var(--accent-ink);border-radius:99px;padding:3px 14px;font-weight:600;font-size:14px}
.means{margin:10px 0 0;padding-left:18px}.means li{margin:3px 0}
.facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin-top:12px}
.facts div{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:9px 12px}
.facts b{display:block;font-size:19px}.facts span{font-size:12.5px;color:var(--mute)}
.ladder{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:12px 0}
.step{border:1px solid var(--line);border-radius:8px;padding:8px 10px;font-size:13.5px;background:var(--card)}
.step b{display:block}.step.done{border-color:var(--strong)}.step.now{border:2px solid var(--accent)}.step.todo{color:var(--mute)}
.blocker{border-left:4px solid var(--accent);margin-top:8px}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:14px}
@media(max-width:760px){.grid2,.hero{grid-template-columns:1fr}.ladder{grid-template-columns:1fr 1fr}.ring{margin:0 auto}}
.chip{display:inline-block;border-radius:99px;padding:0 9px;font-size:12.5px;font-weight:600;border:1px solid currentColor;white-space:nowrap}
.Strong{color:var(--strong)}.Developing{color:var(--dev)}.Weak{color:var(--weak)}.Yes,.good{color:var(--strong)}.Partial{color:var(--dev)}.No,.bad{color:var(--weak)}.NA{color:var(--na)}
svg .track{fill:var(--line)}svg .Strong{fill:var(--strong)}svg .Developing{fill:var(--dev)}svg .Weak{fill:var(--weak)}svg text{fill:var(--ink);font:13px system-ui,sans-serif}svg .m{fill:var(--mute)}
.plan{counter-reset:p;list-style:none;padding:0;margin:12px 0}
.plan>li{counter-increment:p;position:relative;padding-left:44px;margin:10px 0}
.plan>li::before{content:counter(p);position:absolute;left:0;top:14px;width:30px;height:30px;border-radius:50%;background:var(--accent);color:var(--accent-ink);text-align:center;line-height:30px;font-weight:700}
.plan .card{padding:12px 16px}.why{font-size:12.5px;color:var(--mute);text-transform:uppercase;letter-spacing:.04em}
.ev{color:var(--mute);font-size:14px;margin:4px 0}.adv p,.adv ul{margin:5px 0}.adv ul{padding-left:20px}
details.dom{background:var(--card);border:1px solid var(--line);border-radius:10px;margin:10px 0}
details.dom>summary{cursor:pointer;padding:12px 16px;font-weight:600;list-style:none;display:flex;gap:10px;align-items:center;flex-wrap:wrap}
details.dom>summary::-webkit-details-marker{display:none}details.dom>summary::before{content:"\25B8";color:var(--mute)}details.dom[open]>summary::before{content:"\25BE"}
details.dom .body{padding:0 16px 8px}
.f{border-top:1px solid var(--line);padding:10px 0}.f h3{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap;font-size:15px}
.looks{font-size:13.5px;margin:4px 0}.src{font-size:12px;color:var(--mute);font-weight:400}.ref{color:var(--mute);font-weight:400}
.f details summary{cursor:pointer;color:var(--accent);font-size:14px}
.toolbar{display:flex;gap:8px;flex-wrap:wrap;margin:12px 0}
button,.btn{font:inherit;font-size:14px;padding:5px 14px;border:1px solid var(--line);border-radius:99px;background:var(--card);color:var(--ink);cursor:pointer}
button.on{background:var(--accent);color:var(--accent-ink);border-color:var(--accent)}button:focus-visible,a:focus-visible,summary:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.disc{margin:10px 0}.disc dl{display:grid;grid-template-columns:130px 1fr;gap:4px 12px;margin:8px 0 0;font-size:14px}.disc dt{color:var(--mute)}.disc dd{margin:0}
@media(max-width:560px){.disc dl{grid-template-columns:1fr}}
.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:13.5px}
th,td{text-align:left;padding:7px 9px;border-bottom:1px solid var(--line);vertical-align:top}
th{color:var(--mute);font-weight:600;white-space:nowrap}table.sortable th{cursor:pointer}table.sortable th:hover{color:var(--accent)}
.pick{border:0;background:none;color:var(--mute);padding:0 3px;font-size:13px;vertical-align:baseline}
.pick[aria-expanded=true]{color:var(--accent)}
.on-count{display:inline-block;min-width:16px;border-radius:99px;background:var(--accent);color:var(--accent-ink);font-size:11px;line-height:16px;margin-left:3px}
.chiprow td{padding:6px 9px}.pickchip{font-size:12.5px;padding:1px 10px;margin:2px 6px 2px 0;border-color:var(--accent);font-weight:400}
.popover{position:absolute;z-index:8;width:300px;padding:10px;display:flex;flex-direction:column;gap:8px;box-shadow:0 8px 28px #0005;font-size:13.5px}
.popover label{color:var(--mute);font-size:12.5px}.popover input{display:block;width:100%;font:inherit;font-size:13.5px;padding:5px 8px;border:1px solid var(--line);border-radius:6px;background:var(--card);color:var(--ink)}
.popover input[aria-invalid=true]{border-color:var(--weak)}.popover .acts,.popover .pages{display:flex;gap:6px;justify-content:space-between;align-items:center}
.popover button{font-size:12.5px;padding:3px 10px}.popover button:disabled{opacity:.45;cursor:default}
.popover ul{list-style:none;margin:0;padding:0;max-height:260px;overflow-y:auto}
.popover li{display:flex;gap:8px;padding:3px 4px;border-radius:5px;cursor:pointer;align-items:baseline}
.popover li:hover,.popover li:focus-visible{background:var(--line);outline:none}.popover li[aria-disabled=true]{opacity:.55;cursor:default}
.popover .value{flex:1;overflow-wrap:anywhere}.popover .n{color:var(--mute);font-variant-numeric:tabular-nums}
.tabletools{margin:4px 0 6px}.clear{border:0;padding:0;background:none;color:var(--accent);text-decoration:underline;font-size:13px;margin-left:10px}
.printfilters{display:none;margin:0 0 6px}
td.n{white-space:nowrap;font-variant-numeric:tabular-nums}code{font-size:12.5px;background:var(--line);padding:1px 4px;border-radius:3px}a{color:var(--accent)}
.note{color:var(--mute);font-size:13px}
[hidden]{display:none!important}
form.edit{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px}
form.edit input,form.edit select{font:inherit;font-size:14px;padding:5px 8px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink)}
form.edit input[name=notes]{flex:1;min-width:180px}form.edit label{font-size:14px}form.edit input[name=count]{width:90px}
.flash{font-size:14px;font-weight:600;color:var(--accent);margin-left:auto}.save{font-size:13px;color:var(--mute)}.head{display:contents}
.platform{border-left:4px solid var(--dev);margin-top:12px}.platform p{margin:4px 0 0}
footer{margin-top:40px;color:var(--mute);font-size:13px}
@media print{
 @page{margin:14mm}
 body{background:#fff;color:#000;font-size:11pt}main{max-width:none;padding:0}
 nav,.noprint,.toolbar{display:none!important}
 .popover,.pick,.chiprow{display:none!important}.printfilters{display:block}
 .card,.f,.disc,.plan>li,details.dom,tr,.step{break-inside:avoid}
 h2{break-after:avoid;margin-top:22px}
 #maturity,#tables{break-before:page}
 details.dom>summary::before{content:""}a{color:#000;text-decoration:none}
 .card,details.dom{border-color:#bbb}
}
`;
return { CSS };
})();

// ---- packages/render/lib/markdown.ts
const __m26 = (() => {
const { escapeHtml: esc, lines } = __m3;

/** Just enough Markdown for advice.md: paragraphs, '-' bullets, **bold**, `code`, [links](url). */
function md(text        )         {
  const inline = (s        ) => esc(s)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/`(.+?)`/g, "<code>$1</code>")
    .replace(/\[([^\[\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  const out           = [];
  const para           = [];
  const items           = [];
  const flush = () => {
    if (para.length) out.push(`<p>${inline(para.splice(0).join(" "))}</p>`);
    if (items.length) out.push(`<ul>${items.splice(0).map((i) => `<li>${inline(i)}</li>`).join("")}</ul>`);
  };
  for (const line of lines(text)) {
    const s = line.trim();
    if (s.startsWith("- ") || s.startsWith("* ")) {
      if (para.length) flush();
      items.push(s.slice(2));
    } else if (!s) flush();
    else {
      if (items.length) flush();
      para.push(s);
    }
  }
  flush();
  return out.join("");
}
return { md };
})();

// ---- packages/render/lib/script.ts
const __m27 = (() => {
// The script of the dashboard page: the findings buttons, sorting and downloads.
const JS = String.raw`
const $=(s,r=document)=>[...r.querySelectorAll(s)];
const results=()=>JSON.parse(document.getElementById('results').textContent);
// Also called for sections the offline report redraws after an edit.
function wire(root){
 $('.filters button',root).forEach(b=>b.onclick=()=>{
  $('.filters button').forEach(x=>x.classList.toggle('on',x===b));
  const f=b.dataset.f;
  $('.f').forEach(e=>e.hidden=!(f==='all'||e.dataset.s===f));
  $('details.dom').forEach(d=>{d.hidden=!$('.f',d).some(e=>!e.hidden)})});
 $('table.sortable',root).forEach(t=>$('th',t).forEach((th,i)=>th.onclick=e=>{
  if(e.target.closest('button'))return;
  const dir=th.dataset.d==='1'?-1:1;$('th',t).forEach(x=>x.dataset.d='');th.dataset.d=dir===1?'1':'-1';
  const tb=t.tBodies[0],val=r=>{const c=r.cells[i];return c.dataset.v!==undefined?c.dataset.v:c.textContent};
  [...tb.rows].sort((a,b)=>{const x=val(a),y=val(b),nx=parseFloat(x),ny=parseFloat(y);
   return (isNaN(nx)||isNaN(ny)?x.localeCompare(y):nx-ny)*dir}).forEach(r=>tb.appendChild(r))}));}
wire(document);
function save(name,mime,text){const a=document.createElement('a');a.href='data:'+mime+';charset=utf-8,'+encodeURIComponent(text);a.download=name;a.click()}
// A leading quote stops a spreadsheet from running a note as a formula.
const q=v=>{let s=String(v==null?'':v);if(/^[=+@-]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"'};
document.getElementById('dl-csv').onclick=()=>{
 const h=['Ref','Domain','Sub-area','Capability question','What a "Yes" looks like','Answer','Score','Evidence / Notes','Priority'];
 save('findings.csv','text/csv',[h.map(q).join(',')].concat(results().findings.map(f=>[f.ref,f.domain,f.sub,f.question,f.looks,f.answer,f.score,[f.evidence,f.notes].filter(x=>x).join(' '),''].map(q).join(','))).join('\r\n'))};
document.getElementById('dl-json').onclick=()=>save('assessment.json','application/json',JSON.stringify(results(),null,1));
window.onbeforeprint=()=>$('details').forEach(d=>{d.dataset.o=d.open?'1':'';d.open=true});
window.onafterprint=()=>$('details').forEach(d=>{d.open=d.dataset.o==='1'});
`;
return { JS };
})();

// ---- packages/render/lib/table.ts
const __m28 = (() => {
// A sortable table with a filter on every column (see picker.ts).
const { commas, escapeHtml: esc, general, round, str } = __m3;

/** [header, key, kind], kind being text, choice, num or pct. */
                                              

const pct = (x               ) => (x === null ? "n/a" : `${round(x * 100)}%`);

function shownValue(v         , kind        )         {
  if (v === null || v === undefined || v === "") return "–";
  if (kind === "pct") return pct(v          );
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (kind === "num" && typeof v === "number") return Number.isInteger(v) ? commas(v) : general(v);
  return str(v);
}

/** A column heading with the button that opens its filter. */
const heading = (title        , header        , kind        ) =>
  `<th scope='col' data-type='${kind}'><span class='head-name'>${esc(header)}</span> <button type='button' class='pick noprint' aria-haspopup='dialog' ` +
  `aria-expanded='false' aria-label='Filter ${esc(title)} by ${esc(header)}'>▾<span class='on-count' hidden></span></button></th>`;

/** Cells carry data-v for sorting. */
function table(title        , cols          , rows                   , note = "")         {
  const records = rows                             ;
  const cells = records.map((r) => cols.map(([, key, kind]) => shownValue(r[key], kind)));
  const kinds = cols.map(([, , kind]) => (kind === "pct" ? "num" : kind));
  const head = cols.map(([h], i) => heading(title, h, kinds[i])).join("");
  const body = records.map((r, n) => "<tr>" + cols.map(([, key], i) =>
    `<td class='${kinds[i] === "num" ? "n" : ""}' data-v='${esc(str(r[key] ?? -1))}'>${esc(cells[n][i])}</td>`).join("") + "</tr>").join("");
  return `<div class='datatable' data-table='${esc(title)}'><h3 style='margin-top:22px'>${esc(title)}</h3>` + (note ? `<p class='note'>${esc(note)}</p>` : "") +
    `<div class='note tabletools'><span class='count' role='status'>${rows.length} of ${rows.length} rows</span>` +
    `<button type='button' class='clear noprint' aria-label='Clear filters for ${esc(title)}'>Clear filters</button></div><p class='printfilters note'></p>` +
    `<div class='card scroll'><table class='sortable'><thead><tr>${head}</tr><tr class='chiprow' hidden><td colspan='${cols.length}'></td></tr></thead>` +
    `<tbody>${body}</tbody></table></div></div>`;
}
return { pct, table };
})();

// ---- packages/render/lib/page.ts
const __m29 = (() => {
// The single-file HTML dashboard: no external scripts, fonts or images. Pure: the page bundles it to redraw after an edit.
const { commas, escapeHtml: esc, fixed, general, or, str, truthy } = __m3;
const { actionPlan, headline, LEVELS, manualAnswer, meaning, noteOf, progress, results } = __m14;
                                                                 
                                                                      
const { NOTE_HINTS } = __m21;
const { CSS } = __m25;
const { md } = __m26;
const { JS } = __m27;
const { pct, table } = __m28;

                                                                             

/** The answer controls. counts: the developer and repository numbers can be changed too (only the app can re-read them). */
                                                                                                                   

                                                                                                                                         
                                                                                

/** The question and "what a Yes looks like" as put to the reader; the sheet's words without a phrasing. */
const prompt = (v      , r     ) => v.prompts?.[r.ref] ?? r;

const NO_FACTS             = { product: "SonarQube", edition: "", version: "", loc: 0, projects: 0, users: null };
const json = (value         ) => JSON.stringify(value).replaceAll("<", "\\u003c");

/** Advice as HTML without the trailing 'See:' line (it is shown as a Documentation link). */
const adv = (text        ) => md(text.split("\n").filter((l) => !l.startsWith("See:")).join("\n"));

const docs = (link        ) => ` <a href='${esc(link)}' target='_blank' rel='noopener'>Documentation</a>`;

function chip(r     )         {
  const a = r.answer;
  let cls = a === "N/A" ? "NA" : a;
  if (r.reverse && (a === "Yes" || a === "No")) cls = a === "No" ? "good" : "bad";
  return `<span class="chip ${esc(cls ?? "")}">${esc(a ?? "")}</span>`;
}

/** The arc is the health score; the number is the sheet's Code Trust Score. */
const scoreLine = (s         ) => `${headline(s)} · level ${s.level}`;

function ring(s         )         {
  const r = 52;
  const c = 2 * 3.14159 * 52;
  const on = (s.score || 0) * c;
  const colour = ({ Strong: "strong", Developing: "dev", Provisional: "na" }                          )[s.rating ?? ""] ?? "weak";
  const total = s.total_score === null ? "n/a" : fixed(s.total_score, 2);
  return `<svg class="ring" viewBox="0 0 132 132" role="img" aria-label="Code Trust Score ${headline(s)}"><circle cx="66" cy="66" r="${r}" fill="none" stroke="var(--line)" stroke-width="12"/>` +
    `<circle cx="66" cy="66" r="${r}" fill="none" stroke="var(--${colour})" stroke-width="12" stroke-dasharray="${fixed(on, 1)} ${fixed(c, 1)}" transform="rotate(-90 66 66)" stroke-linecap="round"/>` +
    `<text x="66" y="70" text-anchor="middle" font-size="26" font-weight="700">${total}</text>` +
    `<text class="m" x="66" y="90" text-anchor="middle" font-size="12">out of ${s.out_of}</text>` +
    (s.rating === "Provisional" ? '<text class="m" x="66" y="104" text-anchor="middle" font-size="11">provisional</text>' : "") + "</svg>";
}

function domainBars(summary         )         {
  const out = [`<svg viewBox="0 0 640 ${40 * summary.domains.size + 8}" width="100%" role="img" aria-label="Score by domain">`];
  [...summary.domains].forEach(([name, dm], i) => {
    const y = 8 + i * 40;
    out.push(`<text x="0" y="${y + 15}">${esc(name)}</text><rect class="track" x="210" y="${y + 3}" width="300" height="16" rx="8"/>`);
    if (dm.score === null) out.push(`<text class="m" x="218" y="${y + 16}" font-size="12">Not scored</text>`);
    else {
      out.push(`<rect class="${dm.rating}" x="210" y="${y + 3}" width="${fixed(Math.max(dm.score * 300, 6), 0)}" height="16" rx="8"/>` +
        `<text x="552" y="${y + 16}" text-anchor="end" font-weight="600">${pct(dm.score)}</text><text class="m" x="560" y="${y + 16}" font-size="12">${dm.rating}</text>`);
    }
    out.push(`<text class="m" x="0" y="${y + 31}" font-size="12">${dm.n} of ${dm.total} questions scored</text>`);
  });
  return out.join("") + "</svg>";
}

/** The sheet's summary: every domain, then every sub-area. */
function scoreTables(summary         )         {
  const cols           = [["Points earned", "sum", "num"], ["Applicable", "n", "num"], ["Unanswered", "unanswered", "num"], ["Score", "score", "pct"]];
  const tail           = [["Rating", "rating", "choice"], ["Focus area", "focus", "choice"]];
  const row = (x       , names                        ) => ({ ...x, rating: x.rating ?? "not scored", ...names });
  const domains = [...summary.domains].map(([n, dm]) => row(dm, { domain: n }));
  const subs = [...summary.domains].flatMap(([n, dm]) => [...dm.subs].map(([s, x]) => row(x, { domain: n, sub: s })));
  return table("Domain scores", [["Domain", "domain", "text"], ...cols, ["Band (1-5)", "band", "num"], ...tail], domains) +
    table("Sub-area scores", [["Domain", "domain", "choice"], ["Sub-area", "sub", "text"], ...cols, ...tail], subs);
}

const tiles = (items                    ) =>
  "<div class='facts'>" + items.map(([k, v]) => `<div><b>${esc(v)}</b><span>${esc(k)}</span></div>`).join("") + "</div>";

function platformNotes(notes        )         {
  if (!notes.length) return "";
  return "<div class='card platform'><h3>Platform notes</h3>" + notes.map((n) =>
    `<p><strong>${esc(n.title)}.</strong> ${esc(n.text)}${docs(n.link)}</p>`).join("") + "</div>";
}

function overview(v      , facts            )         {
  const s = v.summary;
  const next = v.rows.find((r) => r.ref === s.blocked?.ref);
  const asked = next ? { ...s, blocked: { ...s.blocked , question: prompt(v, next).question } } : s;
  const lines = meaning(asked).filter(Boolean).map((x) => `<li>${esc(x)}</li>`).join("");
  const about                     = [["Product", `${facts.product}` + (facts.edition ? ` ${facts.edition}` : "")],
    ["Version", str(or(facts.version, facts.product.endsWith("Cloud") ? "Always current" : "unknown"))],
    ["Lines of code", commas(facts.loc)], ["Projects", commas(facts.projects)],
    ["User accounts", facts.users === null ? "unknown" : commas(facts.users)]];
  const badge = `<span class='badge'>Maturity level ${s.level} · ${esc(s.level_name)}</span>`;
  const means = `<ul class='means'>${lines}</ul>`;
  return "<section id='overview'><div class='card hero'><div class='headline' data-score='" + esc(scoreLine(s)) + "'>" + ring(s) + "<b>Code Trust Score</b></div><div>" +
    (s.provisional ? means + badge : badge + means) + "</div></div>" +
    `<p class='progress'><strong>${esc(progress(s))}</strong></p>` +
    tiles([["Health score", pct(s.score)], ["Points earned", general(s.points)], ["Questions applicable", String(s.applicable)],
      [`Unanswered (out of ${s.total})`, String(s.unanswered)]]) +
    tiles(about) + platformNotes(v.notes ?? []) + "</section>";
}

function header(v      )         {
  const collected = str(Object.fromEntries(v.basics).Collected ?? "");
  return `<header><h1>Code Trust Review</h1><p class='lead'>${esc(v.customer)}` +
    (collected ? ` · data collected ${esc(collected.slice(0, 10))}` : "") + "</p></header>";
}

function maturity(v      )         {
  const s = v.summary;
  const steps = Object.entries(LEVELS).map(([key, name]) => {
    const lv = Number(key);
    return `<div class='step ${lv < s.level ? "done" : lv === s.level ? "now" : "todo"}'><b>Level ${lv}</b>${esc(name)}` +
      `${lv === s.level ? " (you are here)" : ""}</div>`;
  }).join("");
  const b = s.blocked;
  let box        ;
  if (!b) box = "<div class='card blocker'><b>All maturity checks passed.</b> Keep the evidence below healthy and review it each quarter.</div>";
  else {
    const ev = esc(b.evidence) || "This could not be assessed from the API.";
    const todo = b.advice ? adv(b.advice) : "<p class='note'>Confirm the current practice with your team, then close the gap.</p>";
    box = `<div class='card blocker'><div class='why'>To reach level ${b.gate} (${esc(LEVELS[b.gate ] ?? "")})</div>` +
      `<h3>${esc(b.ref)} ${esc(v.prompts?.[b.ref]?.question ?? b.question)}</h3><p class='ev'><strong>What we saw:</strong> ${ev}</p>` +
      `<div class='adv'><strong>What to do:</strong>${todo}</div></div>`;
  }
  return "<section id='maturity'><h2>Maturity</h2><p class='lead'>Level 2 is the starting point. Each next level needs one check to pass, in order: " +
    "automated analysis in CI (level 3), a gate that enforces it (level 4), and clear ownership of gates and profiles (level 5).</p>" +
    `<div class='ladder'>${steps}</div>${box}</section>`;
}

const domainsSection = (s         ) =>
  `<section id='domains'><h2>Score by domain</h2><p class='lead'>Domain score = points earned / questions applicable. Strong is 80% or more, Developing 50% or more, otherwise Weak; below 60% is a focus area. The Code Trust Score is the sum of the domain scores.</p><div class='card'>${domainBars(s)}</div>${scoreTables(s)}</section>`;

function planSection(v      , plan                               )         {
  if (!plan.length) return "<section id='plan'><h2>Action plan</h2><p class='lead'>Nothing scored below full marks.</p></section>";
  const out = plan.map((a) => `<li><div class='card'><div class='why'>${esc(a.reason)}</div><h3>${esc(v.prompts?.[a.ref]?.question ?? a.title)}</h3>` +
    `<p class='ev'>${esc(a.evidence)}</p>` + (a.advice ? `<div class='adv'>${adv(a.advice)}</div>` : "") +
    `<div>${a.link ? docs(a.link) : ""}</div></div></li>`).join("");
  return "<section id='plan'><h2>Action plan</h2><p class='lead'>The most useful changes first: maturity blockers, then weak areas, then the biggest gaps.</p><ol class='plan'>" +
    out + "</ol></section>";
}

// The parts of one question that an answer can change. Shared by the page and by the update after an edit.
const answered = (r     ) => r.status !== "unanswered";
const attention = (r     ) => (r.status === "scored" && r.score  < 1 ? "attn" : "pass");
const shownChip = (r     ) => (r.answer ? chip(r) : "<span class='chip NA'>Blank</span>");
const evidenceLine = (r     ) => [r.evidence, r.notes].filter(Boolean).map((x) => esc(x)).join(" · ");
const seenLine = (r     ) => (esc(r.evidence) || "Nothing in the configuration points either way.") + (r.notes ? " · " + esc(r.notes) : "");
const adviceBlock = (r     ) =>
  r.advice ? `<details><summary>What to do</summary><div class='adv'>${adv(r.advice)}${r.link ? docs(r.link) : ""}</div></details>` : "";
const domainHead = (dm       ) =>
  (dm.score !== null ? `<span class='chip ${dm.rating}'>${dm.rating} ${pct(dm.score)}</span>` : "<span class='chip NA'>Not scored</span>") +
  `<span class='src'>${dm.n} of ${dm.total} scored</span>`;

/** The developer or repository number behind a question, when this report can change it. */
function countOf(ref        , edit         )                            {
  if (!edit.counts || (ref !== "1.2" && ref !== "1.3")) return null;
  return ref === "1.2" ? edit.developers : edit.repos;
}

const resettable = (ref     , edit         ) => truthy(or(edit.overrides[ref], {})) || truthy(countOf(ref, edit));

/** The answer controls of one question. There is no Save button: answering saves. */
function editor(r     , edit                            , discuss         )         {
  if (!edit) return "";
  const ref = r.ref;
  const entry = (or(edit.overrides[ref], {}) ?? {})            ;
  const current = manualAnswer(ref, entry.answer);
  const options = ["Yes", "Partial", "No", "N/A"].map((o) => `<option${o === current ? " selected" : ""}>${o}</option>`).join("");
  const control = `<select name='answer' aria-label='Answer to ${ref}'><option value=''>${discuss ? "Blank" : "Automatic"}</option>${options}</select>`;
  let count = "";
  if (edit.counts && (ref === "1.2" || ref === "1.3")) {
    const label = ref === "1.2" ? "Number of developers" : "Number of repositories";
    count = `<label>${label} <input name='count' inputmode='numeric' value='${esc(String(countOf(ref, edit) || ""))}'></label>`;
  }
  const form = `<form class='edit' data-ref='${ref}'>${count}${control}` +
    `<input name='notes' maxlength='500' placeholder='${esc(NOTE_HINTS[ref] ?? "Note (optional)")}' value='${esc(noteOf(entry))}' aria-label='Note for ${ref}'>` +
    "<span class='save' role='status'><span data-save></span> <button type='button' data-retry hidden>retry</button></span>" +
    `<button type='button' data-reset${resettable(ref, edit) ? "" : " hidden"}>Reset to automatic</button><span class='err bad' role='alert'></span></form>`;
  if (discuss) return `<div class='noprint'>${form}</div>`;
  return `<details class='noprint'><summary class='correct'>Correct this answer</summary>${form}</details>`;
}

function findingsSection(v      )         {
  const o = ["<section id='findings'><h2>Findings by domain</h2><p class='lead'>Every answered question. Source: <em>auto</em> is read directly, " +
    "<em>heuristic</em> is inferred, <em>provided</em> is what you told us, <em>override</em> was set by hand in answers.toml.</p>" +
    "<div class='toolbar filters noprint'><button class='on' data-f='all'>All</button><button data-f='attn'>Needs attention</button><button data-f='pass'>Passed</button></div>"];
  for (const [name, dm] of v.summary.domains) {
    const mine = v.rows.filter((r) => r.domain === name && answered(r));
    o.push(`<details class='dom' open><summary>${esc(name)} <span class='head' data-head='${esc(name)}'>${domainHead(dm)}</span></summary><div class='body'>`);
    if (!mine.length) o.push("<p class='note'>No question in this domain is answered yet. See Still to answer.</p>");
    for (const r of mine) {
      const gate = r.gate ? ` <span class='src'>maturity check for level ${r.gate}</span>` : "";
      const body = `<p class='looks'><strong>What a Yes looks like:</strong> ${esc(prompt(v, r).looks)}</p>` +
        `<p class='ev' data-evidence>${evidenceLine(r)}</p><div data-advice>${adviceBlock(r)}</div>` + editor(r, v.edit, false);
      o.push(`<article class='f' id='q-${r.ref}' data-s='${attention(r)}'><h3><span data-chip>${chip(r)}</span><span><span class='ref'>${esc(r.ref)}</span> ${esc(prompt(v, r).question)}</span>` +
        `<span class='src' data-source>${esc(r.source)}</span>${gate}</h3>${body}</article>`);
    }
    o.push("</div></details>");
  }
  return o.join("") + "</section>";
}

function discussSection(v      )         {
  const items = v.rows.filter((r) => !answered(r));
  const o = ["<section id='discuss'><h2>Still to answer</h2><p class='lead'>Blank questions are not part of the score, and the score is final only when none are left. " +
    "The SonarQube API cannot answer these honestly: these are questions for your team and your Sonar advisor.</p>"];
  for (const r of items) {
    o.push(`<div class='card disc' id='q-${r.ref}'><h3><span class='ref'>${esc(r.ref)}</span> ${esc(r.title === r.question ? prompt(v, r).question : r.title)} <span class='src'>${esc(r.domain)}</span> ` +
      `<span class='chip good' data-answered hidden>Answered</span></h3><dl><dt>Question to raise</dt><dd>${esc(prompt(v, r).question)}</dd>` +
      `<dt>What a Yes looks like</dt><dd>${esc(prompt(v, r).looks)}</dd>` +
      `<dt>What we saw</dt><dd data-seen>${seenLine(r)}</dd>` +
      `<dt>Why it matters</dt><dd class='adv'>${r.why ? md(r.why) : "Worth a short conversation."}</dd></dl>` +
      `${editor(r, v.edit, true)}</div>`);
  }
  if (!items.length) o.push("<p class='note'>Every question is answered.</p>");
  return o.join("") + "</section>";
}

function tablesSection(t        )         {
  const cap = 200;
  const pr = t.projects;
  return "<section id='tables'><h2>Data views</h2><p class='lead'>Click a column heading to sort, or its ▾ button to filter: " +
    "search the values, then include or exclude the matches. Filters on one table combine.</p>" +
    table("Projects", [["Project", "key", "text"], ["Name", "name", "text"], ["Lines of code", "loc", "num"], ["Days since analysis", "days", "num"],
      ["Stale (over 4 weeks)", "stale", "choice"], ["Gate result", "gate", "choice"], ["Quality gate", "gateName", "choice"]], pr.slice(0, cap),
    pr.length > cap ? `Largest ${cap} of ${pr.length} projects shown; filters search these ${cap} only.` : `${pr.length} projects.`) +
    table("Quality gates", [["Gate", "name", "text"], ["Type", "kind", "choice"], ["Default", "default", "choice"], ["Conditions", "conditions", "num"],
      ["Projects", "projects", "num"], ["Clean as You Code", "cayc", "choice"]], t.gates,
    "Clean as You Code is shown as 'built-in, unused' for built-in gates no project uses: that status says nothing about your setup.") +
    table("Quality profiles", [["Profile", "name", "text"], ["Language", "language", "choice"], ["Type", "kind", "choice"], ["Default", "default", "choice"],
      ["Projects", "projects", "num"], ["Inherits", "inherits", "choice"], ["Sonar way rules missing", "missing", "num"]], t.profiles) +
    "</section>";
}

const basicsSection = (basics                    ) =>
  "<section id='basics'><h2>Instance details</h2><div class='card disc'><dl>" +
  basics.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(str(v))}</dd>`).join("") + "</dl></div></section>";

function footer(v      )         {
  const s = v.summary;
  const how = !v.offline ? "" : " Answers you change here are kept in this browser: download answers.toml to keep these answers with the review, " +
    "or start the tool again and choose Open a previous review.";
  return `<footer>Generated from the SonarQube Web API. Scores count only applicable answers (${s.applicable} of ${s.total}; ${s.unanswered} unanswered).${how}</footer>`;
}

/** The parts of the page that depend on the answers, as HTML, plus the exportable data behind them. */
function sections(v      ) {
  const facts = v.facts ?? NO_FACTS;
  const plan = actionPlan(v.rows, v.summary);
  const data = json({ ...results(v.customer, v.rows, v.summary, facts, plan, v.generated ?? ""), platformNotes: v.notes ?? [] });
  return { overview: overview(v, facts), maturity: maturity(v), domains: domainsSection(v.summary), plan: planSection(v, plan),
    findings: findingsSection(v), discuss: discussSection(v), footer: footer(v), data };
}

/** What an edit changes on an open page: whole sections without controls, and the parts of each question. */
function pageUpdate(v      ) {
  const { overview, maturity, domains, plan, footer, data } = sections(v);
  const items = Object.fromEntries(v.rows.map((r) => [r.ref, { status: attention(r), chip: shownChip(r), source: r.source,
    evidence: evidenceLine(r), advice: adviceBlock(r), seen: seenLine(r), answered: answered(r),
    reset: v.edit ? resettable(r.ref, v.edit) : false }]));
  const heads = Object.fromEntries([...v.summary.domains].map(([name, dm]) => [name, domainHead(dm)]));
  return { sections: { overview, maturity, domains, plan, footer }, data, heads, items, score: scoreLine(v.summary) };
}

                                                       

                           
                  
                                             
                                                     
                                                                               
                                                            
  

/** The one inline event handler of the dashboard: a policy that restricts scripts has to name it. */
const PRINT = "window.print()";

const NAV = [["overview", "Overview"], ["maturity", "Maturity"], ["domains", "Domains"], ["plan", "Action plan"], ["findings", "Findings"],
  ["discuss", "Still to answer"], ["tables", "Data"]];

function render(p      )         {
  const part = sections(p);
  const nav = NAV.map(([i, t]) => `<a href='#${i}'>${t}</a>`).join("") + "<span class='flash' role='status' data-flash hidden></span>";
  const exports = p.offline ? "<button id='dl-toml'>Download answers (answers.toml)</button><button id='dl-answers'>Download answers (JSON)</button>" +
    "<button id='ld-answers'>Load answers</button><input type='file' id='ld-file' accept='.toml,.json' hidden><span role='status' id='ld-status'></span>" : "";
  return "<!doctype html><html lang='en'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'>" +
    `<title>Code Trust Review – ${esc(p.customer)}</title><style>${CSS}</style></head><body><main>` +
    header(p) + part.overview + `<nav class='noprint'>${nav}</nav>` + part.maturity + part.domains + part.plan + part.findings + part.discuss +
    tablesSection(p.tables ?? { projects: [], gates: [], profiles: [] }) + basicsSection(p.basics) +
    "<div class='toolbar noprint'><button id='dl-csv'>Download findings (CSV)</button><button id='dl-json'>Download full results (JSON)</button>" +
    exports + `<button onclick='${PRINT}'>Print or save as PDF</button></div>` + part.footer +
    `<script type='application/json' id='results'>${part.data}</script><script>${JS}</script>` +
    (p.served ? `<div id='served' data-folder='${esc(p.served.folder)}' hidden></div><script>${p.served.script}</script>` : "") +
    (p.offlineScript ? `<script type='application/json' id='model'>${json(p.offlineScript.model)}</script><script>${p.offlineScript.script}</script>` : "") +
    "</main></body></html>";
}
return { sections, pageUpdate, PRINT, render };
})();

// ---- packages/render/render.ts
const __m30 = (() => {

return { pageUpdate: __m29.pageUpdate, render: __m29.render, sections: __m29.sections, md: __m26.md };
})();

// ---- packages/scoring/lib/advice.ts
const __m31 = (() => {
const { lines } = __m3;

/** advice.md: one '## <ref> <title>' heading per question; a 'why:' line (neutral rationale) and free advice text underneath. */
function parseAdvice(text        ) {
  const sections                                                                   = {};
  let ref                = null;
  for (const line of lines(text)) {
    const m = /^##\s+(\d+\.\d+)(?![\p{L}\p{N}_])(.*)$/u.exec(line);
    if (m) {
      ref = m[1];
      sections[ref] = { title: m[2].trim(), why: "", advice: [] };
    } else if (line.startsWith("# ")) ref = null;
    else if (ref && line.toLowerCase().startsWith("why:")) sections[ref].why = line.slice(4).trim();
    else if (ref) sections[ref].advice.push(line);
  }
  const pick = (value                                                                 ) =>
    Object.fromEntries(Object.entries(sections).map(([k, v]) => [k, value(v)]))                          ;
  // advice: shown when a question scores below full marks; why: shown under Still to answer
  return { advice: pick((s) => s.advice.join("\n").trim()), why: pick((s) => s.why), titles: pick((s) => s.title) };
}
return { parseAdvice };
})();

// ---- packages/scoring/advice.ts
const __m32 = (() => {

return { parseAdvice: __m31.parseAdvice };
})();

// ---- packages/report/lib/report.ts
const __m33 = (() => {
// From collected data and answers to the scored dashboard page. Pure: the app, the command line and the viewer share it.
const { basics, buildTables, facts, platformNotes } = __m16;
const { Review } = __m18;
const { collectionTime } = __m7;
const { PROMPTS, QUESTIONS } = __m23;
const { ADVICE_TEXT, editScript, pageScript } = __m24;
                                                      
                                                       
const { render } = __m30;
const { parseAdvice } = __m32;
const { buildRows, summarise } = __m14;

                                                                                                                                          
                                                                                                                           
                         
                                                       
                         

/** {page, rows, summary, view, model}; nothing is read from SonarQube. Throws a RangeError for an unusable answer. */
function dashboard(data            , { customer, manual = {}, advice: text, served = null, answersFile = "answers.toml", ...given }                  ) {
  const provided = data.provided || {};
  const developers = given.developers || provided.developers || null;
  const repos = given.repos || provided.repos || null;
  const auto = new Review(QUESTIONS, data, developers, repos).run();
  const { advice, why, titles } = parseAdvice(text ?? ADVICE_TEXT);
  let rows;
  try {
    rows = buildRows(QUESTIONS, auto, manual, advice, why, titles);
  } catch (e) {
    throw new RangeError(`${answersFile}: ${(e         ).message}`);
  }
  const about = facts(data);
  const summary = summarise(rows, about.analysed);
  const collected = collectionTime(data.collectedAt);
  const view = { rows, summary, basics: basics(data), customer, facts: about, generated: collected.date, notes: platformNotes(data), prompts: PROMPTS };
  const editable = served !== null;
  const model = { customer, collectedAt: data.collectedAt ?? "", generated: view.generated, questions: QUESTIONS, auto, manual, advice, why,
    titles, analysed: about.analysed, basics: view.basics, facts: about, notes: view.notes, prompts: PROMPTS };
  const shown = { ...view, offline: !editable, edit: { overrides: manual, counts: editable, developers, repos } };
  const page = render({ ...shown, tables: buildTables(data, collected),
    served: editable ? { folder: served, script: editScript() } : null,
    offlineScript: editable ? null : { script: pageScript(), model } });
  return { page, rows, summary, view: shown, model };
}
return { dashboard };
})();

// ---- packages/report/report.ts
const __m34 = (() => {

return { dashboard: __m33.dashboard };
})();

// ---- packages/scoring/lib/csv.ts
const __m35 = (() => {
const { general } = __m3;
                                      

/** A leading quote stops a spreadsheet from running a note as a formula. */
const cell = (value        ) => (/^[=+\-@]/.test(value) ? "'" + value : value);
const quoted = (value        ) => (/[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);

/** The columns of the team sheet's Review tab, one row per question in sheet order. Blank answer = still to answer.
 *  Priority is left for the team. */
function answersCsv(rows       )         {
  const header = ["Ref", "Domain", "Sub-area", "Capability question", 'What a "Yes" looks like', "Answer", "Score", "Evidence / Notes", "Priority"];
  const body = rows.map((r) => [r.ref, r.domain, r.sub, r.question, r.looks, r.answer ?? "", r.score === null ? "" : general(r.score),
    cell([r.evidence, r.notes].filter(Boolean).join(" ")), ""]);
  return [header, ...body].map((line) => line.map(quoted).join(",") + "\r\n").join("");
}
return { answersCsv };
})();

// ---- packages/scoring/csv.ts
const __m36 = (() => {

return { answersCsv: __m35.answersCsv };
})();

// ---- packages/toml/lib/toml.ts
const __m37 = (() => {
// TOML for answers.toml (Node has no parser and the tool takes no dependencies). Pure: the dashboard page writes it too.
const { str, truthy } = __m3;
                                                       

                                                                            
                                                     

const EXAMPLE = `# Optional. The report is complete without this file.
# Use it to override an automated answer or to answer a question the API cannot see.
# An answer here always wins and is shown as "override". Re-run with --offline to apply it.
#
# ["2.6"]
# answer = "Yes"            # "Yes" | "Partial" | "No" | "N/A"
# notes = "Convention is <team>_<repo>; outliers are legacy."
`;

const tomlValue = (value         ) =>
  typeof value === "boolean" ? String(value) : JSON.stringify(str(value)).replaceAll("\x7f", "\\u007f");
const tomlKey = (key        ) => (/^[A-Za-z0-9_-]+$/.test(key) ? key : tomlValue(key));

/** The text of answers.toml. Comments added by hand are not kept. */
function answersToml(overrides           )         {
  const blocks = Object.entries(overrides)
    .filter(([, entry]) => entry && typeof entry === "object" && !Array.isArray(entry) && truthy(entry))
    .map(([ref, entry]) => `\n[${tomlValue(ref)}]\n` + Object.entries(entry          ).map(([k, v]) => `${tomlKey(k)} = ${tomlValue(v)}\n`).join(""));
  return EXAMPLE + blocks.join("");
}

const ESCAPES                         = { b: "\b", t: "\t", n: "\n", f: "\f", r: "\r", '"': '"', "\\": "\\" };
const BARE = /[A-Za-z0-9_-]/;

/** The number a bare word spells, or null. */
function asNumber(digits        )                {
  if (/^(0x[0-9A-Fa-f]+|0o[0-7]+|0b[01]+)$/.test(digits)) return Number(digits);
  if (/^[+-]?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/.test(digits)) return Number(digits);
  if (!/^[+-]?(inf|nan)$/.test(digits)) return null;
  if (digits.endsWith("nan")) return Number.NaN;
  return digits.startsWith("-") ? -Infinity : Infinity;
}

function parseToml(source        )            {
  const text = source.replaceAll("\r\n", "\n");
  let at = 0;
  const root            = Object.create(null);
  const declared = new Set        (); // tables named by a [header]: not to be declared twice
  const closed = new Set        (); // inline tables: nothing is added to them afterwards

  const fail = (what        )        => {
    const before = text.slice(0, at).split("\n");
    throw new RangeError(`${what} (at line ${before.length}, column ${before.at(-1) .length + 1})`);
  };
  const eat = (token        ) => (text.startsWith(token, at) ? ((at += token.length), true) : false);
  const expect = (token        ) => eat(token) || fail(`Expected "${token}"`);
  const spaces = () => { while (text[at] === " " || text[at] === "\t") at++; };
  const comment = () => { if (text[at] === "#") while (at < text.length && text[at] !== "\n") at++; };
  /** Whitespace, comments and newlines. */
  const blank = () => { for (;;) { spaces(); comment(); if (!eat("\n")) return; } };
  const isTable = (v         )                 => v !== null && typeof v === "object" && !Array.isArray(v);

  /** The character of a \\uXXXX or \\UXXXXXXXX escape, whose digits start here. */
  const unicode = (size        )         => {
    const hex = text.slice(at, at + size);
    const code = /^[0-9A-Fa-f]+$/.test(hex) && hex.length === size ? Number.parseInt(hex, 16) : Number.NaN;
    if (!(code <= 0x10ffff) || (code >= 0xd800 && code <= 0xdfff)) fail("Invalid unicode escape");
    at += hex.length;
    return String.fromCodePoint(code);
  };

  /** What follows a backslash in a basic string. */
  const escape = (multi         )         => {
    const e = text[at++];
    if (e in ESCAPES) return ESCAPES[e];
    if (e === "u") return unicode(4);
    if (e === "U") return unicode(8);
    if (!multi || !/^[ \t]*\n/.test(text.slice(at - 1))) return fail("Invalid escape");
    at--; // a backslash at the end of a line swallows the line break and the indentation
    while (" \t\n".includes(text[at] ?? "x")) at++;
    return "";
  };

  const allowed = (c        , multi         ) => {
    if (c === "\n" && !multi) fail("Unterminated string");
    if (c < " " && c !== "\t" && c !== "\n") fail("Illegal character in a string");
  };

  /** Past the closing quotes of a multi-line string: any quotes beyond the three belong to it. */
  const closing = (quote        )         => {
    let extra = "";
    at += 3;
    while (text[at] === quote) { extra += quote; at++; }
    return extra;
  };

  const string = ()         => {
    const quote = text[at];
    const multi = eat(quote.repeat(3));
    if (!multi) at++;
    else eat("\n");
    let out = "";
    for (;;) {
      if (at >= text.length) fail("Unterminated string");
      if (multi && text.startsWith(quote.repeat(3), at)) return out + closing(quote);
      const c = text[at++];
      if (!multi && c === quote) return out;
      allowed(c, multi);
      out += c === "\\" && quote !== "'" ? escape(multi) : c;
    }
  };

  const key = ()           => {
    const parts           = [];
    do {
      spaces();
      if (text[at] === '"' || text[at] === "'") parts.push(string());
      else {
        const start = at;
        while (BARE.test(text[at] ?? "")) at++;
        if (start === at) fail("Invalid statement");
        parts.push(text.slice(start, at));
      }
      spaces();
    } while (eat("."));
    return parts;
  };

  const descend = (from           , parts          )            => {
    let table = from;
    for (const part of parts) {
      let next            = table[part] ?? (table[part] = Object.create(null)             );
      if (Array.isArray(next)) next = next.at(-1) ;
      if (!isTable(next) || closed.has(next)) return fail("Cannot overwrite a value");
      table = next;
    }
    return table;
  };

  const assign = (table           ) => {
    const parts = key();
    expect("=");
    spaces();
    const target = descend(table, parts.slice(0, -1));
    const name = parts.at(-1) ;
    if (name in target) fail("Cannot overwrite a value");
    target[name] = value();
  };

  const array = ()              => {
    const items              = [];
    for (;;) {
      blank();
      if (eat("]")) return items;
      items.push(value());
      blank();
      if (!eat(",")) { expect("]"); return items; }
    }
  };

  const inlineTable = ()            => {
    const table            = Object.create(null);
    spaces();
    if (!eat("}")) {
      do { spaces(); assign(table); spaces(); } while (eat(","));
      expect("}");
    }
    closed.add(table);
    return table;
  };

  /** A boolean, number, date or time. */
  const scalar = ()            => {
    const word = /^[^\s,\]}#]+( \d\d:[^\s,\]}#]+)?/.exec(text.slice(at))?.[0] ?? "";
    at += word.length;
    if (word === "true" || word === "false") return word === "true";
    const digits = word.replace(/(?<=[0-9A-Fa-f])_(?=[0-9A-Fa-f])/g, "");
    const number = asNumber(digits);
    if (number !== null) return number;
    if (/^(\d{4}-\d\d-\d\d([Tt ]\d\d:\d\d:\d\d(\.\d+)?([Zz]|[+-]\d\d:\d\d)?)?|\d\d:\d\d:\d\d(\.\d+)?)$/.test(word)) return word;
    at -= word.length;
    return fail("Invalid value");
  };

  const value = ()            => {
    const c = text[at];
    if (c === '"' || c === "'") return string();
    if (eat("[")) return array();
    if (eat("{")) return inlineTable();
    return scalar();
  };

  /** A [table] or [[array of tables]] header, after its first bracket: the table that the following lines fill. */
  const header = ()            => {
    const many = eat("[");
    const parts = key();
    expect(many ? "]]" : "]");
    const parent = descend(root, parts.slice(0, -1));
    const name = parts.at(-1) ;
    if (many) {
      const list = (parent[name] ??= []);
      if (!Array.isArray(list)) return fail("Cannot overwrite a value");
      const table            = Object.create(null);
      list.push(table);
      return table;
    }
    const table = descend(parent, [name]);
    if (declared.has(table)) fail("Cannot declare a table twice");
    declared.add(table);
    return table;
  };

  let table = root;
  for (;;) {
    blank();
    if (at >= text.length) break;
    if (eat("[")) table = header();
    else assign(table);
    spaces();
    comment();
    if (at < text.length) expect("\n");
  }
  return plain(root)             ;
}

/** Ordinary objects with own properties only (a "__proto__" key stays a plain key). */
function plain(value           )            {
  if (Array.isArray(value)) return value.map(plain);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]));
}
return { EXAMPLE, answersToml, parseToml };
})();

// ---- packages/toml/toml.ts
const __m38 = (() => {

return { answersToml: __m37.answersToml, EXAMPLE: __m37.EXAMPLE, parseToml: __m37.parseToml };
})();

// ---- packages/pipeline/lib/pipeline.ts
const __m39 = (() => {
// Collect, score and write the output files. Shared by the command line and the browser UI.
const { existsSync, readFileSync, renameSync, writeFileSync } = __fs;
const { basename, join } = __path;

                                                     
const { collect } = __m11;
const { strip, truthy } = __m3;
const { reviewData } = __m12;
                                                       
const { dashboard } = __m34;
const { answersCsv } = __m36;
const { answersToml, EXAMPLE, parseToml } = __m38;

/** A safe folder name for a customer name: never "..", "." or a path. */
function folderName(customer        )         {
  return strip(customer.replace(/[^\p{L}\p{N}_.-]+/gu, "_"), " .") || "customer";
}

/** Write through a temporary file, so an interrupted save cannot leave half a file. */
function replaceFile(path        , text        ) {
  writeFileSync(path + ".tmp", text, "utf8");
  renameSync(path + ".tmp", path);
}

/** As Python writes it: indented by one, non-ASCII escaped. */
function saveData(data         , out        ) {
  const json = JSON.stringify(data, null, 1).replace(/[\u007f-\uffff]/g, (c) => "\\u" + c.codePointAt(0) .toString(16).padStart(4, "0"));
  replaceFile(join(out, "data.json"), json);
}

function loadData(out        )             {
  return reviewData(JSON.parse(readFileSync(join(out, "data.json"), "utf8")));
}

                                                                                                                                

/** Read the instance and keep the raw data in out/data.json, with what a later re-score needs.
 *  Answers to questions live in answers.toml. */
async function saveCollection(client        , out        , sample        , { provided = {}, customer = null, ...hooks }             = {}) {
  const data = await collect(client, sample, hooks);
  data.provided = Object.fromEntries(Object.entries(provided).filter(([, v]) => truthy(v)));
  data.customer = customer;
  saveData(data, out);
  return data;
}

/** answers.toml as {ref: entry}. Throws a RangeError when it cannot be parsed. */
function loadOverrides(out        )            {
  const path = join(out, "answers.toml");
  if (!existsSync(path)) return {};
  try {
    return parseToml(new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(path)))             ; // the decoder drops a byte order mark
  } catch (e) {
    throw new RangeError(`${path}: ${(e         ).message}`);
  }
}

/** Rewrite answers.toml. Comments added by hand are not kept. */
function saveOverrides(out        , overrides           ) {
  replaceFile(join(out, "answers.toml"), answersToml(overrides));
}

/** Add what was typed under Additional details. A new answer replaces the earlier one; a note alone only sets the note. */
function mergeAnswers(out        , given           ) {
  if (!truthy(given)) return;
  const overrides = loadOverrides(out);
  for (const [ref, entry] of Object.entries(given)) {
    const answered = "answer" in entry || "text" in entry;
    const earlier = overrides[ref];
    overrides[ref] = answered || !earlier || typeof earlier !== "object" ? entry : { ...earlier, ...entry };
  }
  saveOverrides(out, overrides);
}

                                                                                                                       

/** {page, rows, summary, view} from the saved data and answers.toml; nothing is read from SonarQube.
 *  editable makes the copy the app serves, which saves to answers.toml; otherwise the page rescores itself in the
 *  browser. Throws a RangeError for a bad answers.toml. */
function buildReport(data            , out        , customer        , { editable, ...options }                = {}) {
  return dashboard(data, { ...options, customer, manual: loadOverrides(out), served: editable ? basename(out) : null,
    answersFile: join(out, "answers.toml") });
}

/** Score the data and write report.html and answers.csv. Throws a RangeError for a bad answers.toml. */
function writeReport(data            , out        , customer        , options                = {}) {
  const answers = join(out, "answers.toml");
  if (!existsSync(answers)) writeFileSync(answers, EXAMPLE, "utf8");
  const { page, rows, summary } = buildReport(data, out, customer, options);
  replaceFile(join(out, "report.html"), page);
  writeFileSync(join(out, "answers.csv"), answersCsv(rows), "utf8");
  return summary;
}
return { folderName, saveData, loadData, saveCollection, loadOverrides, saveOverrides, mergeAnswers, buildReport, writeReport };
})();

// ---- packages/pipeline/pipeline.ts
const __m40 = (() => {

return { buildReport: __m39.buildReport, folderName: __m39.folderName, loadData: __m39.loadData, loadOverrides: __m39.loadOverrides, mergeAnswers: __m39.mergeAnswers, saveCollection: __m39.saveCollection, saveData: __m39.saveData, saveOverrides: __m39.saveOverrides, writeReport: __m39.writeReport };
})();

// ---- packages/ui/lib/form.ts
const __m41 = (() => {
// Validation of what is typed into the setup screen and the report, and the connection check.
const { statSync } = __fs;
const { homedir } = __os;

const { strip } = __m3;
const { connect, hostname, parseAddress, unreachable } = __m6;
const { CaFileError, TransportError } = __m2;
const { NO_SIGNAL } = __m23;

const MAX_BODY = 64 * 1024; // ten optional answers with notes, at up to 4 bytes a character, plus the rest
const REGIONS                         = { eu: "https://sonarcloud.io", us: "https://sonarqube.us" };
const ORG_KEY = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,254}$/;
const TOKEN = /^[\x21-\x7e]{1,512}$/;
const CHECK_TIMEOUT = 15;
const CHOICES = ["Yes", "Partial", "No", "N/A"];

/** Something the person can fix; the message is shown on the page. */
class Problem extends Error {}

/** The fields of a JSON object posted by a page. */
                                             

const isObject = (v         )              => v !== null && typeof v === "object" && !Array.isArray(v);
const length = (text        ) => [...text].length;

function textField(form        , name        , limit = 2000)         {
  const value = form[name] ?? null;
  if (value === null) return "";
  if (typeof value !== "string" || length(value) > limit) throw new Problem(`The value for ${name} is not valid.`);
  return value.trim();
}

function numberField(form        , name        , label        , fallback                = null, lowest = 1, highest = 10_000_000)                {
  const value = String(form[name] ?? "").trim();
  if (!value) return fallback;
  if (!/^[0-9]{1,9}$/.test(value) || Number(value) < lowest || Number(value) > highest) {
    throw new Problem(`${label} must be a whole number from ${lowest} to ${highest}.`);
  }
  return Number(value);
}

/** One answers.toml block from {"answer": ..., "notes": ...} typed on a page; empty when both are blank. */
function answerEntry(ref        , entry         )                         {
  if (!isObject(entry) || !Object.keys(entry).every((k) => k === "answer" || k === "notes")) throw new Problem(`The answer to ${ref} is not valid.`);
  const clean                         = {};
  for (const [key, limit] of [["answer", 10], ["notes", 500]]         ) {
    const value = key in entry ? entry[key] : "";
    if (typeof value !== "string" || length(value) > limit || !value.isWellFormed()) {
      throw new Problem(`The ${key === "answer" ? "answer" : "note"} to ${ref} is not valid (at most ${limit} characters).`);
    }
    if (value.trim()) clean[key] = value.trim();
  }
  if ("answer" in clean && !CHOICES.includes(clean.answer)) throw new Problem(`The answer to ${ref} must be Yes, Partial, No, N/A or blank.`);
  return Object.keys(clean).length ? { ...clean, source: "provided" } : {};
}

/** The optional answers under Additional details: {ref: answers.toml block}. */
function extraAnswers(form        )                                         {
  const given = form.answers || {};
  if (!isObject(given) || !Object.keys(given).every((ref) => NO_SIGNAL.some((q) => q[0] === ref))) {
    throw new Problem("The additional answers are not valid.");
  }
  return Object.fromEntries(Object.entries(given).map(([ref, entry]) => [ref, answerEntry(ref, entry)]         )
    .filter(([, entry]) => Object.keys(entry).length));
}

function caPath(form        )                {
  const typed = strip(textField(form, "ca_file"), `"'`);
  if (!typed) return null;
  const path = typed.replace(/^~(?=$|[/\\])/, homedir());
  if (!statSync(path, { throwIfNoEntry: false })?.isFile()) {
    throw new Problem("The certificate file was not found. Enter the full path to a PEM file.");
  }
  return path;
}

/** Validate everything typed into the setup screen. */
function readForm(raw         , regions                         = REGIONS) {
  const form = (isObject(raw) ? raw : {})          ;
  const token = textField(form, "token", 600);
  if (!TOKEN.test(token)) throw new Problem("Paste your token (letters, numbers and symbols, with no spaces).");
  let org                = null;
  let url        ;
  if (form.product === "cloud") {
    const region = textField(form, "region");
    url = Object.hasOwn(regions, region) ? regions[region] : "";
    org = textField(form, "org");
    if (!url || !ORG_KEY.test(org)) throw new Problem("Choose a region and enter your organisation key (letters, numbers, '-', '_' or '.').");
  } else if (form.product === "server") {
    const typed = textField(form, "url"); // scheme optional, checked
    try {
      url = parseAddress(typed)[1];
    } catch (e) {
      throw new Problem((e         ).message);
    }
  } else throw new Problem("Choose Server or Cloud.");
  const company = textField(form, "company", 100) || org || hostname(url) ;
  const answers = extraAnswers(form);
  const typed = [url, org ?? "", company, ...Object.values(answers).flatMap((entry) => Object.values(entry))];
  if (typed.some((value) => value.includes(token))) throw new Problem("The token is also in another field. Put it in the token field only.");
  return { token, url, org, company, caFile: caPath(form), answers,
    sample: numberField(form, "sample", "Projects to examine in depth", 30, 1, 1000) ,
    developers: numberField(form, "developers", "Number of developers"),
    repos: numberField(form, "repos", "Number of repositories") };
}

                                               

function explainTransport(error                , url        )                {
  if (error.kind === "cert") {
    return "The server's certificate is not trusted by this computer. If it is self-signed or from a private CA, " +
      "add the certificate file under 'Self-signed certificate' below the server address.";
  }
  if (error.kind === "tls") return "A secure connection could not be set up. Check whether the address should start with http:// instead.";
  if (error.kind === "timeout") return `${url} did not answer within ${CHECK_TIMEOUT} seconds. Check that it is up, then try again.`;
  if (error.kind === "read") return `The connection to ${url} was dropped before an answer arrived (${error.message}).`;
  if (/proxy|tunnel/i.test(error.message)) return `Could not reach ${url} through the proxy: ${error.message}. Check HTTPS_PROXY and NO_PROXY.`;
  return null;
}

function explainStatus({ status, headers }           , url        )         {
  if (status === 401 || status === 403) return "The token was not accepted. Create a new user token and paste it again.";
  if (status >= 300 && status < 400) {
    const target = /^(?:([a-z][a-z0-9+.-]*):)?(?:\/\/([^/?#]*))?/i.exec(headers.location ?? "") ;
    return `${url} redirects to ${(target[1] ?? "").toLowerCase()}://${target[2] ?? ""}. Enter that address instead. ` +
      "(The token is not sent on to another address.)";
  }
  return `${url} answered with HTTP ${status}. Check the URL: it is the address of the SonarQube home page, including any path.`;
}

/** Plain words for why the first request failed (url: the address that was actually used). */
function explain(error         , url        )         {
  const unreachableText = `Could not reach ${url}. Check the address, and that this computer can open it (VPN, proxy).`;
  if (error instanceof TransportError) return explainTransport(error, url) ?? unreachableText;
  if (error && typeof (error             ).status === "number") return explainStatus(error             , url);
  return error instanceof Error ? `The connection check failed: ${error.message}` : unreachableText;
}

/** The connection could not even be tried: say why, without the token. */
function connectProblem(e         , form      )          {
  if (form.caFile && e instanceof CaFileError) return new Problem(`The certificate file ${form.caFile} could not be read as a PEM certificate.`);
  if (e instanceof RangeError) return new Problem("That URL is not valid.");
  const hide = (text        ) => text.replaceAll(form.token, "***");
  console.error(hide((e         ).stack ?? String(e))); // so that the cause can be found
  return new Problem(`The connection check failed: ${hide((e         ).message)}`);
}

/** Throws unless the answer to api/authentication/validate says the token is good. */
function checkToken(answer         , client        , token        ) {
  if (answer === null && client.error) {
    throw new Problem((unreachable(client) ?? explain(client.error, client.url)).replaceAll(token, "***"));
  }
  if (!isObject(answer) || !("valid" in answer)) throw new Problem("That address answered, but not like SonarQube. Check the URL.");
  if (answer.valid !== true) throw new Problem("The token was not accepted. Create a new user token and paste it again.");
}

/** A warning when the token cannot read what only an administrator can. */
async function rightsWarning(client        , org               )                         {
  let admin = "api/system/info";
  let right = "Administer System";
  if (org) {
    const found = await client.get                               ("api/organizations/search", "", { organizations: org });
    if (found !== null && !found.organizations?.length) {
      throw new Problem("No organisation with that key in this region. Check the key and the region.");
    }
    [admin, right] = ["api/permissions/search_templates", "organisation admin"];
  }
  if ((await client.get(admin)) !== null) return null;
  return `The token works but does not have ${right} rights, so some questions will be unanswered. You can still run the review.`;
}

/** [client ready to collect, warning or null]. Throws a Problem with a message for the page. */
async function checkConnection(form      , transport            , open                 = connect) {
  let client, answer;
  try {
    [client, answer] = await open(form.url, form.token, { org: form.org, caFile: form.caFile, timeout: CHECK_TIMEOUT, transport });
  } catch (e) {
    throw connectProblem(e, form);
  }
  checkToken(answer, client, form.token);
  let warning = await rightsWarning(client, form.org);
  if (client.triedHttps) {
    const plain = "https did not answer, so plain http is used: the token travels unencrypted.";
    warning = warning ? `${plain} ${warning}` : plain;
  }
  client.calls.clear(); // the check is not part of the review's API usage
  return [client, warning]         ;
}
return { MAX_BODY, REGIONS, Problem, numberField, answerEntry, readForm, explain, checkConnection };
})();

// ---- packages/ui/lib/run.ts
const __m42 = (() => {
// The single review run of this server, the saved reviews, and edits to them.
const { mkdirSync, readdirSync, realpathSync, statSync } = __fs;
const { basename, dirname, join } = __path;

const { Cancelled } = __m6;
                                                           
const { NO_SIGNAL, QUESTIONS } = __m23;
const { buildReport, folderName, loadData, loadOverrides, mergeAnswers, saveCollection, saveData, saveOverrides, writeReport } = __m40;
                                                      
const { pageUpdate } = __m30;
const { changeText } = __m14;
const { answerEntry, checkConnection, numberField, Problem, readForm } = __m41;

const COUNTS                                   = { "1.2": ["developers", "Number of developers"], "1.3": ["repos", "Number of repositories"] };
// [start of the collect() log message, label shown on the progress screen]
const STAGES = [["instance", "Instance"], ["permissions", "Permissions"], ["projects", "Projects"],
  ["quality gates", "Quality gates"], ["quality profiles", "Quality profiles"],
  ["portfolios", "Portfolios and applications"], ["deep-dive", "Per-project deep dive"], ["report", "Writing the report"]];

                                                                                                                                                                                      

                                                                                                                                       
                                              

const stat = (path        ) => statSync(path, { throwIfNoEntry: false });

class Run {
          options            ;
  client                = null;
  /** What has been typed under Additional details, until a review takes it in. Never written to disk. */
  drafts                                                    = {};
  out                = null;
  /** The collection in the background. */
  work                       = null;
  status            = { state: "idle" };
          previous            = { state: "idle" };

  constructor(options            ) {
    this.options = options;
  }

          update(fields                    ) {
    this.status = { ...this.status, ...fields };
  }

  snapshot() {
    return { ...this.status, stages: STAGES.map(([, label]) => label) };
  }

  reserve()          {
    if (this.status.state === "running") return false;
    this.previous = this.status;
    this.status = { state: "running", stage: 0 };
    return true;
  }

  /** Check the connection, then collect in the background. Returns the warning, if any. */
  async start(raw         )                         {
    let form      , client        , warning               , out        ;
    try {
      form = readForm(raw, this.options.regions);
      [client, warning] = await checkConnection(form, this.options.transport, this.options.connect);
      out = join(this.options.root, folderName(form.company));
      try {
        mkdirSync(out, { recursive: true });
      } catch {
        throw new Problem("The output folder could not be created. Try a shorter company name.");
      }
    } catch (e) {
      this.status = this.previous;
      throw e;
    }
    client.timeout = 60;
    this.client = client;
    this.out = out;
    this.update({ folder: out, warning });
    this.work = this.collect(client, out, form);
    return warning;
  }

          async collect(client        , out        , form      ) {
    const log = (message        ) => {
      const stage = STAGES.findIndex(([prefix]) => message.startsWith(prefix));
      if (stage >= 0) this.update({ stage });
    };
    try {
      const data = await (this.options.saveCollection ?? saveCollection)(client, out, form.sample, { log,
        progress: (done, total) => this.update({ done, total }),
        provided: { developers: form.developers, repos: form.repos }, customer: form.company });
      log("report");
      mergeAnswers(out, form.answers);
      writeReport(data, out, form.company, { advice: this.options.advice });
      this.drafts = {};
      this.update({ state: "done" });
    } catch (e) {
      if (e instanceof Cancelled) return;
      // a bad answers.toml in the output folder; anything else: the type alone cannot contain the token
      this.update({ state: "error", message: e instanceof RangeError ? e.message.replaceAll(client.token , "***")
        : `The review stopped unexpectedly (${(e                     )?.name ?? "Error"}). Check the connection and run it again.` });
    } finally {
      client.token = null;
    }
  }

  /** One answer under Additional details, kept so that loading the page again does not lose it. */
  draft(form                         ) {
    const ref = form.ref;
    if (typeof ref !== "string" || !NO_SIGNAL.some((q) => q[0] === ref)) throw new Problem("Unknown question.");
    const entry = answerEntry(ref, { answer: form.answer ?? "", notes: form.notes ?? "" });
    if (Object.keys(entry).length) this.drafts[ref] = { answer: entry.answer ?? "", notes: entry.notes ?? "" };
    else delete this.drafts[ref];
  }

  stop() {
    if (this.client) this.client.cancelled = true;
  }

  /** Folders of earlier runs under the output folder, newest first: the only ones that can be opened. */
  savedReviews()           {
    const { root } = this.options;
    if (!stat(root)?.isDirectory()) return [];
    const real = realpathSync(root);
    const found                     = [];
    for (const name of readdirSync(root)) {
      const data = join(root, name, "data.json");
      const info = stat(data);
      if (!info?.isFile()) continue;
      const folder = realpathSync(join(root, name));
      if (dirname(folder) === real && dirname(realpathSync(data)) === folder) found.push([info.mtimeMs, name]);
    }
    return found.sort((a, b) => b[0] - a[0] || (a[1] < b[1] ? 1 : -1)).map(([, name]) => name);
  }

  /** [data, customer] of a saved run. */
          load(out        )                       {
    try {
      const data = loadData(out);
      return [data, data.customer || basename(out)];
    } catch {
      throw new Problem("The saved data of this review could not be read.");
    }
  }

  /** The report of the open review, with the answer controls. */
  page()         {
    const [data, customer] = this.load(this.out );
    return buildReport(data, this.out , customer, { advice: this.options.advice, editable: true }).page;
  }

  /** Show a saved run: no token and no call to SonarQube. */
  open(name         ) {
    if (typeof name !== "string" || !this.savedReviews().includes(name)) throw new Problem("That review was not found.");
    if (!this.reserve()) throw new Problem("A review is running. Wait for it to finish.");
    const previous = this.out;
    try {
      this.out = join(this.options.root, name);
      this.page(); // fail here, with a message, rather than on the report page
    } catch (e) {
      this.out = previous;
      this.status = this.previous;
      throw new Problem(e instanceof Problem || e instanceof RangeError ? e.message : "That review could not be opened.");
    }
    this.status = { state: "done", folder: this.out };
  }

  /** Save one answer from the report and score the saved data again. Returns what changed, and how to show it on the open page. */
  edit(form        )                                          {
    if (this.status.state !== "done" || form.folder !== basename(this.out )) throw new Problem("This page is out of date. Open the review again.");
    const ref = form.ref;
    if (typeof ref !== "string" || !QUESTIONS.some((q) => q[0] === ref)) throw new Problem("Unknown question.");
    const reset = form.reset === true;
    const entry = reset ? {} : answerEntry(ref, Object.fromEntries(["answer", "notes"].filter((k) => k in form).map((k) => [k, form[k]])));
    const out = this.out ;
    const [data, customer] = this.load(out);
    let counted                                 = null;
    if (ref in COUNTS && (reset || "count" in form)) {
      const [key, label] = COUNTS[ref];
      counted = [key, reset ? null : numberField(form, "count", label)];
    }
    const { advice } = this.options;
    try {
      const before = buildReport(data, out, customer, { advice }).summary;
      const overrides = loadOverrides(out);
      delete overrides[ref];
      if (Object.keys(entry).length) overrides[ref] = entry;
      if (counted) {
        data.provided = { ...(data.provided || {}), [counted[0]]: counted[1] };
        saveData(data, out);
      }
      saveOverrides(out, overrides);
      const message = changeText(before, writeReport(data, out, customer, { advice }));
      return { message, update: pageUpdate(buildReport(data, out, customer, { advice, editable: true }).view) };
    } catch (e) {
      if (e instanceof RangeError) throw new Problem(e.message);
      throw e;
    }
  }
}
return { STAGES, Run };
})();

// ---- packages/render/style.ts
const __m43 = (() => {

return { CSS: __m25.CSS };
})();

// ---- packages/ui/lib/pageText.ts
const __m44 = (() => {
// The fixed parts of the setup and progress page.
const FORM_CSS = String.raw`
main{max-width:640px}h1{font-size:25px}
label{display:block;font-weight:600;margin:14px 0 4px}label .opt{font-weight:400;color:var(--mute)}
input,select{width:100%;font:inherit;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink)}
input:focus-visible,select:focus-visible{outline:2px solid var(--accent);outline-offset:1px}
.help{font-size:13px;color:var(--mute);margin:5px 0 0}
.save{font-size:13px;color:var(--mute)}.save button{font-size:12.5px;padding:1px 10px}.err{font-size:13px;color:var(--weak)}
.toggle{display:flex;gap:8px}
.toggle button{flex:1;padding:8px}
details{margin-top:18px}summary{cursor:pointer;color:var(--accent)}
h3.part{margin-top:24px}#previous{margin-top:18px}input.note{margin-top:6px;font-size:13.5px}
.actions{display:flex;gap:10px;margin-top:20px;flex-wrap:wrap}.actions button{padding:8px 20px}
button.primary{background:var(--accent);color:var(--accent-ink);border-color:var(--accent);font-weight:600}
button:disabled{opacity:.55;cursor:default}
.msg{margin-top:14px;border-left:4px solid var(--accent)}.msg.error{border-color:var(--weak)}.msg.warn{border-color:var(--dev)}.msg.ok{border-color:var(--strong)}
.stages{list-style:none;padding:0;margin:0}.stages li{padding:6px 0;color:var(--mute)}
.stages li::before{content:"\25CB";display:inline-block;width:24px}
.stages li.done{color:var(--ink)}.stages li.done::before{content:"\2713";color:var(--strong)}
.stages li.now{color:var(--ink);font-weight:600}.stages li.now::before{content:"\25CF";color:var(--accent)}
progress{width:100%;accent-color:var(--accent)}
[hidden]{display:none!important}
`;
const BODY = String.raw`
<header><h1>Code Trust Review</h1><p class="lead">Connect to your SonarQube. The review only reads; it changes nothing.</p></header>

<section id="setup">
<form class="card" id="form" novalidate autocomplete="off">
<div class="toggle" role="group" aria-label="Product">
<button type="button" class="on" data-product="server" aria-pressed="true">SonarQube Server</button>
<button type="button" data-product="cloud" aria-pressed="false">SonarQube Cloud</button></div>

<div id="server-fields"><label for="url">Server URL</label><input id="url" inputmode="url" placeholder="sonarqube.example.com" spellcheck="false">
<p class="help">With or without http:// or https://. Without it, https is tried first.</p>
<details><summary>Self-signed certificate</summary>
<label for="ca_file">CA certificate file <span class="opt">(PEM)</span></label><input id="ca_file" placeholder="/full/path/to/certificate.pem" spellcheck="false"></details></div>
<div id="cloud-fields" hidden>
<label for="region">Region</label><select id="region"><option value="eu">EU: sonarcloud.io</option><option value="us">US: sonarqube.us</option></select>
<label for="org">Organisation key</label><input id="org" spellcheck="false"></div>

<label for="token">Token</label><input id="token" type="password" autocomplete="off" spellcheck="false" data-1p-ignore data-lpignore="true">
<p class="help">Create a <b>user token</b> at <a id="token-link" target="_blank" rel="noopener noreferrer">your SonarQube</a><span id="token-where"></span>.
It needs the <b id="permission">Administer System</b> permission.<br>
The token stays on this computer, is only sent to your SonarQube, and is never saved.</p>

<label for="company">Company name <span class="opt">(optional)</span></label><input id="company" maxlength="100">
<p class="help">Shown on the report. Defaults to the server name or organisation key.</p>

<h3 class="part">Additional details</h3>
<p class="help">Optional. These help tailor the report: the SonarQube API cannot see these details.</p>
<label for="developers">Number of developers</label><input id="developers" inputmode="numeric">
<label for="repos">Number of repositories in your DevOps platform</label><input id="repos" inputmode="numeric">
__QUESTIONS__
<details><summary>Performance</summary>
<label for="sample">Projects to examine in depth (default 30)</label><input id="sample" inputmode="numeric" placeholder="30">
<p class="help">The tool reads every project, and runs a deeper check on the most recently analysed ones (branches, pull requests,
gate enforcement, New Code). More takes longer on large instances.</p></details>

<div class="actions"><button type="submit" class="primary" id="run">Run review</button><button type="button" id="check">Check connection</button><button type="button" id="finish">Finish</button></div>
<div id="message" class="card msg" role="alert" hidden></div>
</form>
<div class="card" id="previous" hidden><h3>Open a previous review</h3>
<p class="help">From the data saved on this computer: no token needed, and SonarQube is not contacted. You can answer or correct questions in the report.</p>
<div class="actions" id="reviews"></div></div>
</section>

<section id="progress" hidden>
<div class="card"><h3 id="progress-title">Running the review</h3><ul class="stages" id="stages"></ul>
<div id="deep" hidden><p class="help" id="deep-text"></p><progress id="bar" max="1" value="0"></progress></div>
<p class="help" id="folder"></p></div>
<div id="run-warning" class="card msg warn" hidden></div>
<div id="run-error" class="card msg error" role="alert" hidden></div>
<div class="actions"><button type="button" id="back" hidden>Back to setup</button></div>
</section>
`;
const JS = String.raw`
const $=id=>document.getElementById(id);
const FIELDS=['url','region','org','token','company','developers','repos','sample','ca_file'];
const GONE='The tool is no longer running. Start it again, and reload this page from the address it prints.';
let product='server', held='';
history.replaceState(null,'','/');

function host(){return $('region').value==='us'?'https://sonarqube.us':'https://sonarcloud.io'}
function help(){
 let base=product==='cloud'?host():$('url').value.trim().replace(/\/+$/,'');
 if(base&&!base.includes('://'))base='https://'+base;
 const ok=/^https?:\/\/[^\/\s]+/.test(base), link=$('token-link');
 if(ok){link.href=base+'/account/security';link.textContent=base+'/account/security'}
 else{link.removeAttribute('href');link.textContent='<your server URL>/account/security'}
 $('token-where').textContent=' (My Account, then Security)';
 $('permission').textContent=product==='cloud'?'organisation admin':'Administer System';
}
document.querySelectorAll('[data-product]').forEach(b=>b.onclick=()=>{
 product=b.dataset.product;
 document.querySelectorAll('[data-product]').forEach(x=>{x.classList.toggle('on',x===b);x.setAttribute('aria-pressed',x===b)});
 $('server-fields').hidden=product!=='server';$('cloud-fields').hidden=product!=='cloud';message();help()});
$('url').oninput=help;$('region').onchange=help;help();

function message(kind,text){const m=$('message');m.hidden=!text;m.className='card msg '+(kind||'');m.textContent=text||''}
function busy(on){['run','check','finish'].forEach(i=>$(i).disabled=on)}
function values(){const v={product,answers:{}};FIELDS.forEach(i=>v[i]=$(i).value);
 document.querySelectorAll('[data-q]').forEach(e=>{const r=e.dataset.q,a=e.value.trim(),n=document.querySelector('[data-note="'+r+'"]').value.trim();
  if(a||n)v.answers[r]={answer:a,notes:n}});
 return v}
async function post(path,body){
 try{const r=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  return await r.json()}catch(e){return {error:GONE}}
}
// Additional details save without a button, to the running tool's memory, and reach disk with the review.
const choice=r=>document.querySelector('[data-q="'+r+'"]'),note=r=>document.querySelector('[data-note="'+r+'"]');
const kept={},waiting={};let queue=Promise.resolve();
function state(r,text,error){const s=document.querySelector('[data-state="'+r+'"]');s.textContent=text;
 document.querySelector('[data-retry="'+r+'"]').hidden=!error;document.querySelector('[data-error="'+r+'"]').textContent=error||''}
function keep(r){clearTimeout(waiting[r]);state(r,'Saving…');
 queue=queue.then(async()=>{const body={ref:r,answer:choice(r).value,notes:note(r).value.trim()},written=JSON.stringify(body),token=$('token').value.trim();
  if(kept[r]!==written){
   const sent=token&&body.notes.includes(token)?{error:'The token is in this note. Put it in the token field only.'}:await post('/api/draft',body);
   if(sent.error)return state(r,'Not saved,',sent.error);
   kept[r]=written}
  state(r,'Saved')})}
const refOf=e=>e.dataset&&(e.dataset.q||e.dataset.note);
document.addEventListener('change',e=>{if(refOf(e.target))keep(refOf(e.target))});
document.addEventListener('input',e=>{const r=e.target.dataset&&e.target.dataset.note;
 if(r){clearTimeout(waiting[r]);waiting[r]=setTimeout(()=>keep(r),600)}});
document.addEventListener('keydown',e=>{if(refOf(e.target)&&e.key==='Enter'){e.preventDefault();keep(refOf(e.target))}});
document.addEventListener('click',e=>{const r=e.target.dataset&&e.target.dataset.retry;if(r)keep(r)});
fetch('/api/draft').then(r=>r.json()).then(r=>{
 for(const [ref,a] of Object.entries(r.answers||{})){if(!choice(ref).value)choice(ref).value=a.answer;if(!note(ref).value)note(ref).value=a.notes}
}).catch(()=>{});

$('check').onclick=async()=>{
 busy(true);message('','Checking the connection…');
 const r=await post('/api/check',values());busy(false);
 if(r.error)message('error',r.error);else if(r.warning)message('warn',r.warning);else message('ok','Connected. The token is valid and has the rights needed.');
};
$('form').onsubmit=async e=>{
 e.preventDefault();busy(true);message('','Checking the connection…');
 const r=await post('/api/run',values());busy(false);
 if(r.error&&!r.running){message('error',r.error);return}
 held=$('token').value;$('token').value='';message();show(true);poll();
};
function show(running){$('setup').hidden=running;$('progress').hidden=!running;
 if(running){$('back').hidden=true;$('run-error').hidden=true;$('progress-title').textContent='Running the review'}}
$('back').onclick=()=>{$('token').value=held;show(false)};
function failed(text){$('progress-title').textContent='The review did not finish';$('run-error').textContent=text;$('run-error').hidden=false;$('back').hidden=false}

function paint(s){
 $('stages').replaceChildren(...s.stages.map((label,i)=>{const li=document.createElement('li');li.textContent=label;
  li.className=s.state==='done'||i<s.stage?'done':i===s.stage?'now':'';return li}));
 $('deep').hidden=!s.total;
 if(s.total){$('bar').max=s.total;$('bar').value=s.done;$('deep-text').textContent='Project '+s.done+' of '+s.total}
 $('folder').textContent=s.folder?'Saving to '+s.folder:'';
 $('run-warning').hidden=!s.warning;$('run-warning').textContent=s.warning||'';
}
async function status(){try{const r=await fetch('/api/status');return await r.json()}catch(e){return null}}
async function poll(){
 const s=await status();
 if(!s){failed(GONE);return}
 if(s.state==='idle'){setTimeout(poll,500);return}
 paint(s);
 if(s.state==='done')location.assign('/report/report.html');
 else if(s.state==='error')failed(s.message);
 else setTimeout(poll,700);
}
$('finish').onclick=async()=>{
 const r=await post('/api/finish',{});
 if(r.error){message('error',r.error);return}
 document.querySelector('main').textContent='Finished. The tool has stopped; you can close this tab.';
};
status().then(s=>{if(s&&s.state==='running'){show(true);poll()}});
fetch('/api/reviews').then(r=>r.json()).then(r=>{
 $('previous').hidden=!r.reviews.length;
 $('reviews').replaceChildren(...r.reviews.map(name=>{const b=document.createElement('button');b.type='button';b.textContent=name;
  b.onclick=async()=>{const r=await post('/api/open',{folder:name});if(r.error)message('error',r.error);else location.assign('/report/report.html')};
  return b}))}).catch(()=>{});
`;
return { FORM_CSS, BODY, JS };
})();

// ---- packages/ui/lib/page.ts
const __m45 = (() => {
// The setup and progress page. Self-contained, in the dashboard's style.
const { escapeHtml: esc } = __m3;
const { NO_SIGNAL, PROMPTS } = __m23;
const { CSS } = __m43;
const { NOTE_HINTS } = __m21;
const { BODY, FORM_CSS, JS } = __m44;

/** One collapsed group per domain with a compact control and a note for each question the API cannot answer. */
function questionFields()         {
  return [...new Set(NO_SIGNAL.map((q) => q[1]))].map((domain) => {
    const questions = NO_SIGNAL.filter((q) => q[1] === domain);
    const fields = questions.map(([ref]) => {
      const { question, looks } = PROMPTS[ref] ;
      return `<label for="q-${ref}">${ref} ${esc(question)}</label><p class="help" id="y-${ref}">What a Yes looks like: ${esc(looks)}</p>` +
      `<select data-q="${ref}" id="q-${ref}" aria-describedby="y-${ref}"><option value="">Skip</option><option>Yes</option>` +
      "<option>Partial</option><option>No</option><option>N/A</option></select>" +
      `<input class="note" data-note="${ref}" maxlength="500" placeholder="${esc(NOTE_HINTS[ref] ?? "Note (optional)")}" aria-label="Note for ${ref}">` +
        `<div class="save" role="status"><span data-state="${ref}"></span> <button type="button" data-retry="${ref}" hidden>retry</button></div>` +
        `<div class="err" role="alert" data-error="${ref}"></div>`;
    });
    return `<details><summary>${esc(domain)} (${questions.length})</summary>${fields.join("")}</details>`;
  }).join("");
}

const SETUP_PAGE = "<!doctype html><html lang='en'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'>" +
  `<title>Code Trust Review</title><style>${CSS}${FORM_CSS}</style></head><body><main>${BODY.replace("__QUESTIONS__", () => questionFields())}</main><script>${JS}</script></body></html>`;

/** Shown above the report when this tool serves it (both arguments already escaped). */
function reportBar(folder        , warning        )         {
  const note = warning ? `<div>${warning}</div>` : "";
  return "<div class='card noprint' style='margin-bottom:18px'>" +
    `<div>Files saved in <code>${folder}</code></div>${note}` +
    "<div class='toolbar' style='margin-bottom:0'><a class='btn' href='/'>Run another review</a>" +
    "<button id='finish'>Finish</button></div></div>" +
    "<script>document.getElementById('finish').onclick=()=>fetch('/api/finish',{method:'POST'," +
    "headers:{'Content-Type':'application/json'},body:'{}'}).then(()=>{document.getElementById('finish').textContent=" +
    "'Stopped. You can close this tab.'},()=>{document.getElementById('finish').textContent='Already stopped'})</script>";
}
return { SETUP_PAGE, reportBar };
})();

// ---- packages/ui/lib/server.ts
const __m46 = (() => {
// The browser UI: a server on 127.0.0.1 only, for one person on this computer.
// The token is held in memory for the length of a run. It is never written, logged or sent back to the page.
const { spawn } = __child_process;
const { randomBytes, timingSafeEqual } = __crypto;
const { readFileSync, realpathSync, statSync } = __fs;
const { createServer } = __http;
const { extname, join, resolve, sep } = __path;

const { escapeHtml } = __m3;
const { checkConnection, MAX_BODY, Problem, readForm } = __m41;
const { reportBar, SETUP_PAGE } = __m45;
const { Run } = __m42;

const PORT = 8765;
const TYPES                         = { ".html": "text/html", ".csv": "text/csv", ".json": "application/json", ".toml": "text/plain" };
const PAGE_POLICY = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; " +
  "form-action 'none'; base-uri 'none'; frame-ancestors 'none'";

/** Percent-decoding that leaves a malformed sequence as it is. */
const unquote = (text        ) => text.replace(/(%[0-9A-Fa-f]{2})+/g, (run) => Buffer.from(run.replaceAll("%", ""), "hex").toString("utf8"));

                                                                                                                            
                                                      

/** Bind the preferred port, or any free one when it is taken. */
async function makeServer({ port = PORT, ...options }                                )                    {
  const secret = randomBytes(32).toString("base64url");
  const run = new Run(options);
  const server = createServer();
  server.headersTimeout = server.requestTimeout = 30_000;
  const listen = (on        ) => new Promise      ((done, failed) => {
    server.once("error", failed);
    server.listen(on, "127.0.0.1", () => { server.removeListener("error", failed); done(); });
  });
  await listen(port).catch(() => listen(0));
  const bound = server.address()                                     ;
  const host = `127.0.0.1:${bound.port}`;
  const cookie = `review_${bound.port}`;

  let stopped                       = null;
  const closed = new Promise      ((done) => server.once("close", done));
  const close = () => (stopped ??= (server.close(), server.closeAllConnections(), closed));

  const send = (res                , status        , body         , kind = "application/json", headers                         = {}) => {
    const raw = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === "string" ? body : JSON.stringify(body));
    res.writeHead(status, { "Content-Type": `${kind}; charset=utf-8`, "Content-Length": raw.length, "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin", "X-Frame-Options": "DENY", Connection: "close", ...headers });
    res.end(raw);
  };

  const isSecret = (value        ) => {
    const a = Buffer.from(value);
    const b = Buffer.from(secret);
    return a.length === b.length && timingSafeEqual(a, b);
  };
  const hasCookie = (req                 ) => {
    const pairs = (req.headers.cookie ?? "").split(";").map((p) => p.trim().split("="));
    const found = pairs.filter(([name]) => name === cookie).at(-1);
    return Boolean(found) && isSecret(found .slice(1).join("=").replace(/^"(.*)"$/, "$1"));
  };
  const refuse = (res                ) => send(res, 403, { error: "Not allowed. Open the address printed in the terminal." });
  const notFound = (res                ) => send(res, 404, { error: "Not found." });

  /** A file from this run's output folder, and nothing outside it. */
  const sendOutput = (res                , name        ) => {
    const status = run.status;
    if (status.state !== "done" || !name || name.includes("\0")) return notFound(res);
    let path        ;
    try {
      const folder = realpathSync(run.out );
      path = realpathSync(resolve(folder, name));
      if (!path.startsWith(folder + sep) || !statSync(path).isFile()) return notFound(res);
    } catch {
      return notFound(res);
    }
    if (name !== "report.html") return send(res, 200, readFileSync(path), TYPES[extname(path)] ?? "application/octet-stream");
    // Built on the way out: the controls and the bar are never in the saved report, which stays standalone.
    let page        ;
    try {
      page = run.page();
    } catch (e) {
      if (e instanceof Problem || e instanceof RangeError) return send(res, 500, { error: e.message });
      throw e;
    }
    const bar = reportBar(escapeHtml(status.folder ), escapeHtml(status.warning || ""));
    return send(res, 200, page.replace("<body><main>", () => "<body><main>" + bar), "text/html", { "Content-Security-Policy": PAGE_POLICY });
  };

  const get = (req                 , res                ) => {
    const [, path, query = ""] = /^([^?#]*)(?:\?([^#]*))?/.exec(req.url ) ;
    const opened = isSecret(new URLSearchParams(query).getAll("s").filter(Boolean).at(-1) ?? "");
    if (req.headers.host !== host || !(opened || hasCookie(req))) return refuse(res);
    if (path === "/") {
      return send(res, 200, SETUP_PAGE, "text/html", { "Set-Cookie": `${cookie}=${secret}; HttpOnly; SameSite=Strict; Path=/`,
        "Content-Security-Policy": PAGE_POLICY });
    }
    if (path === "/api/status") return send(res, 200, run.snapshot());
    if (path === "/api/draft") return send(res, 200, { answers: run.drafts });
    if (path === "/api/reviews") return send(res, 200, { reviews: run.savedReviews() });
    if (path.startsWith("/report/")) return sendOutput(res, unquote(path.slice("/report/".length)));
    return notFound(res);
  };

  const routes                                                                 = {
    "/api/check": async (res, form) => {
      const [, warning] = await checkConnection(readForm(form, options.regions), options.transport, options.connect);
      send(res, 200, { ok: true, warning });
    },
    "/api/run": async (res, form) => {
      if (!run.reserve()) return send(res, 409, { error: "A review is already running. Wait for it to finish.", running: true });
      send(res, 200, { ok: true, warning: await run.start(form) });
    },
    "/api/open": (res, form) => {
      run.open(form.folder);
      send(res, 200, { ok: true });
    },
    "/api/draft": (res, form) => {
      run.draft(form);
      send(res, 200, { ok: true });
    },
    "/api/edit": (res, form) => send(res, 200, { ok: true, ...run.edit(form) }),
    "/api/finish": (res) => {
      res.once("finish", () => setImmediate(close));
      send(res, 200, { ok: true });
    },
  };

  const post = async (req                 , res                ) => {
    const header = req.headers["content-length"] ?? "";
    const length = /^[0-9]{1,9}$/.test(header) ? Number(header) : -1;
    const chunks           = [];
    if (length >= 0 && length <= MAX_BODY) for await (const chunk of req) chunks.push(chunk); // read before answering, so the reply arrives
    if (req.headers.host !== host || req.headers.origin !== `http://${host}` || !hasCookie(req)) return refuse(res);
    if (!(length >= 0 && length <= MAX_BODY)) return send(res, 413, { error: "Request too large." });
    let form          = null;
    try {
      form = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
    } catch {
      // reported below
    }
    const type = (req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
    if (!form || typeof form !== "object" || Array.isArray(form) || type !== "application/json") return send(res, 400, { error: "Invalid request." });
    const route = Object.hasOwn(routes, req.url ) ? routes[req.url ] : null;
    if (!route) return notFound(res);
    try {
      await route(res, form          );
    } catch (e) {
      if (!(e instanceof Problem)) throw e;
      send(res, 400, { error: e.message });
    }
  };

  server.on("request", async (req, res) => {
    try {
      if (req.method === "GET") get(req, res);
      else if (req.method === "POST") await post(req, res);
      else send(res, 501, { error: "Unsupported method." });
    } catch {
      res.destroy(); // one broken request must not stop the server, and the terminal gets no traceback
    }
  });

  return { url: `http://${host}/?s=${secret}`, host, cookie, secret, port: bound.port, address: bound.address, run, close, closed };
}

function openBrowser(url        ) {
  const [command, ...args] = process.env.BROWSER ? [process.env.BROWSER]
    : process.platform === "darwin" ? ["open"] : process.platform === "win32" ? ["rundll32", "url.dll,FileProtocolHandler"] : ["xdg-open"];
  const child = spawn(command, [...args, url], { stdio: "ignore", detached: true });
  child.on("error", () => {}); // the address is printed as well
  child.unref();
}

                                                                                            

/** Open the browser and serve until Ctrl+C or the Finish button. */
async function serve(server          , { open = openBrowser, print = console.log }               = {}) {
  const interrupt = () => {
    print("");
    server.close().catch((error) => print(String(error)));
  };
  // Listen before announcing the address, so a Ctrl+C sent as soon as it is printed is always handled.
  process.once("SIGINT", interrupt);
  print(`Code Trust Review: open ${server.url} (it should open by itself). Press Ctrl+C to stop`);
  open(server.url);
  await server.closed;
  process.removeListener("SIGINT", interrupt);
  server.run.stop();
}
return { PORT, makeServer, openBrowser, serve };
})();

// ---- packages/ui/server.ts
const __m47 = (() => {

return { explain: __m41.explain, MAX_BODY: __m41.MAX_BODY, readForm: __m41.readForm, REGIONS: __m41.REGIONS, STAGES: __m42.STAGES, makeServer: __m46.makeServer, openBrowser: __m46.openBrowser, PORT: __m46.PORT, serve: __m46.serve, SETUP_PAGE: __m45.SETUP_PAGE };
})();

// ---- packages/cli/lib/cli.ts
const __m48 = (() => {
// No arguments: the browser UI. Any argument: the headless run.
                                                      
const { CaFileError } = __m2;
const { mkdirSync, readFileSync, existsSync } = __fs;
const { dirname, join, sep } = __path;
const { fileURLToPath } = __url;

const { connect, unreachable } = __m6;
const { round } = __m3;
const { folderName, loadData, saveCollection, saveData, writeReport } = __m40;
const { headline } = __m14;
const { makeServer, serve } = __m47;

const COMMAND = "code-trust-review";

const USAGE = `usage: ${COMMAND} [--help] [--url URL] [--org ORG] [--token TOKEN] [--token-file FILE] --customer NAME
                         [--out DIR] [--sample N] [--developers N] [--repos N] [--advice FILE] [--offline] [--ca-file FILE]`;

const HELP = `${USAGE}

Code Trust Review: collect from the SonarQube API, score, and write a dashboard.

  ${COMMAND}                  opens a setup page in your browser; everything is entered there

Headless (CI, scripts):
  ${COMMAND} --url https://sonarqube.example.com --customer "Acme"       (token from SONAR_TOKEN)
  ${COMMAND} --url https://sonarcloud.io --org my-org --customer "Acme"
  ${COMMAND} --customer "Acme" --offline     (re-score from saved data after editing advice.md or the optional answers.toml)

options:
  --help              show this help message and exit
  --url URL           SonarQube address (Server; without http(s):// https is tried first) or sonarcloud.io / sonarqube.us (Cloud)
  --org ORG           SonarQube Cloud organisation key (makes this a Cloud review)
  --token TOKEN       user token; defaults to the SONAR_TOKEN environment variable
  --token-file FILE   read the token from this file instead (keeps it out of shell history)
  --customer NAME     your company name; also names the output folder
  --out DIR           output folder (default: out/<customer>)
  --sample N          how many recently analysed projects get the per-project deep dive (default 30)
  --developers N      number of your developers (scores 1.2)
  --repos N           number of repositories in your DevOps platform (scores 1.3)
  --advice FILE       advice text file (default: the advice.md built into the tool)
  --offline           skip collection and reuse data.json from the output folder
  --ca-file FILE      extra CA or self-signed server certificate to trust (PEM)`;

const OPTIONS = ["url", "org", "token", "token-file", "customer", "out", "sample", "developers", "repos", "advice", "offline", "ca-file", "help"];
const NUMBERS = ["sample", "developers", "repos"];
const FLAGS = ["offline", "help"];

/** Ends the run with a message on stderr, as sys.exit(message) does. */
class Exit extends Error {
  code        ;

  constructor(message        , code = 1) {
    super(message);
    this.code = code;
  }
}

const usageError = (message        ) => new Exit(`${USAGE}\n${COMMAND}: error: ${message}`, 2);

                                                                                                                                                  
                                                                             

/** The option an argument names (a unique prefix will do) and the value written after "=". */
function optionOf(arg        )                               {
  const [, typed, inline] = /^--([^=]+)(?:=(.*))?$/s.exec(arg) ?? [];
  const matches = typed ? (OPTIONS.includes(typed) ? [typed] : OPTIONS.filter((o) => o.startsWith(typed))) : [];
  if (arg === "-h") matches.push("help");
  if (matches.length > 1) throw usageError(`ambiguous option: --${typed} could match ${matches.map((m) => "--" + m).join(", ")}`);
  if (!matches.length) throw usageError(`unrecognized arguments: ${arg}`);
  return [matches[0], inline];
}

/** The value given as the next argument: anything but another option (a negative number is a value). */
function following(name        , next                    )         {
  if (next === undefined || /^-(?!\d+$)./.test(next)) throw usageError(`argument --${name}: expected one argument`);
  return next;
}

function typedValue(name        , value        )                  {
  if (!NUMBERS.includes(name)) return value;
  if (!/^\s*[+-]?\d+(_\d+)*\s*$/.test(value)) throw usageError(`argument --${name}: invalid int value: '${value}'`);
  return Number(value.replaceAll("_", ""));
}

function parseArgs(argv          )       {
  const args                                            = { sample: 30, offline: false };
  for (let i = 0; i < argv.length; i++) {
    const [name, inline] = optionOf(argv[i]);
    if (name === "help") throw new Exit("", 0);
    if (FLAGS.includes(name)) args[name] = true;
    else args[name] = typedValue(name, inline ?? following(name, argv[++i]));
  }
  if (args.customer === undefined) throw usageError("the following arguments are required: --customer");
  return args        ;
}

                                                                                                                                         

/** An authenticated client from the command line, or exit with a message. */
async function connectFrom(a      , io    ) {
  let token = a.token || io.env.SONAR_TOKEN;
  if (a["token-file"]) token = readFileSync(a["token-file"], "utf8").replace(/^\uFEFF/, "").trim();
  if (!a.url || !token) throw new Exit("Need --url and a token (--token or SONAR_TOKEN).");
  let client, answer;
  try {
    [client, answer] = await connect(a.url, token, { org: a.org, caFile: a["ca-file"] });
  } catch (e) {
    if (e instanceof RangeError) throw new Exit(e.message);
    if (e instanceof CaFileError) throw new Exit(`Could not load --ca-file ${a["ca-file"]}: ${e.message}`);
    throw new Exit(`The connection check failed: ${(e         ).message.replaceAll(token, "***")}`);
  }
  if (!(answer?.valid === true && Object.keys(answer).length === 1)) {
    throw new Exit(unreachable(client) ?? `Could not authenticate against ${client.url}: check the URL and token.`);
  }
  if (client.triedHttps) io.print("Note: https did not answer, so plain http is used: the token travels unencrypted.");
  return client;
}

/** A RangeError carries a message meant for the person: exit with it. */
function explained   (fn         )    {
  try {
    return fn();
  } catch (e) {
    if (e instanceof RangeError) throw new Exit(e.message);
    throw e;
  }
}

/** The saved review that --offline scores again. */
function savedData(a      , out        )             {
  const dataFile = join(out, "data.json");
  if (!existsSync(dataFile)) throw new Exit(`--offline needs ${dataFile}; run once without --offline first.`);
  const data = explained(() => loadData(out));
  if (a.developers || a.repos) { // kept, so editing the report later scores with them too
    const given = Object.fromEntries(["developers", "repos"].filter((k) => a[k                          ]).map((k) => [k, a[k                          ]]));
    data.provided = { ...(data.provided || {}), ...given };
    saveData(data, out);
  }
  return data;
}

async function headless(a      , io    ) {
  const out         = a.out || join(io.root, "out", folderName(a.customer));
  mkdirSync(out, { recursive: true });
  const data = a.offline ? savedData(a, out)
    : await saveCollection(await connectFrom(a, io), out, a.sample, { log: (m) => io.print("  " + m),
      provided: { developers: a.developers, repos: a.repos }, customer: a.customer });
  const summary = explained(() => {
    const advice = a.advice === undefined ? undefined : readFileSync(a.advice, "utf8").replaceAll("\r\n", "\n");
    return writeReport(data, out, a.customer, { advice, developers: a.developers, repos: a.repos });
  });
  const health = summary.score === null ? "" : ` (health score ${round(summary.score * 100)}%${summary.provisional ? ", provisional" : ""})`;
  io.print(`Code Trust Score ${headline(summary)}${health} · level ${summary.level} · ${summary.answered} of ${summary.total} answered, ${summary.unanswered} still to answer`);
  io.print(`Dashboard: ${join(out, "report.html")}`);
}

/** Returns the exit code. */
async function main(argv          , io    )                  {
  try {
    if (argv.length) await headless(parseArgs(argv), io);
    else await serve(await makeServer({ root: join(io.root, "out") }), { print: io.print });
    return 0;
  } catch (e) {
    if (!(e instanceof Exit)) throw e;
    if (e.code === 0) io.print(HELP);
    else io.error(e.message);
    return e.code;
  }
}

/** Where out/ goes: the clone the tool runs from; the current folder when it was installed by npm or npx. */
function outputRoot(script        )         {
  const path = fileURLToPath(script);
  return path.includes(`${sep}node_modules${sep}`) ? process.cwd() : dirname(dirname(path));
}

async function run(script        ) {
  const code = await main(process.argv.slice(2), { env: process.env, print: (l) => console.log(l), error: (l) => console.error(l), root: outputRoot(script) });
  process.stdout.write("", () => process.exit(code)); // a run stopped half-way must not keep the process alive
}
return { main, run };
})();

// ---- packages/cli/cli.ts
const __m49 = (() => {

return { main: __m48.main, run: __m48.run };
})();

// ---- bin.ts
const __m50 = (() => {
// The entry point of dist/code-trust-review.mjs (the bundle adds the Node version check above this).
const { run: cli } = __m49;

const run = () => cli(import.meta.url);
return { run };
})();

await __m50.run();
