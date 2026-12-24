/**
 * The changes that the editable board asks for. Each one locks its file, reads it, changes the item in
 * memory as the command line does, and writes it back.
 */
import { createHash } from "node:crypto";
import { readSnapshot, buildSnapshot, saveSnapshot } from "../core/snapshot.js";
import { replaceFile, withLocks } from "../core/files.js";
import { addItem, changedDocs, claim, removeItem, setBody, setCheck, setStatus, setText, unclaim } from "../core/item.js";
import { loadDocs, loadFiles } from "../core/load.js";
import { STATUSES } from "../core/parse.js";
import { claimantOf, sameClaimant } from "../core/tags.js";
import { recordBody, recordText } from "../core/text.js";
import { failsOnClaimed } from "../core/user.js";
import { reportWarning } from "../core/diagnostics.js";

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function shortHash(value) {
  return createHash("sha256").update(value).digest("hex").slice(0, 16);
}

/** Identifies an item by its file, its line and the exact text of that line. */
function refOf(item, text = item.doc.working) {
  return `${shortHash(item.doc.path)}-${item.location.line}-${shortHash(text.split("\n")[item.location.line])}`;
}

/** What the board needs beyond the snapshot: each item's ref and editable text, and where new items can go. */
export function decorateForBoard(snapshot, docs) {
  const byKey = new Map(docs.filter((doc) => !doc.error).flatMap((doc) => doc.items.map((item) => [`${doc.project}\n${doc.letter}:${item.source.line}`, item])));
  for (const project of snapshot.projects) {
    for (const record of project.records) {
      const item = byKey.get(`${project.name}\n${record.source.letter}:${record.source.line}`);
      if (!item) continue;
      record.ref = refOf(item, item.doc.content);
      record.text = recordText(item.doc.content, item);
      record.rawBody = recordBody(item.doc.content, item);
    }
    // New items can only go to files that exist.
    project.sources = docs.filter((doc) => doc.project === project.name && !doc.error && project.statusFiles.includes(doc.displayPath))
      .map((doc) => ({ key: shortHash(doc.path), label: doc.label ?? doc.displayPath }));
  }
  return snapshot;
}

/** The item a ref points to, also when other edits moved it within the file. */
function locate(doc, ref) {
  const [, lineText, hash] = ref.split("-");
  const lines = doc.content.split("\n");
  const matches = doc.items.filter((item) => shortHash(lines[item.location.line]) === hash);
  const item = matches.find((candidate) => candidate.location.line === Number(lineText)) ?? (matches.length === 1 ? matches[0] : null);
  if (!item) throw new HttpError(409, "This item changed in the file since you opened it, so nothing was saved. Close it and open it again to see the new version. Copy your text first if you want to keep it.");
  return item;
}

function requireText(value) {
  if (typeof value !== "string") throw new HttpError(400, "The item needs some text.");
  return value;
}

function apply(item, body, { config, user }) {
  const force = body.force === true;
  if (body.action === "claim") return claim(item, user, { force });
  if (body.action === "unclaim") return unclaim(item, user, { force });
  const claimant = claimantOf(item);
  if (claimant && !sameClaimant(claimant, user) && failsOnClaimed(config) && !force) {
    throw new HttpError(409, `This item is claimed by ${claimant}, so nothing was changed.`);
  }
  if (body.action === "save") {
    // All parts are saved together or not at all, because nothing is written until the end.
    if (body.text !== undefined) setText(item, requireText(body.text));
    if (body.body !== undefined) setBody(item, requireText(body.body), { expected: requireText(body.expectedBody) });
    if (body.status !== undefined) {
      if (!STATUSES.includes(body.status)) throw new HttpError(400, "Unknown status.");
      setStatus(item, body.status);
    }
    return;
  }
  if (body.action === "remove") return removeItem(item);
  if (body.action === "check") return setCheck(item, body.index, body.done === true);
  throw new HttpError(400, "Unknown action.");
}

/** Make one change that the board asked for. Returns the ref of the item afterwards, or null when it was removed. */
export async function changeItem(config, body, user) {
  const isAdd = body.action === "add";
  if (!isAdd && typeof body.ref !== "string") throw new HttpError(400, "The request does not name an item.");
  const key = isAdd ? body.source : body.ref.split("-")[0];
  const file = config.files.flatMap((project) => project.paths).find((item) => shortHash(item) === key);
  if (!file) throw new HttpError(404, "That status file is not configured.");
  return withLocks([file], async () => {
    const [doc] = await loadDocs(config, [file]);
    if (doc.error) throw new HttpError(409, "That status file does not exist any more, so nothing was saved. Create it with: pstatus init");
    let item;
    try {
      if (isAdd) item = addItem(doc, requireText(body.text), { body: requireText(body.body ?? "") });
      else {
        item = locate(doc, body.ref);
        apply(item, body, { config, user });
      }
    } catch (error) {
      // Errors without a status are explanations meant for the user.
      throw error instanceof HttpError ? error : new HttpError(409, error.message);
    }
    for (const changed of changedDocs([doc])) await replaceFile(changed.path, changed.working, changed.content);
    return item.removed ? null : refOf(item);
  });
}

/** Save the snapshot after a change, so the names that the command line uses stay current. */
export async function refreshSavedSnapshot(config) {
  try {
    const previous = await readSnapshot(config);
    await saveSnapshot(config, buildSnapshot(config, await loadFiles(config), previous), previous);
  } catch (error) {
    reportWarning(`the snapshot was not refreshed: ${error.message}`);
  }
}
