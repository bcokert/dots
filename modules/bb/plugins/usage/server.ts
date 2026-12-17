// usage bb-plugin backend: what the Claude plan and the sessions are spending, per machine.
//
// Sources, best first:
//  - Claude Code's own session transcripts (<CLAUDE_CONFIG_DIR or ~/.claude>/projects/*/<session>.jsonl): exact input,
//    output and cache tokens for every API call, with a timestamp and model. Only readable for sessions that run on
//    this server's own machine; read-only, only the usage numbers are taken.
//  - bb's thread events: turn boundaries (turn/started), the prompt of each turn, `thread/tokenUsage/updated` (the
//    fallback for sessions on machines whose transcripts this server can't read) and `provider/rateLimits/updated`
//    (5-hour window status and reset time; it carries no percent).
//  - bb.sdk.system.usageLimits: the plan's used % and extra usage, when the provider can answer it (it can time out).
// The 5-hour window per machine is split into groups (your sessions, heartbeat, loops) and children, each costed at
// API price relative to Sonnet, and scaled so the shares add up to the plan's used %.
// Each machine has its own Claude login, so everything is grouped by machine; nothing is one global figure.
import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { homedir } from "node:os";
import { join } from "node:path";
import { readdir, readFile, stat } from "node:fs/promises";

const any = z.any();
export const rpcContract = defineRpcContract({
  overview: { input: z.object({ threadId: z.string().min(1).max(64).nullable() }), output: any },
  heartbeats: { input: z.object({}), output: any },
});

const HOUR = 3_600_000;

// --- Tokens ---
export type Tok = { input: number; output: number; cacheRead: number; cacheWrite: number; weighted: number; calls: number };
const zero = (): Tok => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, weighted: 0, calls: 0 });
/** Input-token equivalents at API price ratios (output 5x, cache write 1.25x, cache read 0.1x). A comparison unit, not plan units. */
const weigh = (t: Pick<Tok, "input" | "output" | "cacheRead" | "cacheWrite">) => t.input + 5 * t.output + 1.25 * t.cacheWrite + 0.1 * t.cacheRead;
function add(a: Tok, b: Tok): Tok {
  return { input: a.input + b.input, output: a.output + b.output, cacheRead: a.cacheRead + b.cacheRead, cacheWrite: a.cacheWrite + b.cacheWrite, weighted: a.weighted + b.weighted, calls: a.calls + b.calls };
}
type Call = { ts: number; model: string; tok: Tok };
function scaleTok(t: Tok, f: number): Tok {
  return { input: t.input * f, output: t.output * f, cacheRead: t.cacheRead * f, cacheWrite: t.cacheWrite * f, weighted: t.weighted * f, calls: t.calls };
}

// --- Models: price relative to Sonnet (API input prices per MTok: Opus 5.5 $4, Sonnet 5.5 $2, Haiku 5.5 $0.10, Fable 5.2 $8) ---
type Kind = "opus" | "sonnet" | "haiku" | "fable";
const FACTOR: Record<Kind, number> = { opus: 2, sonnet: 1, haiku: 0.05, fable: 4 };
const KIND_LABEL: Record<Kind, string> = { opus: "Opus", sonnet: "Sonnet", haiku: "Haiku", fable: "Fable" };
const kindOf = (model: string | null | undefined): Kind => (/(opus|sonnet|haiku|fable)/i.exec(model ?? "")?.[1]?.toLowerCase() as Kind | undefined) ?? "sonnet"; // unknown = Sonnet
/** A trailing date or time ("2026-12-14", "Dec 14", "Dec 14, 2026 06:00") off an automation's thread title, so each run of one automation groups together. */
const AUTO_DATE = /[\s\-–—·:|(,]*(?:\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?|\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?)(?:,?\s+\d{4})?(?:[\sT,]+\d{1,2}:\d{2}(?::\d{2})?\s*(?:am|pm)?)?\)?\s*$/i;
export const automationName = (title: string): string => title.replace(AUTO_DATE, "").trim() || title.trim();

