// Tiny SonarQube Web API client that records every endpoint it touches.
import { compare, get, rstrip, truthy } from "../../compat/python.ts";
import { CLOUD_DOCUMENTED_V1, CLOUD_DOCUMENTED_V2 } from "./documented.ts";
import { nodeTransport, TransportError, trusted, type Headers, type Transport } from "./transport.ts";

// Endpoints that need ?organization= on SonarQube Cloud.
const ORG_PREFIXES = ["api/projects/search", "api/components/search", "api/qualitygates/", "api/qualityprofiles/search",
  "api/permissions/", "api/user_groups/", "api/rules/search", "api/organizations/search_members",
  "api/webhooks/list", "api/issues/search", "api/navigation/organization", "api/project_tags/", "api/billing/"];
const REDIRECTS = [301, 302, 303, 307, 308];

/** Whether SonarQube Cloud wants ?organization= on this endpoint. */
export const orgScoped = (path: string) => ORG_PREFIXES.some((p) => path.startsWith(p));

/** The run was stopped; no further requests are made. */
export class Cancelled extends Error {
  override name = "Cancelled";
}

export type HttpError = { status: number; headers: Headers };
/** One item of a paged list, or the fields of an answer. */
export type Item = Record<string, unknown>;
export type Params = Record<string, string | number | null | undefined>;

