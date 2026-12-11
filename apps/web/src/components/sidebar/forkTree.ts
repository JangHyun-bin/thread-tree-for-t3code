import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

interface SidebarForkRow {
  readonly thread: EnvironmentThreadShell;
  readonly key: string;
  readonly parentKey: string | null;
  readonly depth: number;
  readonly hasChildren: boolean;
}

/** Uses the sidebar's filtered, ordered shells. A missing parent leaves a visible root. */
export function buildSidebarForkTree(threads: readonly EnvironmentThreadShell[]) {
  const byKey = new Map(
    threads.map((thread) => [
      scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
      thread,
    ]),
  );
  const children = new Map<string, string[]>();
  const roots: string[] = [];
  for (const [key, thread] of byKey) {
    const parentId =
      thread.forkedFrom?.type === "run"
        ? thread.forkedFrom.threadId
        : thread.lineage.parentThreadId;
    const parent =
      parentId === null ? null : scopedThreadKey(scopeThreadRef(thread.environmentId, parentId));
    if (parent === null || parent === key || !byKey.has(parent)) {
      roots.push(key);
      continue;
    }
    const siblings = children.get(parent);
    if (siblings) siblings.push(key);
    else children.set(parent, [key]);
  }

  const rows = new Map<string, SidebarForkRow>();
  function visit(root: string) {
    const pending: { key: string; parentKey: string | null; depth: number }[] = [
      { key: root, parentKey: null, depth: 0 },
    ];
    while (pending.length > 0) {
      const node = pending.pop()!;
      if (rows.has(node.key)) continue;
      const forks = children.get(node.key) ?? [];
      rows.set(node.key, {
        ...node,
        thread: byKey.get(node.key)!,
        hasChildren: forks.some((key) => !rows.has(key)),
      });
      for (let index = forks.length - 1; index >= 0; index--) {
        pending.push({ key: forks[index]!, parentKey: node.key, depth: node.depth + 1 });
      }
    }
  }
  for (const key of roots) visit(key);
  // Keep historical or imported rows reachable even if their parent references form a cycle.
  if (rows.size < byKey.size) {
    for (const key of byKey.keys()) {
      if (!rows.has(key)) visit(key);
    }
  }
  return rows;
}

export function visibleSidebarForkRows(
  tree: ReadonlyMap<string, SidebarForkRow>,
  collapsed: ReadonlySet<string>,
) {
  let hiddenBelow = Infinity;
  const rows: SidebarForkRow[] = [];
  for (const row of tree.values()) {
    if (row.depth > hiddenBelow) continue;
    rows.push(row);
    hiddenBelow = collapsed.has(row.key) ? row.depth : Infinity;
  }
  return rows;
}
