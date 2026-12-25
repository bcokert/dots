// The graph page: every live session on one pan/zoom canvas. A band per group, sessions as boxes with lines to their
// spawner (dashed across groups), a row of step pips on each; tap a session to open its published status graph below
// it, tap a step for its full box. Plain SVG + React, no graph library; the layout is derive.ts (pure, tested).
// Everything from a graph or a thread (titles, why, checks, subagent names) is drawn as React text: no markdown, no
// links, no images, no href from data. The only navigation is to a bb thread by id.
// Data, only while the page is mounted: bb's sidebar threads (status), the tags (shared from the overlay's poll,
// tags.ts), the graphs RPC every 15 s, and the timelines of running sessions every ~4 s (subagents).
import { createElement, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as RKeyboardEvent, type ReactNode } from "react";
import { experimental_useSidebarThreads, useBbNavigate, useRpc, useSdk, useSettings, type ExperimentalBadge } from "@get-bb/plugin-sdk/app";
import { jobsOf } from "./jobs";
import { RT_SHAPES, SHAPES, agentFor, parseNames, subsFromTimeline, type Agent, type Row, type Shape, type Sub } from "./agents";
import {
  GEOM, STEP, bands, groupBoxId, isRunning, needsTier, prioMark, readGraphs, sessionState, spawnerOf, stepLayout,
  type Canvas, type Ctx, type Meta, type PageCheck, type PageGraph, type PageNode, type SessionState, type StepLayout,
} from "./derive";
import { useTags } from "./tags";
import type { rpcContract } from "./server";

