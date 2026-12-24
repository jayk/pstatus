import "./env.js";
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { loadConfig } from "../src/core/config.js";
import { buildSnapshot, FORMAT } from "../src/core/snapshot.js";
import { loadFiles } from "../src/core/load.js";

const schema = JSON.parse(await readFile(new URL("../schema/snapshot.schema.json", import.meta.url), "utf8"));
const annotations = new Set(["$schema", "$id", "$defs", "title", "description", "format"]);
const typeOf = (value) => value === null ? "null" : Array.isArray(value) ? "array" : Number.isInteger(value) ? "integer" : typeof value;

/** Check the parts of JSON Schema that this schema uses. Properties that it does not describe are errors here, although it allows them. */
function check(value, rule, at = "$") {
  if (rule.$ref) return check(value, schema.$defs[rule.$ref.split("/").at(-1)], at);
  const errors = [];
  const checks = {
    type: (types) => [types].flat().some((type) => type === typeOf(value) || (type === "number" && typeOf(value) === "integer")),
    const: (expected) => value === expected,
    enum: (options) => options.includes(value),
    pattern: (pattern) => new RegExp(pattern).test(value),
    minimum: (minimum) => value >= minimum,
    maximum: (maximum) => value <= maximum,
    minLength: (minimum) => value.length >= minimum,
    minItems: (minimum) => value.length >= minimum,
    anyOf: (rules) => rules.some((option) => !check(value, option, at).length),
    required: (names) => names.every((name) => name in value),
    items: (item) => { value.forEach((entry, index) => errors.push(...check(entry, item, `${at}[${index}]`))); return true; },
    properties: (properties) => {
      for (const [name, entry] of Object.entries(value)) errors.push(...(properties[name] ? check(entry, properties[name], `${at}.${name}`) : [`${at}.${name} is not described`]));
      return true;
    },
    additionalProperties: (other) => { for (const [name, entry] of Object.entries(value)) errors.push(...check(entry, other, `${at}.${name}`)); return true; }
  };
  for (const [keyword, expected] of Object.entries(rule)) {
    if (annotations.has(keyword)) continue;
    assert.ok(checks[keyword], `This test does not know ${keyword}`);
    if (!checks[keyword](expected)) errors.push(`${at} fails ${keyword}`);
  }
  return errors;
}

test("snapshots follow the published schema", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pstatus-schema-"));
  await writeFile(path.join(root, "A.md"), "# A\n- [ ] unread\n---\n2026-01-01 WIP: One ETA:1.5h type:x type:y id:X-1\n\nNotes\n\n- [x] a\n- [ ] BLOCKED b\n\n---\n2026-01-02 CHECKLIST: Group type:z\n- [ ] Two\n  - [x] sub\n- [x] Three\n\n---\n2026-99-99 TODO: bad\n");
  await writeFile(path.join(root, "pstatus.conf"), JSON.stringify({ files: { Alpha: [{ label: "main", file: "A.md" }, "missing.md"] }, output: "out" }));
  const config = await loadConfig({ cwd: root, environment: {} });
  const snapshot = buildSnapshot(config, await loadFiles(config));
  const saved = JSON.parse(JSON.stringify(snapshot));
  assert.deepEqual(check(saved, schema), []);
  assert.equal(schema.properties.format.const, FORMAT);
  assert.equal(saved.projects[0].records.length, 3);
  // The bad date, and the missing file.
  assert.equal(saved.warnings.length, 2);
  assert.notDeepEqual(check({ ...saved, projects: [{}] }, schema), []);
});
