import { cleanEnv } from "./env.js";
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, realpath, writeFile } from "node:fs/promises";
import { promisify } from "node:util";

const exec = promisify(execFile);
const cli = path.resolve(import.meta.dirname, "../bin/pstatus.js");

async function workspace() {
  const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "pstatus-file-")));
  for (const directory of ["proj", "elsewhere", "src/other"]) await mkdir(path.join(home, directory), { recursive: true });
  await writeFile(path.join(home, "src/other/STATUS.md"), "---\n2026-01-01: TODO: other project\n");
  await writeFile(path.join(home, "pstatus.conf"), JSON.stringify({ scan: ["~/src"], user: "from-config" }));
  const env = cleanEnv({ HOME: home, XDG_DATA_HOME: path.join(home, "data"), PSTATUS_CONFIG: "", PSTATUS_STATUS_FILE: "", PSTATUS_USER: "", PSTATUS_FILES: "" });
  const run = (args, directory = "elsewhere", more = {}) => exec(process.execPath, [cli, ...args], { cwd: path.join(home, directory), env: { ...env, ...more } });
  const out = async (...args) => (await run(...args)).stdout;
  const plan = path.join(home, "proj/PLAN.md");
  return { home, run, out, plan, read: () => readFile(plan, "utf8") };
}

test("-F uses one status file from any directory, without the configuration or a saved snapshot", async () => {
  const { home, run, out, plan, read } = await workspace();
  const F = ["-F", "../proj/PLAN.md"];
  await assert.rejects(run([...F]), /PLAN\.md does not exist\. Create it with: pstatus -F .*PLAN\.md init/);
  assert.match(await out([...F, "init"]), /Created .*PLAN\.md with an example item/);
  await assert.rejects(run([...F, "init", "OTHER.md"]), /leave out "OTHER\.md"/);
  assert.match(await out([...F, "add", "Second", "ETA:1h"]), /Added A2 to \.\.\/proj\/PLAN\.md: Second/);
  assert.match(await out([...F]), /^proj\n {2}A1 [^\n]*Replace this example[^\n]*\n {2}A2 [^\n]*Second/);
  await assert.rejects(run([...F, "all"]), /-F cannot be combined with all/);
  assert.match(await out(["all"]), /other project/);

  // The configuration's settings do not apply, so the name comes from git or the login.
  assert.match(await out([...F, "A2", "claim"], "elsewhere", { PSTATUS_USER: "agent-1" }), /A2 claimed by agent-1/);
  assert.deepEqual(JSON.parse(await out([...F, "next", "--json"])).map((item) => item.identifiers[0]), ["A1"]);
  assert.deepEqual(JSON.parse(await out([...F, "A2", "--json"])).map((item) => item.project), ["proj"]);
  assert.match(await out([...F, "config", "--show"]), /Selected from: one status file[^]*Snapshot: made each time from the file, not saved[^]*A .*PLAN\.md proj$/m);

  // Every command reads the file, so a change by hand shows at once.
  await writeFile(plan, `${await read()}\n---\n2026-01-02: TODO: By hand\n`);
  assert.match(await out([...F, "A3", "done"]), /A3 DONE: By hand/);
  assert.deepEqual((await readdir(path.join(home, "data", "pstatus")).catch(() => [])).filter((name) => name.startsWith("proj")), []);

  await assert.rejects(run(["-F", plan, "-c", "../pstatus.conf"]), /-F and -c cannot be combined/);
  await assert.rejects(run(["-F"]), /-F requires a value, for example: pstatus -F STATUS\.md/);
  await assert.rejects(run(["-F", path.join(home, "proj")]), /is not a file/);
  assert.match(await out([...F, "board", "--static", "../board.html"]), /Wrote/);
  assert.match(await readFile(path.join(home, "board.html"), "utf8"), /By hand/);
});

test("PSTATUS_STATUS_FILE does the same, and -c goes before it", async () => {
  const { run, out, plan } = await workspace();
  await writeFile(plan, "---\n2026-01-01: TODO: planned\n");
  const env = { PSTATUS_STATUS_FILE: plan };
  assert.match(await out([], "elsewhere", env), /A1 .*planned/);
  assert.match(await out(["A1", "wip"], "src/other", env), /A1 WIP: planned/);
  assert.match(await out(["-c", "../pstatus.conf", "all"], "elsewhere", env), /other project/);
  await assert.rejects(run([], "elsewhere", { PSTATUS_STATUS_FILE: plan + ".missing" }), /does not exist/);
});
