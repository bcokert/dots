#!/usr/bin/env node
// Renders the status card (or, with --list, a plain nested list) from the one graph file a session publishes.
// Usage: node render.mjs [--list] [path]   (path defaults to $BB_THREAD_STORAGE/status-graph.json)
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";

const args = process.argv.slice(2);
const plain = args.includes("--list") || args.includes("--plain");
const file = args.find((a) => !a.startsWith("--")) ?? path.join(process.env.BB_THREAD_STORAGE ?? ".", "status-graph.json");
const die = (msg) => { process.stderr.write(`${msg}\n`); process.exit(1); };

// Validate with the plugin's own rules (graph.ts). render.mjs is symlinked into ~/.claude/skills, so resolve from the real file.
const here = path.dirname(fs.realpathSync(import.meta.filename));
const STATES = ["done", "run", "red", "red2", "wait"];
async function load(text) {
  try {
    const { parseGraph } = await import(pathToFileURL(path.resolve(here, "../../../../bb/plugins/session-agents/graph.ts")).href);
    const r = parseGraph(text);
    return r.ok ? r.graph : die(`invalid status graph:\n${r.errors.map((e) => `  ${e}`).join("\n")}`);
  } catch (err) {
    if (err?.code !== "ERR_MODULE_NOT_FOUND" && err?.code !== "ERR_UNKNOWN_FILE_EXTENSION") throw err;
    // dots layout or zod missing: a minimal hand check, so a card still renders (the publish CLI does the full check)
    let g; try { g = JSON.parse(text); } catch { die("status graph is not valid JSON"); }
    const ids = new Set((g?.nodes ?? []).map((n) => n?.id));
    if (g?.v !== 1 || !Array.isArray(g.nodes) || !Array.isArray(g.edges) || !g.nodes.every((n) => STATES.includes(n?.state) && typeof n.title === "string") || !g.edges.every((e) => ids.has(e?.[0]) && ids.has(e?.[1]))) die("status graph does not match the v1 shape");
    return g;
  }
}
let raw; try { raw = fs.readFileSync(file, "utf8"); } catch { die(`can't read ${file}`); }
const g = await load(raw);
const nodes = g.nodes, idx = new Map(nodes.map((n, i) => [n.id, i]));

// ---- plain list: stream (connected component), then its boxes by depth, with state and what they need ----
if (plain) {
  const depth = nodes.map(() => 0), comp = nodes.map((_, i) => i);
  const find = (i) => (comp[i] === i ? i : (comp[i] = find(comp[i])));
  for (const [a, b] of g.edges) comp[find(idx.get(a))] = find(idx.get(b));
  for (let pass = 0; pass < nodes.length; pass++) for (const [a, b] of g.edges) depth[idx.get(b)] = Math.max(depth[idx.get(b)], depth[idx.get(a)] + 1);
  const label = { done: "done", run: "working", red: "needs you now", red2: "needs you later", wait: "waiting" };
  const one = (s) => String(s).replace(/\s+/g, " ").trim();
  const out = [`Goal: ${one(g.goal)}`];
  if (g.untrusted) out.push("(this session read untrusted content)");
  const streams = [...new Set(nodes.map((_, i) => find(i)))];
  streams.forEach((s, k) => {
    out.push(`Stream ${k + 1}:`);
    nodes.map((n, i) => [n, i]).filter(([, i]) => find(i) === s).sort((x, y) => depth[x[1]] - depth[y[1]]).forEach(([n, i]) =>
      out.push(`${"  ".repeat(depth[i] + 1)}- ${n.doer}: ${one(n.title)} [${label[n.state]}]${n.state === "red" || n.state === "red2" ? ` needs: ${one(n.needs)}` : ""}`));
  });
  console.log(out.join("\n"));
  process.exit(0);
}

