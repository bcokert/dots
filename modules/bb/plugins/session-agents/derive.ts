// Session list structure, derived from state: who spawned whom, which group a session is in, in what order the rows go,
// how deep they nest, and which phase pips to draw. Pure, so it can be tested without bb (derive.test.mjs).
export type Meta = { group?: string; spawnedBy?: string; priority?: "urgent" | "blocking" | "needs-bdon"; reason?: string; since?: string; tier?: "1" | "2" };
export type Thr = { id: string; projectId: string; parentThreadId: string | null; isArchived?: boolean; createdAt?: number };
export type Ctx = {
  thread: (id: string) => Thr | undefined;
  meta: (id: string) => Meta | undefined;
  /** Ids of the sessions in the same job as `id` (including itself), in phase order; [] when it isn't in a job. */
  jobMates: (id: string) => string[];
};

export const HEALTH = "health";
const clean = (s: unknown) => (typeof s === "string" && s.trim() ? s.trim() : null);
/** A group's identity: case, spaces, hyphens and underscores don't count ("Chief of staff" = "chief-of-staff"). */
export const groupKey = (g: string) => g.trim().toLowerCase().replace(/[\s_-]+/g, "-");
export const isHealth = (g: string | null | undefined) => !!g && groupKey(g) === HEALTH;

/** The session that spawned `id`: bb's own parent if it has one, else the tagged spawner. */
export const spawnerOf = (id: string, ctx: Ctx): string | null => {
  const t = ctx.thread(id);
  return t?.parentThreadId || clean(ctx.meta(id)?.spawnedBy) || null;
};

/** bb's parent of `id`, when bb draws `id` nested under it (both known, same project). */
const nestParent = (id: string, ctx: Ctx): string | null => {
  const t = ctx.thread(id);
  const p = t?.parentThreadId ? ctx.thread(t.parentThreadId) : undefined;
  return t && p && p.projectId === t.projectId ? p.id : null;
};

/**
 * A bb child (nested under its parent in bb's list) is always in its parent's group: it's a child, so it belongs to the
 * parent's job. Anything else: its tagged group, else its tagged spawner's (up the chain), else its job's, else none.
 */
export const groupOf = (id: string, ctx: Ctx): string | null => {
  const seen = new Set<string>();
  for (let cur: string | null = id; cur && !seen.has(cur);) {
    seen.add(cur);
    const up = nestParent(cur, ctx);
    if (up) { cur = up; continue; }
    const g = clean(ctx.meta(cur)?.group);
    if (g) return g;
    cur = spawnerOf(cur, ctx);
  }
  for (const m of ctx.jobMates(id)) {
    const g = clean(ctx.meta(m)?.group);
    if (g) return g;
  }
  return null;
};

/**
 * Should `id` leave bb's nest? Yes when it is a bb child (same project) tagged with a group other than its parent's:
 * a different group is a new job, so it's a sibling of its spawner, not a child.
 */
export const leavesNest = (id: string, ctx: Ctx): boolean => {
  const p = nestParent(id, ctx);
  const own = clean(ctx.meta(id)?.group);
  if (!p || !own) return false;
  const pg = groupOf(p, ctx);
  return !pg || groupKey(pg) !== groupKey(own);
};

export type Placed = {
  order: number; depth: number; group: string | null; header: string | null; spawner: string | null;
  /** Header rows only: the session that spawned the group's first session, when it isn't in the group itself. */
  from: string | null;
};

/**
 * How a set of sessions splits into groups: the group of each, the blocks in order (Health first, then by their first
 * session's start, oldest first), each block's name (its earliest session's spelling) and its backlink (the spawner of
 * its first session, when that isn't in the group). The list (`layout`) and the graph page (`bands`) both start here, so
 * they can't disagree on who is in which group or in what order.
 */