const { W, H, IND, STEPS_GAP } = GEOM;
const STATE_LABEL: Record<SessionState, string> = { run: "working", done: "✓ done", red: "▲ needs you now", red2: "needs you later", wait: "idle" };
const STEP_LABEL: Record<SessionState, string> = { run: "working", done: "done", red: "needs you now", red2: "needs you later", wait: "waiting" };
const CHECK_GLYPH: Record<PageCheck["status"], string> = { passed: "✓", failed: "✕", untested: "·", claimed: "~" };
const MIN_K = 0.25, MAX_K = 2.5;
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, Math.max(0, n - 1)) + "…" : s);
const clamp = (k: number) => Math.min(MAX_K, Math.max(MIN_K, k));
const PT = new Intl.DateTimeFormat("en-US", { timeZone: "America/Vancouver", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const when = (ms: number | string) => { const t = typeof ms === "number" ? ms : Date.parse(ms); return Number.isFinite(t) ? PT.format(t) : "unknown"; };

type Thread = ReturnType<typeof experimental_useSidebarThreads>["threads"][number];

/** The nav badge: how many sessions wait on Bdon. Cheap on purpose (bb runs it always): the sidebar threads and the shared tags, no fetching. */
export function useGraphBadge(): ExperimentalBadge | null {
  const { threads } = experimental_useSidebarThreads();
  const tags = useTags();
  let red = 0, later = 0;
  for (const t of threads) {
    if (t.isArchived) continue;
    const n = needsTier(tags.get(t.id));
    if (n === "1") red++; else if (n === "2") later++;
  }
  const count = red + later;
  return count ? { count, tone: red ? "critical" : "warning", label: `${count} need you` } : null;
}

const camel = (k: string) => k.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
const shapeEls = (shapes: readonly Shape[]) => shapes.map(([tag, a], i) => createElement(tag, { key: i, ...Object.fromEntries(Object.entries(a).map(([k, v]) => [camel(k), v === "ink" ? "currentColor" : v])) }));
const ICON_ATTRS = { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round" } as const;
/** The agent's icon cluster (the list's icons, one copy in agents.ts): its icon, the runtime at the top right, a terminal at the bottom right for a Host agent. */
function AgentIcon({ agent, x, y }: { agent: Agent; x?: number; y?: number }) {
  const id = useId();
  return (
    <svg className="ico" x={x} y={y} width={22} height={18} viewBox="0 0 22 18" aria-hidden="true">
      <svg x={0} y={1} width={16} height={16} {...ICON_ATTRS}>{shapeEls(SHAPES[agent.icon] ?? SHAPES.house!)}</svg>
      {agent.rt ? <svg x={14} y={0} width={8} height={8} {...ICON_ATTRS}>{shapeEls(RT_SHAPES[agent.rt]!)}</svg> : null}
      {agent.host ? (
        <svg x={14} y={10} width={8} height={8} viewBox="0 0 24 24">
          <mask id={id}><rect width="24" height="24" fill="white" /><path d="M7 9.5l3.5 2.5L7 14.5M13 15.5h4.5" stroke="black" strokeWidth="3.2" fill="none" /></mask>
          <rect x="1" y="3" width="22" height="18" rx="3.5" fill="currentColor" mask={`url(#${id})`} />
        </svg>
      ) : null}
    </svg>
  );
}

// ---- styles: Clarity tokens first, bb's theme variables as the fallback ----------------------------------------------
const CSS = `
.sg { --c-live: var(--cl-live, var(--primary, #3d8bff)); --c-good: var(--cl-good, var(--success, #1fdc7a)); --c-bad: var(--cl-attention, var(--destructive, #ff2e55)); --c-warn: var(--cl-wobble, var(--warning, #ffbe2e));
  --c-strong: var(--cl-text-strong, var(--foreground, #fff)); --c-text: var(--cl-text, var(--foreground, #ddd)); --c-sub: var(--cl-text-subtle, var(--muted-foreground, #999)); --c-mut: var(--cl-text-muted, var(--muted-foreground, #888));
  --c-line: var(--cl-line, var(--border, #333)); --c-line2: var(--cl-line-2, var(--border, #444)); --c-fill: var(--cl-fill, var(--muted, #222)); --c-fill2: var(--cl-fill-2, var(--muted, #2a2a2a)); --c-fill3: var(--cl-fill-3, var(--muted, #333));
  --c-bg: var(--cl-bg, var(--background, #000)); --c-panel: var(--cl-panel, var(--card, #111)); --c-panel2: var(--cl-panel-2, var(--card, #151515)); --c-on: var(--cl-on-bright, #04121a); --c-info: var(--cl-info, var(--primary, #2bd4ff));
  --c-focus: var(--cl-focus, var(--ring, #2bd4ff)); --c-sel: var(--cl-selected, color-mix(in srgb, var(--primary, #3d8bff) 18%, transparent)); --c-badsurf: var(--cl-attention-surface, #2a0710);
  --c-mono: var(--cl-font-mono, ui-monospace, "SF Mono", Menlo, monospace); --c-disp: var(--cl-font-display, inherit); --c-body: var(--cl-font-body, inherit);
  --r-sm: var(--cl-radius-sm, 2px); --r-lg: var(--cl-radius-lg, 4px);
  container: sg / inline-size; position: relative; display: flex; flex-direction: column; height: 100%; min-height: 360px; min-width: 0; color: var(--c-text); font-family: var(--c-body); font-size: 13px; }
.sg *, .sg *::before, .sg *::after { box-sizing: border-box; }
.sg-tb { display: flex; flex-wrap: wrap; gap: 6px 12px; align-items: center; padding: 8px 12px; border-bottom: 1px solid var(--c-line); }
.sg-seg { display: inline-flex; gap: 2px; }
.sg button { font: inherit; color: inherit; }
.sg-btn { min-height: 28px; min-width: 28px; padding: 0 10px; border: 0; border-radius: var(--r-lg); background: var(--c-fill2); color: var(--c-text); cursor: pointer; font-family: var(--c-disp); font-size: 11px; font-weight: 600; letter-spacing: var(--cl-track-label, .1em); text-transform: uppercase; }
.sg-btn:hover { background: var(--c-fill3); }
.sg-btn[aria-pressed="true"] { background: var(--c-sel); color: var(--c-strong); }
.sg-btn:focus-visible, .sg-ny:focus-visible, .sg-open:focus-visible, .sg-cv:focus-visible { outline: 2px solid var(--c-focus); outline-offset: 2px; }
.sg-ny { max-width: 22ch; min-height: 28px; padding: 0 8px; border: 0; border-radius: var(--r-sm); background: var(--c-fill2); color: var(--c-bad); cursor: pointer; font-family: var(--c-mono); font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sg-ny:hover { background: var(--c-fill3); }
.sg-sp { flex: 1; }
.sg-metrics { display: inline-flex; align-items: center; gap: 6px; font-family: var(--c-mono); font-size: 11px; letter-spacing: var(--cl-track-mono, .04em); color: var(--c-mut); }
.sg-metrics b { color: var(--c-strong); font-weight: 700; }
.sg-fresh { width: 8px; height: 8px; border-radius: var(--r-sm); background: var(--c-good); flex: none; }
.sg-fresh[data-s="late"] { background: var(--c-warn); } .sg-fresh[data-s="bad"] { background: var(--c-bad); }
.sg-main { flex: 1 1 0; min-height: 0; display: flex; flex-direction: column; }
@container sg (min-width: 780px) { .sg-main { flex-direction: row; } .sg-det { width: 360px; max-height: none !important; border-top: 0 !important; border-left: 1px solid var(--c-line); } }
.sg-cv { position: relative; flex: 1 1 0; min-height: 0; min-width: 0; overflow: hidden; touch-action: none; cursor: grab; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none;
  background-color: var(--c-panel); background-image: linear-gradient(var(--cl-grid, rgba(130,180,240,.035)) 1px, transparent 1px), linear-gradient(90deg, var(--cl-grid, rgba(130,180,240,.035)) 1px, transparent 1px); background-size: 24px 24px; }
.sg-cv[data-drag] { cursor: grabbing; }
.sg-cv > svg { display: block; width: 100%; height: 100%; }
.sg-empty { position: absolute; inset: 0; display: grid; place-items: center; color: var(--c-mut); font-family: var(--c-mono); font-size: 12px; pointer-events: none; }
.sg svg text { font-family: var(--c-body); }
.sg-band { fill: var(--c-fill); }
.sg-bl { font-family: var(--c-disp) !important; font-size: 13px; font-weight: 600; letter-spacing: var(--cl-track-label, .1em); text-transform: uppercase; fill: var(--c-strong); cursor: pointer; }
.sg-bs { font-family: var(--c-mono) !important; font-size: 11px; font-weight: 400; letter-spacing: 0; text-transform: none; fill: var(--c-mut); }
.sg-from { font-family: var(--c-mono) !important; font-size: 11px; fill: var(--c-info); cursor: pointer; } .sg-from[data-done] { fill: var(--c-mut); }
.sg [role="button"] { cursor: pointer; outline: none; }
.sg .ring { display: none; fill: none; stroke: var(--c-focus); stroke-width: 2; }
.sg [role="button"]:focus-visible > .ring { display: inline; }
.sg .hit { fill: transparent; }
.sg .who { font-family: var(--c-mono) !important; font-size: 10px; fill: var(--c-sub); }
.sg .tt { font-size: 12px; font-weight: 500; fill: var(--c-strong); }
.sg .stt { font-family: var(--c-mono) !important; font-size: 10px; fill: var(--c-mut); }
.sg .mk-blocking { fill: var(--c-bad); } .sg .mk-urgent { fill: var(--c-warn); } .sg .mk { font-family: var(--c-mono) !important; font-size: 10px; font-weight: 600; }
.sg .sess .sb { fill: var(--c-bg); stroke: var(--c-line2); stroke-width: 1.5; }
.sg .sess.run .sb { stroke: var(--c-live); stroke-width: 2; filter: drop-shadow(0 0 var(--cl-glow-sm, 6px) color-mix(in srgb, var(--c-live) 55%, transparent)); } .sg .sess.run .stt { fill: var(--c-live); }
.sg .sess.done .sb { stroke: var(--c-good); stroke-width: 2; } .sg .sess.done .stt { fill: var(--c-good); }
.sg .sess.red .sb { stroke: var(--c-bad); stroke-width: 2.5; fill: var(--c-badsurf); } .sg .sess.red .stt, .sg .sess.red2 .stt { fill: var(--c-bad); }
.sg .sess.red2 .sb { stroke: var(--c-bad); stroke-width: 2; stroke-dasharray: 5 3; }
.sg .sess.sel .sb { fill: color-mix(in srgb, var(--c-live) 18%, var(--c-bg)); } .sg .sess.sel.red .sb { fill: color-mix(in srgb, var(--c-bad) 28%, var(--c-badsurf)); }
.sg .sess.group .sb { fill: var(--c-fill); }
.sg .ico { color: var(--cl-agent, var(--c-sub)); }
.sg .pip { stroke-width: 1; } .sg .pip.done { fill: var(--c-good); stroke: var(--c-good); } .sg .pip.run { fill: var(--c-live); stroke: var(--c-live); } .sg .pip.red { fill: var(--c-bad); stroke: var(--c-bad); }
.sg .pip.red2 { fill: none; stroke: var(--c-bad); } .sg .pip.wait { fill: none; stroke: var(--c-mut); }
.sg .step .b { stroke-width: 1.5; } .sg .step text { font-size: 11px; font-weight: 500; }
.sg .step.done .b { fill: var(--c-good); stroke: var(--c-good); } .sg .step.done text { fill: var(--c-on); }
.sg .step.run .b { fill: var(--c-live); stroke: var(--c-live); } .sg .step.run text { fill: var(--c-on); }
.sg .step.red .b { fill: var(--c-bad); stroke: var(--c-bad); } .sg .step.red text { fill: var(--c-on); }
.sg .step.red2 .b { fill: var(--c-bg); stroke: var(--c-bad); stroke-dasharray: 4 3; } .sg .step.red2 text { fill: var(--c-bad); }
.sg .step.wait .b { fill: var(--c-bg); stroke: var(--c-line2); } .sg .step.wait text { fill: var(--c-sub); }
.sg .step.sel .b { stroke: var(--c-strong); stroke-width: 2; stroke-dasharray: none; }
.sg .sub .b { fill: var(--c-bg); stroke: var(--c-live); stroke-dasharray: 2 2; } .sg .sub text { font-size: 11px; fill: var(--c-live); }
.sg .edge { fill: none; stroke: var(--c-mut); stroke-width: 1.4; opacity: .7; } .sg .edge.x { stroke-dasharray: 5 4; opacity: .6; } .sg .edge.st { opacity: .5; }
.sg .tog .b { fill: var(--c-bg); stroke: var(--c-mut); } .sg .tog text { font-family: var(--c-mono) !important; font-size: 10px; fill: var(--c-sub); text-anchor: middle; dominant-baseline: central; }
@media (prefers-reduced-motion: no-preference) { .sg .sess.run .sb { animation: sg-pulse 1.8s ease-in-out infinite; } }
@keyframes sg-pulse { 50% { stroke-opacity: .45; } }
.sg-det { flex: none; max-height: 46%; overflow: auto; padding: 12px 16px 16px; border-top: 1px solid var(--c-line); background: linear-gradient(var(--c-panel2), var(--c-panel)); }
.sg-det h3 { margin: 0; font-size: 14px; font-weight: 500; color: var(--c-strong); overflow-wrap: anywhere; }
.sg-dh { display: flex; gap: 8px; align-items: flex-start; }
.sg-dh > div { flex: 1; min-width: 0; }
.sg-chips { display: flex; flex-wrap: wrap; gap: 4px; margin: 6px 0 8px; align-items: center; }
.sg-chip { display: inline-flex; align-items: center; gap: 4px; min-height: 18px; padding: 0 6px; border-radius: var(--r-sm); background: var(--c-fill2); font-family: var(--c-mono); font-size: 10px; letter-spacing: var(--cl-track-mono, .04em); color: var(--c-text); }
.sg-chip svg { width: 22px; height: 18px; color: var(--cl-agent, var(--c-sub)); } .sg-chip[data-s="run"] { color: var(--c-live); } .sg-chip[data-s="done"] { color: var(--c-good); } .sg-chip[data-s="red"], .sg-chip[data-s="red2"] { color: var(--c-bad); } .sg-chip[data-u] { color: var(--c-warn); }
.sg-det dl { margin: 8px 0 0; display: grid; grid-template-columns: max-content 1fr; gap: 8px 12px; }
.sg-det dt { font-family: var(--c-disp); font-size: 10px; font-weight: 600; letter-spacing: var(--cl-track-label, .1em); text-transform: uppercase; color: var(--c-mut); padding-top: 2px; }
.sg-det dd { margin: 0; min-width: 0; overflow-wrap: anywhere; white-space: pre-wrap; color: var(--c-text); }
.sg-det dd.none { color: var(--c-mut); }
.sg-checks { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; white-space: normal; }
.sg-checks li { display: grid; grid-template-columns: 14px 1fr; gap: 6px; }
.sg-cg { font-family: var(--c-mono); font-weight: 700; font-size: 11px; text-align: center; color: var(--c-mut); }
.sg-cg[data-s="passed"] { color: var(--c-good); } .sg-cg[data-s="failed"] { color: var(--c-bad); } .sg-cg[data-s="claimed"] { color: var(--c-warn); }
.sg-cs { font-family: var(--c-mono); font-size: 10px; color: var(--c-mut); } .sg-cn { display: block; color: var(--c-sub); font-size: 12px; }
.sg-open { margin-top: 12px; min-height: 36px; padding: 0 12px; border: 0; border-radius: var(--r-lg); background: var(--c-live); color: var(--c-on); cursor: pointer; font-family: var(--c-disp); font-size: 11px; font-weight: 600; letter-spacing: var(--cl-track-label, .1em); text-transform: uppercase; }
.sg-x { flex: none; }
.sg-hint { color: var(--c-mut); }
`;

type Sel = { id: string; step: string | null } | null;
type Fresh = { at: number; ok: boolean };

/** The graphs RPC every 15 s while mounted. */
function useGraphs() {
  // the client's identity isn't promised stable: keep it in a ref so a new one never restarts the poll
  const client = useRpc<typeof rpcContract>();
  const rpc = useRef(client); rpc.current = client;
  const [graphs, setGraphs] = useState(() => new Map<string, { publishedAt: string; graph: PageGraph }>());
  const [fresh, setFresh] = useState<Fresh>({ at: 0, ok: true });
  useEffect(() => {
    let stopped = false, last = "";
    const load = async () => {
      try {
        const raw = (await rpc.current.call("graphs", null)) as unknown;
        if (stopped) return;
        const s = JSON.stringify(raw);
        if (s !== last) { last = s; setGraphs(readGraphs(raw)); }
        setFresh({ at: Date.now(), ok: true });
      } catch { if (!stopped) setFresh((f) => ({ ...f, ok: false })); }
    };
    void load();
    const timer = window.setInterval(load, 15_000);
    return () => { stopped = true; clearInterval(timer); };
  }, []);
  return { graphs, fresh };
}

/** Subagents of the running sessions, from their timelines every ~4 s, one after another. Stops with the page. */
function useSubagents(running: readonly string[]) {
  const client = useSdk();
  const sdk = useRef(client); sdk.current = client;
  const [subs, setSubs] = useState(() => new Map<string, Sub[]>());
  const key = running.join(" ");
  useEffect(() => {
    let stopped = false, busy = false;
    const ids = key ? key.split(" ") : [];
    const poll = async () => {
      if (busy || stopped) return;
      busy = true;
      try {
        const next = new Map<string, Sub[]>();
        for (const id of ids) {
          if (stopped) return;
          try {
            const tl = (await sdk.current.threads.timeline({ threadId: id, includeNestedRows: "true", segmentLimit: "1" })) as unknown as { rows?: Row[]; activeBackgroundCommands?: Row[] };
            const list = subsFromTimeline(tl.rows ?? [], tl.activeBackgroundCommands ?? []).filter((s) => s.state === "running");
            if (list.length) next.set(id, list);
          } catch { /* next tick */ }
        }
        if (!stopped) setSubs((cur) => (JSON.stringify([...cur]) === JSON.stringify([...next]) ? cur : next));
      } finally { busy = false; }
    };
    if (!ids.length) { setSubs((cur) => (cur.size ? new Map() : cur)); return; }
    void poll();
    const timer = window.setInterval(poll, 4_000);
    return () => { stopped = true; clearInterval(timer); };
  }, [key]);
  return subs;
}

function Freshness({ fresh }: { fresh: Fresh }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 5_000); return () => clearInterval(t); }, []);
  const age = fresh.at ? Math.max(0, Math.round((now - fresh.at) / 1000)) : null;
  const s = !fresh.ok ? "bad" : age !== null && age > 45 ? "late" : "ok";
  const label = !fresh.ok ? "graphs failing" : age === null ? "loading" : `graphs ${age}s ago`;
  return <span className="sg-fresh" data-s={s} role="img" aria-label={label} title={label} />;
}

