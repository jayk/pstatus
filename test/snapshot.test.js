import "./env.js";
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { buildSnapshot, saveSnapshot } from "../src/core/snapshot.js";
import { loadFiles } from "../src/core/load.js";
import { dashboardHtml } from "../src/web/dashboard.js";

async function setup() {
  const root = await mkdtemp(path.join(os.tmpdir(), "pstatus-"));
  const status = path.join(root, "STATUS.md");
  const status2 = path.join(root, "STATUS-2.md");
  const customCss = path.join(root, "custom.css");
  const rootName = path.basename(root);
  await writeFile(status, "# Test\n---\n2026-08-20: TODO: Test <b>task</b>. ETA:1h\n\n<div>unsafe</div> body\n");
  await writeFile(status2, "# Test 2\n---\n2026-08-21: WIP: Second task. ETA:2h\n");
  await writeFile(customCss, ".page-header p { color: rgb(255, 0, 0); }");
  return {
    root,
    rootName,
    status,
    status2,
    config: {
      configPath: path.join(root, "pstatus.json"),
      configDisplayPath: `tmp/${rootName}/pstatus.json`,
      files: [
        {
          label: "Configured Label",
          paths: [status, status2],
          displayPaths: [`tmp/${rootName}/STATUS.md`, `tmp/${rootName}/STATUS-2.md`],
          entries: [
            { path: status, displayPath: `tmp/${rootName}/STATUS.md`, label: "primary" },
            { path: status2, displayPath: `tmp/${rootName}/STATUS-2.md`, label: null }
          ]
        },
        { label: "Missing", paths: [path.join(root, "missing.md")], displayPaths: [`tmp/${rootName}/missing.md`], entries: [{ path: path.join(root, "missing.md"), displayPath: `tmp/${rootName}/missing.md`, label: null }] }
      ],
      output: path.join(root, "output"),
      history: null,
      dashboard: path.join(root, "output", "dashboard.html"),
      customCss: ".page-header p { color: rgb(255, 0, 0); }",
      pageTitle: "Custom Title",
      sourcePathDepth: 2,
      dataFileName: "pstatus-data.json"
    }
  };
}

test("a file that cannot be read is a warning, and keeps its items from the last snapshot", async () => {
  const { config } = await setup();
  const loaded = await loadFiles(config);
  const snapshot = buildSnapshot(config, loaded);
  assert.match(snapshot.warnings.join("\n"), /missing\.md: does not exist/);
  assert.deepEqual(snapshot.projects.map((project) => project.name), ["Configured Label"]);
  const kept = { title: "Kept", status: "TODO", source: { letter: "C", line: 2 } };
  const previous = { ...snapshot, projects: [...snapshot.projects, { name: "Missing", statusFile: "m", statusFiles: ["m"], records: [kept] }] };
  const again = buildSnapshot(config, loaded, previous);
  assert.deepEqual(again.projects.map((project) => [project.name, project.records.length]), [["Configured Label", 2], ["Missing", 1]]);
});

test("writes snapshots and the dashboard, and nothing when they say the same", async () => {
  const { config, root, rootName } = await setup();
  const snapshot = buildSnapshot(config, await loadFiles(config));
  assert.equal(await saveSnapshot(config, snapshot), true);
  assert.equal(await saveSnapshot(config, { ...snapshot, generated: "later" }, snapshot), false);
  const saved = JSON.parse(await readFile(path.join(config.output, "pstatus-data.json"), "utf8"));
  assert.equal(saved.config, `tmp/${rootName}/pstatus.json`);
  assert.equal(saved.projects[0].name, "Configured Label");
  assert.equal(saved.projects[0].statusFile, `tmp/${rootName}/STATUS.md`);
  assert.deepEqual(saved.projects[0].statusFiles, config.files[0].displayPaths);
  assert.equal(saved.projects[0].records.length, 2);
  assert.equal(saved.projects[0].records[0].title, "Test task.");
  assert.equal(saved.projects[0].records[0].body, "unsafe body");
  assert.equal(saved.projects[0].records[0].label, "primary");
  assert.equal(saved.projects[0].records[1].title, "Second task.");
  assert.equal(saved.projects[0].records[1].label, undefined);
  assert.equal(saved.projects[0].records[0].source.file, `tmp/${rootName}/STATUS.md`);
  assert.equal(saved.projects[0].records[1].source.file, `tmp/${rootName}/STATUS-2.md`);
  assert.doesNotMatch(JSON.stringify(saved), new RegExp(root.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.doesNotMatch(JSON.stringify(saved), /<div>|<b>/);
  const dashboard = await readFile(config.dashboard, "utf8");
  assert.match(dashboard, /const dataFileName = "pstatus-data.json"/);
  assert.match(dashboard, /Custom Title/);
  assert.match(dashboard, /rgb\(255, 0, 0\)/);
});

test("static dashboard embeds data and escapes body HTML before rendering", async () => {
  const html = await dashboardHtml({ projects: [{ name: "Example", records: [{ title: "Task", status: "TODO", date: "2026-08-21", body: "<script>x</script>", metadata: {}, checklist: [{ text: "Ship it", done: true }], derived: { checklistTotal: 1, checklistCompleted: 1, checklistPercent: 100 }, source: { file: "/tmp/STATUS.md", line: 4 } }] }] }, { pageTitle: "PStatus Test", customCss: ":root { --page-bg: #000; }" });
  assert.match(html, /PSTATUS_EMBEDDED_DATA/);
  assert.match(html, /function markdown\(text\)/);
  assert.match(html, /No matching items/);
  assert.match(html, /max-width: 350px/);
  assert.match(html, /aria-label="Close details"/);
  assert.match(html, /--page-bg/);
  assert.match(html, /template-card/);
  assert.match(html, /cloneTemplate\("#template-detail"\)/);
  assert.doesNotMatch(html, /querySelector\("#detail"\)/);
  assert.match(html, /progress-wrap/);
  assert.match(html, /Checklist/);
  assert.match(html, /PStatus Test/);
  assert.match(html, /board-indicator-left/);
  assert.match(html, /board-indicator-right/);
  assert.match(html, /&#x2190;|←/);
  assert.match(html, /&#x2192;|→/);
  assert.match(html, /Hide empty projects/);
  assert.match(html, /id="hide-empty" type="checkbox" checked/);
  assert.match(html, /id="project-filter"/);
  assert.match(html, /id="project-summary"/);
  assert.match(html, /id="project-selector"/);
  assert.match(html, /Select all/);
  assert.match(html, /Select none/);
  assert.match(html, /pstatus:selected-projects/);
  assert.match(html, /localStorage\.setItem/);
  assert.match(html, /hide-empty-projects/);
  assert.match(html, /board-empty/);
  assert.match(html, /card-label/);
  assert.match(html, /detail-label/);
  assert.match(html, /id="refresh"/);
  assert.match(html, /id="last-updated"/);
  assert.match(html, /function refreshData/);
  assert.match(html, /get\("watch"\)/);
  assert.match(html, /watchInterval \* 1000/);
});