export const groupBlocks = (ids: readonly string[], ctx: Ctx) => {
  const visible = new Set(ids);
  const group = new Map(ids.map((id) => [id, groupOf(id, ctx)]));
  const keyOf = (id: string) => { const g = group.get(id); return g ? groupKey(g) : ""; };
  // the earliest session of each group: its start orders the blocks, its spelling names the group, its spawner is the backlink
  const first = new Map<string, { id: string; t: number; i: number }>();
  ids.forEach((id, i) => {
    const k = keyOf(id); if (!k) return;
    const t = ctx.thread(id)?.createdAt ?? Infinity;
    const cur = first.get(k);
    if (!cur || t < cur.t || (t === cur.t && i < cur.i)) first.set(k, { id, t, i });
  });
  const keys = [...first.keys()].sort((a, b) => {
    if (isHealth(a) !== isHealth(b)) return isHealth(a) ? -1 : 1;
    const fa = first.get(a)!, fb = first.get(b)!;
    return fa.t - fb.t || fa.i - fb.i;
  });
  const rank = new Map(keys.map((k, i) => [k, i]));
  const name = (k: string) => group.get(first.get(k)!.id) ?? null;
  const from = (k: string): string | null => {
    const sp = spawnerOf(first.get(k)!.id, ctx);
    const spIn = sp && visible.has(sp) ? keyOf(sp) : sp ? (() => { const g = groupOf(sp, ctx); return g ? groupKey(g) : ""; })() : "";
    return sp && spIn !== k ? sp : null;
  };
  /** `id`'s parent in a tree: its spawner when that is a visible row of the same group. */
  const parent = (id: string) => {
    const s = spawnerOf(id, ctx);
    return s && s !== id && visible.has(s) && keyOf(s) === keyOf(id) ? s : null;
  };
  return { group, keyOf, first, keys, rank, name, from, parent };
};

/**
 * Where each visible row of one project's list goes. `ids` are the rows in bb's own order. Each group is one block with
 * one header: Health first, then the others by their first session's start (oldest first), then everything ungrouped.
 * A row spawned by another row of the same group sits right under it, one step deeper.
 */
export const layout = (ids: readonly string[], ctx: Ctx): Map<string, Placed> => {
  const { group, keyOf, keys, rank, name, from, parent } = groupBlocks(ids, ctx);
  const out = new Map<string, Placed>();
  const kids = new Map<string, string[]>();
  for (const id of ids) { const p = parent(id); if (p) kids.set(p, [...(kids.get(p) ?? []), id]); }
  const lastRank = keys.length;
  const walk = (id: string, depth: number, base: number, state: { n: number }, trail: Set<string>) => {
    if (out.has(id) || trail.has(id)) return;
    trail.add(id);
    out.set(id, { order: base + state.n++, depth, group: group.get(id) ?? null, header: null, spawner: spawnerOf(id, ctx), from: null });
    for (const k of kids.get(id) ?? []) walk(k, Math.min(depth + 1, 4), base, state, trail);
  };
  const cursor = new Map<string, { n: number }>();
  for (const id of ids) {
    if (parent(id)) continue;
    const k = keyOf(id);
    const state = cursor.get(k) ?? { n: 0 };
    cursor.set(k, state);
    // each group owns a block of 10000 order slots; the ungrouped block is last
    walk(id, 0, ((k ? rank.get(k)! : lastRank) + 2) * 10000, state, new Set());
  }
  for (const id of ids) if (!out.has(id)) out.set(id, { order: (lastRank + 2) * 10000 + ids.indexOf(id), depth: 0, group: group.get(id) ?? null, header: null, spawner: spawnerOf(id, ctx), from: null });
  // header on the first row of each group, named after its earliest session's spelling
  const firstRow = new Map<string, string>();
  for (const [id] of [...out].sort((a, b) => a[1].order - b[1].order)) { const k = keyOf(id); if (k && !firstRow.has(k)) firstRow.set(k, id); }
  for (const [k, id] of firstRow) {
    const p = out.get(id)!;
    p.header = name(k) ?? p.group;
    p.from = from(k);
  }
  return out;
};

export type Pip = "done" | "now" | "next";
/** One pip per phase of the job: earlier phases done, this one now, later ones next. A lone "phase N" draws N pips. */
export const pipsFor = (phaseNumbers: readonly number[] | null, n: number): Pip[] => {
  const all = phaseNumbers && phaseNumbers.length ? [...phaseNumbers].sort((a, b) => a - b) : Array.from({ length: n }, (_, i) => i + 1);
  return all.slice(0, 12).map((p) => (p < n ? "done" : p === n ? "now" : "next"));
};

export type Claim = { thread?: string | null; text?: string | null };
const RUNNING = new Set(["active", "starting", "pending"]);
/** bb says the session is working: running, starting or about to. */
export const isRunning = (t: { status?: string; isArchived?: boolean }) => !t.isArchived && RUNNING.has(t.status ?? "");
/**
 * Idle sessions (not archived, not running) that still hold todo claims: thread id -> the claimed todos' texts. A
 * session that stopped while holding a claim is parked; one with no claims is just abandoned.
 */
