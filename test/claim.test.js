import { cleanEnv } from "./env.js";
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { execFile, spawn } from "node:child_process";
import { mkdtemp, readdir, readFile, realpath, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { claim, unclaim } from "../src/core/item.js";
import { docFromText } from "../src/core/load.js";
import { parseStatusFile } from "../src/core/parse.js";
import { decodeTagValue, encodeTagValue } from "../src/core/tags.js";
import { currentUser, failsOnClaimed } from "../src/core/user.js";
import { loadConfig } from "../src/core/config.js";
import { startBoardServer } from "../src/web/server.js";

const exec = promisify(execFile);
const cli = path.resolve(import.meta.dirname, "../bin/pstatus.js");
const items = (...lines) => lines.map((line) => `---\n2026-01-01: ${line}\n`).join("\n");

async function workspace(content, extra = {}) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "pstatus-claim-")));
  const file = path.join(root, "STATUS.md");
  await writeFile(file, content);
  const env = cleanEnv({ HOME: root, XDG_DATA_HOME: path.join(root, "data"), PSTATUS_CONFIG: "", PSTATUS_FILES: "", PSTATUS_USER: "me", PSTATUS_MAX: "", PSTATUS_FAIL_EDIT_ON_CLAIMED: "", ...extra });
  const run = (args, more = {}) => exec(process.execPath, [cli, ...args], { cwd: root, env: { ...env, ...more } });
  const out = async (args, more) => (await run(args, more)).stdout;
  const fails = (args, pattern, more) => assert.rejects(run(args, more), (error) => { assert.match(error.stderr, pattern); return true; });
  return { root, file, run, out, fails, read: () => readFile(file, "utf8") };
}

test("tag values with spaces or other characters are written after a ?, and read back", () => {
  for (const value of ["worker-2", "Jay Kuri", "a:b", "?x", "Zoë", "//x", "50%"]) assert.equal(decodeTagValue(encodeTagValue(value)), value);
  assert.equal(encodeTagValue("worker-2"), "worker-2");
  assert.equal(encodeTagValue("Jay Kuri"), "?Jay%20Kuri");
  assert.equal(decodeTagValue("50%"), "50%");
  assert.equal(decodeTagValue("?%zz"), "?%zz");
  const [record] = parseStatusFile(items("TODO: Fix claimed:?Jay%20Kuri id:?A%20B"), "", []).records;
  assert.deepEqual(record.metadata, { claimed: "Jay Kuri", id: "A B" });
  assert.deepEqual(record.identifiers ?? null, null);
});

test("claiming sets the tag and WIP, and only --force takes over or releases another claim", () => {
  const content = items("TODO: One ETA:1h", "BLOCKED: Two", "DONE: Three done:2026-01-02");
  const doc = docFromText(content);
  const [one, two, three] = doc.items;
  assert.equal(claim(one, "Jay Kuri"), true);
  assert.match(doc.working, /WIP: One ETA:1h claimed:\?Jay%20Kuri\n/);
  assert.equal(one.status, "WIP");
  assert.equal(claim(one, "jay kuri"), false);
  assert.throws(() => claim(one, "bot"), /A1 is claimed by Jay Kuri\. Use --force/);
  assert.equal(claim(one, "bot", { force: true }), true);
  assert.match(doc.working, /WIP: One ETA:1h claimed:bot\n/);
  claim(two, "bot");
  assert.match(doc.working, /WIP: Two claimed:bot/);
  claim(three, "bot");
  assert.match(doc.working, /DONE: Three done:2026-01-02 claimed:bot/);
  assert.throws(() => unclaim(one, "me"), /not by you\. Use --force/);
  assert.equal(unclaim(one, "bot"), true);
  assert.match(doc.working, /WIP: One ETA:1h\n/);
  assert.equal(unclaim(one, "me"), false);
  // Nothing is in the file until it is written.
  assert.equal(doc.content, content);
  const list = docFromText("---\n2026-01-01 CHECKLIST: G\n- [ ] check\n");
  claim(list.items[0], "bot");
  assert.equal(list.working, "---\n2026-01-01 CHECKLIST: G\n- [W] check claimed:bot\n");
});

test("who you are: --as, PSTATUS_USER, the configuration, git, then the login name", async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), "pstatus-user-"));
  const environment = { HOME: home, GIT_CONFIG_GLOBAL: path.join(home, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1" };
  assert.equal(await currentUser({ as: " agent  one ", environment: { PSTATUS_USER: "x" } }), "agent one");
  assert.equal(await currentUser({ environment: { PSTATUS_USER: "env" }, config: { user: "conf" } }), "env");
  assert.equal(await currentUser({ environment, config: { user: "conf" }, cwd: home }), "conf");
  await writeFile(environment.GIT_CONFIG_GLOBAL, "[user]\n\tname = From Git\n");
  const saved = { ...process.env };
  Object.assign(process.env, environment);
  try {
    assert.equal(await currentUser({ environment: {}, cwd: home }), "From Git");
    await writeFile(environment.GIT_CONFIG_GLOBAL, "");
    assert.equal(await currentUser({ environment: {}, cwd: home }), os.userInfo().username);
  } finally {
    for (const key of Object.keys(environment)) if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
  }
  assert.equal(failsOnClaimed({}, { PSTATUS_FAIL_EDIT_ON_CLAIMED: "1" }), true);
  assert.equal(failsOnClaimed({ failEditOnClaimed: true }, {}), true);
  assert.equal(failsOnClaimed({}, { PSTATUS_FAIL_EDIT_ON_CLAIMED: "0" }), false);
});

