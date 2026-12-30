# UI library

Every screen is built from the pieces below, so the same look always means the same thing. If a piece is missing, add it here and to `web/components/ui/` first, then use it. Do not style a one-off on a page.

`npm run check` runs `scripts/check-ui.mjs`. It counts raw buttons, home-made dialogs and alerts, fixed colours, text sizes and corner sizes outside the library. The counts in `web/ui-baseline.json` are exceptions from before the library. They can only go down: a new one fails the check, and after removing some, run `node scripts/check-ui.mjs --lower`. Never raise a number by hand.

## Notices: pick by meaning

Use `Notice` from `components/ui/notice.jsx`. People learn what each look asks of them, so never choose a kind for its colour.

| Kind | Use it when | Look | Can be dismissed |
|---|---|---|---|
| `decision` | Work has stopped until the owner answers | Amber fill, question icon | No |
| `problem` | Something failed. Say what, and what to do next | Red fill, alert icon | Only if it no longer matters |
| `caution` | Work can go on, but there is something to know first | Plain card, amber icon | Yes |
| `result` | Work finished and has a next step | Plain card, green icon | No |
| `suggestion` | dispatch has an optional idea | Dashed outline, no colour | Always, and the answer is remembered |
| `note` | A plain fact, or a confirmation with Undo | Grey fill, info icon | Yes |

- `placement="bar"` sits above the chat and stays in view. `inline`, the default, sits next to what it is about.
- Show one bar for each concern. Order from the top: `decision`, `problem`, `result`, `caution`, `suggestion`, `note`.
- `Problem` is the short form for a form or action error: `<Problem>{error}</Problem>`.
- Buttons inside a notice are `NoticeAction` with the same kind.
- Two refusals in a row stop a kind of suggestion. Every suggestion needs a setting that brings it back.

## What an agent says

An agent's words go through `AgentText`, and nothing else renders them. `readMessage` in `src/agent-message.mjs` separates its prose from the `DISPATCH_*` lines it prints for dispatch. Everything that shows, copies, sends, searches or shortens a message uses it or `plainMessage`, so such a line never shows as raw text, even when it is unknown, broken or half written. Code blocks and what a person typed stay as written.

- `TestedList` in `components/ui/results.jsx` shows each `DISPATCH_PROOF` as one row: the scenario, a `Change` or `Nearby` tag, and the result. Steps, expected and observed are behind a click.
- Results say only what the record proves. `Passed`: what was seen equals what was expected. `Failed`: it does not. `Not proven`: nothing was recorded. `Reported`: the agent describes it in words that dispatch cannot compare.
- A record that cannot be read gets the row "A test result could not be read." It is never dropped in silence.
- `YourTurn` shows `DISPATCH_YOURS`: what only the owner can do. It has no buttons; the message box asks how it went.
- `StillToCheck` shows `DISPATCH_REMAINING`, work an agent can still do. Once saved for later, the same list says so and holds the button that starts it; never add a second list. A report that ends on a question (`closingQuestion`) asks that question instead of what to do with the rest, and what the agent showed for it stays above the folded conversation. A commit line is never shown.
- `ResultButtons` and `ResultOutcomes` in `components/run/ResultActions.jsx` show what plugins offer on a finished change: a button beside push, then a `result` or `problem` notice with the plugin's link.
- Show values as words, not JSON. Say what happened, not the id or code behind it.

## Work for later

dispatch offers to park a chat with `ParkCard`; there is no Park button. A parked chat keeps its place in the list and stays open, with `ParkedBar` above the message box. When its time comes, or was missed, it counts as needing its owner. The card always says what has and has not started. A plan that waits for work names that work; the time left is shown beside it as an estimate and never decides anything.

## Commands and the agent's work

A command someone can run or read back uses `CommandShell` from `components/ui/command-shell`. A step that waits for a yes uses `ApprovalShell` from the same file: `ApprovalCard` fills it. Everything in a turn sits where it happened: `placeWork` puts steps, sub-chats and jobs between the messages by their time, and `work-marks.mjs` keeps those places for turns whose steps are not loaded. The agent's steps use `WorkLog`: plain words while it works, one line once it is done, the full shell when opened. Sub-chats (`SubChatSummary`) and commands the owner ran (`CommandRecord`) fold the same way. A failure is red only while nothing worked after it. New text, tables and commands arrive with a short motion; with reduced motion they are simply there (`useTyped`, `prefersReducedMotion`). It plays once, when the thing has just happened: `useFirstSight` keeps it from playing again on coming back.

