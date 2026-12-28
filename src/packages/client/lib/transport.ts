// The one place that touches the network: a GET over http(s), with the system's certificates and proxy variables.
import { X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import * as http from "node:http";
import * as https from "node:https";
import type * as net from "node:net";
import * as tls from "node:tls";

export type Headers = { location?: string; [name: string]: string | string[] | undefined };
export type Response = { status: number; headers: Headers; body: string };
export type RequestOptions = { headers: Record<string, string>; timeout: number; ca?: string[] };
export type Transport = (url: string, options: RequestOptions) => Promise<Response>;

/** connect: no connection (refused, unknown host, timed out connecting); tls: the handshake failed; cert: not trusted;
 *  timeout and read: after the connection was made. */
export class TransportError extends Error {
  kind: "connect" | "tls" | "cert" | "timeout" | "read";

  constructor(kind: TransportError["kind"], message: string) {
    super(message);
    this.kind = kind;
    this.name = kind === "timeout" ? "TimeoutError" : kind === "read" ? "OSError" : "URLError";
  }
}

const CERT = /CERT|SELF_SIGNED|UNABLE_TO_(VERIFY|GET)|HOSTNAME_MISMATCH|INVALID_CA|INVALID_PURPOSE|PATH_LENGTH/;

/** The CA file the person named cannot be used. */
export class CaFileError extends Error {
  override name = "CaFileError";
}

/** The certificates of a PEM file. */
function certificates(file: string): string[] {
  try {
    const found = readFileSync(file, "utf8").match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? [];
    if (!found.length) throw new Error(`No PEM certificate in ${file}`);
    for (const pem of found) new X509Certificate(pem); // throws on a damaged certificate
    return found;
  } catch (e) {
    throw new CaFileError((e as Error).message);
  }
}

/** The certificates to trust: Node's, the operating system's (where this Node can read them) and an extra PEM file.
 *  Verification itself is never switched off. */
export function trusted(caFile?: string | null): string[] | undefined {
  // absent before Node 22.15, whatever the type definitions say
  const get = (tls as { getCACertificates?: (type: "system" | "default") => string[] }).getCACertificates;
  const extra = caFile ? certificates(caFile) : [];
  let system: string[] = [];
  try {
    system = get ? get("system") : [];
  } catch (e) { // verification stays on, with fewer certificates trusted
    console.error(`The computer's certificates could not be read (${(e as Error).message}); trusting the built-in ones.`);
  }
  if (!extra.length && !system.length) return undefined;
  return [...(get ? get("default") : tls.rootCertificates), ...system, ...extra];
}

/** The proxy for this URL from http_proxy / https_proxy / no_proxy, as urllib reads them. */
function proxyFor(url: URL): URL | null {
  const env = (name: string) => process.env[name] ?? process.env[name.toUpperCase()];
  const proxy = env(`${url.protocol.slice(0, -1)}_proxy`);
  if (!proxy) return null;
  const excluded = (env("no_proxy") ?? "").split(",").map((h) => h.trim().replace(/^\./, "").toLowerCase()).filter(Boolean);
  const skip = excluded.some((h) => h === "*" || [url.hostname, url.host].some((x) => x === h || x.endsWith("." + h)));
  return skip ? null : new URL(proxy.includes("://") ? proxy : `http://${proxy}`);
}

const proxyAuth = (proxy: URL): Record<string, string> => proxy.username
  ? { "Proxy-Authorization": "Basic " + Buffer.from(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`).toString("base64") }
  : {};

/** A TCP connection to host:port through an HTTP proxy (CONNECT). */
function tunnel(proxy: URL, url: URL, timeout: number): Promise<net.Socket> {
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

export const nodeTransport: Transport = async (address, { headers, timeout, ca }) => {
  const url = new URL(address);
  const secure = url.protocol === "https:";
  const proxy = proxyFor(url);
  const sent: Record<string, string> = { ...headers };
  const options: https.RequestOptions = { headers: sent, agent: false, ca, rejectUnauthorized: true };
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
    const failed = (e: NodeJS.ErrnoException) => {
      if (e instanceof TransportError) return reject(e);
      const code = String(e.code ?? "");
      const kind = CERT.test(code) ? "cert" : connected ? "read" : /SSL|TLS|EPROTO/.test(code) ? "tls" : "connect";
      reject(new TransportError(kind, e.message));
    };
    const answered = (res: http.IncomingMessage) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("error", failed);
      res.on("end", () => resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
    };
    const send = secure ? https : http;
    const req = proxy && !secure ? send.request(options, answered) : send.request(url, options, answered);
    req.on("socket", (socket) => socket.once(secure ? "secureConnect" : "connect", () => { connected = true; }));
    req.setTimeout(timeout, () => req.destroy(new TransportError(connected ? "timeout" : "connect", "timed out")));
    req.on("error", failed);
    req.end();
  });
};
