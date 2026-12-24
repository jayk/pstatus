/**
 * Finding and reading the configuration file: -c, then -F, then PSTATUS_CONFIG, then ~/pstatus.conf,
 * then pstatus.conf here, then the built-in settings.
 */
import os from "node:os";
import path from "node:path";
import { readFile, stat } from "node:fs/promises";
import { DEFAULT_IGNORE } from "./ignore.js";
import { DEFAULT_FILE_NAMES, readProjectName } from "./find.js";
import { reportConfig } from "./diagnostics.js";

export const CONFIG_ENV = "PSTATUS_CONFIG";
// One status file instead of a configuration, as with -F.
export const STATUS_FILE_ENV = "PSTATUS_STATUS_FILE";
export const DEFAULT_CONFIG = "pstatus.conf";
export const HOME_CONFIG = "pstatus.conf";
export const DEFAULT_DATA_FILE = "pstatus-data.json";

/** Used when there is no configuration file. `pstatus config --print-default` prints exactly this. */
export const BUILT_IN_CONFIG = {
  scan: ["$cwd"],
  file_names: DEFAULT_FILE_NAMES,
  ignore: DEFAULT_IGNORE,
  output: "$data",
  data_file: DEFAULT_DATA_FILE,
  dashboard: "$data/dashboard.html",
  page_title: "PStatus",
  source_path_depth: 2
};

export function parseStrings(raw, name) {
  const value = raw[name];
  if (value === undefined) return null;
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || !item.trim())) {
    throw new Error(`Configuration ${name} must be an array of non-empty strings.`);
  }
  return value.map((item) => item.trim());
}

export function parseFileNames(raw) {
  const names = parseStrings(raw, "file_names");
  if (names && !names.length) throw new Error("Configuration file_names must not be empty.");
  return names;
}

/**
 * Read the configuration. PSTATUS_STATUS_FILE, which -F sets, stands in for a configuration with that one
 * status file and the built-in settings. Only -c goes before it.
 */
export async function readRawConfig({ cwd, environment, configFile }) {
  if (environment[STATUS_FILE_ENV] && !configFile) {
    const statusFile = path.resolve(cwd, environment[STATUS_FILE_ENV]);
    reportConfig("status-file", statusFile);
    const name = await readProjectName([statusFile]) ?? (path.basename(path.dirname(statusFile)) || statusFile);
    return { raw: { files: { [name]: [statusFile] } }, configPath: null, configSource: "status-file", statusFile };
  }
  const found = await resolveConfigPath({ cwd, environment, configFile });
  if (!found) {
    reportConfig("built-in");
    return { raw: BUILT_IN_CONFIG, configPath: null, configSource: "built-in" };
  }
  reportConfig(found.configSource, found.configPath);
  let text;
  try {
    text = await readFile(found.configPath, "utf8");
  } catch (error) {
    throw new Error(`Cannot read configuration file ${found.configPath}: ${error.message}`);
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new Error(`Invalid configuration ${found.configPath}: ${error.message}`);
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`Invalid configuration ${found.configPath}: It must be a JSON object.`);
  }
  return { raw, ...found };
}

async function resolveConfigPath({ cwd, environment, configFile }) {
  if (configFile) return explicitConfig(path.resolve(cwd, configFile), "command-line");
  if (environment[CONFIG_ENV]) return explicitConfig(path.resolve(cwd, environment[CONFIG_ENV]), "environment");

  const home = environment.HOME || environment.USERPROFILE || os.homedir();
  for (const [configPath, configSource] of [
    [path.join(home, HOME_CONFIG), "home"],
    [path.resolve(cwd, DEFAULT_CONFIG), "current-directory"]
  ]) {
    const result = await discoveredConfig(configPath, configSource);
    if (result) return result;
  }
  return null;
}

async function explicitConfig(configPath, configSource) {
  try {
    await stat(configPath);
    return { configPath, configSource };
  } catch (error) {
    if (error.code === "ENOENT") throw new Error(`Configuration file not found: ${configPath}.`);
    throw new Error(`Cannot access configuration file ${configPath}: ${error.message}`);
  }
}

async function discoveredConfig(configPath, configSource) {
  try {
    await stat(configPath);
    return { configPath, configSource };
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw new Error(`Cannot access configuration file ${configPath}: ${error.message}`);
  }
}
