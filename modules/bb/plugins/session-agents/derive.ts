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
 * Where each visible row of one project's list goes. `ids` are the rows in bb's own order. Each group is one block with
 * one header: Health first, then the others by their first session's start (oldest first), then everything ungrouped.
 * A row spawned by another row of the same group sits right under it, one step deeper.
 */
export const layout = (ids: readonly string[], ctx: Ctx): Map<string, Placed> => {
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
  const parent = (id: string) => {
    const s = spawnerOf(id, ctx);
    return s && s !== id && visible.has(s) && keyOf(s) === keyOf(id) ? s : null;
  };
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
  for (const [id, p] of [...out].sort((a, b) => a[1].order - b[1].order)) { const k = keyOf(id); if (k && !firstRow.has(k)) firstRow.set(k, id); }
  for (const [k, id] of firstRow) {
    const p = out.get(id)!, f = first.get(k)!;
    p.header = group.get(f.id) ?? p.group;
    const sp = spawnerOf(f.id, ctx);
    const spIn = sp && visible.has(sp) ? keyOf(sp) : sp ? (() => { const g = groupOf(sp, ctx); return g ? groupKey(g) : ""; })() : "";
    p.from = sp && spIn !== k ? sp : null;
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
