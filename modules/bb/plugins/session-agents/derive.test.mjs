// Run: node derive.test.mjs
import assert from "node:assert/strict";
import { groupOf, groupKey, leavesNest, spawnerOf, layout, pipsFor, waitingOn, waitingTip, isBdonMessage, answeredSince, tierPlan, needsTier, prioMark, sessionState, bands, stepLayout, readGraphs, groupBoxId, GEOM, STEP } from "./derive.ts";
import { agentFor, parseNames, subsFromTimeline, shapesSvg, SHAPES } from "./agents.ts";

const threads = {
  h1: { id: "h1", projectId: "p", parentThreadId: null },
  h2: { id: "h2", projectId: "p", parentThreadId: null },
  a: { id: "a", projectId: "p", parentThreadId: null },
  b: { id: "b", projectId: "p", parentThreadId: "a" }, // native parent
  c: { id: "c", projectId: "p", parentThreadId: null }, // tagged spawner b
  d: { id: "d", projectId: "p", parentThreadId: null },
  e: { id: "e", projectId: "p", parentThreadId: null },
  f: { id: "f", projectId: "p", parentThreadId: null }, // a group of one
  j1: { id: "j1", projectId: "p", parentThreadId: null },
  j2: { id: "j2", projectId: "p", parentThreadId: null },
};
const meta = {
  h1: { group: "Health" }, h2: { group: "health" },
  a: { group: "Money" }, c: { spawnedBy: "b" }, d: { group: "Money" },
  f: { group: "Solo" }, j2: { group: "Money" }, b: { spawnedBy: "d" },
};
const ctx = {
  thread: (id) => threads[id], meta: (id) => meta[id],
  jobMates: (id) => (id === "j1" || id === "j2" ? ["j1", "j2"] : []),
};

// group inheritance: own > spawner chain > job > none
assert.equal(groupOf("a", ctx), "Money");
assert.equal(groupOf("c", ctx), "Money", "c inherits through b -> a");
assert.equal(groupOf("j1", ctx), "Money", "job mate's group");
assert.equal(groupOf("e", ctx), null);
// spawner precedence: native parent wins over the tag
assert.equal(spawnerOf("b", ctx), "a");
assert.equal(spawnerOf("c", ctx), "b");
assert.equal(spawnerOf("e", ctx), null);
// cycles don't hang
meta.x = { spawnedBy: "y" }; meta.y = { spawnedBy: "x" };
threads.x = { id: "x", projectId: "p", parentThreadId: null }; threads.y = { id: "y", projectId: "p", parentThreadId: null };
assert.equal(groupOf("x", ctx), null);

// layout: Health first, then Solo (a group of one) and Money by first appearance, then ungrouped; spawned rows directly under their spawner
const ids = ["e", "f", "c", "d", "b", "a", "h1", "j1", "h2", "j2"];
const L = layout(ids, ctx);
const ordered = [...L].sort((p, q) => p[1].order - q[1].order).map(([id]) => id);
assert.deepEqual(ordered.slice(0, 2), ["h1", "h2"], "health first");
const money = ordered.filter((id) => L.get(id).group === "Money");
assert.deepEqual([...money].sort(), ["a", "b", "c", "d", "j1", "j2"]);
assert.ok(ordered.indexOf("a") < ordered.indexOf("b") && ordered.indexOf("b") === ordered.indexOf("a") + 1, "b right under a");
assert.equal(ordered[ordered.indexOf("b") + 1], "c", "c right under b");
assert.equal(L.get("a").depth, 0); assert.equal(L.get("b").depth, 1); assert.equal(L.get("c").depth, 2);
assert.equal(L.get("f").group, "Solo", "a group of one is still a group");
assert.ok(ordered.indexOf("f") < ordered.indexOf(money[0]), "Solo first appears before Money");
assert.ok(ordered.indexOf("e") > ordered.indexOf("j2") && ordered.indexOf("e") > ordered.indexOf("f"), "ungrouped last");
// headers: one per shown group, on its first row
assert.equal(L.get("h1").header, "Health");
assert.equal(ids.filter((id) => L.get(id).header).length, 3);
assert.equal(L.get(money[0]).header, "Money");
assert.equal(L.get("f").header, "Solo");
// every group gets a header, even alone
assert.equal(layout(["h1", "e"], ctx).get("h1").header, "Health");
assert.equal(layout(["a", "e"], ctx).get("a").header, "Money", "a group of one gets its header");

