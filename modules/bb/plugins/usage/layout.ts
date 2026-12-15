// Pure layout for the 5-hour window bar: where each group and child sits on a 0-100 scale. Groups run end to end, and
// the children of a group run end to end inside it, so every segment lines up with the main bar and the breakdown rows.
export type LayoutGroup = { key: string; share: number; children: { share: number }[] };
export type Seg = { gi: number; ci: number; offset: number; width: number };
export type WindowLayout = {
  groups: { offset: number; width: number }[]; // one per group
  segs: Seg[]; // every child, in bar order (the order the arrow keys step through)
  end: number; // where the last segment ends: the used %
};

export function layoutWindow(groups: LayoutGroup[]): WindowLayout {
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  const segs: Seg[] = [];
  const gs: { offset: number; width: number }[] = [];
  let at = 0;
  groups.forEach((g, gi) => {
    const start = at;
    g.children.forEach((c, ci) => {
      const offset = clamp(at, 0, 100);
      const width = clamp(c.share, 0, 100 - offset);
      segs.push({ gi, ci, offset, width });
      at += c.share;
    });
    const o = clamp(start, 0, 100);
    gs.push({ offset: o, width: clamp(at - start, 0, 100 - o) });
  });
  return { groups: gs, segs, end: clamp(at, 0, 100) };
}