export const waitingOn = (threads: readonly { id: string; isArchived?: boolean; status?: string }[], claims: readonly Claim[]): Map<string, string[]> => {
  const by = new Map<string, string[]>();
  for (const c of claims) {
    if (typeof c?.thread !== "string" || !c.thread) continue;
    by.set(c.thread, [...(by.get(c.thread) ?? []), (typeof c.text === "string" ? c.text.trim() : "") || "(untitled todo)"]);
  }
  const out = new Map<string, string[]>();
  for (const t of threads) {
    const texts = by.get(t.id);
    if (texts && !t.isArchived && !RUNNING.has(t.status ?? "")) out.set(t.id, texts);
  }
  return out;
};

/** Tooltip: one line per claimed todo, at most `max`, then "+N more". */
export const waitingTip = (texts: readonly string[], max = 5): string =>
  `Parked: ${texts.slice(0, max).join("\n")}${texts.length > max ? `\n+${texts.length - max} more` : ""}`;

/** A client turn as bb logs it (`bb thread log --json`); only the fields the clearing rule reads. */
export type TurnEvent = { type?: string; createdAt?: number; data?: { initiator?: string; senderThreadId?: string | null; input?: { text?: string }[] } };
const RELAY = "[bb message from thread:";
/** A message Bdon wrote himself: a user turn, not from another session, not an agent's relay. */
export const isBdonMessage = (e: TurnEvent): boolean => {
  if (e.type !== "client/turn/requested" || e.data?.initiator !== "user" || e.data.senderThreadId) return false;
  const text = (e.data.input ?? []).map((i) => (typeof i?.text === "string" ? i.text : "")).join("").trimStart();
  return !text.startsWith(RELAY);
};

/** Has Bdon himself written to the session after `since` (ISO)? Without a usable `since`, nothing clears it. */
export const answeredSince = (events: readonly TurnEvent[], since: string | undefined): boolean => {
  const t = since ? Date.parse(since) : NaN;
  return Number.isFinite(t) && events.some((e) => typeof e.createdAt === "number" && e.createdAt > t && isBdonMessage(e));
};

/**
 * The tier a needs-bdon mark ends up with, and whether that sends the one push: default 2 on entry, kept on a re-tag
 * unless `--tier` says otherwise; only tier 1 notifies, on entering needs-bdon at tier 1 or on rising from 2 to 1.
 */
export const tierPlan = (before: Pick<Meta, "priority" | "tier"> | null | undefined, asked: "1" | "2" | undefined): { tier: "1" | "2"; notify: boolean } => {
  const was = before?.priority === "needs-bdon" ? (String(before.tier) === "1" ? "1" : "2") : null;
  const tier = asked ?? was ?? "2";
  return { tier, notify: tier === "1" && was !== "1" };
};

// ---- the graph page: state, tags, and the canvas layout ---------------------------------------------------------------

/** The tier of a needs-bdon tag ("1" now, "2" when he gets to it), null when the session isn't waiting on him. */
export const needsTier = (m: Pick<Meta, "priority" | "tier"> | undefined): "1" | "2" | null =>
  m?.priority === "needs-bdon" ? (String(m.tier) === "1" ? "1" : "2") : null;
/** Blocking and urgent are marks, not states. */
export const prioMark = (m: Pick<Meta, "priority"> | undefined): "blocking" | "urgent" | null =>
  m?.priority === "blocking" || m?.priority === "urgent" ? m.priority : null;

export type SessionState = "done" | "run" | "red" | "red2" | "wait";
/**
 * A session's state on the canvas. Waiting on Bdon comes first (tier 1 red, tier 2 dashed red) even while it runs;
 * then bb's own running status; then done, when the session's published graph has steps and every one is done; else
 * waiting. A session that never published can't be done: bb has no "finished" signal, an idle session may just be parked.
 */
export const sessionState = (
  thread: { status?: string; isArchived?: boolean },
  meta: Pick<Meta, "priority" | "tier"> | undefined,
  graph?: { nodes: readonly { state: string }[] } | null,
): SessionState => {
  const tier = needsTier(meta);
  if (tier) return tier === "1" ? "red" : "red2";
  if (isRunning(thread)) return "run";
  if (graph && graph.nodes.length && graph.nodes.every((n) => n.state === "done")) return "done";
  return "wait";
};

