/*
 * Browser code that shows what other people and agents do, as the board refreshes. It is included in
 * every dashboard.
 *
 * It compares each new snapshot with the one before it. The differences become announcements, such as
 * "@agent-web completed 'Fix the login page'", and movement: cards slide to their new places, light up
 * when they change, and leave visibly when they are finished.
 */

const ANNOUNCEMENT_MS = 5000;
const HIGHLIGHT_MS = 1800;
const MOVE_MS = 450;
// A finished card stays this long before it leaves, and the cards below it wait before they close the gap.
const FAREWELL_MS = 900;
const MAX_ANNOUNCEMENTS = 5;
// More changes than this at once are a checkout or a bulk edit, not something to read one by one.
const MAX_CHANGES_TO_LIST = 6;

const CHANGE_COLORS = {
  completed: "var(--success)",
  blocked: "var(--danger)",
  removed: "var(--danger)",
  claimed: "var(--accent-strong)",
  started: "var(--accent-strong)"
};
const DEFAULT_CHANGE_COLOR = "var(--accent)";

/** Who has claimed an item, or null. An item can have the tag twice, and then the first counts. */
function claimedBy(record) {
  return [record.metadata?.claimed ?? []].flat()[0] ?? null;
}

/**
 * Give every item of a snapshot a key that stays the same from one snapshot to the next.
 * Names such as A2 are no use for that, because they change when an item above is removed. So this uses
 * the id tag, or else the date and title. Items that are still alike are counted: the second, the third.
 */
function keyItems(snapshot) {
  const items = new Map();
  for (const project of snapshot.projects) {
    for (const record of project.records) {
      const id = [record.metadata?.id ?? []].flat()[0];
      const base = JSON.stringify([project.name, record.source?.letter, id ?? [record.date, record.title]]);
      let key = base;
      for (let count = 2; items.has(key); count += 1) key = `${base}#${count}`;
      items.set(key, { record, project: project.name });
    }
  }
  return items;
}

/**
 * An item without an id that got a new title looks like one that was removed and one that was added.
 * If both have the same place in the same project, it is the same item, so give it its old key.
 */
function matchRenamed(before, after) {
  const placeOf = ({ record, project }) => JSON.stringify([project, record.identifiers?.[0]]);
  const missing = new Map();
  for (const [key, item] of before) if (!after.has(key)) missing.set(placeOf(item), key);

  const matched = new Map();
  for (const [key, item] of after) {
    const previousKey = before.has(key) ? null : missing.get(placeOf(item));
    matched.set(previousKey ?? key, item);
  }
  return matched;
}

/** The most important thing that happened to one item, or null if it is the same as before. */
function changeOf(previous, current) {
  const wasClaimedBy = claimedBy(previous);
  const isClaimedBy = claimedBy(current);
  if (previous.status !== current.status) {
    if (current.status === "DONE") return "completed";
    if (current.status === "BLOCKED") return "blocked";
    if (previous.status === "DONE") return "reopened";
  }
  // A claim usually starts the item as well. That is one event, and the claim says more.
  if (isClaimedBy && isClaimedBy !== wasClaimedBy) return "claimed";
  if (previous.status !== current.status) {
    if (current.status === "WIP") return "started";
    return previous.status === "BLOCKED" ? "unblocked" : "stopped";
  }
  if (wasClaimedBy && !isClaimedBy) return "released";

  const contentOf = ({ title, body, metadata }) => JSON.stringify([title, body, metadata]);
  return contentOf(previous) === contentOf(current) ? null : "edited";
}

/** Everything that differs between two snapshots, as { key, kind, project, record, previous }. */
function compareItems(before, after) {
  const changes = [];
  for (const [key, { record, project }] of after) {
    const previous = before.get(key)?.record ?? null;
    const kind = previous ? changeOf(previous, record) : "added";
    if (kind) changes.push({ key, kind, project, record, previous });
  }
  for (const [key, { record, project }] of before) {
    if (!after.has(key)) changes.push({ key, kind: "removed", project, record, previous: record });
  }
  return changes;
}

