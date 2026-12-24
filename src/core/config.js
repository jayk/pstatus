/**
 * The configuration as pstatus uses it: every project with its status files, where the snapshot goes,
 * and the settings. Without a configuration file, a search of the project you are in.
 */
import path from "node:path";
import { readFile, realpath, stat } from "node:fs/promises";
import { ignoreFor } from "./ignore.js";
import { findProject, findProjectsBelow, readProjectName, statusFileNames } from "./find.js";
import { dataFolderName, dataHome, resolvePath, usesToken } from "./paths.js";
import { reportDetail } from "./diagnostics.js";
import { DEFAULT_DATA_FILE, parseFileNames, parseStrings, readRawConfig } from "./config-file.js";

export { BUILT_IN_CONFIG, CONFIG_ENV, DEFAULT_CONFIG, DEFAULT_DATA_FILE, HOME_CONFIG, STATUS_FILE_ENV } from "./config-file.js";

function sanitizePath(filePath, depth) {
  const parts = path.normalize(filePath).split(/[\\/]+/).filter(Boolean);
  const keep = Math.max(1, depth + 1);
  return parts.slice(-keep).join("/");
}

function parseSourcePathDepth(value) {
  if (value === undefined) return 2;
  if (!Number.isInteger(value) || value < 0) {
    throw new Error("Configuration source_path_depth must be a non-negative integer.");
  }
  return value;
}

function normalizeFileEntry(entry, resolve, sourcePathDepth) {
  if (typeof entry === "string" && entry.length > 0) {
    const pathValue = resolve(entry);
    return {
      path: pathValue,
      displayPath: sanitizePath(pathValue, sourcePathDepth),
      label: null
    };
  }

  if (entry && typeof entry === "object" && !Array.isArray(entry)) {
    if (typeof entry.file !== "string" || entry.file.length === 0) {
      throw new Error("Configuration file objects must contain a non-empty file value.");
    }
    if (entry.label !== undefined && (typeof entry.label !== "string" || entry.label.length === 0)) {
      throw new Error("Configuration file object labels must be non-empty strings when present.");
    }

    const pathValue = resolve(entry.file);
    return {
      path: pathValue,
      displayPath: sanitizePath(pathValue, sourcePathDepth),
      label: entry.label ?? null
    };
  }

  throw new Error("Configuration file entries must be strings or objects with label and file.");
}


/** Load only what finding local status files needs: the file names and the ignore rules. */
export async function loadLookup({ cwd = process.cwd(), environment = process.env, configFile = null, warn = console.error } = {}) {
  const { raw, configPath } = await readRawConfig({ cwd, environment, configFile });
  const names = configPath ? parseFileNames(raw) : null;
  const ignore = parseStrings(raw, "ignore");
  return { names: statusFileNames(environment, names), ignore: ignoreFor(ignore, environment) };
}

function projectFrom(label, entries) {
  return {
    label,
    paths: entries.map((item) => item.path),
    displayPaths: entries.map((item) => item.displayPath),
    entries
  };
}

async function explicitProjects(files, resolve, sourcePathDepth) {
  const projects = [];
  for (const [label, file] of Object.entries(files)) {
    if (label.length === 0) throw new Error("Configuration file labels must be non-empty strings.");
    if (!Array.isArray(file) || file.length === 0) throw new Error("Configuration file entries must be non-empty arrays of paths.");
    const entries = [];
    for (const item of file) {
      const entry = normalizeFileEntry(item, resolve, sourcePathDepth);
      // A file in the current directory is there in some directories and not in others.
      const value = typeof item === "string" ? item : item.file;
      if (usesToken(value, "$cwd") && !(await stat(entry.path).catch(() => null))) continue;
      entries.push(entry);
    }
    if (entries.length) projects.push(projectFrom(label, entries));
  }
  return projects;
}

function describeDirectory(directory, root) {
  return path.relative(root, directory).split(path.sep).join("/") || path.basename(root) || root;
}

/**
 * Turn the status files below the scan directories into projects, leaving out files that are already listed.
 * A directory has one status file: the first that exists in the order of the file names.
 */
async function scannedProjects(roots, listed, { names, ignore, sourcePathDepth }) {
  const real = (file) => realpath(file).catch(() => file);
  const seen = new Set(await Promise.all(listed.flatMap((project) => project.paths).map(real)));
  const found = [];
  for (const root of roots) {
    if (!(await stat(root).catch(() => null))?.isDirectory()) throw new Error(`Configuration scan directory not found: ${root}`);
    const below = await findProjectsBelow(root, { names, ignore });

    for (const { directory, files: [file, ...others] } of below) {
      for (const other of others) reportDetail(`Ignoring ${other} because ${path.basename(file)} is used in that directory.`);
      const id = await real(file);
      if (seen.has(id)) continue;
      seen.add(id);
      const entry = { path: file, displayPath: sanitizePath(file, sourcePathDepth), label: null };
      found.push({ directory, root, entries: [entry], heading: await readProjectName([file]) });
    }
  }

  // Prefer the heading, then the path below the scan directory, then the full path, whichever is unique first.
  const taken = new Set(listed.map((project) => project.label));
  const count = (value) => found.filter((item) => item.heading === value).length;
  return found.map(({ directory, root, entries, heading }) => {
    const candidates = [heading && count(heading) === 1 ? heading : null, describeDirectory(directory, root), directory];
    const label = candidates.find((value) => value && !taken.has(value)) ?? entries[0].path;
    taken.add(label);
    return projectFrom(label, entries);
  });
}