// pips: job phases 1..4, now = 3
assert.deepEqual(pipsFor([1, 2, 3, 4], 3), ["done", "done", "now", "next"]);
assert.deepEqual(pipsFor([1, 3], 3), ["done", "now"], "gaps follow the job's own phases");
assert.deepEqual(pipsFor(null, 4), ["done", "done", "done", "now"], "lone phase N draws N pips");
// waiting on Bdon: idle + claimed only
const th = [{ id: "i", status: "idle" }, { id: "r", status: "active" }, { id: "z", status: "idle", isArchived: true }, { id: "n", status: "idle" }, { id: "s", status: "starting" }, { id: "u" }];
const w = waitingOn(th, [{ thread: "i", text: "Fix a" }, { thread: "i", text: "Fix b" }, { thread: "r", text: "x" }, { thread: "z", text: "y" }, { thread: "s", text: "q" }, { thread: "u", text: "" }, { thread: null, text: "w" }, { text: "v" }]);
assert.deepEqual([...w.keys()].sort(), ["i", "u"], "idle and claimed only: not running, archived or unclaimed");
assert.deepEqual(w.get("i"), ["Fix a", "Fix b"]);
assert.deepEqual(w.get("u"), ["(untitled todo)"]);
assert.equal(waitingTip(["a", "b"]), "Parked: a\nb");
assert.equal(waitingTip(["1", "2", "3", "4", "5", "6", "7"]), "Parked: 1\n2\n3\n4\n5\n+2 more");
console.log("derive: ok");

// groups: one block each, by first session start; loose names; bb children follow their parent; the backlink
{
  const T = (id, createdAt, parentThreadId = null) => ({ id, projectId: "p", parentThreadId, createdAt });
  const th = { dig: T("dig", 100), muse: T("muse", 200, "dig"), msg: T("msg", 210), hb: T("hb", 300), dep: T("dep", 310, "hb"),
    tr: T("tr", 220), mine: T("mine", 50), money: T("money", 10), hh: T("hh", 900), kid: T("kid", 230, "msg") };
  const mt = { muse: { group: "chief-of-staff" }, msg: { group: "Chief of staff", spawnedBy: "dig" }, hb: { group: "chief_of_staff", spawnedBy: "dig" },
    dep: { group: "something else" }, tr: { group: "clarity", spawnedBy: "dig" }, mine: { group: "Clarity" }, money: { group: "Money" },
    hh: { group: "HEALTH" }, kid: {} };
  const c = { thread: (id) => th[id], meta: (id) => mt[id], jobMates: () => [] };
  assert.equal(groupKey("Chief of staff"), groupKey("chief-of-staff"));
  assert.equal(groupKey(" chief_of  staff "), "chief-of-staff");
  assert.equal(groupOf("dep", c), "chief_of_staff", "a bb child is in its parent's group, whatever its own tag");
  assert.equal(groupOf("muse", c), null, "nested under an ungrouped parent: ungrouped until it leaves the nest");
  assert.equal(groupOf("kid", c), "Chief of staff");
  assert.equal(leavesNest("muse", c), true, "tagged into a group its parent isn't in");
  assert.equal(leavesNest("dep", c), true);
  assert.equal(leavesNest("kid", c), false, "no own group: stays a child");
  mt.dep = { group: "Chief-Of-Staff" };
  assert.equal(leavesNest("dep", c), false, "same group, other spelling: stays a child");
  assert.equal(leavesNest("msg", c), false, "not a bb child");
  // the top-level list (bb's order is newest first); muse would be nested in bb, so it isn't in this list
  const ids = ["hh", "hb", "tr", "msg", "dig", "mine", "money"];
  const L = layout(ids, c);
  const seq = [...L].sort((a, b) => a[1].order - b[1].order).map(([id]) => id);
  assert.deepEqual(seq, ["hh", "money", "tr", "mine", "hb", "msg", "dig"], "health, then groups by first start (rows inside keep bb order), clarity merged, chief of staff merged, ungrouped last");
  const headers = seq.filter((id) => L.get(id).header).map((id) => L.get(id).header);
  assert.deepEqual(headers, ["HEALTH", "Money", "Clarity", "Chief of staff"], "one header per group, spelled like its first session");
  assert.equal(L.get("hb").from, "dig", "the header row carries the backlink to the spawner of the group's first session (msg)");
  assert.equal(L.get("tr").from, null, "clarity's first session (mine) wasn't spawned: no backlink");
  assert.equal(L.get("money").from, null);
  assert.equal(L.get("hb").depth, 0, "a sibling isn't nested under its fellow group members");
}
console.log("groups ok");

