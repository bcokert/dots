// usage bb-plugin frontend: three views of one data feed (server.ts `overview`).
//  - a side-panel tab "Usage": this machine's plan windows, this session's turns, this lead's family
//  - a composer chip: the 5-hour window and the last turn, one glance, click for the tab
//  - a sidebar card: every machine's 5-hour window, as one bar split by who spent it
// Numbers are per machine: each machine has its own Claude login, so there is no one global figure.
import React, { useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { definePluginApp, experimental_Icon as Icon, experimental_useAppPanel as useAppPanel, useComposer, useRpc } from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "./server";
import { layoutWindow } from "./layout";

type Tok = { input: number; output: number; cacheRead: number; cacheWrite: number; weighted: number; calls: number };
type Win = { key: string; label: string; status: string; resetsAtMs: number | null; usedPercent: number | null };
type WinChild = { id?: string; name: string; model: string; runs: number; tok: Tok; cost: number; share: number };
type WinGroup = { key: string; name: string; share: number; children: WinChild[] };
/** The 5-hour window split by who spent it. share is a % of the window (basis "window"), or of the spend when the plan's used % isn't known (basis "spend"). */
type WinSplit = { key: string; label: string; usedPercent: number | null; resetsAtMs: number | null; basis: "window" | "spend"; startMs: number; tok: Tok; totalCost: number; groups: WinGroup[] };
type Machine = {
  hostId: string; name: string; planLabel: string | null; windows: Win[]; status: string | null; activeSessions: number;
  sharedWith?: string[]; // other machines on the same Claude login: one shared window
  extra: { usedUsdCents: number; limitUsdCents: number; usedPercent: number } | null;
  overage: { status: string | null; reason: string | null } | null;
  window: WinSplit;
};
type Turn = { id: string; at: number; prompt: string; initiator: string; tok: Tok; model: string | null };
type Overview = {
  now: number; machines: Machine[]; limitsOk: boolean;
  thread: { id: string; title: string; machine: { hostId: string; name: string }; source: string; tok: Tok; turns: Turn[]; windowShare: { id: string; share: number | null }[] } | null;
  lead: { id: string; title: string; tok: Tok; rows: { id: string; title: string; status: string; depth: number; role: string; machine: string; source: string; tok: Tok; current: boolean }[] } | null;
};

// --- One shared feed, so the tab, chip and card don't each poll. ---
const feeds = new Map<string | null, { data: Overview | null; error: string | null; subs: Set<() => void>; timer: number | null; busy: boolean }>();
function useOverview(threadId: string | null): { data: Overview | null; error: string | null } {
  const rpc = useRpc<typeof rpcContract>();
  const [, bump] = useState(0);
  useEffect(() => {
    let feed = feeds.get(threadId);
    if (!feed) { feed = { data: null, error: null, subs: new Set(), timer: null, busy: false }; feeds.set(threadId, feed); }
    const f = feed;
    const sub = () => bump((n) => n + 1);
    f.subs.add(sub);
    const load = async () => {
      if (f.busy || document.visibilityState === "hidden") return;
      f.busy = true;
      try { f.data = (await rpc.call("overview", { threadId })) as Overview; f.error = null; }
      catch (e) { f.error = (e as Error).message; }
      f.busy = false;
      f.subs.forEach((s) => s());
    };
    if (f.timer === null) { void load(); f.timer = window.setInterval(load, 20_000); }
    else sub();
    return () => {
      f.subs.delete(sub);
      if (f.subs.size === 0 && f.timer !== null) { clearInterval(f.timer); f.timer = null; }
    };
  }, [threadId, rpc]);
  const f = feeds.get(threadId);
  return { data: f?.data ?? null, error: f?.error ?? null };
}

// --- Formatting ---
const compact = (n: number) => n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}k` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(Math.round(n));
const clock = (ms: number) => new Date(Math.round(ms / 60_000) * 60_000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const weekday = (ms: number) => new Date(ms).toLocaleDateString([], { weekday: "short" });
/** A share as a number: whole from 10, one decimal from 1, "<0.1" below. */
const fmtPct = (v: number) => (v >= 10 ? String(Math.round(v)) : v >= 0.05 ? v.toFixed(1).replace(/\.0$/, v >= 1 ? "" : ".0") : v > 0 ? "<0.1" : "0");

/** A plan window that's fine isn't "done", so it's a neutral meter (info). From 70% or status "warning" it's at risk (wobble); from 90% or "blocked" it's slipping (attention). Each falls back to a bb variable under another theme. */
const INFO = "var(--cl-info, var(--primary))";
const WOBBLE = "var(--cl-wobble, var(--warning, var(--primary)))";
const ATTENTION = "var(--cl-attention, var(--destructive))";
const tone = (p: number | null | undefined, status?: string | null) =>
  status === "blocked" || (p ?? 0) >= 90 ? ATTENTION : status === "warning" || (p ?? 0) >= 70 ? WOBBLE : INFO;
const SQ = { borderRadius: "var(--cl-radius-sm, 2px)" } as const; // bars, dots, swatches, chips
const PANEL = { borderRadius: "var(--cl-radius-lg, 4px)" } as const; // boxes and buttons
const MONO = { fontFamily: "var(--cl-font-mono, ui-monospace, monospace)", fontVariantNumeric: "tabular-nums" } as const; // numbers
const FG = "var(--cl-text-strong, var(--foreground))";
const ON_BRIGHT = "var(--cl-on-bright, #06170c)";
/** Who spent it: a group is an identity, so an accent (no meaning), not a status colour. */
const GROUP_COLOR: Record<string, string> = {
  sessions: "var(--cl-accent-blue, var(--chart-1, var(--primary)))",
  loops: "var(--cl-accent-teal, var(--chart-2, var(--primary)))",
  heartbeat: "var(--cl-accent-gold, var(--chart-4, var(--primary)))",
};
const groupColor = (key: string) => GROUP_COLOR[key] ?? "var(--cl-accent-slate, var(--muted-foreground))";

// --- Bits ---
/** Splits a token total into what it costs: fresh input (+cache writes), output, cache reads. Segments are weighted, so they show where the spend went. */
const KINDS = [
  // Three of the goal accents that carry no meaning, so the split never reads as good or bad.
  { key: "in", label: "input", color: "var(--cl-accent-blue, var(--primary))" },
  { key: "out", label: "output", color: "var(--cl-accent-violet, var(--chart-4, var(--primary)))" },
  { key: "cache", label: "cache", color: "var(--cl-accent-slate, var(--muted-foreground))" },
] as const;
function parts(t: Tok) { return [t.input + 1.25 * t.cacheWrite, 5 * t.output, 0.1 * t.cacheRead]; }
function StackBar({ t, scale, h = "h-2" }: { t: Tok; scale: number; h?: string }) {
  const p = parts(t);
  const total = p[0] + p[1] + p[2] || 1;
  const width = Math.max(1.5, Math.min(100, (t.weighted / scale) * 100));
  return (
    <div className={`${h} w-full overflow-hidden bg-muted`} style={SQ}>
      <div className="flex h-full overflow-hidden" style={{ ...SQ, width: `${width}%` }}>
        {p.map((v, i) => <div key={i} style={{ background: KINDS[i].color, width: `${(v / total) * 100}%` }} />)}
      </div>
    </div>
  );
}
function Legend() {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
      {KINDS.map((k) => <span key={k.key} className="flex items-center gap-1"><span className="size-2" style={{ ...SQ, background: k.color }} />{k.label}</span>)}
    </div>
  );
}

const segKey = (g: WinGroup, c: WinChild) => `${g.key}/${c.id ?? c.name}`;
const segStyle = (offset: number, width: number, color: string, on = false): React.CSSProperties => ({
  position: "absolute", top: 0, bottom: 0, left: `${offset}%`, width: `max(0.4%, calc(${width}% - 1px))`, background: color, ...SQ,
  ...(on ? { boxShadow: `inset 0 0 0 2px ${FG}, 0 0 var(--cl-glow, 10px) ${color}`, zIndex: 1 } : {}),
});

/** The 5-hour window as one 0-100% bar: every group and child is a segment at its offset, coloured by group. Click or Left/Right picks one; the strip under it says what it is. */
function WindowBar({ m, now, compactMode }: { m: Machine; now: number; compactMode: boolean }) {
  const w = m.window;
  const five = m.windows.find((x) => x.key === "five_hour");
  const groups = w.groups;
  const L = useMemo(() => layoutWindow(groups), [groups]);
  const keys = L.segs.map((s) => segKey(groups[s.gi], groups[s.gi].children[s.ci]));
  const [picked, setPicked] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const n = L.segs.length;
  const biggest = L.segs.reduce((best, s, i) => (s.width > (L.segs[best]?.width ?? -1) ? i : best), 0);
  const at = picked !== null && keys.includes(picked) ? keys.indexOf(picked) : biggest;
  const step = (d: number) => { if (n > 1) setPicked(keys[(at + d + n) % n]); };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key === "ArrowLeft") { e.preventDefault(); step(-1); }
    else if (e.key === "ArrowRight") { e.preventDefault(); step(1); }
  };
  const seg = n ? L.segs[at] : null;
  const g = seg ? groups[seg.gi] : null;
  const c = seg && g ? g.children[seg.ci] : null;
  const spend = w.basis === "spend";
  const of = spend ? "of spend" : "of the window";
  const status = five?.status === "blocked" ? "limit reached" : five?.status === "warning" ? "near limit" : null;
  const wk = m.windows.find((x) => x.key === "seven_day");
  const sub = [m.planLabel, m.activeSessions > 0 ? `${m.activeSessions} running` : null].filter(Boolean).join(" · ");
  return (
    <div className="flex flex-col gap-2 outline-none focus-visible:ring-1 focus-visible:ring-ring" style={PANEL} tabIndex={0} onKeyDown={onKey}>
      <div className="flex items-end justify-between gap-3">
        <div className="flex min-w-0 items-baseline gap-2" title={sub || undefined}>
          <span className="flex-none text-xs font-semibold uppercase tracking-wide text-muted-foreground">5h</span>
          <span className="min-w-0 truncate text-sm" title={m.sharedWith?.length ? "one Claude login, one window" : undefined}>{[m.name, ...(m.sharedWith ?? [])].join(" + ")}</span>
        </div>
        <div className="flex flex-none items-baseline gap-2">
          {spend
            ? <span className="text-xs text-muted-foreground" style={status ? { color: tone(null, five?.status) } : undefined}>{status ? `${status} · ` : ""}% of spend</span>
            : <span className="text-2xl font-semibold leading-none" style={{ ...MONO, color: tone(w.usedPercent, five?.status) }}>{Math.round(w.usedPercent ?? 0)}<span className="text-base">%</span></span>}
          {w.resetsAtMs ? <span className="text-[11px] text-muted-foreground" style={MONO} title={`window began ${clock(w.startMs)}`}>resets {clock(w.resetsAtMs)}</span> : null}
        </div>
      </div>

      <div className="relative h-[18px] w-full bg-muted" style={SQ}>
        {L.segs.map((s, i) => {
          const gg = groups[s.gi], cc = gg.children[s.ci];
          return <button key={keys[i]} type="button" className="outline-none" style={segStyle(s.offset, s.width, groupColor(gg.key), i === at)} title={`${cc.name} · ${fmtPct(cc.share)}%`} aria-label={`${gg.name}: ${cc.name}, ${fmtPct(cc.share)}% ${of}`} aria-pressed={i === at} onClick={() => setPicked(keys[i])} />;
        })}
      </div>
      <div className="flex justify-between text-[10px] text-muted-foreground" style={MONO} aria-hidden>
        {[0, 25, 50, 75, 100].map((v) => <span key={v}>{v}%</span>)}
      </div>

      {g && c && seg ? (
        <div className="flex items-center gap-2 bg-muted/50 px-1.5 py-1.5" style={PANEL}>
          <button type="button" className="flex size-7 flex-none items-center justify-center text-base text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30" style={PANEL} disabled={n < 2} onClick={() => step(-1)} aria-label="Previous">‹</button>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="flex min-w-0 items-center gap-2">
              <span className="flex-none px-1.5 py-px text-[10px] font-semibold uppercase" style={{ ...SQ, background: groupColor(g.key), color: ON_BRIGHT }}>{g.name}</span>
              <span className="min-w-0 truncate text-xs font-medium" title={c.name}>{c.name}</span>
            </div>
            <span className="truncate text-[11px] text-muted-foreground" style={MONO} title={`${compact(c.tok.weighted)} weighted tokens, ${compact(c.cost)} Sonnet-equivalent`}>
              {fmtPct(c.share)}% {of} · {fmtPct(seg.offset)}–{fmtPct(seg.offset + seg.width)}% · {c.model} · {c.runs}× · {compact(c.tok.weighted)} tok · {at + 1}/{n}
            </span>
          </div>
          <button type="button" className="flex size-7 flex-none items-center justify-center text-base text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30" style={PANEL} disabled={n < 2} onClick={() => step(1)} aria-label="Next">›</button>
        </div>
      ) : null}

      {wk ? (
        <div className="flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground" style={MONO}>
          <span>7d</span>
          {wk.usedPercent !== null ? <span style={{ color: tone(wk.usedPercent, wk.status) }}>{Math.round(wk.usedPercent)}%</span> : <span style={{ color: tone(null, wk.status) }}>{wk.status === "blocked" ? "limit reached" : wk.status === "warning" ? "near limit" : "ok"}</span>}
          {wk.resetsAtMs ? <span>· resets {weekday(wk.resetsAtMs)} {clock(wk.resetsAtMs)}</span> : null}
        </div>
      ) : null}

      {!compactMode && n ? (
        <div className="flex flex-col gap-1.5">
          <button type="button" className="flex w-fit items-center gap-1 px-1 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground hover:bg-muted hover:text-foreground" style={PANEL} aria-expanded={open} onClick={() => setOpen(!open)}>
            <span className="inline-block w-3">{open ? "▾" : "▸"}</span>Breakdown
          </button>
          {open ? (
            <div className="flex flex-col gap-2">
              {groups.map((gg, gi) => (
                <div key={gg.key} className="flex flex-col gap-1.5">
                  <BreakRow name={gg.name} share={gg.share} offset={L.groups[gi].offset} width={L.groups[gi].width} color={groupColor(gg.key)} head onPick={() => setPicked(segKey(gg, gg.children[0]))} />
                  {gg.children.map((cc, ci) => {
                    const k = segKey(gg, cc);
                    const s = L.segs.find((x) => x.gi === gi && x.ci === ci)!;
                    return <BreakRow key={k} name={cc.name} share={cc.share} offset={s.offset} width={s.width} color={groupColor(gg.key)} dim={keys[at] !== k} on={keys[at] === k} onPick={() => setPicked(k)} />;
                  })}
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** One breakdown row: the name and share, then a thin track on the same 0-100 scale as the main bar with this row's segment on it. */
function BreakRow({ name, share, offset, width, color, head, dim, on, onPick }: { name: string; share: number; offset: number; width: number; color: string; head?: boolean; dim?: boolean; on?: boolean; onPick: () => void }) {
  return (
    <button type="button" className={`flex flex-col gap-1 text-left outline-none hover:bg-muted/40 ${head ? "" : "pl-3"} ${dim ? "opacity-50" : ""}`} style={PANEL} onClick={onPick} aria-pressed={on}>
      <span className="flex items-baseline gap-2">
        {head ? <span className="size-2 flex-none self-center" style={{ ...SQ, background: color }} /> : null}
        <span className={`min-w-0 flex-1 truncate text-xs ${head ? "font-semibold" : ""}`} title={name}>{name}</span>
        <span className="flex-none text-[11px] text-muted-foreground" style={MONO}>{fmtPct(share)}%</span>
      </span>
      <span className="relative block h-1.5 w-full bg-muted" style={SQ}>
        <span style={{ ...segStyle(offset, width, color), ...(on ? { boxShadow: `0 0 var(--cl-glow-sm, 6px) ${color}` } : {}) }} />
      </span>
    </button>
  );
}

function SectionHead({ title, value, sub }: { title: string; value?: string; sub?: string }) {
  return (
    <div className="flex flex-col gap-0.5 border-b border-border/70 pb-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{title}</h2>
        {sub ? <span className="text-[11px] text-muted-foreground">{sub}</span> : null}
      </div>
      {value ? <div className="text-2xl font-semibold leading-tight" style={MONO}>{value}</div> : null}
    </div>
  );
}

function TokLine({ t }: { t: Tok }) {
  const vals = [t.input + t.cacheWrite, t.output, t.cacheRead];
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground" style={MONO}>
      {KINDS.map((k, i) => <span key={k.key} className="flex items-center gap-1"><span className="size-1.5" style={{ ...SQ, background: k.color }} />{compact(vals[i])}</span>)}
    </span>
  );
}

/** Machines on one Claude login share a window: draw it once, under the first of them. */
function onePerLogin(ms: Machine[]): Machine[] {
  const drawn = new Set<string>();
  return ms.filter((m) => { if (drawn.has(m.name)) return false; drawn.add(m.name); (m.sharedWith ?? []).forEach((n) => drawn.add(n)); return true; });
}

function MachineBlock({ m, now, compactMode = false }: { m: Machine; now: number; compactMode?: boolean }) {
  return (
    <section className="flex flex-col gap-3">
      <WindowBar m={m} now={now} compactMode={compactMode} />
      {m.extra ? (
        <div className="flex items-baseline gap-2 text-sm">
          <span className="text-xs uppercase tracking-wide text-muted-foreground">extra</span>
          <span className="text-lg font-semibold" style={MONO}>${(m.extra.usedUsdCents / 100).toFixed(2)}</span>
          <span className="text-xs text-muted-foreground">of ${(m.extra.limitUsdCents / 100).toFixed(0)}</span>
        </div>
      ) : null}
    </section>
  );
}

// --- The thread tab ---

type Heartbeats = { now: number; days: { day: string; runs: number; tok: Tok; stages: Record<string, { runs: number; weighted: number }> }[]; today: { runs: number; tok: Tok }; week: { runs: number; tok: Tok }; month: { runs: number; tok: Tok } };
function useHeartbeats(): Heartbeats | null {
  const rpc = useRpc<typeof rpcContract>();
  const [data, setData] = useState<Heartbeats | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => { if (document.visibilityState !== "hidden") rpc.call("heartbeats", {}).then((d) => { if (live) setData(d as Heartbeats); }).catch(() => {}); };
    load();
    const t = window.setInterval(load, 60_000);
    return () => { live = false; clearInterval(t); };
  }, [rpc]);
  return data;
}

// Claire's heartbeat: what the read, act and feedback sessions cost per day, with today, 7-day and 30-day totals. Sonnet-equivalent: each call is priced by its model (server-side), so a Haiku read counts for a twentieth.
function HeartbeatSection() {
  const hb = useHeartbeats();
  if (!hb || hb.month.runs === 0) return null;
  const max = Math.max(1, ...hb.days.map((d) => d.tok.weighted));
  return (
    <section className="flex flex-col gap-3">
      <SectionHead title="Claire's heartbeat" value={compact(hb.today.tok.weighted)} sub={`Sonnet-eq · today ${hb.today.runs}×`} />
      <div className="flex items-baseline justify-between gap-3 text-xs text-muted-foreground" style={MONO}>
        <span>7d {compact(hb.week.tok.weighted)} · {hb.week.runs}×</span>
        <span>30d {compact(hb.month.tok.weighted)} · {hb.month.runs}×</span>
      </div>
      <div className="flex flex-col gap-2.5">
        {hb.days.slice(0, 14).map((d) => (
          <div key={d.day} className="flex flex-col gap-1">
            <div className="flex items-baseline gap-2">
              <span className="flex-1 text-xs">{d.day}</span>
              <span className="text-[11px] text-muted-foreground" style={MONO}>{d.runs}×</span>
              <span className="flex-none text-sm font-semibold" style={MONO}>{compact(d.tok.weighted)}</span>
            </div>
            <StackBar t={d.tok} scale={max} />
          </div>
        ))}
      </div>
    </section>
  );
}

function UsageTab({ threadId }: { threadId: string }) {
  const { data, error } = useOverview(threadId);
  if (error && !data) return <div className="px-3 py-3 text-sm" style={{ color: ATTENTION }}>{error}</div>;
  if (!data) return <div className="px-3 py-3 text-sm text-muted-foreground">Reading usage…</div>;
  const th = data.thread;
  const mine = data.machines.find((m) => m.hostId === th?.machine.hostId);
  const others = onePerLogin(data.machines.filter((m) => m !== mine && !(mine?.sharedWith ?? []).includes(m.name)));
  const turns = (th?.turns ?? []).filter((t) => t.tok.calls > 0);
  const maxTurn = Math.max(1, ...turns.map((t) => t.tok.weighted));
  const share = new Map(th?.windowShare.map((s) => [s.id, s.share]) ?? []);
  const rows = data.lead?.rows ?? [];
  const maxRow = Math.max(1, ...rows.map((r) => r.tok.weighted));
  return (
    <div className="h-full min-h-0 touch-pan-y overflow-y-auto overscroll-contain" style={{ WebkitOverflowScrolling: "touch" }}>
    <div className="flex flex-col gap-7 px-3 py-3 pb-8">
      {mine ? <MachineBlock m={mine} now={data.now} /> : null}

      {th ? (
        <section className="flex flex-col gap-3">
          <SectionHead title="This session" value={compact(th.tok.weighted)} sub={th.tok.calls ? `${th.tok.calls}×` : undefined} />
          <StackBar t={th.tok} scale={th.tok.weighted} h="h-2.5" />
          <div className="flex items-center justify-between gap-2"><TokLine t={th.tok} /><Legend /></div>
          <div className="flex flex-col">
            {turns.map((t) => {
              const s = share.get(t.id);
              const big = t.tok.weighted === maxTurn && turns.length > 1;
              return (
                <div key={t.id} className="flex flex-col gap-1.5 border-t border-border/60 py-2.5 first:border-t-0">
                  <div className="flex items-start gap-3">
                    <span className="min-w-0 flex-1 text-xs leading-snug line-clamp-2" title={t.prompt}>{t.prompt || "(turn)"}</span>
                    <span className={`flex-none ${big ? "text-lg font-bold" : "text-base font-semibold"}`} style={MONO}>{compact(t.tok.weighted)}</span>
                  </div>
                  <StackBar t={t.tok} scale={maxTurn} />
                  <div className="flex items-baseline justify-between gap-2">
                    <TokLine t={t.tok} />
                    <span className="flex-none text-[11px] tabular-nums text-muted-foreground">{clock(t.at)}{s != null && s >= 0.001 ? ` · ${s >= 0.1 ? Math.round(s * 100) : (s * 100).toFixed(1)}% of 5h` : ""}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {data.lead && rows.length > 1 ? (
        <section className="flex flex-col gap-3">
          <SectionHead title="Lead and team" value={compact(data.lead.tok.weighted)} sub={`${rows.length}`} />
          <StackBar t={data.lead.tok} scale={data.lead.tok.weighted} h="h-2.5" />
          <TokLine t={data.lead.tok} />
          <div className="flex flex-col gap-2.5">
            {rows.map((r) => (
              <div key={r.id} className="flex flex-col gap-1">
                <div className="flex items-baseline gap-2">
                  <span className={`min-w-0 flex-1 truncate text-xs ${r.current ? "font-semibold" : ""}`}>
                    {r.role === "lead" ? <span className="mr-1.5 bg-foreground px-1 py-px text-[10px] font-semibold uppercase text-background" style={SQ}>lead</span> : null}{r.title}{r.current ? " (this)" : ""}
                  </span>
                  <span className="flex-none text-sm font-semibold" style={MONO}>{compact(r.tok.weighted)}</span>
                </div>
                <StackBar t={r.tok} scale={maxRow} />
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <HeartbeatSection />

      {others.length ? (
        <section className="flex flex-col gap-5">
          <SectionHead title="Other machines" />
          {others.map((m) => <MachineBlock key={m.hostId} m={m} now={data.now} compactMode />)}
        </section>
      ) : null}
    </div>
    </div>
  );
}

// --- The sidebar card ---
function UsageCard() {
  const { data, error } = useOverview(null);
  if (error && !data) return <div className="p-3 text-sm" style={{ color: ATTENTION }}>{error}</div>;
  if (!data) return <div className="p-3 text-sm text-muted-foreground">Reading usage…</div>;
  return (
    <div className="flex max-h-[70vh] flex-col gap-5 overflow-y-auto p-3">
      {data.machines.length ? onePerLogin(data.machines).map((m) => <MachineBlock key={m.hostId} m={m} now={data.now} compactMode />) : <p className="text-sm text-muted-foreground">No sessions in the last 7 days.</p>}
    </div>
  );
}

// --- The composer chip ---
// On a phone bb collapses the composer to its text box and hides every action until it's tapped, so there the chip
// is a bare banner above the composer instead (always visible), and the action stands down: one chip either way.
const COMPACT = "(max-width: 767px)";
function useCompact() {
  const [compact, set] = useState(() => typeof window !== "undefined" && window.matchMedia(COMPACT).matches);
  useEffect(() => {
    const mq = window.matchMedia(COMPACT);
    const on = () => set(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return compact;
}
const UsageChipAction = () => (useCompact() ? null : <UsageChip />);
const UsageChipBanner = () => (useCompact() ? <div className="flex px-1"><UsageChip /></div> : null);
function UsageChip() {
  const composer = useComposer();
  const panel = useAppPanel();
  const threadId = composer.scope.kind === "thread" ? composer.scope.threadId : null;
  const { data } = useOverview(threadId);
  if (!threadId || !data?.thread) return null;
  const m = data.machines.find((x) => x.hostId === data.thread!.machine.hostId);
  const w = m?.windows.find((x) => x.key === "five_hour");
  const last = data.thread.turns[0];
  const pct = w?.usedPercent;
  const color = w ? tone(pct, w.status) : null;
  const open = () => panel.openTab({ tab: { id: "usage", context: { kind: "thread" }, availability: "action" }, params: {} });
  return (
    <button type="button" onClick={open} className="flex items-center gap-1.5 px-1.5 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground" style={PANEL} title={`Usage · ${data.thread.machine.name}`}>
      <span className={`size-1.5 ${color ? "" : "bg-muted-foreground/40"}`} style={{ ...SQ, ...(color ? { background: color } : {}) }} />
      <span style={{ ...MONO, ...(pct != null && color ? { color } : {}) }}>5h{pct != null ? ` ${Math.round(pct)}%` : ""}{w?.resetsAtMs ? ` ↻${clock(w.resetsAtMs)}` : ""}</span>
      {last && last.tok.calls ? <span style={MONO}>· {compact(last.tok.weighted)}</span> : null}
    </button>
  );
}

export default definePluginApp((app) => {
  app.slots.experimental_tab({
    id: "usage", title: "Usage", icon: "ChartColumn", tooltip: "Plan windows, tokens per turn, session and lead",
    context: { kind: "thread" }, availability: "action", params: {}, layout: "flush",
    component: ({ threadId }: { threadId: string }) => <UsageTab threadId={threadId} />,
  });
  app.experimental_sidebarFooter.register({ kind: "disclosure", id: "usage", label: "Usage", icon: "ChartColumn", component: UsageCard });
  app.composer.customize({ id: "usage-chip", scopes: ["thread"], actions: [{ id: "chip", component: UsageChipAction }], banners: [{ id: "chip-phone", chrome: "bare", component: UsageChipBanner }] });
});
