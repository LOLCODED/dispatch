# Dispatch desktop preview

The local macOS build on v2 uses the system WebView, a Node 24 service and a Rust PTY helper. Keep the built app in this checkout. It uses the checkout's service, assets and the Node executable available at build time. The browser release retains its own data and defaults.

## Start locally

With dependencies installed and Swift and Cargo available, run `npm run desktop:build` to build without opening a window. `npm run desktop` also launches the app. Open `dist/Dispatch.app` again to reconnect. Command-N opens another window.

The service continues after the window closes. A rebuild won't replace a running service or its asset snapshot. It uses a private random loopback port and HTTP authentication. Keep the contents of `~/Library/Application Support/LOLCODED/Dispatch`, including the connection file, database, logs and credentials, out of source control. To inspect settings from this checkout use `DISPATCH_NATIVE=1 node bin/dispatch.mjs settings list`.

Connect trusted repositories, confirm their bases and checks, and enable the providers you use in Settings. Full access is the default for tracked changes on a new desktop install. It permits commands to reach your files, credentials and network. AFK controls answers on desktop. A workspace groups work and guides routing. Provider permissions control actual file access.

## Home

The composer, briefing and task board share one page so you can triage a batch of reviews without opening every transcript or switching between work lists. Press / to focus the composer. Enter sends and Shift+Enter inserts a newline. The microphone on Home and task follow-ups requests microphone and speech recognition access on first use. It requires on-device recognition for your Mac's language. Stop to insert the transcript into your editable draft. Recording stops when the window loses focus or after 55 seconds. Dispatch sends the text only when you submit it.

- Ask a question to start a read-only conversation. Continue it with another message or choose **New topic**. Home fetches the active answer on completion. Use **Answers and review findings** for searchable first-paragraph excerpts and links to evidence. An excerpt can omit qualifications later in the answer.
- Use **Save task** or start with `/todo` to file a request. The task board on Home keeps folders, search, filtering, sorting, history and batch controls. **Review on this page** queues visible review requests individually and skips archived, parked and implementation tasks. A “Read-only” heading on line one or two also marks a saved review.
- Questions and reviews skip worktrees, setup, validation and publication. The Dispatch browser tool is offered for read-only work only when explicitly requested, for example “use the browser”. Network and tool access still depend on provider support. Missing evidence can leave a review inconclusive.
- Use **Customize** to choose, reorder and resize panels. Presets and panel sizes persist in the service. Drafts and open tab layouts are local to the WebView.

### Work across repositories

Start with all connected repositories or create a named workspace for a product. The picker scopes Home, Sessions and Workflows. A saved task retains its workspace ID and a conversation carries its original scope into follow-ups. Named groups live in `desktop.workspaces`. Existing repository links, grants, branches and check recipes stay with their owners.

“Update Dashboard and Service together” can select two distinct saved Git repositories in one run. Routing uses explicit mentions, saved links, learned choices and repository fingerprints. Ambiguous work can start in Dispatch home. The worker can request another repository with `dispatch_repository`. Crossing workspace scope requires a decision. A task supports up to eight repositories. Git changes have independent worktrees and checks. Plain folders still use in-place snapshots.

Desktop changes stop at local review. Use the explicit pull request action after checking the evidence. Each changed Git repository has its own PR and the service links related PRs. Enable the necessary connector actions first. A push can succeed before PR creation fails, so check the remote branch before retrying. Desktop workflows do not publish or merge. A full-access CLI can independently use your credentials.

### Ask Dispatch

“Brief me”, “Check what needs my attention” and “What's blocking my PRs?” use local records. The PR answer reports last observed state, including linked repositories. “Show my tickets” requests up to 30 assigned items from an enabled connector. “Grab my tickets and start working through them” explicitly submits up to nine eligible queue items for local work, skipping existing work and saved references. It leaves schedules unchanged. “Pause workflows” and “Resume workflows” require confirmation.

Supported conversations expose `dispatch_director` for status and assigned work. A writable session can propose a separate local task with the same access. Each proposal needs a decision and cannot delegate again through this tool. Use `dispatch_settings` to propose a settings change. The CLI and integrations retain `director.workflows` and `director.paused`.

## Sessions

