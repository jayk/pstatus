/* Browser code for the item forms. It is only included in editable dashboards, after the functions from parser.js and body.js. */

const TAG_NAME = /^[A-Za-z][A-Za-z0-9_-]*$/;
const ETA_VALUE = /^(?:\d+(?:\.\d+)?h)?(?:\d+m)?$/i;

function tokenName(token) {
  return token.slice(0, token.indexOf(":"));
}

/** The value as people read it: one written as ?Jay%20Kuri is Jay Kuri. */
function tokenValue(token) {
  return decodeTagValue(token.slice(token.indexOf(":") + 1));
}

/**
 * Connect the fields for notes and a checklist inside `root`.
 * `value()` is the text as it will be written to the file.
 */
function createBodyEditor(root, { onChange }) {
  const notes = root.querySelector("textarea");
  const rows = root.querySelector(".edit-entries");
  const addButton = root.querySelector(".edit-add-entry");

  let kind = "dated";
  let body = parseBody("", kind);
  let saved = { raw: "", value: "", notes: "", entries: "" };

  const describeEntries = () => JSON.stringify(body.entries.filter((entry) => entry.text.trim()));

  function addRow(entry, { after = null, focus = false } = {}) {
    const row = document.querySelector("#template-entry-row").content.firstElementChild.cloneNode(true);
    const [done, text] = row.querySelectorAll("input");
    done.checked = entry.done;
    text.value = entry.text;
    done.onchange = () => { entry.done = done.checked; onChange(); };
    text.oninput = () => { entry.text = text.value; onChange(); };
    text.onkeydown = (event) => {
      // Enter continues the list. With Ctrl or Cmd it saves, as in the notes.
      if (event.key !== "Enter" || event.ctrlKey || event.metaKey || event.isComposing) return;
      event.preventDefault();
      if (text.value.trim()) insertEntry(entry, row);
    };
    row.querySelector("button").onclick = () => {
      const next = row.nextElementSibling ?? row.previousElementSibling;
      body.entries.splice(body.entries.indexOf(entry), 1);
      row.remove();
      (next?.querySelector("input[type='text']") ?? addButton).focus();
      onChange();
    };
    if (after) after.after(row);
    else rows.append(row);
    if (focus) text.focus();
  }

  function insertEntry(previous = null, row = null) {
    const entry = { type: "entry", done: false, text: "", lines: [] };
    body.entries.splice(previous ? body.entries.indexOf(previous) + 1 : body.entries.length, 0, entry);
    addRow(entry, { after: row, focus: true });
  }

  const value = () => composeBody(body, kind);

  function fitNotes() {
    notes.style.height = "auto";
    notes.style.height = `${Math.min(notes.scrollHeight + 2, window.innerHeight / 2)}px`;
  }

  notes.oninput = () => {
    body.notes = notes.value;
    fitNotes();
    onChange();
  };
  addButton.onclick = () => insertEntry();
  for (const part of [notes, rows]) {
    part.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      notes.form.requestSubmit();
    });
  }

  return {
    value,
    isDirty: () => value() !== saved.value,
    isMixed: () => body.mixed,
    hasNotes: () => Boolean(saved.notes),
    problem: () => bodyProblem(value()),
    focusNotes() {
      fitNotes();
      notes.focus({ preventScroll: true });
      notes.scrollIntoView({ block: "nearest" });
    },
    fitNotes,
    /** Focus one entry, or start a new one. */
    focusEntry(index = null) {
      const input = index === null ? null : rows.querySelectorAll("input[type='text']")[index];
      if (input) input.focus();
      else insertEntry();
    },
    /** Take over a newly saved body. A part with unsaved input keeps that input. */
    rebase(raw) {
      if (raw === saved.raw) return;
      const draft = {
        notes: body.notes === saved.notes ? null : body.notes,
        entries: describeEntries() === saved.entries ? null : body.entries
      };
      this.set(raw, kind);
      if (draft.notes !== null) body.notes = notes.value = draft.notes;
      if (draft.entries) {
        body.entries = draft.entries;
        rows.replaceChildren();
        for (const entry of body.entries) addRow(entry);
      }
    },
    set(raw, nextKind) {
      kind = nextKind;
      body = parseBody(raw, kind);
      // Compare with the text as this form writes it, so that spacing alone never counts as a change.
      saved = { raw, value: value(), notes: body.notes, entries: describeEntries() };
      notes.value = body.notes;
      rows.replaceChildren();
      for (const entry of body.entries) addRow(entry);
    }
  };
}