const groupSummary = (states: SessionState[]) => {
  const n = (s: SessionState) => states.filter((x) => x === s).length;
  const ny = n("red") + n("red2");
  return `${states.length} ${states.length === 1 ? "session" : "sessions"}${n("run") ? ` · ${n("run")} working` : ""}${ny ? ` · ${ny} need you` : ""}${states.length && states.every((s) => s === "done") ? " · done" : ""}`;
};

export function GraphPage() {
  const client = useSdk();
  const sdk = useRef(client); sdk.current = client;
  const nav = useBbNavigate();
  const { values } = useSettings();
  const { threads, projects } = experimental_useSidebarThreads();
  const tags = useTags();
  const { graphs, fresh } = useGraphs();
  const extra = useMemo(() => parseNames(values?.agentNames), [values?.agentNames]);

  const live = useMemo(() => threads.filter((t) => !t.isArchived), [threads]);
  const byId = useMemo(() => new Map(live.map((t) => [t.id, t])), [live]);
  const ids = useMemo(() => live.map((t) => t.id), [live]);
  const running = useMemo(() => live.filter((t) => isRunning(t)).map((t) => t.id).sort(), [live]);
  const subs = useSubagents(running);
  const ctx = useMemo<Ctx>(() => {
    const jobs = jobsOf(live);
    return { thread: (id) => byId.get(id), meta: (id) => tags.get(id), jobMates: (id) => jobs.get(id)?.phases.map((p) => p.id) ?? [] };
  }, [live, byId, tags]);

  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const [foldedGroups, setFoldedGroups] = useState<ReadonlySet<string>>(new Set());
  const [sel, setSel] = useState<Sel>(null);
  const [mode, setMode] = useState<"sessions" | "all">("sessions");
  const toggle = (set: ReadonlySet<string>, id: string) => { const n = new Set(set); if (!n.delete(id)) n.add(id); return n; };

  const stateOf = useCallback((id: string): SessionState => {
    const t = byId.get(id);
    return t ? sessionState(t, tags.get(id), graphs.get(id)?.graph) : "wait";
  }, [byId, tags, graphs]);

  // each opened session's graph, laid out; its running subagents hang off it
  const opened = useMemo(() => {
    const m = new Map<string, StepLayout>();
    for (const id of open) if (byId.has(id)) m.set(id, stepLayout(graphs.get(id)?.graph ?? { nodes: [], edges: [] }, subs.get(id) ?? []));
    return m;
  }, [open, byId, graphs, subs]);
  const canvas = useMemo<Canvas>(() => bands(ids, ctx, {
    folded, foldedGroups,
    block: (id) => {
      const sl = opened.get(id);
      return sl && (sl.nodes.length || sl.subs.length) ? { w: Math.max(W, IND + sl.w), h: H + STEPS_GAP + sl.h } : { w: W, h: H };
    },
  }), [ids, ctx, folded, foldedGroups, opened]);

  // the names of spawners that aren't live (archived or elsewhere), once each, for a band's backlink
  const [gone, setGone] = useState<ReadonlyMap<string, string>>(new Map());
  const wantKey = canvas.bands.map((b) => b.from).filter((f): f is string => !!f && !byId.has(f) && !gone.has(f)).join(" ");
  useEffect(() => {
    if (!wantKey) return;
    let stopped = false;
    for (const id of new Set(wantKey.split(" "))) {
      sdk.current.threads.get({ threadId: id }).then((t) => {
        const r = t as { title?: string | null; titleFallback?: string | null };
        if (!stopped) setGone((g) => new Map(g).set(id, String(r.title || r.titleFallback || "a session").trim()));
      }, () => { if (!stopped) setGone((g) => new Map(g).set(id, "a session")); });
    }
    return () => { stopped = true; };
  }, [wantKey]);

  // ---- the view: pan, zoom, fit ----------------------------------------------------------------------------------------
  const cvRef = useRef<HTMLDivElement>(null);
  const worldRef = useRef<SVGGElement>(null);
  const view = useRef({ x: 24, y: 16, k: 1 });
  const canvasRef = useRef(canvas); canvasRef.current = canvas;
  const apply = () => worldRef.current?.setAttribute("transform", `translate(${view.current.x},${view.current.y}) scale(${view.current.k})`);
  const size = () => { const r = cvRef.current?.getBoundingClientRect(); return { w: r?.width ?? 0, h: r?.height ?? 0 }; };
  const zoomAt = (f: number, cx: number, cy: number) => {
    const v = view.current, k = clamp(v.k * f);
    v.x = cx - (cx - v.x) * (k / v.k); v.y = cy - (cy - v.y) * (k / v.k); v.k = k; apply();
  };
  const zoomMid = (f: number) => { const s = size(); zoomAt(f, s.w / 2, s.h / 2); };
  const fit = () => {
    const s = size(), c = canvasRef.current;
    if (!s.w || !c.w) return;
    // width first, height may scroll; never too small to read (a phone gets the first columns, the rest by panning)
    const kw = (s.w - 32) / c.w, kh = (s.h - 24) / Math.max(c.h, 1), floor = s.w < 600 ? 0.7 : 0.5;
    view.current = { x: 16 + GEOM.PAD, y: 12, k: clamp(Math.min(1, Math.max(Math.min(kw, kh), Math.min(kw, floor)))) };
    apply();
  };
  const centerOn = (id: string) => {
    const b = canvasRef.current.boxes.get(id), s = size();
    if (!b || !s.w) return;
    const v = view.current;
    v.x = s.w / 2 - (b.x + W / 2) * v.k; v.y = s.h / 3 - (b.y + H / 2) * v.k; apply();
  };
  /** Pan the least that brings a world rectangle fully on screen (keyboard focus can land anywhere). */
  const reveal = (x: number, y: number, w: number, h: number) => {
    const s = size(), v = view.current, m = 12;
    const l = x * v.k + v.x, t = y * v.k + v.y, r = l + w * v.k, b = t + h * v.k;
    if (l < m) v.x += m - l; else if (r > s.w - m) v.x -= r - (s.w - m);
    if (t < m) v.y += m - t; else if (b > s.h - m) v.y -= b - (s.h - m);
    apply();
  };
  const [req, setReq] = useState<{ kind: "fit" | "center"; id?: string } | null>(null);
  useLayoutEffect(() => { if (!req) return; if (req.kind === "fit") fit(); else if (req.id) centerOn(req.id); setReq(null); }, [req]); // eslint-disable-line react-hooks/exhaustive-deps
  const fitted = useRef(false);
  const maybeFit = () => { if (!fitted.current && canvasRef.current.boxes.size && size().w) { fitted.current = true; fit(); } };
  useLayoutEffect(maybeFit, [canvas.boxes.size]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { // first fit waits for a real size; the wheel needs a non-passive listener
    const el = cvRef.current;
    if (!el) return;
    const ro = new ResizeObserver(maybeFit);
    ro.observe(el);
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => { ro.disconnect(); el.removeEventListener("wheel", wheel); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // pointers: one pans, two pinch; a drag never fires the tap that ends it
  const pts = useRef(new Map<number, [number, number]>());
  const drag = useRef<{ x: number; y: number; vx: number; vy: number } | null>(null);
  const pinch = useRef<{ d: number; k: number } | null>(null);
  const moved = useRef(false);
  const onDown = (e: React.PointerEvent) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    pts.current.set(e.pointerId, [e.clientX, e.clientY]);
    if (pts.current.size === 1) { moved.current = false; drag.current = { x: e.clientX, y: e.clientY, vx: view.current.x, vy: view.current.y }; }
    else if (pts.current.size === 2) {
      const [a, b] = [...pts.current.values()];
      pinch.current = { d: Math.hypot(a![0] - b![0], a![1] - b![1]) || 1, k: view.current.k };
      moved.current = true;
      for (const id of pts.current.keys()) { try { cvRef.current?.setPointerCapture(id); } catch { /* gone */ } }
    }
  };
  const onMove = (e: React.PointerEvent) => {
    if (!pts.current.has(e.pointerId)) return;
    pts.current.set(e.pointerId, [e.clientX, e.clientY]);
    const el = cvRef.current!;
    if (pts.current.size === 2 && pinch.current) {
      const [a, b] = [...pts.current.values()], r = el.getBoundingClientRect();
      const d = Math.hypot(a![0] - b![0], a![1] - b![1]);
      zoomAt((pinch.current.k * d / pinch.current.d) / view.current.k, (a![0] + b![0]) / 2 - r.left, (a![1] + b![1]) / 2 - r.top);
      return;
    }
    const s = drag.current;
    if (!s || pts.current.size !== 1) return;
    const dx = e.clientX - s.x, dy = e.clientY - s.y;
    if (!moved.current && Math.abs(dx) + Math.abs(dy) > 6) { moved.current = true; el.dataset.drag = ""; try { el.setPointerCapture(e.pointerId); } catch { /* gone */ } }
    if (moved.current) { view.current.x = s.vx + dx; view.current.y = s.vy + dy; apply(); }
  };
  const onUp = (e: React.PointerEvent) => {
    pts.current.delete(e.pointerId);
    if (pts.current.size < 2) pinch.current = null;
    if (pts.current.size === 1) { const [x, y] = [...pts.current.values()][0]!; drag.current = { x, y, vx: view.current.x, vy: view.current.y }; }
    if (!pts.current.size) { drag.current = null; delete cvRef.current!.dataset.drag; setTimeout(() => { moved.current = false; }, 0); }
  };
  const press = (fn: () => void) => ({ onClick: () => { if (!moved.current) fn(); }, onKeyDown: (e: RKeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); fn(); } } });

  // ---- actions ---------------------------------------------------------------------------------------------------------
  const tapSession = (id: string) => {
    if (!open.has(id)) { setOpen(new Set(open).add(id)); setSel({ id, step: null }); }
    else if (sel?.id === id && !sel.step) setOpen(toggle(open, id));
    else setSel({ id, step: null });
  };
  const needYou = canvas.order.filter((id) => { const s = stateOf(id); return s === "red" || s === "red2"; }).sort((a, b) => Number(stateOf(a) === "red2") - Number(stateOf(b) === "red2"));
  const goTo = (id: string) => {
    const k = canvasRef.current.bands.find((b) => b.members.includes(id))?.key;
    // unfold the group and every ancestor on the way, open it, select it, bring it to the middle
    const f = new Set(folded);
    for (let cur: string | null = spawnerOf(id, ctx), n = 0; cur && n < 50; cur = spawnerOf(cur, ctx), n++) f.delete(cur);
    setFolded(f);
    const key = k ?? "";
    if (foldedGroups.has(key)) setFoldedGroups(toggle(foldedGroups, key));
    setOpen(new Set(open).add(id)); setSel({ id, step: null }); setReq({ kind: "center", id });
  };
  const everything = () => { setMode("all"); setOpen(new Set(ids)); setFolded(new Set()); setFoldedGroups(new Set()); setReq({ kind: "fit" }); };
  const sessionsOnly = () => { setMode("sessions"); setOpen(new Set()); setFolded(new Set()); setFoldedGroups(new Set()); setSel(null); setReq({ kind: "fit" }); };
  const close = () => { if (sel) { setOpen((o) => { const n = new Set(o); n.delete(sel.id); return n; }); setSel(null); } };
  const onKey = (e: RKeyboardEvent) => {
    if (e.key === "Escape") { close(); return; }
    if (e.target !== cvRef.current && !(e.target as Element).closest?.(".sg-cv")) return;
    const pan: Record<string, [number, number]> = { ArrowLeft: [40, 0], ArrowRight: [-40, 0], ArrowUp: [0, 40], ArrowDown: [0, -40] };
    const m = pan[e.key];
    if (m) { view.current.x += m[0]; view.current.y += m[1]; apply(); e.preventDefault(); }
    else if (e.key === "+" || e.key === "=") zoomMid(1.2);
    else if (e.key === "-" || e.key === "_") zoomMid(1 / 1.2);
    else if (e.key === "0" || e.key === "f") fit();
  };

  // ---- derived, for drawing ---------------------------------------------------------------------------------------------
  const agentOf = (t: Thread) => agentFor(t.host?.name ?? "", extra);
  const states = new Map(ids.map((id) => [id, stateOf(id)]));
  const count = (s: SessionState[]) => s.filter((x) => x === "red" || x === "red2").length;
  const allStates = [...states.values()];
  const selThread = sel ? byId.get(sel.id) : undefined;
  const selGraph = sel ? graphs.get(sel.id) : undefined;
  const selStep = sel?.step && selGraph ? selGraph.graph.nodes.find((n) => n.id === sel.step) ?? null : null;
  const projectName = (t: Thread) => projects.find((p) => p.id === t.projectId)?.name ?? "";
  const titleOf = (id: string) => byId.get(id)?.displayTitle ?? gone.get(id) ?? "a session";

  const edgePath = (a: { x: number; y: number }, b: { x: number; y: number }, cross: boolean) => {
    if (!cross) { const x1 = a.x + W, y1 = a.y + H / 2, x2 = b.x, y2 = b.y + H / 2, mx = (x1 + x2) / 2; return `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`; }
    const x1 = a.x + W * 0.7, y1 = b.y < a.y ? a.y : a.y + H, x2 = b.x - 6, y2 = b.y + H / 2;
    return `M${x1},${y1} C${x1},${y2} ${x1 - 80},${y2} ${x2},${y2}`;
  };
  const marker = useId();

  const sessionNode = (id: string): ReactNode => {
    const t = byId.get(id), b = canvas.boxes.get(id);
    if (!t || !b) return null;
    const st = states.get(id)!, meta: Meta | undefined = tags.get(id), g = graphs.get(id)?.graph, sl = opened.get(id), subList = subs.get(id) ?? [];
    const agent = agentOf(t), prio = prioMark(meta);
    const steps = g?.nodes ?? [];
    const pitch = Math.min(11, Math.floor(110 / Math.max(steps.length, 1))), pw = Math.max(2, pitch - 3);
    const mark = prio ? (prio === "blocking" ? "■ blocking" : "! urgent") : "";
    const whoMax = 26 - (mark ? mark.length - 3 : 0) - (subList.length ? 5 : 0) - (g?.untrusted ? 3 : 0);
    const who = cut(agent.name || "unknown agent", whoMax) + (subList.length ? `  ·  ▣ ${subList.length}` : "");
    const done = steps.filter((n) => n.state === "done").length;
    const label = `${t.displayTitle}, ${agent.name || "unknown agent"}, ${STATE_LABEL[st].replace(/^[✓▲] /, "")}${steps.length ? `, ${done} of ${steps.length} steps done` : ""}${prio ? `, ${prio}` : ""}${g?.untrusted ? ", read untrusted content" : ""}`;
    const isSel = sel?.id === id && !sel.step;
    const x0 = IND, y0 = H + STEPS_GAP;
    return (
      <g key={id} className={`sess ${st}${isSel ? " sel" : ""}`} transform={`translate(${b.x},${b.y})`}>
        <g role="button" tabIndex={0} aria-label={label} aria-expanded={sl ? true : undefined} {...press(() => tapSession(id))} onFocus={() => reveal(b.x, b.y, W, H)}>
          <title>{`${t.displayTitle}\n${label}`}</title>
          <rect className="ring" x={-4} y={-4} width={W + 8} height={H + 8} rx={6} />
          <rect className="sb" width={W} height={H} rx={4} />
          <AgentIcon agent={agent} x={10} y={3} />
          <text className="who" x={38} y={15}>{who}</text>
          {mark ? <text className={`mk mk-${prio}`} x={W - 10} y={15} textAnchor="end">{mark}</text> : null}
          {g?.untrusted ? (
            <svg x={W - 10 - (mark ? mark.length * 6.2 + 6 : 0) - 11} y={5} width={11} height={11} viewBox="0 0 24 24" fill="none" stroke="var(--c-warn)" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <title>read untrusted content</title><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" />
            </svg>
          ) : null}
          <text className="tt" x={10} y={37}>{cut(t.displayTitle, 29)}</text>
          <text className="stt" x={10} y={53}>{STATE_LABEL[st]}</text>
          {steps.slice(0, 40).map((n, i) => <rect key={n.id} className={`pip ${n.state}`} x={W - 10 - steps.length * pitch + 3 + i * pitch} y={46} width={pw} height={8} rx={2} />)}
        </g>
        {b.kids ? (
          <g className="tog" role="button" tabIndex={0} aria-label={`${b.folded ? "Show" : "Hide"} ${b.kids} child ${b.kids === 1 ? "session" : "sessions"} of ${t.displayTitle}`} aria-expanded={!b.folded}
            transform={`translate(${W},${H / 2})`} {...press(() => setFolded(toggle(folded, id)))} onFocus={() => reveal(b.x + W - 16, b.y + H / 2 - 16, 32, 32)}>
            <rect className="ring" x={-12} y={-12} width={24} height={24} rx={4} />
            <rect className="hit" x={-16} y={-16} width={32} height={32} />
            <rect className="b" x={-9} y={-9} width={18} height={18} rx={2} />
            <text>{b.folded ? `+${b.hidden}` : "−"}</text>
          </g>
        ) : null}
        {sl && (sl.nodes.length || sl.subs.length) ? (
          <g>
            {sl.nodes.map((n) => {
              const node = g!.nodes.find((x) => x.id === n.id)!;
              const sx = x0 + n.x, sy = y0 + n.y, picked = sel?.id === id && sel.step === n.id;
              const l = `${node.title}, ${STEP_LABEL[node.state]}${node.doer ? `, ${node.doer}` : ""}`;
              return (
                <g key={n.id} className={`step ${node.state}${picked ? " sel" : ""}`} transform={`translate(${sx},${sy})`} role="button" tabIndex={0} aria-label={l} aria-pressed={picked}
                  {...press(() => setSel({ id, step: n.id }))} onFocus={() => reveal(b.x + sx, b.y + sy, STEP.W, STEP.H)}>
                  <title>{`${node.title}\n${STEP_LABEL[node.state]}`}</title>
                  <rect className="ring" x={-4} y={-4} width={STEP.W + 8} height={STEP.H + 8} rx={4} />
                  <rect className="hit" x={-5} y={-5} width={STEP.W + 10} height={STEP.H + 10} />
                  <rect className="b" width={STEP.W} height={STEP.H} rx={2} />
                  <text x={8} y={20}>{cut(node.title, 18)}</text>
                </g>
              );
            })}
            {sl.subs.map((s) => {
              const sub = subList.find((x) => x.id === s.id);
              return (
                <g key={s.id} className="sub" transform={`translate(${x0 + s.x},${y0 + s.y})`}>
                  <title>{`Subagent working for this session: ${sub?.name ?? ""}${sub?.model ? ` (${sub.model})` : ""}`}</title>
                  <rect className="b" width={STEP.W} height={STEP.H} rx={2} /><text x={8} y={20}>{`▣ ${cut(sub?.name ?? "subagent", 16)}`}</text>
                  
                </g>
              );
            })}
          </g>
        ) : null}
      </g>
    );
  };

  const stepEdges: ReactNode[] = [];
  for (const [id, sl] of opened) {
    const b = canvas.boxes.get(id), g = graphs.get(id)?.graph;
    if (!b || !g) continue;
    const ox = b.x + IND, oy = b.y + H + STEPS_GAP, at = new Map(sl.nodes.map((n) => [n.id, n]));
    const trunkY = sl.roots.length ? Math.max(...sl.roots.map((r) => oy + at.get(r)!.y + STEP.H / 2)) : oy;
    stepEdges.push(<path key={`${id}:trunk`} className="edge st" d={`M${b.x + 18},${b.y + H} V${trunkY}`} />);
    for (const r of sl.roots) { const n = at.get(r)!; stepEdges.push(<path key={`${id}:r:${r}`} className="edge st" d={`M${b.x + 18},${oy + n.y + STEP.H / 2} H${ox + n.x}`} markerEnd={`url(#${marker})`} />); }
    for (const e of sl.edges) {
      const a = at.get(e.from)!, c = at.get(e.to)!;
      const x1 = ox + a.x + STEP.W, y1 = oy + a.y + STEP.H / 2, x2 = ox + c.x, y2 = oy + c.y + STEP.H / 2, mx = (x1 + x2) / 2;
      stepEdges.push(<path key={`${id}:${e.from}>${e.to}`} className="edge st" d={`M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`} markerEnd={`url(#${marker})`} />);
    }
    for (const s of sl.subs) {
      const from = s.at ? at.get(s.at) : null;
      stepEdges.push(<path key={`${id}:sub:${s.id}`} className="edge st" d={from ? `M${ox + from.x + STEP.W / 2},${oy + from.y + STEP.H} V${oy + s.y}` : `M${b.x + 18},${b.y + H} V${oy + s.y + STEP.H / 2} H${ox + s.x}`} />);
    }
  }

  const empty = canvas.boxes.size === 0;
  return (
    <div className="sg" onKeyDown={onKey}>
      <style>{CSS}</style>
      <div className="sg-tb">
        <span className="sg-seg" role="group" aria-label="Show">
          <button type="button" className="sg-btn" aria-pressed={mode === "sessions"} onClick={sessionsOnly}>Sessions</button>
          <button type="button" className="sg-btn" aria-pressed={mode === "all"} onClick={everything}>Everything</button>
        </span>
        <span className="sg-seg" role="group" aria-label="Zoom">
          <button type="button" className="sg-btn" aria-label="Zoom out" onClick={() => zoomMid(0.8)}>−</button>
          <button type="button" className="sg-btn" onClick={fit}>Fit</button>
          <button type="button" className="sg-btn" aria-label="Zoom in" onClick={() => zoomMid(1.25)}>+</button>
        </span>
        {needYou.map((id) => (
          <button key={id} type="button" className="sg-ny" title={`${byId.get(id)?.displayTitle ?? ""}: ${stateOf(id) === "red" ? "needs you now" : "needs you later"}`} onClick={() => goTo(id)}>
            {stateOf(id) === "red" ? "▲ " : "△ "}{byId.get(id)?.displayTitle}
          </button>
        ))}
        <span className="sg-sp" />
        <span className="sg-metrics" role="status">
          <span><b>{count(allStates)}</b> need you · <b>{allStates.filter((s) => s === "run").length}</b> working · <b>{allStates.filter((s) => s === "done").length}/{allStates.length}</b> done</span>
          <Freshness fresh={fresh} />
        </span>
      </div>
      <div className="sg-main">
        <div className="sg-cv" ref={cvRef} tabIndex={0} role="group" aria-label="Session graph. Arrow keys pan, plus and minus zoom, 0 fits, Tab moves through sessions and steps, Escape closes."
          onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onScroll={(e) => { e.currentTarget.scrollTop = 0; e.currentTarget.scrollLeft = 0; }}>
          <svg role="presentation">
            <defs><marker id={marker} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="var(--c-mut)" opacity=".7" /></marker></defs>
            <g ref={worldRef}>
              {canvas.bands.map((b) => <rect key={`bg:${b.key}`} className="sg-band" x={b.x} y={b.y} width={b.w} height={b.h} rx={4} opacity={0.6} />)}
              {canvas.edges.map((e) => { const a = canvas.boxes.get(e.from), c = canvas.boxes.get(e.to); return a && c ? <path key={`${e.from}>${e.to}`} className={`edge${e.cross ? " x" : ""}`} d={edgePath(a, c, e.cross)} /> : null; })}
              {stepEdges}
              {canvas.bands.map((b) => {
                const bandStates = b.members.map((id) => states.get(id)!);
                const fromLive = b.from ? byId.has(b.from) : false;
                const fromTitle = b.from ? titleOf(b.from) : "";
                const room = Math.max(0, b.w - 32 - (b.name.length + 2) * 9 - (b.from ? Math.min(fromTitle.length, 22) * 6.6 + 24 : 0));
                const summary = cut(groupSummary(bandStates), Math.floor(room / 6.4));
                const gb = canvas.boxes.get(groupBoxId(b.key));
                const gs: SessionState = bandStates.some((s) => s === "red") ? "red" : bandStates.some((s) => s === "red2") ? "red2" : bandStates.some((s) => s === "run") ? "run" : bandStates.length && bandStates.every((s) => s === "done") ? "done" : "wait";
                return (
                  <g key={`band:${b.key}`}>
                    <g role="button" tabIndex={0} aria-expanded={!b.folded} aria-label={`${b.name}, ${groupSummary(bandStates)}. ${b.folded ? "Unfold" : "Fold"} group`} {...press(() => setFoldedGroups(toggle(foldedGroups, b.key)))} onFocus={() => reveal(b.x, b.y, 280, 30)}>
                      <rect className="ring" x={b.x + 2} y={b.y + 3} width={Math.min(b.w - 4, (b.name.length + 2) * 9 + 8)} height={24} rx={4} />
                      <text className="sg-bl" x={0} y={b.y + 20}>{`${b.folded ? "▸" : "▾"} ${b.name}`}{summary ? <tspan className="sg-bs" dx={10}>{summary}</tspan> : null}</text>
                    </g>
                    {b.from ? (
                      <g role="button" tabIndex={0} aria-label={`Group spawned by ${fromTitle}${fromLive ? "" : " (archived)"}`} {...press(() => { if (fromLive) goTo(b.from!); })}>
                        <rect className="ring" x={b.x + b.w - 12 - Math.min(fromTitle.length, 22) * 6.6 - 20} y={b.y + 5} width={Math.min(fromTitle.length, 22) * 6.6 + 24} height={20} rx={4} />
                        <text className="sg-from" x={b.x + b.w - 12} y={b.y + 20} textAnchor="end" {...(fromLive ? {} : { "data-done": "" })}>{`${fromLive ? "↖" : "✓"} ${cut(fromTitle, 22)}`}<title>{`Spawned by ${fromTitle}${fromLive ? "" : " (archived)"}`}</title></text>
                      </g>
                    ) : null}
                    {gb ? (
                      <g className={`sess group ${gs}`} transform={`translate(${gb.x},${gb.y})`} role="button" tabIndex={0} aria-label={`Folded group ${b.name}, ${groupSummary(bandStates)}. Unfold`} {...press(() => setFoldedGroups(toggle(foldedGroups, b.key)))} onFocus={() => reveal(gb.x, gb.y, W, H)}>
                        <rect className="ring" x={-4} y={-4} width={W + 8} height={H + 8} rx={6} />
                        <rect className="sb" width={W} height={H} rx={4} />
                        <text className="who" x={10} y={16}>folded group</text>
                        <text className="tt" x={10} y={37}>{cut(b.name, 28)}</text>
                        <text className="stt" x={10} y={53}>{cut(groupSummary(bandStates), 34)}</text>
                      </g>
                    ) : null}
                    {b.ids.map(sessionNode)}
                  </g>
                );
              })}
            </g>
          </svg>
          {empty ? <div className="sg-empty">Nothing yet</div> : null}
        </div>
        {selThread ? (
          <aside className="sg-det" aria-label="Details" aria-live="polite">
            <Detail thread={selThread} agent={agentOf(selThread)} state={states.get(selThread.id) ?? "wait"} meta={tags.get(selThread.id)} graph={selGraph} step={selStep} project={projectName(selThread)}
              group={canvas.bands.find((b) => b.ids.includes(selThread.id))?.name ?? ""} spawner={(() => { const s = spawnerOf(selThread.id, ctx); return s ? titleOf(s) : ""; })()}
              hasThread={(id) => byId.has(id)} onOpen={(id) => nav.toThread(id)} onClose={() => setSel(null)} />
          </aside>
        ) : null}
      </div>
    </div>
  );
}

