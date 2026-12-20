import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { resolveThreadListRowStatus } from "@t3tools/client-runtime/state/thread-status";
import * as Schema from "effect/Schema";
import { buildSidebarForkTree } from "./forkTree";

const Placement = Schema.Struct({ project: Schema.String, task: Schema.String });
export const Assignments = Schema.Record(Schema.String, Placement);
export type Assignments = typeof Assignments.Type;
export type Placement = typeof Placement.Type;
const TaskFile = Schema.Struct({ version: Schema.Literal(1), assignments: Assignments });

export const MAX_TASK_NAME = 80;
export const MAX_TASK_FILE_BYTES = 2_000_000;
export const taskName = (value: string) => value.trim().replace(/\s+/gu, " ").normalize("NFC");

const decodeTaskFile = Schema.decodeSync(Schema.fromJsonString(TaskFile));

export function readTaskFile(text: string): Assignments {
  const { assignments } = decodeTaskFile(text);
  const entries = Object.entries(assignments);
  if (!entries.length) throw new Error("Empty task layout");
  for (const [key, { project, task }] of entries) {
    const i = key.indexOf(":");
    if (
      i < 1 ||
      key.length === i + 1 ||
      !project.startsWith(key.slice(0, i + 1)) ||
      project.length <= i + 1 ||
      !task ||
      task.length > MAX_TASK_NAME ||
      task !== taskName(task) ||
      /[\u0000-\u001f\u007f]/u.test(key + project + task)
    ) {
      throw new Error("Invalid task assignment");
    }
  }
  return assignments;
}

export const projectRowId = (project: string) => "tasks:project:" + project;
export const taskRowId = ({ project, task }: Placement) =>
  "tasks:group:" + JSON.stringify([project, task]);

export interface TaskMember {
  readonly key: string;
  readonly thread: EnvironmentThreadShell;
  readonly placement: Placement;
  readonly progress: "attention" | "working" | "answered" | "idle";
  readonly history: boolean;
  readonly pinned: boolean;
}

export interface Totals {
  total: number;
  working: number;
  attention: number;
  answered: number;
  pinned: number;
  history: number;
}

const counts = (): Totals => ({
  total: 0,
  working: 0,
  attention: 0,
  answered: 0,
  pinned: 0,
  history: 0,
});
function add(to: Totals, member: TaskMember) {
  to.total++;
  if (member.progress !== "idle") to[member.progress]++;
  if (member.history) to.history++;
  if (member.pinned) to.pinned++;
}

function progressOf(thread: EnvironmentThreadShell): TaskMember["progress"] {
  switch (resolveThreadListRowStatus(thread)) {
    case "input":
    case "approval":
    case "request":
    case "failed":
    case "limited":
      return "attention";
    case "preparing":
    case "working":
    case "waiting":
      return "working";
    case "ready":
      return thread.latestRun?.status === "completed" ? "answered" : "idle";
    default:
      return "idle";
  }
}

// An assignment changes only the visual path. Project scope, commands and file operations
// always use the shell. A fork inherits only within its source project and environment.
export function indexTasks(
  threads: readonly EnvironmentThreadShell[],
  assignments: Assignments,
  history: ReadonlySet<string>,
  projectNames: ReadonlyMap<string, string>,
) {
  const members = new Map<string, TaskMember>();
  const names = new Map<string, Set<string>>();
  const totals = counts();
  const parentFirst = buildSidebarForkTree(threads);
  for (const { key, parentKey, thread } of parentFirst.values()) {
    const parent = parentKey === null ? undefined : members.get(parentKey);
    const source = `${thread.environmentId}:${thread.projectId}`;
    const selected = assignments[key];
    const inherited = parent?.thread.projectId === thread.projectId ? parent.placement : undefined;
    const placement =
      selected?.project.startsWith(thread.environmentId + ":") &&
      (selected.project === source || projectNames.has(selected.project)) &&
      selected.task
        ? selected
        : thread.group?.name
          ? { project: source, task: thread.group.name }
          : (inherited ?? { project: source, task: "" });
    if (placement.task) {
      const tasks = names.get(placement.project) ?? new Set<string>();
      tasks.add(placement.task);
      names.set(placement.project, tasks);
    }
    const member = {
      key,
      thread,
      placement,
      progress: progressOf(thread),
      history: history.has(key),
      pinned: thread.pinnedAt != null,
    };
    members.set(key, member);
    add(totals, member);
  }
  // A parent's age must not change the order of pins or move an active child down.
  const ordered = threads.map((thread) =>
    members.get(scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)))!,
  );
  return { members, ordered, totals, names };
}