export const GEOM = { W: 214, H: 60, GX: 64, GY: 18, LBL: 34, BG: 34, PAD: 16, IND: 34, STEPS_GAP: 16 } as const;
export type Box = { id: string; x: number; y: number; w: number; h: number; band: string; depth: number; kind: "session" | "group"; kids: number; hidden: number; folded: boolean };
export type Band = { key: string; name: string; x: number; y: number; w: number; h: number; folded: boolean; ids: string[]; members: string[]; from: string | null };
export type CanvasEdge = { from: string; to: string; cross: boolean };
export type Canvas = { boxes: Map<string, Box>; edges: CanvasEdge[]; bands: Band[]; order: string[]; w: number; h: number };
/** The id of a folded group's summary box. */
export const groupBoxId = (key: string) => `g:${key}`;

/**
 * The canvas: one band per group (the list's order), the sessions as trees under their spawner within the band, boxes
 * in columns by depth. A spawner in another band gets a dashed edge. `block` is how much room a session needs (its
 * opened graph makes it bigger); `folded` hides a session's children; `foldedGroups` collapses a band to one summary box.
 * Plain data in canvas units: no DOM.
 */
export const bands = (
  ids: readonly string[],
  ctx: Ctx,
  opts: { block?: (id: string) => { w: number; h: number }; folded?: ReadonlySet<string>; foldedGroups?: ReadonlySet<string> } = {},
): Canvas => {
  const { W, H, GX, GY, LBL, BG, PAD } = GEOM;
  const B = groupBlocks(ids, ctx);
  const block = opts.block ?? (() => ({ w: W, h: H }));
  const folded = opts.folded ?? new Set<string>();
  const foldedGroups = opts.foldedGroups ?? new Set<string>();
  const kids = new Map<string, string[]>();
  for (const id of ids) { const p = B.parent(id); if (p) kids.set(p, [...(kids.get(p) ?? []), id]); }
  const keys = [...B.keys, ...(ids.some((id) => !B.keyOf(id)) ? [""] : [])];
  const members = new Map<string, string[]>(keys.map((k) => [k, []]));
  for (const id of ids) members.get(B.keyOf(id))!.push(id);
  // roots: no parent in the band; a spawn cycle has none, so whatever is left over starts a tree too
  const rootsOf = (k: string) => {
    const seen = new Set<string>();
    const mark = (id: string) => { if (seen.has(id)) return; seen.add(id); for (const c of kids.get(id) ?? []) mark(c); };
    const roots: string[] = [];
    for (const id of members.get(k)!) if (!B.parent(id)) { roots.push(id); mark(id); }
    for (const id of members.get(k)!) if (!seen.has(id)) { roots.push(id); mark(id); }
    return roots;
  };
  const rootList = new Map(keys.map((k) => [k, rootsOf(k)]));
  const shown = (id: string) => (folded.has(id) ? [] : kids.get(id) ?? []);
  const descendants = (id: string, seen = new Set<string>()): number => (kids.get(id) ?? []).reduce((n, c) => (seen.has(c) ? n : (seen.add(c), n + 1 + descendants(c, seen))), 0);

  // columns: one width per depth across every band, so a column lines up from band to band
  const colW: number[] = [];
  const visit = (id: string, d: number, seen: Set<string>) => {
    if (seen.has(id)) return; seen.add(id);
    colW[d] = Math.max(colW[d] ?? 0, block(id).w);
    for (const c of shown(id)) visit(c, d + 1, seen);
  };
  const seen = new Set<string>();
  for (const k of keys) if (!foldedGroups.has(k)) for (const r of rootList.get(k)!) visit(r, 0, seen);
  if (!colW.length) colW[0] = W;
  const colX = [0];
  for (let d = 1; d < colW.length; d++) colX[d] = colX[d - 1] + colW[d - 1] + GX;
  const width = Math.max(colX[colW.length - 1] + colW[colW.length - 1], 300);

  const boxes = new Map<string, Box>();
  const order: string[] = [];
  const place = (id: string, d: number, y: number, key: string, placed: Set<string>): number => {
    placed.add(id);
    const b = block(id);
    boxes.set(id, { id, x: colX[d], y, w: W, h: H, band: key, depth: d, kind: "session", kids: (kids.get(id) ?? []).length, hidden: folded.has(id) ? descendants(id) : 0, folded: folded.has(id) });
    order.push(id);
    let cy = y, any = false;
    for (const c of shown(id)) if (!placed.has(c)) { cy += place(c, d + 1, cy, key, placed) + GY; any = true; }
    return Math.max(b.h, any ? cy - y - GY : 0);
  };
  const out: Band[] = [];
  let y = 0;
  for (const k of keys) {
    const top = y; y += LBL;
    const ms = members.get(k)!;
    const shownIds: string[] = [];
    if (foldedGroups.has(k)) {
      boxes.set(groupBoxId(k), { id: groupBoxId(k), x: 0, y, w: W, h: H, band: k, depth: 0, kind: "group", kids: 0, hidden: ms.length, folded: true });
      y += H;
    } else {
      const placed = new Set<string>();
      rootList.get(k)!.forEach((r, i, all) => { if (!placed.has(r)) y += place(r, 0, y, k, placed) + (i < all.length - 1 ? GY : 0); });
    }
    for (const id of order) if (boxes.get(id)?.band === k) shownIds.push(id);
    out.push({ key: k, name: k ? B.name(k) ?? k : "Ungrouped", x: -PAD, y: top, w: width + 2 * PAD, h: y - top + 12, folded: foldedGroups.has(k), ids: shownIds, members: ms, from: k ? B.from(k) : null });
    y += BG;
  }

  // edges: parent to child inside a band; a spawner in another band to the root it started (dashed)
  const target = (id: string): string | null => {
    if (boxes.has(id)) return id;
    const k = B.keyOf(id);
    return foldedGroups.has(k) && boxes.has(groupBoxId(k)) ? groupBoxId(k) : null;
  };
  const edges: CanvasEdge[] = [];
  const have = new Set<string>();
  const add = (from: string | null, to: string | null, cross: boolean) => {
    if (!from || !to || from === to || have.has(from + ">" + to)) return;
    have.add(from + ">" + to); edges.push({ from, to, cross });
  };
  for (const id of ids) {
    const sp = spawnerOf(id, ctx);
    if (!sp || sp === id || !ids.includes(sp)) continue;
    const p = B.parent(id);
    if (p) add(boxes.has(p) ? p : null, boxes.has(id) ? id : null, false);
    else if (B.keyOf(sp) !== B.keyOf(id)) add(target(sp), target(id), true);
  }
  return { boxes, edges, bands: out, order, w: width + 2 * PAD, h: Math.max(y - BG, 0) };
};

