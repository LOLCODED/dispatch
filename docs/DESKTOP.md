# Dispatch desktop preview

This is the local macOS development build for the v2 branch. It uses the system WebView, a Node 24 service and a Rust PTY helper. Keep the built app in this checkout. It uses the checkout's service, assets and the Node executable available at build time. The existing web installation stays separate.

## Try the app

With dependencies installed, run `npm run desktop` on a Mac with Swift and Cargo. To build without opening a window, use `npm run desktop:build`. Open `dist/Dispatch.app` again to reconnect. Use Command-N to open another window.

1. Connect a trusted test project. Choose its actual base and checks. Set up your providers through Settings. Full access is the default for workers in a new desktop workspace. It allows commands to reach your files, credentials and network. AFK only controls answers on desktop.
2. Start on **Home**. Try “Brief me”, “Show my tickets” or “Pause workflows”. These requests use local logic and enabled connectors without a model call. Pausing keeps your configuration and lets current tasks finish. For project questions, Dispatch uses a read-only session with up to eight recent task summaries. Clear implementation requests go to a worker. If the intent is unclear, Dispatch asks before starting. Use Options to specify a repository, model, access level, search history or override the inferred action.
3. Dispatch asks once per project about delivery when automatic PRs are available. Choose local work to suppress automatic delivery and ticket notifications. Say “keep this local” to narrow delivery for one request. Forget saved delivery choices under Options. Scheduled jobs use project permissions and respect a remembered local choice. Full-access CLI commands can still reach your account and network. Desktop delivery requires both push and PR creation. If creation fails after a push, reconcile the remote branch before retrying.
4. Try **Workspace** for native sessions. Ctrl+] cycles tabs. Switching windows leaves the process alive. End session terminates it. Terminal input goes to the real CLI, outside tracked task checks and delivery controls. A native terminal is not constrained by the tracked worker queue. Sessions survive a detached viewer, not a service restart.
5. Change the widget order using the grip or Customize. Layout preferences persist in SQLite. Drafts are local to the WebView.

The service keeps running after the window closes. It uses a private random loopback port and HTTP authentication. Its private data directory is `~/Library/Application Support/LOLCODED/Dispatch`. Keep the connection file, database, logs and credentials out of source control. To talk to the running desktop service from this checkout, use `DISPATCH_NATIVE=1 node bin/dispatch.mjs settings list`. The original service and its data directory are untouched.

## Conversations and saved reviews

On Home, Enter sends and Shift+Enter inserts a newline. A question or an unclear request starts a read-only conversation. Send another message to continue the same provider session after its answer. New topic detaches the composer without stopping the current run. Use a new topic for implementation work.

Work opens the task board. Questions and reviews, including saved tasks with a “Read-only” heading on the first or second line, go directly to the provider in the existing checkout. They skip branch creation, install commands, validation and publication. Provider restrictions still apply, including limits on network access. A review can report missing evidence. Coding tasks retain the normal isolation and check requirements.

Use Review on one row or Review on this page for the visible reviews in the current folder and search. Each request keeps its own task identity and enters the normal queue. The batch excludes coding tasks, archived tasks and handoffs titled “Parked”. This avoids installing dependencies for every status question and keeps an unrelated setup failure from blocking a conversation.

## Asking Dispatch to manage work

Supported sessions expose `dispatch_director` for project status and assigned work. A writable session can propose one separate worker with the same access. The new task requires a user decision, has automatic delivery disabled and cannot delegate again through this tool. Use `dispatch_settings` to propose configuration changes. Each change needs approval. The existing `director.workflows` and `director.paused` keys remain available to integrations and the CLI.

## Schedule drafts

The optional local schedule draft holds timing metadata only. No instructions, gate scripts, secret values, approvals or webhooks transfer. The service reads the draft at startup. In Activity choose a connected project and Observe for each source. A draft alone will never activate a source. Job names outside the recognized groups are counted as unmapped. A digest can be requested on demand with “Brief me”. Closing a window does not reload the service or its frontend.