// needs-bdon: only Bdon's own message after `since` clears it
{
  const turn = (createdAt, text, o = {}) => ({ type: "client/turn/requested", createdAt, data: { initiator: "user", senderThreadId: null, input: [{ type: "text", text }], ...o } });
  const since = new Date(1000).toISOString();
  assert.equal(isBdonMessage(turn(2000, "yes do it")), true);
  assert.equal(isBdonMessage(turn(2000, "[bb message from thread:thr_x] status?")), false, "a relay from another session");
  assert.equal(isBdonMessage(turn(2000, "  [bb message from thread:thr_x] hi")), false, "leading space");
  assert.equal(isBdonMessage(turn(2000, "hi", { senderThreadId: "thr_x" })), false, "sender thread set");
  assert.equal(isBdonMessage(turn(2000, "hi", { initiator: "agent" })), false);
  assert.equal(isBdonMessage({ type: "turn/started", createdAt: 2000, data: {} }), false);
  assert.equal(answeredSince([turn(2000, "ok")], since), true);
  assert.equal(answeredSince([turn(500, "earlier")], since), false, "before since");
  assert.equal(answeredSince([turn(1000, "same ms")], since), false, "not strictly after");
  assert.equal(answeredSince([turn(2000, "[bb message from thread:t] x")], since), false);
  assert.equal(answeredSince([turn(2000, "[bb message from thread:t] x"), turn(3000, "me")], since), true);
  assert.equal(answeredSince([turn(2000, "ok")], undefined), false, "no since: never clears");
  assert.equal(answeredSince([turn(2000, "ok")], "garbage"), false);
  assert.equal(answeredSince([], since), false);
}
console.log("needs-bdon ok");

// needs-bdon tiers: default 2, only tier 1 notifies, and only on entering it or rising from 2
assert.deepEqual(tierPlan(null, undefined), { tier: "2", notify: false }, "default tier 2, silent");
assert.deepEqual(tierPlan({ priority: "urgent" }, undefined), { tier: "2", notify: false });
assert.deepEqual(tierPlan(null, "1"), { tier: "1", notify: true }, "entering at tier 1 pushes");
assert.deepEqual(tierPlan({ priority: "urgent" }, "1"), { tier: "1", notify: true }, "from another priority");
assert.deepEqual(tierPlan({ priority: "needs-bdon", tier: "2" }, "1"), { tier: "1", notify: true }, "2 -> 1 pushes");
assert.deepEqual(tierPlan({ priority: "needs-bdon", tier: "1" }, undefined), { tier: "1", notify: false }, "re-tag keeps tier, no push");
assert.deepEqual(tierPlan({ priority: "needs-bdon", tier: "1" }, "1"), { tier: "1", notify: false }, "same tier, no push");
assert.deepEqual(tierPlan({ priority: "needs-bdon", tier: "1" }, "2"), { tier: "2", notify: false }, "1 -> 2 is silent");
assert.deepEqual(tierPlan({ priority: "needs-bdon" }, undefined), { tier: "2", notify: false }, "legacy mark without a tier is 2");
assert.deepEqual(tierPlan({ priority: "needs-bdon" }, "1"), { tier: "1", notify: true });
console.log("tiers ok");

