// The status graph a session publishes (one file, v1): the schema, the caps, and publish/read in the plugin's KV.
// Zod only, no relative imports: render.mjs and the node tests import this file directly.
import { z } from "zod";

export const MAX_BYTES = 32 * 1024; // of the serialized graph; bb's plugin-metadata namespace caps at 256 KiB merged
export const MAX_NODES = 60;
export const MAX_EDGES = 200;

const text = (max: number) => z.string().max(max);
const id = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/, "must be 1-40 characters of A-Z a-z 0-9 _ -");
export const STATES = ["done", "run", "red", "red2", "wait"] as const;
export const STATUSES = ["passed", "failed", "untested", "claimed"] as const;

const checkSchema = z.strictObject({ name: text(200), status: z.enum(STATUSES), note: text(400).optional() });
const nodeSchema = z.strictObject({
  id, doer: text(60), title: text(120), state: z.enum(STATES),
  why: text(1500), sofar: text(1500), needs: text(1500), checks: z.array(checkSchema).max(40),
  thread: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/, "must be a thread id").optional(),
});

// Edges mean "from must finish before to": the canvas lays out layers from them, so a cycle has no layout.
export const graphSchema = z.strictObject({
  v: z.literal(1),
  title: text(80).optional(),
  goal: text(1500),
  doneWhen: z.array(checkSchema).max(40),
  nodes: z.array(nodeSchema).max(MAX_NODES),
  edges: z.array(z.tuple([z.string().max(40), z.string().max(40)])).max(MAX_EDGES),
  untrusted: z.literal(true).optional(),
}).superRefine((g, ctx) => {
  const add = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
  const seen = new Set<string>();
  g.nodes.forEach((n, i) => { if (seen.has(n.id)) add(["nodes", i, "id"], "duplicate id"); seen.add(n.id); });
  const next = new Map<string, string[]>();
  g.edges.forEach(([a, b], i) => {
    if (!seen.has(a)) add(["edges", i, 0], "no node has this id");
    if (!seen.has(b)) add(["edges", i, 1], "no node has this id");
    if (a === b) add(["edges", i], "an edge from a node to itself");
    else if (seen.has(a) && seen.has(b)) next.set(a, [...(next.get(a) ?? []), b]);
  });
  // Kahn: whatever never reaches in-degree 0 is on or behind a cycle.
  const indeg = new Map([...seen].map((n) => [n, 0]));
  for (const tos of next.values()) for (const t of tos) indeg.set(t, indeg.get(t)! + 1);
  const queue = [...indeg].filter(([, d]) => d === 0).map(([n]) => n);
  let done = 0;
  for (let n = queue.pop(); n !== undefined; n = queue.pop()) {
    done++;
    for (const t of next.get(n) ?? []) { indeg.set(t, indeg.get(t)! - 1); if (indeg.get(t) === 0) queue.push(t); }
  }
  if (done < seen.size) add(["edges"], "the edges form a cycle");
});

export type Check = z.infer<typeof checkSchema>;
export type GraphNode = z.infer<typeof nodeSchema>;
export type Graph = z.infer<typeof graphSchema>;
export type NodeState = (typeof STATES)[number];

const bytes = (s: string) => new TextEncoder().encode(s).length;
const at = (path: PropertyKey[]) => path.reduce<string>((s, p) => (typeof p === "number" ? `${s}[${p}]` : `${s}${s ? "." : ""}${String(p)}`), "") || "(file)";

/** Parse and validate a graph file. Errors are "path: message", never the offending value. */
export function parseGraph(raw: string): { ok: true; graph: Graph } | { ok: false; errors: string[] } {
  let json: unknown;
  try { json = JSON.parse(raw); } catch { return { ok: false, errors: ["(file): not valid JSON"] }; }
  const res = graphSchema.safeParse(json);
  if (!res.success) {
    const errors = res.error.issues.flatMap((i) => i.code === "unrecognized_keys"
      ? i.keys.map((k) => `${at([...i.path, k.slice(0, 40)])}: unknown key`)
      : [`${at(i.path)}: ${i.message}`]);
    return { ok: false, errors: errors.slice(0, 20) };
  }
  const size = bytes(JSON.stringify(res.data));
  if (size > MAX_BYTES) return { ok: false, errors: [`(file): ${size} bytes serialized, over the ${MAX_BYTES} byte cap`] };
  return { ok: true, graph: res.data };
}

export function graphCounts(g: Graph) {
  const byState = { done: 0, run: 0, red: 0, red2: 0, wait: 0 };
  const checks = { passed: 0, failed: 0, untested: 0, claimed: 0 };
  for (const n of g.nodes) byState[n.state]++;
  for (const c of [...g.doneWhen, ...g.nodes.flatMap((n) => n.checks)]) checks[c.status]++;
  return { nodes: g.nodes.length, edges: g.edges.length, byState, checks };
}

/** One line of numbers, no graph text: what `publish` and `show` print. */
export const countsLine = (g: Graph) => {
  const c = graphCounts(g);
  const s = c.byState, k = c.checks;
  const total = k.passed + k.failed + k.untested + k.claimed;
  return `${c.nodes} nodes (${s.done} done, ${s.run} run, ${s.red} red, ${s.red2} red2, ${s.wait} wait), ${c.edges} edges, ${total} checks (${k.passed} passed, ${k.failed} failed, ${k.untested} untested, ${k.claimed} claimed)`;
};

// The plugin's own KV (bb.storage.kv), not thread metadata: the session list polls all the metadata every 15 s, graphs would ride along.
export interface Kv {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
  list(prefix?: string): Promise<string[]>;
}
export interface Published { publishedAt: string; graph: Graph }
const PREFIX = "graph:";

/** Write the graph under `graph:<threadId>`. */
export async function publish(kv: Kv, threadId: string, graph: Graph, now: Date = new Date()): Promise<Published> {
  const value: Published = { publishedAt: now.toISOString(), graph };
  await kv.set(PREFIX + threadId, value);
  return value;
}

export const clearPublished = (kv: Kv, threadId: string) => kv.delete(PREFIX + threadId);

/** The thread ids that have a published graph. */
export async function publishedThreads(kv: Kv): Promise<string[]> {
  return (await kv.list(PREFIX)).filter((k) => k.startsWith(PREFIX)).map((k) => k.slice(PREFIX.length));
}

/** The published graph, or null when there is none (or it no longer validates). */
export async function readPublished(kv: Kv, threadId: string): Promise<Published | null> {
  const v = await kv.get<{ publishedAt?: unknown; graph?: unknown }>(PREFIX + threadId);
  if (!v || typeof v.publishedAt !== "string") return null;
  const res = graphSchema.safeParse(v.graph);
  return res.success ? { publishedAt: v.publishedAt, graph: res.data } : null;
}
