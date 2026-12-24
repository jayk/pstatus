/**
 * The board's server. Every request reads the status files again, so the board always shows them as they
 * are. Read-only, it can listen anywhere. Editable, it only listens on this computer and refuses other sites.
 */
import http from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import { dashboardHtml } from "./dashboard.js";
import { changeItem, decorateForBoard, HttpError, refreshSavedSnapshot } from "./edits.js";
import { buildSnapshot, readSnapshot } from "../core/snapshot.js";
import { loadFiles } from "../core/load.js";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const MAX_BODY_BYTES = 1024 * 1024;
const FAILED_LOGIN_DELAY_MS = 500;

const digest = (value) => createHash("sha256").update(value).digest();

function isAuthorized(request, password) {
  if (!password) return true;
  const match = /^Basic ([A-Za-z0-9+/=]+)$/.exec(request.headers.authorization || "");
  if (!match) return false;
  const credentials = Buffer.from(match[1], "base64").toString("utf8");
  return timingSafeEqual(digest(credentials.slice(credentials.indexOf(":") + 1)), digest(password));
}

/** Reject other sites: wrong Host means DNS rebinding, wrong Origin means a cross-site request. */
function checkOrigin(request, port) {
  let host;
  try {
    host = new URL(`http://${request.headers.host}`);
  } catch {
    throw new HttpError(403, "Forbidden.");
  }
  const name = host.hostname.replace(/^\[|\]$/g, "");
  if (!LOOPBACK_HOSTS.has(name) || Number(host.port || 80) !== port) throw new HttpError(403, "Forbidden.");
  const { origin } = request.headers;
  if (origin !== undefined && origin !== host.origin) throw new HttpError(403, "Forbidden.");
}

async function readJson(request) {
  // Requiring JSON keeps plain cross-site forms out, because browsers must ask permission to send it.
  if (!/^application\/json\b/i.test(request.headers["content-type"] || "")) throw new HttpError(415, "Send JSON.");
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, "The request is too large.");
    chunks.push(chunk);
  }
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "The request is not valid JSON.");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "The request must be a JSON object.");
  return body;
}

function send(response, status, contentType, body, headers = {}) {
  response.writeHead(status, {
    "content-type": `${contentType}; charset=utf-8`, "cache-control": "no-store",
    "content-security-policy": "frame-ancestors 'none'", "x-content-type-options": "nosniff", ...headers
  });
  response.end(body);
}

/**
 * Serve a board. `loadConfig` is called for every request, so a changed configuration applies at once.
 * `select(config, snapshot)` gives the part of the snapshot that the board shows.
 */
export async function startBoardServer({ loadConfig, select, editable = false, host = "127.0.0.1", port = 8080, password = null, user = null }) {
  if (editable && !LOOPBACK_HOSTS.has(host)) throw new Error("board --edit only works on this computer. Use --host 127.0.0.1, localhost or ::1.");
  let actualPort = port;
  let queue = Promise.resolve();
  // One change at a time, so two quick clicks cannot overwrite each other.
  const enqueue = (task) => {
    const result = queue.then(task);
    queue = result.catch(() => {});
    return result;
  };
  const boardSnapshot = async (config) => {
    const loaded = await loadFiles(config);
    const snapshot = await select(config, buildSnapshot(config, loaded, await readSnapshot(config)));
    return editable ? decorateForBoard(snapshot, loaded.docs) : snapshot;
  };

  const handle = async (request, response) => {
    if (editable) checkOrigin(request, actualPort);
    if (!isAuthorized(request, password)) {
      if (request.headers.authorization) await new Promise((resolve) => setTimeout(resolve, FAILED_LOGIN_DELAY_MS));
      send(response, 401, "text/plain", "Password required.\n", { "www-authenticate": 'Basic realm="pstatus", charset="UTF-8"' });
      return;
    }
    const config = await loadConfig();
    const { pathname } = new URL(request.url, "http://localhost");
    const route = `${request.method} ${pathname}`;
    if (route === "GET /") {
      send(response, 200, "text/html", await dashboardHtml(null, config, { editable, user }));
    } else if (route === "GET /api/snapshot" || route === `GET /${config.dataFileName}`) {
      send(response, 200, "application/json", JSON.stringify(await boardSnapshot(config)));
    } else if (editable && route === "POST /api/items") {
      const body = await readJson(request);
      const result = await enqueue(async () => {
        const ref = await changeItem(config, body, user);
        const updated = await loadConfig();
        await refreshSavedSnapshot(updated);
        return { ref, snapshot: await boardSnapshot(updated) };
      });
      send(response, 200, "application/json", JSON.stringify(result));
    } else {
      throw new HttpError(404, "Not found.");
    }
  };

  const server = http.createServer((request, response) => {
    handle(request, response).catch((error) => {
      if (!(error instanceof HttpError)) console.error(`Error: ${error.message}`);
      if (response.headersSent) return response.destroy();
      send(response, error.status ?? 500, "application/json", JSON.stringify({ error: error.status ? error.message : `Could not complete this: ${error.message}` }));
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, resolve);
  });
  actualPort = server.address().port;
  return {
    url: `http://${host.includes(":") ? `[${host}]` : host}:${actualPort}/`,
    close: () => new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections();
    })
  };
}
