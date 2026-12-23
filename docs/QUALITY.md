# Quality

What "done" means in dispatch. [TESTING.md](TESTING.md) says which suites exist, [UI.md](UI.md) how screens are built. This page says what has to be true before work is handed over.

A rule that a machine can check belongs in a check, not here. When a bug gets past this page, add the check or test that would have caught it in the same change. Add a line here only if no check can.

## Every change

1. **Reproduce first.** For a bug, see it happen, or find the exact code that causes it, and write the test that fails.
2. **Use it as the owner does.** Run the real path end to end: the button, the chat, the other device. Passing tests show the parts work, not that the feature does.
3. **Try the unhappy path.** Tool missing, signed out, device offline, answer too large, stopped halfway. Each says what happened and what to do next.
4. **Say what was not checked.** Name what only ran against a double. Never report a fix as working before retrying the thing that failed.

## What the owner sees

- Plain words. No JSON, control lines, stack traces, exit codes or bare ids where a name exists. Structured output gets a designed view with details behind a click. If it cannot be read, say so in a sentence.
- Look at a screenshot with realistic data: long names, many rows, empty, failed, light and dark, narrow. Look at it, do not only save it.
- Nothing touches, overlaps or jumps. A notice has space on every side.
- The same action works the same in the browser, the desktop app and on a chat from another device. If it cannot, the screen says why and offers the next step.
- One click for the usual choice, with the other choices next to it.

## Connectors

Run `dispatch connector check <folder>` first. It fails on a broken contract, imports from outside the folder, missing or failing tests, unmarked secrets, screens that use the network or ignore light and dark, a tool that sounds like a write on a read action, and a `status()` that breaks when its tool is missing.

It cannot see these, so check them by hand:

- **A real run.** Use each tool once in a real chat, against the real service, on the device it is for. A fake only repeats what its author assumed. Do not run a write that publishes, uploads, spends or deletes without the owner's word: list it as unchecked.
- **What it depends on.** Every program it calls exists on that device, not only on the author's.
- **Limits.** A call has 60 seconds. Longer work starts a job and offers a tool to ask about it. Answers stay under 4 MB, with the largest real picture or log as the test.
- **Switches.** Each action is one thing a person might refuse. Anything that publishes, uploads, spends or deletes has its own write switch.
- **Errors** name the cause and the fix, and never contain a token.
- **Cleanup.** Stopping the chat leaves no process, slot or lock behind.
- **Fakes** answer the way the real service was seen to, including its failures.

## Handing over

Say what changed, what you ran and saw, and what is unchecked, in that order.
