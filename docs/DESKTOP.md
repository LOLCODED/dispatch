# The desktop app

The desktop app runs on macOS and Linux. Both use a Node 24 service, a Rust PTY helper and the same interface. macOS shows it in the system WebView, Linux in Electron. Elsewhere, use the browser interface or [set up a server](HOSTING.md). An installed app updates itself. An app built from a checkout stays in it, and uses its service and the Node installation from build time.

## Install on a Mac

You need a Mac with Apple silicon, macOS 13 or later and Git. Quit a dispatch that is already open with Command-Q, then run:

```sh
curl -fsSL https://github.com/LOLCODED/dispatch/releases/download/preview/install.sh | sh
```

It opens dispatch when it is done. It puts **Dispatch** into the Applications folder of your account, and its versions into `~/.local/share/dispatch-app`. From then on it [updates itself](HOSTING.md#update-a-server). It uses the same data as an app built from a checkout, so remove that one from the Dock.

The app has no Apple certificate. dispatch checks each download with its own key instead. macOS may ask again for the microphone and speech recognition after an update.

## Start locally

With dependencies installed and Swift and Cargo available, run `npm run desktop:build` to build without opening a window. `npm run desktop` also launches the app. Open `dist/Dispatch.app` again to reconnect. Command-N opens another window.

**Command-W** closes one window. Terminals, tasks and workflows continue in the background, even after the last window closes.

**Command-Q** quits dispatch and stops the local services of all profiles, including those with closed windows. Other devices keep running, but can no longer reach this one. If a terminal is live or work is in progress, dispatch asks before quitting. Escape keeps everything running. Confirming ends live terminals and interrupts active tasks. Saved panels return disconnected on the next launch. Workflow schedules can run again when the service starts, subject to their saved pause settings. Background jobs an agent started keep running after you quit. When dispatch asks before closing, it names them.

The service keeps the interface it loaded at startup. After rebuilding, quit with Command-Q and reopen dispatch to load the new build. If dispatch cannot verify shutdown, **Quit App Only** may leave the previous service running.

The service uses a private random loopback port and HTTP authentication. Keep the contents of `~/Library/Application Support/LOLCODED/Dispatch`, including the connection file, database, logs and credentials, out of source control. To inspect settings from this checkout use `DISPATCH_NATIVE=1 node bin/dispatch.mjs settings list`.

Enable the providers you use in Settings. You can start conversations, save work and read a configured ticket queue before connecting any repositories. For code changes, connect trusted repositories and confirm their bases and checks. Full access is the default for tracked changes on a new desktop install. It permits commands to reach your files, credentials and network. The cup in the message box is AFK: see [Your guide](GUIDE.md). A workspace groups work and guides routing. Provider permissions control actual file access.

## Linux

To install the app, run this. It needs `curl`, `tar` and `git`, and downloads about 185 MB the first time and about 6 MB for each update:

```sh
curl -fsSL https://github.com/LOLCODED/dispatch/releases/download/preview/install.sh | sh
```

It goes into `~/.local/share/dispatch-app`, opens when it is done, appears in your app launcher and [updates itself](HOSTING.md#update-a-server). It uses the same data as an app built from a checkout, so quit that one first.

To run it from a checkout instead, install dependencies, then run `npm run desktop`. It needs Cargo and downloads Electron, about 250 MB, on the first build. `npm run desktop:launcher` adds dispatch to your app launcher with the paths of this checkout. Run it again if you move the checkout.

- Closing the last window keeps dispatch in the tray, with its terminals and agents running. Click the tray icon or start dispatch again to bring it back. The icon shows when a chat needs you, and a notification names it.
- **Ctrl+Shift+Q** or **Quit dispatch** in the tray menu stops the local services, and asks first if work is running. **Ctrl+Shift+N** opens a window and **Ctrl+Shift+W** closes one. **Ctrl+Shift+T** starts a terminal tab.
- In a terminal, plain Ctrl shortcuts go to the shell. Use **Ctrl+Shift+C** and **Ctrl+Shift+V** to copy and paste.
- Right-click for Cut, Copy, Paste and Select all, spelling suggestions, and copying a link or an image. In a terminal it offers Copy and Paste.
- Data is in `~/.local/share/dispatch-desktop`, separate from an installed release. If the service does not start, read `service.log` there.
- Dictation is macOS only. Without a system tray, start dispatch again to reopen a closed window.
- Electron keeps its sandbox on. Distributions that block unprivileged user namespaces need an AppArmor profile that allows them for the Electron binary, as below.

### Missing libraries

A system with a desktop and a web browser usually has everything. On a smaller one the installer names what is missing. These packages bring it:

| System | Install |
| --- | --- |
| Ubuntu 24.04 and later, Debian 13 | `sudo apt install libgtk-3-0t64 libnss3 libasound2t64 libgbm1 libx11-xcb1` |
| Ubuntu 22.04, Debian 12 | `sudo apt install libgtk-3-0 libnss3 libasound2 libgbm1 libx11-xcb1` |
| Fedora, AlmaLinux 9 | `sudo dnf install gtk3 nss alsa-lib mesa-libgbm libX11-xcb` |
| Arch | `sudo pacman -S gtk3 nss alsa-lib mesa` |
| openSUSE Tumbleweed | `sudo zypper install libgtk-3-0 mozilla-nss libasound2 libgbm1 libX11-xcb1 dejavu-fonts` |

dispatch needs glibc, so Alpine and NixOS are not supported.

### Ubuntu

Ubuntu 23.10 and later block the sandbox the app uses, so it cannot open. The installer finds this, shows the rule that allows it for dispatch alone, and adds it if you say yes. Adding it needs your password. Updates keep working. To add it yourself, run:

```sh
sudo tee /etc/apparmor.d/dispatch-desktop >/dev/null <<'EOF'
abi <abi/4.0>,
include <tunables/global>
profile dispatch-desktop "@{HOME}/.local/share/dispatch-app/runtime/electron-*/electron" flags=(unconfined) {
  userns,
}
EOF
sudo apparmor_parser -r /etc/apparmor.d/dispatch-desktop
```

## Remove the app

The same on a Mac and on Linux:

```sh
curl -fsSL https://github.com/LOLCODED/dispatch/releases/download/preview/install.sh | sh -s -- --uninstall
```

It asks first, stops dispatch with its terminals and agents, and removes the app, its versions and its place among your apps. Then it asks about your chats and data. They stay unless you say yes, which moves them to the trash. That folder also holds dispatch's own worktrees, with any work in them that is not pushed. Your repositories, agent CLIs and their sign-ins are not touched. With `-s -- --uninstall --yes` it does not ask, and keeps your data. If your other devices could reach this computer through Tailscale, `tailscale serve reset` ends that.

## Profiles

The logo plays once when the app opens; any key or click skips it, and reduced motion turns it off. The first start is a short setup: whether you already use dispatch on another device, names, agents, how a chat looks, and whether your other devices may use this one. If you connect to a device, you choose which of its profiles to open here. Every step can be skipped. To go through it again, use **Settings → About → Guided setup**.

A profile keeps its own chats, projects, widgets, Home and workflows. Click the profile name at the bottom of the sidebar, or use **Profiles** in the macOS menu bar or the Linux tray menu. The first one is called **Personal**. The list shows the profiles kept on this computer and those your other devices let you open, and can add, rename and delete them.

Deleting shows what goes, including uncommitted and unpushed work in dispatch's own worktrees, and moves the profile's data to the system trash. Your repositories are not touched. Stop its chats and terminals first. The last profile cannot be deleted.

Where a chat runs is a separate choice. All profiles on this computer use the same devices, files and agent sign-ins, and an agent turned on in one is on in all that did not turn it off. For separate sign-ins, [connect another device](HOSTING.md) or use another operating system account. Each profile has its own service and data folder.

## Home

Home shows the message box, four counts below it and then your widgets. The heading says how many items need you. The counts, **Needs you**, **Working**, **Saved** and **Done**, open that part of **Work**.

Use Command-K to find tasks, terminal sessions, plugins and settings across workspaces. Arrow keys select a match and Enter opens it. The sidebar can collapse to icons. Press / to focus the composer. Enter sends and Shift+Enter inserts a newline.

- Send a request from Home to open Chat at `/chat/<id>`. Prior turns appear above the reply box. Reviews and decisions lead with the verdict and keep the transcript under **Conversation and activity**. Existing `/runs/<id>` links still work.
- Under **Settings → Home → After dispatch**, choose **Stay on home** to keep the composer in place. You can continue a reply inline, start a **New topic** or choose **Open chat**. Briefings, searches, saved tasks and ticket previews stay on Home.
- Use **Save task** or start with `/todo` to file a request. **Work** is one list of everything, from this computer and the devices it manages, with a tab per state, folders, search, sorting and batch controls. Each row names the device it is on. Click saved work to read and change its prompt before you start it, also when it is on another device. Search includes repository names and short answer excerpts. **Review on this page** queues visible review requests individually and skips archived, parked and implementation tasks. A “Read-only” heading on line one or two also marks a saved review.
- A chat you type uses the access picked with the shield in the message box, with your plugins, MCP servers and shell commands. Its follow-ups keep it until you pick another one in the reply box, which counts from the next turn. Choose **Ask · read only**, or write “read only” or “don’t change anything”, to limit it. Workflow investigations, items started from a ticket queue and saved tasks that only investigate stay read-only, because they can carry other people’s text.
- **Full access**, **Auto** and **Ask first** also give Claude Code its own tools: your Chrome, through the Claude in Chrome extension, and Claude artifacts. There is no separate switch. Agents use dispatch’s own page and browser tools first, and publish an artifact only when you ask. Claude Code offers control of the whole screen only on a Mac and only in its own terminal, so for that open **CLI** in dispatch.
- With Ask first, or behind one of the older folder limits, a plugin tool asks in the chat first, and you can allow it always in this profile. **Settings → Agent access** lists those tools and takes them off again.
- Chats read saved checkouts and move edits into worktrees. The sandbox enforces this for Claude Code, and for Codex when the chat opens on the checkout. Elsewhere it is an instruction: if a saved checkout changed while the chat ran, the result says so.
- **Result → Run details and usage** lists the access in effect, the plugins and MCP servers the CLI loaded, and anything it refused.
- While an agent works, the chat lists its tool calls and browser steps with the latest screenshot. Afterwards the list folds into one line. **Activity** opens the full timeline as a panel beside the chat.
- Questions and reviews skip worktrees, setup, validation and publication. A chat about a repository with the dispatch browser switched on can use it. A read-only chat gets it only when you ask, for example “use the browser”, and can look but not click or type. Network and tool access still depend on provider support. Missing evidence can leave a review inconclusive.
- Review counts describe recorded replies, not distinct PRs or passing checks. Explicit verdicts can report findings or no findings. Missing evidence and unsuccessful attempts count as incomplete. Unrecognized wording stays unclassified. Check the report for qualifications.
- **Save fix as task** saves a local task linked to a finding. Open it to review or edit the instructions before starting work. **Later** pauses a stopped task. **Mark done** removes it from the briefing. Neither action publishes a change. A finished answer that lists things still to check asks one question instead: **Do them now**, **Save for later** as a Todo task, which stays listed in the chat until you start it. **Work** lists it too, also for the devices this computer manages, or **Skip them**. **Settle** in the chat list closes the chat as always.
- In a task, drag a panel by its title, resize the split or detach a supported panel into another window. **Result** opens the full evidence drawer. Drafts and tab layouts are local to the WebView.

### Widgets

- Drag a widget by its top bar, or its empty space with a mouse, and the others make room. Drag its lower right corner to resize it. With the keyboard, focus a widget: arrow keys move it, Shift with arrow keys resizes it and Delete removes it.
- Point at a widget to remove it; dispatch asks first. On one you made, **Edit in chat** opens the chat that made it, with the preview beside it.
- Ask in a chat to change Home: "move the terminal widget to the top" or "add the workflows widget". Built-in widgets are Terminal and Workflows.
- Ask for one of your own with `/widget my sprint tickets`, or in your own words: "make a widget with my sprint tickets". It previews beside the chat with a list of what it can read. It reaches Home only when you choose **Add to Home**.
- A widget you make reads only the sources on that list, through read-only connector tools. It has no internet access, files or logins. If a later change reads something new, Home asks before showing it. A new look applies at once.
- From dispatch itself, a widget can read: chats, plan limits with reset times and tokens by provider, token use by day (split by provider, model and project), how chats ran, pull requests, repositories and their Git state, projects, saved tasks, workflows and their activity, devices, open terminals (never their contents) and repository notes. The chat that builds it looks at the real values first.
- Data from chats updates as they change. Connector data, plan limits, Git state and the like refresh every five minutes while the window is visible. Plan limits and totals are for the device showing the widget.
- A request that names a saved repository, such as "add a widget to storefront", is treated as work in that repository. `/widget` always means Home.

### Dictate a draft

On this Mac, click the microphone on Home or in Chat. On first use, macOS requests speech recognition and microphone access. Choose **Stop dictation** to append the transcript to the current draft. **Cancel dictation** or Escape discards the recording. You still decide when to send. Recording stops after 55 seconds or when the window loses focus. Opening the profile switcher or leaving the page cancels the attempt.

If the microphone is crossed out, open one of your profiles in the Mac app. A server's own screen and browser windows have no speech bridge. For permission errors, check Dispatch under **System Settings → Privacy & Security → Speech Recognition** and **Microphone**. Choose a working input under **Sound → Input**. On-device recognition needs a supported language and downloaded speech files. Check **Keyboard → Dictation**. If the permission sheet took focus, click the window and retry. The development build signs the app locally. A rebuild may require fresh approval.

### Open a terminal in Chat

Use **Terminal** in the Chat header to inspect a working directory while keeping your draft, conversation and evidence open. One directory opens immediately. With multiple repositories, check the paths you want and choose **Open shells**. Each selected folder gets a separate shell in one panel. A missing folder stays unavailable. If a launch fails, the others remain usable. Use **+** to retry the missing selection or deliberately open another shell.

The shell runs on the current profile’s host with your account’s permissions. It has separate input and a separate process from the agent. Commands can change the same files the agent is using, even during a read-only turn. For changes, use the isolated worktree when available. dispatch waits for a worktree to be ready and never substitutes its source checkout. A question can use its existing checkout or private conversation directory without setup.

- Drag **Terminal** by its title to move the panel. Drag a shell title to a pane edge to split or to the middle to swap. Drag a divider to resize. Focus a divider and use the arrow keys or Return to balance.
- With a shell focused, use Ctrl+[ and Ctrl+] to cycle panes, or the configured numbered tile shortcuts to jump to a pane. The CLI focus and outline preferences apply here too. Narrow panels stack the shells.
- Keys do what they do in other terminals, here and in CLI: Ctrl+Backspace and Alt+Backspace remove a word, Ctrl with the arrows moves by word, and Shift+Tab and the function keys go to the program. In an agent, Shift+Enter starts a new line. Command+Backspace and Command with the arrows work by line on a Mac. Ctrl+K stays the search of dispatch.
- A program that follows the mouse gets clicks and drags, so its own buttons work. Hold Shift to select text there. Ctrl+Shift+C, or Command+C on a Mac, copies the selection. Shift+Page Up and Shift+End read back and return. A program can also copy to the clipboard of the window you are using, but never read it.
- Click **Terminal** again or close the outer panel to hide it. Reopening reconnects to the running shells and restores the split in this viewer. Follow-ups can reuse shells in unchanged directories. If the agent moves to another directory, earlier shells remain accessible in CLI.
- **Pop out** opens only that shell in a window of its own. Its panel says so and brings it back. Closing the window leaves the process running. Use the shell’s own **×** and confirm **End session** to end it in every window. Command-Q retains the normal local shutdown behavior.

### Organize chats

The sidebar lists projects first, then every chat without one by date. A **project** is a name plus any number of repositories. Projects go by last use, open on their three latest chats, and show when something in a closed one needs you. A project nobody used for a month moves under **quiet projects**, unless it is among the five latest, and comes back with its next message. Older chats load as you scroll.

**All chats**, from **All … chats** in a project, **archived** at the end of the list or Search, finds chats by name, project, device or archive, and moves or archives many at once. **Tidy up** there suggests archiving finished chats that were quiet for three months, once there are ten, and joining two projects with exactly the same repositories. **Look** shows the chats first. Every change has an **Undo**, and nothing is deleted. **Not now** hides the suggestions for a month on this device.

- A repository outside every project groups its own chats, so nothing needs setting up.
- When a chat changes repositories that share no project, a bar above the chat offers to group them. When two or more open chats are about the same ticket, it offers a group named after the ticket, such as `AB#9999`. **Not now** is remembered, and **Undo** ungroups. A chat gets one suggestion at most, ticket first. After two refusals in a row dispatch stops suggesting that kind of group, and **Always group** does it without asking. Both are in **Settings → Home**, saved per profile as `desktop.groupTickets` and `desktop.groupRepositories`.
- dispatch reads the ticket from the item a chat was started from, a link or ID a connector recognizes, or a written reference such as `AB#9999` in the request.
- A connector can add its own entry below it, such as **New sketch**, which makes a folder, adds it as a repository and opens a chat there ([Starting something new](INTEGRATIONS.md#starting-something-new)).
- **New project** makes one by hand. A name with a ticket reference, such as `AB#1234`, files chats that mention it.
- A chat is filed under the project you moved it to, else its ticket's project, else the project it was started in, else the only project holding every repository it changed. Anything else stays under **Chats**. A manual move is final.
- **+** next to a project starts a chat in it. If only another device has the repository, the chat runs there.
- **Archive**, in a chat's menu, puts a finished chat away without deleting it, with **Undo**. It waits in **All chats**, and the project stays even when all its chats are archived. A new message brings it back, and a merged pull request archives it. A push to the base branch does not, so you can go on. Search still finds archived chats. The time at the end of a row is how long ago something last happened there.
- **Needs you** filters the list in place. Drag a project heading, or use **Move up** and **Move down**, to reorder. **Sort all by last use** goes back to the usual order.
- Search (Ctrl or Command+K) also looks inside requests and agent messages and shows the matching words.

On narrow screens the list is its own page, **Chats**. Projects are stored in `desktop.workspaces`, their order in `desktop.projectOrder` and declined suggestions in `desktop.dismissedOffers`. Task-board folders are separate and unchanged.

### Work across repositories

Start with a request. To narrow discovery, open **Auto** under the composer and choose a repository or create a project. The active project stays visible and scopes Home, CLI and Workflows. A saved task retains its project ID and a conversation carries its original scope into follow-ups. Existing repository links, grants, branches and check recipes stay with their owners.

“Update Dashboard and Service together” can select two distinct saved Git repositories in one run. Routing uses explicit mentions, saved links, learned choices and repository fingerprints. When no code target is clear, the provider investigates in a private conversation directory without Git, dependency installation or a routing agent. An eligible implementation request can use `dispatch_worktrees` to request specific saved Git repositories. dispatch checks the scope and starts isolated work only after the investigation completes. The same owner continues the task. Explicit read-only questions cannot request worktrees. In Auto, an explicit follow-up such as “Fix it” can start implementation.

The provider chooses how to investigate with its available knowledge and tools. Its sandbox, network access and account permissions still apply. A chat without a repository can use a connector’s read tools when exactly one connection is available to it. Ticket read access grants no infrastructure access. Providers without tool support in read-only turns can report a missing code target. Choose the relevant repository under **Auto** for a direct change.

After implementation starts, the worker can request another repository with `dispatch_repository`. Crossing the project's scope requires a decision. A task supports up to eight repositories. Git changes have independent worktrees and checks. Plain folders still use in-place snapshots.

Desktop changes stop at local review. A finished chat then offers what its repository is set to under **When work is ready** (repository settings, **Extras**): **Open draft pull request**, or **Push to `<base branch>`** for repositories you work on alone. The arrow beside the button holds the other one, and using it once does not change the setting. Until you choose, a connector the repository uses can suggest one; otherwise it is a pull request.

**Push to `<base branch>`** never happens without the click and never forces. dispatch takes the newest commits from the remote, puts the change on top as one commit, runs the repository's checks on the result and pushes it, through the connector the repository delivers with. If that connector's push switch is off, nothing is pushed and the chat links to the switch. A repository that uses no such connector is pushed with Git and this device's own credentials. If the branch moves meanwhile, dispatch brings that in, checks again and tries once more. A conflict goes back to the chat's agent. If the remote refuses, for example because the branch is protected, the chat says why and the pull request is still there. Your own checkout moves along only when it can do so without touching your work: uncommitted edits to the same files, or commits you have not pushed, leave it where it is, and the chat says so. Your unpushed commits are not included. The chat stays open, and a reply starts from what was pushed. Linked repositories the change touched are pushed too, one after the other, so a later one can still be refused after an earlier one went through. Tested with real temporary Git remotes and agent doubles, not yet with a hosted code host. Git LFS files are not uploaded, because dispatch runs Git without its hooks.

For a pull request, check the evidence first. Each changed Git repository has its own PR and the service links related PRs. Enable the necessary connector actions first. A push can succeed before PR creation fails, so check the remote branch before retrying. Desktop workflows do not publish or merge. A full-access CLI can independently use your credentials.

### Ask dispatch

“Brief me”, “Check what needs my attention” and “What's blocking my PRs?” use local records. The PR answer reports last observed state, including linked repositories. “Show my tickets” requests up to 30 assigned items from an enabled connector. “Grab my tickets and start working through them” explicitly submits up to nine eligible queue items for local work, skipping existing work and saved references. It leaves schedules unchanged. “Pause workflows” and “Resume workflows” require confirmation.

Supported conversations expose `dispatch_director` for status and assigned work. A writable session can propose a separate local task with the same access. Each proposal needs a decision and cannot delegate again through this tool. Use `dispatch_settings` to propose a settings change. The CLI and integrations retain `director.workflows` and `director.paused`.

### Connected actions

An enabled plugin can recognize a request, supply a preview and offer a contextual shortcut for earlier conversations. The plugin supplies the labels and verifies the changes. If the required permission is off, **Enable** saves only that action on the connection shown until you turn it off. Provider access and plugin permissions are independent. Enabling a permission leaves the items untouched.

Confirm the exact selection in Chat. A changed selection requires another confirmation. Use **Refresh preview** if the preview expires. Only confirmed updates count toward the total. Check unconfirmed items before retrying.

### Models and delegation

The message box shows the provider, model and effort. Click it to search by provider or model, browse a provider or set the effort with the bars. Effort can be set without naming a model. **Ultracode** (Claude) and **Ultra** (Codex) appear beside the bars where the model has them. **Detect action** routes the request. Use **Model defaults** in that menu to save a starting model, including a lower-cost choice. Auto follows a saved repository preference, then the first available configured tier, then the provider default. It does not estimate difficulty. A repository discovered later can have its own preference.

Choose the next model in Chat, including during an answer. A compatible switch resumes the native session. A different provider or incompatible session starts fresh and receives up to four recent conversation excerpts. An incompatible switch between investigation and editing also carries the recent diagnosis into the worktree. Earlier turns stay visible in dispatch. An answer uses the access you picked, and is read-only only when you choose or ask for that. A change request in an adaptive conversation can acquire isolated worktrees. Explicitly read-only conversations stay read-only.

The Subagents setting allows supported providers to delegate. Each subagent is a sub-chat: a row in the turn that started it, which opens in a panel beside the chat. Claude Code reports what a subagent says and does; Codex reports only its task and state for its own subagents. A part handed to another provider shows everything that provider reports. A subagent without a final result at the end of the turn is marked as ended without a result. Native CLI tabs keep the provider’s own interface.

## CLI

Click **+** beside the tabs or press Command-T for a new tab, then pick a shell or a CLI: it starts at once in the folder shown above the choices. With no tabs open, this page is already there. **More options** opens the full launcher, with access, CLI history and sign-in. **Connect** checks an installed tool for use in CLI tabs only. **Sign in** opens the provider’s own login command in your home folder with default permissions. **More providers** links to installation guides. Refresh the list after installing a CLI or signing in elsewhere.

dispatch checks enabled providers and those you connect in CLI. Checks run on demand and reuse results for up to a minute. Session connections last for the service lifetime and leave tracked provider settings and workflows unchanged. Grok Build and Cursor share one entry when they point to the same executable. Separate installations stay separate. **CLI manages sign-in** means the native tool handles authentication when opened. dispatch has not verified an account or model entitlement.

Use **Folder** to search repositories and stopped tasks’ available Git worktrees, or choose your home folder. **CLI history** uses the provider's own resume picker for Codex and Claude Code with default access. Native input goes directly to the CLI outside tracked checks, delivery controls and queue limits. CLI lists native terminals. A linked terminal can show Diff, Preview, Files and Checks as evidence becomes available. Use **Open chat** for the conversation. Files shows the changed paths in the patch. A standalone CLI has no tracked diff or verification record.

**Pick up where you left off**, under those choices, lists your earlier Claude Code and Codex sessions on this device, also the ones you started outside dispatch. Click one to continue it in a new tab, in the folder it belongs to. The clock button at the far right of the tabs opens all of them with a preview, so you can read a session before you continue it. A session whose folder is gone can still be read there.

Terminals open on a connected device that you may manage are tabs here too, with that device’s icon. Type in them, split them and close them like any other; they keep running there when this window closes. A new tab always starts on this device. If a chat on another device hands work to a CLI tab, **Open** on its card goes to that tab.

These sessions are not chats: they stay in the CLIs, and Home and Search do not show them. dispatch reads the files the CLIs keep in your home folder, only when you open these pages, and saves no copy. It leaves out its own runs and scripted ones. Claude Code and Codex do not document these files, so a new version of either can empty the list. **CLI history** keeps working in that case. In a workspace, the list shows only the sessions of its projects.

A tab holds one or more terminals and has a name of its own, so ending its first terminal leaves the tab and the rest. Click **+** in a panel header to add a CLI beside it in the same tab, or to continue an earlier session there. Drag **+** to any panel edge to pick the position before choosing a CLI. Cancelling leaves the layout intact. Repeat to split a panel again. Narrow windows stack panels automatically.

- The wheel scrolls inside a CLI that follows the mouse, such as Claude Code and Codex in full screen. Elsewhere it scrolls the last 1,200 lines of the terminal, and typing returns to the end.
- Middle-click a tab to close it. A running session still asks first.
- Drag a tab along the strip to reorder it, or to a panel edge to combine it with that tab. Command-F finds sessions by name, group, or provider. Drag a search result to an edge to add it.
- Drag a panel title onto another panel to swap, onto an edge to split, or back to the strip to make a separate tab. Escape cancels a drag.
- Resize at the dividing line. Double-click it to balance or use the arrow keys and Return while it has focus. Double-click a panel title to expand or restore it.
- Ctrl+] and Ctrl+[ switch whole tabs. Chat and CLI use the same **Tiles** settings for mouse focus and focus outlines. The focus-by-number and full-screen shortcuts in **Keyboard** work within the selected group.

Double-click a tab or focus it and press F2 to rename it. Return or clicking away saves the name. Escape cancels. **Rename this terminal** in the tab layout menu names one terminal.

Use **×** on a panel for that session or on a tab for the entire group. dispatch lists live processes before ending them in all windows. A tab can live in a window of its own, for example on a second screen. Drag it out of the window and let go, or choose **Pop out this tab** at the end of the tab strip. Each window has its own tabs, with **+** for new ones and the same splits. Drag a tab onto another dispatch window to move it there: over the tab strip it lands where you let go, anywhere else it goes last. Drag a panel out to move only that one. **Put back in the main window** returns a tab, closing the window returns all of its tabs, and the terminals keep running. The main window counts the tabs that are elsewhere, and that button brings them all back. Only visible panels subscribe to output.

Running and Quiet describe recent output. Input likely is inferred from visible prompts. Only process exit determines Completed or Exited. Tracked tasks use their recorded lifecycle.

### Session continuity

Find conversations in **Work** or with Command-K. Opening a conversation or detaching one of its panels leaves the CLI layout alone. **Open in CLI** returns to a linked live terminal. **Open worktree in CLI** opens the launcher for an available worktree.

The desktop service saves workspace selection, named tab groups, panel order, selected views, focus and split proportions through `desktop.scope` and `desktop.sessions`. Older layouts migrate when opened on their original browser origin. After dispatch restarts, a tab that held a Claude Code or Codex conversation comes back and continues it when you open that tab, with CLI defaults even if it had more access before. Nothing is sent to the CLI. A tab with nothing to continue does not come back: a shell, another CLI, a session that had ended, one without a message yet, or one whose folder is gone. A short note above the terminal then says which tabs did not come back and why; a session that had ended is not mentioned, and neither is a tab someone closed. Codex picks its own session id, so dispatch recognizes a new Codex session by its folder and start time, and leaves it out when two started side by side in one folder. The conversation is then still under **Pick up where you left off**. After `/clear` in Claude Code, the tab returns to the conversation it started with. This is tested with doubles, not yet with the real CLIs. No terminal output or commands are saved in layout preferences.

A future option for process continuity is to let the existing terminal helper own its PTY independently, with a private local socket per session, owner checks, a bounded screen snapshot, explicit shutdown and orphan cleanup. Until reconnection and lifecycle guarantees are tested, stopping the service still ends its terminals.

## Workflows

All work that goes on by itself is here, made by you or by an agent, once or again and again. **Needs you** has what failed or asks something, **Now** what goes on, on every connected device, **Next** what waits for a set time, and **Repeats** what runs on a schedule. A background job, the job after it and the plan that waits for both are one workflow with steps. **Done** has the last day’s finished background jobs. Parked chats of another device show on that device only. Pausing all workflows also holds parked work; a plan held past its time asks what to do.

Say what you want in a chat: “every Monday at 9 tell me what is open”, “every two hours check the site, only tell me if it is down”, “check the folder until there are ten files”. The agent calls `dispatch_workflow` and one card shows the times, the next one, what it may do and the full instructions. **Start it** is the only confirmation it needs. The same way you can list, change, pause, resume, run or remove one. You do not have to ask: when what you say shows that something comes back (“I do this every Friday and forget”), the agent answers first and then offers it in one sentence. Say yes and the card appears. **+ New workflow** and `/workflow` open the editor instead. With no workflows yet, the page offers examples: each one waits in a new chat until you change and send it, and **Set it up yourself** opens the editor.

- **When.** Set times on weekdays, every day or chosen days; every 5 minutes to 24 hours, also only between two times; every so many days or weeks; days of the month, the last one, or the first Monday; from and until a date. Once at a set time, or after a background job, is a parked chat.
- **What it may do.** It only reads files, it runs commands and changes things with the access of your chats, or it only reminds you, which starts no agent.
- **A command that decides first** costs nothing. When it succeeds, nothing happens; when it fails, an agent starts with its output. For one that runs every few minutes or hours, the same output again, numbers aside, starts no second agent for a day. It may take up to a minute.
- **What you hear.** The agent says whether a result is news. News is announced once and its chat is listed in the sidebar, the newest of each workflow only. Everything else is in the row’s history. A check that says nothing about it counts as news.
- **Until something is true.** A workflow set up to wait for something stops for good once that has happened.
- **When dispatch was closed** at a set time, it runs once when it is back, up to 12 hours late. One marked to run only on time is reported as missed. A workflow you start, move or resume waits for its next time. A start that fails is tried again after 2 and 10 minutes. If the model you chose is no longer available, another one does it and the row says so.
- **Kept:** the last 200 results of each workflow, and its newest 50 chats plus those you replied to, pinned or still have to answer.

Creating workflows from a chat, the free command, reminders, news and restarts are live-verified with Claude Code; with other agents they are tested with doubles. Claude Code’s own timers are turned off in dispatch, because they end with the turn.

In the editor, **Preview** summarizes the definition without running anything. **Save paused** creates or edits a workflow. **Resume** requires a separate confirmation. The same rule applies to `director.workflows` changes through settings. Save the definition first, then set `paused` to false on the unchanged saved definition. Global pause takes precedence.

Use **Manual only** to keep an enabled workflow out of schedules and webhook processing. Select a row to see recent check history. The Workflows badge and dispatch’s own notifications can show every check, only news and problems, or neither. A scan can start work. Open the linked task for its actual result.

Workflows made in the editor start paused. They can operate globally or in a project. **Observe** reads live data and records candidates. **Active** can start agents. **Check now** runs only the selected workflow in its saved mode. It leaves pending notifications queued. **Check all now** is available from All projects and runs enabled policies across projects, including active policies. Pausing stops new scans and leaves existing tasks alone. Earlier repository policies retain their original scope until turned off. Keep one active writer per queue. A private schedule draft supplies timing only and never activates a workflow.

- **Engineering briefing** summarizes existing records without a provider. It needs no repository.
- **Check or task** does what you wrote, with the provider’s existing access. Observe records it without making a model call. The success criteria guide the agent. They are not automated verification. Missing access can leave work incomplete.
- **Ticket queue** defaults to weekdays at 09:00, 12:30 and 16:00. Choose a permitted read connection if several are available. A queue reads tickets independently of code routing. Equivalent permitted board configurations appear once. The same ticket can concern zero, one or several repositories. An explicit change naming saved code can go straight to isolated work. Other tickets start with investigation. Scheduled scans submit at most one item per scan.
- For the [Azure Boards connector](https://github.com/LOLCODED/dispatch-ado), enable board and work-item reads. For a shared read connection, expand the connector in **Settings → Integrations** and save the organization, project and optional team. Existing permitted configurations remain available. Changing a connection does not activate a workflow. Its automatic queue uses assigned unstarted work in the current team sprint and excludes linked PRs. Alternatively configure a saved query with the appropriate owner, state and eligibility in Work sources. Tracker writes require separate configuration.
- **Service alerts** checks Microsoft Graph through Azure CLI at 08:30 weekdays using an exact configured sender. It uses the newest URGENT or RECOVERED subject per matching suffix to decide whether to request a read-only investigation.
- **Pull request reviews** monitors tracked PRs across workspace members. Schedule checks every five minutes. Webhook + schedule uses a 30-minute fallback. Active can request a repair on the primary PR’s recorded head after a failed check or formal change request. A failure or change request on a linked PR is reported against the owner for manual follow-up. Two consecutive automatic follow-ups trigger a decision. Optional scheduled catch-up lists up to 30 open non-draft PRs involving the signed-in user per eligible connection.

### Signed notifications

Use a trusted forwarder restricted to the specific hook path. Never expose the entire desktop listener. dispatch installs no public listener, webhook subscription or forwarder. Supply separate private secret files in the data directory before service startup. Choose **Webhook only** or **Webhook + schedule** in Workflows. Use Observe to check routing first.

| Source | POST path | Secret file | Forwarded data |
| --- | --- | --- | --- |
| PR | `/hooks/reviews` | `reviews.secret` | Original GitHub bytes, `X-GitHub-Delivery` and original signature |
| Ticket | `/hooks/tickets` | `tickets.secret` | A trusted relay sends a unique delivery ID and the workspace ID displayed in Workflows, for example `{"id":"delivery-42","workspaceId":"all"}` |

Both endpoints verify `X-Hub-Signature-256` as `sha256=` followed by the lowercase hex HMAC-SHA256 of the exact request bytes. The ticket receiver expects the relay's normalized, signed message. Raw tracker notifications require adaptation. A notification requests a fresh connector read. Webhook text cannot supply commands or task instructions. Delivery IDs expire after seven days. SQLite coalesces bursts over two seconds. A busy service can delay the read. A periodic service tick also checks for pending notifications.

## Verification and limits

Run `npm run desktop:build`, `npm run desktop:test`, on Linux `npm run desktop:smoke`, `npm run check`, `npm run test:unit` and `npm run e2e`. Coverage includes real temporary Git worktrees, revision checks, SQLite recovery, PTY detach and reattach, signed notification handling, and browser fixtures. Provider turns, external connections and the speech bridge use controlled doubles in these tests.

Live microphone recognition, webhook delivery through a relay, provider authentication, throughput at high concurrency and end-to-end time and token savings still need live measurements. The native shell is a local development build.

## Verification scope

An assigned infrastructure ticket previously inherited the repository used to read its queue. Desktop tests cover repository-free intake, concurrent board submissions, access revocation and one owner requesting two isolated worktrees. These tests use provider and connector doubles. Live provider timing, token costs and cross-directory session resumption have not been measured for this flow.
