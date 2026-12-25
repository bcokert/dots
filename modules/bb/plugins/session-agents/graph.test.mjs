// Run: node graph.test.mjs
import assert from "node:assert/strict";
import { parseGraph, graphCounts, countsLine, publish, readPublished, clearPublished, publishedThreads, MAX_NODES } from "./graph.ts";

const chk = (status, name = "a check") => ({ name, status });
const node = (id, state, extra = {}) => ({ id, doer: "Sonnet builder", title: `Node ${id}`, state, why: "w", sofar: "s", needs: "Nothing", checks: [], ...extra });
const sample = () => ({
  v: 1, goal: "Ship it", doneWhen: [chk("passed"), chk("untested")],
  nodes: [node("a", "done", { checks: [chk("passed"), chk("claimed")] }), node("b", "run"), node("c", "red", { thread: "thr_x1" }), node("d", "wait", { checks: [chk("failed")] })],
  edges: [["a", "b"], ["a", "c"], ["b", "d"], ["c", "d"]],
});
const ok = (g) => parseGraph(JSON.stringify(g));
const bad = (g, re) => { const r = typeof g === "string" ? parseGraph(g) : ok(g); assert.equal(r.ok, false); assert.ok(r.errors.some((e) => re.test(e)), `${re} in ${JSON.stringify(r.errors)}`); return r.errors; };

// valid
assert.equal(ok(sample()).ok, true);
assert.equal(ok({ ...sample(), untrusted: true }).ok, true);
assert.equal(ok({ ...sample(), nodes: [], edges: [] }).ok, true, "an empty graph is fine");

// each rule rejects, with the path
bad({ ...sample(), nodes: sample().nodes.map((n, i) => (i === 2 ? { ...n, state: "blue" } : n)) }, /^nodes\[2\]\.state:/);
bad({ ...sample(), extra: 1 }, /^extra: unknown key/);
bad({ ...sample(), nodes: sample().nodes.map((n, i) => (i === 1 ? { ...n, secret: "x" } : n)) }, /^nodes\[1\]\.secret: unknown key/);
bad({ ...sample(), nodes: sample().nodes.map((n, i) => (i === 0 ? { ...n, checks: [{ name: "n", status: "passed", why: 1 }] } : n)) }, /^nodes\[0\]\.checks\[0\]\.why: unknown key/);
bad({ ...sample(), edges: [["a", "zzz"]] }, /^edges\[0\]\[1\]: no node/);
bad({ ...sample(), edges: [["a", "a"]] }, /^edges\[0\]: .*itself/);
bad({ ...sample(), edges: [["a", "b"], ["b", "c"], ["c", "a"]] }, /^edges: .*cycle/);
bad({ ...sample(), nodes: [...sample().nodes, node("a", "wait")] }, /^nodes\[4\]\.id: duplicate/);
bad({ ...sample(), nodes: [node("bad id!", "run")], edges: [] }, /^nodes\[0\]\.id:/);
bad({ ...sample(), nodes: [node("a".repeat(41), "run")], edges: [] }, /^nodes\[0\]\.id:/);
bad({ ...sample(), v: 2 }, /^v:/);
bad({ ...sample(), nodes: [node("a", "run", { title: "t".repeat(121) })], edges: [] }, /^nodes\[0\]\.title:/);
bad({ ...sample(), nodes: Array.from({ length: MAX_NODES + 1 }, (_, i) => node(`n${i}`, "wait")), edges: [] }, /^nodes:/);
bad({ ...sample(), edges: Array.from({ length: 201 }, () => ["a", "b"]) }, /^edges:/);
bad("{nope", /not valid JSON/);
bad("[]", /./);
// oversize: under every per-field cap, over 32 KB in total
const big = { ...sample(), nodes: Array.from({ length: 20 }, (_, i) => node(`n${i}`, "wait", { why: "x".repeat(1500), sofar: "y".repeat(1500) })), edges: [] };
bad(big, /32768 byte cap/);

// errors never echo field contents
const secret = "TOPSECRET-VALUE";
const errs = bad({ ...sample(), nodes: [node("a", secret)], edges: [] }, /^nodes\[0\]\.state:/);
assert.ok(!JSON.stringify(errs).includes(secret));

// counts
const c = graphCounts(sample());
assert.deepEqual(c, { nodes: 4, edges: 4, byState: { done: 1, run: 1, red: 1, red2: 0, wait: 1 }, checks: { passed: 2, failed: 1, untested: 1, claimed: 1 } });
assert.equal(countsLine(sample()), "4 nodes (1 done, 1 run, 1 red, 0 red2, 1 wait), 4 edges, 5 checks (2 passed, 1 failed, 1 untested, 1 claimed)");

// round trip through an in-memory kv (the real server.ts needs the SDK's fake host, which needs cron-parser; see README)
const kv = (() => { const m = new Map(); return {
  get: async (k) => (m.has(k) ? structuredClone(m.get(k)) : undefined), set: async (k, v) => void m.set(k, structuredClone(v)),
  delete: async (k) => void m.delete(k), list: async (p = "") => [...m.keys()].filter((k) => k.startsWith(p)),
}; })();
assert.equal(await readPublished(kv, "thr_1"), null);
const now = new Date("2026-12-25T10:00:00Z");
const g = ok(sample()).graph;
await publish(kv, "thr_1", g, now);
await publish(kv, "thr_2", g, now);
assert.deepEqual(await readPublished(kv, "thr_1"), { publishedAt: "2026-12-25T10:00:00.000Z", graph: g });
assert.deepEqual((await publishedThreads(kv)).sort(), ["thr_1", "thr_2"]);
await kv.set("other:x", 1);
assert.deepEqual((await publishedThreads(kv)).sort(), ["thr_1", "thr_2"], "only graph: keys");
await publish(kv, "thr_1", { ...g, goal: "Changed" }, new Date("2026-12-25T11:00:00Z"));
assert.equal((await readPublished(kv, "thr_1")).graph.goal, "Changed", "republish replaces");
await clearPublished(kv, "thr_1");
assert.equal(await readPublished(kv, "thr_1"), null);
assert.equal((await readPublished(kv, "thr_2")).graph.goal, "Ship it");
await kv.set("graph:thr_3", { publishedAt: "x", graph: { v: 1 } });
assert.equal(await readPublished(kv, "thr_3"), null, "a stored graph that no longer validates reads as none");
console.log("graph tests ok");
