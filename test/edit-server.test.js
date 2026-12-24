import "./env.js";
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { loadConfig } from "../src/core/config.js";
import { startBoardServer } from "../src/web/server.js";

const startEditServer = (options) => startBoardServer({ select: (config, snapshot) => snapshot, editable: true, ...options });

async function withServer(options, run) {
  const root = await mkdtemp(path.join(os.tmpdir(), "pstatus-web-"));
  const file = path.join(root, "A.md");
  await writeFile(file, "---\n2026-12-12: TODO: one\n\n- [ ] step\n");
  await writeFile(path.join(root, "pstatus.conf"), JSON.stringify({ files: { Alpha: ["A.md", "new.md"] }, output: "out" }));
  const server = await startEditServer({ loadConfig: () => loadConfig({ cwd: root, environment: {} }), port: 0, ...options });
  const post = async (body, headers = {}) => {
    const response = await fetch(`${server.url}api/items`, {
      method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body)
    });
    return { status: response.status, body: await response.json().catch(() => null) };
  };
  const snapshot = () => fetch(`${server.url}api/snapshot`).then((response) => response.json());
  try {
    await run({ root, file, server, post, snapshot, read: () => readFile(file, "utf8") });
  } finally {
    await server.close();
  }
}

function rawStatus(url, { method = "GET", path: route = "/", headers }) {
  const { port } = new URL(url);
  return new Promise((resolve, reject) => {
    const request = http.request({ host: "127.0.0.1", port, method, path: route, headers }, (response) => {
      response.resume();
      resolve(response.statusCode);
    });
    request.on("error", reject);
    request.end();
  });
}

test("adds, changes, ticks and removes items", () => withServer({}, async ({ root, post, snapshot, read }) => {
  const before = await snapshot();
  // A configured file that does not exist is reported, and is not offered for new items.
  const [source, ...others] = before.projects[0].sources;
  assert.deepEqual(others, []);
  assert.ok(before.warnings.some((warning) => /new\.md: does not exist/.test(warning)));
  assert.equal(JSON.stringify(before).includes(root), false);

  let { body } = await post({ action: "add", source: source.key, text: "two ETA:1h" });
  assert.match(await read(), /TODO: two ETA:1h\n$/);
  ({ body } = await post({ action: "save", ref: body.ref, status: "DONE" }));
  assert.match(await read(), /DONE: two ETA:1h done:/);
  ({ body } = await post({ action: "save", ref: body.ref, text: "renamed" }));
  assert.match(await read(), /DONE: renamed\n$/);
  assert.equal((await post({ action: "remove", ref: body.ref })).body.ref, null);
  assert.doesNotMatch(await read(), /renamed/);

  await post({ action: "check", ref: before.projects[0].records[0].ref, index: 0, done: true });
  assert.match(await read(), /- \[x\] step/);
  await writeFile(path.join(root, "new.md"), "");
  const [, created] = (await snapshot()).projects[0].sources;
  assert.equal((await post({ action: "add", source: created.key, text: "fresh" })).status, 200);
  assert.match(await readFile(path.join(root, "new.md"), "utf8"), /fresh/);
  assert.match(await readFile(path.join(root, "out/pstatus-data.json"), "utf8"), /fresh/);
  await rm(path.join(root, "new.md"));
  const gone = await post({ action: "add", source: created.key, text: "again" });
  assert.equal(gone.status, 409);
  assert.match(gone.body.error, /does not exist any more, so nothing was saved\. Create it with: pstatus init/);
  await assert.rejects(readFile(path.join(root, "new.md")), /ENOENT/);
}));

test("follows items that moved and refuses items that changed", () => withServer({}, async ({ file, post, snapshot, read }) => {
  const { ref } = (await snapshot()).projects[0].records[0];
  await writeFile(file, `---\n2026-12-01: TODO: zero\n\n${await read()}`);
  assert.equal((await post({ action: "save", ref, status: "WIP" })).status, 200);
  assert.match(await read(), /TODO: zero[^]*WIP: one/);
  const changed = await post({ action: "remove", ref });
  assert.equal(changed.status, 409);
  assert.match(changed.body.error, /changed in the file/);
}));

