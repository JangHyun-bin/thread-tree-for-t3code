import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { Usage } from "./codex.ts";
import { current, equalPlacement, fingerprint, plan, safeName } from "./organize.ts";
import type { PickRow, Preferences, Scope } from "./organize.ts";
import { revision } from "./snapshot.ts";
import type { Snapshot, Assignments, Placement, Thread } from "./snapshot.ts";

type History = {
  key: string;
  placement?: Placement;
  locked?: boolean;
  reviewed?: string;
  proposal?: PickRow;
};
export type Draft = { items: PickRow[]; usages: Usage[]; created: string };
export type Layout = Preferences & {
  version: 1;
  environment: string;
  undo: History[][];
  draft?: Draft;
};
export type Change =
  | { kind: "apply" | "keep"; keys: string[] }
  | { kind: "assign"; key: string; target: Placement; lock: boolean }
  | { kind: "lock"; key: string; lock: boolean }
  | { kind: "undo" };

export function initial(snapshot: Snapshot, assignments: Assignments = {}): Layout {
  return {
    version: 1,
    environment: snapshot.environment,
    assignments,
    locked: {},
    reviewed: {},
    undo: [],
  };
}

export function combine(runs: PickRow[][]) {
  if (!runs[0]?.length || runs.some((r) => r.length !== runs[0]!.length))
    throw Error("INVALID_OUTPUT");
  return runs[0].map((row, i) => {
    const votes = runs.map((r) => r[i]!);
    if (votes.some((v) => v.key !== row.key || v.fingerprint !== row.fingerprint))
      throw Error("STALE");
    const count = (v: PickRow) =>
      votes.filter((o) => o.action === v.action && equalPlacement(o.after, v.after)).length;
    const best = votes.slice().sort((a, b) => count(b) - count(a))[0]!;
    const split = votes.some(
      (v) => v.action !== best.action || v.after.project !== best.after.project,
    );
    const stats = { agreement: count(best), repeats: votes.length, split };
    if (split) {
      const candidate = votes.find((v) => !equalPlacement(v.before, v.after));
      const reason = candidate
        ? "기존 위치와 ‘" + candidate.after.task + "’ 사이에서 판단이 갈림. 직접 지정 가능."
        : "기존 위치를 유지할지 직접 확인 필요.";
      return { ...row, ...stats, action: "review" as const, after: row.before, reason };
    }
    return { ...best, ...stats };
  });
}

function rowIndex(snapshot: Snapshot) {
  return new Map(snapshot.rows.map((row) => [row.key, row]));
}
function valid(row: Thread, item: PickRow, state: Layout, snap: Snapshot) {
  const before = current(row, state, snap);
  return (
    !state.locked[row.key] &&
    item.fingerprint === fingerprint(row, before) &&
    equalPlacement(before, item.before) &&
    Object.hasOwn(snap.projects, item.after.project) &&
    (item.after.project === row.source ||
      item.after.project === before.project ||
      snap.projects[row.source] === "No project")
  );
}
export function entries(snapshot: Snapshot, state: Layout) {
  const index = rowIndex(snapshot);
  const staged: PickRow[] = [];
  let stale = 0;
  for (const item of state.draft?.items ?? []) {
    const row = index.get(item.key);
    if (row && valid(row, item, state, snapshot)) staged.push(item);
    else if (row && !state.locked[item.key]) stale++;
  }
  return { staged, stale };
}

export function pending(snapshot: Snapshot, state: Layout, scope: Scope) {
  const reviewed = { ...state.reviewed };
  if (scope === "changed") {
    for (const item of entries(snapshot, state).staged) reviewed[item.key] = item.fingerprint;
  }
  return plan(snapshot, { ...state, reviewed }, scope);
}

export function stage(
  snapshot: Snapshot,
  state: Layout,
  items: PickRow[],
  usages: Usage[],
  created = new Date().toISOString(),
): Layout {
  const replaced = new Set(items.map((i) => i.key));
  const preserved = entries(snapshot, state).staged.filter((item) => !replaced.has(item.key));
  return { ...state, draft: { items: [...preserved, ...items], usages, created } };
}

