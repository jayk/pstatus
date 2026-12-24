/**
 * config: print every built-in setting, to start a configuration from, or show the configuration in use.
 */
import path from "node:path";
import { BUILT_IN_CONFIG, loadConfig } from "../core/config.js";
import { snapshotPath } from "../core/snapshot.js";
import { configuredFiles } from "../query/scope.js";

const SOURCES = {
  "command-line": "command line (-c)",
  environment: "PSTATUS_CONFIG environment variable",
  home: "$HOME/pstatus.conf",
  "current-directory": "pstatus.conf in the current directory",
  "built-in": "built-in defaults",
  "status-file": "one status file (-F or PSTATUS_STATUS_FILE)"
};

function describe(config) {
  const origin = config.statusFile ? `-F ${config.statusFile}` : config.scanRoots.length ? `searching ${config.scanRoots.join(", ")}` : "the files setting";
  const files = configuredFiles(config);
  return [
    "Current resolved pstatus configuration",
    `Selected from: ${SOURCES[config.configSource] ?? config.configSource}`,
    `Config file: ${config.configPath ?? "none"}`,
    `Status files come from: ${origin}`,
    `Snapshot: ${config.inMemory ? "made each time from the file, not saved" : snapshotPath(config)}`,
    `Dashboard: ${config.dashboard ?? "not configured"}`,
    "Status files:",
    ...(files.length ? files.map((file) => `  ${file.letter} ${file.path} ${file.project}${file.label ? `:${file.label}` : ""}`) : ["  (none found)"])
  ];
}

export default [{
  name: "config", takes: "none", args: true,
  usage: "config [--print-default | --show]", summary: "Show the configuration in use, or --print-default every built-in setting",
  async run({ args, options }) {
    const [mode = "--show", ...rest] = args;
    if (rest.length || !["--print-default", "--show"].includes(mode)) throw new Error("config takes --print-default or --show.");
    if (mode === "--print-default") return { kind: "lines", lines: [JSON.stringify(BUILT_IN_CONFIG, null, 2)] };
    const config = await loadConfig({ cwd: options.cwd, configFile: options.configFile && path.resolve(options.cwd, options.configFile) });
    return { kind: "lines", lines: describe(config) };
  }
}];
