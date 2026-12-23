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

## Modals, pages and popovers

- `Modal`: a short form about one thing, such as a project. It has a title, a close button and its actions in the footer. Add `persistent` while it runs something, so Escape or a click outside cannot end it.
- Page: work you return to or link to, such as a chat or settings.
- Popover or menu: a choice that takes effect at once.

## Setup

- `SetupFrame` in `components/setup/` is the only first-run screen: one question, its accent word, one line of help, then the choices. Add a question as a step there, never as a separate window. A computer, a computer that joins another, and a server share the steps and see only the ones that concern them.
- `SetupMap` beside it shows what the answers add up to: a profile, the device it is kept on, and what is connected.

## Search and choices

- `SearchInput` is the only search field. `ListControls` adds sorting and `Pager` adds pages.
- `Select` for a short list, `SearchSelect` for a long one or several choices, `Switch` for on or off.

## Profiles and devices

- A profile is what you are working on. It uses the round person icon and sits at the bottom of the sidebar.
- A device is where a chat runs. It uses the laptop or server icon and sits beside the message box, as the only pill-shaped control there.
- Never use one word for the other. A profile is "kept on" a device. Say "this computer" and the device's name, not "local", "remote", "shared" or "stored".
- `Qr` in `components/ui/qr.jsx` draws one-time links, always dark on white.

## Widgets

- `Widget` in `components/widgets/` is the only card on Home: a title, one short note and a body. Its actions float on the card's top edge on hover, and Remove asks in a `Modal`. Content uses rows with a status dot. Widgets people make run in `WidgetFrame`, which gives them the same colours.

## Tokens

- Text: `--text-caption`, `--text-small`, `--text-body`, `--text-reading`, `--text-heading`, `--text-composer`, `--text-title`, and `--text-display` for the one number a person has to compare.
- Corners: `--radius-control` for buttons and fields, `--radius-box` for rows and notices, `--radius-panel` for modals and cards, `--radius-round` for pills.
- Colour: `--attention` needs the owner, `--danger` failed, `--success` done, `--active` running. Everything else is neutral.

Older screens still differ from this page. Move them over when you change them.
