// The browser UI: a server on 127.0.0.1 only, for one person on this computer.
// The token is held in memory for the length of a run. It is never written, logged or sent back to the page.
import { spawn } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, join, resolve, sep } from "node:path";

import { escapeHtml } from "../../compat/python.ts";
import { checkConnection, MAX_BODY, Problem, readForm, type Fields } from "./form.ts";
import { reportBar, SETUP_PAGE } from "./page.ts";
import { Run, type RunOptions } from "./run.ts";

export const PORT = 8765;
const TYPES: Record<string, string> = { ".html": "text/html", ".csv": "text/csv", ".json": "application/json", ".toml": "text/plain" };
const PAGE_POLICY = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; " +
  "form-action 'none'; base-uri 'none'; frame-ancestors 'none'";

/** Percent-decoding that leaves a malformed sequence as it is. */
const unquote = (text: string) => text.replace(/(%[0-9A-Fa-f]{2})+/g, (run) => Buffer.from(run.replaceAll("%", ""), "hex").toString("utf8"));

export type UIServer = { url: string; host: string; cookie: string; secret: string; port: number; address: string; run: Run;
  close: () => Promise<void>; closed: Promise<void> };

/** Bind the preferred port, or any free one when it is taken. */
export async function makeServer({ port = PORT, ...options }: RunOptions & { port?: number }): Promise<UIServer> {
  const secret = randomBytes(32).toString("base64url");
  const run = new Run(options);
  const server = createServer();
  server.headersTimeout = server.requestTimeout = 30_000;
  const listen = (on: number) => new Promise<void>((done, failed) => {
    server.once("error", failed);
    server.listen(on, "127.0.0.1", () => { server.removeListener("error", failed); done(); });
  });
  await listen(port).catch(() => listen(0));
  const bound = server.address() as { port: number; address: string };
  const host = `127.0.0.1:${bound.port}`;
  const cookie = `review_${bound.port}`;

  let stopped: Promise<void> | null = null;
  const closed = new Promise<void>((done) => server.once("close", done));
  const close = () => (stopped ??= (server.close(), server.closeAllConnections(), closed));

  const send = (res: ServerResponse, status: number, body: unknown, kind = "application/json", headers: Record<string, string> = {}) => {
    const raw = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === "string" ? body : JSON.stringify(body));
    res.writeHead(status, { "Content-Type": `${kind}; charset=utf-8`, "Content-Length": raw.length, "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin", "X-Frame-Options": "DENY", Connection: "close", ...headers });
    res.end(raw);
  };

  const isSecret = (value: string) => {
    const a = Buffer.from(value);
    const b = Buffer.from(secret);
    return a.length === b.length && timingSafeEqual(a, b);
  };
  const hasCookie = (req: IncomingMessage) => {
    const pairs = (req.headers.cookie ?? "").split(";").map((p) => p.trim().split("="));
    const found = pairs.filter(([name]) => name === cookie).at(-1);
    return Boolean(found) && isSecret(found!.slice(1).join("=").replace(/^"(.*)"$/, "$1"));
  };
  const refuse = (res: ServerResponse) => send(res, 403, { error: "Not allowed. Open the address printed in the terminal." });
  const notFound = (res: ServerResponse) => send(res, 404, { error: "Not found." });

  /** A file from this run's output folder, and nothing outside it. */
  const sendOutput = (res: ServerResponse, name: string) => {
    const status = run.status;
    if (status.state !== "done" || !name || name.includes("\0")) return notFound(res);
    let path: string;
    try {
      const folder = realpathSync(run.out!);
      path = realpathSync(resolve(folder, name));
      if (!path.startsWith(folder + sep) || !statSync(path).isFile()) return notFound(res);
    } catch {
      return notFound(res);
    }
    if (name !== "report.html") return send(res, 200, readFileSync(path), TYPES[extname(path)] ?? "application/octet-stream");
    // Built on the way out: the controls and the bar are never in the saved report, which stays standalone.
    let page: string;
    try {
      page = run.page();
    } catch (e) {
      if (e instanceof Problem || e instanceof RangeError) return send(res, 500, { error: e.message });
      throw e;
    }
    const bar = reportBar(escapeHtml(status.folder!), escapeHtml(status.warning || ""));
    return send(res, 200, page.replace("<body><main>", () => "<body><main>" + bar), "text/html", { "Content-Security-Policy": PAGE_POLICY });
  };

  const get = (req: IncomingMessage, res: ServerResponse) => {
    const [, path, query = ""] = /^([^?#]*)(?:\?([^#]*))?/.exec(req.url!)!;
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

  const routes: Record<string, (res: ServerResponse, form: Fields) => unknown> = {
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

  const post = async (req: IncomingMessage, res: ServerResponse) => {
    const header = req.headers["content-length"] ?? "";
    const length = /^[0-9]{1,9}$/.test(header) ? Number(header) : -1;
    const chunks: Buffer[] = [];
    if (length >= 0 && length <= MAX_BODY) for await (const chunk of req) chunks.push(chunk); // read before answering, so the reply arrives
    if (req.headers.host !== host || req.headers.origin !== `http://${host}` || !hasCookie(req)) return refuse(res);
    if (!(length >= 0 && length <= MAX_BODY)) return send(res, 413, { error: "Request too large." });
    let form: unknown = null;
    try {
      form = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
    } catch {
      // reported below
    }
    const type = (req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
    if (!form || typeof form !== "object" || Array.isArray(form) || type !== "application/json") return send(res, 400, { error: "Invalid request." });
    const route = Object.hasOwn(routes, req.url!) ? routes[req.url!] : null;
    if (!route) return notFound(res);
    try {
      await route(res, form as Fields);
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

export function openBrowser(url: string) {
  const [command, ...args] = process.env.BROWSER ? [process.env.BROWSER]
    : process.platform === "darwin" ? ["open"] : process.platform === "win32" ? ["rundll32", "url.dll,FileProtocolHandler"] : ["xdg-open"];
  const child = spawn(command, [...args, url], { stdio: "ignore", detached: true });
  child.on("error", () => {}); // the address is printed as well
  child.unref();
}

export type ServeOptions = { open?: (url: string) => void; print?: (line: string) => void };

/** Open the browser and serve until Ctrl+C or the Finish button. */
export async function serve(server: UIServer, { open = openBrowser, print = console.log }: ServeOptions = {}) {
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
