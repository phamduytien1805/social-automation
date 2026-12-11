import { createServer, type Server } from "node:http";

/** Minimal in-memory fake of the n8n public API subset used by the reconciler. */
export interface FakeN8n {
  url: string;
  credentials: Map<string, { id: string; name: string; type: string; data: { name: string; value: string } }>;
  workflows: Map<string, { id: string; name: string; active: boolean; nodes: unknown[]; connections: unknown; settings: unknown }>;
  /** Ordered log of "METHOD /path". */
  log: string[];
  /** Respond with this status for the next call matching `METHOD /path` prefix, once. */
  failNext: Map<string, number>;
  /** Artificial latency per request (ms), to provoke races. */
  delayMs: number;
  close(): Promise<void>;
}

export async function startFakeN8n(): Promise<FakeN8n> {
  let seq = 1;
  const fake: FakeN8n = {
    url: "",
    credentials: new Map(),
    workflows: new Map(),
    log: [],
    failNext: new Map(),
    delayMs: 0,
    close: async () => {},
  };
  const server: Server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", async () => {
      if (fake.delayMs) await new Promise((r) => setTimeout(r, fake.delayMs));
      const send = (status: number, json: unknown) => {
        res.statusCode = status;
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify(json));
      };
      const key = `${req.method} ${req.url}`;
      fake.log.push(key);
      for (const [prefix, status] of fake.failNext) {
        if (key.startsWith(prefix)) {
          fake.failNext.delete(prefix);
          return send(status, { message: "injected failure" });
        }
      }
      const json = body ? JSON.parse(body) : undefined;
      const m = /^\/api\/v1\/(credentials|workflows)(?:\/([^/]+))?(?:\/(activate|deactivate))?$/.exec(req.url ?? "");
      if (!m) return send(404, { message: "Not Found" });
      const [, coll, id, action] = m;
      if (coll === "credentials") {
        if (req.method === "POST" && !id) {
          const c = { id: `c${seq++}`, name: json.name, type: json.type, data: json.data };
          fake.credentials.set(c.id, c);
          return send(200, { id: c.id, name: c.name, type: c.type });
        }
        if (req.method === "DELETE" && id) {
          return fake.credentials.delete(id) ? send(200, { id }) : send(404, { message: "Not Found" });
        }
        return send(404, { message: "Not Found" });
      }
      if (req.method === "POST" && !id) {
        const w = { id: `w${seq++}`, name: json.name, active: false, nodes: json.nodes, connections: json.connections, settings: json.settings };
        fake.workflows.set(w.id, w);
        return send(200, w);
      }
      const w = id ? fake.workflows.get(id) : undefined;
      if (!w) return send(404, { message: "Not Found" });
      if (req.method === "GET") return send(200, w);
      if (req.method === "PUT") {
        Object.assign(w, { name: json.name, nodes: json.nodes, connections: json.connections, settings: json.settings });
        return send(200, w);
      }
      if (req.method === "POST" && action) {
        w.active = action === "activate";
        return send(200, w);
      }
      if (req.method === "DELETE") {
        fake.workflows.delete(w.id);
        return send(200, w);
      }
      return send(404, { message: "Not Found" });
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  fake.url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  fake.close = () => new Promise((r) => server.close(() => r()));
  return fake;
}
