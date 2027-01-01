import path from "node:path";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { bodyProblem, composeBody, parseBody } from "../core/body.js";
import { decodeTagValue, encodeTagValue, isMetadataToken, splitMetadata } from "../core/tags.js";

const script = String.raw`
const embedded = window.PSTATUS_EMBEDDED_DATA;
const dataFileName = "__PSTATUS_DATA_FILE__";
const editable = "__PSTATUS_EDITABLE__" === "true";
// Who the editable board makes its changes as.
const currentUser = __PSTATUS_USER__;
const editRefreshSeconds = 5;
const order = { BLOCKED: 0, WIP: 1, TODO: 2, DONE: 3 };
const projectSelectionKey = "pstatus:selected-projects:" + location.pathname;
const activityKey = "pstatus:show-activity:" + location.pathname;

function loadData() {
  if (embedded) return Promise.resolve(embedded);

  const source = editable ? "api/snapshot" : dataFileName;
  return fetch(source, { cache: "no-cache" }).then((response) => {
    if (response.status === 304) return null;
    if (!response.ok) throw new Error("Unable to load " + source);
    return response.json();
  });
}

async function postChange(body) {
  let response;
  try {
    response = await fetch("api/items", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body)
    });
  } catch {
    throw new Error("The pstatus server is not responding. Is it still running?");
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "The change was not saved.");
  return result;
}

function template(id) {
  return document.querySelector(id);
}

function cloneTemplate(id) {
  return template(id).content.firstElementChild.cloneNode(true);
}

function cloneFragment(id) {
  return template(id).content.cloneNode(true);
}

function clearChildren(node) {
  node.replaceChildren();
}

function setText(root, selector, value) {
  const node = root.querySelector(selector);
  if (node) node.textContent = value;
}

function toggleHidden(node, hidden) {
  node.hidden = hidden;
}

function esc(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[char]));
}

function markdown(text) {
  return esc(text)
    .replace(/\`([^\`]+)\`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\n/g, "<br>");
}

function bodyWithoutChecklist(record) {
  if (!record.checklist?.length) return record.body;

  return record.body
    .split("\n")
    .filter((line) => !/^(- \[[ xX]\] |\s+- \[[ xX]\] )/.test(line))
    .join("\n")
    .trim();
}

function checklistText(checklist) {
  return checklist.flatMap((item) => [item.text, item.done ? "done" : "todo"]);
}

function createProgressNode(record) {
  if (!record.derived.checklistTotal) return null;

  const node = cloneTemplate("#template-progress");
  setText(
    node,
    ".progress-label",
    record.derived.checklistCompleted + "/" + record.derived.checklistTotal + " complete"
  );
  node.querySelector(".progress span").style.width = record.derived.checklistPercent + "%";
  return node;
}

function createChecklistItemNode(item) {
  const node = cloneTemplate("#template-checklist-item");
  node.classList.add(item.done ? "done" : "todo");
  setText(node, ".mark", item.done ? "✅" : "⬜");
  setText(node, ".checklist-text", item.text);
  return node;
}

function regex(value) {
  try {
    return new RegExp(value, "i");
  } catch {
    throw new Error("Invalid regular expression: " + value);
  }
}

function parseEta(value) {
  const match = /^(?:(\d+(?:\.\d+)?)h)?(?:(\d+)m)?$/i.exec(value);
  if (!match || (!match[1] && !match[2])) return undefined;
  return Math.round((Number(match[1] || 0) * 60) + Number(match[2] || 0));
}

function searchableValues(record, project) {
  return [
    ...(record.identifiers || []),
    project,
    record.label,
    record.status,
    record.title,
    record.body,
    record.date,
    ...Object.entries(record.metadata).flatMap(([key, value]) => [
      key,
      ...(Array.isArray(value) ? value : [value])
    ]),
    ...checklistText(record.checklist || [])
  ];
}

function fieldValues(record, project, name) {
  const fields = {
    id: record.identifiers,
    project,
    label: record.label,
    status: record.status,
    title: record.title,
    date: record.date
  };
  const value = name in fields ? fields[name] : record.metadata[name];
  return (Array.isArray(value) ? value : [value]).filter(Boolean);
}

function matchesEta(record, rawValue) {
  const exact = rawValue.startsWith("=");
  const etaValue = exact ? rawValue.slice(1) : rawValue;
  const etaMinutes = parseEta(etaValue);

  if (etaMinutes === undefined) {
    const pattern = regex(rawValue);
    return fieldValues(record, "", "eta").some((value) => pattern.test(value));
  }

  if (record.derived.etaMinutes === undefined) return false;
  return exact
    ? record.derived.etaMinutes === etaMinutes
    : record.derived.etaMinutes <= etaMinutes;
}

function matches(record, project, terms) {
  return terms.every((term) => {
    const colon = term.indexOf(":");
    const name = colon > 0 ? term.slice(0, colon).toLowerCase() : null;
    const value = name ? term.slice(colon + 1) : term;

    if (name === "eta") return matchesEta(record, value);

    const pattern = regex(value);
    if (name) {
      return fieldValues(record, project, name).some((entry) => pattern.test(entry));
    }
    return searchableValues(record, project).some((entry) => pattern.test(entry));
  });
}

/** The same test as pstatus --where. DTL copies its input, so each item is passed as $item. */
function compileWhere(text) {
  const expression = /^\s*\(:[^]*:\)\s*$/.test(text) ? text : "(: " + text + " :)";
  const run = (item) => {
    try {
      return DTL.apply({ item: item }, expression);
    } catch (exception) {
      throw new Error("Advanced query: " + String(exception.message).trim());
    }
  };
  run({});
  return (record, project) => Boolean(run(Object.assign({}, record, { project: project })));
}

function shownTitle(record) {
  return record.title;
}

function claimantOf(record) {
  const value = record.metadata && record.metadata.claimed;
  return (Array.isArray(value) ? value[0] : value) || null;
}

function isSameName(left, right) {
  return String(left).trim().toLowerCase() === String(right).trim().toLowerCase();
}

function getTerms(search) {
  return search.value.trim().split(/\s+/).filter(Boolean);
}

function projectNames(snapshot) {
  return snapshot.projects.map((project) => project.name);
}

function loadProjectSelection() {
  try {
    const raw = localStorage.getItem(projectSelectionKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((item) => typeof item === "string")) : null;
  } catch {
    return null;
  }
}

function saveProjectSelection(selectedNames) {
  try {
    localStorage.setItem(projectSelectionKey, JSON.stringify([...selectedNames]));
  } catch {
    // Project filtering should still work for this session when storage is unavailable.
  }
}

function loadShowActivity() {
  try {
    return localStorage.getItem(activityKey) !== "false";
  } catch {
    return true;
  }
}

function saveShowActivity(isShown) {
  try {
    localStorage.setItem(activityKey, String(isShown));
  } catch {
    // The choice still works for this session when storage is unavailable.
  }
}

function selectedProjectsForSnapshot(snapshot, selectedNames) {
  return snapshot.projects.filter((project) => selectedNames.has(project.name));
}

function filterProjectRecords(project, terms, includeDone, etaLimit, where) {
  const records = project.records
    .filter((record) => {
      const etaOk = etaLimit === null || record.derived.etaMinutes <= etaLimit;
      return (includeDone || record.status !== "DONE")
        && etaOk
        && matches(record, project.name, terms)
        && (!where || where(record, project.name));
    })
    .sort((left, right) => order[left.status] - order[right.status]);

  return { ...project, records };
}

function createCardNode(record, projectName, index) {
  const node = cloneTemplate("#template-card");
  node.classList.add(record.status);
  node.dataset.project = projectName;
  node.dataset.index = String(index);
  if (record.ref) node.dataset.ref = record.ref;
  setText(node, ".card-status", record.status + ":");
  setText(node, ".card-title", shownTitle(record));
  setText(node, ".card-id", record.identifiers?.[0] ?? "");

  const progressSlot = node.querySelector(".card-progress-slot");
  const progress = createProgressNode(record);
  if (progress) progressSlot.append(progress);

      const claimed = node.querySelector(".card-claimed");
      const claimant = claimantOf(record);
      if (claimant) {
        claimed.textContent = claimant;
        claimed.title = "Claimed by " + claimant;
      } else {
        claimed.remove();
      }
      const label = node.querySelector(".card-label");
      const eta = node.querySelector(".card-eta");
      if (record.label) {
        label.textContent = record.label;
      } else {
        label.remove();
      }
      toggleHidden(eta, !record.metadata.eta);
      if (record.metadata.eta) {
        eta.textContent = Array.isArray(record.metadata.eta)
          ? record.metadata.eta.join(", ")
          : record.metadata.eta;
      }

  const footer = node.querySelector(".card-footer");
  toggleHidden(footer, !record.identifiers?.length && !record.label && !record.metadata.eta && !claimantOf(record));
  return node;
}

function createColumnNode(project) {
  const node = cloneTemplate("#template-column");
  setText(node, ".column-title", project.name);
  node.dataset.project = project.name;
  node.querySelectorAll(".column-add").forEach((button) => {
    if (!editable) {
      button.remove();
      return;
    }
    const label = "Add item to " + project.name;
    button.dataset.project = project.name;
    button.title = label;
    button.setAttribute("aria-label", label);
  });
  if (!project.records.length) node.classList.add("is-empty");

  // The body already has the button that adds an item at the bottom, so everything else goes before it.
  const body = node.querySelector(".column-body");
  if (!project.records.length) {
    body.prepend(cloneTemplate("#template-empty-column"));
    return node;
  }

  const cards = project.records.map((record, index) => createCardNode(record, project.name, index));
  body.prepend(...cards);
  return node;
}

  function appendMetadata(detailNode, record) {
    const container = detailNode.querySelector(".detail-metadata");
    clearChildren(container);
    for (const [key, value] of Object.entries(record.metadata)) {
      if (key.toLowerCase() === "eta") continue;
      const fragment = cloneFragment("#template-metadata-item");
      fragment.querySelector(".metadata-key").textContent = key;
      fragment.querySelector(".metadata-value").textContent = Array.isArray(value)
        ? value.join(", ")
        : value;
      container.append(fragment);
    }
  }

function appendChecklist(detailNode, record) {
  const section = detailNode.querySelector(".detail-checklist");
  section.hidden = !record.checklist?.length;
  if (section.hidden) return;

  const list = section.querySelector("ul");
  clearChildren(list);
  for (const item of record.checklist) list.append(createChecklistItemNode(item));
}

function appendDetailEta(detailNode, record) {
  const container = detailNode.querySelector(".detail-eta");
  if (!record.metadata.eta) {
    clearChildren(container);
    container.hidden = true;
    return;
  }

  container.hidden = false;
  const node = cloneTemplate("#template-detail-eta");
  const value = Array.isArray(record.metadata.eta)
    ? record.metadata.eta.join(", ")
    : record.metadata.eta;
  node.querySelector("strong").textContent = value;
  clearChildren(container);
  container.append(node);
}

/** Turn the checklist marks into switches. */
function bindChecklist(node, record, onToggle) {
  node.querySelectorAll(".detail-checklist li").forEach((item, index) => {
    const entry = record.checklist[index];
    const mark = item.querySelector(".mark");
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "mark mark-toggle";
    toggle.textContent = mark.textContent;
    toggle.setAttribute("role", "checkbox");
    toggle.setAttribute("aria-checked", String(entry.done));
    toggle.setAttribute("aria-label", entry.text);
    toggle.onclick = () => onToggle(index, !entry.done);
    mark.replaceWith(toggle);
  });
}

function createDetailNode(record, project) {
  const node = cloneTemplate("#template-detail");
  node.querySelector(".detail-header").classList.add(record.status);
  setText(node, ".detail-status", record.status);
  setText(node, ".detail-title", record.title);
  setText(node, ".detail-id-value", (record.identifiers || []).slice(0, 2).join(", "));
  toggleHidden(node.querySelector(".detail-id"), !record.identifiers?.length);
  setText(node, ".detail-project-name", project);
  setText(node, ".detail-date-value", record.date);
  setText(node, ".detail-source-file", record.source.file);
  setText(node, ".detail-source-line", record.source.line);

      const label = node.querySelector(".detail-label");
      if (record.label) {
        label.textContent = record.label;
      } else {
        label.remove();
      }

  appendDetailEta(node, record);
  appendMetadata(node, record);
  appendChecklist(node, record);

  const progressSlot = node.querySelector(".detail-progress-slot");
  const progress = createProgressNode(record);
  if (progress) progressSlot.append(progress);

  const notes = bodyWithoutChecklist(record);
  node.querySelector(".detail-body").innerHTML = markdown(notes);
  node.querySelector(".detail-notes").hidden = !notes;
  return node;
}

function createBoardController(snapshot) {
  const search = document.querySelector("#search");
  const advanced = document.querySelector("#advanced");
  let startsWithDollar = false;
  const refresh = document.querySelector("#refresh");
  const lastUpdated = document.querySelector("#last-updated");
  const done = document.querySelector("#done");
  const hideEmpty = document.querySelector("#hide-empty");
  const showActivity = document.querySelector("#show-activity");
  const projectFilter = document.querySelector("#project-filter");
  const projectSelector = document.querySelector("#project-selector");
  const projectSelectorList = document.querySelector("#project-selector-list");
  const projectSelectAll = document.querySelector("#project-select-all");
  const projectSelectNone = document.querySelector("#project-select-none");
  const projectCancel = document.querySelector("#project-cancel");
  const projectApply = document.querySelector("#project-apply");
  const projectSummary = document.querySelector("#project-summary");
  const error = document.querySelector("#error");
  const boardEmpty = document.querySelector("#board-empty");
  const board = document.querySelector("#board");
  const leftIndicator = document.querySelector("#board-indicator-left");
  const rightIndicator = document.querySelector("#board-indicator-right");
  const modal = document.querySelector("#modal");
  const toast = document.querySelector("#toast");
  const addDialog = document.querySelector("#add-dialog");
  const addForm = addDialog.querySelector("form");
  const addTitle = document.querySelector("#add-title");
  const addProject = document.querySelector("#add-project");
  const addSource = document.querySelector("#add-source");
  const addCancel = document.querySelector("#add-cancel");
  const addText = document.querySelector("#add-text");
  const addError = document.querySelector("#add-error");
  let currentSnapshot = snapshot;
  let limit = null;
  let currentColumns = [];
  let openEditor = null;
  // Earlier versions of items whose status was changed, newest last.
  const statusHistory = [];
  const keyboard = createKeyboard({
    board,
    search,
    editable,
    getConfigName: () => currentSnapshot?.config ?? null,
    actions: {
      add: openAddDialog,
      changeStatus: (card, status) => changeStatusOnBoard(recordOf(card), status),
      clearSearch: () => { search.value = ""; update(); },
      edit: (card) => { card.click(); openEditor.press("e"); },
      refresh: () => refresh.click(),
      remove: (card) => { card.click(); openEditor.remove(); },
      undo: undoStatus
    }
  });
  const activity = createActivity({ board, recordOf });
  let addBody = null;
  let selectedProjectNames = loadProjectSelection();

  function formatGenerated(value) {
    if (!value) return "Updated: unknown";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "Updated: " + value;
    return "Updated: " + date.toLocaleString();
  }

  function updateLastUpdated() {
    lastUpdated.textContent = formatGenerated(currentSnapshot.generated);
  }

  function scrollByColumn(direction) {
    const positions = getColumnPositions();
    if (!positions.length) return;

    const epsilon = 8;
    const current = board.scrollLeft;
    let targetIndex = 0;

    if (direction > 0) {
      targetIndex = positions.findIndex((position) => position > current + epsilon);
      if (targetIndex === -1) targetIndex = positions.length - 1;
    } else {
      const exactIndex = positions.findIndex((position) => Math.abs(position - current) <= epsilon);
      if (exactIndex !== -1) {
        targetIndex = Math.max(0, exactIndex - 1);
      } else {
        targetIndex = positions.findIndex((position) => position > current + epsilon);
        if (targetIndex === -1) {
          targetIndex = positions.length - 1;
        } else {
          targetIndex = Math.max(0, targetIndex - 1);
        }
      }
    }

    board.scrollTo({
      left: positions[targetIndex],
      behavior: "smooth"
    });
  }

  function getColumnPositions() {
    const boardRect = board.getBoundingClientRect();
    return [...board.querySelectorAll(".column")]
      .filter((column) => column.offsetParent !== null)
      .map((column) => board.scrollLeft + column.getBoundingClientRect().left - boardRect.left);
  }

  function updateIndicator() {
    const canScrollLeft = board.scrollLeft > 8;
    const canScrollRight = board.scrollLeft + board.clientWidth < board.scrollWidth - 8;
    leftIndicator.classList.toggle("visible", canScrollLeft);
    rightIndicator.classList.toggle("visible", canScrollRight);
  }

  function updateEtaButtons(activeButton) {
    document.querySelectorAll("[data-eta]").forEach((button) => {
      button.classList.toggle("active", button === activeButton);
    });
  }

  function reconcileProjectSelection() {
    const names = projectNames(currentSnapshot);
    if (!selectedProjectNames) {
      selectedProjectNames = new Set(names);
      return;
    }

    selectedProjectNames = new Set(names.filter((name) => selectedProjectNames.has(name)));
  }

  function updateProjectFilterButton() {
    const total = currentSnapshot.projects.length;
    const selected = selectedProjectNames.size;
    const showingAll = selected === total;
    const label = showingAll
      ? "Showing all projects"
      : "Showing " + selected + " of " + total + " projects";
    projectFilter.classList.toggle("is-partial", !showingAll);
    projectFilter.title = label;
    projectFilter.setAttribute("aria-label", label + ". Select projects");
    projectSummary.textContent = showingAll ? "" : label;
  }

  function projectCheckboxes() {
    return [...projectSelectorList.querySelectorAll("input[type='checkbox']")];
  }

  function renderProjectSelector() {
    clearChildren(projectSelectorList);
    for (const project of currentSnapshot.projects) {
      const label = document.createElement("label");
      label.className = "project-option";

      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.value = project.name;
      checkbox.checked = selectedProjectNames.has(project.name);

      const name = document.createElement("span");
      name.textContent = project.name;

      label.append(checkbox, name);
      projectSelectorList.append(label);
    }
  }

  function openProjectSelector() {
    renderProjectSelector();
    projectSelector.showModal();
  }

  function applyProjectSelection() {
    selectedProjectNames = new Set(projectCheckboxes()
      .filter((checkbox) => checkbox.checked)
      .map((checkbox) => checkbox.value));
    saveProjectSelection(selectedProjectNames);
    projectSelector.close();
    updateProjectFilterButton();
    update();
  }

  /** Find a record by its ref, also when edits above it moved it to another line. */
  function findRecord(ref) {
    const all = currentSnapshot.projects.flatMap((project) => project.records.map((record) => ({ record, project: project.name })));
    const withoutLine = (value) => value.split("-").toSpliced(1, 1).join("-");
    const moved = all.filter(({ record }) => withoutLine(record.ref) === withoutLine(ref));
    return all.find(({ record }) => record.ref === ref) ?? (moved.length === 1 ? moved[0] : null);
  }

  let toastTimer = null;

  function showToast(value, { isError = false } = {}) {
    toast.textContent = value;
    toast.classList.toggle("is-error", isError);
    toast.classList.add("visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("visible"), isError ? 6000 : 3000);
  }

  function recordOf(card) {
    const project = currentColumns.find((item) => item.name === card.dataset.project);
    return project.records[Number(card.dataset.index)];
  }

  let isChangingOnBoard = false;

  /** Save a change made without opening the card. Returns whether it worked. */
  async function saveOnBoard(record, change, message) {
    if (isChangingOnBoard) return false;
    isChangingOnBoard = true;
    try {
      const result = await postChange({ ...change, action: "save", ref: record.ref });
      keyboard.follow(record.ref, result.ref);
      setSnapshot(result.snapshot, { ownRefs: [record.ref, result.ref] });
      showToast(message);
      return result;
    } catch (exception) {
      showToast(exception.message, { isError: true });
      return null;
    } finally {
      isChangingOnBoard = false;
    }
  }

  async function changeStatusOnBoard(record, status) {
    if (record.status === status) return;
    const result = await saveOnBoard(record, { status }, "\u2713 Changed to " + status + ". Press u to undo");
    if (result) statusHistory.push({ ref: result.ref, before: record });
  }

  async function undoStatus() {
    const last = statusHistory.at(-1);
    if (!last) {
      showToast("Nothing to undo");
      return;
    }
    const current = findRecord(last.ref)?.record;
    if (!current) {
      statusHistory.pop();
      showToast("That item has changed since, so its status was not undone", { isError: true });
      return;
    }
    const { before } = last;
    const change = { status: before.status };
    if (before.text !== current.text) change.text = before.text;
    if (before.rawBody !== current.rawBody) {
      change.body = before.rawBody;
      change.expectedBody = current.rawBody;
    }
    const result = await saveOnBoard(current, change, "\u2713 Changed back to " + before.status);
    if (!result) return;
    statusHistory.pop();
    // An older change of the same item must find it under its new ref.
    statusHistory.forEach((item) => { if (item.ref === current.ref || item.ref === before.ref) item.ref = result.ref; });
    const restored = findRecord(result.ref);
    if (restored) keyboard.select(restored.project, result.ref);
    keyboard.restore();
  }

  function fillSuggestions() {
    const records = currentSnapshot.projects.flatMap((project) => project.records);
    const fill = (selector, values) => {
      const options = [...new Set(values)].sort().map((value) => new Option(value, value));
      document.querySelector(selector).replaceChildren(...options);
    };
    fill("#type-options", records.flatMap((record) => record.metadata.type ?? []));
    fill("#tag-options", records.flatMap((record) => Object.keys(record.metadata)).filter((name) => !["eta", "type", "done"].includes(name)));
  }

  /** Make the open detail dialog editable. Returns what the dialog needs to know before it closes. */
  function bindDetailEditing(node, initialRecord, projectName) {
    const form = node.querySelector(".detail-edit");
    const leave = form.querySelector(".edit-leave");
    let record = initialRecord;
    let isBusy = false;

    const run = async (change) => {
      if (isBusy) return null;
      isBusy = true;
      const focused = document.activeElement;
      editor.setBusy(true);
      try {
        const result = await postChange({ ...change, ref: record.ref });
        keyboard.follow(record.ref, result.ref);
        setSnapshot(result.snapshot, { ownRefs: [record.ref, result.ref] });
        return result;
      } catch (exception) {
        editor.showError(exception.message);
        return null;
      } finally {
        isBusy = false;
        editor.setBusy(false);
        if (modal.contains(focused)) focused.focus();
      }
    };

    // Redraw what surrounds the form, so that input and focus in the form survive.
    const showRecord = (nextRecord) => {
      record = nextRecord;
      const fresh = createDetailNode(record, projectName);
      for (const selector of [".detail-header", ".detail-meta", ".detail-progress-slot", ".detail-metadata"]) {
        node.querySelector(selector).replaceWith(fresh.querySelector(selector));
      }
      for (const selector of [".detail-checklist ul", ".detail-body"]) {
        node.querySelector(selector).replaceChildren(...fresh.querySelector(selector).childNodes);
      }
      bindChecklist(node, record, toggleEntry);
      bindStatus();
      modal.classList.remove("BLOCKED", "WIP", "TODO", "DONE");
      modal.classList.add(record.status);
      showClaim();
    };

    const toggleEntry = async (index, done) => {
      const result = await run({ action: "check", index, done });
      if (!result) return;
      showRecord(findRecord(result.ref).record);
      editor.setChanged(record);
      editor.showSaved("\u2713 Checklist saved");
      node.querySelectorAll(".mark-toggle")[index].focus();
    };

    const changeStatus = async (status) => {
      if (status === record.status) return;
      const result = await run({ action: "save", status });
      if (!result) return;
      showRecord(findRecord(result.ref).record);
      editor.setChanged(record);
      editor.showSaved("\u2713 Changed to " + record.status);
    };

    const menu = node.querySelector(".status-menu");
    const options = [...menu.querySelectorAll("button")];

    /** Turn the status in the header into a button that opens the menu. */
    function bindStatus() {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "detail-status";
      button.textContent = record.status;
      button.title = "Change status";
      button.setAttribute("aria-haspopup", "menu");
      button.setAttribute("aria-label", "Status " + record.status + ". Change status");
      button.popoverTargetElement = menu;
      node.querySelector(".detail-status").replaceWith(button);
    }

    for (const option of options) {
      option.onclick = async () => {
        menu.hidePopover();
        await changeStatus(option.dataset.status);
        node.querySelector(".detail-status")?.focus();
      };
    }
    // Before rather than after it opens, so that the menu is in place and has focus from the start.
    menu.addEventListener("beforetoggle", (event) => {
      if (event.newState !== "open") return;
      const box = node.querySelector(".detail-status").getBoundingClientRect();
      menu.style.left = box.left + "px";
      menu.style.top = box.bottom + 4 + "px";
      for (const option of options) {
        const isCurrent = option.dataset.status === record.status;
        option.setAttribute("aria-checked", String(isCurrent));
        option.autofocus = isCurrent;
      }
    });
    menu.addEventListener("keydown", (event) => {
      const step = { ArrowDown: 1, ArrowUp: -1, j: 1, k: -1 }[event.key];
      if (!step) return;
      event.preventDefault();
      const enabled = options.filter((option) => !option.disabled);
      enabled[(enabled.indexOf(document.activeElement) + step + enabled.length) % enabled.length].focus();
    });

    const editor = createItemEditor(form, record, {
      onStatus: changeStatus,
      onSave: async (change) => {
        const result = await run(change);
        if (!result) return false;
        showRecord(findRecord(result.ref).record);
        editor.setSaved(record);
        editor.showSaved("\u2713 Saved");
        return true;
      }
    });

    const claimButton = form.querySelector(".detail-claim");
    /** Claim, release or take over, depending on who has the item. */
    function showClaim() {
      const claimant = claimantOf(record);
      const isMine = Boolean(claimant) && isSameName(claimant, currentUser);
      claimButton.textContent = !claimant ? "Claim" : isMine ? "Release" : "Take over";
      claimButton.title = !claimant ? "Claim this item as " + currentUser
        : isMine ? "Remove your claim" : "Claimed by " + claimant + ". Take it over as " + currentUser;
    }
    showClaim();
    claimButton.onclick = async () => {
      const claimant = claimantOf(record);
      const isMine = Boolean(claimant) && isSameName(claimant, currentUser);
      const result = await run({ action: isMine ? "unclaim" : "claim", force: Boolean(claimant) && !isMine });
      if (!result) return;
      showRecord(findRecord(result.ref).record);
      editor.setChanged(record);
      editor.showSaved(isMine ? "\u2713 Released" : "\u2713 Claimed as " + currentUser);
    };

    const removeButton = form.querySelector(".detail-remove");
    removeButton.onclick = async () => {
      if (!removeButton.classList.contains("confirming")) {
        removeButton.classList.add("confirming");
        removeButton.textContent = "Delete for good?";
        return;
      }
      if (!await run({ action: "remove" })) return;
      closeDetail({ force: true });
      showToast("\u2713 Deleted from " + projectName);
    };

    form.querySelector(".leave-stay").onclick = () => { leave.hidden = true; };
    form.querySelector(".leave-discard").onclick = () => closeDetail({ force: true });
    form.querySelector(".leave-save").onclick = async () => {
      if (await editor.save()) {
        closeDetail({ force: true });
        showToast("\u2713 Saved");
      } else {
        leave.hidden = true;
      }
    };
    // Changing anything answers the question, so take it away.
    form.addEventListener("input", () => { leave.hidden = true; });

    bindChecklist(node, record, toggleEntry);
    bindStatus();
    // The page must be in place before the notes can be measured.
    for (const section of node.querySelectorAll(".detail-checklist, .detail-notes")) section.hidden = false;
    editor.setChanged(record);
    return {
      isDirty: () => editor.isDirty(),
      isEditing: () => editor.isEditing(),
      save: () => editor.save(),
      remove() {
        removeButton.click();
        removeButton.focus();
      },
      /** Handle a single-letter shortcut. Returns whether there was one. */
      press(letter) {
        const commands = {
          e: () => form.querySelector(".edit-toggle").click(),
          n: () => editor.editNotes(),
          c: () => editor.editChecklist(),
          s: () => node.querySelector(".detail-status").click()
        };
        if (commands[letter]) commands[letter]();
        else if (STATUS_KEYS[letter]) changeStatus(STATUS_KEYS[letter]);
        else return false;
        return true;
      },
      askToLeave() {
        form.querySelector(".leave-save").disabled = form.querySelector(".edit-save").disabled;
        leave.hidden = false;
        leave.querySelector(".leave-stay").focus();
        leave.scrollIntoView({ block: "nearest" });
      }
    };
  }

  /** Close the detail dialog, unless that would lose input. */
  function closeDetail({ force = false } = {}) {
    if (!force && openEditor?.isDirty()) {
      openEditor.askToLeave();
      return;
    }
    openEditor = null;
    modal.close();
  }

  /**
   * Shortcuts in an open card. Returns whether the key was one.
   * While something is being edited only saving works, so that a key meant for a field cannot do anything else.
   */
  function pressInCard(event) {
    const canCommand = !isTextField(event.target) && !openEditor.isEditing();
    if ((event.ctrlKey || event.metaKey) && !event.altKey) {
      if (event.key === "Enter") {
        openEditor.save();
        return true;
      }
      if (event.key === "Backspace" && canCommand) {
        openEditor.remove();
        return true;
      }
      return false;
    }
    return !event.altKey && canCommand && openEditor.press(letterOf(event));
  }

  function bindDetailDialog() {
    onClickOutside(modal, () => closeDetail());
    modal.addEventListener("keydown", (event) => {
      // Escape closes the status menu first.
      if (modal.querySelector(".status-menu:popover-open")) return;
      if (openEditor && !event.defaultPrevented && pressInCard(event)) {
        event.preventDefault();
        return;
      }
      if (event.key !== "Escape" || !openEditor?.isDirty()) return;
      event.preventDefault();
      closeDetail();
    });
    modal.addEventListener("cancel", (event) => {
      if (event.target !== modal) return;
      event.preventDefault();
      closeDetail();
    });
    // Browsers can close a dialog without asking, for example with the Android back button.
    modal.addEventListener("close", () => {
      if (!openEditor?.isDirty()) {
        openEditor = null;
        keyboard.restore();
        return;
      }
      modal.showModal();
      openEditor.askToLeave();
    });
    window.addEventListener("beforeunload", (event) => {
      if (openEditor?.isDirty() || hasAddInput()) event.preventDefault();
    });
  }

  function updateAddSources() {
    const project = currentSnapshot.projects.find((item) => item.name === addProject.value);
    const sources = project?.sources ?? [];
    addSource.replaceChildren(...sources.map((source) => new Option(source.label, source.key)));
    addSource.closest("label").hidden = sources.length < 2;
  }

  /**
   * Open the form for a new item. A click says which project is meant. The keyboard
   * only suggests one, or none, so then the project can be chosen.
   */
  function openAddDialog(projectName, { isCertain = false } = {}) {
    const names = projectNames(currentSnapshot);
    if (!names.length) return;
    const suggested = names.length === 1 ? names[0] : projectName;
    const placeholder = new Option("Choose a project", "");
    placeholder.disabled = true;
    addProject.replaceChildren(placeholder, ...names.map((name) => new Option(name, name)));
    addProject.value = suggested ?? "";
    const isChoice = !isCertain && names.length > 1;
    addProject.closest("label").hidden = !isChoice;
    addTitle.textContent = isChoice ? "Add item" : "Add to " + suggested;
    updateAddSources();
    addText.value = "";
    addBody.set("", "dated");
    resetAddCancel();
    addError.textContent = "";
    addDialog.showModal();
    (suggested ? addText : addProject).focus();
  }

  function hasAddInput() {
    return addDialog.open && Boolean(addText.value.trim() || addBody?.isDirty());
  }

  function resetAddCancel() {
    addCancel.textContent = "Cancel";
    addCancel.classList.remove("confirming");
  }

  /** Close the add dialog, asking once when that would lose input. */
  function cancelAdd() {
    if (!hasAddInput() || addCancel.classList.contains("confirming")) {
      addText.value = "";
      addBody.set("", "dated");
      addDialog.close();
      return;
    }
    addCancel.classList.add("confirming");
    addCancel.textContent = "Discard this item?";
  }

  async function submitAdd(event) {
    event.preventDefault();
    const problem = !addProject.value ? "Choose a project." : addText.value.trim() ? addBody.problem() : "Type what needs doing.";
    if (problem) {
      addError.textContent = problem;
      return;
    }
    const submit = addForm.querySelector("[type='submit']");
    submit.disabled = true;
    try {
      const result = await postChange({ action: "add", source: addSource.value, text: addText.value, body: addBody.value() });
      keyboard.select(addProject.value, result.ref);
      setSnapshot(result.snapshot, { ownRefs: [result.ref] });
      addDialog.close();
      showToast("\u2713 Added to " + addProject.value);
    } catch (exception) {
      addError.textContent = exception.message;
    } finally {
      submit.disabled = false;
    }
  }

  function bindEditing() {
    if (!editable) return;
    // A project without open items still needs its column, because that is where you add one.
    hideEmpty.checked = false;
    board.addEventListener("click", (event) => {
      const button = event.target.closest(".column-add");
      if (button) openAddDialog(button.dataset.project, { isCertain: true });
    });
    addForm.onsubmit = submitAdd;
    addBody = createBodyEditor(addForm, { onChange: () => {} });
    addForm.addEventListener("input", resetAddCancel);
    addCancel.onclick = cancelAdd;
    addProject.onchange = updateAddSources;
    addProject.onkeydown = (event) => {
      // Enter confirms the project. Without this it would submit the empty form.
      if (event.key !== "Enter" || event.ctrlKey || !addProject.value) return;
      event.preventDefault();
      addText.focus();
    };
    // Only ask. Discarding takes a deliberate click.
    const askToDiscard = () => {
      if (!addCancel.classList.contains("confirming")) cancelAdd();
      addCancel.focus();
    };
    onClickOutside(addDialog, () => hasAddInput() ? askToDiscard() : addDialog.close());
    addDialog.addEventListener("close", () => keyboard.restore());
    addDialog.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.defaultPrevented) {
        event.preventDefault();
        addForm.requestSubmit();
      } else if (event.key === "Escape" && hasAddInput()) {
        event.preventDefault();
        askToDiscard();
      }
    });
  }

  function show(record, project) {
    const content = createDetailNode(record, project);
    clearChildren(modal);
    modal.classList.toggle("editing", editable);
    if (editable) {
      fillSuggestions();
      openEditor = bindDetailEditing(content, record, project);
    } else {
      content.querySelectorAll(".editor-only").forEach((item) => item.remove());
    }
    modal.append(content);
    modal.classList.remove("dialog-tall");
    modal.classList.remove("BLOCKED", "WIP", "TODO", "DONE");
    modal.classList.add(record.status);
    if (!modal.open) modal.showModal();
    if (modal.scrollHeight + 16 > window.innerHeight) {
      modal.classList.add("dialog-tall");
    }

    requestAnimationFrame(() => {
      const top = modal.getBoundingClientRect().top;
      if (top < 16) {
        window.scrollBy({ top: top - 16, behavior: "smooth" });
      }
    });

    modal.querySelector("#close").onclick = () => closeDetail();
  }

  function bindCards() {
    board.querySelectorAll(".card").forEach((card) => {
      card.onclick = () => {
        keyboard.select(card.dataset.project, card.dataset.ref);
        // Not every browser moves focus on a click.
        card.focus({ preventScroll: true });
        show(recordOf(card), card.dataset.project);
      };
    });
  }

  function renderColumns() {
    clearChildren(board);
    currentColumns.forEach((project) => board.append(createColumnNode(project)));
  }

  function updateBoardState() {
    board.classList.toggle("hide-empty-projects", hideEmpty.checked);
    const visible = hideEmpty.checked
      ? currentColumns.filter((project) => project.records.length > 0)
      : currentColumns;
    boardEmpty.classList.toggle("visible", visible.length === 0);
  }

  function update() {
    try {
      error.textContent = "";
      const isAdvanced = Boolean(advanced && advanced.checked);
      const expression = isAdvanced && search.value.trim();
      // A half-written expression keeps the cards that the last complete one showed.
      const where = expression ? compileWhere(expression) : null;
      document.querySelector("#controls").classList.toggle("advanced", isAdvanced);
      currentColumns = selectedProjectsForSnapshot(currentSnapshot, selectedProjectNames).map((project) => {
        return filterProjectRecords(project, isAdvanced ? [] : getTerms(search), done.checked, limit, where);
      });
      keyboard.beforeRedraw();
      renderColumns();
      updateBoardState();
      bindCards();
      keyboard.afterRedraw();
      requestAnimationFrame(updateIndicator);
    } catch (exception) {
      error.textContent = exception.message;
    }
  }

  function bindControls() {
    bindEditing();
    bindDetailDialog();
    document.querySelector("#help").onclick = keyboard.toggleHelp;
    document.querySelector("#help-prompt").onclick = keyboard.toggleHelp;
    leftIndicator.addEventListener("click", () => scrollByColumn(-1));
    rightIndicator.addEventListener("click", () => scrollByColumn(1));
    board.addEventListener("scroll", updateIndicator, { passive: true });
    window.addEventListener("resize", updateIndicator);
    document.querySelectorAll("[data-eta]").forEach((button) => {
      button.onclick = () => {
        limit = button.dataset.eta ? Number(button.dataset.eta) : null;
        updateEtaButtons(button);
        update();
      };
    });
    search.oninput = () => {
      // Typing $ first turns on the advanced query, and removing it turns it off again.
      const starts = search.value.trimStart().startsWith("$");
      if (advanced && starts !== startsWithDollar) advanced.checked = starts;
      startsWithDollar = starts;
      update();
    };
    if (advanced) advanced.onchange = update;
    if (embedded) {
      refresh.disabled = true;
      refresh.title = "Static dashboards contain embedded snapshot data.";
    } else {
      refresh.onclick = () => refreshData({ manual: true });
    }
    done.onchange = update;
    hideEmpty.onchange = update;
    // A page that never refreshes has no activity to show.
    showActivity.closest("label").hidden = Boolean(embedded);
    showActivity.checked = loadShowActivity();
    showActivity.onchange = () => saveShowActivity(showActivity.checked);
    projectFilter.onclick = openProjectSelector;
    projectSelectAll.onclick = () => {
      projectCheckboxes().forEach((checkbox) => { checkbox.checked = true; });
    };
    projectSelectNone.onclick = () => {
      projectCheckboxes().forEach((checkbox) => { checkbox.checked = false; });
    };
    projectCancel.onclick = () => projectSelector.close();
    projectApply.onclick = applyProjectSelection;
  }

  /** Show another snapshot. ownRefs name the item that was changed on this board, if any. */
  function setSnapshot(nextSnapshot, { ownRefs = [] } = {}) {
    const previousSnapshot = currentSnapshot;
    const redraw = () => {
      currentSnapshot = nextSnapshot;
      reconcileProjectSelection();
      updateLastUpdated();
      updateProjectFilterButton();
      update();
    };
    // The set, because redraw can replace it when the projects themselves change.
    const projects = selectedProjectNames;
    if (projects && showActivity.checked) activity.show(previousSnapshot, nextSnapshot, { redraw, projects, ownRefs });
    else redraw();
  }

  // Redrawing cuts off animations, so skip it when a background check finds nothing new.
  function hasChanged(nextSnapshot) {
    const content = (value) => JSON.stringify({ ...value, generated: null });
    return content(nextSnapshot) !== content(currentSnapshot);
  }

  let isRefreshing = false;

  async function refreshData({ manual = false } = {}) {
    if (isRefreshing || (!manual && keyboard.isBusy())) return;
    isRefreshing = true;
    if (manual) refresh.disabled = true;
    try {
      const snapshot = await loadData();
      if (!manual && keyboard.isBusy()) return;
      if (snapshot && (manual || hasChanged(snapshot))) {
        setSnapshot(snapshot);
      } else if (snapshot) {
        currentSnapshot.generated = snapshot.generated;
        updateLastUpdated();
        error.textContent = "";
      }
    } catch (exception) {
      error.textContent = exception.message;
    } finally {
      isRefreshing = false;
      refresh.disabled = false;
    }
  }

  return { bindControls, refreshData, setSnapshot, update };
}

function render(snapshot) {
  const controller = createBoardController(snapshot);
  controller.bindControls();
  // pstatus board puts its search words here, as ?q= or in the page, to start with.
  const initialSearch = new URLSearchParams(location.search).get("q") ?? window.PSTATUS_INITIAL_SEARCH;
  if (initialSearch) document.querySelector("#search").value = initialSearch;
  controller.setSnapshot(snapshot);
  const watchInterval = Number(new URLSearchParams(location.search).get("watch")) || (editable ? editRefreshSeconds : 0);
  if (!embedded && watchInterval > 0) {
    setInterval(() => controller.refreshData(), watchInterval * 1000);
  }
}

loadData().then(render).catch((error) => {
  document.querySelector("#error").textContent = error.message;
});
`;

