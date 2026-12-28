<div align="center">

# <img src="docs/assets/dispatch-logo.svg" alt="" width="32" height="32" align="absmiddle"> dispatch

[![dispatch checks](https://github.com/LOLCODED/dispatch/actions/workflows/ci.yml/badge.svg)](https://github.com/LOLCODED/dispatch/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

**One window for the coding agents you already use. Hand them work, answer the questions that matter, and try the result before you keep it.**

Codex · Claude Code · Cursor · OpenCode · pi · local models

[Quick start](#quick-start) · [What you get](#what-you-get) · [Is it safe?](#what-agents-can-reach) · [Status](#status) · [Docs](#docs)

![An agent asks for a decision in dispatch: it shows screenshots of a todo app, "Try it yourself" opens the running app inside the chat, a todo is added and filtered, then "Looks good" sends the work on to its checks](docs/assets/dispatch-review.gif)

</div>

dispatch is a free, open source app for macOS and Linux. Each change gets its own Git worktree, your real checks run on the result, and when the agent needs you, you get a short question with the running app next to it.

It is not another agent. It runs the CLIs you picked, with the logins they already have, and calls no model API itself.

## Quick start

On a Mac with Apple silicon, or on 64-bit Linux (Intel or AMD), paste this into a terminal:

```sh
curl -fsSL https://github.com/LOLCODED/dispatch/releases/download/preview/install.sh | sh
```

dispatch opens when it is done. A short setup asks which agents to use and where your work should run. You need Git and at least one agent CLI; the installer brings the rest and checks each download. This is the preview, and it updates itself. It needs your password only on Ubuntu 23.10 or later, for [one rule it shows you first](docs/DESKTOP.md#ubuntu). To remove it, see [Remove the app](docs/DESKTOP.md#remove-the-app).

<details>
<summary>Build it from source instead</summary>

You need Node.js 24+, Git and Cargo, and Swift on macOS. The app runs from this folder, so keep it.

```sh
git clone https://github.com/LOLCODED/dispatch.git
cd dispatch
npm ci
npm run desktop                   # build and open the app
npm run desktop:launcher          # Linux: add it to your app launcher
```

</details>

Prefer a browser tab, or a server that stays on? See [In the browser](#in-the-browser) and [Your own server](docs/HOSTING.md).

## What you get

### Everything in one place

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/dispatch-home-dark.png">
  <img src="docs/assets/dispatch-home-light.png" alt="Home with example data: chats grouped by project in the sidebar, a message box, counts for what needs you, is working, is saved and is done, and widgets for provider usage and workflows">
</picture>

Home tells you what needs you. Start a chat, and dispatch groups it by project in the sidebar. Want something else on Home? Type `/widget provider usage` and an agent builds it. You approve what it reads.

### Pick the agent for each chat

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/dispatch-message-box-dark.png">
  <img src="docs/assets/dispatch-message-box-light.png" alt="The message box with its model menu open: models from Claude Code and Codex, effort bars and an Ultracode button, beside the device, access and AFK controls">
</picture>

- **Any model, any effort.** Switch provider in the middle of a chat, and it carries on with the recent conversation.
- **Ask for help from another one.** "Let Codex review this" starts a subagent on Codex, next to the chat.
- **Local models too**, through Ollama, LM Studio, llama.cpp or vLLM with Claude Code, OpenCode or pi.
- **Stepping away?** The cup turns on AFK for that chat: the agent takes its recommended option instead of waiting for you, and tells you which.
- **Claude Code or Codex out of usage?** Continue the same change with another provider.

### One list of work

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/dispatch-work-dark.png">
  <img src="docs/assets/dispatch-work-light.png" alt="The Work list: everything on every device in one table, with filters for needs you, working, saved and done, an Answer button on a waiting question and Start buttons on saved work">
</picture>

Everything you started, on every device, in one list. Answer what is waiting, or start something you saved for later with `/todo`.

### Questions you can test

For work on a UI, the agent can stop and show you: screenshots with captions, and **Try it yourself**, which opens the running app inside the question. It can also build two to four designs and let you choose.

![An agent drives a todo app in the dispatch browser: each step is listed under the live page, then the checks pass and the change is ready for review](docs/assets/dispatch-live-browser.gif)

You can watch the agent's browser live, and replay every step later. When a change is ready, **Walkthrough** shows what changed, which checks ran and what is still open.

### Your checks decide when it's done

- **Your checkout stays as it is.** Each change gets its own branch and worktree.
- **Your tests, lint and build run on the exact files the agent produced.** The diff decides which: a docs change skips the browser suite.
- **A failed check goes back once** to the agent that wrote the code, in the same session.
- **You choose what leaves.** Land it on a branch or open a draft pull request. Nothing is merged or deployed for you.

### Guides to hand over

![A guide made by an agent opens over the chat: a practice copy of an orders screen points at each step while the reader picks a filter, exports and downloads](docs/assets/dispatch-guide.gif)

Ask for something to send to somebody, and the agent makes a page they can try, step by step. Download it as HTML that still works, or as a PDF.

### Real terminals

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/dispatch-cli-dark.png">
  <img src="docs/assets/dispatch-cli-light.png" alt="The CLI page: one tab holds Claude Code, Codex and a shell side by side">
</picture>

Use the CLIs directly in tabs and splits. Workflows run checks and briefings on a schedule.

### Your other devices

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/dispatch-phone-dark.png">
  <img src="docs/assets/dispatch-phone-light.png" width="280" alt="Home on a phone, with the same message box, counts and widgets">
</picture>

Keep a profile on your own [server](docs/HOSTING.md) and open it from another computer or a phone. Chats there keep running when you close the laptop.

## Why dispatch

I tried other harnesses and didn't stick with them. I wasn't looking for a Claude Code or Codex replacement, and I didn't want a giant agentic workflow with manager agents. I wanted something stable that I could hand tasks to, let the agents work them out, and get back two things: relevant questions, and a real playground to test the result in.

dispatch is the first time I've felt like I run a team instead of babysitting one. I steer, the agents do the work, and I'm not juggling browser tabs, terminals and context to keep up.

## What agents can reach

Agents run commands as your user, so use repositories you trust. You pick how far they can go, for all chats or one:

| Access | What it means |
| --- | --- |
| **Full access** | Never asks. Reaches your files, credentials and network, like your own terminal. |
| **Auto** | The agent's own safety review checks each step and stops at risky ones. |
| **Ask first** | You allow each command and change in the chat. |

**A new desktop install starts with Full access.** Pick another with the shield in the message box, and keep it with **Use … for new chats** in the same menu. OpenCode and pi run only with Full access. [The guide](docs/GUIDE.md) has the details.

- **Local by default.** dispatch listens only on your own machine. Reaching it from other devices is off until you turn it on, over your own private network.
- **No dispatch account.** Your code goes to the model provider your CLI already uses, and nowhere else unless you connect something. dispatch itself only asks GitHub whether there is a new release.
- **Your logins stay put.** Each CLI keeps its own; dispatch copies no credentials.

## In the browser

The browser version is one local service with its own data. It has the tasks, questions and checks, but not profiles, devices, widgets or terminals.

```sh
git clone https://github.com/LOLCODED/dispatch.git
cd dispatch
npm ci
npx playwright install chromium
node bin/dispatch.mjs install    # runs the latest release in the background and adds the `dispatch` command
dispatch                          # print the address
```

Open **http://127.0.0.1:4317**, add a repository, pick the checks you trust, and dispatch your first ticket.

The install puts a release in `~/.local/share/dispatch`, runs it as a user service (systemd or launchd) on port 4317, and links `dispatch` into `~/.local/bin`; it prints the line to add if that folder is not on your PATH. From then on:

```sh
dispatch                          # print the address, starting the service if it is stopped
dispatch kill                     # stop the service (refuses while runs are working unless --force)
dispatch add "Fix the header spacing"   # save a task from any terminal
dispatch repo add ~/code/site     # save a repository with the setup page's suggested checks
dispatch update                   # install the newest release
```

Working on dispatch itself? `npm start` runs the checkout in the foreground on port 4317 until you press Ctrl+C, and `npm run dev` runs your working copy on port 4327 with its own `.dispatch-dev/` data, rebuilding the frontend and restarting the server after each `web/` edit.

New project? Type a path that doesn't exist yet. dispatch creates the folder, with or without `git init`, and gives it a browser smoke check so the agent's first scaffold is verified too.

## How it works

```
ticket ─▶ worktree ─▶ agent turn ─▶ checks on the exact tree ─▶ local commit ─▶ (optional) push + draft PR
                          ▲                   │
                          └── one repair ─────┘
```

1. **Intake.** Ticket text, or a link a connector recognises, is normalised. The repository comes from the ticket or your only saved repository; otherwise dispatch asks. Tick several repositories for one change across them, or let the agent decide among all of them. No model routes anything.
2. **Isolate.** A new worktree and branch from the base commit. Setup recipes run outside the agent's sandbox.
3. **Implement.** One agent owns the ticket, start to finish, in one native session.
4. **Verify.** The diff decides which checks run. They run against a snapshot of the tree, and the tree is re-checked after every step.
5. **Hand off.** A local commit that matches the tested tree. Push, pull request and ticket updates happen only through connector actions you switched on.

Follow-ups, answers and repairs reuse the same session and worktree, and re-run only the checks that haven't already passed on the identical tree.

## Status

dispatch is early and says so. Every feature is labelled **live-verified** (run against a real provider) or **tested with doubles** (automated tests with controlled CLIs and real Git and Chromium).

- **Live-verified:** Codex runs, repairs, follow-ups, questions and review; Claude Code runs; desktop chats with commands and MCP tools in each access mode on Codex and Claude Code; recovery from a Claude Code usage limit through an approved switch to Codex; read-only Azure Boards ticket intake through an external connector; local models through Ollama with Claude Code, OpenCode and pi; the dispatch browser on Codex and Claude Code; tasks across several repositories; check scopes; the browser smoke check; new repositories.
- **Live-verified, desktop:** the Linux app; a server and computers sharing a profile; running a Claude Code chat on another device; widgets built by Claude Code.
- **Live-verified, effort:** Ultracode on Claude Code.
- **Built, not yet run by hand:** the macOS app in version 2.0.0, which automated checks build.
- **Tested with doubles:** guides and other documents to hand over; AFK mode; asking to allow hosts the sandbox refused; Cursor, and OpenCode and pi with hosted models; Claude Code questions and review; usage-limit recovery with partial edits and other provider choices; UI review questions with screenshots and the live app; the live browser stage; offline walkthrough export and contributed workspace views and run tiles; the GitHub connector; ticket comment writeback, state moves and run-event notifications; connector agent tools; repository memory; following a repository's AGENTS.md over the brief.

## Docs

- [Desktop](docs/DESKTOP.md) — the app: profiles, Home, widgets, chats, terminals, workflows
- [Your own server](docs/HOSTING.md) — devices, pairing, what syncs and what stays
- [Guide](docs/GUIDE.md) — setup, runs, checks, browser, memory, connectors, delivery, configuration
- [Architecture](docs/ARCHITECTURE.md) — lifecycle, validation, delivery internals
- [Integrations](docs/INTEGRATIONS.md) — providers, connectors, and writing your own (tickets, delivery, notifications, agent tools)
- [Contributing](CONTRIBUTING.md) · [Testing](docs/TESTING.md)

## Development

```sh
npm run check        # syntax and UI library checks
npm run build
npm run test:unit
npm run e2e          # or one lane: npm run e2e:run | e2e:setup | e2e:tasks | e2e:ui | e2e:smoke
npm run dev:ui       # frontend with hot reload against a backend on 4317
```

`npm run readme:media` retakes the pictures above with example data and a scripted agent (needs ffmpeg). Add a name, such as `stills` or `dispatch-guide`, to `node scripts/readme-demo/record.mjs` to retake one.

Automated suites use controlled CLI doubles and never touch provider credentials. `npm run live:smoke` is explicitly live and spends real Codex usage.

Backend: Node built-ins only. Frontend: React, Tailwind CSS, Vite and shadcn/ui. Desktop: Swift on macOS, Electron on Linux, and a small Rust helper for terminals.

## License

[MIT](LICENSE)
