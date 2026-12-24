/**
 * The snapshot: every item of the configuration as JSON, in the format of schema/snapshot.schema.json.
 * Every command saves it, the boards show it, and names are checked against the one from before.
 */
import path from "node:path";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dashboardHtml } from "../web/dashboard.js";

// The version of schema/snapshot.schema.json. Snapshots in another format are not used.
export const FORMAT = 2;

export function snapshotPath(config) {
  return path.join(config.output, config.dataFileName);
}

/** The saved snapshot, or null when there is none that can be read. */
export async function readSnapshot(config) {
  if (config.inMemory) return null;
  try {
    const snapshot = JSON.parse(await readFile(snapshotPath(config), "utf8"));
    return snapshot?.format === FORMAT ? snapshot : null;
  } catch {
    return null;
  }
}

/** An item as the snapshot has it: its data, without where it is in the file. */
export function recordOf(item) {
  const { location, removed, ...record } = item;
  return record;
}

/**
 * The snapshot of these documents. The items of a file that could not be read come from `previous`,
 * so that one bad file does not empty the board. Its problem is in the warnings.
 */
export function buildSnapshot(config, { docs, warnings }, previous = null) {
  const failures = docs.filter((doc) => doc.error).map((doc) => `${doc.displayPath}: ${doc.error}`);
  const kept = (doc) => (previous?.projects ?? []).filter((project) => project.name === doc.project)
    .flatMap((project) => project.records).filter((record) => record.source.letter === doc.letter);
  const projects = [];
  for (const { label } of config.files) {
    const own = docs.filter((doc) => doc.project === label);
    const loaded = own.filter((doc) => !doc.error || kept(doc).length);
    if (!loaded.length) continue;
    projects.push({
      name: label,
      statusFile: loaded[0].displayPath,
      statusFiles: loaded.map((doc) => doc.displayPath),
      records: loaded.flatMap((doc) => doc.error ? kept(doc) : doc.items.map(recordOf))
    });
  }
  const files = docs.map((doc) => ({
    letter: doc.letter, file: doc.displayPath, key: doc.key, project: doc.project, label: doc.label,
    mtime: doc.info?.mtimeMs ?? null, size: doc.info?.size ?? null
  }));
  return {
    format: FORMAT, generated: new Date().toISOString(), config: config.configDisplayPath, files,
    projects, warnings: [...warnings, ...failures].sort()
  };
}

let writeCount = 0;

async function writeJson(file, value) {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}-${writeCount += 1}.tmp`;
  await writeFile(temp, `${JSON.stringify(value, null, 2)}\n`);
  await rename(temp, file);
}

/** What a snapshot says, apart from when it was made. */
function contentOf(snapshot) {
  const { generated, files, ...rest } = snapshot;
  return JSON.stringify([rest, files.map(({ mtime, ...file }) => file)]);
}

/**
 * Save the snapshot, unless it says the same as `previous`. A configured dashboard file and history
 * are written with it.
 */
export async function saveSnapshot(config, snapshot, previous = null) {
  if (config.inMemory || (previous && contentOf(previous) === contentOf(snapshot))) return false;
  await writeJson(snapshotPath(config), snapshot);
  if (config.dashboard && !/^https?:\/\//i.test(config.dashboard)) {
    await mkdir(path.dirname(config.dashboard), { recursive: true });
    await writeFile(config.dashboard, await dashboardHtml(null, config));
  }
  if (config.history) await writeJson(path.join(config.history, `${snapshot.generated.replace(/[:.]/g, "")}.json`), snapshot);
  return true;
}

/** Only the projects and items of these files, each with its project, letter and displayPath. */
export function scopedSnapshot(snapshot, files) {
  const keys = new Set(files.map((file) => `${file.project}\n${file.letter}`));
  const projects = snapshot.projects.map((project) => {
    const own = files.filter((file) => file.project === project.name);
    const records = project.records.filter((record) => keys.has(`${project.name}\n${record.source.letter}`));
    const statusFiles = project.statusFiles.filter((file) => own.some((item) => item.displayPath === file));
    return { ...project, statusFile: statusFiles[0], statusFiles, records };
  }).filter((project) => project.statusFiles.length);
  return { ...snapshot, projects };
}
