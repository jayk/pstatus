import "./env.js";
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);
const repo = path.resolve(import.meta.dirname, "..");

function startCli(args) {
  const child = spawn("node", ["bin/pstatus.js", ...args], { cwd: repo, stdio: ["ignore", "pipe", "pipe"] });
  child.stdoutText = "";
  child.stderrText = "";
  child.stdout.on("data", (chunk) => { child.stdoutText += chunk; });
  child.stderr.on("data", (chunk) => { child.stderrText += chunk; });
  return child;
}

function matchCount(text, regex) {
  const flags = regex.flags.includes("g") ? regex.flags : `${regex.flags}g`;
  return [...text.matchAll(new RegExp(regex.source, flags))].length;
}

function waitForStderr(child, regex, count = 1) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${regex}. stderr: ${child.stderrText}`)), 5000);
    const check = () => {
      if (matchCount(child.stderrText, regex) >= count) {
        clearTimeout(timer);
        child.stderr.off("data", check);
        resolve(child.stderrText);
      }
    };
    child.stderr.on("data", check);
    child.once("exit", (code) => reject(new Error(`CLI exited with ${code}. stderr: ${child.stderrText}`)));
    check();
  });
}

async function stopCli(child) {
  if (child.exitCode !== null) return;
  child.kill("SIGTERM");
  await new Promise((resolve) => child.once("exit", resolve));
}

test("board --static with --project exports only that project", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pstatus-cli-"));
  const configPath = path.join(root, "pstatus.json");
  const outputFile = path.join(root, "single.html");
  await writeFile(path.join(root, "A.md"), "---\n2026-08-20: TODO: Task A.\n");
  await writeFile(path.join(root, "B.md"), "---\n2026-08-21: TODO: Task B.\n");
  await writeFile(configPath, JSON.stringify({ files: { Alpha: ["A.md"], Beta: ["B.md"] }, output: "out", page_title: "PStatus" }));
  const { stdout } = await exec("node", ["bin/pstatus.js", "-c", configPath, "--project", "Beta", "board", "--static", outputFile], { cwd: repo });
  assert.match(stdout, /Wrote .*single\.html/);
  const html = await readFile(outputFile, "utf8");
  assert.match(html, /"name":"Beta"/);
  assert.doesNotMatch(html, /"name":"Alpha"/);
  assert.match(html, /Task B/);
  assert.doesNotMatch(html, /Task A/);
  // A file to share has the simple search, unless it is asked for.
  assert.doesNotMatch(html, /id="advanced"/);
  await exec("node", ["bin/pstatus.js", "-c", configPath, "board", "--static", outputFile, "--advanced"], { cwd: repo });
  assert.match(await readFile(outputFile, "utf8"), /id="advanced"/);
});

test("board refuses args that do not fit together", async () => {
  for (const [args, message] of [[[], /board requires at least one argument/], [["--watch"], /--watch refreshes a served board/], [["--static", "x.html", "--edit"], /does not go with --edit/], [["--frob"], /board does not know "--frob"/]]) {
    await assert.rejects(exec("node", ["bin/pstatus.js", "board", ...args], { cwd: repo }), message);
  }
});

test("projects lists every status file with its names, once per project", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pstatus-cli-"));
  const projectA = path.join(root, "A.md"), projectB = path.join(root, "B.md");
  const configPath = path.join(root, "pstatus.json");
  await writeFile(projectA, "---\n2026-08-20: TODO: Task A.\n");
  await writeFile(projectB, "---\n2026-08-21: TODO: Task B.\n");
  await writeFile(configPath, JSON.stringify({ files: { Alpha: ["A.md", { label: "again", file: "A.md" }], "Beta Team": [{ label: "api", file: "B.md" }] }, output: "out" }));
  const { stdout } = await exec("node", ["bin/pstatus.js", "-c", configPath, "all", "projects"], { cwd: repo });
  assert.deepEqual(stdout.trim().split("\n"), [`${projectA}\tAlpha:0`, `${projectA}\tAlpha:1\tAlpha:again`, `${projectB}\tBeta Team\tBeta Team:0\tBeta Team:api`]);
});

test("a list keeps the order of the file, and shows the file's label", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pstatus-cli-"));
  const configPath = path.join(root, "pstatus.json");
  await writeFile(path.join(root, "A.md"), "---\n2026-08-20: TODO: Slower task. ETA:2h\n---\n2026-08-20: TODO: Faster task. ETA:30m\n---\n2026-08-20: TODO: No eta task.\n");
  await writeFile(configPath, JSON.stringify({ files: { Alpha: [{ label: "backend", file: "A.md" }] }, output: "out" }));
  const { stdout } = await exec("node", ["bin/pstatus.js", "-c", configPath, "all"], { cwd: repo });
  const lines = stdout.trim().split("\n").slice(1);
  assert.match(lines[0], /A1 .*backend: Slower task/);
  assert.match(lines[1], /A2 .*backend: Faster task/);
  assert.match(lines[2], /A3 .*backend: No eta task/);
});

test("board --serve reads the files at every request", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pstatus-cli-"));
  const projectA = path.join(root, "A.md");
  const configPath = path.join(root, "pstatus.json");
  await writeFile(projectA, "---\n2026-08-20: TODO: Served task.\n");
  await writeFile(configPath, JSON.stringify({ files: { Alpha: ["A.md"] }, output: "out" }));
  const child = startCli(["-c", configPath, "board", "--serve", "--port", "0", "--watch", "1"]);
  try {
    const stderr = await waitForStderr(child, /Board at (http:\/\/[^\s]+)/);
    const [, url] = /Board at (http:\/\/[^\s]+)/.exec(stderr);
    assert.match(url, /\?watch=1$/);
    const html = await fetch(url).then((response) => response.text());
    assert.match(html, /Cross-project status dashboard/);
    const data = () => fetch(new URL("/pstatus-data.json", url)).then((response) => response.json());
    assert.equal((await data()).projects[0].records[0].title, "Served task.");
    await writeFile(projectA, "---\n2026-08-20: TODO: Updated task.\n");
    assert.equal((await data()).projects[0].records[0].title, "Updated task.");
    assert.equal((await fetch(new URL("/api/items", url), { method: "POST" })).status, 404);
  } finally {
    await stopCli(child);
  }
});
