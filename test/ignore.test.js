import { cleanEnv } from "./env.js";
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { loadConfig } from "../src/core/config.js";
import { createIgnore } from "../src/core/ignore.js";

const exec = promisify(execFile);
const cli = path.resolve(import.meta.dirname, "../bin/pstatus.js");

async function workspace(directories) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "pstatus-ignore-")));
  for (const directory of directories) {
    await mkdir(path.join(root, directory), { recursive: true });
    await writeFile(path.join(root, directory, "TODO.md"), `---\n2026-12-12: TODO: in ${directory}.\n`);
  }
  const run = async (args, { cwd = ".", env = {} } = {}) => {
    const environment = cleanEnv({ PSTATUS_CONFIG: "", PSTATUS_FILES: "", PSTATUS_IGNORE: "", HOME: "/nonexistent", XDG_DATA_HOME: path.join(root, ".data"), ...env });
    return exec(process.execPath, [cli, ...args], { cwd: path.join(root, cwd), env: environment });
  };
  const found = async (options, args = ["below"]) => [...(await run(args, options)).stdout.matchAll(/in (\S+)\./g)].map((match) => match[1]);
  return { root, run, found };
}

test("patterns match names, partial paths, full paths and globs", () => {
  const matches = (pattern, target) => createIgnore([pattern], { home: "/home/me" }).matches(target);
  assert.ok(matches("vendor", "/a/vendor"));
  assert.ok(matches("vendor/", "/a/vendor"));
  assert.ok(!matches("vendor", "/a/my-vendor"));
  assert.ok(!matches("vendor", "/a/vendors"));
  assert.ok(matches("old-*", "/a/old-site"));
  assert.ok(!matches("*.d", "/a/xd"));
  assert.ok(matches("v?", "/a/v1"));
  assert.ok(matches("apps/legacy", "/x/apps/legacy"));
  assert.ok(!matches("apps/legacy", "/x/apps/b/legacy"));
  assert.ok(matches("apps/**/legacy", "/x/apps/b/c/legacy"));
  assert.ok(matches("apps/**/legacy", "/x/apps/legacy"));
  assert.ok(matches("~/archive", "/home/me/archive"));
  assert.ok(!matches("/srv/data", "/x/srv/data"));
  assert.ok(matches("a(b)+[c]", "/a/a(b)+[c]"));
});

test("the last matching pattern wins", () => {
  const ignore = createIgnore(["lib*", "!libs", "x"]);
  assert.ok(ignore.matches("/a/lib"));
  assert.ok(!ignore.matches("/a/libs"));
  assert.ok(ignore.covers("/a/x/deep/er"));
});

test("below skips node_modules and hidden directories, and adds patterns from the environment and configuration", async () => {
  const { root, found } = await workspace(["app", "vendor", "old-a", "node_modules/pkg", ".hidden", "app/node_modules/pkg"]);
  assert.deepEqual(await found(), ["app", "old-a", "vendor"]);
  assert.deepEqual(await found({ env: { PSTATUS_IGNORE: " vendor ; old-* ;" } }), ["app"]);
  assert.deepEqual(await found({ env: { PSTATUS_IGNORE: "!.hidden;!node_modules;app" } }), [".hidden", "node_modules/pkg", "old-a", "vendor"]);

  const config = { files: { A: ["vendor/TODO.md"] }, output: "out", ignore: ["node_modules", "vendor", "old-*"] };
  await writeFile(path.join(root, "pstatus.conf"), JSON.stringify(config));
  assert.deepEqual(await found(), ["app"]);
  assert.deepEqual(await found({ env: { PSTATUS_IGNORE: "!vendor" } }), ["vendor", "app"]);
  // The configuration's list replaces the built-in one.
  await writeFile(path.join(root, "other.conf"), JSON.stringify({ ...config, ignore: ["vendor", "old-*"] }));
  assert.deepEqual(await found({}, ["-c", "other.conf", "below"]), ["app", "app/node_modules/pkg", "node_modules/pkg"]);
  assert.deepEqual(await found({ cwd: "app", env: { PSTATUS_CONFIG: path.join(root, "pstatus.conf") } }), ["app"]);
  assert.deepEqual(await found({ cwd: "old-a" }, ["-c", "../pstatus.conf", "below"]), ["old-a"]);
  // Files named in the configuration are read even when a pattern matches them.
  assert.match((await loadConfig({ cwd: root, environment: {} })).files[0].paths[0], /vendor/);
  assert.deepEqual(await found({}, ["all"]), ["vendor"]);
});

test("inside an ignored directory, cd is silent and commands use the list above", async () => {
  const { root, run, found } = await workspace([".", "node_modules/pkg"]);
  const cwd = "node_modules/pkg";
  const before = await readFile(path.join(root, cwd, "TODO.md"), "utf8");
  assert.equal((await run(["notify"], { cwd })).stdout, "");
  assert.deepEqual(await found({ cwd }, []), ["."]);
  await run(["add", "mine"], { cwd });
  await run(["A2", "done"], { cwd });
  assert.match(await readFile(path.join(root, "TODO.md"), "utf8"), /DONE: mine/);
  assert.equal(await readFile(path.join(root, cwd, "TODO.md"), "utf8"), before);
});

test("hidden directories still work when you are in them", async () => {
  const { run, found } = await workspace([".config/app"]);
  assert.deepEqual(await found({ cwd: ".config/app" }, []), [".config/app"]);
  assert.match((await run(["notify"], { cwd: ".config/app" })).stdout, /in \.config/);
});

test("a broken ignore setting is a config error for local commands", async () => {
  const { root, run } = await workspace(["."]);
  await writeFile(path.join(root, "pstatus.conf"), JSON.stringify({ files: { A: ["TODO.md"] }, output: "out", ignore: "vendor" }));
  await assert.rejects(run([]), /ignore must be an array/);
  await assert.rejects(run(["notify"]), /ignore must be an array/);
  await assert.rejects(run(["all"]), /ignore must be an array/);
});
