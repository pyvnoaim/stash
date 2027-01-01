# Stash design

Stash 8 is a notes app for one person: minimal, fast, worked from the keyboard. One screen does the
work: the sidebar with the search field and the folders, and beside it the open folder's canvas or the open note.
The look follows Aster loosely (`~/dev/aster`): ink ground, one accent, Funnel Sans for text and
Archivo for titles, calm motion. The code is `src/app8/`, styled with plain CSS on tokens in `src/app8/app.css`.

## Surfaces

| Surface | Token | Used for |
| --- | --- | --- |
| Ground | `--bg`, `--glass` | the window. In the Mac app `--glass` is clear and the `.sidebar` material shows through (Stash.swift) |
| Paper | `--paper` | a note: its card on the canvas and the open note, the same colour |
| Sheet | `--card` + `--edge` | Due, Subscriptions, Trash, Settings, Writing, Bot, Agents: the solid panels, everything else is ground |
| Float | `--pop` + `--pop-edge` | menus and toasts, the only things with a shadow |
| Panel | `--fg` at 3% + `--edge` | the note list and the Clipboard's: set apart from the sidebar, lighter than a sheet |
| Hairline | `--line` | see-through, so it blends on any surface |

- The sidebar and the top bar sit on the ground. The note list is a panel: a faint fill and a
  hairline edge, see-through, so it reads apart from the sidebar. Only sheets are solid.
- One accent (`--acc`, citron): focus, a ticked checkbox (and the list's bar of them), the caret, a selected picture. Nothing else.
- Folder colours (`--f-red`…, eight clear ones, set per theme) are the one exception, and only as a
  mark: the folder's dot in the sidebar, its icon elsewhere (the note list's rows, the note's Folder chip). Never a fill or a text colour. A sub-folder without its own
  takes its parent's. Picked from the folder's right-click menu.
- Subscription tiles are the other: a filled square in the brand's colour with its logo, or else in the subscription's own with a white picture, and its slice or bar in Costs and Year.
- `--red` is a passed date, a delete or a loss.
- Hover is a faint fill (`--hover`), selection a slightly stronger one (`--sel`). No side bars, ever.

## The screen

- **Top bar** (52px, drags the window in the Mac app): traffic lights, `stash` (Offline when it is), the sidebar button. Only as wide as
  the sidebar: the page beside it has the window's full height. With the sidebar closed, and on a phone, it runs across and the page starts under it.
- **Search**: the field at the top of the sidebar, over New (in the middle of the top bar with the sidebar closed, and on a phone), with an ✕ to clear it. `⌘F` (also `⌘/`) jumps to it
  from anywhere. Only searches, and always every note. Every word typed has to be in the title, the folder or
  the text, in any order; notes named by it come first. A result shows the
  line it was found on, the words marked; accents don't matter, and `#ta` finds `#tag`. ↑↓ moves, Enter opens, at the
  line that was found, its words marked until you type. The last row makes a note of the words.
- **New** (first in the sidebar, "New in kova"; a phone has it over its list too): makes an empty note at once, in
  the folder open in the sidebar, with the cursor in its title. No box, nothing to choose first: the Folder
  chip under the title moves it. A folder's + makes one in that folder (a heading's makes a folder in it). Left empty, it is gone again.
- **Sidebar**: Inbox (notes without a folder) right under Search and New (Due between them when something is), then the folders. One with others in it
  is a heading over them, bold, without an icon; every other is its name with a dot in its colour. The number is what is left to do in it: the points
  of its `todo`, and checkboxes and dated points in its other notes. Every folder keeps its place in its group; one with nothing left to do
  just has no number. A click on a folder opens its canvas beside the sidebar; no notes are listed here. The folder on screen is marked, also while a note of it is open. The + over the folders, a heading's + or a right-click beside the folders opens a field where the new folder will stand; nothing is made before it has a name.
  Enter makes it and asks for the next, Tab (or the button under the field) goes inside the folder above and ⇧Tab back out, so a group and what is in it are typed in one go; Esc, an empty Enter or a click elsewhere ends it.
  A folder's … (on hover; on a phone, on the open one) makes a note or a folder in it, renames, moves (to another heading, out of one, or into a new group named there), colours
  or deletes it, and so does a right-click; a double-click renames. Drag a folder onto a heading to put it inside, or between two to order them (`sort.ts`): its name hangs from where it was taken, the others make room where it would go, and a soft panel stands behind the whole group it would go into; let go, the name glides into the list. To the right is rather into a group, to the left out of it. Esc puts it back, and going into another folder has Undo. Drag a card or a search result
  onto a folder to move the note, a folder to reorder it. At the foot: Clipboard, Writing and Agents (Mac app), Bot
  (the owner), Subscriptions, Trash, Settings.
