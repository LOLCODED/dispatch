---
name: verify-change
description: Check a change to dispatch before calling it finished. Use before every handover, after fixing a bug, and when asked to test, QA or verify something.
---

# Verify a change

The bar is [docs/QUALITY.md](../../../docs/QUALITY.md). Read it, then:

1. List what the change touches: a run's lifecycle, a screen, a connector, a setting, syncing between devices.
2. For a bug, confirm there is a test that failed before the fix.
3. Run the focused tests while working. Before handover run `npm run check`, `npm run build`, `npm run test:unit`, and the browser lanes that cover it (`npm run e2e` for a run's lifecycle).
4. Start `npm run dev` (its own port and data) and do what the owner would do. Never use, restart or signal a dispatch that is already running.
5. For a screen, take screenshots with long, empty, failed, light, dark and narrow content. Open each one and fix what looks wrong before showing it.
6. Break it on purpose: tool missing, signed out, offline, stopped halfway.
7. For a connector, also follow the `build-connector` skill.
8. Before a push to `main` or `v2`, run `npm run ci`. It repeats GitHub's checks in Ubuntu, where some things fail that pass on this computer.

Finish with what changed, what you ran and saw, and what is unchecked. If a check failed or was skipped, say so first.