/** A published graph as the page needs it: just ids, states and edges. */
export type StepGraph = { nodes: readonly { id: string; state: string }[]; edges: readonly (readonly [string, string])[] };
export const STEP = { W: 132, H: 32, GX: 28, GY: 10, SUB_GAP: 14 } as const;
export type StepBox = { id: string; x: number; y: number; w: number; h: number; layer: number; row: number };
export type StepSub = { id: string; x: number; y: number; w: number; h: number; at: string | null };
export type StepLayout = { nodes: StepBox[]; edges: { from: string; to: string }[]; roots: string[]; subs: StepSub[]; w: number; h: number };

/**
 * A published graph laid out by its edges ("from finishes before to"), left to right. Layer = the longest path from a
 * root. Within a layer the file's order holds; a node takes its earliest predecessor's row when it's free, so a chain
 * stays on one line and parallel streams stay in parallel rows. No edges at all: one row in the file's order (nothing
 * says what depends on what, so no arrows). Running subagents hang below, under the running steps (spread over them),
 * or under the session itself (`at: null`, at x = 0) when no step is running.
 */
export const stepLayout = (graph: StepGraph, subs: readonly { id: string }[] = []): StepLayout => {
  const { W, H, GX, GY, SUB_GAP } = STEP;
  const known = new Set(graph.nodes.map((n) => n.id));
  const edges = graph.edges.filter(([a, b]) => known.has(a) && known.has(b) && a !== b).map(([from, to]) => ({ from, to }));
  const preds = new Map<string, string[]>(graph.nodes.map((n) => [n.id, []]));
  for (const e of edges) preds.get(e.to)!.push(e.from);
  const layer = new Map<string, number>();
  const depth = (id: string, trail: Set<string>): number => {
    const hit = layer.get(id); if (hit !== undefined) return hit;
    if (trail.has(id)) return 0; // a cycle (the schema forbids it): don't hang
    trail.add(id);
    const l = Math.max(-1, ...preds.get(id)!.map((p) => depth(p, trail))) + 1;
    trail.delete(id); layer.set(id, l);
    return l;
  };
  const flat = edges.length === 0;
  graph.nodes.forEach((n, i) => { if (flat) layer.set(n.id, i); else depth(n.id, new Set()); });
  const row = new Map<string, number>();
  const used = new Map<number, Set<number>>();
  const maxLayer = Math.max(-1, ...layer.values());
  for (let l = 0; l <= maxLayer; l++) {
    const taken = used.get(l) ?? new Set<number>(); used.set(l, taken);
    for (const n of graph.nodes) {
      if (layer.get(n.id) !== l) continue;
      const pr = preds.get(n.id)!.map((p) => row.get(p)!).filter((r) => r !== undefined);
      let r = flat ? 0 : pr.length ? Math.min(...pr) : 0;
      while (taken.has(r)) r++;
      taken.add(r); row.set(n.id, r);
    }
  }
  const nodes: StepBox[] = graph.nodes.map((n) => ({ id: n.id, layer: layer.get(n.id)!, row: row.get(n.id)!, x: layer.get(n.id)! * (W + GX), y: row.get(n.id)! * (H + GY), w: W, h: H }));
  const w = nodes.length ? (maxLayer + 1) * W + maxLayer * GX : 0;
  const gh = nodes.length ? (Math.max(...row.values()) + 1) * H + Math.max(...row.values()) * GY : 0;
  const run = graph.nodes.filter((n) => n.state === "run");
  const stack = new Map<number, number>();
  const placed: StepSub[] = subs.map((s, i) => {
    const at = run.length ? run[i % run.length]!.id : null;
    const x = at ? nodes.find((n) => n.id === at)!.x : 0;
    const n = stack.get(x) ?? 0; stack.set(x, n + 1);
    return { id: s.id, at, x, y: gh + SUB_GAP + n * (H + 6), w: W, h: H };
  });
  const h = placed.length ? Math.max(gh, ...placed.map((s) => s.y + s.h)) : gh;
  return { nodes, edges, roots: flat ? graph.nodes.slice(0, 1).map((n) => n.id) : graph.nodes.filter((n) => !preds.get(n.id)!.length).map((n) => n.id), subs: placed, w: Math.max(w, placed.length ? W : 0), h };
};