const srcDir = path.dirname(fileURLToPath(import.meta.url));
const assetPromise = Promise.all([
  readFile(path.join(srcDir, "dashboard.html"), "utf8"),
  readFile(path.join(srcDir, "dashboard.css"), "utf8"),
  readFile(path.join(srcDir, "dashboard-editor.js"), "utf8"),
  readFile(path.join(srcDir, "dashboard-keys.js"), "utf8"),
  readFile(path.join(srcDir, "dashboard-activity.js"), "utf8"),
  readFile(createRequire(import.meta.url).resolve("dtl-js/src/js/dist/dtl-transform-browser.min.js"), "utf8")
]).then(([template, css, editor, keys, activity, dtl]) => ({ template, css, editor, keys, activity, dtl }));

function escapeReplacement(value) {
  return value.replaceAll("$", "$$$$");
}

/**
 * The dashboard page. `advanced` includes DTL for the advanced query; files to share leave it out to stay small.
 */
export async function dashboardHtml(snapshot = null, config = {}, { editable = false, advanced = true, user = null, search = "" } = {}) {
  const { template, css, editor, keys, activity, dtl } = await assetPromise;
  const safe = (value) => JSON.stringify(value).replace(/</g, "\\u003c");
  const embeddedData = (snapshot ? `<script>window.PSTATUS_EMBEDDED_DATA=${safe(snapshot)}</script>` : "") + (search ? `<script>window.PSTATUS_INITIAL_SEARCH=${safe(search)}</script>` : "");
  const pageTitle = config.pageTitle || "PStatus";
  const customCss = config.customCss || "";
  const runtimeScript = script.replace("__PSTATUS_DATA_FILE__", config.dataFileName || "pstatus-data.json")
    .replace("__PSTATUS_EDITABLE__", String(editable))
    .replace("__PSTATUS_USER__", () => JSON.stringify(user).replace(/</g, "\\u003c"));
  // The forms use the same code as the command line, so both always agree on what is a tag or an entry.
  const shared = [isMetadataToken, splitMetadata, encodeTagValue, decodeTagValue, parseBody, composeBody, bodyProblem].join("\n");
  const editorScript = editable ? `<script>${shared}\n${editor}</script>` : "";
  const page = advanced ? template.replace(/[ \t]*<!-- \/?advanced -->\n/g, "") : template.replace(/[ \t]*<!-- advanced -->[^]*?<!-- \/advanced -->\n/g, "");
  const dtlScript = advanced ? `<script>${dtl.replace(/<\/(script)/gi, "<\\/$1")}</script>` : "";
  return page
    .replaceAll("{{PAGE_TITLE}}", escapeReplacement(pageTitle))
    .replace("{{STYLES}}", `${css}\n${customCss}`)
    .replace("{{EMBEDDED_DATA}}", embeddedData)
    .replace("{{DTL_SCRIPT}}", () => dtlScript)
    .replace("{{KEYS_SCRIPT}}", () => `${keys}\n${activity}`)
    .replace("{{EDITOR_SCRIPT}}", () => editorScript)
    .replace("{{SCRIPT}}", () => runtimeScript);
}