// ---- the card ----
const q = JSON.stringify; // every ui string literal
// Mermaid label text: entity-escape what mermaid or the ui source would read as syntax; plain text only.
const ent = { '"': "quot", "#": "35", "[": "91", "]": "93", "(": "40", ")": "41", "{": "123", "}": "125", "<": "lt", ">": "gt", "|": "124", "\\": "92", "`": "96", "$": "36", "&": "38" };
const lab = (s) => String(s).replace(/[\x00-\x1f\p{Zl}\p{Zp}]+/gu, " ").replace(/[#"[\](){}<>|\\`$&]/g, (c) => `#${ent[c]};`);

const thisProject = (() => { try { return JSON.parse(execFileSync("bb", ["thread", "show", process.env.BB_THREAD_ID ?? "", "--json"], { encoding: "utf8", timeout: 4000, stdio: ["ignore", "pipe", "ignore"] })).thread.projectId; } catch { return null; } })();
// Threads only sees this project: with a known other project, name the session by title instead; unknown, show Threads (harmless).
const threadPart = (id) => {
  let t; try { t = JSON.parse(execFileSync("bb", ["thread", "show", id, "--json"], { encoding: "utf8", timeout: 4000, stdio: ["ignore", "pipe", "ignore"] })).thread; } catch { /* can't tell */ }
  if (t && thisProject && t.projectId !== thisProject) return `Text(${q(`Session in another project: ${String(t.title ?? t.id).slice(0, 120)}`)})`;
  return `Threads([${q(id)}])`;
};

const nodeId = (i) => `n${i}`;
const checkList = (cs, none) => `[${(cs.length ? cs : [{ name: none, status: "untested" }]).map((c) => `{name: ${q(c.name)}, status: ${q(c.status)}${c.note ? `, note: ${q(c.note)}` : ""}}`).join(", ")}]`;
const detail = (n) => `[${[
  n.state === "red" && `Callout(${q(n.needs)}, tone: "bad")`,
  `ctx(${q(n.why)}, ${q(n.sofar)}, ${q(n.needs)}, ${checkList(n.checks, "No checks written yet")})`,
  n.thread && threadPart(n.thread),
].filter(Boolean).join(", ")}]`;

const groups = [["built", "Built", ["done"]], ["now", "Working now", ["run"]], ["you", "Needs you now", ["red"]], ["later", "Later", ["red2", "wait"]]];
const lines = ["flowchart LR"];
for (const [gid, title, states] of groups) {
  const mine = nodes.map((n, i) => [n, i]).filter(([n]) => states.includes(n.state));
  if (!mine.length) continue;
  lines.push(`  subgraph ${gid}["${title}"]`);
  for (const [n, i] of mine) lines.push(`    ${nodeId(i)}["${lab(n.doer)}<br/>${lab(n.title)}${n.state === "run" ? "<br/>⟳ working" : ""}"]`);
  lines.push("  end");
}
for (const [a, b] of g.edges) lines.push(`  ${nodeId(idx.get(a))} --> ${nodeId(idx.get(b))}`);
lines.push(
  "  classDef done fill:#1f7a3a,color:#fff,stroke:#1f7a3a",
  "  classDef run fill:#1d4ed8,color:#fff,stroke:#1d4ed8",
  "  classDef red fill:#b42318,color:#fff,stroke:#b42318",
  "  classDef red2 fill:#fff,color:#b42318,stroke:#b42318,stroke-dasharray:4",
  "  classDef wait fill:#fff,color:#555,stroke:#999",
);
for (const s of STATES) { const ids = nodes.map((n, i) => n.state === s && nodeId(i)).filter(Boolean); if (ids.length) lines.push(`  class ${ids.join(",")} ${s}`); }

const n = (s) => nodes.filter((x) => x.state === s).length;
const you = n("red"), later = n("red2");
const body = [
  g.untrusted && `Badge("read untrusted content", tone: "warn")`,
  `Details("The goal", [Text(${q(g.goal)})])`,
  `Details("Done when", [Acceptance(${checkList(g.doneWhen, "No done-when written yet")})])`,
  `Diagram(${q(lines.join("\n"))}, {${nodes.map((x, i) => `${nodeId(i)}: ${detail(x)}`).join(", ")}})`,
  // Needs you = the red boxes now; red2 (needs him later) is a note, not part of the count: it can't be acted on yet.
  `Row([Metric("Needs you now", ${q(String(you))}${later ? `, note: ${q(`${later} more later`)}` : ""}, tone: ${q(you ? "bad" : "good")}), Metric("Working now", ${q(String(n("run")))}), Metric("Done", ${q(`${n("done")} of ${nodes.length}`)})])`,
  `Text("Green done · blue working · solid red needs you now · dashed red needs you later · grey waiting")`,
].filter(Boolean);

console.log("```ui");
console.log(`ctx = (why, sofar, you, checks) => Stack([KeyValue([["Why it exists", why], ["What happened so far", sofar], ["What it needs from you", you]]), Details("How it's verified", [Acceptance(checks)])])`);
console.log(`Card(${q(g.title ?? "Status")}, [\n  ${body.join(",\n  ")}\n])`);
console.log("```");