test("claim and unclaim on the command line, also for many items at once", async () => {
  const { out, fails, read } = await workspace(items("TODO: One", "TODO: Two", "WIP: Three claimed:bot"));
  assert.match(await out(["A1", "CLAIM"]), /^A1 claimed by me, now WIP: One\n$/);
  assert.match(await out(["A1", "claim"]), /already claimed by you/);
  await fails(["A3", "claim"], /A3 is claimed by bot\. Nothing was changed\. Use --force to take it over\./);
  await fails(["A3", "unclaim"], /A3 is claimed by bot, not by you\. Nothing was changed\. Use --force to release it\./);
  assert.match(await out(["--as", "Jay Kuri", "A2", "claim"]), /A2 claimed by Jay Kuri, now WIP/);
  assert.match(await read(), /WIP: Two claimed:\?Jay%20Kuri/);
  assert.match(await out(["A2"]), /claimed:"Jay Kuri"/);
  assert.match(await out(["--force", "A3", "claim"]), /A3 claimed by me: Three/);

  // All or nothing: one claim by someone else stops every change.
  const before = await read();
  await fails(["--where", '$item.status == "WIP"', "claim"], /A1 is claimed by me, A2 is claimed by Jay Kuri, A3 is claimed by me\. Nothing was changed\. Use --force to take them over/, { PSTATUS_USER: "bot" });
  assert.equal(await read(), before);
  assert.match(await out(["--where", '$item.metadata.claimed == "me"', "--dry-run", "unclaim"]), /Would change 2 items:\n {2}A1 released by me: One\n {2}A3 released by me: Three/);
  assert.match(await out(["--where", '$item.metadata.claimed == "me"', "unclaim"]), /A1 released by me: One\nA3 released by me: Three\n2 of 2 items changed/);
  assert.match(await read(), /WIP: One\n[^]*claimed:\?Jay%20Kuri[^]*WIP: Three\n/);
  await fails(["claim"], /Say which items/);
});

test("changing someone else's item warns, or fails when that is configured, unless --force", async () => {
  const { run, fails, read, root } = await workspace(items("WIP: One claimed:bot", "WIP: Two"));
  const warned = await run(["A1", "done"]);
  assert.match(warned.stderr, /Warning: A1 is claimed by bot, not by you \(me\)/);
  assert.match(await read(), /DONE: One/);
  assert.equal((await run(["A2", "done"])).stderr, "");
  assert.match((await run(["A1"])).stdout, /claimed:bot/);

  await fails(["A1", "todo"], /A1 is claimed by bot\. Nothing was changed\. Use --force/, { PSTATUS_FAIL_EDIT_ON_CLAIMED: "1" });
  await writeFile(path.join(root, "pstatus.conf"), JSON.stringify({ files: { Mine: ["STATUS.md"] }, fail_edit_on_claimed: true, user: "bot" }));
  assert.doesNotMatch((await run(["A1", "todo"], { PSTATUS_USER: "" })).stderr, /claimed/);
  await fails(["A1", "wip"], /claimed by bot\. Nothing was changed/);
  assert.match((await run(["--force", "A1", "wip"])).stderr, /Warning: A1 is claimed by bot/);
});