export function change(snapshot: Snapshot, state: Layout, edit: Change): Layout {
  const next = structuredClone(state);
  const index = rowIndex(snapshot);
  const staged = new Map(entries(snapshot, state).staged.map((v) => [v.key, v]));
  const original: History[] = [];
  const remove = new Set<string>();
  function take(key: string) {
    const row = index.get(key);
    if (!row || remove.has(key)) throw Error("STALE");
    original.push({
      key,
      placement: state.assignments[key],
      locked: state.locked[key],
      reviewed: state.reviewed[key],
      proposal: staged.get(key),
    });
    remove.add(key);
    return row;
  }
  if (edit.kind === "undo") {
    const changes = next.undo.pop();
    if (!changes?.length) throw Error("NO_UNDO");
    const restored = new Set(changes.map((c) => c.key));
    if (next.draft) next.draft.items = next.draft.items.filter((v) => !restored.has(v.key));
    for (const c of changes) {
      if (c.placement) next.assignments[c.key] = c.placement;
      else delete next.assignments[c.key];
      if (c.locked) next.locked[c.key] = true;
      else delete next.locked[c.key];
      if (c.reviewed) next.reviewed[c.key] = c.reviewed;
      else delete next.reviewed[c.key];
      if (c.proposal) next.draft?.items.push(c.proposal);
    }
    return next;
  }
  if (edit.kind === "lock" || edit.kind === "assign") {
    const row = take(edit.key);
    if (typeof edit.lock !== "boolean") throw Error("INVALID_EDIT");
    if (edit.kind === "assign") {
      if (
        !edit.target ||
        typeof edit.target.project !== "string" ||
        !Object.hasOwn(snapshot.projects, edit.target.project) ||
        (edit.target.task !== "" && !safeName(edit.target.task))
      )
        throw Error("INVALID_EDIT");
      next.assignments[edit.key] = { project: edit.target.project, task: edit.target.task.trim() };
      next.reviewed[edit.key] = fingerprint(row, next.assignments[edit.key]!);
    } else if (!edit.lock) delete next.reviewed[edit.key];
    if (edit.lock) next.locked[edit.key] = true;
    else delete next.locked[edit.key];
  } else if (edit.kind === "apply" || edit.kind === "keep") {
    if (!Array.isArray(edit.keys) || !edit.keys.length || edit.keys.length > snapshot.rows.length)
      throw Error("INVALID_EDIT");
    for (const key of edit.keys) {
      const row = take(key);
      const item = staged.get(key);
      if (!item) throw Error("STALE");
      if (edit.kind === "apply") {
        if (!["new", "move"].includes(item.action) || !safeName(item.after.task))
          throw Error("INVALID_EDIT");
        next.assignments[key] = item.after;
      }
      next.reviewed[key] = fingerprint(row, current(row, next, snapshot));
    }
  } else throw Error("INVALID_EDIT");
  if (next.draft) next.draft.items = next.draft.items.filter((item) => !remove.has(item.key));
  next.undo = [...next.undo.slice(-9), original];
  return next;
}

export function openLayout(root: string, snapshot: Snapshot) {
  const directory = NodePath.join(root, "Organizer");
  NodeFS.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = NodePath.join(directory, "layout.json");
  const imported = NodePath.join(root, "tasks.json");
  let digest: string | undefined;
  function existing() {
    return NodeFS.existsSync(file) ? NodeFS.readFileSync(file, "utf8") : undefined;
  }
  function read(): Layout {
    const bytes = existing();
    digest = bytes === undefined ? undefined : revision(bytes);
    if (bytes !== undefined) {
      const state = JSON.parse(bytes) as Layout;
      if (
        state.version !== 1 ||
        state.environment !== snapshot.environment ||
        !state.assignments ||
        !state.locked ||
        !state.reviewed ||
        !Array.isArray(state.undo)
      )
        throw Error("INVALID_LAYOUT");
      return state;
    }
    const assignments: Assignments = {};
    if (NodeFS.existsSync(imported)) {
      const data = JSON.parse(NodeFS.readFileSync(imported, "utf8"));
      if (data.version !== 1 || !data.assignments) throw Error("INVALID_LAYOUT");
      for (const [key, p] of Object.entries(data.assignments as Assignments)) {
        if (
          key.startsWith(snapshot.environment + ":") &&
          Object.hasOwn(snapshot.projects, p.project) &&
          typeof p.task === "string"
        )
          assignments[key] = { project: p.project, task: p.task };
      }
    }
    return initial(snapshot, assignments);
  }
  function write(state: Layout) {
    const bytes = existing();
    if (
      state.environment !== snapshot.environment ||
      (bytes === undefined ? undefined : revision(bytes)) !== digest
    )
      throw Error("EXTERNAL_CHANGE");
    const data = JSON.stringify(state);
    const temp = NodePath.join(directory, NodeCrypto.randomUUID() + ".tmp");
    try {
      NodeFS.writeFileSync(temp, data, { mode: 0o600, flag: "wx", flush: true });
      NodeFS.renameSync(temp, file);
      digest = revision(data);
    } finally {
      NodeFS.rmSync(temp, { force: true });
    }
  }
  return { read, write };
}