// --- Transcripts ---
const claudeRoot = () => join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "projects");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

let pathIndex = new Map<string, string[]>(); // session id -> transcript files (main + subagents)
let indexedAt = 0;
async function indexTranscripts(): Promise<void> {
  const next = new Map<string, string[]>();
  const root = claudeRoot();
  let dirs: string[] = [];
  try { dirs = await readdir(root); } catch { /* no Claude Code data on this machine */ }
  for (const d of dirs) {
    let files: string[] = [];
    try { files = await readdir(join(root, d)); } catch { continue; }
    for (const f of files) {
      if (f.endsWith(".jsonl")) {
        const id = f.slice(0, -6);
        next.set(id, [join(root, d, f), ...(next.get(id) ?? [])]);
      } else if (/^[0-9a-f-]{36}$/.test(f)) {
        let subs: string[] = [];
        try { subs = await readdir(join(root, d, f, "subagents")); } catch { continue; }
        const list = next.get(f) ?? [];
        for (const s of subs) if (s.endsWith(".jsonl")) list.push(join(root, d, f, "subagents", s));
        next.set(f, list);
      }
    }
  }
  pathIndex = next;
  indexedAt = Date.now();
}
async function transcriptsFor(sessionId: string): Promise<string[]> {
  if (!pathIndex.has(sessionId) && Date.now() - indexedAt > 20_000) await indexTranscripts();
  return pathIndex.get(sessionId) ?? [];
}

const parsed = new Map<string, { sig: string; calls: Call[] }>();
async function readCalls(path: string): Promise<Call[]> {
  let st;
  try { st = await stat(path); } catch { return []; }
  const sig = `${st.mtimeMs}:${st.size}`;
  const hit = parsed.get(path);
  if (hit?.sig === sig) return hit.calls;
  const byMsg = new Map<string, Call>(); // an API message is written once per content block; the last one has the final output count
  let text = "";
  try { text = await readFile(path, "utf8"); } catch { return []; }
  for (const line of text.split("\n")) {
    if (!line.includes('"usage"') || !line.includes('"assistant"')) continue;
    let e: any;
    try { e = JSON.parse(line); } catch { continue; }
    const m = e?.message;
    if (e?.type !== "assistant" || !m?.usage) continue;
    const u = m.usage;
    const tok = { input: num(u.input_tokens), output: num(u.output_tokens), cacheRead: num(u.cache_read_input_tokens), cacheWrite: num(u.cache_creation_input_tokens), weighted: 0, calls: 1 };
    tok.weighted = weigh(tok);
    byMsg.set(String(m.id ?? e.uuid), { ts: Date.parse(e.timestamp) || 0, model: String(m.model ?? ""), tok });
  }
  const calls = [...byMsg.values()].sort((a, b) => a.ts - b.ts);
  parsed.set(path, { sig, calls });
  return calls;
}
async function callsFor(sessionIds: string[]): Promise<Call[]> {
  const out: Call[] = [];
  for (const id of sessionIds) for (const p of await transcriptsFor(id)) out.push(...(await readCalls(p)));
  return out.sort((a, b) => a.ts - b.ts);
}

// --- Plugin ---
type Thread = { id: string; title: string; parentThreadId: string | null; environmentId: string | null; status: string; updatedAt: number; createdAt: number; providerId: string; originPluginId: string | null };
type Window = { key: string; label: string; status: string; resetsAtMs: number | null; usedPercent: number | null };

