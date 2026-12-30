# Profiles and devices

- A **profile** is what you are working on: its chats, projects, widgets, Home and workflows. It is **kept on** one device, and your other devices can open it from there.
- A **device** is a computer that runs dispatch. It holds agent sign-ins, repositories and terminals, and a chat runs on one of them.

Every copy of dispatch can do the same things. A **server** is not a special kind: it is a device that stays on and has no screen of its own, so you reach it from your other devices.

| | Profile | Device |
|---|---|---|
| Holds | Chats, projects, widgets, Home, workflows | Agent and GitHub sign-ins, repositories, terminals |
| Where you choose it | The bottom of the sidebar | Beside the message box |
| Where you manage it | **Settings → Profiles** | **Settings → Devices** |

They are separate choices. With a profile that is kept on your server open, a chat can still run on this computer, on the server or on any other connected device.

## Before you let another device in

This is for one owner on a private network. **A chat can run shell commands on the device it runs on, and a browser gets full access to the device it opens.** Connect only devices you own, through a private HTTPS address only you can reach. Never publish that address to the internet. Keep work and personal sign-ins on separate devices or under separate accounts.

dispatch itself listens on loopback only. A private proxy in front of it provides HTTPS. It must keep the public-facing Host and Origin headers, path and cookies, and stream responses without buffering. Use a certificate your devices trust, and do not log request bodies or cookies.

## Connect two devices

