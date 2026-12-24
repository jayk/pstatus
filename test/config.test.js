import "./env.js";
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { DEFAULT_CONFIG, DEFAULT_DATA_FILE, loadConfig } from "../src/core/config.js";

test("a command-line config file takes precedence over PSTATUS_CONFIG", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pstatus-config-"));
  const environmentConfig = path.join(root, "environment.json");
  const commandConfig = path.join(root, "command.json");
  const customCss = path.join(root, "custom.css");
  await writeFile(customCss, ":root { --accent: hotpink; }");
  await writeFile(environmentConfig, JSON.stringify({ files: { Environment: ["environment.md"] }, output: "environment-output" }));
  await writeFile(commandConfig, JSON.stringify({ files: { Command: [{ label: "cli label", file: "command.md" }] }, output: "command-output", custom_css: "custom.css", page_title: "My Status" }));
  const config = await loadConfig({ cwd: root, environment: { PSTATUS_CONFIG: environmentConfig }, configFile: commandConfig });
  assert.equal(config.configPath, commandConfig);
  assert.equal(config.configDisplayPath, `tmp/${path.basename(root)}/command.json`);
  assert.equal(config.sourcePathDepth, 2);
  assert.equal(config.dataFileName, DEFAULT_DATA_FILE);
  assert.deepEqual(config.files, [{ label: "Command", paths: [path.join(root, "command.md")], displayPaths: [`tmp/${path.basename(root)}/command.md`], entries: [{ path: path.join(root, "command.md"), displayPath: `tmp/${path.basename(root)}/command.md`, label: "cli label" }] }]);
  assert.equal(config.pageTitle, "My Status");
  assert.match(config.customCss, /hotpink/);
});

test("uses the current-directory config when no home config exists", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pstatus-config-"));
  const home = path.join(root, "home");
  await mkdir(home);
  const defaultConfig = path.join(root, DEFAULT_CONFIG);
  await writeFile(defaultConfig, JSON.stringify({ files: { Example: ["status.md"] }, output: "out", data_file: "custom-data.json" }));
  const config = await loadConfig({ cwd: root, environment: { HOME: home } });
  assert.equal(config.configPath, defaultConfig);
  assert.equal(config.configSource, "current-directory");
  assert.equal(config.dataFileName, "custom-data.json");
});

test("home config takes precedence over current-directory config", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pstatus-config-"));
  const home = path.join(root, "home");
  await mkdir(home);
  await writeFile(path.join(home, "pstatus.conf"), JSON.stringify({ files: { Home: ["home.md"] } }));
  await writeFile(path.join(root, DEFAULT_CONFIG), JSON.stringify({ files: { Current: ["current.md"] } }));
  const config = await loadConfig({ cwd: root, environment: { HOME: home } });
  assert.equal(config.configPath, path.join(home, "pstatus.conf"));
  assert.equal(config.configSource, "home");
  assert.equal(config.files[0].paths[0], path.join(home, "home.md"));
});

test("a discovered malformed home config does not fall through to current directory", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pstatus-config-"));
  const home = path.join(root, "home");
  await mkdir(home);
  await writeFile(path.join(home, "pstatus.conf"), "{");
  await writeFile(path.join(root, DEFAULT_CONFIG), JSON.stringify({ files: { Current: ["current.md"] } }));
  await assert.rejects(loadConfig({ cwd: root, environment: { HOME: home } }), /Invalid configuration .*pstatus\.conf/);
});

test("explicit config paths do not fall through to home or current-directory configs", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pstatus-config-"));
  const home = path.join(root, "home");
  await mkdir(home);
  await writeFile(path.join(home, "pstatus.conf"), JSON.stringify({ files: { Home: ["home.md"] } }));
  await writeFile(path.join(root, DEFAULT_CONFIG), JSON.stringify({ files: { Current: ["current.md"] } }));
  await assert.rejects(
    loadConfig({ cwd: root, environment: { HOME: home }, configFile: "missing.conf" }),
    /Configuration file not found/
  );
  await assert.rejects(
    loadConfig({ cwd: root, environment: { HOME: home, PSTATUS_CONFIG: "missing-env.conf" } }),
    /Configuration file not found/
  );
});

test("pstatus.json is not treated as a config file", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pstatus-config-"));
  const home = path.join(root, "home");
  await mkdir(home);
  await writeFile(path.join(root, "pstatus.json"), JSON.stringify({ files: { Legacy: ["legacy.md"] } }));
  const config = await loadConfig({ cwd: root, environment: { HOME: home } });
  assert.equal(config.configPath, null);
  assert.equal(config.configSource, "built-in");
  assert.equal(config.scansOnlyCwd, true);
});