// ---- the graph page ---------------------------------------------------------------------------------------------------
{
  // one structure for list and canvas: the same group per session, the same spawner, the same band order
  const live = ["e", "f", "c", "d", "b", "a", "h1", "j1", "h2", "j2"];
  const L2 = layout(live, ctx);
  const cv = bands(live, ctx);
  for (const b of cv.bands) for (const id of b.ids) assert.equal(groupKey(L2.get(id).group ?? ""), b.key, `${id} is in the list's group`);
  const listOrder = [...L2].sort((p, q) => p[1].order - q[1].order).map(([id]) => groupKey(L2.get(id).group ?? ""));
  const seenKeys = [...new Set(listOrder)];
  assert.deepEqual(cv.bands.map((b) => b.key), seenKeys, "bands in the list's group order: health first, ungrouped last");
  assert.equal(cv.bands.at(-1).key, ""); assert.equal(cv.bands.at(-1).name, "Ungrouped");
  assert.equal(cv.bands[0].name, "Health");
  for (const id of live) assert.equal(cv.boxes.get(id).depth, L2.get(id).depth, `${id} depth as in the list`);
  // within a band the tree order is the list's order
  for (const b of cv.bands) assert.deepEqual(b.ids, [...b.ids].sort((p, q) => L2.get(p).order - L2.get(q).order), "reading order = list order");
  // the spawner tree: b under a, c under b; deeper = further right; children start level with the parent's top
  const A = cv.boxes.get("a"), Bx = cv.boxes.get("b"), C = cv.boxes.get("c");
  assert.ok(A.x < Bx.x && Bx.x < C.x && Bx.y >= A.y && C.y >= Bx.y);
  assert.equal(cv.boxes.get("d").band, "money"); assert.equal(cv.boxes.get("d").depth, 0);
  assert.equal(A.kids, 1);
  assert.ok(cv.edges.some((e) => e.from === "a" && e.to === "b" && !e.cross) && cv.edges.some((e) => e.from === "b" && e.to === "c"));
  // bands stack without overlapping, each with room for its label
  for (let i = 1; i < cv.bands.length; i++) assert.ok(cv.bands[i].y >= cv.bands[i - 1].y + cv.bands[i - 1].h);
  // an opened session takes more room: the next root in its band moves down
  const tall = bands(live, ctx, { block: (id) => (id === "a" ? { w: 400, h: 200 } : { w: GEOM.W, h: GEOM.H }) });
  assert.ok(tall.boxes.get("j1").y >= tall.boxes.get("a").y + 200 + GEOM.GY, "room for a's graph");
  assert.ok(tall.boxes.get("j1").y > cv.boxes.get("j1").y);
  assert.ok(tall.w > cv.w, "a wide block widens its column");
  // folds: a subtree folds into its root, a group into one summary box
  const f1 = bands(live, ctx, { folded: new Set(["a"]) });
  assert.ok(!f1.boxes.has("b") && !f1.boxes.has("c") && f1.boxes.get("a").folded && f1.boxes.get("a").hidden === 2);
  assert.ok(!f1.edges.some((e) => e.to === "b"));
  const f2 = bands(live, ctx, { foldedGroups: new Set(["money"]) });
  assert.ok(f2.boxes.has(groupBoxId("money")) && ["a", "b", "c", "d", "j1", "j2"].every((id) => !f2.boxes.has(id)));
  assert.equal(f2.bands.find((b) => b.key === "money").folded, true);
  assert.ok(f2.h < cv.h, "a folded band is short");
  // empty
  const none = bands([], ctx); assert.equal(none.bands.length, 0); assert.equal(none.h, 0);
  // a spawn cycle still draws every row once
  const cyc = bands(["x", "y"], ctx); assert.equal(cyc.boxes.size, 2);
}
{
  // spawner in another group: a dashed cross-band edge, to the group's summary box when that band is folded
  const T = { p: { id: "p", projectId: "p", parentThreadId: null, createdAt: 1 }, q: { id: "q", projectId: "p", parentThreadId: null, createdAt: 2 }, r: { id: "r", projectId: "p", parentThreadId: null, createdAt: 3 } };
  const M = { p: { group: "Alpha" }, q: { group: "Beta", spawnedBy: "p" }, r: { group: "Beta" } };
  const c2 = { thread: (id) => T[id], meta: (id) => M[id], jobMates: () => [] };
  const cv = bands(["p", "q", "r"], c2);
  assert.deepEqual(cv.edges, [{ from: "p", to: "q", cross: true }]);
  assert.equal(cv.bands[1].from, "p", "the band's backlink is its first session's spawner");
  assert.equal(cv.bands[0].from, null);
  assert.deepEqual(bands(["p", "q", "r"], c2, { foldedGroups: new Set(["alpha"]) }).edges, [{ from: groupBoxId("alpha"), to: "q", cross: true }]);
  assert.deepEqual(bands(["p", "q", "r"], c2, { foldedGroups: new Set(["beta"]) }).edges, [{ from: "p", to: groupBoxId("beta"), cross: true }]);
  assert.equal(bands(["q", "r"], c2).edges.length, 0, "a spawner that isn't live draws no edge");
  assert.equal(bands(["q", "r"], c2).bands[0].from, "p", "but the backlink names it");
}
{
  // state: needs-you first, then running, then done (all steps done), else wait; priority marks aren't states
  const idle = { status: "idle" }, busy = { status: "active" };
  const done = { nodes: [{ state: "done" }, { state: "done" }] };
  assert.equal(sessionState(idle, { priority: "needs-bdon", tier: "1" }, done), "red");
  assert.equal(sessionState(busy, { priority: "needs-bdon", tier: "1" }), "red", "red even while it runs");
  assert.equal(sessionState(idle, { priority: "needs-bdon", tier: "2" }), "red2");
  assert.equal(sessionState(idle, { priority: "needs-bdon" }), "red2", "no tier = 2");
  for (const status of ["active", "starting", "pending"]) assert.equal(sessionState({ status }, undefined), "run");
  assert.equal(sessionState(busy, undefined, done), "run", "running beats done");
  assert.equal(sessionState(idle, undefined, done), "done");
  assert.equal(sessionState(idle, undefined, { nodes: [{ state: "done" }, { state: "wait" }] }), "wait");
  assert.equal(sessionState(idle, undefined, { nodes: [] }), "wait", "an empty graph isn't done");
  assert.equal(sessionState(idle, undefined, null), "wait");
  assert.equal(sessionState(idle, { priority: "blocking" }), "wait", "blocking is a mark");
  assert.equal(sessionState(idle, { priority: "urgent" }), "wait");
  assert.equal(needsTier({ priority: "needs-bdon", tier: "1" }), "1"); assert.equal(needsTier({ priority: "needs-bdon", tier: 1 }), "1");
  assert.equal(needsTier({ priority: "urgent" }), null); assert.equal(needsTier(undefined), null);
  assert.equal(prioMark({ priority: "blocking" }), "blocking"); assert.equal(prioMark({ priority: "needs-bdon" }), null);
}
{
  // steps: two parallel streams that join stay in their rows; the join takes the first stream's row
  const N = (id, state = "wait") => ({ id, state });
  const two = stepLayout({ nodes: [N("a1", "done"), N("b1", "done"), N("a2", "run"), N("b2"), N("j")], edges: [["a1", "a2"], ["b1", "b2"], ["a2", "j"], ["b2", "j"]] });
  const at = (id) => two.nodes.find((n) => n.id === id);
  assert.deepEqual([at("a1").layer, at("a2").layer, at("j").layer], [0, 1, 2]);
  assert.deepEqual([at("a1").row, at("a2").row, at("j").row], [0, 0, 0], "a chain stays on one row");
  assert.deepEqual([at("b1").row, at("b2").row], [1, 1], "the parallel stream keeps its row");
  assert.equal(at("a2").x, STEP.W + STEP.GX); assert.equal(at("b1").y, STEP.H + STEP.GY);
  assert.deepEqual(two.roots, ["a1", "b1"]);
  assert.equal(two.w, 3 * STEP.W + 2 * STEP.GX); assert.equal(two.h, 2 * STEP.H + STEP.GY);
  assert.equal(two.edges.length, 4);
  // longest path wins: x skips a layer, y after b
  const lp = stepLayout({ nodes: [N("a"), N("b"), N("c")], edges: [["a", "b"], ["b", "c"], ["a", "c"]] });
  assert.equal(lp.nodes[2].layer, 2);
  // a fork takes two rows, in file order
  const fork = stepLayout({ nodes: [N("a"), N("b"), N("c")], edges: [["a", "b"], ["a", "c"]] });
  assert.deepEqual(fork.nodes.map((n) => [n.layer, n.row]), [[0, 0], [1, 0], [1, 1]]);
  // no edges: one row, file order, no arrows; an edge to a missing node is ignored
  const flat = stepLayout({ nodes: [N("x"), N("y"), N("z")], edges: [] });
  assert.deepEqual(flat.nodes.map((n) => [n.layer, n.row]), [[0, 0], [1, 0], [2, 0]]); assert.equal(flat.edges.length, 0); assert.equal(flat.h, STEP.H);
  assert.equal(stepLayout({ nodes: [N("x"), N("y")], edges: [["x", "nope"]] }).edges.length, 0);
  // a single node, and none
  const one = stepLayout({ nodes: [N("only")], edges: [] });
  assert.deepEqual([one.w, one.h, one.nodes.length], [STEP.W, STEP.H, 1]);
  assert.deepEqual([stepLayout({ nodes: [], edges: [] }).w, stepLayout({ nodes: [], edges: [] }).h], [0, 0]);
  // a cycle (the schema forbids it) doesn't hang
  assert.equal(stepLayout({ nodes: [N("a"), N("b")], edges: [["a", "b"], ["b", "a"]] }).nodes.length, 2);
  // subagents hang under the running steps, spread over them, stacked when they share one; with no running step, under the session
  const withSubs = stepLayout({ nodes: [N("a", "run"), N("b", "run"), N("c")], edges: [["a", "c"], ["b", "c"]] }, [{ id: "s1" }, { id: "s2" }, { id: "s3" }]);
  assert.deepEqual(withSubs.subs.map((s) => s.at), ["a", "b", "a"]);
  assert.ok(withSubs.subs.every((s) => s.y >= 2 * STEP.H + STEP.GY), "below every row");
  assert.ok(withSubs.subs[2].y > withSubs.subs[0].y && withSubs.subs[2].x === withSubs.subs[0].x, "two under one step stack");
  assert.ok(withSubs.h >= withSubs.subs[2].y + STEP.H);
  const idle = stepLayout({ nodes: [N("a", "wait")], edges: [] }, [{ id: "s" }]);
  assert.equal(idle.subs[0].at, null); assert.equal(idle.subs[0].x, 0);
  const bare = stepLayout({ nodes: [], edges: [] }, [{ id: "s" }]);
  assert.deepEqual([bare.subs[0].at, bare.w > 0], [null, true], "a session with no graph can still show its subagent");
}
{
  // the page reads graphs defensively: bad nodes, edges and statuses are dropped, text is coerced
  const g = readGraphs([
    { thread: "t1", publishedAt: "2026-12-25T00:00:00Z", graph: { goal: "g", doneWhen: [{ name: "n", status: "passed" }, { name: "m", status: "weird" }, null], untrusted: true,
      nodes: [{ id: "a", state: "done", title: "A", doer: "d", why: 1, sofar: "s", needs: "n", checks: [{ name: "c", status: "failed", note: "x" }], thread: "thr_ok" }, { id: "b", state: "bogus" }, { id: 3, state: "done" }, { id: "c", state: "run", thread: "../x" }],
      edges: [["a", "c"], ["a", "zz"], "bad"] } },
    { thread: 5, graph: {} }, { thread: "t2" }, null,
  ]);
  assert.deepEqual([...g.keys()], ["t1"]);
  const t = g.get("t1").graph;
  assert.deepEqual(t.nodes.map((n) => n.id), ["a", "c"]); assert.equal(t.nodes[0].why, ""); assert.equal(t.nodes[0].thread, "thr_ok"); assert.equal(t.nodes[1].thread, undefined, "thread ids are checked");
  assert.deepEqual(t.edges, [["a", "c"]]); assert.equal(t.untrusted, true);
  assert.deepEqual(t.doneWhen.map((c) => c.status), ["passed", "untested"]);
  assert.equal(readGraphs("nope").size, 0);
}
{
  // agents: shared by the list and the page
  assert.equal(agentFor("Vidyard", {}).host, true); assert.equal(agentFor("Claire Personal Pod", {}).id, "claire");
  assert.equal(agentFor("Some Box", parseNames("some  box = personal")).icon, "clarity");
  assert.equal(agentFor("Nobody", {}).icon, "house");
  assert.equal(shapesSvg(SHAPES.vidyard), "<rect x='2.5' y='5' width='19' height='14' rx='3'/><path d='M10 9v6l5-3z' fill='black'/>");
  const rows = [{ kind: "turn", children: [{ kind: "work", workKind: "delegation", callId: "c1", status: "pending", description: "Search", presentation: { detail: "Explore agent · model sonnet · effort high" } }] }];
  assert.deepEqual(subsFromTimeline(rows, []), [{ id: "c1", name: "Search", model: "sonnet", state: "running" }]);
}
console.log("graph page ok");