On the device you are using, choose **Settings → Devices → Connect a device**. With [Tailscale](https://tailscale.com/) running, dispatch asks each online device on your network whether it runs dispatch too and lists the ones that do. It looks only while this window is open. For any other address, choose **Enter an address instead**.

Both devices then show the same number. Approve it on the other one, or decline if the numbers differ. If nobody is at the other device, use a one-time code from it instead: enter the code while you wait, or paste its whole link as the address. A server nothing is connected to yet asks for the code right away. Requests expire after a few minutes, work once and are limited in number. Until you approve, a device learns only the other one's name and whether it stays on.

**Or ask in a chat.** Say “connect my MacBook”, or just ask about a chat on it, or press **Connect in a chat** under **Settings → Devices**. The agent looks for your devices on your Tailscale network, asks you once here, and sends the request. dispatch itself shows the number, never the agent, and you approve on the other device as always. If that device is not open yet but both are connected to the same device, such as a server, that one passes the request on: a card shows on the other device, one click opens it, and its numbered request follows. This works from a device that manages the shared one, while the shared one and the device you ask are on and up to date. Otherwise type “let my other devices reach this one” in dispatch there.

dispatch turns this on in Tailscale itself. Where that needs your password, as on most Linux computers, you get the command instead. What Tailscale already serves at that address for something else is left alone.

If Tailscale’s own access rules keep the two devices apart, the agent says so and shows the rule that is missing. You add it yourself in the Tailscale admin console.

What the agent cannot do with this: approve a request, use an address someone typed or a page mentioned, ask to manage a device, or open an address that Tailscale Funnel has made public. Two devices of the same name are left to you. It is not offered in unattended turns or in chats sent from another device. An agent with full access to a computer can still do there what you can, dispatch’s own files included, so give full access only where you accept that.

When you approve a computer, you choose what it gets:

| Permission | Allows |
|---|---|
| Open a profile | Reading and adding to that profile. Each profile kept on the device has its own switch |
| Read chats | Looking up what was said in chats and CLI sessions here, in every profile kept on this device, and how background jobs are going. A profile that is not running is read from its file and not started. No files, settings or terminals, and secrets it recognises are removed before anything is sent |
| Run chats here | Using this device's agent sign-ins, within its own limit |
| Manage this device | Approving, changing and removing devices, moving profiles there and opening its screen. Treat it like full access |

A phone or browser opens the device's address, chooses **Ask to join** and always gets full access.

## Let other devices reach this computer

A computer accepts nothing until you turn this on under **Settings → Devices**. dispatch suggests the command that gives it a private address, such as `tailscale serve --bg http://127.0.0.1:4318`. Run it yourself, then choose **Check and turn on**. dispatch turns it on only after this very computer answers at that address. It works while dispatch is running.

Turning it on gives nobody access: you still approve each device. Chats from other devices also stay off until you choose the most access they may get.

## Set up a server

**In a container.** In a checkout, run:

```sh
ORIGIN=https://your-private-host docker compose -f deploy/container/compose.yaml up -d --build
ORIGIN=https://your-private-host docker compose -f deploy/container/compose.yaml exec dispatch node bin/host.mjs pair
```

**Without one**, on Linux or macOS, install Node.js 24 or later, Git and a Rust toolchain. Then, as a dedicated unprivileged account:

```sh
npm ci
npm run host:build
npm run host -- start --origin https://your-private-host
npm run host -- pair
```

Use the exact HTTPS address of your proxy, without a subpath. It forwards to `http://127.0.0.1:4318`. `--port` changes that.

`pair` runs in a second terminal and prints a one-time link and QR code for a browser, and a code for the app. Either gives full access. Whoever can use this terminal owns the server, so this proves it is yours.

The first browser that opens the server is asked five things:

1. **Names**: the first profile, the server, and whose accounts are signed in on it, such as "personal". You see these wherever you choose where a chat runs.
2. **Agents**: what is installed and signed in. Installing shows the agent's own installer command and runs it only after you agree. You sign in yourself, in a terminal on the page. **Settings → Devices** and **Settings → Integrations** show whose account each agent uses, where its CLI says so, and sign it out. A connected device shows its accounts only to devices that may manage it.
3. **Look**: the chat layout, theme and motion.
4. **May your computers run chats here?** The answer is no until you change it, and it sets the most access any of them gets.
5. **What to connect**: choose this server in dispatch on a computer, or open its address on a phone. The request appears on this step with a number; approve it if the other device shows the same one. A code or QR code is there if you prefer.

Each step can be skipped and changed later. Without a browser, `npm run host -- setup` asks the same in the terminal.

After the first device you no longer need the terminal: everything is on the server's own screen under **Settings → Devices**. `npm run host -- devices` and `npm run host -- revoke <id>` list and remove devices from a terminal. Data is in `~/.dispatch-host`. To use another directory, add `--data-dir` to every command.

## Run a chat on another device

Choose the device beside the message box. The choice shows whose accounts it uses, and stays hidden while you have only this computer.

- The chat keeps running when your computer is off. Progress, questions and approvals appear in the same chat, and any of your devices with the profile open can answer or stop it.
- If this profile is not kept on that device, only this chat is sent: your message, attachments, and for a reply the first request and recent turns.
- A chat starts at most once. If the device is off, the chat waits, and you can cancel it or run it here. If the connection dropped while sending, it cannot move until the device answers, because it may already have started.
- A connection such as GitHub also belongs to a device. **Settings → Integrations → Connectors** has a switch for each one. **Set up** opens that device's own page, where you install its tool and sign in yourself. Agents there can then use that account within what you allow it. A chat about to run on a device without a connection you have on here says so first.
- A connector you add from a folder belongs to a device too, and every profile on that device has it. You can switch it on or off from another device that may manage this one, but its folder is added only on the device itself, because its code runs there.
- A bad connection is safe: dispatch asks again until it is sure, and a chat or a reply sent twice still arrives once. If a device no longer has a chat, because it was reset or restored, the chat ends and says so.
- If a device gets another address, for example after you rename it in Tailscale, connect it again at the new one. Its chats, its permissions as you approve them now, and the profile it keeps carry on.
- Repositories match by their `origin` address. If the device lacks one, it offers to clone it with its own Git sign-in. Changes stay there until they are pushed.
- Something new that a connector on the device can start, such as **New sketch on Shed**, is made from this computer when it may manage that device. The chat about it waits in the message box here and runs there, also when the repository has no Git address and so exists only on that device. If the device does not run chats for this computer, dispatch says so and offers to open its own screen instead.
- Ask about a chat on another device in your own words: “how is the copy on my MacBook going?” The agent finds it there and reads what was said, its state now and its background jobs with their progress. The device must be on, let this one read its chats or manage it, and run a dispatch that can answer. This goes one way: to ask here about the MacBook, the MacBook must be open to this computer. Every profile kept there is looked at, and the answer names the one it came from. Live-verified with Claude Code between two copies on one computer, not yet between two physical ones or with a Mac.
- Change something there without going to it: “tell the Mac to copy only the photos”, “stop that copy”. dispatch also offers this by itself, for example to retry a job that failed. A card shows exactly what will happen, you can edit the words, and nothing happens before you click. This needs **Manage this device** there. CLI sessions and terminal tabs can be read but not changed this way.
- Let something wait for another device: “when the copy on my MacBook is done, check the files here”. dispatch watches it there, shows its progress here, and starts the steps you ticked once it ends. If that device sleeps, it waits until it answers again. Both were live-verified with Claude Code between two copies on one computer, not yet between two physical ones or with a Mac.
- A chat that ran on another device has **Changes**. They are read from that device each time and never saved here, so the device must be on and must let this one run chats.
- If this computer lacks a repository of the chat, **Clone it here** clones it with this computer’s own Git sign-in into `~/dispatch-repositories` and adds it. **I already have it** picks a folder instead, and only accepts one with the same `origin`. It is added without checks or setup commands, so nothing in it runs until you choose them.
- Terminals stay on the device they run on. If you may manage a device, its menu opens its own screen, and **Open on** in a chat goes straight to that chat there. That screen is also what a phone sees.

## Library: your repositories on every device

**Library** in the sidebar lists the repositories of the open profile, however many devices have them. The device that keeps the profile is where they belong, so one that is there has no mark. A small icon shows a copy on another device, and anything that needs you comes first with its fix beside it.

- **The plus button** adds a repository: pick one from the code hosts you connected, such as GitHub, or paste a Git address. It is cloned on the device that keeps the profile, or on this one when there is no other. Both devices are asked what they can reach.
- **Bring it here** clones a repository with this device’s own Git sign-in. **Take it off** removes it from dispatch on this device only: its folder and chats stay, and it comes back as it was. That is refused while a chat uses it or it has commits that were not pushed.
- **Put on** hands a repository to the device that keeps the profile. Its commits are pushed first, without force, then that device clones it. If it has no Git address, dispatch offers to make a private repository on the code host you already use. That device must let this one run chats.
- **What follows a repository:** its name, base branch, what happens to finished work, where chats start, notes, review and evidence switches, the co-author line, agent rules and protected paths. A change on one device reaches the others.
- **Commands** such as checks and setup follow too, but wait until you allow them on each device, because they run there. A device that manages the server allows them there when it puts the repository on it.
- **What stays:** access, connections, network, databases, services, and any line that looks like a secret.
- Git stays the master copy of the code. dispatch never merges or overwrites anything in your folders.

### Plugins

Connectors you add are in the same list, marked with a puzzle piece. The puzzle filter shows only them.

- **Add one** with the plus button: choose **Plugin**, then pick its repository or paste its Git address. It goes on the device that keeps the profile when this one may manage it, and otherwise on this one.
- **Each device asks once** before it runs a plugin, because it runs with your permissions. A plugin that is on the server does nothing on your computer until you allow it there.
- **New versions** are looked for every 15 minutes. **Update** loads the new one without a restart. If it does not load, the old one keeps running and the row says why.
- **A folder you added yourself** stays as it is and gets no updates. **Updates from Git** in its card switches to a copy that dispatch keeps, and leaves your folder alone.
- **What travels:** the name, picture, description and address of a plugin and which devices have it. Its switches, settings and sign-ins stay on each device.
- A plugin belongs to a device, so taking it off removes it from the other profiles there too. Only profiles that use it show it in their Library.

New chats start on the device that keeps the profile when it stays on and can run them. You can choose another device beside the message box.

## Open and move profiles

The profile list at the bottom of the sidebar shows the profiles kept here and, under each connected device, the ones it lets you open.

**Settings → Profiles → Kept on** moves the open profile to another device that you may manage, or back. Moving copies everything first, and the old device then opens it from the new one.

- **What travels:** every chat with its requests, final answers, project and repository names, changed file names, branches, commits and pull request links. Also projects, widgets, the Home layout, workflows, and the list of repositories with the settings named under Library. A project lists the repositories a device has, and picks up the others once they are added there; a repository without an `origin` address stays with its device. Common token formats are removed first, but treat the copy as readable by anyone who can read that device's disk.
- **What stays:** terminals, tool output, file contents, settings and sign-ins. What a widget may read is approved on each device.
- Work done offline follows later. If two devices reply to the same message, the later reply becomes a linked chat. A device whose clock is more than five minutes ahead is refused.
- A workflow **runs on** exactly one device, and only while that device is on. A workflow whose device does not come along is paused.
- A profile moves away from a computer only on that computer itself. A server lets go of one when you may manage it and nothing in it is running or unpushed. It keeps the old folder under `Moved profiles`.
- After a profile moves, other devices that had it open are told and keep their copy.

## Disconnect, delete and recover

- **Disconnect a device** under **Settings → Devices**. Copies of the profiles it keeps move from this computer to the system trash. The device keeps the originals.
- **Delete a profile** from the profile list. dispatch lists uncommitted and unpushed work first, moves the profile to the system trash, and leaves your own repositories and other devices' copies alone. Stop its chats and terminals first. A profile kept on a server cannot be renamed or deleted from a browser: move it to a computer first.
- **A lost device:** remove it under **Settings → Devices** on the device it could reach, or with `revoke`.
- **Update a server:** see below. Devices stay connected.

## Update a server

A server that was installed with the installer updates itself:

```sh
curl -fsSL https://github.com/LOLCODED/dispatch/releases/download/preview/install.sh | sh -s -- --server
```

The app on a [Mac](DESKTOP.md#install-on-a-mac) or [Linux](DESKTOP.md#linux) updates the same way.

It prints the command that starts it. Give that command to systemd, your container or whatever keeps it running. The launcher it starts stays in place, runs the server as its child, and starts it again on the new version after an update.

- **From another device:** when a new version is out, the sidebar of a computer that may **Manage this device** offers it for both. If only the other device is behind, the sidebar stays quiet and **Settings → Devices** offers it. It updates the other devices side by side and itself last. A device that is off is told once it is back on, while this computer is on. Nothing but the request goes from one device to the other: each downloads and checks the new version itself.
- **What happens:** it downloads, waits for running chats, stops, copies the databases and settings, and starts the new version. Open terminals close. If the new version does not answer, the old version and that copy come back by themselves. The last three copies are in `backups` in the install folder, `~/.local/share/dispatch-server` unless you chose another with `--dir`.
- **Which versions:** **Stable** gives finished releases, **Preview** the newest build made to try out, after it passed its checks. Devices you update from here follow this choice.
- **Trust:** every release is signed. A device refuses one that is not signed with the key built into it.
- **Different versions** cannot share chats until both are updated, but asking for the update still works.

A server that runs from a checkout or an image you build, such as the container above, is not changed by dispatch. Finish active work, stop it, rebuild and start it with the same data directory and address.

Connections made before profiles could be kept on any device do not carry over. Connect those devices again.

## What has been verified

Three copies of dispatch on one Linux computer, with separate data and a private HTTPS proxy, were run with Claude Code (Haiku): connecting by number and by code, a chat on the server, moving a profile there, opening it on a second computer, a reply from that computer, a server restart, moving the profile back and disconnecting. The Linux app was driven through first start, opening a profile from a server, a server's own screen and disconnecting.

Tested only with simulated agents: other providers, questions and approvals on another device, cloning, workflows, and opening a computer to others. The macOS app's part has not been run yet.