export default async function plugin(bb: BbPluginApi) {
  const sdk = () => bb.sdk;
  const titleOf = (t: any): string => String(t.title || t.titleFallback || t.id);
  const toThread = (t: any): Thread => ({ id: t.id, title: titleOf(t), parentThreadId: t.parentThreadId ?? null, environmentId: t.environmentId ?? null, status: t.status, updatedAt: t.updatedAt, createdAt: t.createdAt, providerId: t.providerId, originPluginId: t.originPluginId ?? null });

  // Which machine a thread runs on (environment -> host), cached.
  const hostOfEnv = new Map<string, { hostId: string; name: string }>();
  async function machineOf(t: Thread): Promise<{ hostId: string; name: string }> {
    if (!t.environmentId) return { hostId: "unknown", name: "No machine yet" };
    const hit = hostOfEnv.get(t.environmentId);
    if (hit) return hit;
    try {
      const env: any = await sdk().environments.get({ environmentId: t.environmentId });
      const host: any = await sdk().hosts.get({ hostId: env.hostId });
      const v = { hostId: String(env.hostId), name: String(host.name || env.hostId) };
      hostOfEnv.set(t.environmentId, v);
      return v;
    } catch { return { hostId: "unknown", name: "Unknown machine" }; }
  }

  // Per-thread facts from bb's event log, cached by the thread's newest event time (updatedAt).
  type Facts = { sessions: string[]; turns: { id: string; at: number; prompt: string; initiator: string }[]; eventUsage: Tok | null; usage: { at: number; tok: Tok }[]; model: string | null; rate: any | null; stamp: number };
  const facts = new Map<string, Facts>();
  async function factsOf(t: Thread): Promise<Facts> {
    const hit = facts.get(t.id);
    if (hit && hit.stamp === t.updatedAt) return hit;
    const types = ["thread/identity", "turn/started", "client/turn/requested", "turn/input/accepted", "thread/tokenUsage/updated", "provider/rateLimits/updated"] as const;
    const events: any[] = [];
    // One pass in pages of 100 over only the event types we need.
    let after = "0";
    for (let page = 0; page < 200; page++) {
      const rows: any[] = await sdk().threads.events.list({ threadId: t.id, types: types as any, afterSeq: after, limit: "100", order: "asc" });
      events.push(...rows);
      if (rows.length < 100) break;
      after = String(rows[rows.length - 1].seq);
    }
    const sessions = new Set<string>();
    const requested = new Map<string, { prompt: string; initiator: string }>();
    const turns = new Map<string, { id: string; at: number; prompt: string; initiator: string }>();
    let eventUsage: Tok | null = null;
    const usage: { at: number; tok: Tok }[] = []; // bb's cumulative totals over time (only the points where the total moved)
    let model: string | null = null;
    let rate: any = null;
    for (const e of events) {
      const d = e.data ?? {};
      if (d.providerThreadId) sessions.add(String(d.providerThreadId));
      if (e.type === "client/turn/requested") {
        const text = (d.input ?? []).find((c: any) => c?.type === "text")?.text ?? "";
        // The model id sits somewhere in the request's data; the prompt text is left out so a model named in it isn't taken.
        const { input: _input, ...rest } = d;
        model = /claude-(?:opus|sonnet|haiku|fable)-[0-9-]+/i.exec(JSON.stringify(rest))?.[0] ?? model;
        requested.set(d.requestId, { prompt: String(text).replace(/^\[bb message from [^\]]*\]\s*/i, "").replace(/[#*`>]+/g, "").replace(/\s+/g, " ").trim().slice(0, 140), initiator: String(d.initiator ?? "user") });
      } else if (e.type === "turn/started") {
        const id = e.scope?.turnId;
        if (id && !turns.has(id)) turns.set(id, { id, at: e.createdAt, prompt: "", initiator: "user" });
      } else if (e.type === "turn/input/accepted") {
        const tr = turns.get(e.scope?.turnId);
        const req = requested.get(d.clientRequestId);
        if (tr && req && !tr.prompt) { tr.prompt = req.prompt; tr.initiator = req.initiator; }
      } else if (e.type === "thread/tokenUsage/updated") {
        const tot = d.tokenUsage?.total ?? {};
        const tok = { input: num(tot.inputTokens), output: num(tot.outputTokens), cacheRead: num(tot.cacheReadInputTokens), cacheWrite: num(tot.cacheWriteInputTokens), weighted: 0, calls: 0 };
        tok.weighted = weigh(tok);
        eventUsage = tok;
        if (usage[usage.length - 1]?.tok.weighted !== tok.weighted) usage.push({ at: e.createdAt, tok });
      } else if (e.type === "provider/rateLimits/updated") {
        rate = { ...d.rateLimits, at: e.createdAt };
      }
    }
    const f: Facts = { sessions: [...sessions], turns: [...turns.values()].sort((a, b) => a.at - b.at), eventUsage, usage, model, rate, stamp: t.updatedAt };
    facts.set(t.id, f);
    return f;
  }

  // The plan's used % per machine (each machine has its own login), when its provider can say. Cached, and it never
  // blocks the panel: a slow or failed answer just leaves the % empty until the next try.
  const limits = new Map<string, { at: number; usage: any | null; busy: boolean }>();
  function limitsFor(hostId: string): any | null {
    const e = limits.get(hostId) ?? { at: 0, usage: null, busy: false };
    limits.set(hostId, e);
    if (!e.busy && Date.now() - e.at > 60_000) {
      e.busy = true;
      Promise.race([sdk().system.usageLimits({ hostId, providerId: "claude-code", refresh: "false" } as any), new Promise((_, rej) => setTimeout(() => rej(new Error("timed out")), 20_000))])
        .then((d: any) => { e.usage = d?.["claude-code"]?.status === "ok" ? d["claude-code"] : null; })
        .catch(() => { /* keep the last good answer */ })
        .finally(() => { e.at = Date.now(); e.busy = false; });
    }
    return e.usage;
  }

  // Everything one lead owns: the root thread and all its descendants.
  async function familyOf(threadId: string): Promise<{ root: Thread; members: Thread[]; byId: Map<string, Thread> }> {
    let cur: any = await sdk().threads.get({ threadId });
    for (let i = 0; i < 20 && cur.parentThreadId; i++) cur = await sdk().threads.get({ threadId: cur.parentThreadId });
    const root = toThread(cur);
    const desc: any = await sdk().threads.experimental_listDescendants({ threadIds: [root.id], includeArchived: true, includeHidden: true });
    const ids: string[] = desc.threads?.find((x: any) => x.threadId === root.id)?.descendantIds ?? [];
    const members: Thread[] = [root];
    for (let i = 0; i < ids.length; i += 200) {
      const res: any = await sdk().threads.list({ threadIds: ids.slice(i, i + 200), includeArchived: true, includeHidden: true, limit: 200 } as any);
      members.push(...(res.threads ?? res.items ?? res).map(toThread));
    }
    return { root, members, byId: new Map(members.map((m) => [m.id, m])) };
  }

  async function totalsOf(t: Thread): Promise<{ tok: Tok; source: "transcript" | "events" | "none"; calls: Call[] }> {
    const f = await factsOf(t);
    const calls = await callsFor(f.sessions);
    if (calls.length) return { tok: calls.reduce((a, c) => add(a, c.tok), zero()), source: "transcript", calls };
    if (f.eventUsage) return { tok: f.eventUsage, source: "events", calls: [] };
    return { tok: zero(), source: "none", calls: [] };
  }

  // What one thread spent since a moment, in Sonnet-equivalent cost (weighted tokens x the model's price factor).
  // Transcripts first (per call, with each call's model). Otherwise bb's cumulative token totals: the last total minus the last
  // one before `since`, priced at the thread's latest requested model (Sonnet when unknown).
  type Spend = { tok: Tok; cost: number; byKind: Record<Kind, number> };
  async function spendSince(t: Thread, since: number): Promise<Spend | null> {
    const f = await factsOf(t);
    const byKind: Record<Kind, number> = { opus: 0, sonnet: 0, haiku: 0, fable: 0 };
    let tok = zero();
    let cost = 0;
    const calls = (await callsFor(f.sessions)).filter((c) => c.ts >= since);
    if (calls.length) {
      for (const c of calls) {
        const k = kindOf(c.model);
        const v = c.tok.weighted * FACTOR[k];
        tok = add(tok, c.tok); cost += v; byKind[k] += v;
      }
    } else {
      const last = f.usage[f.usage.length - 1];
      if (!last || last.at < since) return null; // nothing counted since: also covers threads with no token events
      let base: Tok = zero();
      for (const u of f.usage) { if (u.at < since) base = u.tok; else break; }
      const d = (a: number, b: number) => Math.max(0, a - b);
      tok = { input: d(last.tok.input, base.input), output: d(last.tok.output, base.output), cacheRead: d(last.tok.cacheRead, base.cacheRead), cacheWrite: d(last.tok.cacheWrite, base.cacheWrite), weighted: d(last.tok.weighted, base.weighted), calls: 0 };
      const k = kindOf(f.model);
      cost = tok.weighted * FACTOR[k]; byKind[k] = cost;
    }
    return cost > 0 ? { tok, cost, byKind } : null;
  }

  // Parents that fell outside the recent list, looked up once, so a lead's helpers still roll up under the lead.
  const parents = new Map<string, { at: number; t: Thread | null }>();
  async function parentOf(id: string, known: Map<string, Thread>): Promise<Thread | null> {
    const k = known.get(id);
    if (k) return k;
    const hit = parents.get(id);
    if (hit && Date.now() - hit.at < 10 * 60_000) return hit.t;
    let t: Thread | null = null;
    try { t = toThread(await sdk().threads.get({ threadId: id })); } catch { /* gone or unreadable: the child stands as its own root */ }
    parents.set(id, { at: Date.now(), t });
    return t;
  }

  // Claire's heartbeat sessions (read, act, feedback), found as automation-started threads on Claire's machine whose first
  // prompt names the stage. The tick itself is a script and costs no tokens. Archived sessions are included: they archive
  // themselves when done. Units are Sonnet-equivalent weighted tokens: each call is priced by its model (FACTOR), so a Haiku read counts for a twentieth.
  const STAGES = ["read", "act", "feedback"] as const;
  const stageOf = (f: Facts) => STAGES.find((k) => new RegExp(`heartbeat ${k}`, "i").test(f.turns[0]?.prompt ?? ""));
  let hbCache: { at: number; data: any } | null = null;
  async function heartbeats(): Promise<any> {
    if (hbCache && Date.now() - hbCache.at < 60_000) return hbCache.data;
    const now = Date.now();
    const horizon = now - 30 * 24 * HOUR;
    const dayKey = (ms: number) => new Date(ms).toLocaleDateString("en-CA", { timeZone: "America/Vancouver" });
    type Row = { id: string; at: number; stage: (typeof STAGES)[number]; tok: Tok };
    const rows: Row[] = [];
    for (const archived of [false, true]) {
      for (let offset = 0; offset < 1000; offset += 100) {
        const res: any = await sdk().threads.list({ originPluginId: "automations", archived, includeHidden: true, limit: 100, offset } as any);
        const items: any[] = res.threads ?? res.items ?? res;
        for (const raw of items) {
          if (raw.createdAt < horizon) continue;
          const t = toThread(raw);
          if (!(await machineOf(t)).name.includes("Claire")) continue;
          const f = await factsOf(t);
          const stage = stageOf(f);
          if (!stage) continue;
          // Sonnet-equivalent: each call at its model's price; without a transcript, the thread's model, else Haiku for read and Sonnet for the rest.
          const calls = await callsFor(f.sessions);
          let tok: Tok;
          if (calls.length) tok = calls.reduce((a, c) => add(a, scaleTok(c.tok, FACTOR[kindOf(c.model)])), zero());
          else tok = scaleTok((await totalsOf(t)).tok, FACTOR[f.model ? kindOf(f.model) : stage === "read" ? "haiku" : "sonnet"]);
          rows.push({ id: t.id, at: t.createdAt, stage, tok });
        }
        if (items.length < 100 || items.every((r) => r.createdAt < horizon)) break;
      }
    }
    const days = new Map<string, { day: string; runs: number; tok: Tok; stages: Record<string, { runs: number; weighted: number }> }>();
    for (const r of rows) {
      const k = dayKey(r.at);
      const d = days.get(k) ?? { day: k, runs: 0, tok: zero(), stages: Object.fromEntries(STAGES.map((x) => [x, { runs: 0, weighted: 0 }])) };
      d.runs += 1; d.tok = add(d.tok, r.tok);
      d.stages[r.stage].runs += 1; d.stages[r.stage].weighted += r.tok.weighted;
      days.set(k, d);
    }
    const list = [...days.values()].sort((a, b) => (a.day < b.day ? 1 : -1));
    const sum = (from: number, only?: string) => rows.filter((r) => r.at >= from && (!only || dayKey(r.at) === only)).reduce((a, r) => ({ runs: a.runs + 1, tok: add(a.tok, r.tok) }), { runs: 0, tok: zero() });
    const data = { now, days: list, today: sum(horizon, dayKey(now)), week: sum(now - 7 * 24 * HOUR), month: sum(horizon) };
    hbCache = { at: now, data };
    return data;
  }

  bb.rpc.register(rpcContract, {
    async heartbeats() { return heartbeats(); },
    async overview({ threadId }) {
      const now = Date.now();

      // Recent sessions, grouped by machine: everything touched in the last 7 days, plus archived threads touched inside the
      // longest possible 5h window. Automation threads archive themselves when done, so without those a loop's spend would vanish.
      const list: any = await sdk().threads.list({ limit: 100, includeHidden: true, archived: false } as any);
      const raws: any[] = list.threads ?? list.items ?? list;
      const windowFloor = now - 5 * HOUR;
      try {
        for (let offset = 0; offset < 300; offset += 100) {
          const res: any = await sdk().threads.list({ limit: 100, offset, includeHidden: true, archived: true } as any);
          const items: any[] = res.threads ?? res.items ?? res;
          raws.push(...items.filter((r) => r.updatedAt >= windowFloor));
          if (items.length < 100 || items.every((r) => r.updatedAt < windowFloor)) break;
        }
      } catch { /* the archived list is a bonus: the live threads still show */ }
      const seen = new Set<string>();
      const recent: Thread[] = raws.map(toThread).filter((t: Thread) => !seen.has(t.id) && seen.add(t.id) && now - t.updatedAt < 7 * 24 * HOUR);
      const byId = new Map(recent.map((t) => [t.id, t]));
      const rootOf = async (t: Thread): Promise<Thread> => {
        let c = t;
        for (let i = 0; i < 20 && c.parentThreadId; i++) { const p = await parentOf(c.parentThreadId, byId); if (!p) break; c = p; }
        return c;
      };

      type M = { hostId: string; name: string; rate: any | null; threads: Thread[] };
      const machines = new Map<string, M>();
      for (const t of recent) {
        const m = await machineOf(t);
        const e = machines.get(m.hostId) ?? { hostId: m.hostId, name: m.name, rate: null, threads: [] };
        e.threads.push(t);
        const r = (await factsOf(t)).rate;
        if (r && (!e.rate || r.at > e.rate.at)) e.rate = r;
        machines.set(m.hostId, e);
      }

      const out: any[] = [];
      type Child = { id?: string; name: string; tok: Tok; cost: number; runs: number; byKind: Record<Kind, number> };
      const GROUPS = [{ key: "sessions", name: "Your sessions" }, { key: "heartbeat", name: "Heartbeat" }, { key: "loops", name: "Loops" }] as const;
      type Buckets = Record<(typeof GROUPS)[number]["key"], Map<string, Child>>;
      const pending: { account: string; machine: string; buckets: Buckets; all: Tok; totalCost: number; head: any; row: any }[] = [];
      for (const m of machines.values()) {
        const windows: Window[] = (m.rate?.windows ?? []).map((w: any) => ({ key: String(w.providerKey ?? w.label), label: String(w.label ?? w.providerKey), status: String(w.status), resetsAtMs: w.resetsAtMs ?? null, usedPercent: null }));
        const usage = m.hostId === "unknown" ? null : limitsFor(m.hostId);
        let extra: any = null;
        for (const uw of usage?.windows ?? []) {
          const key = uw.kind === "five-hour" ? "five_hour" : uw.kind === "weekly" ? "seven_day" : null;
          if (uw.cost) extra = { usedUsdCents: uw.cost.usedUsdCents, limitUsdCents: uw.cost.limitUsdCents, usedPercent: uw.usedPercent };
          else if (key) {
            const at = uw.resetsAt ? Date.parse(uw.resetsAt) : null;
            const w = windows.find((x) => x.key === key);
            if (w) { w.usedPercent = uw.usedPercent; if (at) w.resetsAtMs = at; }
            else windows.push({ key, label: String(uw.label), status: "allowed", resetsAtMs: at, usedPercent: uw.usedPercent });
          }
        }
        windows.sort((a, b) => (a.key === "five_hour" ? 0 : 1) - (b.key === "five_hour" ? 0 : 1));

        // The 5-hour window: what each group and child spent since it began, priced against Sonnet, scaled to the plan's used %.
        const five = windows.find((w) => w.key === "five_hour");
        const resetsAtMs = five?.resetsAtMs ?? null;
        const windowStart = resetsAtMs && resetsAtMs > now ? resetsAtMs - 5 * HOUR : now - 5 * HOUR;
        const buckets: Buckets = { sessions: new Map(), heartbeat: new Map(), loops: new Map() };
        let all = zero();
        let totalCost = 0;
        for (const t of m.threads) {
          if (t.updatedAt < windowStart) continue; // untouched since the window began
          const sp = await spendSince(t, windowStart);
          if (!sp) continue;
          let bucket: Map<string, Child>, key: string, name: string, id: string | undefined;
          // A session an automation started (the work brief asking the laptop) counts with that automation's run.
          const root = await rootOf(t);
          const auto = t.originPluginId === "automations" ? t : root.originPluginId === "automations" ? root : null;
          if (!auto) {
            bucket = buckets.sessions; key = root.id; name = root.title; id = root.id;
          } else {
            const stage = stageOf(await factsOf(auto));
            if (stage) { bucket = buckets.heartbeat; key = stage; name = `Heartbeat ${stage}`; }
            else { bucket = buckets.loops; name = automationName(auto.title); key = name.toLowerCase(); }
          }
          const c = bucket.get(key) ?? { id, name, tok: zero(), cost: 0, runs: 0, byKind: { opus: 0, sonnet: 0, haiku: 0, fable: 0 } };
          c.tok = add(c.tok, sp.tok); c.cost += sp.cost; c.runs += t.originPluginId === "automations" || !auto ? 1 : 0; // a helper session is part of its run, not another run
          for (const k of Object.keys(sp.byKind) as Kind[]) c.byKind[k] += sp.byKind[k];
          bucket.set(key, c);
          all = add(all, sp.tok); totalCost += sp.cost;
        }
        pending.push({
          account: String(usage?.accountKey ?? m.hostId), machine: m.name, buckets, all, totalCost,
          head: { key: "five_hour", label: "5h", usedPercent: five?.usedPercent ?? null, resetsAtMs, basis: five?.usedPercent == null ? "spend" : "window", startMs: windowStart },
          row: {
            hostId: m.hostId, name: m.name,
            planLabel: usage?.planLabel ?? null, percentKnown: usage !== null,
            windows, extra,
            overage: m.rate ? { status: m.rate.overageStatus ?? null, reason: m.rate.overageReason ?? null } : null,
            status: m.rate?.status ?? null,
            activeSessions: m.threads.filter((t) => t.status === "active").length,
          },
        });
      }

      // One plan window per Claude account, not per machine: machines on the same login (Personal and Claire share one)
      // spend the same 5h window, so their spend is pooled and scaled together. Children from the account's other machines
      // carry the machine's name, so each machine's tab shows the whole window.
      const byAccount = new Map<string, typeof pending>();
      for (const p of pending) byAccount.set(p.account, [...(byAccount.get(p.account) ?? []), p]);
      for (const p of pending) {
        const mates = byAccount.get(p.account)!;
        const shared = mates.length > 1;
        const totalCost = mates.reduce((a, x) => a + x.totalCost, 0);
        const all = mates.reduce((a, x) => add(a, x.all), zero());
        const scale = totalCost > 0 ? (p.head.usedPercent ?? 100) / totalCost : 0;
        const groups = GROUPS.map((g) => {
          const children = mates.flatMap((x) => [...x.buckets[g.key].values()].map((c) => ({ c, machine: x.machine })))
            .sort((a, b) => b.c.cost - a.c.cost).map(({ c, machine }) => {
              const top = (Object.entries(c.byKind) as [Kind, number][]).sort((a, b) => b[1] - a[1])[0][0];
              const name = shared && machine !== p.machine ? `${machine} · ${c.name}` : c.name;
              return { ...(c.id ? { id: c.id } : {}), name, machine, model: KIND_LABEL[top], runs: c.runs, tok: c.tok, cost: c.cost, share: c.cost * scale };
            });
          return { key: g.key, name: g.name, share: children.reduce((a, c) => a + c.share, 0), children };
        }).filter((g) => g.children.length > 0);
        out.push({ ...p.row, sharedWith: mates.filter((x) => x !== p).map((x) => x.machine), window: { ...p.head, tok: all, totalCost, groups } });
      }
      out.sort((a, b) => b.window.totalCost - a.window.totalCost);

      // The open thread: its turns, and its lead's family.
      let thread: any = null;
      let lead: any = null;
      if (threadId) {
        const fam = await familyOf(threadId);
        const self = fam.byId.get(threadId) ?? toThread(await sdk().threads.get({ threadId }));
        const m = await machineOf(self);
        const { tok, source, calls } = await totalsOf(self);
        const f = await factsOf(self);
        const turns = f.turns.map((tr, i) => {
          const end = f.turns[i + 1]?.at ?? Infinity;
          const mine = calls.filter((c) => c.ts >= tr.at && c.ts < end);
          const t = mine.reduce((a, c) => add(a, c.tok), zero());
          return { id: tr.id, at: tr.at, prompt: tr.prompt, initiator: tr.initiator, tok: t, model: mine.length ? mine[mine.length - 1].model : null };
        });
        const mw = out.find((x) => x.hostId === m.hostId)?.window;
        const start: number = mw?.startMs ?? now - 5 * HOUR;
        const win: number = mw?.tok.weighted ?? 0;
        thread = { id: self.id, title: self.title, machine: m, source, tok, turns: turns.reverse(), windowShare: win ? turns.map((t) => ({ id: t.id, share: t.at + 1 >= start ? t.tok.weighted / win : null })) : [] };

        const rows: any[] = [];
        let ltotal = zero();
        const depth = (t: Thread) => { let d = 0, c = t; while (c.parentThreadId && fam.byId.has(c.parentThreadId) && d < 10) { c = fam.byId.get(c.parentThreadId)!; d++; } return d; };
        for (const t of fam.members) {
          const r = await totalsOf(t);
          ltotal = add(ltotal, r.tok);
          rows.push({ id: t.id, title: t.title, status: t.status, depth: depth(t), role: t.id === fam.root.id ? "lead" : "child", machine: (await machineOf(t)).name, source: r.source, tok: r.tok, current: t.id === threadId });
        }
        rows.sort((a, b) => b.tok.weighted - a.tok.weighted);
        lead = { id: fam.root.id, title: fam.root.title, tok: ltotal, rows };
      }
      return { now, machines: out, thread, lead };
    },
  });
}
