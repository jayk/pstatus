# pstatus

Keep each project's tasks in a Markdown file in its own repository, and see them all in one place.

`pstatus` reads the status files in your projects, usually `STATUS.md`, and works with the to-do items it finds there: it lists and searches them, adds them, starts, claims and finishes them, and shows them on a board in your browser. Everything else in the files is left exactly as you wrote it. Your status file stays yours, to fill with notes, decisions and plans as you please, and `pstatus` still works with it. There is no account, no database and nothing to host.

![pstatus dashboard screenshot](https://raw.githubusercontent.com/jayk/pstatus/master/examples/pstatus-screenshot.png)

## One person, a team, or a group of agents

- **On your own**, it is a to-do list that lives next to the code it is about, and one view over every project you work on.
- **In a team**, the status file is committed with the code, so everyone sees the same list, changes go through the same reviews, and a claim says who is on what.
- **With coding agents**, the same files become a shared task list. Agents [claim items](#working-with-agents) so that no two take the same one, keep their notes in them, and you watch them work on the board.

It does not do notifications, permissions or reporting.

## Install

Requires Node.js 20 or later.

```sh
npm install -g pstatus-js     # or: yarn global add pstatus-js
```

## Try it

```console
$ cd ~/src/api
$ pstatus init
Created STATUS.md with an example item.
$ pstatus add "Test signup process" ETA:30m type:test
Added A2 to STATUS.md: Test signup process  (tags: eta:30m type:test)

$ pstatus
api  STATUS.md
  A1  2026-12-21  TODO     Replace this example with your first item (1/2)  eta:30m type:example
  A2  2026-12-21  TODO     Test signup process  eta:30m type:test

$ pstatus A1 rm          # remove the example, so the item after it becomes A1
$ pstatus eta:30m        # what fits in half an hour?
$ pstatus A1 wip         # start it
$ pstatus A1 done        # finish it
$ pstatus board --edit -o   # or do all of this in the browser
```

Every command has the same shape:

```
pstatus [query] [action [args]] [options]
```

The query says which items, and the action what to do with them: `pstatus A1 done`, `pstatus all type:test`, `pstatus --project pan next claim`. Without an action, `pstatus` shows the items: in full for one item, as a list for more.

## The status file

A status file is ordinary Markdown, divided into parts by `---` lines: three dashes at the start of a line, with nothing after them but spaces. The rule for what `pstatus` reads is one line long: **a part whose first line starts with a date belongs to `pstatus`, and every other part is yours.**

### A simple item

```markdown
---
2026-12-19 TODO: Write release notes
```

A date, a status and a title. That is a whole item.

### A complete item

```markdown
---
2026-12-19 WIP: Write release notes ETA:1h type:docs claimed:jay id:REL-NOTES

Describe the work here. Notes can span several lines, and hold
links, code, tables or anything else Markdown has.

- [x] Gather changes
- [ ] Draft the notes
  - [ ] Ask the API team about the breaking change
```

Tags go at the end of the first line. The lines below it, up to the next `---`, are the item's notes, and its checklist shows progress, as `(1/2)` here.

### A checklist of items

When you have several small items, one part can hold them all:

```markdown
---
2026-12-20 CHECKLIST: Launch prep type:release

- [ ] Test the signup page ETA:30m
  - [x] Happy path
  - [ ] Wrong password
- [W] Write the announcement claimed:jay
- [B] Update the DNS records
- [x] Pick a date
```

Each line that starts with `- [ ]` at the left edge is an item of its own, with its own name, and the box says its status:

| Box | Status |
|---|---|
| `[ ]` | TODO |
| `[W]` | WIP |
| `[B]` | BLOCKED |
| `[X]` | DONE |

Case does not matter. After the box, a line is written like the first line of an item: the title, then any tags. Each item gets the date and the tags of the `CHECKLIST` line, and its title as a `task_group` tag, so `pstatus task_group:Launch` finds them all. Tags on the item's own line win over those. `id` is not passed on, because it names one item. The lines indented below an item are its notes and checklist. Lines between the `CHECKLIST` line and the first item are yours.

### Everything else is yours

```markdown
# My project

Why this project exists, and anything else you want at the top.

---
2026-12-19 TODO: Write release notes

---
## Decisions

- 2026-12-01: Releases go out on Tuesdays.
- See the design document in docs/release.md.
```

Here `pstatus` reads one item. The heading at the top and the Decisions part are yours: `pstatus` does not show them and never changes them. Keep design notes, meeting minutes, links or tables in the same file as your tasks.

### The rules in detail

The first line of an item, or of a checklist item after its box:

- **Statuses** are `TODO`, `WIP`, `BLOCKED` and `DONE`, in any case. Finishing an item adds a `done:YYYY-MM-DD` tag, and reopening it removes the tag.
- **Tags** are `name:value` at the end of the line, such as `type:docs` or `priority:high`. Any name works, and you can search for them. `ETA:` understands `30m`, `1h`, `1.5h` and `2h30m`. `id:` gives an item a [name of its own](#item-names), `needs:` names items that must be done [first](#the-next-item), and `claimed:` says who is [working on it](#claim-an-item).
- **A value with spaces** or other unusual characters is URL-encoded after a `?`, as in `owner:?Jay%20Kuri`. `pstatus tag` and the board write it that way when needed, and everything shows it decoded.

A few things to know:

- **The date comes first, at the start of the line**, as `YYYY-MM-DD`. A colon after it, as in `2026-12-19: TODO:`, is fine too. A part that starts with a date but is not a valid item, such as `2026-13-45 TODO: ...` or `2026-12-19 Meeting notes`, is reported in a warning and left alone.
- **Notes run until the next `---`.** To write something of your own after an item, put a `---` line before it.
- **Only a `---` at the start of a line starts a new part.** An indented `---` is part of the notes, so `---` in a code block is safe once the block is indented. A `---` at the very start of a line always starts a new part, even inside a fenced code block, so indent it there, or use `***` for a divider.
- **The first `# heading`** names the project, unless the configuration names it.
- **A status file is found by its name**: the first of `STATUS.md`, `TODO.md`, `.pstatus.md`, `.todo` and `.pstatus` in a directory. The [configuration](#configuration) can change that.

New items go to the end of the file. When `pstatus` changes an item, it changes only that item's lines, and keeps the rest of the file, its spacing and its line endings as they were. Changing a checklist item changes only its own line, so `pstatus A3 untag type` refuses a tag that the item gets from its `CHECKLIST` line.

## Common actions

### Item names

Every item has a name such as `A2`: the letter is its status file and the number its place in that file. `web/2` is the same item, when `web` is the file's project, and an `id:` tag gives it a name that never changes. Names work from anywhere, and come before the action, as in `pstatus A2 done`. [More about names](#item-names-in-detail).

### See what there is

```sh
pstatus                  # the open items of the project you are in
pstatus A2               # one item, with its notes
pstatus A2 A5            # a list of these items
pstatus login type:test  # search: every word must match
pstatus --done           # include finished items
```

With one item, `pstatus` shows it in full, and with more it lists them. `show` and `list` say which you want: `pstatus A2 list` is one line. [Searching](#searching) has the details, and much more.

### Add, start and finish

```sh
pstatus add "Fix the login page" ETA:15m type:bug   # add an item at the end of the status file
pstatus A2 wip           # also: todo, blocked, done
pstatus A2 done          # adds done:<today>
pstatus A2 A3 web/1 done # several items at once
```

### Claim an item

```sh
pstatus A2 claim         # A2 gets claimed:<you>, and becomes WIP if it was TODO or BLOCKED
pstatus A2 unclaim       # give it back; the status stays as it is
```

- **Who you are** comes from `--as`, then `PSTATUS_USER`, then `user` in the configuration, then git's `user.name`, then your login name.
- **Someone else's claim** is never taken over or given back without `--force`. The error names every item that is in the way, and nothing is changed.
- **Other changes** to someone else's item, such as `done`, go ahead with a warning. With `PSTATUS_FAIL_EDIT_ON_CLAIMED=1`, or `"fail_edit_on_claimed": true` in the configuration, they are refused unless you add `--force`.
- **A finished item keeps its claim**, as a record of who did it.

### Tags, titles and removing

```sh
pstatus A2 tag owner Jay Kuri   # set a tag, replacing any with that name
pstatus A2 untag owner          # remove it
pstatus A2 title "New title"    # change the title; its tags stay
pstatus A2 rm                   # remove the item and its notes
pstatus A2 edit                 # open the status file in your editor, at A2
```

After `add`, `title`, `tag` and `untag`, every word is text, so put options such as `--dry-run` before them.

`edit` runs `$VISUAL`, or else `$EDITOR`, or else `vi`, as `$EDITOR +LINE file`, which most command-line editors understand. For a graphical editor, set it to one that waits until you close the file, such as `code --wait`. Without a terminal, as in a script, `edit` refuses to start, unless you add `--force`. Notes and anything else you change in the editor, or on the [board](#the-web-dashboard).

### Every project at once

```console
$ pstatus init --global ~/src ~/work
$ pstatus all
api  ~/src/api/STATUS.md
  A1  2026-12-21  TODO     Test signup process  eta:30m type:test
  A2  2026-12-21  TODO     Write release notes  eta:2h

web  ~/work/web/STATUS.md
  B1  2026-12-20  WIP      Landing page  eta:1h

$ pstatus B1 done            # works from any directory
$ pstatus all eta:30m        # anything that fits in 30 minutes, in any project
```

This creates `~/pstatus.conf`, which covers every project below those directories, including ones you add later. Inside a project, plain `pstatus` lists only that project, as `here` does; `all` lists everything.

### One project, from anywhere

```console
$ pstatus all projects
~/src/pan/STATUS.md	pan	pan:0
~/src/api/STATUS.md	api:0	api:Backend
~/work/worker/STATUS.md	api:1

$ pstatus --project pan                  # pan's items, from any directory
$ pstatus --project api                  # both of api's files
$ pstatus --project api:1 next claim     # only the worker's file
$ pstatus --project api:Backend add "Rotate the keys"
```

`--project` names a project, or one of its files in any of the ways that `projects` lists: the project and the file's number counting from 0, or the project and the file's [label](#configuration). Case does not matter, and a name that fits nothing is an error. `add` needs one file, so `pstatus --project api add` asks which. Item names stay the same as without `--project`. Setting `PSTATUS_PROJECT` does the same for every command whose query has no scope of its own, which suits an agent that should stay in one project.

`all`, `here`, `below`, `--project` and `-F` each say which files to use, so a query has at most one of them.

To be told about open items whenever you `cd` into a project, add this to the end of `~/.bashrc`:

```sh
eval "$(pstatus shell-init)"
```

## The web dashboard

The board shows every item as a card in its project, with search, filters, and each item's notes and checklist. It has built-in help: press F1, or the **?** button. `board` is an action, so the query says which projects it shows, and search words become its starting search, which you can clear: `pstatus all board --edit -o`, `pstatus --project pan board`.

### Editable

```sh
pstatus board --edit -o
```

This starts a server on this computer and opens a board of the projects in the query. You can add, change and remove items, and edit their notes and checklists. Changes go straight into the Markdown files. The board looks for changes in the files every few seconds, and warns before it discards an unsaved edit. New items can only go into status files that exist.

The server only listens on `127.0.0.1`. To require a password, which the browser asks for with any user name:

```sh
read -rs PSTATUS_PASSWORD && export PSTATUS_PASSWORD
pstatus board --edit -o
```

Use `--port` to choose another port.

### Activity

A served board, editable or not, shows what changes when it refreshes. It announces that `@agent-web completed 'Fix the login page'`, finished cards leave, and others slide to their new places and light up. Items that you change on the board yourself are not announced. If more than six items change at once, as after a `git checkout`, one message gives their number. Untick **Show activity** to turn it all off. If your system is set to reduce motion, the messages stay and the movement does not happen.

### Read-only

```sh
pstatus board                          # write a board with everything in it, and open it
pstatus board --serve -o               # serve it at http://127.0.0.1:8080/
pstatus board --serve --watch 1 -o     # serve it, and refresh the page every second
pstatus board --static team.html       # write one HTML file to share or commit
```

A served board reads the status files at every refresh, so it always shows them as they are. A file from `--static` contains its data, so you can commit or send it. It leaves out the advanced query to stay small, unless you add `--advanced` or set `"static_advanced": true`.

## Searching

Words in the query search the items: their titles, notes, tags and checklists. `name:value` searches one field, as in `pstatus status:WIP type:test`. Words are regular expressions and must all match. `eta:1h` means one hour or less, and `eta:=1h` exactly one hour. Finished items are left out unless you add `--done`.

Action words, `all`, `here`, `below` and `next` are not search words, and neither is a word shaped like a name, such as `A2`: one that names nothing is an error. To search for any of them, use `-q`, as in `pstatus -q done`.

Every search runs as a [DTL](https://getdtl.org/) expression, and `-v` shows it: `pstatus -v type:test` says `Search: --where '$item.tags["type"] =~ /test/im'`. For anything more, `--where` takes your own expression, which decides for each item, as `$item`, whether it is selected:

```sh
pstatus all --where '$item.status == "WIP" && $item.derived.etaMinutes <= 30'
pstatus --where '$item.metadata.id =~ /^AUTH-/'
```

`$item` is the item as the [snapshot schema](https://github.com/jayk/pstatus/blob/master/schema/snapshot.schema.json) describes it, with its `project`, and with `text` and `tags` for searching: everything that a plain word matches, and every tag and field as text. Put the expression in single quotes, so that the shell leaves `$` alone. A mistake in it stops the command.

`--query` runs an expression on everything that the query selects, as `$.items` and `$.projects`. A list of items is shown as usual, and anything else is printed as JSON:

```sh
pstatus all --query 'length($.items)'
pstatus all --query 'group($.items "(: $item.status :)" "(: $item.identifiers[0] :)")'
```

The scope, `--done` and search words all narrow the items first. On the board, tick **Advanced query**, or start the search with `$`, to use the same expressions.

## Changing many items at once

`--where`, `--query` and `next` can also choose the items for a change, from the same items as a list would show:

```sh
pstatus --where '$item.metadata.sprint == "12"' done --dry-run   # see what would change
pstatus --where '$item.metadata.sprint == "12"' done --max 10
```

- A change always says which items: `pstatus done` on its own is an error.
- `--dry-run` makes the change in memory, prints it, and writes nothing.
- `--max N` refuses a change that would touch more than N items. Without it, `PSTATUS_MAX` sets the limit, and otherwise there is none.
- Search words can choose the items too, but only with `--max` on the command line, as in `pstatus fix login done --max 3`.
- `rm`, `title` and `edit` always take one item.
- A change is all or nothing. If anything is wrong, such as an item that changed since it was listed, no file is written.

## Working with agents

Give several coding agents one repository and one status file, and let them divide the work between them. Each agent takes the next item that is ready with `pstatus next claim`, so no two take the same one. It keeps its notes in the item while it works, marks it blocked when it gets stuck and done when it finishes, and then takes the next. `needs:` tags keep an item waiting until the items it depends on are done.

You can watch it happen. Serve the board with a short refresh, and cards move across as the agents claim and finish them:

```sh
pstatus board --serve --watch 1 -o
```

You can also join in: add items, change their order, or [claim](#claim-an-item) one yourself, and the agents pick up the change on their next command.

### Set up a repository

```sh
pstatus init --agents
```

It adds the pstatus skill to `.claude/skills/pstatus/`, where Claude Code finds it, and a short part to `AGENTS.md`, which most other coding agents read. Running it again updates that part and leaves the rest of `AGENTS.md` alone. If the repository has a `CLAUDE.md`, Claude Code reads that instead of `AGENTS.md`, and `pstatus` tells you to add a line with `@AGENTS.md` to it.

The instructions come down to this: claim an item before working on it, keep notes in it, and mark it blocked or done. Each agent uses its own name, through `PSTATUS_USER` or `--as`. An agent that should stay in one project can set `PSTATUS_PROJECT` to it, and one that should work on one status file `PSTATUS_STATUS_FILE` ([one status file](#one-status-file)).

### The next item

`pstatus next` shows the item to work on next: the first TODO item in the current scope that nobody has claimed and whose `needs:` items are all done. `needs:` takes any of an item's names:

```markdown
---
2026-12-21 TODO: Write the migration id:DB-1

---
2026-12-21 TODO: Run it on staging needs:DB-1
```

`pstatus next claim` claims it in one step. When several agents do this at once, each gets a different item. `--where` narrows the choice, as in `pstatus next --where '$item.metadata.type == "test"' claim`. An item whose `needs:` names nothing is never next, and `pstatus` warns about it.

### Claims and locks

The rules for [claiming](#claim-an-item) are the same for agents and people. On the board, cards show who has claimed an item, and in the editable board its details have a button to claim it, give it back or take it over, as the person who started `pstatus board --edit`.

A change locks its status files before it reads them, with a `STATUS.md.plock` file next to each, and holds the lock until it has written them. So two commands at once take turns, and two agents can never claim the same item. A lock from a process that has ended is taken over. Otherwise a change waits up to five seconds, then gives up without changing anything. `pstatus init` suggests adding `*.plock` to `.gitignore`.

### JSON output

`--json` prints lists and shown items as items, exactly as in the [snapshot schema](https://github.com/jayk/pstatus/blob/master/schema/snapshot.schema.json) with their `project` added, and changes as `{ "action", "dry_run", "changed", "unchanged" }`. Warnings and errors go to stderr, and a command that fails exits with 1.

## Reference

### Item names in detail

Every item has a name such as `A2`. The letter is its status file, by the file's place in the configuration or in the order in which a search finds it, and the number is the item's place in that file. `web/2` is the same item, when `web` is the file's project. Upper and lower case do not matter.

Because the number is a place, it changes when an item before it is removed. For a name that lasts, add `id` tags, as many as you like:

```markdown
2026-12-19 TODO: Fix the login page ETA:15m id:LOGIN-7 id:AUTH-PRERELEASE-1
```

Then `pstatus LOGIN-7 done` works too. `pstatus A2 tag id LOGIN-7` also sets one, but replaces any other `id` the item has.

- A name means what `pstatus` showed last. An item that you moved by hand since then is still found. One that now says something else is refused, and nothing is changed.
- If a name fits several items, nothing is changed and their other names are shown, so you can choose.
- Names work from anywhere, whatever the scope. Actions work in any case, as in `pstatus A2 DONE`.

### Configuration

Without a configuration, `pstatus` uses the project you are in, or the projects below the current directory when you are not in one. With one, it uses the status files that the configuration covers, and no others. In a directory that it does not cover, it says so and lists what it does cover.

`pstatus init --global <directory...>` writes `~/pstatus.conf` for you. `pstatus config --print-default` prints a template with every setting. The configuration is chosen in this order:

1. The file given with `-c`.
2. [One status file](#one-status-file), given with `-F` or `PSTATUS_STATUS_FILE`, instead of a configuration.
3. The file in `PSTATUS_CONFIG`.
4. `$HOME/pstatus.conf`.
5. `pstatus.conf` in the current directory.
6. The built-in settings.

A file chosen with `-c` or `PSTATUS_CONFIG` must exist. A configuration that cannot be read or parsed is an error; `pstatus` does not quietly use another one. `-v` says which one is used, and `pstatus config --show` also lists its status files with their letters.

A configuration has either `scan`, with directories to search, or `files`, with the status files of each project. Having both is an error.

```json
{
  "scan": ["~/src", "~/work"],
  "ignore": ["vendor", "old-*"]
}
```

```json
{
  "files": {
    "Docs": ["../docs/STATUS.md"],
    "API": [
      { "label": "Backend", "file": "../api/STATUS.md" },
      "../worker/STATUS.md"
    ]
  },
  "page_title": "Team status"
}
```

A label is shown with the items of that file. Relative paths are relative to the configuration file. `~` is your home directory, `$cwd` the directory where you run `pstatus`, and `$data` the configuration's folder for generated files.

A search uses one status file per directory: the first of `STATUS.md`, `TODO.md`, `.pstatus.md`, `.todo` and `.pstatus` that exists. `file_names` in the configuration, or else `PSTATUS_FILES` separated by semicolons, changes the names. Lists show which file is used, and `-v` the ones that are left out. Looking for the project you are in stops at the root of the Git repository. Searches skip hidden directories, `node_modules` and similar, and the `ignore` patterns. `below` searches below the current directory whatever the configuration covers, and with `-v` prints what it found as a `files` setting to copy.

| Setting | Purpose |
| --- | --- |
| `scan` | Directories to search for status files |
| `files` | Status files by project, as paths or `{ "label", "file" }` |
| `file_names` | Names of status files to search for, in order |
| `ignore` | Patterns of files and directories that searches skip, such as `vendor`, `old-*`, `apps/legacy` or `!keep`. The last that matches wins, and the list replaces the built-in one |
| `user` | Your name for claims, after `--as` and `PSTATUS_USER` |
| `fail_edit_on_claimed` | `true` to refuse changes to items that someone else has claimed, unless `--force` is given |
| `output` | Directory for the snapshot and the board; `$data` by default |
| `data_file` | Name of the snapshot; `pstatus-data.json` by default |
| `dashboard` | Path or URL of the read-only board |
| `history` | Directory for a copy of every snapshot that says something new |
| `page_title` | Title of the board; `PStatus` by default |
| `custom_css` | CSS file added to the board's styles |
| `static_advanced` | `true` to include the advanced query in `board --static` files |
| `source_path_depth` | How many directories of a status file's path the snapshot and the board show; `2` by default, `0` for the name only |

### One status file

`-F <file>` leaves the configuration out and uses only that status file, with the built-in settings, from any directory. Setting `PSTATUS_STATUS_FILE` does the same, which suits an agent that works on one file. `pstatus -F PLAN.md init` creates the file; every other command needs it to exist. No snapshot is saved, so names mean the file as it is now. Every action works, `board` included. `-c` goes before `PSTATUS_STATUS_FILE`, and `-F` cannot be combined with `-c` or another scope.

### Snapshots

The snapshot is a JSON file with the status of every configured project, made from the status files, which stay the source of truth. Boards show it, other tools can read it, and it has every name of each item in `identifiers`. A [JSON Schema](https://github.com/jayk/pstatus/blob/master/schema/snapshot.schema.json) describes it, and is in the npm package as `schema/snapshot.schema.json`. Anything another tool adds to the snapshot is lost when it is next written, so keep what should last in the status files, for example as tags.

Every command reads the status files and saves the snapshot when it says something new, so changes made by hand show up at once. Names are checked against the snapshot from before the command, which is what `pstatus` last showed. If a status file cannot be read, its items stay as the last snapshot had them, and a warning says why.

### Command reference

`pstatus help` lists everything, with the configuration and status files that apply where you are, and `pstatus help ACTION` explains one action.

| Query | Selects |
| --- | --- |
| `all` | Every status file in the configuration |
| `here` | The project of this directory; the default inside a project |
| `below` | Status files below this directory, whatever the configuration covers |
| `--project <name>` | A [project](#one-project-from-anywhere), or one of its files: `pan`, `api`, `api:1`, `api:Backend` |
| `-F <file>` | Only this [status file](#one-status-file), without a configuration |
| `A2 web/3 LOGIN-7` | Items by name |
| `login type:test eta:1h` | Items that match every [search word](#searching) |
| `-q <word>` | A search word that is also an action, query word or name |
| `--where '...'` / `--query '...'` | [DTL expressions](#searching) |
| `next` | The [next item](#the-next-item) to work on |
| `--done` | Finished items too |

| Action | Takes | What it does |
| --- | --- | --- |
| `list` | items | One line per item; the default for more than one |
| `show` | items | Each item with its notes; the default for one |
| `done` `wip` `todo` `blocked` | items | Set the status |
| `claim` / `unclaim` | items | [Claim](#claim-an-item) items or give them back |
| `tag NAME VALUE...` | items | Set a tag, replacing any with that name. The value can have spaces |
| `untag NAME [VALUE]` | items | Remove a tag, or only the one with that value |
| `title TEXT...` | one item | Change the title. Its tags stay |
| `rm` | one item | Remove the item |
| `edit` | one item | Open the status file in `$VISUAL` or `$EDITOR`, at the item's line |
| `add TEXT... [tags]` | one file | Add an item to the status file here, or the one `--project` or `-F` names |
| `board [args]` | the scope | [The web dashboard](#the-web-dashboard): `--edit`, `--serve`, `--watch [SECONDS]`, `--static [FILE]`, `--advanced`, `-o`, `--host`, `--port` |
| `projects` | the scope | The status files, with the names `--project` takes, separated by tabs |
| `init [FILE]` | — | Create a status file with an example |
| `init --global DIR...` | — | Create `~/pstatus.conf` for every project below these directories |
| `init --agents` | — | Set the repository up for [coding agents](#working-with-agents) |
| `config --show` / `--print-default` | — | The configuration in use and its status files / every built-in setting |
| `shell-init` / `notify` | — | The `cd` reminder for Bash / its one-line summary |
| `help [ACTION]` | — | Help |

| Option | What it does |
| --- | --- |
| `-c <file>` | Use this configuration |
| `--json` | Lists, shown items and changes as [JSON](#json-output) |
| `--dry-run` | Make the change in memory, print it, and write nothing |
| `--max N` | Change nothing if more than N items are selected |
| `--as <name>` | Who you are, for claims |
| `--force` | Take over or give back someone else's claim, change their item when that is refused, or run `edit` without a terminal |
| `-v` / `-vv` | Say which configuration and search are used / and which files are read |
| `-S` / `--quiet` | Leave out notices and warnings, but not errors |
| `--version` | The version |

### Environment variables

| Variable | Purpose |
| --- | --- |
| `PSTATUS_CONFIG` | The configuration file, unless `-c` is given |
| `PSTATUS_STATUS_FILE` | Use only this status file, as with `-F`, unless the query has a scope |
| `PSTATUS_PROJECT` | Use only this project or file, as with `--project`, unless the query has a scope |
| `PSTATUS_FILES` | Names of status files to search for, separated by semicolons, unless `file_names` is set |
| `PSTATUS_IGNORE` | More ignore patterns, separated by semicolons |
| `PSTATUS_USER` | Who you are, for claims, unless `--as` is given |
| `PSTATUS_FAIL_EDIT_ON_CLAIMED` | `1` to refuse changes to items that someone else has claimed |
| `PSTATUS_MAX` | The most items one change may touch, unless `--max` is given |
| `PSTATUS_PASSWORD` | Password for `board --edit` and `board --serve` |

### Files for other tools

- [`schema/snapshot.schema.json`](https://github.com/jayk/pstatus/blob/master/schema/snapshot.schema.json): the JSON Schema of the snapshot and of `--json` items.
- [`skills/pstatus/SKILL.md`](https://github.com/jayk/pstatus/blob/master/skills/pstatus/SKILL.md): the agent skill that `pstatus init --agents` installs.
- [`docs/cli.md`](https://github.com/jayk/pstatus/blob/master/docs/cli.md): the design of the command line, and how a command runs through the code.

## Links

- [Source and issues](https://github.com/jayk/pstatus)
- [npm package](https://www.npmjs.com/package/pstatus-js)
- [DTL](https://getdtl.org/), the query language
