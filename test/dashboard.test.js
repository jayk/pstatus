import "./env.js";
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { dashboardHtml } from "../src/web/dashboard.js";

const scripts = (html) => [...html.matchAll(/<script>([^]*?)<\/script>/g)].map((match) => match[1]);

test("the scripts in both kinds of dashboard are valid, and only the editable one can edit", async () => {
  const readOnly = await dashboardHtml(null, {});
  const editable = await dashboardHtml(null, {}, { editable: true });
  assert.equal(scripts(readOnly).length, 3);
  assert.equal(scripts(editable).length, 4);
  // DTL comes first, so the advanced query can use it.
  assert.match(scripts(readOnly)[0], /DTL/);
  for (const script of [...scripts(readOnly), ...scripts(editable)]) new vm.Script(script);
  for (const html of [readOnly, editable]) assert.match(html, /<a href="https:\/\/ionzero\.com"[^>]*>pstatus, brought to you by Jay Kuri @ ionzero\.com<\/a>/);
  assert.doesNotMatch(readOnly, /function createItemEditor/);
  assert.doesNotMatch(editable, /\{\{[A-Z_]+\}\}|__PSTATUS_[A-Z_]+__/);
});

test("a page to share can leave out DTL and the advanced query", async () => {
  const simple = await dashboardHtml(null, {}, { advanced: false });
  const full = await dashboardHtml(null, {});
  assert.equal(scripts(simple).length, 2);
  assert.doesNotMatch(simple, /id="advanced"|> Advanced query|getdtl\.org|DTL=r|<!-- \/?advanced/);
  assert.match(full, /id="advanced"/);
  assert.doesNotMatch(full, /<!-- \/?advanced/);
  assert.ok(simple.length < full.length - 200000);
  for (const script of scripts(simple)) new vm.Script(script);
});

test("the shared functions work on their own, as they do in the browser", async () => {
  const [, , editor] = scripts(await dashboardHtml(null, {}, { editable: true }));
  const context = vm.createContext({});
  vm.runInContext(editor, context);
  const result = vm.runInContext(`JSON.stringify([
    splitMetadata("a localhost:80 x:1"),
    composeBody(parseBody("n\\n\\n- [ ] e", "dated"), "dated"),
    bodyProblem("---") !== ""
  ])`, context);
  assert.deepEqual(JSON.parse(result), [{ title: "a localhost:80", tokens: ["x:1"] }, "n\n\n- [ ] e", true]);
});

test("hint labels have one letter when that is enough for all, and otherwise two", async () => {
  const context = vm.createContext({});
  vm.runInContext(scripts(await dashboardHtml(null, {}))[1], context);
  for (const count of [0, 1, 26, 27, 51, 52, 200, 676, 900]) {
    const labels = JSON.parse(vm.runInContext(`JSON.stringify(hintLabels(${count}))`, context));
    assert.equal(labels.length, Math.min(count, 676));
    assert.equal(new Set(labels).size, labels.length);
    assert.ok(labels.every((label) => label.length === (count <= 26 ? 1 : 2)));
  }
});
