# Test strategy

## Suites

| Command | Coverage | Count on this revision | External requirements |
|---|---|---|---|
| `npm run check` | Syntax of `src/`, `scripts/` and `tests/` | — | Node |
| `npm run build` | Frontend bundle under `dist/client`; the unit and browser suites serve it, so build once before them | — | Node |
| `npm run test:unit` | `tests/*.test.mjs` plus each connector's own `src/connectors/<name>/test/*.test.mjs`: engine lifecycle, live service, Codex app-server and exec parsing, Claude stream-json and MCP bridge, providers, models, usage recovery, process handling, HTTP API, delivery orchestration, memory, the connector contract, registry, permissions, loader and run events, each built-in connector, review, tasks, serving isolation, analytics, browser evidence and walkthroughs, diff, recipe text, repository resolution and per-task repository selection, linked repositories, landing, run tree | 776 tests | Node, Git and loopback ports |
| `npm run e2e` | Five lanes against a controlled worker (`scripts/e2e-server.mjs`) with real Chromium: run lifecycle, usage recovery, plain folders, visual edits and walkthroughs (`@run`, 23), repository and provider setup (`@setup`, 12), task board and multi-repository landing (`@tasks`, 7), interface and layouts (`@ui`, 18), and browser smoke checks (`@smoke`, 2). `npm run e2e:<lane>` runs one lane. | 62 tests | Chromium and a port derived from the worktree path, so concurrent runs in other worktrees never share a server (`DISPATCH_E2E_PORT` overrides) |
| `npm test`, `npm run test:e2e` | Build, then the unit or browser suite | — | as above |
| `node src/connectors/github/smoke.mjs` | Real `git push` to a local bare remote through dispatch and the GitHub connector, with a `gh` shell shim | — | Git |
| `npm run live:smoke` | Explicitly live: three disposable Codex tickets, a follow-up and two reviews | — | Signed-in Codex; consumes usage |
| `node scripts/multi-repo-smoke.mjs [--owner you] [--agent] [--keep]` | Explicitly live: creates three private GitHub repositories (api, frontend with a `staging` base, service) with `gh`, registers them in the dispatch at `--url` (default the dev server on 4327), dispatches one ticket across all three with the enabled provider (`--provider claude` by default; never enables one), expects three commits and three passed checks, opens three draft pull requests (frontend onto `staging`) and checks their bases and cross-links with `gh pr view`, lands them onto `main`/`staging`/`main` and checks the remote did not move, then deletes the repositories unless `--keep` | — | Signed-in `gh`, a running dispatch with the provider enabled; consumes usage |

Check, build, the unit suite and the browser lanes are the mandatory checks and never call a provider or use credentials. Unit tests assert what the browser cannot observe (fail-closed invariants, rejected inputs, restart recovery); flows a person can see are asserted once, in the browser lane that covers them. Engine and service tests use controlled adapter doubles (`tests/live-double.mjs`) and real temporary Git repositories. The README's Status section lists what has been live-verified.

## Acceptance matrix

| Risk | Automated evidence |
|---|---|
| A run publishes after only some checks pass | Live failed-check and E2E handoff tests |
| Stale evidence counts for a changed revision | Live check-mutation test |
| Repair loop runs forever | Bounded repair test |
| Duplicate ticket starts twice | Engine conflict test and the HTTP 409 test |
| Two live runs start at once | Engine queueing test (one live worker) |
| Cancelled work later publishes | Queued and in-flight cancellation tests |
| Restart silently repeats work | Recovery interruption test |
| Timeout becomes success | Process timeout test |
| Ticket text becomes shell code | Argument-literal process test; no command is built from ticket text |
| Local server serves arbitrary files | Static allowlist/API path tests |
| Browser checks are merely claimed | E2E check launches real Chromium and saves artifacts |
| UI is unusable on a phone | 390px viewport/navigation/form/overflow browser test |
| Critical flows throw frontend errors | Browser happy path records and asserts no page errors |
| Delivery pushes when disabled or force-pushes | Core delivery tests drive `tests/forge-double.mjs`, an in-memory code host; ticket tests drive `tests/tracker-double.mjs`. Neither names a real service, so the core suite passes with every built-in connector folder deleted. Switched-off actions and unused connectors make zero calls |
| Repository notes leak into the worktree or repairs | Memory lifecycle tests |

## Repository checks

A live project's recipes must assert the properties that matter for that repository. An agent may edit tests too; do not let it redefine its own acceptance gate unnoticed. Keep baseline regressions and trusted acceptance recipes outside its editable scope or require explicit review of changes to them.

## V2 workflow acceptance cases