Open a native CLI in a repository, your home folder or a stopped task's available Git worktree. **CLI history** uses the provider's own resume picker for Codex and Claude Code with default access. Native input goes directly to the CLI outside tracked checks, delivery controls and queue limits. Tracked conversations and background work appear alongside terminals. Open a task for its browser, diff, checks and file evidence.

Use Command-K to search and Ctrl+] or Ctrl+[ to switch tabs. Drag tabs to reorder. Open a second pane, change its size, stack or swap the panes, or pop a session into another window. Only visible panes subscribe to output. Closing a viewer leaves terminal processes alive. **End session** terminates the process. Layouts persist, but running PTYs require the original service. A service restart does not automatically relaunch CLI commands.

Running and Quiet describe recent output. Input likely is inferred from visible prompts. Only process exit determines Completed or Exited. Tracked tasks use their recorded lifecycle.

## Workflows

New workflows start off. Choose a workspace or all connected repositories. **Observe** reads live data and records candidates. **Active** can start agents. **Check now** runs only the selected workflow in its saved mode. It leaves pending notifications queued. **Check all now** is available from All workspaces and runs enabled policies across workspaces, including active policies. Pausing stops new scans and leaves existing tasks alone. Earlier repository policies retain their original scope until turned off. Keep one active writer per queue. A private schedule draft supplies timing only and never activates a workflow.

- **Ticket queue** defaults to weekdays at 09:00, 12:30 and 16:00. Choose a permitted read connection if several are available. It owns the tracker credentials. A distinct workspace member named in a ticket title can become the target. Otherwise pickup starts at the connection's repository. Scheduled scans submit at most one item per scan.
- For the [Azure Boards connector](https://github.com/LOLCODED/dispatch-ado), enable board and work-item reads. Its automatic queue uses assigned unstarted work in the current team sprint and excludes linked PRs. Alternatively configure a saved query with the appropriate owner, state and eligibility in Work sources. Tracker writes require separate configuration.
- **Service alerts** checks Microsoft Graph through Azure CLI at 08:30 weekdays using an exact configured sender. It uses the newest URGENT or RECOVERED subject per matching suffix to decide whether to request a read-only investigation.
- **Pull request reviews** monitors tracked PRs across workspace members. Schedule checks every five minutes. Webhook + schedule uses a 30-minute fallback. Active can request a repair on the primary PR’s recorded head after a failed check or formal change request. A failure or change request on a linked PR is reported against the owner for manual follow-up. Two consecutive automatic follow-ups trigger a decision. Optional scheduled catch-up lists up to 30 open non-draft PRs involving the signed-in user per eligible connection.

### Signed notifications

Use a trusted forwarder restricted to the specific hook path. Never expose the entire desktop listener. Dispatch installs no public listener, webhook subscription or forwarder. Supply separate private secret files in the data directory before service startup. Choose **Webhook only** or **Webhook + schedule** in Workflows. Use Observe to check routing first.

| Source | POST path | Secret file | Forwarded data |
| --- | --- | --- | --- |
| PR | `/hooks/reviews` | `reviews.secret` | Original GitHub bytes, `X-GitHub-Delivery` and original signature |
| Ticket | `/hooks/tickets` | `tickets.secret` | A trusted relay sends a unique delivery ID and the workspace ID displayed in Workflows, for example `{"id":"delivery-42","workspaceId":"all"}` |

Both endpoints verify `X-Hub-Signature-256` as `sha256=` followed by the lowercase hex HMAC-SHA256 of the exact request bytes. The ticket receiver expects the relay's normalized, signed message. Raw tracker notifications require adaptation. A notification requests a fresh connector read. Webhook text cannot supply commands or task instructions. Delivery IDs expire after seven days. SQLite coalesces bursts over two seconds. A busy service can delay the read. A periodic service tick also checks for pending notifications.

## Verification and limits

Run `npm run desktop:build`, `npm run desktop:test`, `npm run check`, `npm run test:unit` and `npm run e2e`. Coverage includes real temporary Git worktrees, revision checks, SQLite recovery, PTY detach and reattach, signed notification handling, and browser fixtures. Provider turns, external connections and the speech bridge use controlled doubles in these tests.

Live microphone recognition, webhook delivery through a relay, provider authentication, throughput at high concurrency and end-to-end time and token savings still need live measurements. The native shell is a local development build.