/**
 * Connect the form to one record. The full text is the source of truth: the other
 * controls only rewrite parts of it, and typing in it updates them. The checklist and
 * the notes are shown as text until someone clicks them.
 */
function createItemEditor(form, initialRecord, { onSave, onStatus }) {
  const find = (selector) => form.querySelector(selector);
  const fieldset = find("fieldset");
  const description = find("[name='description']");
  const text = find("[name='text']");
  const named = { eta: find("[name='eta']"), type: find("[name='type']") };
  const tagRows = find(".edit-tag-rows");
  const problem = find(".edit-problem");
  const error = find(".detail-error");
  const message = find(".edit-message");
  const saveButton = find(".edit-save");
  const undoButton = find(".edit-undo");
  const toggleButton = find(".edit-toggle");
  const controls = find(".edit-controls");
  const checklist = find(".detail-checklist");
  const notes = find(".detail-notes");
  const notesView = find(".detail-body");
  const bodyEditor = createBodyEditor(form, { onChange: () => update() });
  const statusButtons = [...form.querySelectorAll("[data-status]")];

  let record = initialRecord;
  const open = { controls: false, checklist: false, notes: false };
  // Tags in file order. `input` links a tag to the control that shows it.
  let tags = [];

  function readText() {
    const { title, tokens } = splitMetadata(text.value);
    tags = tokens.map((token) => ({ name: tokenName(token), value: tokenValue(token), control: null }));
    description.value = title;
    for (const [name, input] of Object.entries(named)) {
      // When a tag is repeated, the last one counts, as it does everywhere in pstatus.
      const tag = tags.findLast((item) => item.name.toLowerCase() === name);
      input.value = tag?.value ?? "";
      if (tag) tag.control = name;
    }
    tagRows.replaceChildren(...tags.filter((tag) => !tag.control).map(createTagRow));
  }

  function createTagRow(tag) {
    const row = document.querySelector("#template-tag-row").content.firstElementChild.cloneNode(true);
    const [name, value] = row.querySelectorAll("input");
    name.value = tag.name;
    value.value = tag.value;
    name.oninput = () => { tag.name = name.value.trim(); writeText(); };
    value.oninput = () => { tag.value = value.value.trim(); writeText(); };
    row.querySelector("button").onclick = () => {
      tags.splice(tags.indexOf(tag), 1);
      row.remove();
      writeText();
      find(".edit-add-tag").focus();
    };
    return row;
  }

  function isEmpty(tag) {
    return !tag.name && !tag.value;
  }

  // Any value can be written, because one with spaces or colons is encoded.
  function isValidTag(tag) {
    if (!TAG_NAME.test(tag.name) || !tag.value) return false;
    const { title, tokens } = splitMetadata(`x ${tag.name}:${encodeTagValue(tag.value)}`);
    return title === "x" && tokens.length === 1;
  }

  function writeText() {
    const complete = tags.filter(isValidTag).map((tag) => `${tag.name}:${encodeTagValue(tag.value)}`);
    text.value = [description.value.trim(), ...complete].filter(Boolean).join(" ");
    update();
  }

  function setNamedTag(name, value) {
    const tag = tags.find((item) => item.control === name);
    if (tag && value) tag.value = value;
    else if (tag) tags.splice(tags.indexOf(tag), 1);
    else if (value) tags.push({ name: name === "eta" ? "ETA" : name, value, control: name });
    writeText();
  }

  function findProblem() {
    if (!text.value.trim() || !description.value.trim()) return "The item needs a description.";
    const invalid = tags.find((tag) => !isEmpty(tag) && !isValidTag(tag));
    if (!invalid) return bodyEditor.problem();
    if (!invalid.name || !invalid.value) return "Give each tag both a name and a value.";
    if (!TAG_NAME.test(invalid.name)) return `"${invalid.name}" cannot be a tag name. Use letters, digits, - and _, starting with a letter.`;
    return `"${invalid.value}" cannot be a tag value.`;
  }

  function isTextDirty() {
    return text.value.trim() !== record.text || tags.some((tag) => !isEmpty(tag) && !isValidTag(tag));
  }

  function isDirty() {
    return isTextDirty() || bodyEditor.isDirty();
  }

  function update() {
    const dirty = isDirty();
    const currentProblem = dirty ? findProblem() : "";
    problem.textContent = currentProblem;
    error.textContent = "";
    saveButton.disabled = !dirty || Boolean(currentProblem);
    saveButton.classList.toggle("primary", dirty);
    undoButton.hidden = !dirty;
    form.classList.toggle("is-dirty", dirty);
    if (dirty) setMessage("Unsaved changes", "unsaved");
    else if (message.dataset.kind === "unsaved") setMessage("", "");

    const eta = named.eta.value;
    find(".edit-eta-note").hidden = !eta || ETA_VALUE.test(eta);
    for (const button of statusButtons) {
      const isCurrent = button.dataset.status === record.status;
      button.classList.toggle("active", isCurrent);
      button.setAttribute("aria-pressed", String(isCurrent));
    }
  }

  function setMessage(value, kind) {
    message.textContent = value;
    message.dataset.kind = kind;
  }

  /** Show each part either as text or as fields. */
  function showParts() {
    const hasEntries = record.checklist.length > 0;
    const isMixed = bodyEditor.isMixed();

    controls.hidden = !open.controls;
    toggleButton.setAttribute("aria-expanded", String(open.controls));
    toggleButton.textContent = open.controls ? "Close editor" : "Edit";

    // Mixed notes contain the entries, so they replace the checklist while they are edited.
    checklist.hidden = isMixed && open.notes;
    checklist.querySelector("h3").hidden = !hasEntries && !open.checklist;
    checklist.querySelector("ul").hidden = !hasEntries || open.checklist;
    checklist.querySelector(".checklist-edit").hidden = !open.checklist;
    const addEntry = checklist.querySelector(".quick-add");
    addEntry.hidden = open.checklist;
    addEntry.textContent = hasEntries ? "+ Add entry" : "+ Add checklist";

    const hasNotes = bodyEditor.hasNotes();
    notes.querySelector("h3").hidden = !hasNotes && !open.notes;
    notesView.hidden = !hasNotes || open.notes;
    notes.querySelector(".notes-edit").hidden = !open.notes;
    notes.querySelector(".edit-mixed").hidden = !isMixed;
    notes.querySelector(".quick-add").hidden = hasNotes || open.notes;
  }

  function editNotes() {
    open.notes = true;
    showParts();
    bodyEditor.focusNotes();
  }

  function editChecklist(index = null) {
    if (bodyEditor.isMixed()) {
      editNotes();
      return;
    }
    open.checklist = true;
    showParts();
    bodyEditor.focusEntry(index);
  }

  function setAllOpen(value) {
    open.controls = value;
    // Unsaved input stays visible.
    const keep = !value && bodyEditor.isDirty();
    open.notes = value || (open.notes && keep);
    open.checklist = (value && !bodyEditor.isMixed()) || (open.checklist && keep);
    showParts();
    if (value) bodyEditor.fitNotes();
  }

  function reset() {
    text.value = record.text;
    bodyEditor.set(record.rawBody, record.kind);
    readText();
    showParts();
    update();
  }

  /** Carry unsaved text over to a record whose own text changed, which a new status can do. */
  function rebaseText(previous) {
    if (record.text === previous.text) return;
    const isDone = (tag) => tag.name.toLowerCase() === "done";
    const added = splitMetadata(record.text).tokens
      .map((token) => ({ name: tokenName(token), value: tokenValue(token), control: null }))
      .filter(isDone);
    tags = [...tags.filter((tag) => !isDone(tag)), ...added];
    tagRows.replaceChildren(...tags.filter((tag) => !tag.control).map(createTagRow));
    writeText();
  }

  for (const button of statusButtons) button.onclick = () => onStatus(button.dataset.status);

  notesView.addEventListener("click", () => {
    // Selecting text to copy it is not a request to edit.
    if (window.getSelection().isCollapsed) editNotes();
  });
  notesView.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    editNotes();
  });
  notesView.tabIndex = 0;
  notesView.setAttribute("role", "button");
  notesView.setAttribute("aria-label", "Notes. Activate to edit");
  notesView.title = "Click to edit";
  notes.querySelector(".quick-add").onclick = editNotes;

  checklist.querySelector(".quick-add").onclick = () => editChecklist();
  checklist.querySelector("ul").addEventListener("click", (event) => {
    const entry = event.target.closest(".checklist-text")?.closest("li");
    if (entry && window.getSelection().isCollapsed) editChecklist([...entry.parentElement.children].indexOf(entry));
  });

  form.addEventListener("keydown", (event) => {
    // Escape first leaves a field that was opened by a click, as long as nothing would be lost.
    if (event.key !== "Escape" || open.controls || isDirty()) return;
    const part = open.notes && event.target.closest(".notes-edit") ? "notes" : open.checklist && event.target.closest(".checklist-edit") ? "checklist" : null;
    if (!part) return;
    event.preventDefault();
    event.stopPropagation();
    open[part] = false;
    bodyEditor.set(record.rawBody, record.kind);
    showParts();
    toggleButton.focus({ preventScroll: true });
  });

  toggleButton.onclick = () => {
    setAllOpen(!open.controls);
    if (!open.controls) return;
    controls.scrollIntoView({ block: "nearest" });
    description.focus({ preventScroll: true });
  };
  text.oninput = () => {
    readText();
    update();
  };
  description.oninput = writeText;
  named.eta.oninput = () => setNamedTag("eta", named.eta.value.replace(/\s+/g, ""));
  named.type.oninput = () => setNamedTag("type", named.type.value.trim());
  // A description that ends in name:value has become a tag, so show it as one when the field is left.
  description.onchange = () => {
    if (splitMetadata(description.value).tokens.length) readText();
    update();
  };
  find(".edit-add-tag").onclick = () => {
    const tag = { name: "", value: "", control: null };
    tags.push(tag);
    const row = createTagRow(tag);
    tagRows.append(row);
    row.querySelector("input").focus();
  };
  undoButton.onclick = () => {
    open.notes = open.controls;
    open.checklist = open.controls && !parseBody(record.rawBody, record.kind).mixed;
    reset();
    toggleButton.focus({ preventScroll: true });
  };

  async function save() {
    if (saveButton.disabled) return false;
    const change = { action: "save" };
    if (text.value.trim() !== record.text) change.text = text.value;
    if (bodyEditor.isDirty()) {
      change.body = bodyEditor.value();
      change.expectedBody = record.rawBody;
    }
    return onSave(change);
  }

  form.onsubmit = (event) => {
    event.preventDefault();
    save();
  };

  reset();

  return {
    isDirty,
    isEditing: () => open.controls || open.checklist || open.notes || isDirty(),
    save,
    editNotes,
    editChecklist,
    hasUnsavedBody: () => bodyEditor.isDirty(),
    /** Show the record after everything was saved. */
    setSaved(nextRecord) {
      const wasInNotes = open.notes && !open.controls;
      record = nextRecord;
      Object.assign(open, { controls: false, checklist: false, notes: false });
      reset();
      (wasInNotes && !notesView.hidden ? notesView : toggleButton).focus({ preventScroll: true });
    },
    /** Show the record after one part was saved. Unsaved input in other parts stays. */
    setChanged(nextRecord) {
      const previous = record;
      const wasDirty = isTextDirty();
      record = nextRecord;
      if (wasDirty) rebaseText(previous);
      else {
        text.value = record.text;
        readText();
      }
      bodyEditor.rebase(record.rawBody);
      showParts();
      update();
    },
    setBusy(isBusy) {
      fieldset.disabled = isBusy;
    },
    showSaved(value) {
      setMessage(isDirty() ? `${value}. Other changes are not saved yet.` : value, isDirty() ? "unsaved" : "saved");
    },
    showError(value) {
      error.textContent = value;
    }
  };
}