test("saves text and status together or not at all", () => withServer({}, async ({ post, snapshot, read }) => {
  const before = await read();
  const { ref } = (await snapshot()).projects[0].records[0];
  assert.equal((await post({ action: "save", ref, text: "new", status: "NOPE" })).status, 400);
  assert.equal(await read(), before);
  const { body } = await post({ action: "save", ref, text: "new ETA:1h", status: "DONE" });
  assert.match(await read(), /DONE: new ETA:1h done:\d/);
  await post({ action: "save", ref: body.ref, text: "newer ETA:1h", status: "TODO" });
  assert.match(await read(), /TODO: newer ETA:1h\n/);
}));

test("adds items with notes and a checklist, and refuses stale notes", () => withServer({}, async ({ file, post, snapshot, read }) => {
  const source = (await snapshot()).projects[0].sources[0].key;
  const { body } = await post({ action: "add", source, text: "two", body: "Long\n\nnotes.\n\n- [ ] a" });
  assert.match(await read(), /TODO: two\n\nLong\n\nnotes\.\n\n- \[ \] a\n$/);
  const record = body.snapshot.projects[0].records[1];
  assert.equal(record.rawBody, "Long\n\nnotes.\n\n- [ ] a");

  await writeFile(file, (await read()).replace("Long", "Outside edit"));
  const before = await read();
  const stale = await post({ action: "save", ref: body.ref, text: "renamed", body: "Mine", expectedBody: record.rawBody });
  assert.equal(stale.status, 409);
  assert.equal(await read(), before);
  assert.equal((await post({ action: "save", ref: body.ref, body: "no base" })).status, 400);
}));

test("simultaneous changes are all saved", () => withServer({}, async ({ post, snapshot, read }) => {
  const source = (await snapshot()).projects[0].sources[0].key;
  const results = await Promise.all(Array.from({ length: 10 }, (_, index) => post({ action: "add", source, text: `item ${index}.` })));
  assert.ok(results.every((result) => result.status === 200));
  assert.equal((await read()).match(/item \d\./g).length, 10);
}));

test("rejects bad input and unknown files", () => withServer({}, async ({ post, snapshot, read }) => {
  const before = await read();
  const { ref } = (await snapshot()).projects[0].records[0];
  assert.equal((await post("{")).status, 400);
  assert.equal((await post([])).status, 400);
  assert.equal((await post({ action: "add", source: "/etc/passwd", text: "x" })).status, 404);
  assert.equal((await post({ action: "save", ref, status: "NOPE" })).status, 400);
  assert.equal((await post({ action: "explode", ref })).status, 400);
  assert.equal((await post({ action: "save", ref: "a", text: "x" })).status, 404);
  assert.equal((await post({ action: "save", ref, text: "eta:1h" })).status, 409);
  assert.equal((await post({ action: "save", ref, text: "x".repeat(1100000) })).status, 413);
  assert.equal(await read(), before);
}));

test("rejects other sites", () => withServer({}, async ({ server, post, read }) => {
  const before = await read();
  const { host, port } = new URL(server.url);
  assert.equal(await rawStatus(server.url, { headers: { host } }), 200);
  assert.equal(await rawStatus(server.url, { headers: { host: `localhost:${port}` } }), 200);
  assert.equal(await rawStatus(server.url, { headers: { host: `evil.example:${port}` } }), 403);
  assert.equal(await rawStatus(server.url, { path: "/api/snapshot", headers: { host, origin: "https://evil.example" } }), 403);
  assert.equal((await post({}, { origin: "http://127.0.0.1:1" })).status, 403);
  assert.equal((await post({}, { "content-type": "text/plain" })).status, 415);
  assert.equal(await read(), before);
}));

test("asks for the password on every route", () => withServer({ password: "s3cret:é" }, async ({ server }) => {
  const status = (route, password) => fetch(server.url + route, {
    headers: password === undefined ? {} : { authorization: `Basic ${Buffer.from(`me:${password}`).toString("base64")}` }
  }).then((response) => response.status);
  for (const route of ["", "api/snapshot"]) {
    assert.equal(await status(route), 401);
    assert.equal(await status(route, "wrong"), 401);
    assert.equal(await status(route, "s3cret:é"), 200);
  }
}));

test("only listens on this computer", async () => {
  await assert.rejects(startEditServer({ loadConfig: async () => ({}), host: "0.0.0.0" }), /only works on this computer/);
});
