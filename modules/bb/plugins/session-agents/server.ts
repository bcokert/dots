// session-agents' server side: its settings, and the `bb session-agents` command that tags sessions (group, spawner,
// priority) as this plugin's thread metadata. The app reads that metadata to lay out the session list (derive.ts).
import { PluginCliError, cliCommand, defineCli, defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { execFile } from "node:child_process";
import { answeredSince, groupKey, leavesNest, tierPlan, type Ctx, type Meta, type Thr, type TurnEvent } from "./derive";
import { clearPublished, countsLine, parseGraph, publish, publishedThreads, readPublished } from "./graph";

export const rpcContract = defineRpcContract({
  // Open todo claims ({ path, list, id, text, doing, thread, claimed }[]) from the todo app's API; [] without a token.
  claims: { input: z.null(), output: z.any() },
  // Every live session's published status graph, [{ thread, publishedAt, graph }]. The only read path for graph text, for the canvas. bb can't tell its caller from the CLI (both are `client`), so agents keep off it by rule, as with `bb thread log`.
  graphs: { input: z.null(), output: z.any() },
});

export default async function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    label: { type: "string", label: "Domain name shown in a session's details card (tap the top-bar chip); not in the session list, there is one bb server (empty: none)", default: "" },
    agentNames: { type: "string", label: "Extra machine names for the agent icons, \"Machine name=agent id\" separated by commas (ids: personal, vidyard, claire, vidyard-clarity, musebouche, retired). The new and old names are built in", default: "" },
    todoUrl: { type: "string", label: "Todo app URL (sessions holding todo claims show as parked)", default: "https://todo.bdon.ca" },
    accessClientId: { type: "string", label: "Cloudflare Access service token: client ID", default: "" },
    accessClientSecret: { type: "string", label: "Cloudflare Access service token: client secret", secret: true },
  });

  // Claims come from the todo app's HTTP API only. Always start, token or not; without one the answer is [] (no marks).
  let warned = false;
  bb.rpc.register(rpcContract, {
    graphs: () => graphs(),
    claims: async () => {
      const { todoUrl, accessClientId, accessClientSecret } = await settings.get();
      if (!accessClientId || !accessClientSecret) {
        if (!warned) { warned = true; bb.log.warn("no Cloudflare Access service token yet (accessClientId / accessClientSecret): no parked marks"); }
        return [];
      }
      const base = String(todoUrl || "https://todo.bdon.ca").replace(/\/+$/, "");
      let res: Response;
      try {
        res = await fetch(`${base}/api/claims`, { redirect: "manual", signal: AbortSignal.timeout(10000), headers: { "CF-Access-Client-Id": String(accessClientId), "CF-Access-Client-Secret": String(accessClientSecret) } });
      } catch (err) {
        throw new Error(`can't reach ${base} (${(err as Error).message})`);
      }
      if (res.status >= 300 && res.status < 400 || res.status === 403 && !res.headers.get("content-type")?.includes("json")) throw new Error(`Cloudflare Access refused this machine's service token for ${base}`);
      if (!res.ok) throw new Error(`todo app answered ${res.status}`);
      const json: unknown = await res.json().catch(() => []);
      return Array.isArray(json) ? json : [];
    },
  });

  // Graphs live in the plugin's KV (not thread metadata, which the list polls). Archiving a session drops its graph: swept on each read.
  const graphs = async () => {
    const live = new Set((await bb.sdk.threads.list({ archived: false })).map((t) => t.id));
    const out: { thread: string; publishedAt: string; graph: unknown }[] = [];
    for (const id of await publishedThreads(bb.storage.kv)) {
      if (!live.has(id)) { await clearPublished(bb.storage.kv, id); continue; }
      const p = await readPublished(bb.storage.kv, id);
      if (p) out.push({ thread: id, ...p });
    }
    return out;
  };

  const str = (description: string) => ({ type: "string", description }) as const;
  const target = (thread: string | undefined, ctx: { threadId?: string }) => {
    const id = thread || ctx.threadId;
    if (!id) throw new PluginCliError("no session to tag", { code: "no_thread", hint: "Run it from a session, or pass --thread <id>." });
    return id;
  };
  const show = (id: string, m: Record<string, unknown> | null | undefined) =>
    `${id}: ${["group", "spawnedBy", "priority", "tier", "reason", "since"].filter((k) => m?.[k] != null).map((k) => `${k}=${JSON.stringify(m![k])}`).join(" ") || "no tags"}\n`;

  // One row of `list`: thread and title always, the tags only when set. Needs-bdon always carries its tier (default 2).
  const listRow = (thread: string, title: string, m: Meta | undefined) => {
    const row: Record<string, string> & { thread: string; title: string } = { thread, title };
    for (const k of ["group", "priority", "tier", "reason", "since", "spawnedBy"] as const) {
      const v = (m as Record<string, unknown> | undefined)?.[k];
      if (v != null && String(v).trim()) row[k] = String(v);
    }
    if (row.priority === "needs-bdon" && !row.tier) row.tier = "2";
    return row;
  };
  const listTags = (r: Record<string, string>) => ["group", "spawnedBy", "priority", "tier", "reason", "since"].filter((k) => r[k] != null).map((k) => `${k}=${JSON.stringify(r[k])}`).join(" ");

  // Needs-bdon marks clear themselves: on Bdon's own next message to the session (after `since`), or when it is archived.
  // The server checks the sessions it knows are marked (seeded from the metadata at start, added by `tag`), because the
  // app only runs while a bb window is open. A relay from another session (`[bb message from thread:`) doesn't count.
  const marked = new Set<string>();
  const clear = (threadId: string) => bb.sdk.threads.updatePluginMetadata({ threadId, remove: ["priority", "reason", "since", "tier"] });
  const sweep = async () => {
    for (const threadId of [...marked]) {
      try {
        const [live] = await bb.sdk.threads.list({ threadIds: [threadId] });
        const m = (await bb.sdk.threads.getPluginMetadata({ threadId })) as unknown as Meta | null;
        if (m?.priority !== "needs-bdon") { marked.delete(threadId); continue; }
        if (!live || live.archivedAt != null) { await clear(threadId); marked.delete(threadId); continue; }
        const events = (await bb.sdk.threads.events.list({ threadId, types: ["client/turn/requested"], order: "desc", limit: "30" })) as unknown as TurnEvent[];
        if (answeredSince(events, m.since)) { await clear(threadId); marked.delete(threadId); }
      } catch (err) { bb.log.warn(`needs-bdon sweep ${threadId}: ${(err as Error).message}`); }
    }
  };
  const sweeper = setInterval(() => void sweep(), 10_000);
  sweeper.unref?.();
  bb.onDispose(() => clearInterval(sweeper));
  void (async () => {
    try {
      const all = await bb.sdk.threads.list({ archived: false });
      for (let i = 0; i < all.length; i += 200) {
        const res = await bb.sdk.threads.experimental_listPluginMetadata({ threadIds: all.slice(i, i + 200).map((t) => t.id) });
        for (const t of res.threads) if ((t.metadata as Meta | undefined)?.priority === "needs-bdon") marked.add(t.threadId);
      }
      await sweep();
    } catch (err) { bb.log.warn(`needs-bdon seed: ${(err as Error).message}`); }
  })();
  // The plugin SDK has no notification call, so the push goes through the CLI: one on the change into needs-bdon.
  const push = async (threadId: string, reason: string | undefined) => {
    const [t] = await bb.sdk.threads.list({ threadIds: [threadId] }).catch(() => []);
    const title = `${String(t?.title ?? t?.titleFallback ?? "A session").trim() || "A session"}: needs you`;
    await new Promise<void>((resolve) => execFile("bb", ["push-notifications", "send", "--title", title, ...(reason ? ["--body", reason] : []), "--thread", threadId], { timeout: 15000 }, (err, _out, stderr) => {
      if (err) bb.log.warn(`needs-bdon push failed: ${stderr || err.message}`);
      resolve();
    }));
  };

  // Every live session and its tags, as derive.ts's context: for snapping group spellings and for child vs sibling.
  const snapshot = async () => {
    const all = await bb.sdk.threads.list({ archived: false });
    const metas = new Map<string, Meta>();
    for (let i = 0; i < all.length; i += 200) {
      const res = await bb.sdk.threads.experimental_listPluginMetadata({ threadIds: all.slice(i, i + 200).map((t) => t.id) });
      for (const t of res.threads) if (t.metadata) metas.set(t.threadId, t.metadata as Meta);
    }
    const threads = new Map<string, Thr & { title: string }>(all.map((t) => [t.id, {
      id: t.id, projectId: t.projectId, parentThreadId: t.parentThreadId ?? null, createdAt: Number(t.createdAt) || undefined,
      title: String(t.title ?? t.titleFallback ?? t.id),
    }]));
    const ctx: Ctx = { thread: (id) => threads.get(id), meta: (id) => metas.get(id), jobMates: () => [] };
    return { threads, metas, ctx };
  };
  /** The spelling a group already has (the most used one), so "Chief of staff" joins "chief-of-staff". */
  const spelling = (g: string, metas: Map<string, Meta>) => {
    const n = new Map<string, number>();
    for (const m of metas.values()) if (typeof m.group === "string" && m.group.trim() && groupKey(m.group) === groupKey(g)) n.set(m.group.trim(), (n.get(m.group.trim()) ?? 0) + 1);
    return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? g.trim();
  };
  // A child tagged into another group is a new job: a sibling of its spawner. It leaves bb's nest (bb's parent cleared)
  // and keeps the spawner as spawnedBy, the group header's backlink. Its spawner can then archive without taking it along.
  const leaveNest = async (threadId: string, parent: string) => {
    await bb.sdk.threads.updatePluginMetadata({ threadId, set: { spawnedBy: parent } });
    await bb.sdk.threads.update({ threadId, parentThreadId: null });
  };

  bb.cli.register(
    defineCli({
      name: "session-agents",
      summary: "Tag sessions so the session list can group, nest and prioritise them",
      commands: {
        tag: cliCommand({
          summary: "Set a session's group, spawner and priority (only the options you pass change)",
          options: {
            thread: str("Session (thread) id; default: the one running this command"),
            group: str("Group name shown as a header in the session list; \"\" clears it. Health gets the red pulse icon"),
            "spawned-by": str("Session that spawned this one; default when --thread is another session: the one running this command. \"\" clears it"),
            priority: str("urgent | blocking | needs-bdon | none: the spawner can't proceed without it (blocking), it fixes something critical (urgent), or it waits on Bdon himself (needs-bdon: pushes one notification, clears on his next message)"),
            tier: str("needs-bdon only: 2 = when I get to it (default, a slow pulse, no notification) | 1 = get my attention now (a faster, brighter pulse and one push notification)"),
            reason: str("Why: the tooltip of the priority mark; for needs-bdon, the second line of the row and the notification text"),
          },
          async run({ options }, ctx) {
            const threadId = target(options.thread, ctx);
            const set: Record<string, string> = {};
            const remove: string[] = [];
            const put = (key: string, v: string | undefined) => {
              if (v === undefined) return;
              if (v.trim()) set[key] = v.trim(); else remove.push(key);
            };
            const snap = options.group?.trim() ? await snapshot() : null;
            put("group", snap ? spelling(options.group!, snap.metas) : options.group);
            const other = threadId !== ctx.threadId && ctx.threadId;
            put("spawnedBy", options["spawned-by"] ?? (other ? ctx.threadId : undefined));
            // Into another group than its bb parent's: it becomes a sibling (below, once the tags are written).
            let leaving: string | null = null;
            if (snap && set.group) {
              const was = snap.metas.get(threadId) ?? {};
              snap.metas.set(threadId, { ...was, group: set.group });
              const parent = snap.threads.get(threadId)?.parentThreadId ?? null;
              if (parent && leavesNest(threadId, snap.ctx)) { leaving = parent; if (options["spawned-by"] === undefined) set.spawnedBy = parent; }
            }
            const before = (await bb.sdk.threads.getPluginMetadata({ threadId })) as unknown as Meta | null;
            let notify = false;
            const tier = options.tier === undefined ? undefined : options.tier.trim();
            if (tier !== undefined && tier !== "1" && tier !== "2") throw new PluginCliError(`unknown tier "${options.tier}"`, { code: "bad_tier", hint: "Use 1 (now) or 2 (when I get to it)." });
            if (options.priority !== undefined) {
              const p = options.priority.trim().toLowerCase();
              if (p === "urgent" || p === "blocking") { set.priority = p; remove.push("since"); }
              else if (p === "needs-bdon") {
                set.priority = p;
                if (before?.priority !== "needs-bdon") set.since = new Date().toISOString();
              } else if (p === "none" || p === "") remove.push("priority", "reason", "since", "tier");
              else throw new PluginCliError(`unknown priority "${options.priority}"`, { code: "bad_priority", hint: "Use urgent, blocking, needs-bdon or none." });
            }
            // The tier belongs to needs-bdon only: set with it (default 2 on entry), kept on a re-tag, dropped with any other priority.
            const goingYou = set.priority === "needs-bdon" || (set.priority === undefined && !remove.includes("priority") && before?.priority === "needs-bdon");
            if (!goingYou) { if (tier !== undefined) throw new PluginCliError("--tier only applies to --priority needs-bdon", { code: "tier_without_needs_bdon" }); if (before?.tier !== undefined) remove.push("tier"); }
            else {
              const plan = tierPlan(before, tier as "1" | "2" | undefined);
              set.tier = plan.tier;
              notify = plan.notify;
            }
            if (options.reason !== undefined && !remove.includes("reason")) put("reason", options.reason);
            if (!Object.keys(set).length && !remove.length) throw new PluginCliError("nothing to tag", { code: "no_options", hint: "Pass --group, --spawned-by, --priority or --reason." });
            // bb refuses duplicate keys (e.g. "tier" from --priority none and from the tier rule): dedupe, and never set and remove one key.
            const drop = [...new Set(remove)].filter((k) => !(k in set));
            await bb.sdk.threads.updatePluginMetadata({ threadId, ...(Object.keys(set).length ? { set } : {}), ...(drop.length ? { remove: drop } : {}) });
            if (leaving) await bb.sdk.threads.update({ threadId, parentThreadId: null });
            const after = (await bb.sdk.threads.getPluginMetadata({ threadId })) as unknown as Meta | null;
            if (after?.priority === "needs-bdon") marked.add(threadId); else marked.delete(threadId);
            if (notify) await push(threadId, after?.reason);
            const note = leaving ? `left ${leaving}'s nest: a sibling in its own group, linked back by spawnedBy\n` : "";
            return { exitCode: 0, stdout: show(threadId, after) + note };
          },
        }),
        list: cliCommand({
          summary: "List every live (not archived) session with its tags",
          options: {
            json: { type: "boolean", description: "A JSON array of {thread, title, group, priority, tier, reason, since, spawnedBy}; fields a session doesn't have are left out" },
            "needs-bdon": { type: "boolean", description: "Only sessions waiting on Bdon (priority needs-bdon)" },
          },
          async run({ options }) {
            const { threads, metas } = await snapshot();
            // A bb child's spawner is its bb parent, which carries no spawnedBy tag.
            const rows = [...threads.values()].map((t) => listRow(t.id, t.title, { ...metas.get(t.id), ...(!metas.get(t.id)?.spawnedBy && t.parentThreadId ? { spawnedBy: t.parentThreadId } : {}) })).filter((r) => !options["needs-bdon"] || r.priority === "needs-bdon");
            if (options.json) return { exitCode: 0, stdout: JSON.stringify(rows) + "\n" };
            return { exitCode: 0, stdout: rows.length ? rows.map((r) => `${r.thread}  ${JSON.stringify(r.title)}  ${listTags(r)}`.trimEnd()).join("\n") + "\n" : "no sessions\n" };
          },
        }),
        tidy: cliCommand({
          summary: "Move every child session tagged into another group than its parent's out of the nest (it becomes a sibling)",
          options: { "dry-run": { type: "boolean", description: "Only list what would move" } },
          async run({ options }) {
            const { threads, ctx: c } = await snapshot();
            const moves = [...threads.values()].filter((t) => t.parentThreadId && leavesNest(t.id, c));
            const lines = moves.map((t) => `${t.id} ${JSON.stringify(t.title)}: leaves ${t.parentThreadId} (${JSON.stringify(threads.get(t.parentThreadId!)?.title ?? "")})`);
            if (!options["dry-run"]) for (const t of moves) await leaveNest(t.id, t.parentThreadId!);
            return { exitCode: 0, stdout: moves.length ? `${options["dry-run"] ? "would move" : "moved"}:\n${lines.join("\n")}\n` : "nothing to move\n" };
          },
        }),
        publish: cliCommand({
          summary: "Publish a session's status graph (the status-graph skill's file) so the canvas and the card read one source",
          description: "The CLI runs in the bb server, which can't see the caller's environment or disk: pass the file's text with --json \"$(cat file)\". Prints counts only.",
          options: {
            json: str("The graph's JSON text (the usual way: --json \"$(cat $BB_THREAD_STORAGE/status-graph.json)\")"),
            thread: str("Session (thread) id; default: the one running this command"),
            clear: { type: "boolean", description: "Remove the session's published graph instead" },
          },
          constraints: [{ kind: "at-most-one", options: ["json", "clear"] }],
          async run({ options }, ctx) {
            const threadId = target(options.thread, ctx);
            if (options.clear) { await clearPublished(bb.storage.kv, threadId); return { exitCode: 0, stdout: `cleared ${threadId}\n` }; }
            if (options.json === undefined) throw new PluginCliError("no graph given", { code: "no_graph", hint: "Pass --json \"$(cat $BB_THREAD_STORAGE/status-graph.json)\"." });
            const res = parseGraph(options.json);
            if (!res.ok) throw new PluginCliError(`invalid status graph:\n${res.errors.map((e) => `  ${e}`).join("\n")}`, { code: "invalid_graph", hint: "Fix the paths above in the file and publish again." });
            const p = await publish(bb.storage.kv, threadId, res.graph);
            return { exitCode: 0, stdout: `published ${threadId}: ${countsLine(p.graph)}\n` };
          },
        }),
        show: cliCommand({
          summary: "Show a session's tags",
          options: { thread: str("Session (thread) id; default: the one running this command") },
          async run({ options }, ctx) {
            const threadId = target(options.thread, ctx);
            // Counts only: no CLI returns a session's graph text (plan: Safety).
            const g = await readPublished(bb.storage.kv, threadId);
            return { exitCode: 0, stdout: show(threadId, await bb.sdk.threads.getPluginMetadata({ threadId })) + (g ? `graph: ${countsLine(g.graph)}, published ${g.publishedAt}\n` : "") };
          },
        }),
      },
    }),
  );
}