Background jobs (`components/run/Jobs.jsx`) show in three places from one list, `web/lib/jobs.mjs`: `JobStrip` is one line on the message box however many there are, in a chat parked on that work the same jobs open from the parked bar instead, `JobCard` stays where the jobs began, and the Workflows page has every device. There, jobs that wait for each other or share a purpose and the plan that waits for them are one flow (`web/lib/flows.mjs`), in the first section that fits: Needs you, Now, Next, Done; what repeats is under Repeats. A flow opens on the six steps that still matter, a section shows ten. Trouble comes first, then what ends next. A list shows four rows and then "Show N more". A finished job leaves the strip once it was on screen; a failure stays until someone deals with it.

A choice that needs context opens on the first press and is only chosen by the button inside it, as `TalkOption` in `ChoiceQuestion` does for conversations. Wherever a provider or model is named, its icon stands beside it (`providerIcon`, `ProviderMark`).

## Motion (hard rule)

- An animation that never ends moves 60 times a second: `steps(n)` with 60 steps for each second between two keyframes, such as `spin 1.1s steps(66) infinite`. Fewer looks jerky. No steps at all redraws a fast screen up to 360 times a second.
- It moves only `transform`, `rotate` or `opacity`. `shareMotionClock` makes all of them redraw at the same moments.
- For a curve, add keyframes; `steps()` has no easing. A blinking caret is meant to jump.
- Motion that ends uses normal easing: `settle` from `lib/motion`, or a CSS transition.
- `tests/animation-cost.test.mjs` fails on any other.

## Buttons

| Need | Use |
|---|---|
| The one next step on a screen | `Button` (default, filled) |
| The one next step, with rarer ways to do the same thing in a menu | `SplitButton` from `components/ui/split-button.jsx` |
| Another real choice beside it | `Button variant="outline"` |
| Accepting a suggestion | `NoticeAction kind="suggestion"`, never filled |
| Cancel, dismiss or a quiet action | `Button variant="ghost"` |
| Something that cannot be undone | `Button variant="destructive"` |
| A familiar action with little room | `IconButton`, which always has a tooltip |

At most one filled button is visible in a view. Labels say what happens: "Group", not "OK".

A notice that waits for something measurable holds `NoticeProgress`.

## Tooltips (hard rule)

Every icon that is a control or carries meaning says what it is on hover and on keyboard focus. There are no exceptions, on any screen.

- `IconButton` does it by itself. For any other element, give it a `title` or an `aria-label`: `TooltipLayer`, mounted once for the whole app, shows it. Do not build another tooltip.
- An icon that only repeats the word beside it is decoration: `aria-hidden="true"`.
- Say what a press does ("Bring billing to this computer"), or what a mark means ("Also on Home PC"). A control that cannot be used here says why, so use `aria-disabled` rather than hiding the reason.
- `tests/e2e/tooltips.spec.mjs` opens every screen and fails on an icon without a name. Add a new screen to its list.

## Loading (hard rule)

Whatever waits for data shows a placeholder in the place and size of what comes. Never a blank space, a sentence such as "Loading…", or the empty state before the answer is in.

- `components/ui/skeleton.jsx` has the pieces: `SkeletonRows` for a list, `SkeletonLines` for text, `SkeletonValue` for one number or badge, `SkeletonPage` for a page, and `Skeleton` to build the shape of anything else.
- Keep "not loaded yet" (`null`) apart from "nothing there" (`[]`). A failure ends the placeholder and says what went wrong.
- Give the placeholder a label for screen readers. Data that is already here stays on screen while it is refreshed.
- Work that someone started, such as Pushing or Installing, keeps its words. `npm run check` fails on loading words.

## Show it, then let it be changed

- Show state as a picture with a word or a mark, not as a sentence. The thing that shows a state is also what changes it.
- What is normal gets no mark. Mark only what differs, and put the fix beside what needs the owner.
- A file the agent changes (`ChangingFile`) opens over the chat like any other file. Old values are struck through next to new ones, only what just arrived lights up, and pressing a cell or line asks about it (`AskAbout`, shared with pointing in a running app). `OpenedCover` is the frame of every opened file.
- A panel that came with a tool (`ToolPanel`) is drawn like a page an agent made, with the tool's name and where it is from above it. It gets dispatch's colours through the standard's own names; do not restyle it.
- `FileCard` is a card for a file that is too big for the chat. It opens over the conversation with Back to chat at the top left. Do not add a tile for a file.
- `ChoiceTile` in `components/ui/choice-tile.jsx` is a choice shown as an icon with a word.
- A list that can grow to hundreds shows what needs the owner and the latest few. A search finds the rest.

## Modals, pages and popovers

- `Modal`: a short form about one thing, such as a project. It has a title, a close button and its actions in the footer. Add `persistent` while it runs something, so Escape or a click outside cannot end it.
- Page: work you return to or link to, such as a chat or settings.
- `Popover` or menu: a choice that takes effect at once.

## Setup

- `SetupFrame` in `components/setup/` is the only first-run screen: one question, its accent word, one line of help, then the choices. Add a question as a step there, never as a separate window. A computer, a computer that joins another, and a server share the steps and see only the ones that concern them.
- `SetupMap` beside it shows what the answers add up to: a profile, the device it is kept on, and what is connected.

