# Connect to a private Dispatch server

Use a server profile when the repositories, tools and provider logins belong on another machine. Closing the Mac app leaves that machine running. To keep all work on the Mac, use [local profiles](DESKTOP.md#profiles) instead.

## Before you start

This mode is for one owner on a private network. **Every paired device can run shell commands with the host account’s permissions.** Use a dedicated unprivileged operating system account, trusted devices and a private HTTPS address restricted to you. A terminal can read that account’s files and credentials. Keep work and personal credentials on separate hosts or under separate operating system accounts.

Use a dedicated hostname with no other services on it. Never publish the service to the internet. The host listens on loopback only. Your private reverse proxy must terminate HTTPS, preserve the public-facing Host and Origin headers, path and cookies, and stream responses without buffering. Use a certificate trusted by the client. Do not log request bodies or cookies.

## Run on the server

On Linux or macOS, install Node.js 24 or later, Git, a Rust toolchain with Cargo, and the command-line providers you use. Open a trusted checkout of the v2 branch. Run these commands as the account that will own the work.

```sh
npm ci
npm run host:build
npm run host -- start --origin https://your-private-host
```

Replace the example with the exact HTTPS address of your proxy, including any nonstandard HTTPS port. Use the root address without a subpath. The local target defaults to `http://127.0.0.1:4318`. To change it, pass `--port` to start and update the proxy target.

If you already use a private tailnet, an option on a dedicated machine is [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve). Check `tailscale serve status` and your network access rules first. With a free HTTPS endpoint, run `tailscale serve 4318` in a separate terminal. Use the HTTPS address it prints for `--origin`. Leave any existing routes alone. Do not enable public forwarding.

Keep the host and proxy running. Dispatch creates no startup jobs, proxy rules, provider logins or external subscriptions. The default data directory is `~/.dispatch-host`. To change it, append `--data-dir /path/to/private-directory` to **every** host command. Use a separate directory and private hostname for each environment. Keep its contents private, including `desktop.json`, which holds the local control token.

## Pair your Mac or phone

1. In another terminal on the host, run `npm run host -- pair`.
2. On the Mac, choose **Profiles → Connect to Server…**, name the profile and enter the same HTTPS address. On a phone, open that address in the browser on your private network.
3. Give this device a recognizable name and enter the code. A code works once, expires in ten minutes and is replaced when you request another. Ten failed attempts invalidate it.
4. Configure repositories and integrations on the host. Use the host account’s own CLI sign-ins. Pairing leaves the Mac’s existing accounts and data in place.

The device receives a secure, HTTP-only cookie valid for 30 days. Each browser or app profile pairs separately. The server stores only a digest of the device token. Browser storage can retain drafts and preferences, so use only your own devices. If the server is unavailable, you can still switch profiles from the Mac menu.

## Continue chats on your other devices

A server profile above is a remote screen: everything runs on the server. A **shared** profile is the other way round. Each device keeps its own agents, terminals, files and logins, and the server keeps a copy of the conversation, so any device can continue it with its own account.

Profiles are local until you share them, and a local profile sends nothing. To share one, run `npm run host -- pair` on the server, then open **Settings → Sharing** in the profile, or on Linux **Share with my devices** in the profile menu, and enter the address, a device name and the code. Chats from other devices then appear in the sidebar with a device icon.

- **What is copied:** every chat in the profile, including earlier ones. That is requests, final answers, project names, repository names and remote addresses, changed file names, branches, commits, pull request links, models and device names. Common token formats are removed first, but that is a safety net: treat chats as readable by anyone who can read the server's disk.
- **What stays:** terminals, tool output, file contents, attachments, settings and credentials.
- **Continue here** starts a new session with the first request, recent turns and the state of the work. Native provider sessions are not copied. Changes that were not pushed stay on the device that made them, and the chat says so.
- Finished turns sync within seconds, and work done offline follows later. A turn in progress appears once it finishes.
- If two devices reply to the same message, the later reply becomes a separate, linked chat. Names, pins and projects go to the latest change. Keep the clocks right: the server refuses a device that is more than five minutes ahead.
- Repositories match by their `origin` address, so paths can differ. A chat about a repository you lack here still works and offers to add it.
- **Stop sharing** removes other devices' chats from this one, and can delete what this device sent from the server. Copies on your other devices stay. `npm run host -- revoke <device-id>` stops a lost device.

Use a separate server instance, with its own address and `--data-dir`, for each profile that must stay apart, such as work and personal. Before you share a work profile, check that your employer allows its content on your server.

Sync is tested with simulated providers and local servers.

## Disconnect and recover

- Choose **Profiles → Sign Out This Device** or the sign-out icon in the browser to revoke that device. **Forget Server…** removes the Mac connection. Sign out first or revoke it on the host.
- For a lost device, run `npm run host -- devices`, then `npm run host -- revoke <device-id>` using its ID. Revocation closes the device’s live streams and blocks future requests. Work already started on the host continues.
- To update, finish active work and stop the foreground host with Control-C. Rebuild and start it again with the same data directory and HTTPS origin. Paired devices and saved layouts persist. Live terminal processes end when their host service stops.

On-device dictation requires the local Mac app. Use the in-app folder browser in repository settings to select one or several server paths. A loopback preview URL refers to the viewing device, so use captured evidence when a preview is available only on the server.
