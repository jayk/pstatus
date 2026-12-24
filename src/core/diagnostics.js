let verbosity = 0;
let quiet = false;
let configured = false;
const reportedConfigs = new Set();
const reportedDetails = new Set();

export function configureDiagnostics(options = {}) {
  configured = true;
  verbosity = options.verbosity ?? 0;
  quiet = options.quiet ?? false;
  reportedConfigs.clear();
  reportedDetails.clear();
}

export function reportConfig(source, file = null) {
  if (!configured) return;
  const key = `${source}:${file ?? ""}`;
  if (reportedConfigs.has(key)) return;
  reportedConfigs.add(key);

  if (verbosity > 0) {
    const where = file ? ` ${file}` : "";
    const mode = source === "built-in" ? " (scan current directory and subdirectories)" : "";
    console.error(`Configuration: ${source}${where}${mode}`);
  } else if (!quiet && source === "current-directory") {
    console.error(`Using current-directory configuration: ${file}`);
  }
}

export function reportFile(file, { unchanged = false } = {}) {
  if (configured && verbosity >= 2) console.error(`${unchanged ? "Unchanged" : "Reading"} status file: ${file}`);
}

/** Something that explains the result, for people who ask for it with -v. Said once. */
export function reportDetail(message) {
  if (!configured || verbosity < 1 || reportedDetails.has(message)) return;
  reportedDetails.add(message);
  console.error(message);
}

export function reportWarning(message, logger = console.error) {
  if (!quiet) logger(`Warning: ${message}`);
}