- **Canvas** (`board.tsx`, where cards go in `src/lib/board.ts`): a folder is a dotted canvas with its notes as cards, `todo` and `ideas` first. The folders inside it are cards too, before the notes, a dot in the folder's colour, what is left to do, and the first five points of its `todo`, or else the open tasks in its other notes, or its notes' names. Opened again, a canvas on which everything fits is in the middle. A click goes to that folder's canvas. New (the button, ⌘N, a double-click on the ground) adds a card right there with the cursor in its title; Enter or a click elsewhere keeps it, and one without a title goes again. A card shows the note's
  first ten lines; a click makes it grow into the note, a popup over the dimmed canvas; the ✕, Esc or a click beside it shrinks it back into its place. A note opened from a search or a link lies over its own folder's canvas too. In a list the dot is the button: a click finishes the point (it fills, the line
  fades, the rest closes up; a checkbox is ticked instead), a drag takes it elsewhere in the list or into another one, its sub-points with it, both with Undo. "Add to todo" at the foot adds a line.
  Cards are dragged by any other part, wider by their right edge. One in the hand comes after it with a little weight, leans up to 3.5° the way it goes, and swings once into its place (480ms). They always land in line with those around them, a full 24px apart, or on the dots; no lines are ever drawn. The others step aside once,
  while you drag, when you are well over them, and go back once you have passed; a flick past them moves nothing. A card never put anywhere goes to the first free place in three columns.
  "Tidy up" (only when something is out of that order) puts all back, without Undo. Dropped on a folder in the sidebar, a card's note moves there.
  Drag the ground or scroll to move the canvas (it glides, gives a little at the end and springs back; some of the cards always stay in sight), pinch or the buttons at the foot to zoom, the number between them to see everything.
  Out only until everything shows. If no card is in sight, "Back to your cards" appears. The dots run up behind the title; cards fade out under it. A canvas opens the same way every time, from another folder or another page: its cards lie a little closer together and spread to their places, those in the middle first, while the last canvas draws in and fades; the dots and buttons stand still.
  A folder with only folders in it offers those. Places are kept on the folder (`board`) and sync; the Inbox's, and how far you moved and zoomed, stay on the device. While anything moves React draws nothing: one `transform` a frame.