/** scheme://netloc/path as written, without normalising what the person typed. */
function split(url: string) {
  const m = /^(?:([A-Za-z][A-Za-z0-9+.-]*):)?\/\/([^/?#]*)((?:\/[^?#]*)?)(\?[^#]*)?(#.*)?$/.exec(url);
  if (!m) return null;
  const [, scheme = "", netloc, path, query = "", fragment = ""] = m;
  const userinfo = netloc.slice(0, netloc.lastIndexOf("@") + 1);
  const address = netloc.slice(userinfo.length);
  const parts = /^\[([^\]]*)\](?::(.*))?$/.exec(address) ?? /^([^:\[\]]*)(?::(.*))?$/.exec(address);
  return parts && { scheme: scheme.toLowerCase(), netloc, path, userinfo, hostname: parts[1].toLowerCase(), port: parts[2] ?? "",
    query: query.slice(1), fragment: fragment.slice(1) };
}

export function hostname(address: string): string | null {
  return split(address.includes("://") ? address : "//" + address)?.hostname || null;
}

/** [scheme or null, address] for what a person typed: a bare host or host:port, or a full URL, with any context path.
 *  Throws a RangeError with a plain message. */
export function parseAddress(typed: string): [string | null, string] {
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

export type ClientOptions = { org?: string | null; caFile?: string | null; timeout?: number; apiUrl?: string | null; transport?: Transport };

export class Client {
  url: string;
  apiUrl: string;
  token: string | null;
  org: string | null;
  timeout: number; // seconds
  error: HttpError | TransportError | Error | null = null; // behind the latest failed call
  triedHttps = false; // set by connect() when it fell back to http
  cancelled = false;
  calls = new Map<string, { ok: number; fail: Record<string, number>; refs: Set<string> }>();
  private catalog = new Map<string, boolean>(); // path -> true if flagged internal by api/webservices/list
  private ca: string[] | undefined;
  private transport: Transport;

  constructor(url: string, token: string | null, { org = null, caFile = null, timeout = 60, apiUrl = null, transport = nodeTransport }: ClientOptions = {}) {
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

  private record(path: string, outcome: number | string, refs: string) {
    let c = this.calls.get(path);
    if (!c) this.calls.set(path, (c = { ok: 0, fail: {}, refs: new Set() }));
    if (outcome === 200) c.ok += 1;
    else c.fail[String(outcome)] = (c.fail[String(outcome)] ?? 0) + 1;
    for (const ref of refs.split(",")) if (ref) c.refs.add(ref);
  }

  /** The response, following redirects on the same origin only: the token never travels to another one. */
  private async request(address: string) {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    let url = address;
    for (let hop = 0; ; hop++) {
      const r = await this.transport(url, { headers, timeout: this.timeout * 1000, ca: this.ca });
      if (!REDIRECTS.includes(r.status) || !r.headers.location || hop >= 10) return r;
      let next: URL;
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
  async get<T = Item>(path: string, refs = "", params: Params = {}): Promise<T | null> {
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
        return JSON.parse(r.body) as T; // the edge: callers name the shape and read it defensively
      } catch {
        return { _text: r.body } as T;
      }
    } catch (e) { // network, TLS, timeout
      this.error = e as Error;
      this.record(path, (e as Error).name, refs);
      return null;
    }
  }

  /** All pages of a classic (p/ps) endpoint. null when the first page fails. */
  async paged<T = Item>(path: string, key: string, refs = "", options: Params = {}): Promise<T[] | null> {
    const { ps = 500, cap = 20000, ...params } = options;
    const out: T[] = [];
    let p = 1;
    while (out.length < Number(cap)) {
      const d = await this.get(path, refs, { p, ps, ...params });
      if (!d || !(key in d)) {
        if (p === 1) return null;
        break;
      }
      const items = d[key] as T[];
      out.push(...items);
      const paging = (truthy(d.paging) ? d.paging : d) as { total?: number };
      if (out.length >= Number(get(paging, "total", out.length)) || !items.length) break;
      p++;
    }
    return out;
  }

  /** All pages of a v2 (pageIndex/pageSize) endpoint. null when the first page fails. */
  async pagedV2<T = Item>(path: string, key: string, refs = "", params: Params = {}): Promise<T[] | null> {
    const out: T[] = [];
    for (let p = 1; ; p++) {
      const d = await this.get(path, refs, { pageIndex: p, pageSize: path.startsWith("@") ? 100 : 500, ...params });
      if (!d || !(key in d)) {
        if (p === 1) return null;
        break;
      }
      const items = d[key] as T[];
      out.push(...items);
      if (out.length >= ((d.page as { total?: number } | undefined)?.total ?? 0) || !items.length) break;
    }
    return out;
  }

  async loadCatalog() {
    if (this.org) return;
    type Catalog = { webServices?: { path: string; actions?: { key: string; internal?: boolean }[] }[] };
    const d = await this.get<Catalog>("api/webservices/list", "", { include_internals: "true" });
    for (const ws of d?.webServices ?? []) for (const a of ws.actions ?? []) this.catalog.set(`${ws.path}/${a.key}`, Boolean(a.internal));
  }

  classify(path: string): string {
    if (path.startsWith("api/v2/")) return "v2";
    if (path.startsWith("@")) return CLOUD_DOCUMENTED_V2.has(path) ? "public (v2)" : "undocumented";
    if (this.org) return CLOUD_DOCUMENTED_V1.has(path.slice(4)) ? "public" : "undocumented";
    if (this.catalog.has(path)) return this.catalog.get(path) ? "internal" : "public";
    return "unlisted";
  }

  usage() {
    const numbers = (ref: string) => ref.split(".").map((x) => (/^\d+$/.test(x) ? Number(x) : 0));
    const byRef = (a: string, b: string) => {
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
export const noConnection = (error: unknown) => error instanceof TransportError && (error.kind === "connect" || error.kind === "tls");

/** [client, answer of api/authentication/validate; null on failure, see client.error].
 *
 *  An explicit scheme is used as given. Without one, https is tried first and, only when no connection can be made,
 *  http on the same host. A certificate that is not trusted never leads to http, and SonarQube Cloud is https only. */
export async function connect(typed: string, token: string, options: ClientOptions = {}): Promise<[Client, Item | null]> {
  const [scheme, address] = parseAddress(typed);
  const client = new Client(scheme ? address : "https://" + address, token, options);
  const answer = await client.get("api/authentication/validate");
  if (scheme || options.org || answer !== null || !noConnection(client.error)) return [client, answer];
  const plain = "http://" + address;
  const without = { ...options, org: null };
  // Ask without the token first: an http port that only redirects must not receive it unencrypted.
  const probe = new Client(plain, null, without);
  const status = () => (probe.error as HttpError | null)?.status ?? 0;
  const refused = (await probe.get("api/authentication/validate")) === null && (noConnection(probe.error) || (status() >= 300 && status() < 400));
  const next = refused ? probe : new Client(plain, token, without);
  next.triedHttps = true;
  return [next, refused ? null : await next.get("api/authentication/validate")];
}

/** The message when neither https nor http answered, else null. */
export function unreachable(client: Client): string | null {
  if (!(client.triedHttps && noConnection(client.error))) return null;
  const where = client.url.slice(client.url.indexOf("://") + 3);
  return `Could not reach ${where} over https or http. Check the address, and that this computer can open it (VPN, proxy).`;
}
