/**
 * Writing status files safely: a lock file while a file is read and changed, and a replacement in one
 * step that keeps symlinks and permissions.
 */
import os from "node:os";
import path from "node:path";
import { chmod, mkdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";

// How long to wait for another process to finish. PSTATUS_LOCK_WAIT_MS changes it, for tests.
const LOCK_WAIT_MS = Number(process.env.PSTATUS_LOCK_WAIT_MS) || 5000;
const LOCK_STALE_MS = 30000;
const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

/** A lock is stale when its process has gone, or after a while when it cannot be checked. */
async function isStale(lock, text) {
  const info = await stat(lock).catch(() => null);
  if (!info) return false;
  const age = Date.now() - info.mtimeMs;
  let holder = null;
  try { holder = JSON.parse(text); } catch { return age > LOCK_STALE_MS; }
  if (holder?.host === os.hostname() && Number.isInteger(holder.pid)) return !isRunning(holder.pid);
  return age > LOCK_STALE_MS;
}

async function acquireLock(target) {
  const lock = `${target}.plock`;
  const mine = `${JSON.stringify({ pid: process.pid, host: os.hostname() })}\n`;
  const started = Date.now();
  while (true) {
    try {
      await writeFile(lock, mine, { flag: "wx" });
      return { lock, mine };
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    const text = await readFile(lock, "utf8").catch(() => null);
    if (text === null) continue;
    if (await isStale(lock, text)) {
      // Only remove the lock that was found stale, not one that another process took since.
      if (await readFile(lock, "utf8").catch(() => null) === text) await rm(lock, { force: true });
      continue;
    }
    if (Date.now() - started > LOCK_WAIT_MS) {
      let holder = "another process";
      try { const { pid, host } = JSON.parse(text); holder = `process ${pid} on ${host}`; } catch {}
      throw new Error(`${path.basename(target)} is being changed by ${holder}. Nothing was changed. If that process is gone, delete ${lock}.`);
    }
    await sleep(50);
  }
}

/**
 * Run `task` while holding the locks of these files: a .plock file next to each, with the process in it.
 * Other pstatus processes wait for them, so changes to several files happen as one.
 */
export async function withLocks(files, task) {
  const targets = [...new Set(await Promise.all(files.map((file) => realpath(file).catch(() => path.resolve(file)))))].sort();
  const held = [];
  try {
    for (const target of targets) held.push(await acquireLock(target));
    return await task();
  } finally {
    for (const { lock, mine } of held.reverse()) {
      if (await readFile(lock, "utf8").catch(() => null) === mine) await rm(lock, { force: true });
    }
  }
}

/** A status file's text. Anything that is not UTF-8 is refused, because rewriting it would damage it. */
export async function readText(file) {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await readFile(file));
  } catch (error) {
    if (error instanceof TypeError) throw new Error(`${file} is not UTF-8 text. Editing it would damage it, so nothing was changed.`);
    throw error;
  }
}

/**
 * Replace a file's content in one step, keeping its permissions, and following a symlink to the real file.
 * `before` is what the change was based on: if the file says something else now, nothing is written.
 */
export async function replaceFile(file, content, before) {
  const target = await realpath(file).catch(() => file);
  const exists = before !== null;
  if (!exists) await mkdir(path.dirname(target), { recursive: true });
  const temp = path.join(path.dirname(target), `.${path.basename(target)}.${process.pid}.tmp`);
  try {
    await writeFile(temp, content, { flag: "wx" });
    if (exists) await chmod(temp, (await stat(target)).mode);
    const now = await readText(target).catch((error) => error.code === "ENOENT" ? null : Promise.reject(error));
    if (now !== before) throw new Error(`${file} changed while it was being edited. Nothing was changed, so try again.`);
    await rename(temp, target);
  } catch (error) {
    if (error.code !== "EEXIST") await rm(temp, { force: true });
    throw error;
  }
}
