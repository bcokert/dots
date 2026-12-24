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

## Shape

One `ui` card:

1. A collapsed `Details("The goal ...")`: the job's outcome and why it needs this many pieces, in two or three sentences.
2. A collapsed `Details("Done when ...")`: the job's (phase's) verification, as `Acceptance([...])`, each check
   passed / failed / untested.
3. `Diagram(mermaid, details)`: `flowchart LR`, a `subgraph` per state group (Built, Working now, Needs you now, Later),
   arrows for what waits on what. Parallel streams are parallel branches. Every box names its doer on the first line
   (`Sonnet builder`, `Personal, host`, `Vidyard, laptop`, `Me, lead`, `You`), then what it is. A working box adds
   `⟳ working` to its label.
4. A `Row` of three `Metric`s: needs you, working now, done (n of m).
5. A one-line key (colours) under it.

Classes (copy them):

```
classDef done fill:#1f7a3a,color:#fff,stroke:#1f7a3a
classDef run fill:#1d4ed8,color:#fff,stroke:#1d4ed8
classDef red fill:#b42318,color:#fff,stroke:#b42318
classDef red2 fill:#fff,color:#b42318,stroke:#b42318,stroke-dasharray:4
classDef wait fill:#fff,color:#555,stroke:#999
```

## Each box's detail

Define once, then give every node the same four parts:

```
ctx = (why, sofar, you, checks) => Stack([KeyValue([["Why it exists", why], ["What happened so far", sofar], ["What it needs from you", you]]), Details("How it's verified", [Acceptance(checks)])])
```

- **Why it exists**: its purpose in the job, so he can place it without remembering the thread.
- **What happened so far**: the history that matters (decisions, who did it, surprises, fixes), in plain words.
- **What it needs from you**: "Nothing", or exactly what and why it's his (and where: which session, which machine).
  A red box also gets a `Callout(..., tone: "bad")` with the one action, and `Steps` if it is several.
- **How it's verified**: the box's checks from its brief's "Done when" / "Verify", each `passed`, `failed`,
  `untested` (not yet run) or `claimed` (someone said so, not checked by you), with a short note.
- A box that is a session in the same bb project adds `Threads([id])` (live status). Sessions in other projects
  are named by title: `Threads` can't see them.

## Rules

- Same information as the session list, better placed: nothing in the prose that the graph holds.
- Check with `check_ui` before sending.
- No genui in the session: a short nested list in the same order (stream, box, state, what it needs from him).
