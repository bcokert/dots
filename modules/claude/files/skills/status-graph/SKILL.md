---
name: status-graph
description: How to show Bdon the state of a multi-step job as one graph card (streams, sessions, subagents, what needs him, how each step is verified). Use for every status update in a job with more than one step, stream or session, where genui renders.
---

# The status graph

The rule is in the global AGENTS.md ("Status is a graph"). This is the how. Bdon reads the graph instead of walls of
text and opens only the box he needs (2026-12-24, first used by the Data Source Apps Phase 2 lead).

## When

Every status message in a job with more than one step, stream or session: after a plan is agreed, whenever a
subagent or child session reports, whenever he acts. Redraw the whole graph each time (the current state, not a diff).
A one-step job or a yes/no answer needs no graph.

## How

One file is the source: the card Bdon reads and the graph the session canvas shows both come from it, so they can't disagree.

1. Write `$BB_THREAD_STORAGE/status-graph.json` (the whole current state, not a diff). `sample.json` next to this file is a model.
2. Publish it (counts only come back; it fails with the bad paths if the file is invalid):

```bash
bb session-agents publish --json "$(cat "$BB_THREAD_STORAGE/status-graph.json")"
```

3. Render the card: `node ~/.claude/skills/status-graph/render.mjs`. It prints the `ui` block.
4. `check_ui` it, then send it. No genui in the session: `node ~/.claude/skills/status-graph/render.mjs --list` prints the short nested list (stream, box, state, what it needs from him).

## The file

```
{ "v": 1, "title": "...", "goal": "...", "doneWhen": [check], "nodes": [node], "edges": [["from", "to"]], "untrusted": true }
node  = { "id", "doer", "title", "state", "why", "sofar", "needs", "checks": [check], "thread": "thr_..." }
check = { "name", "status": "passed|failed|untested|claimed", "note" }
```

- `title` (optional, 80) is the card's title: the job's name.
- `state`: `done`, `run` (working now), `red` (needs him now), `red2` (needs him later), `wait`.
- An edge means "from finishes before to". Parallel streams are parallel branches; no cycles. `id` is `[A-Za-z0-9_-]`, up to 40.
- `doer` names who does it, first thing on the box: `Sonnet builder`, `Personal, host`, `Vidyard, laptop`, `Me, lead`, `You`. `title` is what it is.
- `untrusted: true` when this session read untrusted content (mail, web, work data).
- Plain text only, no markdown. Caps: title 120, doer 60, why/sofar/needs 1500, 60 nodes, 32 KB total.

The card has: a collapsed goal, a collapsed done-when, the diagram (Built, Working now, Needs you now, Later), three metrics
(needs you now, working now, done n of m) and a one-line key. A box that has a `thread` in the same bb project shows its live status.

## Each box's four parts

- **why**: its purpose in the job, so he can place it without remembering the thread.
- **sofar**: the history that matters (decisions, who did it, surprises, fixes), in plain words.
- **needs**: "Nothing", or exactly what and why it's his (and where: which session, which machine). A red box also gets
  a callout with it.
- **checks**: the box's checks from its brief's "Done when" / "Verify", each `passed`, `failed`, `untested` (not yet run)
  or `claimed` (someone said so, not checked by you), with a short note.

## Rules

- Same information as the session list, better placed: nothing in the prose that the graph holds.
- Check with `check_ui` before sending.
