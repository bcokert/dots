// Who an agent is and what it looks like, shared by the session list (app.tsx) and the graph page (graph.tsx): the
// roster and machine names, the icon shapes (one copy: the list draws them as CSS masks, the page as inline SVG), and
// the subagents of a thread's latest turn. Pure, no bb imports.

/** An icon shape on a 24x24 grid: a tag and its attributes. "ink" in an attribute is the icon's colour. */
export type Shape = readonly [tag: "path" | "rect" | "circle", attrs: Readonly<Record<string, string | number>>];
export const SHAPES: Record<string, readonly Shape[]> = {
  // Claire, Bdon's chief of staff: a segmented ring around a solid core (Bdon 2026-11-26).
  claire: [["path", { d: "M12 2.5a9.5 9.5 0 0 1 8.2 4.7M21.4 12a9.5 9.5 0 0 1-4.7 8.2M12 21.5a9.5 9.5 0 0 1-8.2-4.7M2.6 12a9.5 9.5 0 0 1 4.7-8.2" }], ["circle", { cx: 12, cy: 12, r: 4.2, fill: "ink" }]],
  // Vidyard (both agents; only the host badge tells them apart): a video frame with a solid play wedge. Not the company's mark.
  vidyard: [["rect", { x: 2.5, y: 5, width: 19, height: 14, rx: 3 }], ["path", { d: "M10 9v6l5-3z", fill: "ink" }]],
  // Personal (the Clarity host): a gem, for clarity.
  clarity: [["path", { d: "M6.5 4h11l4 5.5L12 21 2.5 9.5z" }], ["path", { d: "M2.5 9.5h19" }]],
  // MuseBouche, the researcher: a magnifying glass.
  researcher: [["circle", { cx: 10.5, cy: 10.5, r: 6.5 }], ["path", { d: "M15.5 15.5 21 21" }]],
  house: [["path", { d: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z" }]],
};
// Small icons, drawn bolder so they read at 8px. Claude: a six-ray asterisk (not Anthropic's mark). Muse: a four-point sparkle.
export const RT_SHAPES: Record<string, readonly Shape[]> = {
  claude: [["path", { d: "M12 2.5v19M3.8 7.2l16.4 9.6M3.8 16.8 20.2 7.2", "stroke-width": 3.4 }]],
  muse: [["path", { d: "M12 2c.7 5.8 4.2 9.3 10 10-5.8.7-9.3 4.2-10 10-.7-5.8-4.2-9.3-10-10 5.8-.7 9.3-4.2 10-10z", fill: "ink", "stroke-width": 1.2 }]],
};
/** Shapes as SVG markup (single-quoted attributes), `ink` standing in for "ink". For CSS masks; constants only. */
export const shapesSvg = (shapes: readonly Shape[], ink = "black"): string =>
  shapes.map(([tag, a]) => `<${tag} ${Object.entries(a).map(([k, v]) => `${k}='${v === "ink" ? ink : v}'`).join(" ")}/>`).join("");

/** What an agent looks like: its icon, runtime and whether it's a Host agent (else a pod). `from` is the slug the
 * Clarity theme colours chat turns by (data-sa-from); it keeps the older names until the theme learns the new ids. */
export type Look = { icon: string; rt: "claude" | "muse" | ""; host: boolean; from: string };
export const ROSTER: Record<string, Look> = {
  claire: { icon: "claire", rt: "claude", host: false, from: "claire" },
  "vidyard-clarity": { icon: "vidyard", rt: "claude", host: false, from: "work" },
  musebouche: { icon: "researcher", rt: "muse", host: false, from: "musebouche" },
  personal: { icon: "clarity", rt: "claude", host: true, from: "personal-host" },
  vidyard: { icon: "vidyard", rt: "claude", host: true, from: "work-host" },
  retired: { icon: "house", rt: "", host: false, from: "personal" }, // the removed Claude Personal Pod
};
/** Machine name (lower case, one space) -> agent id: the new names and the old ones. A name not here gets a house with no
 * badges. The agentNames setting adds to it ("Some Machine=vidyard, Other=personal"). */
export const NAMES: Record<string, string> = {
  personal: "personal", "claude personal host": "personal",
  vidyard: "vidyard", "claude vidyard host": "vidyard",
  claire: "claire", "claire personal pod": "claire",
  "vidyard clarity": "vidyard-clarity", "claude vidyard pod": "vidyard-clarity",
  musebouche: "musebouche", "muse meta pod": "musebouche",
  "claude personal pod": "retired",
};
export const UNKNOWN: Look = { icon: "house", rt: "", host: false, from: "personal" };
export const norm = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();
export const parseNames = (value: unknown): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const part of String(value ?? "").split(/[,\n]/)) {
    const [name, id] = part.split("=").map((x) => x?.trim() ?? "");
    if (name && id) out[norm(name)] = id;
  }
  return out;
};
export type Agent = Look & { id: string; name: string };
export const agentFor = (name: string, extra: Record<string, string>): Agent => {
  const id = extra[norm(name)] ?? NAMES[norm(name)] ?? "";
  return { ...(ROSTER[id] ?? UNKNOWN), id: ROSTER[id] ? id : "", name };
};

/** One subagent of a thread's latest turn. */
export type Sub = { id: string; name: string; model: string | null; state: "running" | "done" | "error" };
export type Row = Record<string, unknown> & { kind?: string; workKind?: string; children?: Row[] };
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
/** A turn's delegation rows (Claude Code Agent-tool calls) as subagents. Only the latest turn counts. */
export const subsFromTimeline = (rows: readonly Row[], active: readonly Row[]): Sub[] => {
  const turn = [...rows].reverse().find((r) => r.kind === "turn");
  const flat: Row[] = turn ? (turn.children ?? []) : [...rows];
  // A background agent's delegation row closes at launch; its real state is a "workflow" task row (local_agent)
  // with the same description, here or among bb's active background work.
  const tasks = [...active, ...flat].filter((r) => r.taskType === "local_agent" && (r.kind === "work" || active.includes(r)));
  const out: Sub[] = [];
  for (const r of flat) {
    if (r.kind !== "work" || r.workKind !== "delegation") continue;
    const id = str(r.callId) ?? str(r.id);
    if (!id) continue;
    const pres = r.presentation as { title?: unknown; detail?: unknown } | null | undefined;
    // detail reads like "Explore agent · model sonnet · effort high"
    const model = (str(pres?.detail) ?? "").split("·").map((p) => p.trim()).find((p) => /^model\s+/i.test(p))?.replace(/^model\s+/i, "") ?? null;
    let state: Sub["state"] = r.status === "pending" ? "running" : r.status === "completed" ? "done" : "error";
    if (r.background === true && state === "done") {
      const name = str(r.description);
      const i = tasks.findIndex((t) => str(t.description) === name);
      if (i >= 0) {
        const t = tasks.splice(i, 1)[0]!;
        state = t.taskStatus === "failed" ? "error" : t.taskStatus === "completed" ? "done" : "running";
      }
    }
    out.push({ id, name: str(r.description) ?? str(pres?.title) ?? "Subagent", model, state });
  }
  return out;
};