/**
 * Resolve and validate the configuration without depending on the shell cwd for its values, except through `$cwd`.
 * Inside a project, the built-in configuration starts at that project's directory.
 * `discover: false` skips the scan.
 */
export async function loadConfig({ cwd: lookupDirectory = process.cwd(), environment = process.env, configFile = null, discover = true } = {}) {
  const { raw, configPath, configSource, statusFile = null } = await readRawConfig({ cwd: lookupDirectory, environment, configFile });
  const names = statusFileNames(environment, configPath ? parseFileNames(raw) : null);
  const ignore = ignoreFor(parseStrings(raw, "ignore"), environment);
  if (raw.scan !== undefined && raw.files !== undefined) {
    throw new Error(`${configPath} has both scan and files. Use scan to search directories, or files to list the status files, but not both.`);
  }
  const onlyCwd = Array.isArray(raw.scan) && raw.scan.length === 1 && raw.scan[0] === "$cwd";
  const cwd = (onlyCwd ? (await findProject(lookupDirectory, { names, ignore }))?.directory : null) ?? lookupDirectory;

  const scan = parseStrings(raw, "scan") ?? [];
  if (raw.files !== undefined && (!raw.files || typeof raw.files !== "object" || Array.isArray(raw.files))) {
    throw new Error("Configuration files must be an object mapping labels to arrays of paths.");
  }
  const files = raw.files ?? {};
  if (Object.keys(files).length === 0 && scan.length === 0) {
    throw new Error("Configuration requires a non-empty files object mapping labels to arrays of paths, or a scan array of directories.");
  }
  if (raw.user !== undefined && (typeof raw.user !== "string" || !raw.user.trim())) throw new Error("Configuration user must be a name.");
  if (raw.fail_edit_on_claimed !== undefined && typeof raw.fail_edit_on_claimed !== "boolean") throw new Error("Configuration fail_edit_on_claimed must be true or false.");
  if (raw.static_advanced !== undefined && typeof raw.static_advanced !== "boolean") throw new Error("Configuration static_advanced must be true or false.");
  if (raw.output !== undefined && (typeof raw.output !== "string" || raw.output.length === 0)) {
    throw new Error("Configuration output must be a directory path.");
  }

  const base = configPath ? path.dirname(configPath) : cwd;
  const followsCwd = JSON.stringify([scan, files]).includes('"$cwd');
  // One status file keeps its own snapshot wherever it is used from, so its names stay the same.
  const identity = statusFile ? `status-file\n${statusFile}` : [configPath, followsCwd || !configPath ? cwd : null].filter(Boolean).join("\n");
  const data = path.join(dataHome({ environment }), dataFolderName(statusFile ? path.dirname(statusFile) : followsCwd ? cwd : base, identity));
  const resolve = (value) => resolvePath(value, { base, cwd, data });

  const sourcePathDepth = parseSourcePathDepth(raw.source_path_depth);
  const scanRoots = [...new Set(scan.map(resolve))];
  const listed = await explicitProjects(files, resolve, sourcePathDepth);
  const scanned = discover ? await scannedProjects(scanRoots, listed, { names, ignore, sourcePathDepth }) : [];
  const output = resolve(raw.output ?? "$data");

  return {
    configPath,
    configSource,
    statusFile,
    configDisplayPath: configPath ? sanitizePath(configPath, sourcePathDepth) : null,
    // The files can differ from one run to the next, so a saved snapshot cannot be trusted.
    live: scan.length > 0 || followsCwd || Boolean(statusFile),
    // One status file is read every time, so no snapshot is saved for it.
    inMemory: Boolean(statusFile),
    scanRoots,
    scansOnlyCwd: onlyCwd,
    files: scan.length ? scanned : listed,
    output,
    history: raw.history ? resolve(raw.history) : null,
    dashboard: raw.dashboard ? (/^https?:\/\//i.test(raw.dashboard) ? raw.dashboard : resolve(raw.dashboard)) : null,
    customCss: raw.custom_css ? await readFile(resolve(raw.custom_css), "utf8") : "",
    pageTitle: raw.page_title || "PStatus",
    user: raw.user ?? null,
    failEditOnClaimed: raw.fail_edit_on_claimed === true,
    staticAdvanced: raw.static_advanced === true,
    sourcePathDepth,
    dataFileName: typeof raw.data_file === "string" && raw.data_file.length > 0 ? raw.data_file : DEFAULT_DATA_FILE
  };
}

/**
 * Search below a directory whatever the configuration covers. Files that it does cover keep their letters,
 * and the others continue after them, so one name never means two items.
 */
export async function loadRecursiveConfig({ cwd = process.cwd(), environment = process.env, configFile = null } = {}) {
  const config = await loadConfig({ cwd, environment, configFile });
  const lookup = await loadLookup({ cwd, environment, configFile });
  const found = (await findProjectsBelow(cwd, lookup)).map(({ files: [file] }) => file);
  const others = await scannedProjects([path.resolve(cwd)], config.files, { ...lookup, sourcePathDepth: config.sourcePathDepth });
  const identity = ["find-recursive", config.configPath, cwd].filter(Boolean).join("\n");
  return {
    ...config,
    files: [...config.files, ...others],
    shown: new Set(await Promise.all(found.map((file) => realpath(file).catch(() => file)))),
    // This list is only for finding the items again, so the snapshot of the configuration stays as it is.
    output: path.join(dataHome({ environment }), dataFolderName(cwd, identity)),
    dataFileName: "find-recursive.json",
    dashboard: null,
    history: null,
    isTemporary: true
  };
}

