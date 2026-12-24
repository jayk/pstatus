import { cleanEnv } from "./env.js";
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { resolveProject } from "../src/query/projects.js";

const exec = promisify(execFile);
const cli = path.resolve(import.meta.dirname, "../bin/pstatus.js");

/** pan has one status file, api two: api/STATUS.md labelled Backend, then worker/STATUS.md. */
async function workspace() {
  const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "pstatus-project-")));
  for (const name of ["pan", "api", "worker", "web"]) {
    await mkdir(path.join(home, "src", name), { recursive: true });
    await writeFile(path.join(home, "src", name, "STATUS.md"), `# ${name}\n\n---\n2026-01-01 TODO: ${name} one\n\n---\n2026-01-01 TODO: ${name} two\n`);
  }
  const config = { files: { pan: ["src/pan/STATUS.md"], api: [{ label: "Backend", file: "src/api/STATUS.md" }, "src/worker/STATUS.md"], web: ["src/web/STATUS.md"] }, output: "out" };
  await writeFile(path.join(home, "pstatus.conf"), JSON.stringify(config));
  const env = cleanEnv({ HOME: home, XDG_DATA_HOME: path.join(home, "data"), PSTATUS_CONFIG: "", PSTATUS_FILES: "", PSTATUS_USER: "me", PSTATUS_MAX: "", PSTATUS_SHOW_ALL_PROJECTS: "", PSTATUS_PROJECT: "", PSTATUS_STATUS_FILE: "" });
  const run = (args, where = "src/web", more = {}) => exec(process.execPath, [cli, ...args], { cwd: path.join(home, where), env: { ...env, ...more } });
  const out = async (...args) => (await run(...args)).stdout;
  const fails = (args, pattern, ...rest) => assert.rejects(run(args, ...rest), (error) => pattern.test(error.stderr));
  const read = (name) => readFile(path.join(home, "src", name, "STATUS.md"), "utf8");
  return { home, run, out, fails, read };
}

const titles = (text) => [...text.matchAll(/^\s+\S+\s+\S+\s+TODO\s+(?:Backend: )?(.+)$/gm)].map((match) => match[1].trim());

test("projects lists every status file with the names --project takes", async () => {
  const { out } = await workspace();
  assert.deepEqual((await out(["all", "projects"])).trim().split("\n"), [
    "~/src/pan/STATUS.md\tpan\tpan:0",
    "~/src/api/STATUS.md\tapi:0\tapi:Backend",
    "~/src/worker/STATUS.md\tapi:1",
    "~/src/web/STATUS.md\tweb\tweb:0"
  ]);
  assert.deepEqual((await out(["projects"])).trim().split("\n"), ["~/src/web/STATUS.md\tweb\tweb:0"]);
  assert.equal((await out(["--project", "api", "projects"])).trim().split("\n").length, 2);
});

test("--project names a project or one of its files, from anywhere and in any case", async () => {
  const { out } = await workspace();
  assert.deepEqual(titles(await out(["--project", "pan"])), ["pan one", "pan two"]);
  assert.deepEqual(titles(await out(["--project", "PAN:0"], "src/api")), ["pan one", "pan two"]);
  assert.deepEqual(titles(await out(["--project", "api:backend"])), ["api one", "api two"]);
  const worker = await out(["--project", "api:1"]);
  assert.deepEqual(titles(worker), ["worker one", "worker two"]);
  assert.match(worker, /^api\n {2}C1 /);
  // The names stay the ones that the whole configuration gives.
  assert.match(worker, /C1 .*worker one/);
  assert.deepEqual(titles(await out(["--project", "api:1", "two"])), ["worker two"]);
  // A project with two files is both of them.
  const api = await out(["--project", "API"]);
  assert.match(api, /^api\n[^]*B1 [^]*api one[^]*C2 [^]*worker two/);
});

test("--project refuses a name that fits no project or file, and goes with no other scope", async () => {
  const { fails } = await workspace();
  await fails(["--project", "api:2"], /No project or status file is named api:2\. Run pstatus all projects/);
  await fails(["--project", "nope"], /No project or status file is named nope/);
  await fails(["--project"], /--project requires a value/);
  for (const other of [["all"], ["here"], ["below"], ["-F", "x.md"]]) {
    await fails(["--project", "pan", ...other], /cannot be combined/);
  }
  await fails(["here", "all"], /here cannot be combined with all/);
});

test("--project selects for changes, next and add", async () => {
  const { out, read, fails } = await workspace();
  assert.match(await out(["--project", "api:1", "next", "claim"]), /C1 claimed by me/);
  assert.match(await out(["--project", "api:1", "--where", '$item.title == "worker two"', "done"]), /C2 DONE: worker two/);
  assert.match(await read("worker"), /DONE: worker two/);
  assert.doesNotMatch(await read("api"), /DONE/);
  assert.match(await out(["--project", "pan", "add", "Fix the relay"]), /Added A3 to \.\.\/pan\/STATUS\.md: Fix the relay/);
  assert.match(await read("pan"), /TODO: Fix the relay$/m);
  await fails(["--project", "api", "add", "x"], /api has 2 status files\. Say which one, such as --project api:0/);
  assert.match(await out(["--project", "api:Backend", "add", "y"]), /Added B3 to \.\.\/api\/STATUS\.md: y/);
});

test("PSTATUS_PROJECT works like --project, unless the query has a scope", async () => {
  const { out } = await workspace();
  const env = { PSTATUS_PROJECT: "api:1" };
  assert.deepEqual(titles(await out([], "src/web", env)), ["worker one", "worker two"]);
  assert.deepEqual(titles(await out(["--project", "pan"], "src/web", env)), ["pan one", "pan two"]);
  assert.deepEqual(titles(await out(["here"], "src/web", env)), ["web one", "web two"]);
  assert.match(await out(["all"], "src/web", env), /^pan\n.*A1 /);
});

test("resolveProject finds a project by name, or a file by the forms of projects", () => {
  const config = {
    files: [
      { label: "a:b", entries: [{ path: "/x/1.md", displayPath: "1.md" }] },
      { label: "api", entries: [{ path: "/x/2.md", label: "Main" }, { path: "/x/3.md", label: "main" }] }
    ]
  };
  const paths = (spec) => resolveProject(config, spec).map((file) => file.path);
  assert.deepEqual(paths("a:b"), ["/x/1.md"]);
  assert.deepEqual(paths("A:B:0"), ["/x/1.md"]);
  assert.deepEqual(paths("API"), ["/x/2.md", "/x/3.md"]);
  assert.deepEqual(paths("api:1"), ["/x/3.md"]);
  assert.throws(() => resolveProject(config, "api:main"), /fits 2 status files/);
});
