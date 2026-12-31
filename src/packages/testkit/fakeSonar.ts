import type { AddressInfo } from "node:net";
import type { IncomingHttpHeaders } from "node:http";
import { once } from "node:events";
import { createServer, type Server } from "node:http";

type Reply = [number, unknown, Record<string, string>?];
export type Route = Reply | ((query: Record<string, string>) => unknown);
export type Seen = { method: string; path: string; query: Record<string, string>; headers: IncomingHttpHeaders };

/** A real HTTP server on 127.0.0.1. routes: path -> [status, body, headers?] or a function of the query. */
export class FakeSonar {
  routes: Record<string, Route> = {};
  requests: Seen[] = [];
  url = "";
  private server: Server;

  static async start(): Promise<FakeSonar> {
    const fake = new FakeSonar();
    fake.server.listen(0, "127.0.0.1");
    await once(fake.server, "listening");
    fake.url = `http://127.0.0.1:${(fake.server.address() as AddressInfo).port}`;
    return fake;
  }

  constructor() {
    this.server = createServer(async (req, res) => {
      const url = new URL(req.url!, "http://fake");
      const query = Object.fromEntries(url.searchParams);
      const path = url.pathname.slice(1);
      this.requests.push({ method: req.method!, path, query, headers: req.headers });
      const route = this.routes[path] ?? [404, {}];
      const [status, body, headers = {}] = typeof route === "function" ? (await route(query)) as Reply : route;
      const raw = typeof body === "string" ? body : JSON.stringify(body);
      res.writeHead(status, { "Content-Length": Buffer.byteLength(raw), ...headers });
      res.end(raw);
    });
  }

  async close() {
    this.server.closeAllConnections();
    await new Promise((done) => this.server.close(done));
  }
}
