# Clarity design system

One look, feel and set of behaviours for everything Bdon uses: the life dashboard, every clarity-app, bb (theme and
plugins), and later the phone app and notifications. A thing built to this should fit in without anyone being able to
tell where one app ends and the next begins.

- **Tokens**: `tokens.css` here. Every surface imports it; nothing hard-codes a colour, size or radius.
- **Specimen**: `specimen.html` here shows every token, shape, state and component. When a rule changes, change
  the specimen in the same commit. Where a preview can't load sibling files (bb's inline previews), bundle it:
  `python3 modules/design/bundle.py modules/design/specimen.html <out>.html` (from dots) inlines the tokens and fonts into one file.
- **Why it looks like this**: `audit.md` (what existed, the drift, Bdon's decisions).
- **bb**: `bb-theme.css` maps the tokens onto bb's theme variables (plus a small layer for what they can't reach);
  `python3 modules/design/bb-theme.py modules/bb/plugins/clarity-theme/themes/clarity.css` (from dots) joins it with the fonts and tokens into the clarity-theme bb-plugin's
  theme. Re-run it whenever tokens.css changes.
- **Apps**: each keeps a copy of the tokens and fonts in `web/design/` (`docs/clarity-app.md`, "Look").
- Lives in dots (`modules/design/`: public, on every machine and agent), next to the bb theme it generates.

The life dashboard is the reference. When this file and the life dashboard disagree, this file wins and the
dashboard gets fixed.

## Principles

1. **Chrome is command center, content is paper.** Things you look across (dashboards, status, navigation, badges)
   sit in panels with thin luminous edges on a near-black page with a faint grid. Things you read (chat, notes,
   docs, a project's PROJECT.md) sit flat on the page, separated by hairlines. No panel around a paragraph.
2. **Colour means one thing**, everywhere, and position, shape and colour carry meaning before any label does.
3. **Glow means now or earned**: today, a live claim, the current tab, focus, tier badges. Nothing decorative glows.
4. **Rounded squares, never circles.** Marks, chips, pips and status squares are 2px; panels, buttons and inputs
   4px.
5. **Inside a panel, boxes are fills, never outlines.** Only an outer panel keeps an edge.
6. **Nothing empty pretends.** Unset is a grey square the same size as a filled one; an empty box says "Nothing yet"
   once, and draws no placeholder marks.
7. **Every stored field has a visible home**: at least as a list when zoomed all the way in, minimised (never
   dropped) further out. Metadata (owner, claim, author, session) is a chip, never part of a title. Titles stay
   short.
8. **One control per action.** No two ways to do the same thing.
9. **Dashboard, not blog.** No how-to text on screen; tooltips explain.
10. **Everything that's a list can be dragged**: reorder and move between lists, mouse and touch (pointer events,
    long-press on touch; `clarity-todo/web/drag.js`).
11. **Dark only.** Every page declares `<meta name="color-scheme" content="dark">` and `<meta name="darkreader-lock">`
    (Brave's night mode on Bdon's phone otherwise darkens every light grey).

## Colour

| Token | Means | Never |
|---|---|---|
| `--cl-primary` (blue) | the primary action, selection, a live claim (`--cl-live`) | decoration |
| `--cl-info` (cyan) | info, counts, links, focus, drop targets | good or bad |
| `--cl-good` (green) | hit, done, saved | an agent, an accent |
| `--cl-attention` (red) | missed, broken, error, slipping | anything that's merely low (ranks) |
| `--cl-wobble` (amber) | paused, syncing, at risk | an accent |
| `--cl-today` (white) | today's cell, unmarked | a control |
| `--cl-rank-lo` → `--cl-rank-hi` | a 0-10 rank, deep blue to bright cyan | red, ever: low means still learning |
| `--cl-you` / `--cl-you-edge` (blue) | Bdon's own turn in a chat: a 12% `--cl-primary` wash with a 2px left edge. Not selection: selection is an 18% tint with no edge, on a row you can pick; this is a turn you read | anything but his own messages |
| `--cl-agent-claire` / `-personal` / `-work` | whose turn it is in a chat, for an agent: Claire pink-magenta, Bdon's personal login (pods and Host agent) teal, the work login violet. A 6% wash (`--cl-agent-wash`) and a 2px edge at 75%: the session's own agent on the right, an agent talking to it on the left, like Bdon's. Every turn's bar carries its writer's name (Bdon, Claire, Host, Pod, Work; the hue says whose login): a 10px small caps label, set vertically into the top of the bar, which breaks around it. A box is at least as tall as its name, so one-line turns grow a few px | icons, chips, rows, anything outside a chat turn |

