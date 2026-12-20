import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useStableCallback } from "../../hooks/useStableCallback";
import {
  Assignments,
  includesMember,
  indexTasks,
  projectRowId,
  taskRowId,
  taskRows,
  type Placement,
  type TaskBranch,
  type TaskFilter,
  type TaskView,
} from "./taskTree";

const Disclosures = Schema.Record(Schema.String, Schema.Boolean);
const INITIAL: TaskView = { filter: "active", focus: null };
const EMPTY: readonly EnvironmentThreadShell[] = [];

export function useSidebarTaskTree(input: {
  enabled: boolean;
  threads: readonly EnvironmentThreadShell[];
  history: ReadonlySet<string>;
  projectNames: ReadonlyMap<string, string>;
  routeKey: string | null;
}) {
  const [assignments, save] = useLocalStorage<Assignments, Assignments>(
    "thread-tree:assignments:v1",
    {},
    Assignments,
  );
  const [expanded, remember] = useLocalStorage("thread-tree:expanded:v1", {}, Disclosures);
  const [previous, setPrevious] = useState<Assignments | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [view, setView] = useState<TaskView>(INITIAL);
  const [temporary, setTemporary] = useState<typeof Disclosures.Type>({});
  const [observed, setObserved] = useState<string | null>(null);
  const index = indexTasks(
    input.enabled ? input.threads : EMPTY,
    assignments,
    input.history,
    input.projectNames,
  );
  const selected = input.routeKey === null ? null : index.members.get(input.routeKey);
  const route = selected ? selected.key + "/" + taskRowId(selected.placement) : null;
  const changeView = (filter: TaskFilter, focus: Placement | null = null) => {
    setView({ filter, focus });
    setTemporary({});
  };
  const normal = view.filter === "active" && !view.focus;
  // A jump from search, a shortcut, or another sidebar mode reveals its destination.
  // Keep local folds untouched until the user chooses to toggle that branch.
  const reveal = (placement: Placement) => ({
    [projectRowId(placement.project)]: true,
    [taskRowId(placement)]: true,
  });
  if (observed !== route) {
    setObserved(route);
    if (selected) {
      if (!includesMember(selected, view)) {
        setView({ filter: selected.history ? "history" : "active", focus: null });
        setTemporary(reveal(selected.placement));
      } else {
        setTemporary({ ...temporary, ...reveal(selected.placement) });
      }
    }
  }
  if (view.focus && !index.ordered.some((member) => includesMember(member, view))) {
    changeView("active");
  }

  const tree = taskRows(index, view, { ...(normal ? expanded : {}), ...temporary }, input.routeKey);
  const toggle = (row: TaskBranch) => {
    if (normal) remember((old) => ({ ...old, [row.id]: !row.expanded }));
    setTemporary({ ...temporary, [row.id]: !row.expanded });
  };
  const commit = (next: Assignments) => {
    setPrevious(assignments);
    save(next);
    setEditing(null);
    changeView("active");
  };
  const edit = useStableCallback((key: string) => setEditing(key));
  const assign = (key: string, placement: Placement | null) => {
    const next = { ...assignments };
    if (placement === null) delete next[key];
    else next[key] = placement;
    commit(next);
    const member = index.members.get(key);
    if (member?.history) setView({ filter: "history", focus: null });
    if (placement) setTemporary(reveal(placement));
  };

  return {
    ...tree,
    index,
    assignments,
    view,
    assign,
    edit,
    toggle,
    changeView,
    member: editing === null ? null : index.members.get(editing),
    cancel: () => setEditing(null),
    importTasks: (data: Assignments) => commit({ ...assignments, ...data }),
    undo:
      previous === null
        ? null
        : () => {
            save(previous);
            setPrevious(null);
            changeView("active");
          },
  };
}

export type TaskTreeController = ReturnType<typeof useSidebarTaskTree>;
