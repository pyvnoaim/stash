# Stash design

Stash 8 is a notes app for one person: minimal, fast, worked from the keyboard. One screen does the
work: a search field across the top, the note list, and the open note beside it. The look follows
Aster loosely (`~/dev/aster`): ink ground, one accent, Funnel Sans for text and Archivo for titles,
calm motion. The code is `src/app8/`, styled with plain CSS on tokens in `src/app8/app.css`.

## Surfaces

| Surface | Token | Used for |
| --- | --- | --- |
| Ground | `--bg`, `--glass` | the window. In the Mac app `--glass` is clear and the `.sidebar` material shows through (Stash.swift) |
| Sheet | `--card` + `--edge` | the open note, Tasks, Settings, Subscriptions: the solid panels, everything else is ground |
| Float | `--pop` + `--pop-edge` | menus and toasts, the only things with a shadow |
| Panel | `--fg` at 3% + `--edge` | the note list: set apart from the sidebar, lighter than a sheet |
| Hairline | `--line` | see-through, so it blends on any surface |
| Tree lines | `--tree` | solid, never see-through: overlapping strokes showed as knots |

- The sidebar and the top bar sit on the ground. The note list is a panel: a faint fill and a
  hairline edge, see-through, so it reads apart from the sidebar. Only sheets are solid.
- One accent (`--acc`, citron): focus, a ticked checkbox (and the list's bar of them), the caret, a selected picture. Nothing else.
- Folder colours (`--f-red`…, eight clear ones, set per theme) are the one exception, and only as a
  mark: the folder's icon (sidebar, the note list's rows, the note's Folder chip). Never a fill or a text colour. A sub-folder without its own
  takes its parent's. Picked from the folder's right-click menu.
- Hover is a faint fill (`--hover`), selection a slightly stronger one (`--sel`). No side bars, ever.

## The screen

- **Top bar** (52px, drags the window in the Mac app): traffic lights, `stash`, the sidebar button,
  then the search field across the rest. `⌘F` (also `⌘/`) jumps to it from anywhere.
- **Search or create**: typing filters titles and text; ↑↓ moves; Enter opens the selected note, or
  makes a note with that title when nothing matches.
- **Sidebar**: a tree with branch lines (├─ for middle children, a rounded ╰─ for the last), drawn as
  one SVG path so no stroke is drawn twice. Folders, then Inbox, with the notes as the tree's leaves
  (a folder's sub-folders, then its notes by title; finished notes leave it): a click on a folder
  folds it, a click on a note opens it. Subscriptions, Trash, Settings at the foot. Closing it lets the
  page slide over it and leaves an icon rail, the icons exactly where they were.
- **Note list**: only while searching, and as a phone's one column. One flat list, last edited first, never grouped. A row: the title (two lines at most, never cut short at one),
  two lines of its text when it has any, then a quiet line with when it was edited, its folder (icon
  in its colour, then the path; inside a folder only a sub-folder's name, none for its own notes), and a small bar of ticked checkboxes ("2/6") when it has any.
- **Note**: the title is a field of its own; under it one quiet row of properties (Date, Folder, tags,
  "+ Tag"), always visible so nothing shifts on hover. The text is markdown in CodeMirror, styled as
  you type: markers show only on the line you are on, checkboxes are boxes, `@2026-12-04` is a date
  chip, pictures show as pictures. At the end: "Linked from", then one info line.
- **Pages**: a note's text is a 66ch column on the left of its sheet, where a page of writing starts,
  lined up with the info line under it. Tasks, Trash, Subscriptions, Settings, Writing and the Clipboard are
  one centred 720px column, so a wide window keeps their content in the middle. The sheet's padding and the note list's width grow with the window.
- **Graph** (`graph.tsx`, a row under Notes): every note a dot in its folder's colour, sized by its
  links, notes of a folder gathered round one spot (a sub-folder beside its parent), a link a line,
  in the folder's colour inside a folder and grey between them. The dozen best-linked notes show
  their names; hover lights a note and its neighbours and fades the rest; a click opens a card
  (title, folder, Links to, Linked from, Open note); a double-click opens the note; a drag pulls the
  note and its links follow on springs, settling back home on release. The page opens with the dots
  blooming out of their folders. Folder chips dim all but one; notes without links are hidden
  until asked for. The layout is the same on every visit, so it is one you learn.
- **Writing** (Mac app only, under Clipboard): the fixes kept from checking English (⌥⌘E, or the
  underlines in a field as you type: orange under a misspelled word, citron under words to change;
  the first fix opens under its words by itself, with the rule behind it and how often the same
  one was fixed before; pointing at another underline shows that one; fixed by hand, and kept once it is). "Practice" on top gives back one sentence that was wrong, to type again right (Enter checks, capitals and
  punctuation aside), then shows the rule; habits made most come first. "Your patterns" groups fixes by
  what changed ("until → by"), shown once a habit is seen twice; then each fix with its app
  and time. The check's popover is native (Stash.swift), drawn as a Float.
- **Bots** (`bots.tsx`, only for the owner's account, which `/api/bots` answers; every device): the paper trading bots
  from `~/dev/hyperevo`, read over the Docker network. The sheet's full width, not the 720px column, so a wide window
  shows more cards in a row. On top the total, the two teams and a race chart (every bot's money a line in its strategy's colour, the
  three leaders named, hover lights one). Then the filters (Alive, Trading, Dead, Closed; team; strategy; sort) and the
  bots as character cards: a mono face for the mood, an HP bar for the money (dead under $50), a terminal strip with
  the open trade or what the bot waits for, and its stats. Closed lists finished trades with their exact times. The
  live log sits beside them. Strategy colours are marks only, like folder colours; profit green, loss `--red`.
- **Trash**: each note with when it was deleted and the days it has left; Restore and Delete now
  show on hover.
- **Narrow windows and phones**: one thing at a time. The list, or the note with "‹ Notes"; the
  sidebar is a drawer under the bar.

## Words

Sentence case. Plain words for what happens ("Delete note", "Moved to Work"). Undo instead of
"Are you sure?". No em dashes in copy.

## Motion

One curve (`--ease`). Hovers 240ms, the sidebar 300–420ms, toasts rise 300ms. Everything respects
`prefers-reduced-motion`.