test("locks make changes from parallel processes wait for each other", async () => {
  const { root, run, read, file } = await workspace(items("TODO: shared"));
  await run(["all"]);
  const adds = await Promise.all(Array.from({ length: 8 }, (_, index) => run(["add", `item ${index}`])));
  assert.equal(adds.length, 8);
  for (let index = 0; index < 8; index += 1) assert.match(await read(), new RegExp(`TODO: item ${index}\\n`));

  const claims = await Promise.allSettled(["ann", "bob", "cy", "dee"].map((user) => run(["A1", "claim"], { PSTATUS_USER: user })));
  assert.equal(claims.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal((await read()).match(/claimed:/g).length, 1);
  assert.deepEqual((await readdir(root)).filter((name) => name.endsWith(".plock")), []);

  // A lock from a process that has gone is taken over, and a lock that is held makes a change wait and then give up.
  await writeFile(`${file}.plock`, JSON.stringify({ pid: 2147483646, host: os.hostname() }));
  await run(["add", "after a crash"]);
  const holder = spawn(process.execPath, ["-e", "setTimeout(() => {}, 20000)"]);
  try {
    await writeFile(`${file}.plock`, JSON.stringify({ pid: holder.pid, host: os.hostname() }));
    await assert.rejects(run(["add", "blocked"], { PSTATUS_LOCK_WAIT_MS: "300" }), /STATUS\.md is being changed by process \d+ on .*Nothing was changed\. If that process is gone, delete .*STATUS\.md\.plock/);
    assert.doesNotMatch(await read(), /blocked/);
  } finally {
    holder.kill();
  }
});

test("the editable board claims as the person who started it", async () => {
  const { root, file, read } = await workspace(items("TODO: One", "WIP: Two claimed:bot"));
  await writeFile(path.join(root, "pstatus.conf"), JSON.stringify({ files: { Mine: ["STATUS.md"] }, output: "out" }));
  const config = () => loadConfig({ cwd: root, environment: {} });
  const server = await startBoardServer({ loadConfig: config, select: (current, snapshot) => snapshot, editable: true, port: 0, user: "Jay Kuri" });
  const post = async (body) => {
    const response = await fetch(`${server.url}api/items`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  try {
    assert.match(await (await fetch(server.url)).text(), /const currentUser = "Jay Kuri";/);
    let [one, two] = (await (await fetch(`${server.url}api/snapshot`)).json()).projects[0].records;
    const claimed = await post({ action: "claim", ref: one.ref });
    assert.equal(claimed.status, 200);
    assert.match(await read(), /WIP: One claimed:\?Jay%20Kuri/);
    assert.equal(claimed.body.snapshot.projects[0].records[0].metadata.claimed, "Jay Kuri");
    const taken = await post({ action: "claim", ref: two.ref });
    assert.equal(taken.status, 409);
    assert.match(taken.body.error, /claimed by bot/);
    assert.equal((await post({ action: "claim", ref: two.ref, force: true })).status, 200);
    [one, two] = (await post({ action: "unclaim", ref: claimed.body.ref })).body.snapshot.projects[0].records;
    assert.equal(one.metadata.claimed, undefined);

    await writeFile(path.join(root, "pstatus.conf"), JSON.stringify({ files: { Mine: ["STATUS.md"] }, output: "out", fail_edit_on_claimed: true }));
    await writeFile(file, (await read()).replace("claimed:?Jay%20Kuri", "claimed:bot"));
    const { ref } = (await (await fetch(`${server.url}api/snapshot`)).json()).projects[0].records[1];
    const refused = await post({ action: "save", ref, status: "DONE" });
    assert.equal(refused.status, 409);
    assert.match(refused.body.error, /claimed by bot, so nothing was changed/);
  } finally {
    await server.close();
  }
});

test("tag and untag set a tag in the file's encoding, also on many items", async () => {
  const { out, fails, read, run } = await workspace(items("TODO: One id:X1 id:X2 ETA:1h", "TODO: Two sprint:12", "WIP: Three sprint:12 claimed:bot"));
  assert.match(await out(["A1", "tag", "owner", "Jay", "Kuri"]), /^A1 tagged owner:"Jay Kuri": One\n$/);
  assert.match(await read(), /TODO: One id:X1 id:X2 ETA:1h owner:\?Jay%20Kuri\n/);
  assert.match(await out(["A1", "TAG", "owner:Jay Kuri"]), /A1 already has owner:"Jay Kuri"/);
  assert.match(await out(["A1", "tag", "owner", "Ann: lead"]), /A1 tagged owner:"Ann: lead"/);
  assert.match(await read(), /owner:\?Ann%3A%20lead\n/);
  assert.doesNotMatch(await read(), /Jay/);
  assert.match(await out(["A1", "untag", "id", "X1"]), /A1 untagged id:X1/);
  assert.match(await read(), /TODO: One id:X2 ETA:1h owner/);
  assert.match(await out(["X2", "untag", "id", "nothing"]), /A1 has no id:nothing/);

  const where = ["--where", '$item.metadata.sprint == "12"'];
  assert.match(await out([...where, "--dry-run", "tag", "sprint", "13"]), /Would change 2 items:\n {2}A2 tagged sprint:13: Two\n {2}A3 tagged sprint:13: Three/);
  const changed = await run([...where, "tag", "sprint", "13"]);
  assert.match(changed.stdout, /2 of 2 items changed/);
  assert.match(changed.stderr, /A3 is claimed by bot/);
  assert.equal((await read()).match(/sprint:13/g).length, 2);
  assert.deepEqual(JSON.parse(await out(["--json", "--where", '$item.metadata.sprint == "13"', "untag", "sprint"])), { action: "untag", dry_run: false, changed: ["A2", "A3"], unchanged: [] });

  await fails(["A1", "tag", "claimed", "me"], /Use claim and unclaim/);
  await fails(["A1", "tag", "done", "x"], /done tag follows the status/);
  await fails(["A1", "tag", "1st", "x"], /"1st" cannot be a tag name/);
  await fails(["A1", "tag", "owner"], /Give the tag a value/);
  await fails(["A1", "untag"], /Say which tag/);
  await fails(["tag", "A1", "owner", "x"], /Say which items, for example: pstatus A2 tag/);
});
