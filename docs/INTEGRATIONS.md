# Local integrations

Built-in integrations use an installed CLI and its own login. dispatch copies no credentials. What is live-verified versus tested with doubles is listed in the README's [Status](../README.md#status) section.

## Codex

On by default. Run `codex login` in your terminal. Settings checks `codex --version` and `codex login status` without a model call. Owner turns use `codex app-server` with explicit thread start/resume, streamed activity and native questions, in a workspace-write sandbox with escalation declined. In that sandbox an MCP tool call asks the operator first (live-verified); dispatch’s own tools do not. Optional independent review uses a separate read-only `codex exec --json` session; verdicts bind to the checked revision and findings return to the owner within the shared repair allowance. Model discovery reads `model/list` without starting a turn.

The adapter normalizes messages, tool progress, usage and outcomes. Raw events are kept in bounded local JSONL logs after token redaction. The CLI version is recorded per run; rerun `npm run live:smoke` after upgrading. See [Codex non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode) and [authentication](https://learn.chatgpt.com/docs/auth). The adapter pattern was informed by [Paperclip's Codex adapter](https://docs.paperclip.ing/reference/adapters/codex/); dispatch does not copy its managed credential homes or remote execution.

## Claude Code

Off until enabled under **Settings → Integrations → Providers**. Run `claude auth login`. Owner turns run `claude -p --output-format stream-json` with `--session-id`/`--resume`, `--permission-mode` `bypassPermissions` (Full access), `auto` (Auto) or `default` (Ask first), all without the sandbox; the older folder limits use `acceptEdits` with Claude Code's bash sandbox (`allowUnsandboxedCommands: false`). Ask first, Auto and AFK with Ask first are live-verified with Claude Code 2.1.358; the question Auto falls back to after repeated refusals is tested with doubles only. Permission prompts go to dispatch's `dispatch_permission` tool (`--permission-prompts host --permission-prompt-tool`). While the run is sandboxed (home access), it approves shell commands Claude Code asks about because it cannot parse them (inline variables, compound commands); a request to run a command outside the sandbox is refused with a message telling the agent to ask the operator instead of retrying. It approves writes inside the task's worktrees to files Claude Code treats as sensitive (such as `.npmrc`) after asking the operator, unless the repository allows sensitive files. A plugin or other tool outside the sandbox asks the operator: allow once, always (`access.toolApprovals`), or deny (live-verified). It refuses reads and writes outside the task. Files under `.git` or `.claude` always ask. The file routing is tested with doubles only. Review turns use `dontAsk` and deny `Bash`, `Edit`, `Write` and `NotebookEdit`. Native `AskUserQuestion` and web tools are disabled; full access in the desktop app keeps the web tools. With Full access, Auto and Ask first it also adds `--chrome` and `CLAUDE_CODE_ARTIFACT=1`, so Claude Code brings its own Chrome and artifact tools (live-verified with Claude Code 2.1.358: publishing a dispatch page, and finding the connected browser). That variable is not in Claude Code’s documentation; if it stops working, only artifacts go missing. A person’s own `enableArtifact: false` still turns them off. Local models get neither. Subagents (`Agent`, `Task`, `ListAgents`, `SendMessage`) are disabled unless **Settings → Agent access → Subagents** (`access.subagents`) is on; they then run under the turn's access, and their tool steps carry `parentId` (the `Agent` call that started them) so the timeline shows them indented under it; their `tool` run events start with `↳ `. Their own text stays out of the run's messages and summary; the `Agent` result carries their report. Subagents are live-verified on a read-only answer run; on change runs they are tested with doubles only. Questions go through `dispatch_question`, served by a Node-built-ins MCP stdio server that reaches dispatch over a per-turn Unix socket with a random token. Models are Claude Code's documented aliases. Auto runs through dispatch are live-verified; questions and review over MCP are tested with doubles only.

## Connectors

Everything dispatch does outside your machine goes through a connector: reading tickets, commenting on them, pushing branches, opening pull requests, reading CI, reacting to run events, and giving the agent tools for local services such as Docker. dispatch's core names no connector. Connectors ship as folders and load through one loader:

- **Built in:** every folder under `src/connectors/<name>/` with a `package.json` is loaded at startup. GitHub (`src/connectors/github/`) is the only one today and is the reference implementation. Delete the folder and dispatch still runs, with no delivery connector.
- **Added by you:** `dispatch connector add <folder>`, `dispatch connector list` and `dispatch connector remove <id>`, or **Settings › Connectors**.

Nothing a connector can do runs until you allow it (see [Permissions](#permissions)). The full contract is under [Writing a connector](#writing-a-connector).

### GitHub

Uses your `gh` login (`gh auth login`). In the desktop app and on a server, **Settings › Devices** installs `gh` in your user folder and signs it in, which also lets Git clone and push private repositories there. Its actions are **Push task branches** and **Open pull requests** (writes, off by default) and **Read pull requests** and **Read CI checks** (reads, on by default). Per repository it has a **Git remote** (default `origin`) and **Open as draft** (default on). After `ready`, a repository that uses GitHub with pushing on gets `HEAD:refs/heads/<branch>` pushed (never forced, never the base branch), the branch's pull request reused or a new one opened, and check runs read for the exact pushed SHA. Delivery errors are recorded on the run; the status stays `ready`. Tested with doubles and `node src/connectors/github/smoke.mjs` (local bare remote, `gh` shim); not yet run against GitHub. See [its README](../src/connectors/github/README.md).

## dispatch tools over MCP

The per-turn MCP server (`src/mcp-server.mjs`, Node built-ins) advertises only the tools dispatch attached (`DISPATCH_TOOL_NAMES`). Claude receives it through `--mcp-config` and an allow list of `mcp__dispatch__<tool>`; Codex through `-c mcp_servers.dispatch.command/args/env/tool_timeout_sec/default_tools_approval_mode` on both `app-server` and `exec`; the tools are pre-approved because Codex otherwise rejects MCP calls under approval policy `never`. Both are live-verified. Claude also loads the user's own MCP servers (the live run showed the claude.ai connectors next to `dispatch`); whether their tools are callable or cost context in worker turns has not been measured. The server name `dispatch` is reserved; a user server of the same name would clash. The dispatch browser needs no extra CLI: Chromium comes from the Playwright already installed for checks.


## Writing a connector

A connector is a folder. Its `package.json` may name the entry module with `"dispatch": { "connector": "./index.mjs" }`; without it dispatch loads `index.mjs`. The entry must stay inside the folder. GitHub's folder is the complete example: [`src/connectors/github/`](../src/connectors/github/). A ticket tracker connector can live in a repository of its own and be added with `dispatch connector add`.

### Adding and removing

```sh
dispatch connector check ~/code/my-connector # contract, tests, screens, secrets; adds nothing
dispatch connector add ~/code/my-connector   # validates and loads it
dispatch connector list
dispatch connector remove <id>
```

Or in the **Library**, from a Git address: dispatch then keeps its own copy, tells you about new versions and loads them without a restart ([HOSTING.md](HOSTING.md#plugins)). That needs a connector without npm packages, or with its `node_modules` committed. Each version has a folder of its own, so keep state elsewhere.

Or **Settings › Connectors**, or over HTTP: `GET /api/connectors/plugins`, `POST /api/connectors/plugins` with `{"path": "<absolute folder>"}`, and `POST /api/connectors/plugins/:id/remove`. Adding or removing takes effect without a restart; after editing a connector's code, restart dispatch to load the new version. A folder that fails to load is reported in the list and in the server log, and dispatch starts without it. Built-in connectors cannot be removed this way; delete their folder instead.

In the desktop app and on a server, an added folder belongs to the device: every profile on that device has it. **Settings → Integrations → Connectors** shows which connected devices have each added connector, and a device you may manage has a switch for it. Adding a folder runs its code, so you do that on the device itself; other devices see only its name and state, never its path.

A connector runs inside the dispatch server with your user's permissions. Only add code you trust.

### What a connector receives

The module's default export is `createConnector(dispatch)`. The `dispatch` object is everything a connector gets from dispatch; a connector imports nothing else from it.

| Member | What it is |
|---|---|
| `contractVersion` | `1` |
| `runProcess(command, args, { cwd, env, inheritEnv, timeoutMs, signal, maxOutput })` | Runs a process without a shell → `{ exitCode, output, timedOut, cancelled }` |
| `localEnvironment(extra)` | A minimal environment (`PATH`, `HOME`, locale and similar) merged with `extra` |
| `starterVersion` | `1` when `starter`, `project.create` and `repository.create` are understood |
| `repositoriesVersion` | `1` when `repository.list` is understood |
| `showVersion` | `1` when a tool's `show` files are displayed |
| `resultVersion` | `1` when an action's `result` and `brief` are understood |
| `storageVersion` | `1` when `storage.list` and `storage.remove` are understood |
| `git(cwd, args, { signal, timeoutMs })` | Runs Git with hooks off; resolves to its trimmed output, throws with `error.result` on failure |
| `plainText(html)` | HTML to plain text |
| `describeChange(change)` | `{ title, body }`: dispatch's title and Markdown description of a tested change (summary, work item, SQL to run, where to look, checks, how to test, flags). Optional; use it or write your own |

### What a connector returns

```js
export default function createConnector(dispatch) {
  return {
    id: 'acme',                 // 2–31 lowercase letters or digits, starting with a letter; not "text" or "dispatch"
    name: 'Acme',
    description: 'Shown in Settings and repository settings.',      // optional
    icon: 'M12 2 2 22h20z',     // optional: SVG path data for a 24 × 24 view box, filled with the accent colour
    suggests: { delivery: 'push' }, // optional: 'push' or 'pull-request', what a finished chat offers first in the desktop app for repositories that use this connector, until their owner chooses
    status: async () => ({ available: true, authenticated: true, detail: 'Logged in.', version: '1.2' }), // optional
    setup: {                    // optional, needs status(): lets a person install and sign in from Settings › Devices
      tool: 'Acme CLI', guide: 'https://acme.example/cli', folder: '~/.local/bin',
      install: { linux: 'curl …', darwin: 'curl …' },               // one shell command per platform, shown before it runs
      signIn: 'acme login', signInHelp: 'Enter the code on the page.', // runs in a terminal the person watches
    },
    settings: {                 // optional, per repository
      site: { label: 'Site', description: 'Your Acme address.', type: 'string', default: 'acme.example', pattern: '^[a-z.]+$' },
    },
    actions: {
      read: { label: 'Read tickets', description: 'Turn a pasted Acme link into the task.', access: 'read', hooks: { 'ticket.detect': detect, 'ticket.read': read } },
      comment: { label: 'Comment results', access: 'write', hooks: { 'ticket.comment': comment } },
    },
  };
}
```

`actions` is required and is what you see when you open a connector in **Settings › Connectors**: one switch per action. An action has `hooks`, [agent `tools`](#agent-tools), a [button on a finished change](#a-button-on-a-finished-change), or several of these. Each hook and tool belongs to exactly one action, and dispatch calls a hook only while its action is permitted. Group hooks so each switch means one thing a user might want to refuse. `status()` is asked only once the connector is turned on in Settings or used by a repository, and has 15 seconds to answer; a missing `authenticated` counts as `available`.

Pairs that must come together: `ticket.detect` with `ticket.read`; `ticket.states` with `ticket.setState`; `delivery.openPullRequest` needs `delivery.push`. dispatch rejects a connector that breaks a rule, names an unknown hook, or puts one hook in two actions.

A setting can add `secret: true` (a token, a password): dispatch stores it like any other but never reads it back through the settings API, the CLI or a task.

### Database options

A connector that reaches databases can declare `databaseOptions`, shaped like `settings`. A repository then sets them for each of its databases (**Extras → Databases**), so one connector can serve several, for example a staging and a production database in different vaults, and hooks read them as `ctx.database.options`.

### Permissions

Each action resolves, in order: the repository's own switch (Repositories › a repository › Extras), the global switch (Settings › Connectors › the connector), then the default: **read actions on, write actions off**. A repository stores its own switch only while it differs from the global one, so changing the global default reaches every repository that has not overridden it.

Separately, a repository chooses which connectors it **uses**. Everything automatic needs both: reading a pasted link, delivering after `ready`, commenting the result, offering a state move, run events, and agent tools. A button the operator presses (**Open pull request**, or a choice on the state-move offer) needs only the action permitted. A repository uses at most one connector that pushes branches, and a plain folder (no Git) uses none.

Per repository the saved shape is `connectors.<id> = { enabled, actions: { <action>: true|false }, settings: { ... } }`; `POST /api/projects/:id/connectors` merges `{ "<id>": { enabled, actions, settings } }`, where `null` resets an action or setting to its default. Global switches are `POST /api/connectors` with `{ id, enabled?, actions? }`, and `GET /api/connectors` lists every connector with its actions and settings. Switches and settings are read from the saved repository each time an action runs, so turning an action on or off also applies to tasks already in progress.

### Hooks

Every hook receives its arguments and then a context, `ctx`:

| `ctx` member | |
|---|---|
| `signal` | Aborted when the run is cancelled |
| `settings` | This repository's settings for the connector, with defaults filled in |
| `memory` | What the connector remembered for this repository |
| `remember(values)` | Merges `values` into that memory (kept outside the repository) |
| `workspace` | Agent tools only: the run's worktree, for reading files the agent wrote there |

Each call has 60 seconds. A hook that throws is reported on the run; throw an `Error` with a message a person can act on, optionally with `error.kind` (for example `unauthenticated`, `rate-limited`, `rejected`) and `error.transient`.

#### Tickets

| Hook | Returns |
|---|---|
| `ticket.detect(input, { memory })` | A reference `{ id, sourceUrl?, organization?, project? }` when the pasted text is yours, else `null`. Synchronous, no I/O. Throw for a link that is yours but malformed. `memory` lets a bare id such as `PROJ-12` resolve after a first link. If you match a link inside prose, dispatch passes the whole typed text to the agent as an operator note beside the ticket you read. |
| `database.url(ctx)` | (`ctx.database` names the database and carries its options.) A connection string for the repository's development database, for example read from a secret store using `ctx.settings`. Used when the repository picks this connector as its database connection; it becomes the connection variable the engine reads, and is never shown to the agent or the operator. |
| `database.connect({ run, workspace }, ctx)` | Opens a connection that needs setup, such as a tunnel through a bastion host, and returns `{ env }` with the variables the engine connects with. `ctx.database` is `{ name, options }`: the repository's name for this database and the options the connector declared in `databaseOptions` (for example a Key Vault and a jump host per environment). Called before the first query of a run; the connector keeps whatever it opened until `database.disconnect`. Takes precedence over `database.url`. |
| `database.disconnect({ run }, ctx)` | Closes what `database.connect` opened for that run and database; called when the run's turn ends. |
| `database.provision({ task, env, workspace }, ctx)` | Creates a database for one task and returns `{ env }`, the variables its processes should use (for example `{ DATABASE_URL: '…/dispatch_task_ab12' }`). `task` is `{ id, name }`, stable across the task's follow-ups; `env` holds the development database's connection to copy from. Called when the task's worktree is created and on `dispatch_database reset`; it may be called again for the same task, so replace what exists. The returned variables are kept in a private file, never in run state. |
| `database.release({ task, env, workspace }, ctx)` | Removes the task's database; `env` is what provision returned. Called when the worktree is removed, and for a task whose worktree disappeared (a crash) the next time that repository creates one. |
| `database.snapshot({ task, env, workspace }, ctx)` | `{ snapshot }`: any JSON value (at most 16 MB) describing the task database's current state; comes with `database.changes`. dispatch keeps it in a private file beside the task database's variables, never in run state, and deletes it with the worktree. Called only for a task's own database, never a shared one: when it is created or reset, when the agent starts a service with `dispatch_service`, and on `dispatch_database snapshot`. Put it in a **read** action so the operator can switch it off. |
| `database.changes({ task, env, workspace, snapshot }, ctx)` | `{ tables: [{ name, inserted, updated, deleted, columns, key, rows, columnsAdded?, columnsRemoved?, countOnly?, created?, dropped? }] }`: what changed since `snapshot`, one entry per changed table. `rows` is a sample of `{ change: 'inserted' \| 'updated' \| 'deleted', cells, before? }` in `columns` order; `before` holds an updated row's earlier cells. The simplest way is to keep each table as `{ name, columns, key, rows }` (or `{ name, count }` when it is too large) in the snapshot, read the same now, and return `dispatch.tableChanges(snapshot.tables, current)`. Called on `dispatch_database changes` and when a service started with a snapshot stops. |
| `database.query({ sql, env, workspace }, ctx)` | Runs one query for `dispatch_sql` and returns `{ columns, rows }` (cells are strings or `null`). `env` holds the connection variables (from the env file, a `database.url` connector or the task's own database); connect with them and keep the session read-only where the engine allows. Throw an `Error` with the database's message on failure. dispatch redacts connection values from rows and errors and shows the rows as a table. |
| `ticket.read(ref, ctx)` | The ticket: `title` (required), `description`, `acceptance`, and optionally `key` (duplicate-run identity; default `<id>:<ref.id>`), `reference` (for example `PROJ-12`; prefixes the pull request title), `revision`, `type`, `state`, `branch` (a branch name or template using `{type} {ticketId} {id} {run} {slug}`, used when the operator has no `branch.template` preference and offered first when dispatch asks; an invalid one is ignored; put it behind a setting, since `dispatch/<run>` is the default), and `remember: { ... }`, stored as this repository's memory |
| `ticket.revision(ref, ctx)` | The ticket's current revision number; lets the comment say the ticket changed since intake |
| `ticket.comment(ref, text, ctx)` | Nothing. Posts dispatch's one result comment for a ready run (outcome, branch, pull request, checks, state move) |
| `ticket.states(ref, ticket, ctx)` | Allowed state names, offered on the verdict after a pull request opens |
| `ticket.setState(ref, state, { expectedRevision }, ctx)` | `{ moved, changed, rev }`. Return `{ moved: false, changed: true, rev }` without writing when the ticket moved past `expectedRevision`; dispatch then asks before forcing it, and offers undo after a move |

Ticket text is shown as text and never executed.

#### Chat actions

A plugin can contribute a contextual action without a board, worker, or scheduled workflow. Check `chatActionsVersion === 1`. Register these two hooks on the same read action.

- `chat.match(input)` runs synchronously and locally on a submitted request or an earlier conversation. Return `null` for unrelated text or `{ label }` for a supported action. Use a short verb phrase for the preview shortcut. Do no I/O here.
- `chat.preview({ input }, ctx)` performs a permitted read. Return `{ message, itemsLabel?, rows }` with display rows `{ title, state? }`. For a complete, actionable selection, also return `action` (the write action ID), `confirmLabel` and one unique string `key`, string `version` and JSON object `payload` per row. Omit the action for empty, ambiguous or incomplete results. Limit previews to 30 rows and 64 KiB.

Declare `chatApply(payload, ctx)` on the named write action. Read the item again, enforce the expected version atomically, check `ctx.batch.check()` immediately before writing and verify the result. Return `{ confirmed: true }` only on a verified change. Throw with a short, safe `error.publicMessage` to explain a failure. Never include command output, private identifiers or credentials. Requests run in groups of up to three. The same frozen `ctx.batch` is shared only for this confirmation.

Dispatch checks that a connection is enabled and permitted before matching. Without a match, the conversation continues normally. Matching multiple connections prompts for a choice before reading. Dispatch keeps the selection in memory for ten minutes. Only display fields and a single-use token reach the browser. Enabling a permission and confirming an action are separate operations. Dispatch repeats the preview and compares the full selection before either operation. Shared read contexts remain read-only. The service never automatically retries a write.

#### Delivery

Delivery hooks receive `change`, the facts of one tested change: `id`, `title`, `ticketId`, `reference`, `sourceUrl`, `summary` (the worker's closing summary), `sqlToRun`, `workspace`, `branch`, `baseBranch`, `base` (the target chosen for this pull request), `baseSha`, `headSha`, `revision`, `changedPaths`, `flags`, `baseMoved`, `pages` (app pages the agent opened), `related` (`[{ url, title }]` pull requests opened with it), `checks` (`[{ name, status, attempt, revision, command }]` at the tested revision) and `delivery` (the run's delivery record so far). It never carries ticket text or the agent's prompt.

| Hook | Returns |
|---|---|
| `delivery.push(change, ctx)` | `{ remote?, commitUrl? }` (the pushed commit's web page) after pushing `change.branch`. dispatch has already refused an untested head. `change.branch` is the task's own branch, or the base branch when the owner clicked **Push to** it in the desktop app; then `workspace` holds the tested commit on top of the remote's newest one. Push `HEAD` there and never force: dispatch reads the remote again afterwards and brings in what moved |
| `delivery.findPullRequest(change, ctx)` | The branch's existing pull request, or `null` |
| `delivery.openPullRequest(change, ctx)` | The new pull request |
| `delivery.describe(change, ctx)` | Nothing; rewrites the open pull request's description (used to link related pull requests) |
| `delivery.checks(change, ctx)` | `[{ name, status, conclusion, id?, app? }]` for `change.delivery.headSha`. The agent's `dispatch_ci` tool also calls it, with `headSha` set to the task's last pushed commit or the base branch head. |
| `delivery.checkLogs(change, failing, ctx)` | `[{ name, conclusion, log }]` for the failing checks (at most three); dispatch bounds them into one repair prompt |
| `delivery.reviews(change, ctx)` | `[{ author, body, at, path?, line?, state? }]`; dispatch keeps items written after the push and turns them into one follow-up |

A pull request is `{ number, url, state, headRefOid?, reused?, baseRefName?, reviewDecision?, mergeable?, changesRequestedAt? }`, in this vocabulary: `state` is `OPEN`, `MERGED` or `CLOSED`; `mergeable: 'CONFLICTING'` means conflicts; `reviewDecision: 'CHANGES_REQUESTED'` with a `changesRequestedAt` after the push means changes were asked for; set `reused: true` on one you found rather than opened. A check is finished when `status` is `completed`; conclusions `success`, `neutral` and `skipped` pass, and `failure`, `cancelled`, `timed_out`, `action_required` and `startup_failure` fail. dispatch records each step's error on the run (`push`, `pr`, `ci`, `review`) and the tested local commit stays valid.

#### Starting something new

A connector can offer to start a repository of its kind. It returns a `starter` beside its actions, and one write action has the `project.create` hook. Return both only when `dispatch.starterVersion === 1`; an older dispatch refuses the hook.

```js
starter: { label: 'New sketch', description: 'A small sketch in a folder of its own.', example: 'What should it do?', // the last two are optional
           folder: '~/sketches', actions: ['look'] },
```

| Hook | Returns |
|---|---|
| `project.create({ name, idea, folder }, ctx)` | Makes one new folder inside `folder` and returns `{ path, prompt? }`. `prompt` is the first message, which waits in the box unsent; without it dispatch uses the idea. Refuse a folder that already exists, and leave nothing behind on failure. `ctx.settings` holds the defaults, because there is no repository yet |
| `repository.create({ workspace, name, remote }, ctx)` | For a code host: makes a private, empty repository and returns `{ url, settings? }`. `remote` is the address the folder already names, or `null`. `settings` are the ones that must differ from the repository the others were copied from. Refuse one that exists: dispatch may ask again after a failure, and counts on it that nothing is replaced |

In the desktop app and on a server, **New sketch** then appears under the chats, in the repository picker, on the Repositories page and in search, once the connector is on for the device or used by a repository. It asks for a name, an idea and a folder. dispatch makes a first commit if there is none, saves the repository, turns on the connector there with exactly the write actions listed in `starter.actions`, and opens a chat. List nothing there that publishes, uploads, spends or deletes.

**Also create the private repository** is offered when a repository here already uses a connector with `repository.create`. The new one gets the same settings and switches as that repository, and dispatch pushes the first commit with this device's Git credentials. If that part fails, the repository stays usable and dispatch keeps a note with the reason, also after a restart. It shows beside the message box and in a chat of that repository, in the Library and on the Repositories page. **Try again** does only what is missing: once the private repository is made, it just pushes, never with force. If your code host already has one with that name, add its address yourself with `git remote add origin`, and **Try again** pushes to it. The note goes once the push worked, when you dismiss it, or when the repository is taken off the device.

The folder is remembered per connector as `connectors.<id>.folder`; at first it is the folder that holds the latest repository using the connector. A connected device you may manage shows its starters on this one too, as **New sketch on Shed**. The form opens here, with the folder and switches of that device, and makes it there. A new chat then waits here with the repository and that device chosen ([Run a chat on another device](HOSTING.md#run-a-chat-on-another-device)).

#### Repositories to add

A connector for a code host can offer its repositories under **Library › Add a repository**. Give one read action the `repository.list` hook, only when `dispatch.repositoriesVersion === 1`.

| Hook | Returns |
|---|---|
| `repository.list(ctx)` | The repositories this sign-in can reach, newest first, as `[{ name, url, private, updatedAt, settings? }]`. `url` is an HTTPS or SSH address without a sign-in in it; dispatch drops a row without one and shows at most 1,000. `settings` are the ones that must differ from the repository `ctx.settings` came from |

`ctx.settings` comes from the latest repository that uses the connector, or holds the defaults. dispatch keeps the answer for a minute, searches in it, and clones with the Git sign-in of the device, never with the connector’s. A repository added this way starts with the connector on and those settings. Its write actions stay as the device has them.

#### Storage it keeps on this device

A connector that keeps large files can show them in **Settings › Storage** and let the owner delete some. Return the hooks only when `dispatch.storageVersion === 1`; an older dispatch refuses them.

| Hook | Returns |
|---|---|
| `storage.list(ctx)` | `{ items, path?, measuring? }`, from a read action. An item is `{ id, name, detail?, bytes, options?, measuring? }`; an option is `{ id, label, bytes, note?, blocked? }`. `path` is the folder that holds most of it, so dispatch can say which drive the free space is on. `blocked` is the reason an option cannot be deleted right now |
| `storage.remove({ item, option }, ctx)` | Deletes that option of that item and returns `{ bytes?, finished? }`. Return `finished: false` when it goes on after the answer |

`storage.remove` needs a write action of its own, without tools, so no agent switch turns it on and no agent can call it. dispatch calls it only after the owner chose an option and confirmed the item, the option and the size, and only with ids from the last list. Check them again all the same: refuse what is in use, and never delete outside your own folders. Both hooks have 60 seconds; for longer deletes, start the work and return `finished: false`. If measuring can take longer than a few seconds, do it in the background: answer at once with what is known and `measuring: true`, on the answer or on the items that are not finished. While the page is open dispatch asks again every few seconds and fills in the rest; an item that is still measuring shows no size and cannot be freed yet.

Up to 200 items are listed, largest first, with up to 6 options each; all of them count towards the total. `ctx.settings` holds the defaults, because no repository is involved. When the list cannot be read, throw a message the owner can act on: the page shows it with **Try again**, and the rest of the page keeps working.

#### Run events

`run.ready` (after delivery, so it carries the pull request link), `run.blocked`, `run.failed` and `run.cancelled` receive one read-only summary:

```js
{ event: 'run.ready', at, message,
  run: { id, title, status, kind, url, repository: { id, name }, branch, baseBranch, headSha,
         ticket: { id, reference, sourceUrl, tracker }, pullRequest, question, checks: [{ name, status }] } }
```

`url` links to the run page. Events are fire-and-forget: dispatch does not wait for them, and an error is logged on the run without changing it.

#### Agent tools

An action can give the agent tools for the length of a turn, for services its sandbox cannot reach (Claude Code's and Codex's sandboxes block, for example, the Docker socket):

```js
actions: {
  inspect: { label: 'Inspect containers', access: 'read', tools: {
    logs: { description: 'Recent logs of an allowed container.', inputSchema: { type: 'object', properties: { container: { type: 'string' } }, additionalProperties: false }, run: async (args, ctx) => ({ output: '…' }) },
  } },
}
```

The agent sees `<connector id>_<tool name>` (here `docker_logs`) on dispatch's MCP server, next to dispatch's own tools; names are lowercase letters, digits and `_`, at most 48 characters together. dispatch attaches a tool only while the repository uses the connector and the tool's action is permitted, and checks both again on every call. Read-only turns (questions about the repository) get only tools of `read` actions, and so does a desktop chat without a repository, through the one connection it can use. `run(args, ctx)` returns any JSON value, which the agent receives as text cut at 24,000 characters; arguments over 16,000 characters are refused before `run`; each call has 60 seconds. A tool runs in the dispatch server, outside the agent's sandbox, so validate every argument and keep anything that changes state in a `write` action. Calls and results appear in the run's steps. Every attached schema costs context on every turn; keep descriptions short.

When the task has its own database (see `database.provision`), `ctx.taskDatabase` is that database's name, so a tool that reaches the database directly can default to it instead of the shared one.

To put pictures, GIFs, videos, sounds or a page in the chat, a tool returns `{ …, show: [{ path, caption? }] }` when `dispatch.showVersion === 1`: up to six files, kept as copies. A relative path starts at the chat's folder. The agent gets the rest of the object, and `shown` says what the operator sees. `dispatch_show` in [ARCHITECTURE.md](ARCHITECTURE.md) has the limits.

To show a result as more than text, return `dispatch.withView(value, view)`: the agent still receives `value`, and dispatch renders `view` at that step in the chat, and with its own HTTP, SQL, service and CI results under **Server calls only** in the Timeline, filterable by its label. A view is one of:

| `type` | Fields | Shown as |
| --- | --- | --- |
| `table` | `columns`, `rows` (cells are strings or `null`), optional `query`, `rowCount` | A result grid with copy as TSV, CSV or JSON |
| `http` | `request: { method, url, headers, body }`, `response: { status, statusText, headers, body }` | Request and response tabs with copy as curl |
| `log` | `text` (JSON lines from pino, bunyan or winston are parsed) | A log viewer with levels and times |
| `checks` | `items: [{ name, state, detail }]` (`state`: `ok`, `bad`, `pending`, `muted`), optional `detail` | A status list |
| `text` | `text`, optional `format: 'json'` | Plain or pretty-printed text |
| `changes` | `since`, `tables` as returned by `database.changes`, optional `log` | Each table's inserted, updated and deleted counts, and its changed rows with changed cells shown before → after |

Every view may add `label` (the row's badge, at most 16 characters; defaults to the connector's name), `title` and `error`. dispatch caps sizes (a table keeps the rows that fit in about 12,000 characters and says how many there were) and drops a view of unknown type.

#### A rule for the agent

An action can add `brief`: a rule of at most 600 characters that joins the agent's instructions while the repository uses the connector and the action is on. Use it to say when to use your tools, for example "Deploy a preview yourself before you ask for a check by hand." Without it, dispatch tells the agent to publish or deploy only when the ticket asks. The switch in Settings shows the rule, so its owner knows what turning it on tells the agent.

#### A button on a finished change

A write action can put its own button beside push and pull request on a finished, checked change: deploy a preview, publish a build, send a release to testers. Add `result` and `brief` only when `dispatch.resultVersion === 1`.

```js
actions: {
  preview: { label: 'Deploy previews', access: 'write',
    result: {
      label: 'Deploy a preview',
      offer: async (change, ctx) => Boolean(change.headSha),      // optional
      run: async (change, ctx) => ({ state: 'running', memo: { job: 'a1' } }),
      follow: async (change, memo, ctx) => ({ state: 'done', title: 'Preview 12 is up', link: { label: 'Open the preview', url: 'https://preview.example.test/12' } }),
    } },
}
```

| Function | |
|---|---|
| `offer(change, ctx)` | Runs once when the change is ready, for at most 10 seconds. `false` leaves the button out. An outcome shows that instead, for example when the agent already did it with your tools during this turn (`change.startedAt` says when it began); one that is still `running` is followed to its end. Anything else, or an error, keeps the button |
| `run(change, ctx)` | Runs when the owner presses the button, never on its own. `ctx.workspace` is the change's folder |
| `follow(change, memo, ctx)` | Needed when `run` can answer `running`. dispatch asks about every two seconds, for up to 20 minutes, and again after a restart |

`change` has the same fields as in [Delivery](#delivery), plus `startedAt`. An outcome is one of:

- `{ state: 'running', memo }`: `memo` is any JSON up to 4,000 characters, handed back to `follow`.
- `{ state: 'done', title, detail?, link? }`: `link` is `{ label, url }`, with an `http(s)` address without a sign-in in it.
- `{ state: 'failed', reason, link? }`: say what to do about it. The owner gets **Try again**, so make a second `run` safe after a failure you could not confirm.

The button appears only while the repository uses the connector and the action is on. dispatch checks both again on each press, refuses when the files changed after the checks, and holds back pushes, landings and new turns until it has finished. After the next change the button is offered again.

### Examples

A tracker that reads tickets served as JSON:

```js
const link = /^https:\/\/tickets\.example\.test\/(\d+)$/;

export default function createConnector({ plainText }) {
  async function read(ref, { signal }) {
    const response = await fetch(`${ref.sourceUrl}.json`, { signal });
    if (!response.ok) throw new Error(`Example Tracker returned ${response.status} for ticket ${ref.id}.`);
    const item = await response.json();
    return { title: plainText(item.title), description: plainText(item.body), acceptance: plainText(item.acceptance ?? ''), reference: `EX-${ref.id}`, revision: item.version, state: item.status ?? null };
  }
  return {
    id: 'example', name: 'Example Tracker',
    actions: {
      read: { label: 'Read tickets', access: 'read', hooks: { 'ticket.detect': input => { const match = link.exec(input.trim()); return match ? { id: match[1], sourceUrl: match[0] } : null; }, 'ticket.read': read } },
    },
  };
}
```

A notifier that emails you when a task is ready for review, through the local `sendmail`:

```js
import { spawn } from 'node:child_process';

export default function createConnector() {
  const send = ({ run }, { settings }) => new Promise((resolve, reject) => {
    const mail = spawn('sendmail', ['-t']);
    mail.on('error', reject).on('close', code => code === 0 ? resolve() : reject(new Error(`sendmail exited with ${code}.`)));
    mail.stdin.end(`To: ${settings.to}\nSubject: Ready for review: ${run.title}\n\n${run.url ?? ''}\n${run.pullRequest ?? 'No pull request.'}\n`);
  });
  return {
    id: 'mail', name: 'Mail',
    settings: { to: { label: 'Send to', type: 'string', default: '' } },
    actions: { notify: { label: 'Email when ready for review', access: 'write', hooks: { 'run.ready': send } } },
  };
}
```

Turn on **Email when ready for review** in Settings (it is a write, so it starts off), then **Use Mail** in a repository and fill in **Send to**. The same shape works for a webhook: call `fetch` in the hook.

The delivery example is GitHub: [`src/connectors/github/index.mjs`](../src/connectors/github/index.mjs). An agent-tool example is the Docker connector (container and PostgreSQL tools behind a per-repository allowlist), and a database example is the PostgreSQL connector (`database.query`, per-task databases and a task's changes, with `psql`); each lives in a repository of its own and is added with `dispatch connector add`.

### Testing a connector

`dispatch connector check <folder>` must pass before a connector is added. What it cannot see is in the connector list of [QUALITY.md](QUALITY.md#connectors). A tool answer over 4 MB is refused with an error the agent can read, so shrink pictures first.

A connector's tests live in its own folder (`src/connectors/<name>/test/*.test.mjs` for built-in ones; `npm run test:unit` runs them). Build a fake `dispatch` object (a recording `runProcess`, a `git` that fails the way dispatch's does, a stub `describeChange`), call `createConnector` with it, and call hooks directly with a `ctx`. [`src/connectors/github/test/github.test.mjs`](../src/connectors/github/test/github.test.mjs) does exactly that and imports nothing from dispatch.

### Workspace views and run tiles

When the connector factory receives `dispatch.uiVersion === 1`, it can return a `ui` object keyed by contribution ID. Omit the contributions and their UI-only actions on older hosts. Each entry has `kind: 'workspace' | 'run'`, a `title`, a self-contained `html` document, an `actions` array of connector action IDs, and `requires`, one of those IDs with read access. An entry can have an `icon`, SVG path data for a 24 × 24 view box filled with the text colour; without one it uses the connector's icon. Workspace views can also set `intake: true` if the connector supports ticket intake. Each action can declare `ui: { operation(args, context) {} }` alongside its hooks or tools. Dispatch only offers a view for repositories using its connector with the required action enabled. A run tile uses the run's primary repository, fills its tile and has the same title bar as the built-in ones.

Dispatch frames the HTML with an opaque origin and disallows network requests, form submissions, and popups. Pictures load from `data:` URLs, sound and video from `blob:` URLs. Inline scripts and styles are supported. The frame sends `parent.postMessage({ dispatch: 'request', id, payload }, '*')` with a unique string ID. It should accept replies only from `parent` with `dispatch: 'response'` and a matching ID. The reply has `value` or `error`. Supported payloads are:

- `{ kind: 'context' }` returns the currently permitted action IDs and the run ID and status for a run tile. `reference: true` means the next message below is supported and this run has a message box; a host without the field ignores that message, so offer a copy instead.
- `{ kind: 'action', action, operation, args }` calls the named handler after checking repository consent and action permission. Handlers receive the usual connector context plus `run: { id, status, ticket }` and `workspace` for run tiles. `workspace` is the folder the run works in, the same one its agent tools get and shared by a chat's follow-ups; it is `null` before it exists and after it is removed. The ticket contains its ID and source URL when owned by that connector. Render external data as text.
- `{ kind: 'reference', text }`, for run tiles only, adds 1 to 2,000 characters of plain text to the run's message box and shows the chat. It is never sent: the owner reads, edits and sends it. Send it only after a click. `image`, a PNG or JPEG data URL of at most 3.75 MB, is attached to the same message; a host from before `media` adds the text alone, so keep the text useful without the picture.
- `{ kind: 'media', action, operation, args, start, end }`, for run tiles only and only when the context has `media: true`, reads a picture, sound or video from the run's folder. The handler returns `{ file, type }`: a path inside `workspace` and its media type. Dispatch reads the file itself, refuses anything outside that folder, links included, and answers `{ bytes, type, start, size }` with an `ArrayBuffer` of at most 4 MB from `start` up to `end`. Ask again from where it stopped. The frame can play it from a `blob:` URL, including a `MediaSource`. Media kept outside the workspace needs `root`, the absolute folder the connector itself keeps it in, never one from `args`; the file must be inside it.
- `{ kind: 'stream', action, operation, args }`, for run tiles only and only when the context has `stream: true`, opens a live stream. The handler returns `{ stream, type }`: a Node `Readable` of bytes and its media type. Dispatch passes the bytes on as they come: `{ dispatch: 'stream', id, bytes }` with a `Uint8Array`, and at the end `{ dispatch: 'stream', id, done: true, error }`, both with the request's own `id`. Post `{ dispatch: 'stream-stop', id }` to end it, for example while `document.hidden`. A stream also ends when the frame closes, the run goes or the connector is turned off. A slow viewer makes the `Readable` wait, so drop what is out of date instead of keeping it. Up to 12 streams run at once; share one source between viewers. The frame can ask for full screen.
- `{ kind: 'intake', ticket }` requests a change run for an HTTP(S) ticket URL owned by the connector. Dispatch asks for a destination if multiple repositories are eligible, honors the branch preference, and shows a link to the resulting run. Repeated submissions for the same ticket link to existing work.

A board can post `{ dispatch: 'list', pages }` to turn on Dispatch's search, sort, and pager controls. The host sends `{ dispatch: 'list', query, sort, page }`; the board applies the filters and sends the resulting page count. Pages are zero-based in the host message, and sort is `default` or `title`. Keep write operations under their own write actions. Dispatch rechecks permissions even if the UI showed a control before access changed.

The host sends `{ dispatch: 'appearance', theme, tokens }` when the frame loads and whenever the resolved appearance changes. `theme` is `light` or `dark`. The token names match Dispatch's CSS variables without the leading `--`, so a contribution can use the workspace palette while keeping its own layout. Accept these messages only from `parent`. A list can include `reset: true` when a local filter changes and the pager should return to the first page.
