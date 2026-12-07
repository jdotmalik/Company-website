// Dev-only Vite plugin: serves the Vercel functions in /api from the Vite dev
// server, so the onboarding form works end-to-end with `npm run dev`.
// In production Vercel runs these files itself; this plugin is never bundled.
import { existsSync } from "node:fs";
import path from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { loadEnv, type Plugin, type ViteDevServer } from "vite";

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

const isLoopback = (addr: string | undefined) =>
  addr === "127.0.0.1" || addr === "::1" || addr === "::ffff:127.0.0.1";

async function toRequest(req: IncomingMessage): Promise<Request> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
  headers.set("x-forwarded-for", req.socket.remoteAddress ?? "unknown"); // mimic Vercel for rate limiting
  return new Request(`http://localhost${req.url}`, { method: req.method, headers, body: body?.length ? body : undefined });
}

async function sendResponse(res: ServerResponse, response: Response) {
  res.statusCode = response.status;
  response.headers.forEach((value, key) => res.setHeader(key, value));
  res.end(Buffer.from(await response.arrayBuffer()));
}

function handler(server: ViteDevServer, root: string) {
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const route = (req.url ?? "").split("?")[0];
    const file = path.join(root, `${route}.ts`);
    if (!route.startsWith("/api/") || route.includes("..") || route.includes("/_") || !existsSync(file)) return next();
    // The dev server listens on all interfaces and these handlers hold real secrets: local machine only.
    if (!isLoopback(req.socket.remoteAddress)) {
      res.statusCode = 403;
      return res.end("API is only available from this machine in development");
    }
    try {
      const mod = await server.ssrLoadModule(file);
      const method = (req.method ?? "GET").toUpperCase() as (typeof METHODS)[number];
      const fn = METHODS.includes(method) ? mod[method] : undefined;
      if (typeof fn !== "function") {
        res.statusCode = 405;
        return res.end("Method Not Allowed");
      }
      await sendResponse(res, await fn(await toRequest(req)));
    } catch (err) {
      server.ssrFixStacktrace(err as Error);
      console.error("[api-dev]", err);
      res.statusCode = 500;
      res.end("API dev handler crashed — see terminal");
    }
  };
}

export function apiDevServer(): Plugin {
  return {
    name: "api-dev-server",
    apply: "serve",
    configureServer(server) {
      // Make .env values (SMTP, Cloudinary, DATABASE_URL) visible to the functions.
      Object.assign(process.env, loadEnv(server.config.mode, server.config.root, ""));
      server.middlewares.use(handler(server, server.config.root));
    },
  };
}
