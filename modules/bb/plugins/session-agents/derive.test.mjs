// Run: node derive.test.mjs
import assert from "node:assert/strict";
import { groupOf, groupKey, leavesNest, spawnerOf, layout, pipsFor, waitingOn, waitingTip, isBdonMessage, answeredSince, tierPlan } from "./derive.ts";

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
