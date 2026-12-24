/**
 * init --agents: the pstatus skill in .claude/skills, and a short part of AGENTS.md about how to use it.
 */
import path from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { loadLookup } from "../core/config.js";
import { findStatusFiles, repositoryRoot } from "../core/find.js";

const AGENTS_START = "<!-- pstatus: added by pstatus init --agents. Run it again to update this part. -->";
const AGENTS_END = "<!-- /pstatus -->";

function agentInstructions(statusFile) {
  return `${AGENTS_START}
## Tasks

This project tracks its tasks with pstatus, in ${statusFile}. When you work on them:

- Use one name for yourself in every command: \`export PSTATUS_USER=<your-name>\`, or add \`--as <your-name>\`.
- Take a task with \`pstatus next claim --json\`, and work only on the item it names. If nothing is ready, stop and say so.
- Read it with \`pstatus <id> show --json\`. Write what you find, and questions, in its notes: the lines below its first line in ${statusFile}.
- Need a decision? Ask in the notes, then run \`pstatus <id> blocked\`. Finished? Run \`pstatus <id> done\`.
- Never take over someone else's claim, and never use \`--force\` unless a person asks you to.

More in .claude/skills/pstatus/SKILL.md, and in \`pstatus help\`.
${AGENTS_END}
`;
}

/**
 * Set a repository up for coding agents: the pstatus skill in .claude/skills, and a short part of AGENTS.md
 * that says how to use it. The part is replaced when this runs again; the rest of AGENTS.md stays as it is.
 */
export async function initAgents({ cwd = process.cwd(), configFile = null } = {}) {
  const root = await repositoryRoot(cwd) ?? path.resolve(cwd);
  const shown = (file) => path.relative(cwd, file) || file;

  const skill = await readFile(new URL("../../skills/pstatus/SKILL.md", import.meta.url), "utf8");
  const skillFile = path.join(root, ".claude", "skills", "pstatus", "SKILL.md");
  const installed = await readFile(skillFile, "utf8").catch(() => null);
  if (installed === null) {
    await mkdir(path.dirname(skillFile), { recursive: true });
    await writeFile(skillFile, skill, { flag: "wx" });
    console.log(`Created ${shown(skillFile)}, the skill that tells agents how to use pstatus.`);
  } else if (installed === skill) {
    console.log(`${shown(skillFile)} is up to date.`);
  } else {
    console.error(`Note: ${shown(skillFile)} differs from the skill in this version of pstatus, so it was left as it is. To replace it, delete it and run this again.`);
  }

  const lookup = await loadLookup({ cwd, configFile });
  const [statusFile] = await findStatusFiles(root, lookup);
  const instructions = agentInstructions(statusFile ? path.basename(statusFile) : lookup.names[0]);
  const agentsFile = path.join(root, "AGENTS.md");
  const before = await readFile(agentsFile, "utf8").catch(() => null);
  const start = before?.indexOf(AGENTS_START) ?? -1;
  const end = start === -1 ? -1 : before.indexOf(AGENTS_END, start);
  let after;
  if (before === null) after = `# Instructions for agents\n\n${instructions}`;
  else if (start !== -1 && end !== -1) after = before.slice(0, start) + instructions.trimEnd() + before.slice(end + AGENTS_END.length);
  else after = `${before.trimEnd()}${before.trim() ? "\n\n" : ""}${instructions}`;
  if (after === before) {
    console.log(`${shown(agentsFile)} is up to date.`);
  } else {
    await writeFile(agentsFile, after);
    console.log(`${before === null ? "Created" : "Updated"} ${shown(agentsFile)} with instructions for agents.`);
  }

  // Claude Code reads CLAUDE.md instead of AGENTS.md when a repository has one.
  for (const name of ["CLAUDE.md", path.join(".claude", "CLAUDE.md"), "CLAUDE.local.md"]) {
    const text = await readFile(path.join(root, name), "utf8").catch(() => null);
    if (text !== null && !/@AGENTS\.md\b/.test(text)) {
      console.error(`Note: Claude Code reads ${name} here, not AGENTS.md. To give it these instructions too, add a line with @AGENTS.md to ${name}. It finds the skill either way.`);
      break;
    }
  }
  if (!statusFile) console.error("Note: there is no status file here yet. Create one with: pstatus init");
}