/** One published graph as the RPC returns it, reduced to what the page reads: bad shapes are dropped, text is coerced. */
export type PageCheck = { name: string; status: "passed" | "failed" | "untested" | "claimed"; note: string };
export type PageNode = { id: string; doer: string; title: string; state: SessionState; why: string; sofar: string; needs: string; checks: PageCheck[]; thread?: string };
export type PageGraph = { title: string; goal: string; doneWhen: PageCheck[]; nodes: PageNode[]; edges: [string, string][]; untrusted: boolean };
const STATES_OK = new Set(["done", "run", "red", "red2", "wait"]);
const STATUS_OK = new Set(["passed", "failed", "untested", "claimed"]);
const text = (v: unknown) => (typeof v === "string" ? v : "");
const checks = (v: unknown): PageCheck[] => (Array.isArray(v) ? v : []).filter((c) => c && typeof c === "object").map((c) => ({ name: text(c.name), status: STATUS_OK.has(c.status) ? c.status : "untested", note: text(c.note) }));
export const readGraphs = (raw: unknown): Map<string, { publishedAt: string; graph: PageGraph }> => {
  const out = new Map<string, { publishedAt: string; graph: PageGraph }>();
  if (!Array.isArray(raw)) return out;
  for (const r of raw) {
    const g = r?.graph;
    if (typeof r?.thread !== "string" || !g || typeof g !== "object" || !Array.isArray(g.nodes)) continue;
    const nodes: PageNode[] = g.nodes.filter((n: unknown) => n && typeof n === "object" && typeof (n as { id?: unknown }).id === "string" && STATES_OK.has((n as { state?: string }).state ?? ""))
      .map((n: Record<string, unknown>) => ({ id: n.id as string, doer: text(n.doer), title: text(n.title), state: n.state as SessionState, why: text(n.why), sofar: text(n.sofar), needs: text(n.needs), checks: checks(n.checks), thread: typeof n.thread === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(n.thread) ? n.thread : undefined }));
    const ids = new Set(nodes.map((n) => n.id));
    const edges = (Array.isArray(g.edges) ? g.edges : []).filter((e: unknown) => Array.isArray(e) && ids.has(e[0]) && ids.has(e[1])).map((e: string[]) => [e[0]!, e[1]!] as [string, string]);
    out.set(r.thread, { publishedAt: text(r.publishedAt), graph: { title: text(g.title), goal: text(g.goal), doneWhen: checks(g.doneWhen), nodes, edges, untrusted: g.untrusted === true } });
  }
  return out;
};
