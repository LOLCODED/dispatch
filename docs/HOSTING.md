# Profiles, devices and your own server

## Profiles and devices

- A **profile** is what you are working on: its chats, projects, widgets, Home and workflows. It is stored only on this computer, or on a server so that several of your devices can open it.
- A **device** is where a chat runs, and whose agent sign-ins it uses. It is either **this computer** or **a server**: another computer that runs dispatch and stays on.

They are two separate choices. One server can do both jobs, but adding a server as a device never shares a profile, and storing a profile on a server never lets it run your chats. Each has its own page in **Settings**: **Profiles** and **Devices**.

| | Profile | Device |
|---|---|---|
| Holds | Chats, projects, widgets, Home, workflows | Agent sign-ins, repositories, terminals |
| Where you choose it | The bottom of the sidebar | Beside the message box |
| Leaves this computer when | You store it on a server | You run a chat on a server: only that chat is sent |

## Before you start a server

A server is for one owner on a private network. **A device with full access can run shell commands as the server's account.** Use a dedicated unprivileged account, devices you own and a private HTTPS address only you can reach. Keep work and personal sign-ins on separate servers or under separate accounts.

Use a dedicated hostname and never publish it to the internet. The server listens on loopback only. Your private proxy must terminate HTTPS, keep the public-facing Host and Origin headers, path and cookies, and stream responses without buffering. Use a certificate your devices trust. Do not log request bodies or cookies.

## Set up a server

**In a container.** In a checkout, run:

```sh
ORIGIN=https://your-private-host docker compose -f deploy/container/compose.yaml up -d --build
ORIGIN=https://your-private-host docker compose -f deploy/container/compose.yaml exec dispatch node bin/host.mjs setup
```

**Without one**, on Linux or macOS, install Node.js 24 or later, Git and a Rust toolchain. Then, as the account that will own the work:

```sh
npm ci
npm run host:build
npm run host -- start --origin https://your-private-host
npm run host -- setup
```

Use the exact HTTPS address of your proxy, without a subpath. It forwards to `http://127.0.0.1:4318`. `--port` changes that. On a private tailnet, [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) can be the proxy: check `tailscale serve status` first, then run `tailscale serve 4318`.

`setup` runs in a second terminal and asks four things:

1. **Agents.** It shows what is installed and signed in. If you choose one to install, it prints the agent's own installer command and runs it only after you agree, as your user. You sign in yourself, with the command it prints.
2. **Name and accounts**, such as "Shed" and "personal". You see both wherever you choose where a chat runs.
3. **May your computers run chats here?** The answer is no until you change it, and it sets the most access any of them gets.
4. **Your first device.** It prints a one-time link, the same link as a QR code, and a code. Whoever can use this terminal owns the server, so this proves it is yours.

You can change all of this later on the server's own screen, under **Settings → Devices**. There, one window installs an agent, turns it on and opens its sign-in page. Data is in `~/.dispatch-host`. To use another directory, add `--data-dir` to every command.

## Add a device

After the first device you no longer need the terminal.

- **A phone or browser:** open the server's address and choose **Ask to join**.
- **A computer with the app:** choose **Settings → Devices → Add a server** and enter the address.

Both show a two-digit number. A device that already manages the server shows the same number and asks you to approve. Decline it if the numbers differ. Requests expire after a few minutes, work once and are limited in number. A device learns nothing about the server until you approve it.

A browser always gets full access. A computer gets only what you leave on, starting with the first thing it asked for:

| Permission | Allows |
|---|---|
| Open the stored profile | Reading and adding to it |
| Run chats on this server | Using its agent sign-ins, within the server's own limit |
| Manage its devices | Approving, changing and removing devices. Treat it like full access |

**Add a device** in the same list makes a one-time link, QR code or code instead. The list shows each device's access and when it was last seen, and can rename or remove it. `npm run host -- devices` and `npm run host -- revoke <id>` do the same from a terminal.

## Run a chat on a server

Choose the server beside the message box. The choice shows whose accounts it uses, and stays hidden while you have only this computer.

- The chat keeps running when your computer is off. Progress, questions and approvals appear in the same chat, and any of your devices with the profile open can answer or stop it.
- If this profile is not stored on that server, only this chat is sent: your message, attachments, and for a reply the first request and recent turns.
- A chat starts at most once. If the server is off, the chat waits, and you can cancel it or run it here. If the connection dropped while sending, it cannot move until the server answers, because it may already have started.
- Repositories match by their `origin` address. If the server lacks one, it offers to clone it with the server's own Git sign-in. Changes stay on the server until they are pushed.
- Terminals stay on the device they run on. **Open this device** shows the server's own screen, which is also what a phone sees.

Personal computers never accept work from other devices.

## Store a profile on a server

Choose **Settings → Profiles → Store this profile on a server**.

- **Copied:** every chat, including earlier ones, with its requests, final answers, project and repository names, changed file names, branches, commits and pull request links. Also widgets, the Home layout and workflows. Common token formats are removed first, but treat the copy as readable by anyone who can read the server's disk.
- **Not copied:** terminals, tool output, file contents, settings and sign-ins. What a widget may read is approved on each device.
- Work done offline follows later. If two devices reply to the same message, the later reply becomes a linked chat. The server refuses a device whose clock is more than five minutes ahead.
- A workflow of a stored profile **runs on** exactly one place: a computer, only while it is on, or the server.
- **Stop storing it there** removes other devices' chats from this computer and can delete what this one sent.

A server stores one profile. If it already has another, dispatch asks before combining them. For work and personal, use two servers.

## Remove and recover

- **Remove a server** under **Settings → Devices**. A profile stored there stays stored.
- **Delete a profile** from the profile list at the bottom of the sidebar. dispatch lists uncommitted and unpushed work first, moves the profile to the system trash, and leaves your own repositories and other devices' copies alone. Stop its chats and terminals first.
- **A lost device:** remove it under **Settings → Devices** from another one, or with `revoke`.
- **Update a server:** finish active work, stop it, rebuild and start it with the same data directory and address. Devices stay connected.

Earlier versions listed a server among your profiles. Such an entry is now under **Settings → Devices**, with its sign-in. If the server also stores your current profile, it is connected already and you can ask it to run chats. Otherwise choose **Connect**.

## What has been verified

Two dispatch services on one Linux computer, with separate data and a private HTTPS proxy between them, were run with Claude Code (Haiku): approving by number, a chat that finished while the asking computer's dispatch was stopped, a reply in the same session, and a code change that was checked and committed on the server. The container and `setup` were run too, including the Claude Code installer.

Tested only with simulated agents: other providers, questions and approvals on a server, cloning, stored profiles and workflows. The macOS app's part has not been compiled or run yet.
