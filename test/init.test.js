import { cleanEnv } from "./env.js";
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, realpath, symlink, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { initStatusFile } from "../src/actions/init.js";

const exec = promisify(execFile);
const cli = path.resolve(import.meta.dirname, "../bin/pstatus.js");

async function workspace() {
  const base = await realpath(await mkdtemp(path.join(os.tmpdir(), "pstatus-init-")));
  const root = path.join(base, "my app");
  await mkdir(root);
  const run = (args, env = {}) => exec(process.execPath, [cli, ...args], {
    cwd: root,
    env: cleanEnv({ PSTATUS_CONFIG: "", PSTATUS_FILES: "", PSTATUS_IGNORE: "", EDITOR: "", VISUAL: "", HOME: "/nonexistent", XDG_DATA_HOME: path.join(base, "data"), ...env })
  });
  return { base, root, run };
}

test("init creates a working example, and add continues it", async () => {
  const { root, run } = await workspace();
  assert.match((await run(["init"])).stdout, /Created STATUS\.md/);
  assert.match(await readFile(path.join(root, "STATUS.md"), "utf8"), /^# my app\n/);
  assert.match((await run([])).stdout, /my app {2}STATUS\.md\n {2}A1 .*TODO .*Replace this example.*\(1\/2\).*eta:30m/);
  await run(["add", "mine"]);
  assert.match((await run([])).stdout, /A1 .*Replace.*\n.*A2 .*mine/);
});

test("init never changes what is already there", async () => {
  const { root, run } = await workspace();
  const file = path.join(root, "STATUS.md");
  await writeFile(file, "mine");
  for (const name of [[], ["STATUS.md"], ["./STATUS.md"]]) await assert.rejects(run(["init", ...name]), /already exists, so nothing was changed/);
  assert.equal(await readFile(file, "utf8"), "mine");
  await symlink("nowhere.md", path.join(root, "TODO.md"));
  await assert.rejects(run(["init", "TODO.md"]), /already exists/);
  await mkdir(path.join(root, "dir"));
  await assert.rejects(run(["init", "dir"]), /already exists/);
  await assert.rejects(run(["init", "missing/STATUS.md"]), /does not exist/);
  await assert.rejects(run(["init", "a.md", "b.md"]), /one file at a time/);
  assert.deepEqual((await readdir(root)).sort(), ["STATUS.md", "TODO.md", "dir"]);
});

test("init says when pstatus would not show the file", async () => {
  const { root, run } = await workspace();
  assert.match((await run(["init", "NOTES.md"])).stderr, /does not look for files named NOTES\.md/);
  assert.equal((await run(["init", "OTHER.md", "-S"], { PSTATUS_FILES: "OTHER.md" })).stderr, "");
  await writeFile(path.join(root, "pstatus.conf"), JSON.stringify({ files: { A: ["a.md"] }, output: "out" }));
  assert.match((await run(["init", "TODO.md"])).stderr, /lists its files one by one/);
});

test("init opens the editor with the file, also when it is a command with options", async () => {
  const { base, root } = await workspace();
  const log = path.join(base, "log");
  const script = path.join(base, "my editor");
  await writeFile(script, `#!/bin/sh\nprintf '%s|' "$@" > "${log}"\n`, { mode: 0o755 });
  const environment = { EDITOR: `'${script}' --wait` };
  await initStatusFile("STATUS.md", { cwd: root, environment, isInteractive: true });
  assert.equal(await readFile(log, "utf8"), `--wait|${path.join(root, "STATUS.md")}|`);

  await writeFile(log, "");
  await initStatusFile("TODO.md", { cwd: root, environment, isInteractive: false });
  assert.equal(await readFile(log, "utf8"), "");
  await initStatusFile("QUIET.md", { cwd: root, environment, isInteractive: true, quiet: true });
  assert.equal(await readFile(log, "utf8"), "");
  await initStatusFile(".todo", { cwd: root, environment: { EDITOR: "no-such-editor-here" }, isInteractive: true });
  assert.ok((await readdir(root)).includes(".todo"));
});

test("help names the files in use, and still works when the configuration does not", async () => {
  const { root, run } = await workspace();
  let { stdout } = await run(["--help"]);
  assert.match(stdout, /GETTING STARTED[^]*pstatus init/);
  assert.match(stdout, /Status files: +none here yet/);
  assert.match(stdout, /Configuration: +none, so the built-in/);
  assert.match(stdout, /Looks for: +STATUS\.md, TODO\.md/);

  await run(["init"]);
  const conf = path.join(root, "pstatus.conf");
  await writeFile(conf, (await run(["config", "--print-default"])).stdout);
  for (const [action, usage] of [["init", /init \[FILE\]/], ["add", /add TEXT\.\.\./], ["done", /one or more selected items/]]) {
    assert.match((await run([action, "--help"])).stdout, usage);
    assert.equal((await run([action, "--help"])).stdout, (await run(["help", action])).stdout);
  }
  for (const args of [["-h"], ["help"], ["--help"]]) {
    ({ stdout } = await run(args));
    assert.match(stdout, /Status files: +STATUS\.md/);
    assert.ok(stdout.includes(`Configuration:   ${conf}`));
  }
  assert.match((await run(["-h"], { PSTATUS_CONFIG: "/nope.conf" })).stdout, /Configuration: +cannot be used\. Configuration file not found: \/nope\.conf/);
  await writeFile(conf, "{");
  assert.match((await run(["-h"])).stdout, /cannot be used\. Invalid configuration/);
});

test("init suggests ignoring lock files in a repository that does not yet", async () => {
  const { root, run } = await workspace();
  await mkdir(path.join(root, ".git"));
  assert.match((await run(["init"])).stderr, /Tip: add \*\.plock to \.gitignore\. pstatus writes a short-lived STATUS\.md\.plock/);
  await writeFile(path.join(root, ".gitignore"), "node_modules\n*.plock\n");
  assert.doesNotMatch((await run(["init", "TODO.md"])).stderr, /plock/);
});

test("init --global covers the projects below a directory, and never replaces a configuration", async () => {
  const { base, root, run } = await workspace();
  const env = { HOME: base };
  await writeFile(path.join(root, "STATUS.md"), "");
  await run(["add", "one"], env);
  await assert.rejects(run(["init", "--global"], env), /Say where your projects are/);
  await assert.rejects(run(["init", "--global", "nowhere"], env), /does not exist/);
  assert.match((await run(["init", "--global", root], env)).stdout, /Created .*pstatus\.conf/);
  assert.deepEqual(JSON.parse(await readFile(path.join(base, "pstatus.conf"), "utf8")).scan, ["~/my app"]);
  assert.match((await run(["all"], env)).stdout, /my app {2}.*\n.*A1 .*TODO +one/);
  const other = path.join(base, "other");
  await mkdir(other);
  await run(["init", "--global", root, other], { HOME: other });
  assert.deepEqual(JSON.parse(await readFile(path.join(other, "pstatus.conf"), "utf8")).scan, [root, "~"]);
  await assert.rejects(run(["init", "--global", root], env), /already exists, so nothing was changed/);
});

test("init --agents adds the skill and a part of AGENTS.md, and only updates that part later", async () => {
  const { root, run } = await workspace();
  await mkdir(path.join(root, ".git"));
  await mkdir(path.join(root, "deep"));
  await writeFile(path.join(root, "TODO.md"), "---\n2026-01-01: TODO: one\n");
  const skill = await readFile(path.resolve(import.meta.dirname, "../skills/pstatus/SKILL.md"), "utf8");
  const deep = (args) => exec(process.execPath, [cli, ...args], { cwd: path.join(root, "deep"), env: cleanEnv({ PSTATUS_CONFIG: "", HOME: "/nonexistent" }) });

  const first = await deep(["init", "--agents"]);
  assert.match(first.stdout, /Created \.\.\/\.claude\/skills\/pstatus\/SKILL\.md[^]*Created \.\.\/AGENTS\.md/);
  assert.equal(await readFile(path.join(root, ".claude/skills/pstatus/SKILL.md"), "utf8"), skill);
  assert.match(skill, /^---\nname: pstatus\ndescription: .+\n---\n/);
  const agents = await readFile(path.join(root, "AGENTS.md"), "utf8");
  assert.match(agents, /in TODO\.md\. When you work on them[^]*pstatus next claim --json[^]*<!-- \/pstatus -->\n$/);
  assert.match((await run(["init", "--agents"])).stdout, /SKILL\.md is up to date\.\nAGENTS\.md is up to date\./);

  await writeFile(path.join(root, "AGENTS.md"), `# Ours\n\nKeep this.\n\n${agents.replace("next claim", "old text")}\nAnd this.\n`);
  await run(["init", "--agents"]);
  const updated = await readFile(path.join(root, "AGENTS.md"), "utf8");
  assert.match(updated, /^# Ours\n\nKeep this\.\n\n# Instructions for agents\n\n<!-- pstatus[^]*next claim[^]*<!-- \/pstatus -->\n\nAnd this\.\n$/);
  assert.equal(updated.match(/<!-- pstatus/g).length, 1);

  await writeFile(path.join(root, ".claude/skills/pstatus/SKILL.md"), `${skill}\nOur own rule.\n`);
  await writeFile(path.join(root, "CLAUDE.md"), "# Notes\n");
  const later = await run(["init", "--agents"]);
  assert.match(later.stderr, /SKILL\.md differs from the skill in this version of pstatus, so it was left as it is/);
  assert.match(later.stderr, /Claude Code reads CLAUDE\.md here, not AGENTS\.md\. To give it these instructions too, add a line with @AGENTS\.md/);
  assert.match(await readFile(path.join(root, ".claude/skills/pstatus/SKILL.md"), "utf8"), /Our own rule/);
  await writeFile(path.join(root, "CLAUDE.md"), "# Notes\n@AGENTS.md\n");
  assert.doesNotMatch((await run(["init", "--agents"])).stderr, /CLAUDE/);
  await assert.rejects(run(["init", "--agents", "x"]), /takes no other arguments/);
});