- **Accents** belong to a goal (or a checkin group) and colour only its edge bar, its title and its heading square:
  teal, cyan, blue, violet, magenta, gold, slate. They never mean anything. Set one with `data-accent`; everything
  below inherits it. Older tint names in the data map onto these: crimson and rose → magenta, ember, copper and
  amber → gold, green → teal.
- **Members of a small set take accents too** (players in a room, people on a project, any peers on one screen),
  in a stable order (slot, creation): teal, cyan, blue, violet, magenta, gold, orange, rose, lime; then the same nine
  deep (`teal-deep` … `lime-deep`: `--cl-accent-deep` of the hue over `--cl-bg`) for the tenth to eighteenth; past
  eighteen the order starts again and the name carries identity. **Never grey** (Bdon 2026-12-17): slate is a goal's
  accent, never a member's. Orange, rose and lime are members' only: they sit near wobble, attention and good, which is
  safe because, same rule as a goal, a member's accent colours only its square, segment and swatch, never a meter or a
  status.
- **Agents are told apart by icon; in a chat, also by colour** (the `--cl-agent-*` row above, Bdon 2026-11-26: he mixed up sessions): an agent is an **icon cluster** of two or three icons in one colour (Bdon 2026-12-02).
  The **agent icon**, big (16px in a row): HUD ring (Claire, his chief of staff), a video frame (Vidyard and Vidyard
  Clarity: one glyph, only the host badge tells them apart), a gem (Personal, the Clarity host), a magnifier (MuseBouche,
  the researcher), a house (the retired Claude Personal Pod, no badges), a person (Bdon), a cog (an app). A **runtime
  icon**, small at its top right, on every agent: an asterisk for Claude, a four-point sparkle for Muse (neither is the
  vendor's mark). A **host icon**, small at its bottom right, on a Host agent only (Personal, Vidyard): a solid terminal.
  An agent without it is a pod. The cluster's box is the same width for every agent so titles line up. **The session
  list shows icons only; every other place (the top-bar chip, its details card, the todo app) shows the icons and the
  agent's name.** No lead or worker mark: nesting already shows a lead (children under it), and a child has the ↳. A
  **subagent** (a Claude Code Agent-tool delegation, not a session) has its own mark, a square with a smaller one inside it, 9px against the agent
  icon's 16, dimmer, indented under its lead's row and never alone: part of its lead's work. Machines are matched by
  name, new and old both (`Vidyard` and `Claude Vidyard Host` draw the same icons), with an explicit name map and a
  setting to extend it. Icons stay `--cl-agent` (neutral). A live claim glows `--cl-live`. One copy of the icons (the
  spec's SVG masks), used by every surface.
- **Contrast floor**: text is at least 4.5:1 on the lightest surface it sits on (`--cl-text-muted` is that floor).
  Text on a bright fill uses `--cl-on-bright`, except on a rank bar: there its names and value stay light and carry a
  dark halo (`--cl-halo`), which sets their contrast wherever the fill ends.
- Status shows in at least two ways (colour plus shape, icon or position), so nothing depends on colour alone.

## Shape

- Radius: `--cl-radius-sm` (2px) for anything smaller than a row: marks, chips, pips, swatches, status squares,
  the check control. `--cl-radius-lg` (4px) for panels, buttons, inputs, tooltips, popovers. No `50%`, no pills.
- A mark is a square: trend days, history cells, a todo's done box, a project's status. Its size is the same filled
  or unset.
- **Outer panel**: a 1px `--cl-line` edge, a gradient from the accent mixed 5% into `--cl-panel-2` down to
  `--cl-panel`, and its accent as a 34x2px bar on the top-left corner (flat, no glow). A goal row's bar runs down its
  left edge instead.
- **Heading**: a small accent square (7px; 5px in a box), then the name in display caps.
- Badge silhouettes (diamond, hexagon, octagon, star, seal) are reserved for the ladder and mean only "tier" (see
  Progression). Any shape that isn't a box is an SVG
  mask (antialiased, corners rounded a little like everything else), never `clip-path`, which draws jagged edges. A
  rim on such a shape is the shape in the rim colour with the art as a slightly smaller copy inside.

## Type

| Role | Font | Size | Notes |
|---|---|---|---|
| Screen heading | display, 600, caps | 20 (28 for a leaf's name) | `--cl-track-display` |
| Panel heading, tabs | display, 600, caps | 16 / 13 | `--cl-track-display` |
| Box heading, small labels | display, 600, caps | 12 / 11 | `--cl-track-label` |
| Body, rows | body, 400-500 | 14 | 20-22px line |
| Notes | body, 400 | 13 | `--cl-text-subtle` |
| Numbers, counts, metadata, breadcrumbs | mono, 500-700 | 11-14, 28 for a big stat | `--cl-track-mono`, tabular |

Eight sizes: 10, 11, 12, 13, 14, 16, 20, 28. Fonts are self-hosted (woff2, Latin subset) by each surface, never
loaded from a font CDN: a third-party request on every view, and broken offline.

## Space and layout

- Spacing comes from the scale: 2, 4, 6, 8, 12, 16, 24, 32. Gaps between cells 8 (6 on a phone), between items 4.
- Hairlines (`--cl-line`) separate rows in content. Panels separate regions in chrome.
- **The zoom rule** (the life dashboard's, and any app that nests): at zoom N the screen is N; N+1 fills it as a
  grid; N+2 shows inside each cell by type, labelled; N+3 only as unlabelled marks; N+4 hidden. Clicking goes one
  level in; Esc and breadcrumbs go out; back goes where you were.

## States

| State | Look |
|---|---|
| Unset | `--cl-unset` square, same size as filled |
| Hit / done | `--cl-good` fill with a small glow; done text goes `--cl-text-muted`, no strikethrough |
| Missed | `--cl-attention` fill with a small glow |
| Today | a solid square glowing in its own colour, brighter than any past day: `--cl-today` unmarked, `--cl-today-good` hit, `--cl-today-attention` missed. Never an outline |
| Future | `--cl-future` |
| Selected / pressed | `--cl-selected` (an 18% `--cl-primary` tint) with `--cl-text-strong`. Tabs: a glowing 2px underline |
| Hover | the fill steps up one (`--cl-fill-2` → `--cl-fill-3`), or a link brightens |
| Focus | 2px `--cl-focus` outline, 2px offset, keyboard only (`:focus-visible`) |
| Disabled | 35% opacity, no pointer |
| Live (in flight) | its chip tinted and glowing `--cl-live`; where only a mark fits (a card's row), the icon alone lit in `--cl-live` with a soft glow, never a filled box |
| Needs you (a session list row waiting on Bdon) | **no left edge**: a bar down the left reads as "selected" (and as his own chat turn), and this row is neither. **No row animation either**: the row keeps its normal background, or the selected tint when it is the current session, steady, so selection is never fought by a pulse (Bdon 2026-12-02). It says it with his person icon in `--cl-primary` with a soft glow; title `--cl-text-strong` weight 500; a second line, "Needs you" in `--cl-primary` weight 500 then " · reason" in `--cl-text-subtle` 12px with ellipsis, so it reads without hover. **Only the words "Needs you" flash** (see Motion): blue at rest, towards `--cl-text-strong` with a whitish glow at the peak, the person icon in step; readable at both ends, on a normal and a selected row. Two tiers, told apart by shape and motion: 2 "when I get to it" is the above; 1 "get my attention now" flashes much harder, the person is solid (not outlined), and the line reads "▲ Needs you now" (the status glyph, Data: a priority someone set, shape plus `--cl-text-strong`; never red, which is for broken things, or amber, which wobbles). Under reduced motion nothing moves; tier 1 keeps a steady glow around the words so it still reads stronger |
| Saving | a status square: `--cl-good` saved, `--cl-wobble` syncing, `--cl-attention` error |
| Dragging | the item at 30%; the ghost on `--cl-panel-3` with a `--cl-info` edge; a 2px `--cl-info` drop line; drop-into = a `--cl-info` tint with a 1px edge (drag states are the one place an edge appears inside a panel: they last a second) |
| Error | a toast: `--cl-attention-surface` with a `--cl-attention` edge |
| Busy (waiting on a server's answer) | the thing itself pulses between its fill and `--cl-fill-3`, once per `--cl-busy` (1s); holds `--cl-fill-3` under reduced motion. Never a spinner |

## Components

Each is drawn in the specimen; the life dashboard has the working code.

- **Chip**: 18px (small) or 20px, mono 10-11, `--cl-fill-2`, radius 2. Variants by meaning only (live, lead,
  worker, problem). Holds an icon, a short label, or both.
- **Button**: a fill (`--cl-fill-2`), radius 4, display caps 11; icon-only on phones. One primary per screen at most: `--cl-primary` with `--cl-on-bright` text.
- **Segmented control**: buttons side by side; the pressed one takes the selected state.
- **Tabs**: display caps 13 with a count in mono `--cl-info`; current = underline glow. On phones, a bottom tab bar
  (icon, short label, count badge).
- **Check control**: one 22px square in a 44px target. Binary: unset → done. Habit: unknown → hit → missed → unknown.
- **Trend strip**: a row of day squares, newest right, today glowing.
- **History grid**: weeks as columns, seven rows, every cell tappable to backfill.
- **Rank bar**: a track filled at full strength from `--cl-rank-lo` to `--cl-rank-hi`, low name left, high name right,
  the value last in mono `--cl-text-strong`. No box behind any of it: the text sits on the track or the fill with a
  dark halo (`--cl-halo`; the value `--cl-halo-lit`, which adds a faint glow of its own). Bdon 2026-11-25.
- **Who chips**: the agent's icon cluster (`?` for an unknown agent, masks like every icon), the claim (cluster + age, glowing
  while live), linked to the session. The role (lead or worker) is in the hover text, not a mark.
- **Tooltip**: `--cl-overlay`, `--cl-line-2` edge, body 12.
- **Toast**: what an action did, or news from outside. `--cl-overlay` with a `--cl-line-2` edge for news, a
  `--cl-good` edge for a thing done, `--cl-attention-surface` with a `--cl-attention` edge for an error. Body 13
  `--cl-text-strong`, one line where it can. At most three; the same text twice is one toast; news and done leave
  after 5s, errors after 8s. Says what happened, never how to fix it. Desktop: top right, up to 380px wide. Phone:
  across the top, 12px from each side, below the status bar (`env(safe-area-inset-top)`).
- **Bottom sheet**: what a tap on a tile, a cell or a row opens when the answer needs more than a tooltip (details,
  a choice, a spend). `--cl-overlay`, `--cl-line-2` edge, radius 4, a soft drop shadow. A title (body 14
  `--cl-text-strong`), a key/value list (keys as small caps labels, values `--cl-text-strong`), then its buttons on
  the right: at most one primary, which names the cost (`Buy · 43`); a choice among a few values is a segmented
  control. Esc, a tap outside, or Cancel closes it; one sheet at a time, and the page behind keeps scrolling.
  Desktop: pinned bottom centre, up to 440px wide, focus moves into it and back to the tile on close. Phone: the
  screen's width less 12px each side, above the home bar (`env(safe-area-inset-bottom)`), buttons at least
  `--cl-target-sm` (36px) tall.
- **Breadcrumbs**: mono 11 caps, `--cl-text-muted`; the current one in the accent. On phones: up, then current.

## Data

How to show numbers across many things: players in a game, goals, habits, sessions, anyone who owes anyone. The
Archipelago tracker drew it first, so its names appear in the examples; nothing here belongs to it. Every chart is
built from rounded squares and bars: **no circles, so no pies, donuts, gauges or chords**. Each component says what
it's for, how it's drawn, then how it works on a **desktop** (pointer, hover, keyboard) and on a **phone** (touch,
no hover, one column).

**Encodings**: no new hues, each colour still means one thing.

| Says | Encoding | Never |
|---|---|---|
| progress (a count toward a total) | length, filled in `--cl-meter-fill` (cyan: a count); `--cl-meter-done` (green) only at 100% or the goal | green before it's done |
| who (a member of a small set) | an accent on a 7px square, a segment, a 6px swatch (Colour: members take accents; nine hues, then deep; never grey) | a meter, a status, slate |
| importance (a few ordered steps) | lightness, `--cl-ord-1` → `--cl-ord-3`, brightest most important | a hue |
| set aside (counted, but unwanted or owed to no one) | `--cl-hatch`, or `--cl-hatch-over` on a fill | red |
| how many (a count in a cell) | `--cl-seq-1` → `--cl-seq-5`, five steps of cyan; zero is `--cl-future` and draws no number | a second hue |
| a priority someone set | a status glyph plus brightness; only done takes a colour | a colour per status |

**Interaction, everywhere**

- **Desktop**: hover shows a tooltip with the exact numbers and names (`bdon-sts: 147 / 434`); a click selects or
  opens; every tappable mark is a `<button>`, reachable by Tab, opened by Enter, with the focus ring. Esc closes
  what opened.
- **Phone**: there is no hover, so nothing important lives only in a tooltip: what a tooltip says is also in the
  sheet a tap opens. A mark smaller than `--cl-target-sm` (36px) isn't a tap target on its own; its row, tile or
  cell is. Marks keep their size; the target around them grows.

**Components**

- **Meter**: progress of one thing toward its total (checks done, todos closed, a habit's month).
  - A `--cl-meter-h` (6px) track in `--cl-meter-track`, filled from the left, radius 2. The count beside it in mono
    (`147 / 434`, the done part `--cl-text-strong` 700).
  - In a list every meter is the same length and shows **percent**. Length never scales with the total: one big
    total would dwarf the rest. Nothing to count yet: the track in `--cl-future`, no fill.
  - Desktop: a column of its own in the row, at least 100px. Phone: it takes the row's middle line, full width, the
    count at its right end.
- **Segmented bar**: part-of-whole and progress in one, for a total made of a few members (a room's checks, a
  project's todos by goal).
  - `--cl-bar-h` (14px); one segment per member, as wide as its share of the total, `--cl-seg-gap` apart. A
    segment's track is its accent 14% over `--cl-fill`, filled to its done part in the full accent. At least 3px.
  - Always beside a **stat** (the total), never alone. Up to about a dozen members; past that, a meter per row.
  - Desktop: hover names the segment; a click selects the member. Phone: full width under the stat; the segments
    don't take taps (too thin), the member's row does.
- **Stat**: a panel's one big number. Mono 700 28 `--cl-text-strong`, then `/ total` mono 14 `--cl-text-muted`,
  then the percent mono 700 14 `--cl-info`. Smaller **facts** beside it: a small caps label over a mono 700 16 value
  (or a row of marks, as `Goals ■■■■`). Desktop: stat, bar and facts on one line. Phone: stat, then the bar, then
  the facts, stacked.
- **Ordinal stack**: what a count is made of, by importance (items received: progression, useful, filler, trap;
  todos by priority). A meter's shape split into `--cl-ord-1..3` parts, then `--cl-hatch` for the set-aside part,
  1px apart, widths by count. Always with its legend (below). Desktop: a narrow column in the row. Phone: too small
  to read in a row, so it moves to the row's sheet or detail view (minimised, never dropped).
- **Age chip**: time since something last moved (`3m`, `11h`, `1d`), a small mono chip. Live (`chip.live`) while
  recent, `--cl-wobble` text once stale, plain between. The app sets both thresholds (the tracker: live under 15
  minutes, stale over a day; a session list might use 5 minutes and a week). Never red: idle isn't broken. It ticks
  with the page, no faster than every 15 seconds. Desktop: the tooltip gives the full date and time. Phone: the
  full time is in the sheet.
- **Owe chips**: a member's share of a flow, as two small mono chips, `↑3` (holding three for others) and `↓2`
  (waiting on two). A zero stays, muted, so rows line up. They're the phone's (and a big set's) form of the matrix.
- **Credit row**: things you can spend now (hints, skips, tokens).
  - Squares (`--cl-credit`, 12px, 3px apart), each lit in `--cl-credit-lit` with a small glow (earned). Last, one
    unlit square (`--cl-tile-off`) filling from the bottom in `--cl-credit-next`: the way to the next one. Then the
    numbers in mono (`3 · 147/43 pts · 25 to next`). Nothing to spend: only the partial square.
  - Past about ten, show ten squares and the number. Not pips: pips mean a third of a tier.
  - Desktop and phone alike: a line at the top of what it spends on; on a phone the numbers wrap under the squares.
- **Tile board**: a set of named things you can pick to reveal, buy, or act on (hints, unlockables, a backlog).
  - Named tiles in an auto-fill grid: at least `--cl-tile-w` (170px) wide on a desktop, `--cl-tile-w-sm` (140px)
    on a phone (two columns at 390px); `--cl-tile-h` (38px) tall; 4px gaps; radius 2; body 12. Names, not bare
    marks: picking one needs the name.
  - A small mark on the tile's left edge says its state:

    | State | Tile | Mark |
    |---|---|---|
    | Hidden | `--cl-tile-off`, name `--cl-text-muted` | 4px `--cl-unset` square, faint |
    | Available (you can take it now) | `--cl-tile-lit`, name `--cl-text` | 4px `--cl-credit-lit` square with a small glow. When the cost is the same for all, all light together |
    | Revealed | `--cl-tile-rev`, name `--cl-text-strong`, the answer under it (mono 10: glyph, then the answer) | 2px bar down the left, `--cl-text-subtle` |
    | Revealed, priority | as revealed | the bar `--cl-text-strong` with a small glow (now: the one to go get) |
    | Revealed, avoid | `--cl-fill`, text muted | the bar hatched |
    | Done | `--cl-tile-found`, text subtle | the bar `--cl-good` |
    | Gone (it doesn't exist here) | no fill, text muted | faint |
    | Busy (waiting on an answer) | pulses (States) | unchanged |

  - Above it, a mono filter input and a segmented control with mono counts (`All`, `Revealed 5`, `Hidden 422`). A
    long board shows its first ~150 tiles and an `N more` button, never an endless page.
  - Desktop: hover steps the fill up and the tooltip gives the full name and answer; a click or Enter opens the
    sheet. Phone: a tap opens the sheet (the tile is its own target, 38px tall); names that don't fit end in an
    ellipsis and the sheet has them whole.
- **Status glyphs**: a priority someone set on a thing. Mono 700 10 in a 14px box: `✓` done (`--cl-good`), `▲`
  priority (`--cl-text-strong`), `–` no priority, `✕` avoid, `·` unset (all `--cl-text-muted`). Shape carries the
  status, brightness its weight; the system has no "important" hue. They sit before the thing they mark, in a tile's
  answer line, a list row, a sheet; changing one is a segmented control in the sheet.
- **Matrix**: a flow between members of a small set (who holds whose items, who reviews whom, which session hands
  work to which).
  - Rows give, columns receive; the corner cell says so (`in ↓ for →`). Axis labels display caps 10
    `--cl-text-muted` with the member's swatch.
  - Cells `--cl-cell-w` x `--cl-cell-h` (40x30), `--cl-seg-gap` apart, radius 2, on the sequential ramp by count
    (step = ceil(5 × count / biggest), so the biggest is always step 5), the number mono 600 11
    `--cl-text-strong` on a dark halo. Zero: `--cl-future`, no number, not tappable. The diagonal (a member to
    itself) carries `--cl-hatch-over`. Always with the ramp's legend.
  - Picking a cell filters what's beside it (the list of those items): the rest of the matrix drops to 40% and a
    chip in the heading names the pick (`bdon-sts → Will ✕`); the chip, the same cell again, or Esc clears it. No
    outline: inside a panel boxes are fills.
  - Desktop: hover gives the count in words (`bdon-sts holds 4 for Will`). Phone: cells grow to
    `--cl-target-sm` (36px) tall and share the width; up to six members fit at 390px. Past six, on either, the
    matrix gives way to owe chips per member.
- **Bottom sheet** (Components) is where a tap on a tile, a cell or a row goes when the answer needs more than a
  tooltip; **toasts** (Components) say what an action did.
- **Legend**: label in place first (an axis, the number on a cell, the count beside a meter). A legend only for an
  encoding nothing labels where it sits (an ordinal stack, a ramp, status glyphs): one row under the chart, each
  entry an 8px swatch or the glyph, then a mono 10 label in `--cl-text-muted`. Never boxed. On a phone it wraps;
  it never hides behind a button.

**Rules**

- **Labels**: numbers in mono, tabular, with their total wherever one exists (`77 / 184`, never `42%` alone).
  Percent rounds to a whole number. A symbol beats a word (`↑`, `↓`, `pts`).
- **Empty**: no data yet is the shape in `--cl-future`, unfilled (a meter, a cell); no rows at all is "Nothing yet"
  once. No ghost tiles, no zero bars drawn as if filled.
- **Order**: rows keep a stable order (slot, creation) so a live update never moves what you're about to tap.
  Sorting is a segmented control, never automatic.
- **Live data**: a page that polls shows its freshness once, in the header: a saving square (`--cl-good` fresh,
  `--cl-wobble` late, `--cl-attention` failing) and the age. Values change in place, without animation.
- **Phone layout**: the same marks in one column. A roster row stacks into three lines: name and age chip, then
  meter and count, then the secondary text (a game, a project) and owe chips. Wide panels side by side on a desktop
  (a matrix beside its list) stack, the chart first.

## Progression

**One ladder everywhere**, like StarCraft II's leagues (bronze → grandmaster mean the same thing in every mode).
Every kind of thing that levels up (a habit's streak, a checkin group's score, anything later) maps its own
measure onto the same tiers, with the same names, shapes, colours and pips, so a tier reads the same wherever it
shows up. **A kind sets only its thresholds**: where each tier above the floor starts, in its own measure.

| Tier | Shape | Art (first pass) | Daily habit | Weekly | Monthly | Checkin group |
|---|---|---|---|---|---|---|
| 0 Dormant | square | flat slate, no glow | 0 | 0 | 0 | 0-19% |
| 1 Kindled | square | green warming to gold | 1-6 | 1-2 | 1-2 | 20-39% |
| 2 Diamond | diamond | faceted blues | 7-20 | 3-6 | 3-4 | 40-54% |
| 3 Plasma | hexagon | living pink-violet | 21-29 | 7-10 | 5-6 | 55-69% |
| 4 Antimatter | octagon | dark core, burning violet rim | 30-59 | 11-19 | 7-11 | 70-84% |
| 5 Reality | star (two squares) | prismatic, turning | 60-99 | 20-39 | 12-23 | 85-94% |
| 6 Ascended | seal (three squares) | white core, double halo | 100+ | 40+ | 24+ | 95%+ |

- **A badge** is the tier's silhouette (an SVG mask), its art, the kind's number (streak length, percent) and its
  pips. The badge's box is the same size whatever the tier, so rows never shift; the silhouette grows a little as
  it climbs (up to 1.3x, `--k`). The code: `place(kind, value)` and `badge()` in the specimen.
- **The shape climbs with the tier**, so a tier reads by shape and colour, never colour alone. Badge silhouettes
  mean "tier" and nothing else: no shape tells a kind apart. The kind comes from where a badge sits (the
  Responsibilities or Laws bin, a checkin group's heading).
- **Pips**: three studs on the badge's bottom edge split each tier's range in thirds (lit `--cl-pip-lit`, still to
  earn `--cl-pip-unlit`, same size). The floor and the top have none. Inside a tier the art also steps up a little
  each check-in (`--f`, 0-100%); at a tier boundary the shape and art change.
- **New** (nothing marked yet) shows no badge: the box stays empty and keeps its room, so rows don't shift and it
  doesn't read as a second control beside the check.
- **Broken is a state, not a tier**: the floor's art inside a `--cl-attention` rim, glowing red. Only kinds that can
  break show it (a streak; a score can't break), so every kind shares one floor.
- **Badges are always bright.** Marked today is the **corner mark** (a 2px rounded square on the top-right, ✓
  `--cl-good` or ✕ `--cl-attention`), never a fade of the badge.
- Glow means earned: every tier above the floor glows in its own colour; the floor doesn't.
- Tier art keeps its own colours (`--cl-tier-*`): they name a tier, never a state, and the silhouette says it's a
  badge. The art is a first pass; the names, shapes, thresholds and pips are the system.
- A new kind: add its thresholds (one column above, one entry in `KINDS`). Nothing else changes.

## Motion

- `--cl-fast` (.15s) for state changes, `--cl-move` (.2s, `--cl-ease`) for a zoom or a panel. Zooms scale 1.5% and
  fade.
- Living tiers (plasma, reality) animate slowly; nothing else moves on its own, with two exceptions: a busy thing
  pulses once a second while it waits on an answer (States), and the words "Needs you" on a session waiting on Bdon flash (the row's background never animates): tier 2 eases every 3s, `--cl-primary` to `--cl-text-strong` with a whitish glow and back, the person icon in step. Tier 1 runs a 2s cycle: normal blue for most of it, then a very fast flash to white (on in about 120ms, back in about 280ms) with a stronger glow. Both stop under reduced motion (tier 1
  then keeps a steady glow around the words).
- `prefers-reduced-motion: reduce` turns all of it off.

## Phone

Under 768x600: the same levels in one column; the page scrolls down, never sideways. Tabs move to a bottom tab bar;
the header row is the breadcrumbs (up + current) and the panel buttons. Aggregate harder where room is short (fewer
names, shorter strips). Touch targets 36-44px (`--cl-target-sm`, `--cl-target`). Controls on a row show after a tap,
not on hover. Bdon's phone is Brave on iOS (WebKit); check there.

## Building to it (agents)

1. Import `tokens.css`; use only its tokens. A missing token is a change to this system, not a local hex value.
2. Start from the specimen's markup for any component it has.
3. Check every new surface against the principles above, then screenshot desktop (Chromium) and phone (WebKit,
   iPhone 15) before showing Bdon.
4. A rule that doesn't fit: propose the change to the system (this file, the tokens, the specimen) instead of
   working around it.
