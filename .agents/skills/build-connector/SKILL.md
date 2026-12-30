---
name: build-connector
description: Create, change or review a dispatch connector (a plugin that adds tools, tickets, delivery or a screen). Use for any folder dispatch loads with "dispatch connector add".
---

# Build a connector

The contract is "Writing a connector" in [docs/INTEGRATIONS.md](../../../docs/INTEGRATIONS.md). The bar is "Connectors" in [docs/QUALITY.md](../../../docs/QUALITY.md).

1. **Watch the real thing first.** Run the service or CLI by hand. Note its real output, its errors, how long it takes and how large its answers are. Build the fake from that.
2. **Choose the switches.** One action for each thing a person might refuse. Publishing, uploading, spending and deleting are separate write actions.
3. **Write it in its own folder**, using only the `dispatch` object: `package.json`, `index.mjs`, `README.md`, `test/`. Work over about 45 seconds becomes a job with a tool to follow it.
   Something the owner does with a finished change (deploy, publish, send to testers) is a `result` button, not only an agent tool. A `brief` tells the agent when to use your tools.
   Files that can grow past a gigabyte belong in Settings › Storage: add `storage.list`, and `storage.remove` where the owner may delete them. Time the list on a slow, cold disk; past a few seconds, answer with `measuring: true` and finish in the background.
4. **Test the failures too:** tool missing, signed out, refused, timed out, answer too large, stopped halfway.
5. **Run `dispatch connector check <folder>`** until it passes, and read its advice.
6. **For a screen,** render it in `npm run dev` with real data, light and dark, wide and narrow, and look at it.
7. **Use it in a real chat** on the device it is for. Call every read tool, and each write the owner approved. After changing code, dispatch needs a restart to load it: ask the owner, do not restart it yourself.

Finish with which tools ran for real, which only ran against the fake, and what it needs installed.