function Checks({ list }: { list: PageCheck[] }) {
  if (!list.length) return <dd className="none">Nothing yet</dd>;
  return (
    <dd>
      <ul className="sg-checks">
        {list.map((c, i) => (
          <li key={i}>
            <span className="sg-cg" data-s={c.status} aria-hidden="true">{CHECK_GLYPH[c.status]}</span>
            <span>{c.name}{" "}<span className="sg-cs">{c.status}</span>{c.note ? <span className="sg-cn">{c.note}</span> : null}</span>
          </li>
        ))}
      </ul>
    </dd>
  );
}

function Detail(p: {
  thread: Thread; agent: Agent; state: SessionState; meta: Meta | undefined; graph: { publishedAt: string; graph: PageGraph } | undefined; step: PageNode | null;
  project: string; group: string; spawner: string; hasThread: (id: string) => boolean; onOpen: (id: string) => void; onClose: () => void;
}) {
  const { thread, agent, state, meta, graph, step } = p;
  const text = (s: string, none = "Nothing yet") => (s.trim() ? <dd>{s}</dd> : <dd className="none">{none}</dd>);
  const prio = prioMark(meta);
  const head = (
    <div className="sg-dh">
      <div>
        <h3>{step ? step.title : thread.displayTitle}</h3>
        <div className="sg-chips">
          {step ? (
            <>
              <span className="sg-chip" data-s={step.state}>{STEP_LABEL[step.state]}</span>
              {step.doer ? <span className="sg-chip">{step.doer}</span> : null}
              <span className="sg-chip">{thread.displayTitle}</span>
            </>
          ) : (
            <>
              <span className="sg-chip" data-s={state}>{STATE_LABEL[state]}</span>
              <span className="sg-chip"><AgentIcon agent={agent} />{agent.name || "unknown agent"}</span>
              {prio ? <span className="sg-chip" data-s={prio === "blocking" ? "red" : undefined} data-u={prio === "urgent" ? "" : undefined}>{prio}</span> : null}
              {graph?.graph.untrusted ? <span className="sg-chip" data-u="">read untrusted content</span> : null}
            </>
          )}
        </div>
      </div>
      <button type="button" className="sg-btn sg-x" aria-label="Close details" onClick={p.onClose}>×</button>
    </div>
  );
  if (step) {
    return (
      <>
        {head}
        <dl>
          <dt>Why it exists</dt>{text(step.why)}
          <dt>So far</dt>{text(step.sofar)}
          <dt>Needs from you</dt>{text(step.needs, "Nothing")}
          <dt>Verified by</dt><Checks list={step.checks} />
        </dl>
        {step.thread && step.thread !== thread.id && p.hasThread(step.thread) ? <button type="button" className="sg-open" onClick={() => p.onOpen(step.thread!)}>Open its session</button> : null}
      </>
    );
  }
  return (
    <>
      {head}
      <dl>
        {graph ? (
          <>
            {graph.graph.title ? (<><dt>Graph</dt><dd>{graph.graph.title}</dd></>) : null}
            <dt>Goal</dt>{text(graph.graph.goal)}
            <dt>Done when</dt><Checks list={graph.graph.doneWhen} />
          </>
        ) : null}
        {meta?.priority === "needs-bdon" || prio ? (<><dt>Needs from you</dt>{text(meta?.reason ?? "", "No reason given")}</>) : null}
        <dt>Started</dt><dd>{when(thread.createdAt)}</dd>
        {p.project ? (<><dt>Project</dt><dd>{p.project}</dd></>) : null}
        {p.group ? (<><dt>Group</dt><dd>{p.group}</dd></>) : null}
        {p.spawner ? (<><dt>Spawned by</dt><dd>{p.spawner}</dd></>) : null}
        <dt>Kind</dt><dd>{agent.host ? "Host agent" : "pod"}{agent.rt ? `, ${agent.rt === "muse" ? "Muse" : "Claude"}` : ""}</dd>
        {graph ? (<><dt>Published</dt><dd>{when(graph.publishedAt)}</dd></>) : null}
      </dl>
      {!graph ? <p className="sg-hint">Hasn't published a status graph. bb's facts only.</p> : null}
      <button type="button" className="sg-open" onClick={() => p.onOpen(thread.id)}>Open session</button>
    </>
  );
}