export type TaskFilter = "active" | "pins" | "attention" | "history";
export interface TaskView {
  readonly filter: TaskFilter;
  readonly focus: Placement | null;
}

export function includesMember(member: TaskMember, view: TaskView) {
  if (view.focus && taskRowId(view.focus) !== taskRowId(member.placement)) return false;
  switch (view.filter) {
    case "active":
      return !member.history || member.progress === "attention";
    case "attention":
      return member.progress === "attention";
    case "pins":
      return member.pinned;
    case "history":
      return member.history;
  }
}

export interface TaskBranch {
  readonly kind: "project" | "task";
  readonly id: string;
  readonly placement: Placement;
  readonly totals: Totals;
  readonly expanded: boolean;
  readonly current: boolean;
}

interface TaskGroup {
  placement: Placement;
  totals: Totals;
  children: TaskMember[];
}

export function taskRows(
  index: ReturnType<typeof indexTasks>,
  view: TaskView,
  expanded: Readonly<Record<string, boolean>>,
  currentKey: string | null,
) {
  const projects = new Map<string, { totals: Totals; tasks: Map<string, TaskGroup> }>();
  for (const member of index.ordered) {
    if (!includesMember(member, view)) continue;
    const { project, task } = member.placement;
    let group = projects.get(project);
    if (!group) {
      group = { totals: counts(), tasks: new Map() };
      projects.set(project, group);
    }
    let branch = group.tasks.get(task);
    if (!branch) {
      branch = { placement: member.placement, totals: counts(), children: [] };
      group.tasks.set(task, branch);
    }
    add(group.totals, member);
    add(branch.totals, member);
    branch.children.push(member);
  }

  const active = currentKey === null ? null : index.members.get(currentKey)?.placement;
  const rows: Array<TaskBranch | { kind: "thread"; member: TaskMember; parent: string }> = [];
  const visible: EnvironmentThreadShell[] = [];
  // Temporary views have their own disclosure state. Opening Pins must not unfold the whole inbox.
  for (const [project, { totals, tasks }] of projects) {
    const id = projectRowId(project);
    const current = active?.project === project;
    const open =
      expanded[id] ??
      (current ||
        projects.size === 1 ||
        view.filter === "attention" ||
        view.filter === "pins" ||
        (rows.length === 0 && !projects.has(active?.project ?? "")));
    rows.push({
      kind: "project",
      id,
      placement: { project, task: "" },
      totals,
      expanded: open,
      current,
    });
    if (!open) continue;
    for (const group of tasks.values()) {
      const key = taskRowId(group.placement);
      const here = current && active?.task === group.placement.task;
      const show =
        expanded[key] ??
        (here ||
          tasks.size === 1 ||
          group.totals.attention > 0 ||
          view.filter === "pins" ||
          view.filter === "attention");
      rows.push({
        kind: "task",
        id: key,
        placement: group.placement,
        totals: group.totals,
        expanded: show,
        current: here,
      });
      if (!show) continue;
      for (const member of group.children) {
        rows.push({ kind: "thread", member, parent: key });
        visible.push(member.thread);
      }
    }
  }
  return { rows, visible };
}