A real bug-fix run left the operator looking at a follow-up prompt, with verification spread across the timeline and screenshots. Preparing a stakeholder handoff meant assembling a separate report. The cases below use synthetic repositories and records to test opening a finished change directly to the evidence, continuing it with written feedback, and sharing the result offline.

| Workflow | Exercise and observable result | Coverage |
|---|---|---|
| Share a visual change | Submit a synthetic support request and capture the confirmation. Open Walkthrough from the ready run, preview it and download the HTML. A recipient opens it offline on a phone-sized viewport and sees three screenshots, generic action captions and check counts. | `walkthrough.spec.mjs` with a controlled worker and Chromium. `walkthrough.test.mjs` covers old attempts, failed actions, duplicate frames, accepted failures and linked revisions. |
| Review a backend change | A real backend handoff listed passing checks without the scenarios they exercised. Open a ready invoice change with default behavior verification. Compare the input, expected and observed values for a changed rule and a nearby regression. Open the downloaded report offline and verify it carries the same explanation. | The browser test uses a Claude Code double and a real configured check. Unit tests cover stale and failed results, malformed proof, mismatches, and named scenarios from saved checks. |
| Review a finished change | Open a ready run directly to Walkthrough. Read the summary, tested revision and checks. Open the Land confirmation from the handoff area, or write follow-up feedback in Chat and switch back to the report with your draft intact. | Chromium covers this path on a phone-sized viewport. Unit tests cover wrong-revision images and the report fallback without screenshots. |
| Keep several tasks moving | Start a UI change and a service fix, switch away while both run, then return to the right task and continue the same session. Verify the changes live in separate worktrees and the follow-up has its own revision-specific result. | Existing run and task tests cover parts of the scenario. A timed trial with concurrent real work is pending. |
| Keep working after a provider runs out of usage | Claude Code stops after making a partial edit. Reopen the task, choose Codex, and confirm that it starts a fresh session with the partial edit intact. Dispatch checks the completed revision before handoff. | `usage-recovery.spec.mjs` with a controlled worker and Chromium. Unit tests cover explicit consent, same-session retry, provider startup failure and typed usage errors. |
| Ship one feature across repositories | Start a request-form change with a frontend and an API. Verify the handoff lists both changed revisions and the required checks from each repository. | Existing multi-repository browser tests exercise isolated worktrees, per-repository checks and landing. |
| Compare against a known baseline | Run a browser check that saves an image of a clipped menu on the base and the fixed menu on the passing revision. Open the ready task and verify both appear with their own revision and outcome. | Chromium covers capture from the existing base replay through the completed report. Unit tests cover mismatched revisions, recipes, repositories and image paths. |
| Apply feedback after visual review | Ask for a change to the confirmation. Continue the same task, check the new revision and export its new walkthrough. Open the earlier result as historical evidence. | Existing tests cover same-session follow-up and check reuse. The walkthrough unit tests cover attempt isolation. The complete review loop remains to be exercised on a real task. |

## Evidence semantics

- Check output is bounded to the latest 100,000 characters per process.
- Browser retries are zero; an assertion is not hidden behind automatic reruns.
- Screenshots and traces are retained for successful browser checks too.
- Screenshots support inspection; assertions establish the automated pass signal.
- A revision hash is taken before checks and verified before handoff.
- A cancelled check remains cancelled even if a process exits zero after cancellation.

## Not yet covered

1. **Crash injection:** terminate before and after push, pull request creation and ticket writeback; reconcile safely.
2. **Environment isolation:** services, databases and ports used by checks do not bleed across tickets.
3. **Live acceptance:** Claude Code questions and review over MCP, and the GitHub connector with a real `gh` login, as opt-in runs excluded from default checks.
4. **Human acceptance:** sample merged outcomes for defects that automated checks missed.

## Testing discipline

Rerun focused tests during development; run the complete prescribed suite before handoff. A failed suite is a failure to investigate, not permission to weaken an assertion. Do not repeatedly rerun expensive suites without a change or a specific flake hypothesis. Report infrastructure failures separately from application defects.

Playwright references: [web assertions](https://playwright.dev/docs/test-assertions), [trace viewer](https://playwright.dev/docs/trace-viewer). Node reference: [test runner](https://nodejs.org/api/test.html).

## Does an agent know when to make a guide?

`node scripts/guide-intent.mjs --provider claude|codex` asks your signed-in CLI, on disposable repositories, with messages that do and do not ask for a guide. It uses your plan, so run it by hand after changing the `dispatch_guide` description or `guideAsk`. `--only <text>` picks messages, `--repeat <n>` repeats them, and `--full` lets the guide be finished.
