/**
 * The command line: pstatus [query] [action [args]] [options]. This only reads the words. What they
 * mean is decided by the scope, the selection and the action.
 */
import { actionNamed } from "../actions/index.js";

const SCOPE_WORDS = new Set(["all", "here", "below"]);
export const QUERY_WORDS = new Set([...SCOPE_WORDS, "next"]);

// Options that take a value, and the name they are stored under.
const VALUE_OPTIONS = {
  "-c": "configFile", "-F": "statusFile", "--file": "statusFile", "--project": "project", "-q": "term",
  "--where": "where", "--query": "query", "--as": "as", "--max": "max"
};
const FLAG_OPTIONS = {
  "--done": "done", "--json": "json", "--dry-run": "dryRun", "--force": "force", "-S": "quiet", "--quiet": "quiet",
  "-h": "help", "--help": "help", "--version": "version", "-v": "verbose", "-vv": "veryVerbose"
};
const EXAMPLES = {
  "-c": "-c pstatus.conf", "-F": "-F STATUS.md", "--file": "--file STATUS.md", "--project": "--project web",
  "-q": "-q done", "--where": "--where '$item.status == \"WIP\"'", "--query": "--query 'length($.items)'",
  "--as": "--as worker-2", "--max": "--max 5"
};

function parseMax(value) {
  if (!/^[1-9]\d*$/.test(value)) throw new Error(`--max requires a whole number above 0, not "${value}".`);
  return Number(value);
}

function emptyRequest() {
  return {
    query: { scope: null, project: null, statusFile: null, words: [], terms: [], where: null, query: null, next: false, done: false },
    action: null,
    args: [],
    options: { configFile: null, json: false, dryRun: false, force: false, as: null, max: null, quiet: false, help: false, version: false, verbosity: 0 }
  };
}

function setScope(query, scope, word) {
  if (query.scope) throw new Error(`${query.scopeWord} cannot be combined with ${word}: each says which items to use.`);
  query.scope = scope;
  query.scopeWord = word;
}

/** Take one option, and its value. Returns how many words it used, or 0 if this is not an option. */
function takeOption(request, argv, index) {
  const arg = argv[index];
  const { query, options } = request;
  if (arg in FLAG_OPTIONS) {
    const name = FLAG_OPTIONS[arg];
    if (name === "done") query.done = true;
    else if (name === "verbose") options.verbosity = Math.max(options.verbosity, 1);
    else if (name === "veryVerbose") options.verbosity = 2;
    else options[name] = true;
    return 1;
  }
  if (!(arg in VALUE_OPTIONS)) return 0;
  const value = argv[index + 1];
  if (value === undefined || value === "") throw new Error(`${arg} requires a value, for example: pstatus ${EXAMPLES[arg]}`);
  const name = VALUE_OPTIONS[arg];
  if (name === "term") query.terms.push(value);
  else if (name === "project") {
    setScope(query, "project", arg);
    query.project = value;
  } else if (name === "statusFile") {
    setScope(query, "file", arg);
    query.statusFile = value;
  }
  else if (name === "where" || name === "query") query[name] = value;
  else options[name] = name === "max" ? parseMax(value) : value;
  return 2;
}

/** Read the command line into a request: the query, the action and its args, and the options. */
export function parseArgs(argv) {
  const request = emptyRequest();
  const { query } = request;
  let index = 0;
  for (; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--") {
      query.words.push(...argv.slice(index + 1));
      index = argv.length;
      break;
    }
    const used = takeOption(request, argv, index);
    if (used) {
      index += used - 1;
      continue;
    }
    const word = arg.toLowerCase();
    if (SCOPE_WORDS.has(word)) setScope(query, word, arg);
    else if (word === "next") query.next = true;
    else if (actionNamed(word)) {
      request.action = word;
      break;
    } else if (arg.startsWith("-") && arg.length > 1) {
      throw new Error(`Unknown option ${arg}. Run pstatus help to see the options, or search for it with: pstatus -q ${arg}`);
    } else query.words.push(arg);
  }
  if (!request.action) return request;

  // After an action that takes text, every word is text. After any other, options may still come.
  const action = actionNamed(request.action);
  // Help for the action, also after one whose words are text.
  if (["-h", "--help"].includes(argv[index + 1]) && argv.length === index + 2) {
    request.options.help = true;
    return request;
  }
  for (index += 1; index < argv.length; index += 1) {
    if (action.text) {
      request.args.push(...argv.slice(argv[index] === "--" ? index + 1 : index));
      break;
    }
    const used = argv[index] === "--" ? 0 : takeOption(request, argv, index);
    if (used) index += used - 1;
    else request.args.push(argv[index]);
  }
  return request;
}
