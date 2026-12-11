import http from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import declaration from "./extension.json" with { type: "json" };
import { CanvasError, createCanvas, joinSession } from "@github/copilot-sdk/extension";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const servers = new Map();
const selections = new Map();

const actionHandlers = {
  highlight_node: async ({ instanceId, input }) => {
    const allowed = new Set(["oanda", "instruments", "candles", "cache", "pandas", "moving-average", "plotly"]);
    if (!input || typeof input.node !== "string" || !allowed.has(input.node)) {
      throw new CanvasError("INVALID_NODE", "The requested component is not in the architecture.");
    }
    selections.set(instanceId, input.node);
    return { highlighted: input.node };
  },
  reset_view: async ({ instanceId }) => {
    selections.delete(instanceId);
    return { highlighted: null };
  },
};

async function createServer(instanceId) {
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url || "/", "http://127.0.0.1");
    if (url.pathname === "/") {
      try {
        const html = await readFile(path.join(__dirname, "assets", "index.html"), "utf8");
        response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        response.end(html);
      } catch {
        response.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
        response.end("The architecture page could not be loaded.");
      }
      return;
    }
    if (url.pathname === "/state") {
      response.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      response.end(JSON.stringify({ highlighted: selections.get(instanceId) || null }));
      return;
    }
    if (url.pathname === "/highlight" && request.method === "POST") {
      let body = "";
      request.on("data", chunk => {
        body += chunk;
        if (body.length > 10_000) request.destroy();
      });
      request.on("end", () => {
        try {
          const input = JSON.parse(body);
          const allowed = new Set(["oanda", "instruments", "candles", "cache", "pandas", "moving-average", "plotly"]);
          if (!input || !allowed.has(input.node)) {
            response.writeHead(400, { "Content-Type": "application/json" });
            response.end(JSON.stringify({ error: "INVALID_NODE" }));
            return;
          }
          selections.set(instanceId, input.node);
          response.writeHead(200, { "Content-Type": "application/json" });
          response.end(JSON.stringify({ highlighted: input.node }));
        } catch {
          response.writeHead(400, { "Content-Type": "application/json" });
          response.end(JSON.stringify({ error: "INVALID_JSON" }));
        }
      });
      return;
    }
    if (url.pathname === "/reset" && request.method === "POST") {
      selections.delete(instanceId);
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ highlighted: null }));
      return;
    }
    response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("Not found");
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  return { server, url: `http://127.0.0.1:${address.port}` };
}

await joinSession({
  canvases: declaration.canvases.map(canvas => createCanvas({
    ...canvas,
    actions: canvas.actions?.map(action => ({
      ...action,
      handler: actionHandlers[action.name],
    })),
    open: async ({ instanceId }) => {
      const existing = servers.get(instanceId);
      if (existing) return existing.url;
      try {
        const live = await createServer(instanceId);
        servers.set(instanceId, live);
        return live.url;
      } catch (error) {
        throw new CanvasError("SERVER_START_FAILED", `Could not start the architecture canvas: ${error.message}`);
      }
    },
    onClose: async ({ instanceId }) => {
      const live = servers.get(instanceId);
      if (live) {
        servers.delete(instanceId);
        await new Promise(resolve => live.server.close(resolve));
      }
      selections.delete(instanceId);
    },
  })),
});