/** What an announcement says about a change. Null for small ones, where the card lighting up is enough. */
function describeChange({ kind, record, previous }) {
  const title = `'${record.title}'`;
  const claimant = claimedBy(record);
  const who = claimant && `@${claimant}`;
  switch (kind) {
    case "completed": return who ? `${who} completed ${title}` : `${title} is done`;
    case "blocked": return who ? `${who} is blocked on ${title}` : `${title} is blocked`;
    case "claimed": return `${who} claimed ${title}`;
    case "started": return who ? `${who} started ${title}` : `${title} is in progress`;
    case "released": return `@${claimedBy(previous)} released ${title}`;
    case "stopped": return `${title} is back to TODO`;
    case "unblocked": return `${title} is no longer blocked`;
    case "reopened": return `${title} was reopened`;
    case "added": return `${title} was added`;
    case "removed": return `${title} was removed`;
    default: return null;
  }
}

/**
 * `board` is the element with the cards, and `recordOf` gives the item that a card shows.
 * The elements for announcements are part of the page.
 */
function createActivity({ board, recordOf }) {
  const completions = document.querySelector("#activity-completed");
  const announcements = document.querySelector("#activity-log");
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  // Changes that still light up, by item key. A redraw replaces the cards, so the light must move along.
  const highlights = new Map();

  /**
   * Finished items stack up from the top and the rest from the bottom, so on a low window they could meet.
   * Drop the oldest of the longer stack until they no longer do.
   */
  function keepStacksApart() {
    const overlap = () => completions.getBoundingClientRect().bottom > announcements.getBoundingClientRect().top;
    while (completions.children.length + announcements.children.length > 1 && overlap()) {
      const longer = completions.children.length > announcements.children.length ? completions : announcements;
      longer.firstElementChild.remove();
    }
  }

  function announce(text, kind, project) {
    const isCompletion = kind === "completed";
    const list = isCompletion ? completions : announcements;
    const node = document.createElement("div");
    node.className = `activity-item ${kind}`;
    const message = document.createElement("p");
    message.textContent = text;
    node.append(message);
    if (project) {
      const place = document.createElement("small");
      place.textContent = project;
      node.append(place);
    }
    list.append(node);
    while (list.children.length > MAX_ANNOUNCEMENTS) list.firstElementChild.remove();
    keepStacksApart();

    // Completions come down from the top of the page, and everything else in from the side.
    const away = isCompletion ? "translateY(-120%)" : "translateX(110%)";
    const hidden = { opacity: 0, transform: reducedMotion.matches ? "none" : away };
    const shown = { opacity: 1, transform: "none" };
    node.animate([hidden, shown], { duration: 350, easing: "cubic-bezier(0.2, 0.9, 0.3, 1.2)" });
    setTimeout(() => {
      node.animate([shown, hidden], { duration: 300, easing: "ease-in", fill: "forwards" }).onfinish = () => node.remove();
    }, ANNOUNCEMENT_MS);
  }

  function announceAll(changes) {
    const messages = changes.map((change) => ({ ...change, text: describeChange(change) })).filter(({ text }) => text);
    if (messages.length > MAX_CHANGES_TO_LIST) {
      announce(`${messages.length} items changed`, "many");
      return;
    }
    for (const { text, kind, project } of messages) announce(text, kind, project);
  }

  /** Whether a card is in the part of its column that shows, rather than scrolled out of sight. */
  function isInView(card) {
    const box = card.getBoundingClientRect();
    const visible = card.closest(".column-body").getBoundingClientRect();
    const middle = (box.top + box.bottom) / 2;
    return middle > visible.top && middle < visible.bottom;
  }

  /** Where every card is now, by item key. The cards themselves are kept too, for the ones that leave. */
  function captureCards(keys) {
    const cards = new Map();
    for (const card of board.querySelectorAll(".card")) {
      const key = keys.get(recordOf(card));
      if (key) cards.set(key, { card, box: card.getBoundingClientRect(), isInView: isInView(card) });
    }
    return cards;
  }

  /** Put a card that is no longer on the board back over it for a moment, and let it leave. */
  function showLeaving({ card, box }, kind) {
    const isCompleted = kind === "completed";
    card.classList.add("card-leaving", kind);
    card.inert = true;
    Object.assign(card.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
    document.body.append(card);
    const end = { opacity: 0, transform: isCompleted ? "translateY(40px) scale(0.92)" : "scale(0.92)" };
    const options = { duration: MOVE_MS, delay: isCompleted ? FAREWELL_MS : 0, easing: "ease-in", fill: "forwards" };
    card.animate([{ opacity: 1, transform: "none" }, end], options).onfinish = () => card.remove();
  }

  function highlight(card, { startedAt, color }) {
    const light = card.animate(
      [{ boxShadow: `0 0 0 3px ${color}, 0 0 24px ${color}` }, { boxShadow: "0 0 0 3px transparent, 0 0 24px transparent" }],
      { duration: HIGHLIGHT_MS, easing: "ease-in" }
    );
    light.currentTime = performance.now() - startedAt;
  }

  /** Let the progress bar grow from where it was. */
  function growProgress(card, previous, record) {
    const bar = card.querySelector(".progress span");
    const from = previous?.derived?.checklistPercent;
    const to = record.derived?.checklistPercent;
    if (bar && from !== undefined && from !== to) bar.animate([{ width: `${from}%` }, { width: `${to}%` }], { duration: 600, easing: "ease-out" });
  }

  function moveCards(oldCards, keys, changes) {
    const byKey = new Map(changes.map((change) => [change.key, change]));
    const newCards = new Map([...board.querySelectorAll(".card")].map((card) => [keys.get(recordOf(card)), card]));

    let delay = 0;
    for (const [key, old] of oldCards) {
      const kind = byKey.get(key)?.kind;
      if (newCards.has(key) || !old.isInView || !kind) continue;
      showLeaving(old, kind);
      if (kind === "completed") delay = FAREWELL_MS;
    }

    // Measure every card before any of them moves, so that the browser computes the layout once.
    const boxes = new Map([...newCards].map(([key, card]) => [key, card.getBoundingClientRect()]));
    for (const [key, card] of newCards) {
      const old = oldCards.get(key);
      const change = byKey.get(key);
      const box = boxes.get(key);
      if (!old) {
        card.animate([{ opacity: 0, transform: "translateY(-16px)" }, { opacity: 1, transform: "none" }], { duration: MOVE_MS, easing: "ease-out" });
      } else if (old.box.left !== box.left || old.box.top !== box.top) {
        const start = `translate(${old.box.left - box.left}px, ${old.box.top - box.top}px)`;
        card.animate([{ transform: start }, { transform: "none" }], { duration: MOVE_MS, delay, easing: "ease-in-out", fill: "backwards" });
      }
      if (change) growProgress(card, change.previous, change.record);
    }
  }

  function showHighlights(keys, changes) {
    const now = performance.now();
    for (const { key, kind } of changes) highlights.set(key, { startedAt: now, color: CHANGE_COLORS[kind] ?? DEFAULT_CHANGE_COLOR });
    for (const [key, { startedAt }] of highlights) if (now - startedAt > HIGHLIGHT_MS) highlights.delete(key);
    for (const card of board.querySelectorAll(".card")) {
      const light = highlights.get(keys.get(recordOf(card)));
      if (light) highlight(card, light);
    }
  }

  return {
    /**
     * Redraw the board for a new snapshot, and show what is different. `redraw` puts the new cards on the
     * board. `projects` are the names of the projects that the board shows. `ownRefs` name the item that
     * the person at this board just changed: it moves like any other, but needs no announcement.
     */
    show(previousSnapshot, nextSnapshot, { redraw, projects, ownRefs = [] }) {
      const before = keyItems(previousSnapshot);
      const after = matchRenamed(before, keyItems(nextSnapshot));
      const changes = compareItems(before, after).filter((change) => projects.has(change.project));
      const keysOf = (items) => new Map([...items].map(([key, { record }]) => [record, key]));

      const oldCards = captureCards(keysOf(before));
      redraw();
      if (!changes.length) return;
      const keys = keysOf(after);
      if (!reducedMotion.matches) moveCards(oldCards, keys, changes);
      showHighlights(keys, changes);
      const isOwn = ({ record, previous }) => [record.ref, previous?.ref].some((ref) => ref && ownRefs.includes(ref));
      announceAll(changes.filter((change) => !isOwn(change)));
    }
  };
}
