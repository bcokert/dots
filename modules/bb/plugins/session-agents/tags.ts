// The session tags (group, spawner, priority, tier), polled once by the always-mounted overlay in app.tsx and shared
// from here: the graph page and the nav badge read them without polling again. Module state, so every slot of the
// plugin (one bundle) sees the same map.
import { useSyncExternalStore } from "react";
import type { Meta } from "./derive";

let current: ReadonlyMap<string, Meta> = new Map();
const listeners = new Set<() => void>();
export const publishTags = (next: ReadonlyMap<string, Meta>) => { current = next; for (const l of listeners) l(); };
export const useTags = (): ReadonlyMap<string, Meta> =>
  useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, () => current);