- **Rail**: closing the sidebar (`⌘\`) lets the page slide over it and leaves a strip of icons as wide as the top bar is high (52px): New,
  Inbox, Folders and Tags on top (the last two open a menu beside their icon; Folders lists the notes too), with a number on Due, red once something is late.
  Under them the sidebar's folders but its headings: one or two letters in the folder's colour, its name and what is open on hover; a click goes there, a card or search result dropped on one moves its note. At
  the foot the same pages as the sidebar's, each icon the same size as
  in the sidebar; they glide the 12px to the strip's middle, and up to where the search field was, as one. The page, the icons and the sidebar button move on one clock (`--slide`, 380ms, quick off and long in settling); the search field fades in at its new place.
- **Note list**: only while searching, for a tag, and as a phone's one column. One flat list, last
  edited first, never grouped. A row: the title (two lines at most, never cut short at one), two
  lines of its text when it has any, then a quiet line with when it was edited, its folder (icon in
  its colour, then the path; in a folder's own list only a sub-folder's name, none for its own notes), and a
  small bar of ticked checkboxes ("2/6") when it has any.
- **Note**: the title is a field of its own; under it one quiet row of properties (Folder,
  Date, tags, Tag to add one; Done only on a note that is done, to put it back; "Clear 3 ticked" only when there are ticked checkboxes, with Undo), always visible so nothing shifts on hover. The text is
  markdown in CodeMirror, styled as you type: markers show only on the line you are on, checkboxes
  are boxes, `---` is a line, `@2026-12-04` is a date chip, pictures show as pictures. Tab puts a point under the
  one above it and Shift+Tab takes it back out, its sub-points with it. Selected text has a small bar over it: Bold,
  Heading, Bullet, Checkbox, Link and Move to (the lines go into another
  note's list, code, headings and paragraphs to its end as they stand, with Undo). A link pasted onto
  words makes them the link. Links, a bare address too, are underlined in ink, never coloured. A bare address is short (`beui.dev/…/shader-background`) and whole on the line you are on. The small arrow after a link to a page opens it; so does ⌘-click, or a plain click while you only read. A click on a date chip opens the same picker as Date. Nothing stands under the text. A slim bar
  (40px, 13px, a hairline above) runs along the sheet's bottom edge and stays while the note scrolls: on the left how many notes
  link to or mention this one, which opens the list upwards (a mention has a link icon to make it a link; notes that share a title are linked by path, `[[Projects / kova / todo]]`, and show no mentions); on the right the word
  count and when it was edited, which opens the older versions.
- **Menus**: a right-click on a note gives Copy link, Duplicate, Move to and Delete note. Dates and
  folders are picked in Stash's own popovers, never the system's: type a day (`fri`, `3 jan`, `2w`) or
  click the month (the typed day is named in the field and marked on the month as you type; passed days are quiet, and the
  box never changes height); type a folder's name or pick it from the tree.
- **Keys**: `⌘F` search, `⌘N` a new note, `⌘D` today's note, `⌘\` sidebar, `⌘⌫` delete the open note
  while not typing, Esc from a note back to search.
- **Pages**: a note's text is a 66ch column on the left of its sheet, where a page of writing starts,
  lined up with the info line under it. Due, Settings and Writing are one centred
  720px column (Subscriptions 1020px), so a wide window keeps their content in the middle. The sheet's padding and the note
  list's width grow with the window.
- **What cannot be taken back** asks in place: the button's own words change ("Cut Claude off?") and a second
  click within four seconds does it. An import says how many notes it replaces before it does.
- **Subscriptions** (`subs.tsx`; the sums and the pictures' names in `src/lib/subs.ts`): one page, three looks at the same list,
  switched beside Add; the big number on top answers the open one. **Month**: a calendar pad, a tile on each day something is charged or
  paid in (two at most, then +2), grey once the day has passed, and beside it what is coming, what comes in a later month, what has no day yet, and
  "8 already charged" folded away. A click on a day shows that day. A row opens in place; it is saved once, on Done,
  Enter or leaving, and Esc drops the change. "Pick a day" makes the next click on the calendar its day. **Costs**: the income as one bar with each
  subscription's slice, then each by what it takes in an average month; a click leaves it out, to see the month without it (nothing is stored). **Year**: twelve
  months from this one as columns, yearly and quarterly bills in colour on top, and the clicked month's list. What has no day is named there, not guessed.
  A tile's logo comes from the name (`logoOf` in `src/lib/logos.ts`, shipped with the app and never fetched), else a picture
  and colour (`kindOf`), a card when nothing fits. A charge stands on its own day, weekends too.
- **Due** (`due.tsx`): a row over Inbox with a count, there only while something is late or due today. Its page lists those dated lines and
  notes, late ones first with their day in red. A click opens the note at that line; Today, Tomorrow and Next week move it, with Undo. Nothing upcoming, no stars.
- **Clipboard** (Mac app only): a list beside a sheet, like search. Newest first, by day, with filter
  chips; the search field filters it. `⌥⌘V` opens it from any app but the Finder (where that moves
  files), and pressed again goes back. ↑↓ move and Enter, or Paste, goes back and pastes into the app
  `⌥⌘V` was pressed in; without one (opened from the sidebar), or without Accessibility, Enter copies. Both work while searching too; P pins, ⌫ removes.
  1000 texts and 200 pictures are kept. What looks like a code or a key, or has one in it (a command, an .env file), stays hidden until asked for,
  and goes after an hour unless pinned. Remove takes one away with Undo in the message; Clear all stands over the list, since it is about the list, and asks first.
- **Writing** (Mac app only, under Clipboard; `writing.tsx`): the fixes from checking English, and the mistakes still in a text when it was sent.
  Practice on top: one sentence that was wrong, large, the mistake a field to fill in place (nothing else is typed again; capitals and punctuation
  don't count), then the right words underlined in the sentence and the rule. Seven a round, then it ends. Right comes back in 3 days, then 10, then 30, then
  never; wrong, tomorrow (kept on this Mac). "What you mix up most" groups fixes by what changed ("until → by"), once seen twice, never a typo. Then the
  fixes by day, a line each, open for the rule. "Not a mistake", there, in Practice and in the window, takes one out everywhere and is never flagged again. Set to Off, the page says so and offers Quiet.
- **Writing's window** (native, Stash.swift, drawn as a Float, light or dark like Stash): in a field as you type, orange under a misspelled word, citron under
  words to change, unless set to Quiet. The first opens under its words by itself: the sentence once, what goes struck out and what is new marked, the rule, how often it was made
  before, "1 of 2" for the next. Fixing by hand is the point, since that is how it is learned; Fix is the small way out, and changes only those words. The ✕ drops it for this
  message. `⌥⌘E` checks the whole field or the selection: the text once with every change in it; a click reads the rule, another keeps your own words, Replace makes the rest.
  In a note the editor draws the same underlines (`english.ts`), only for what is typed there, not for headings, code, links or shorthand; pointing at one opens the same window, and Fix is one ⌘Z away.
  A note that names a password or key anywhere, or holds one, is not checked while it is open, and in other apps neither that sentence nor the next one is.
  Settings lists what was called no mistake, each to be flagged again.
  A sentence is asked about half a second after a pause, several side by side, and an edit elsewhere in it keeps its hints until the new answer.
- **Bot** (`bots.tsx`, its words in `src/lib/bots.ts`; only for the owner's account, which `/api/bot` answers; every device): the one paper trading bot,
  `bot/rider.py`, which writes the page's data to a volume it shares with the server; prices and results come every three seconds, the rest when it changed. On top the bare creature and Rider, what it is doing, and
  the money in large figures, with a switch under it for whose: Rider's, yours or the whales', each $100 of its own. It decides whose figures, money line and trades show. Under it one box: the figures on the left, the
  wheel from Agents in the middle, the coin picked on the right. Of the bot's eight steps, lit is the scanner while it waits, the stop guard and the way out while a trade is open, and the whale watch while it follows
  anyone; a click on one says what it does, with today's numbers; the ring in the middle is how much of the running 15-minute candle is over. The coin on the right is the one clicked, else an open trade's, else the one
  closest to a trade: its trade on solid blue with its stop and Close, or how far it is from one and what that would be; then buying or shorting it yourself, with the amount, the leverage (1x to 10x, only for your own trades) and what the stop would lose. Below, its chart, with only the prices that decide something
  as lines, what the top traders opened, each with Copy and the amount it would trade, and the money over time; beside them the coins and the trades, open ones first, with what past prices let you expect. A button says what happened only once the
  bot has answered, about three seconds. Pause stops new trades, never a stop. The whales' line says it can be luck until 200 copies are done. Blue is this page's own colour, for what is running, and its only glow.
  Prices older than two minutes are called out in red.
- **Updates** of the Mac app (`update()` in Stash.swift, `askApp` in `mac.ts`): it asks the site at launch, on coming to the front and every
  quarter hour, and installs on its own. With the window closed and the Mac at rest for a minute, or in the first seconds after opening, it restarts by
  itself, a closed window staying closed, unless something here is not saved yet. Otherwise a message offers Restart, which brings the site's new version too; Reload shows only when the Mac app itself has nothing new, never one after the other. Restart is also in the top of Settings, which also says what went wrong, and Agents when the app is too old for it.
- **Agents** (Mac app only; `agents.tsx`, its words in `src/lib/agents.ts`): the Claude Code sessions open on this Mac, from the terminal
  and the desktop app's Code tab, read every three seconds from `~/.claude` (Stash.swift, Sessions). Nothing of it leaves the Mac;
  the page gets names, states, short labels and token counts, never a command, a message or a file's text. On top the cost at API prices in large
  figures, beside it what today and this week cost, closed sessions too (`PRICES` in `src/lib/agents.ts`, to update when Anthropic's change; a model without a price shows none). Then the wheel: eight pixel creatures,
  one for each kind of work (`roleOf`: by the tool, for a command by the words of its label), lit while a session does it, with a solid arm from the middle in its colour and a light gliding along it (no line to those at rest); the
  ring in the middle is the share of sessions at work, and the line under it the newest step. Beside it the log of everything they did, newest first; a click on a creature shows only its steps, and
  under both the last hour, a pixel skyline per session: a column a minute, a pixel for each step in its creature's colour, dots for a rest. A click on a session's name shows only that one; Open window goes to
  its window (VS Code, Ghostty, any terminal), where it is answered. A session that needs you is a coral bar across the top, the one loud thing here, and the
  sidebar's number is how many do. The Mac says when one needs you and what for ("Wants to run: …", by the call that is open, or just that it asks when several are), or is done after a minute's work or more
  and how long it took, with the creature beside it, and takes that back once it is answered,
  unless its window is in front; a click on that goes there too, in Ghostty to the very tab. With the switch for it on, a permission can be answered there: the whole command as it will run, Deny left and Allow right,
  no Allow for a file change, whose text is not shown, or for a command too long to show; the terminal asks at the same time, and answering in one place ends the other. Settings → Agents has the choices.
  Motion only while something works, always smooth, never in steps; no shape as large as the wheel moves: that is what costs. The creatures' colours are marks only, like the Bot's; the coral is Claude's.
- **The menu bar** (Mac app, `Bar` in Stash.swift; switch in Settings, on by default): the S, in macOS's own colour, dim when no session works.
  When one needs you its halves slide apart, once, and a coral number says how many; when one is done it has a dot until the menu is opened. No loop, no cost, no bot money.
  A click opens a small menu: a quick note (Enter puts it in the Inbox), a permission with Deny and Allow under the same rules as on the notification, the open sessions
  (what each does now or wants, for how long since it last began work, stopped or asked (so anew after a permission), and how long the session has been open; its name too when two are of one project; a click goes to the window), New note, Clipboard, Open Stash. A session whose reply is there counts as your turn even while a command it started still runs.
- **The icon** (`public/favicon.svg`): a circle cut in half, its halves shifted along the cut into an S. Black and white, nothing else, never tilted or coloured.
  The PNGs are drawn from it: the phone's fills its square, the Mac's (`macos/icon.png`) has the Dock's margin.
  In the app the S (`mark.tsx`) stands in two places only: beside the name at the top left, and larger on the sign-in page. There it starts as a whole circle, a cut runs through, and the
  halves slide apart, once, in about a second, while everything else is already there; under the pointer it draws in a little. Not on empty pages, not as a spinner: this is an editor first.
- **Settings** (`settings.tsx`): on top the icon, both versions, how updates stand and the one button for it, if any. Then Appearance (the themes as small windows
  in their own colours, the notes' text size), Tools (Writing, Agents, Bot and Subscriptions, each off on its own, per device: gone from the sidebar and the strip,
  its rows in Settings too, and what Writing and Agents do on this Mac stops; on again, it is as it was. Nothing is deleted, and the bot keeps trading), This Mac (open at login, menu bar, checking English) and Agents in the Mac app, Claude, Account and Backup. On and off is a
  switch, ink when on, never the accent; more than two choices are a segmented control, least on the left and most on the right (Off, Quiet, On). A row says in one line what it does.
- **Trash** (`trash.tsx`): a list beside a sheet, like the Clipboard. The list has the notes by the day they were deleted, each its title and folder, with the days left
  said once per day, red for the last two, and Empty trash over it. The sheet has the one picked, to read, with Restore and Delete for good on top; either moves on to the next. Deleting asks first. ↑↓ move. On a phone the list, then the note.
- **A page that breaks** (`broke.tsx`): only that page or note is replaced, by "This page broke" and Reload; the sidebar and the list stay. Never a blank window.
- **Narrow windows and phones** (760px and under): one thing at a time. The list, or the note with "‹ Notes"; the
  sidebar is a drawer under the bar.

## Words

Sentence case. Plain words for what happens ("Delete note", "Moved to Work"). Undo instead of
"Are you sure?". No em dashes in copy.

## Motion

One curve (`--ease`). Hovers 240ms, a canvas opening 460ms (readable after 200), the sidebar 300–420ms, toasts 340ms. A card growing into its page 360ms (its card is away meanwhile), the page going back into it 320ms as one solid box, one stepping aside 320ms, a point
finished 420ms. Everything respects `prefers-reduced-motion`.

The shared ones are in `motion.ts`. A menu grows out of the spot that was clicked (150ms) and fades at once. On another page what stands on the panels comes up 8px (300ms), the panels stay.
Folders made, moved or deleted, and notes leaving the trash, make the other rows glide to their places (260ms). The mark of a segmented control slides to the one picked.
Typing, search results and ↑↓ are never animated.

A message (`toast.tsx`) shows alone: a new one comes up in front as the last sinks behind it, and only the newest can be undone. It stays five seconds, longer while it is pointed at, and the ✕ or a pull down sends it away.