## Observe before activating

All schedules start off. **Activity** configures policies by project. Observe reads live sources and records proposed work. Active can start providers and use configured delivery actions. Check all now runs enabled policies immediately, including active policies. Automatic scheduling uses local wall time while the service is running and picks the most recent due slot after sleep.

- **Ticket queue** runs weekdays at 09:00, 12:30 and 16:00. Install the [Azure Boards connector](https://github.com/LOLCODED/dispatch-ado) from its trusted local checkout through Integrations. Enable board and work-item reads for the project. “Show my tickets” uses the signed-in identity and returns up to 30 open items. It uses board settings, then remembered details, or Azure CLI defaults when neither is set. On an empty desk this lookup requires a globally enabled ticket plugin. Running a ticket requires a configured project. The plugin’s automatic queue uses the current team sprint, assigned unstarted work and excludes linked PRs. For a custom queue choose Work sources instead. Configure its organization URL, project and saved query ID. The query must define the intended owner, state and eligibility. The source checks up to nine items for closed dates and linked PRs and submits at most one per scan. Configure tracker writes separately. The source uses the local Azure CLI and its DevOps extension.
- **Service alerts** uses Microsoft Graph through Azure CLI with mail read permission. Set an exact sender on Work sources. At 08:30 weekdays it reads message previews since the previous weekday morning. The newest URGENT or RECOVERED subject for each matching suffix determines whether a read-only investigation is needed. More than 100 matching messages flags an incomplete scan. This does not include telemetry correlation or automatic incident fixes.
- **Review monitoring** refreshes open PRs tracked by this workspace every five minutes. Enable PR and check reads. Active can ask the original worker to repair a failed check or formal change request on the same head. Two consecutive automatic follow-ups trigger a human decision. When using a staged schedule, catch-up also lists changes to up to 30 open non-draft PRs involving the signed-in user on the selected base. Those updates appear in Activity without a worker. Dispatch does not post conversational replies or review the code of unrelated PRs.
- **Automatic merge** requires Active review monitoring plus an explicit per-repository enable on both the Approved PRs connector and its merge action. It only supports a single repository and rebase merging. It checks the recorded revision, passing checks, exact head, branch and base, explicit approval, and a fresh clean, non-draft PR. It submits a head-bound GitHub merge request without an admin override. Leave off during the trial.

Optional signed event delivery uses `POST /hooks/reviews` on the desktop listener. Supply a private `reviews.secret` file in the data directory before service startup and use a trusted forwarder restricted to that single path. Never expose the entire desktop listener. Preserve the original request bytes, GitHub delivery ID and SHA-256 signature. The receiver keeps replay IDs for seven days and groups notifications for a tracked revision for 30 seconds. Webhook text cannot supply commands or task instructions. Live PR state determines the response. No forwarder or webhook is installed by the app.

During migration, give a workflow one active writer. Compare candidates and decisions in Observe before retiring the previous writer. Revert to Off and check in-flight tasks before restoring the previous system. Changing a policy does not cancel an already dispatched task.

## Verification and limits

Run `npm run desktop:build`, then `npm run desktop:test`. The dedicated suite checks SQLite recovery, authentication, deduplication, observation, approval gates, provider doubles and real isolated Git work. The smoke checks exercise a local PTY and server-render the new views. These checks cannot certify a live WebView, third-party authentication, or publication.

The initial build addresses repeated permission failures during local development and repeated background checks creating unnecessary agent sessions. It reuses Dispatch's existing verification and approval flow, runs a local PTY helper, and implements scheduling directly. There is no model call for scheduling. No upstream orchestrator runtime is bundled.

Before cutover, exercise installed CLIs and signed-in integrations in a disposable project, verify recovery and duplicate exclusion, measure idle CPU, memory, startup, model usage and throughput with twenty sessions, and run a five-working-day comparison. No live timing or token improvement has been measured. Independent provider profile management, personal memory import, a general website watcher, packaged distribution, and login startup remain future work.