## Panels in a chat

- dispatch has four: Chat, Live, Changes and Terminal. Live is anything running or made by the agent. Changes is everything that answers whether a change is good. Games is extra, in the Vibe layout only.
- Something new to show becomes a view in one of them, through `web/lib/panels.mjs` and `PanelViews`, never a new button. Only a plugin adds its own panel.
- A panel appears once it has something in it. Tabs appear once it has two.
- A long job is one line above the message box, with the last things it finished under it. Pressing it opens the job's page in Live; it never opens by itself. A page an agent made always has dispatch's own page behind it.
- A running app (`AppView`) is a job with a `url`. It shows in Live, never in the job strip, and `ShowJob` gives its row in the chat a Show button.
- Any other screen (`ScreenView`) stands in the same place as a running app. One line says who may use it: `Yours to use`, `Only to look at` or `The agent can only look`. A window is asked for with `WindowCard`; the choice is always made in the browser's own picker.
- What belongs to one step, such as a server call, opens at that step in the chat and has a filter in the timeline.

## Pages with nothing in them yet

- `StartScreen` in `components/ui/start-screen.jsx` is the empty page of CLI and Workflows: a heading, one `StartLine`, and `StartTiles`. Each `StartTile` does something in one press. The dashed one (`more`) is the longer way, and it comes last.
- A tile that starts something in a chat uses `draftChat`: the words wait in the box and the owner sends them.
- A project, search or filter that hides everything is not an empty page. Say what is hidden and give one button back to all.

## Search and choices

- A reply continues the page: `useChatRun` keeps the turn on screen until the next one arrives, and `useTurnGlide` moves the conversation up. Key nothing in a chat page by the run id unless it must start over with each turn.
- A control that cannot be used right now stays in place, disabled, and its title says when it can. A label about access shows only what is true for that chat.
- `followEvents` in `web/lib/event-stream.js` is the only way to open a live stream. It opens it again after a restart and reports only an interruption that lasts.
- `SearchInput` is the only search field. `ListControls` adds sorting and `Pager` adds pages.
- `OptionList` when each choice needs its own explanation or size, such as what to delete.
- `Calendar` and `TimeField` in `components/ui/date-time` pick a day and a time. A time can be typed to the minute; never list every half hour. Times read as `1:13 PM`, through `web/lib/when.mjs`.
- `Select` for a short list, `SearchSelect` for a long one or several choices, `Switch` for on or off.

- `CommandTextarea` is the message box. Pass `commands` with the names it can act on: a slash lists them and nothing else. Add a new command to `web/lib/commands.mjs` and its icon to `CommandMenu`.

## Profiles and devices

- A profile is what you are working on. It uses the round person icon and sits at the bottom of the sidebar.
- A device is where a chat runs. It uses the laptop or server icon and sits beside the message box, as the only pill-shaped control there.
- On another device’s own screen the picker still says where you are and how to choose another device. Nothing about devices disappears without a word: a device that misses a few checks keeps its place, and one that is away is named with what happens next.
- Never use one word for the other. A profile is "kept on" a device. Say "this computer" and the device's name, not "local", "remote", "shared" or "stored".
- `Qr` in `components/ui/qr.jsx` draws one-time links, always dark on white.

## Widgets

- `Widget` in `components/widgets/` is the only card on Home: a title, one short note and a body. Its actions float on the card's top edge on hover, and Remove asks in a `Modal`. Content uses rows with a status dot. Widgets people make run in `WidgetFrame`, which gives them the same colours.

## Dragging

Everything you can move feels the same, and widgets set the example: it lifts, follows the pointer, the rest makes room, and it glides into place. Escape or a drop nowhere glides it home. A CLI tab or panel dropped outside the window moves to the dispatch window under the pointer, or opens in its own.

- Take the spring, the lift and the glide from `web/lib/drag.js`. `hold` lifts a copy out of a strip or list that would clip it, `makeRoom` moves the neighbours aside, and `useGlide` moves what changed place.
- Small things wobble while they make room. Panels do not, because people are reading them.
- A place that takes a drop is tinted with `--drop-tint` and says what will happen, such as "Split right".
- With reduced motion, things still follow the pointer but nothing glides or wobbles.

## Tokens

- Text: `--text-caption`, `--text-small`, `--text-body`, `--text-reading`, `--text-heading`, `--text-composer`, `--text-title`, and `--text-display` for the one number a person has to compare.
- Corners: `--radius-control` for buttons and fields, `--radius-box` for rows and notices, `--radius-panel` for modals and cards, `--radius-round` for pills.
- Colour: `--attention` needs the owner, `--danger` failed, `--success` done, `--active` running. Everything else is neutral.

Older screens still differ from this page. Move them over when you change them.
