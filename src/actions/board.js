/**
 * board: the items of the scope in the browser. A file with everything in it (the default, or --static),
 * or a server that reads the files at every refresh (--serve), and that can change items (--edit).
 */
import path from "node:path";
import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { loadConfig } from "../core/config.js";
import { scopedSnapshot } from "../core/snapshot.js";
import { configuredFiles } from "../query/scope.js";
import { dashboardHtml } from "../web/dashboard.js";
import { startBoardServer } from "../web/server.js";

const run = promisify(execFile);

function parseBoardArgs(args) {
  const board = { edit: false, serve: false, watch: null, static: null, advanced: false, open: false, host: "127.0.0.1", port: 8080, args: args.length};
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index], next = args[index + 1];
    if (arg === "--edit") board.edit = true;
    else if (arg === "--serve") board.serve = true;
    else if (arg === "--advanced") board.advanced = true;
    else if (arg === "-o" || arg === "--open") board.open = true;
    else if (arg === "--watch") board.watch = /^\d+(?:\.\d+)?$/.test(next ?? "") && Number(args[++index]) > 0 ? Number(next) : 10;
    else if (arg === "--static") board.static = next && !next.startsWith("-") ? args[++index] : true;
    else if (arg === "--host" && next) board.host = args[++index];
    else if (arg === "--port" && /^\d+$/.test(next ?? "") && Number(next) <= 65535) board.port = Number(args[++index]);
    else throw new Error(`board does not know "${arg}". It takes --edit, --serve, --watch [SECONDS], --static [FILE], --advanced, -o, --host HOST and --port PORT.`);
  }
  if (board.args == 0) throw new Error("board requires at least one argument. Use --serve, --edit, --static.");
  if (board.static && (board.edit || board.serve)) throw new Error("board --static writes a file, so it does not go with --edit or --serve.");
  if (board.watch && !board.edit && !board.serve) throw new Error("board --watch refreshes a served board. Add --serve or --edit.");
  if (board.advanced && board.edit) throw new Error("The editable board always has the advanced query.");
  return board;
}

async function openTarget(target) {
  const url = /^https?:/i.test(target) ? target : pathToFileURL(target).href;
  const [command, args] = process.platform === "darwin" ? ["open", [url]] : process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : ["xdg-open", [url]];
  await run(command, args);
}

/** Keep only the files of the scope, found again by path in a configuration that may have changed. */
function selector(scope) {
  const wanted = new Set(scope.files.map((file) => `${file.project}\n${file.path}`));
  return (config, snapshot) => scopedSnapshot(snapshot, configuredFiles(config).filter((file) => wanted.has(`${file.project}\n${file.path}`)));
}

async function serve(board, { config, scope, options, user, environment, search }) {
  const server = await startBoardServer({
    loadConfig: () => loadConfig({ cwd: options.cwd, configFile: options.configFile }),
    select: selector(scope), editable: board.edit, host: board.host, port: board.port,
    password: environment.PSTATUS_PASSWORD || null, user: board.edit ? await user() : null
  });
  const url = new URL(server.url);
  if (board.watch) url.searchParams.set("watch", String(board.watch));
  if (search) url.searchParams.set("q", search);
  console.error(`${board.edit ? "Editable board" : "Board"} at ${url.href}${environment.PSTATUS_PASSWORD ? " (password required)" : ""}`);
  const shutdown = async () => {
    await server.close();
    process.exit(0);
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  if (board.open) await openTarget(url.href);
  return server;
}

export default [{
  name: "board", takes: "scope", changes: false, args: true,
  usage: "board [--edit | --serve] [--watch [SECONDS]] [--static [FILE]] [--advanced] [-o] [--host HOST] [--port PORT]",
  summary: "The items of the scope in the browser. Search words become the board's starting search",
  check: ({ args }) => parseBoardArgs(args),
  async run(context) {
    const { config, scope, snapshot, args, query, options } = context;
    const board = parseBoardArgs(args);
    const search = [...query.words, ...query.terms].join(" ");
    if (board.edit || board.serve) {
      context.server = await serve(board, { ...context, search });
      return { kind: "none", keepAlive: true };
    }
    const file = board.static && board.static !== true ? path.resolve(options.cwd, board.static) : path.join(config.output, "pstatus.html");
    // A file to share has the simple search, unless it is asked for. One to open here has everything.
    const advanced = !board.static || board.advanced || config.staticAdvanced;
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, await dashboardHtml(selector(scope)(config, snapshot), config, { advanced, search }));
    if (board.open) await openTarget(file);
    return { kind: "lines", lines: board.static ? [`Wrote ${file}`] : [] };
  }
}];
