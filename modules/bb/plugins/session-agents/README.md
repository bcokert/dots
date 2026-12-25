# Session agents

Makes bb's session list say who runs each session and how sessions relate. It decorates bb's own sidebar (and the
phone's "Recent" list); if bb's markup changes, rows just look normal. Unloading the plugin removes every mark.

## What the marks mean

- **Agent icons:** a cluster per agent: a big agent icon, a small runtime icon at its top right (Claude's asterisk, Muse's
  sparkle: every agent has one) and, for a Host agent only, a small terminal at its bottom right. No terminal means a pod.
  Agent icons: HUD ring = Claire, video frame = Vidyard and Vidyard Clarity (only the terminal tells them apart), gem =
  Personal (the Clarity host), magnifier = MuseBouche, house = the retired Claude Personal Pod (no badges). The list shows
  icons only; the top-bar chip and its details card add the agent's name. The machine's name picks the agent, new and old
  names both ("Vidyard" and "Claude Vidyard Host", "Vidyard Clarity" and "Claude Vidyard Pod", "Claire" and "Claire
  Personal Pod", ...); the `agentNames` setting adds more ("Machine name=agent id"). No crown or branch mark: a lead is
  the row with children under it, and a child is the one with the ↳.
- **Groups:** inside a project, sessions sit under a small label with a coloured bar. Each group shows once, as one
  block: Health first, then the others by their first session's start (oldest first), then everything ungrouped.
  Inside a block rows keep bb's order. Every group gets its label, even with one session. Names match loosely (case,
  spaces, hyphens, underscores: "Chief of staff" = "chief-of-staff"); the label uses the earliest session's spelling,
  hyphens shown as spaces. The colour comes from the name.
- **Child or sibling:** a child works for its spawner (bb's own parent, `--parent-self`) and is always in its
  spawner's group: bb draws it nested under the spawner, and the plugin can only reorder rows within one of bb's
  lists, so a child can't join another block. A sibling is its own job: the next phase, or new work in its own group.
  Tagging a child into another group than its parent's makes it a sibling: `tag` clears bb's parent and keeps it as
  `spawnedBy` (`tidy` does the same for every child already tagged so). Archiving a parent archives its children; a
  sibling doesn't go with it.
- **Backlink:** a group whose first session was spawned from outside it shows its spawner on the right of its label:
  ↖ and the title in info cyan while the spawner is live, a muted ✓ once it's archived. Tap to open the spawner. The
  label's name comes first; the backlink takes what's left, with an ellipsis.
- **Spawned by:** a session spawned by another in the same group sits right under it, indented one step per level,
  with a ↳ (only nested rows get it). Hover for who spawned it.
- **No pinned rows:** bb pins a parent row while you scroll past its children, at offsets from its own row heights and
  order. Labels, needs-you rows and the reordering change both, so pinned rows landed on top of others; inside a
  laid-out list rows aren't pinned.
- **Health:** a red pulse in place of the agent icon. The tooltip still names the agent.
- **Urgent / blocking:** a flat tinted row and an icon. Blocking (red, stop sign): the spawner can't proceed
  without it. Urgent (amber, bolt): it fixes something critical. Hover for the reason. It stays until the session is
  archived or cleared.
- **Parked:** a small hourglass beside the title of a session that is idle (not running, not archived) but
  still holds `doing::` todo claims: it stopped and is parked, not abandoned (it is not "waiting on Bdon"; that is the next mark). Hover: the claimed todos, up to five.
  Claims come from the todo app's API (`/api/claims`), polled every 60 s; with no Access token configured there are no marks.
- **Needs you:** a session an agent started that is now waiting on Bdon himself (he steers it through its spawner, so the
  list has to say it is waiting on him). The row stays where it is, nested under its spawner, with its normal background
  (the selected one when current), steady. No left bar (that reads as "selected"): his person icon (primary, glowing)
  where the priority icon goes, the title in strong weight 500, and a second line "Needs you · <reason>" so a phone
  needn't hover. Only the words "Needs you" animate: blue, flashing towards white with a whitish glow, the person icon
  in step. Readable at both ends, on a normal and a selected row. Off under reduced motion. Set with
  `--priority needs-bdon [--tier 1|2] --reason "<what>"`.
  - **Two tiers.** Tier 2 (default, "when I get to it"): a slow 3s ease between blue and white, no notification. Tier 1
    ("get my attention now"): a 2s cycle, normal blue for most of it, then a very fast flash to white (on in 120ms, back
    in 280ms), a solid (not outlined) person, and the second line reads "▲ Needs you now". Under reduced motion nothing
    moves; tier 1 keeps a steady glow around the words so it still reads stronger.
  - **One push notification, tier 1 only**, goes out on the change into needs-bdon at tier 1 or when a tier 2 mark is raised to
    tier 1 (not on a re-tag, never for tier 2): title
    "<session title>: needs you", body the reason, opening that session. The plugin SDK has no notification call, so
    the server runs `bb push-notifications send ... --thread <id>` (`bb` must be on the server's PATH).
  - **It clears itself** when Bdon's own next message reaches the session after `since`, or when the session is archived:
    priority, reason, since and tier are removed from the tags, so `show` agrees with the list. The server checks every 10 s
    the sessions it knows are marked (seeded from the tags at start, added by `tag`) against their `client/turn/requested`
    events (`threads.events.list`): a user turn with no sender thread whose text doesn't start with
    `[bb message from thread:` counts; a message from another agent never does. It runs in the server so it works with no
    bb window open.
- **Phase pips:** a session titled `<job> · phase N` shows one small square per phase in the job's colour. Past
  phases are filled, the current one is open and glows. Hover: "<job>: phase N of M". The title shows just the job name.
- **Subagents:** a pip per subagent of the latest turn, and a dim row per running one, with a small nested-square mark
  (9px, smaller than the agent icon; the cog means an app).
- Header reads "Sessions" (there is one bb server, so no server label in the list or the top bar), projects stay
  most-recently-used, and a session's top bar starts with the agent's icons and name, then the project. The `label` setting, if set,
  shows only as "Domain" in the card the top-bar chip opens.

## Where tags come from

All state-derived, nothing from titles except the phase numbers.

- **Spawner:** bb's own parent session if there is one, else the `--spawned-by` tag.
- **Group:** a bb child's is its parent's. Otherwise the session's tag, else its spawner's (up the chain), else its
  job's (any phase with a group), else none.

## CLI

```bash
bb session-agents tag [--thread <id>] [--group <name>] [--spawned-by <id>] [--priority urgent|blocking|needs-bdon|none] [--tier 1|2] [--reason <text>]
bb session-agents show [--thread <id>]
bb session-agents list [--json] [--needs-bdon]
bb session-agents tidy [--dry-run]
bb session-agents publish (--json "$(cat <file>)" | --clear) [--thread <id>]
```

- `--thread` defaults to the session running the command. Tagging another session defaults `--spawned-by` to the
  caller, so a lead can tag what it starts: `bb session-agents tag --thread <child> --priority blocking --reason "<why>"`.
- `--group` takes the spelling the group already has (the most used one). Into another group than the session's bb
  parent's, it leaves the nest (above, "Child or sibling") and says so.
- `list` prints every live (not archived) session with its tags, one per line; `--needs-bdon` keeps only sessions waiting on
  Bdon. `--json` prints an array of `{"thread","title","group","priority","tier","reason","since","spawnedBy"}`; a field a
  session doesn't have is left out, `thread` and `title` are always there, and a needs-bdon session always has `tier`
  (default "2"). `spawnedBy` is the tag, else bb's parent session. Scripts read this, so the shape stays.
- `tidy` moves every live child tagged into another group than its parent's out of the nest. Idempotent; `--dry-run` lists.
- Only the options you pass change. `--group ""` clears the group, `--priority none` clears priority, reason and since.
  `needs-bdon` also stores `tier` (default 2, kept on a re-tag) and `since` (ISO time, set on the change into it); `show` prints them. `--tier` only goes with needs-bdon.
- `publish` stores a session's status graph (below). The CLI runs in the bb server, which can't see the caller's
  environment or disk, so the usual call passes the file's text: `--json "$(cat "$BB_THREAD_STORAGE/status-graph.json")"`.
  It prints counts only; an invalid file fails with the bad paths (`nodes[2].state: ...`),
  never the field contents. `--clear` removes the graph. `show` adds one line with the counts and `publishedAt`.
- Tags are this plugin's thread metadata. The app polls them every 15 s.

## Status graphs

A session's status graph (the `status-graph` skill's file, shape v1: goal, done-when checks, nodes with state, why, so
far, needs and checks, and edges "from finishes before to") is published once and read from one place, so the card Bdon
sees and the session canvas can't disagree. `graph.ts` holds the schema (zod, strict: unknown keys fail, ids unique,
every edge between existing nodes, no self-edges, no cycles) and the caps: titles 120, doer 60, why/sofar/needs 1500,
check names 200, notes 400, 60 nodes, 200 edges, 32 KB serialized.

- **Where:** the plugin's KV (`bb.storage.kv`), key `graph:<threadId>` = `{ publishedAt, graph }`. Not thread metadata:
  the session list polls all of that every 15 s. Archiving a session removes its entry (swept whenever `graphs` runs).
- **Read path:** the `graphs` RPC (live sessions only) is the only way graph text leaves the server; the canvas calls it.
- **Safety:** session text includes untrusted content. No CLI command or agent tool returns another session's graph text:
  `publish` and `show` print counts. A graph with `"untrusted": true` marks its node. Pages render it as plain text only.

## Checks

`node graph.test.mjs` covers the graph rules (each one rejecting, counts, errors that never echo contents) and publish,
read and clear against an in-memory KV. The SDK's `createFakePluginHost` would run `server.ts` itself, but it needs
`cron-parser` (not installed here), and `server.ts` imports `./derive` without an extension, which plain node can't load.
`node derive.test.mjs` covers group inheritance (bb children follow their parent), loose names, child vs sibling, the
header and backlink rule, ordering, pips, the parked rule and the needs-bdon clearing rule.

## How the list is ordered

bb's list is React-managed, so rows are never moved in the DOM: the project's list becomes a flex column and each
row gets a CSS `order`; indent is padding, and a group label is `::before` on its first row. The sidebar renders a
project's rows in a plain list (no absolute positioning), so this holds; a list that mixes projects only gets marks.
