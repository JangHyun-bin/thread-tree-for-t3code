import { useGT } from "gt-react";
import {
  ArrowUpRightIcon,
  CheckIcon,
  ChevronRightIcon,
  CircleDashedIcon,
  CircleHelpIcon,
  CrosshairIcon,
  EllipsisIcon,
  FolderClosedIcon,
  FolderOpenIcon,
  HistoryIcon,
  PinIcon,
  XIcon,
} from "lucide-react";
import { useRef, useState } from "react";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Input } from "../ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { toastManager } from "../ui/toast";
import {
  MAX_TASK_FILE_BYTES,
  MAX_TASK_NAME,
  projectRowId,
  readTaskFile,
  taskName,
  type Assignments,
  type TaskBranch,
  type TaskMember,
} from "./taskTree";
import type { TaskTreeController } from "./useSidebarTaskTree";

async function readTaskUpload(file: File) {
  if (file.size > MAX_TASK_FILE_BYTES) throw new Error("File too large");
  return readTaskFile(await file.text());
}

function downloadTasks(assignments: Assignments) {
  const json = JSON.stringify({ version: 1, assignments }, null, 2);
  const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "thread-tree-tasks.json";
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

const iconButton =
  "inline-flex h-7 min-w-6 shrink-0 items-center justify-center gap-1 rounded-md px-1.5 text-xs tabular-nums text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground aria-pressed:bg-sidebar-row-selected aria-pressed:text-sidebar-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring";

export function TaskTreeToolbar({
  tree,
  tasks,
  onMode,
  projects,
}: {
  tree: TaskTreeController;
  tasks: boolean;
  onMode: (tasks: boolean) => void;
  projects: ReadonlyMap<string, string>;
}) {
  const gt = useGT();
  const file = useRef<HTMLInputElement>(null);
  const { totals } = tree.index;
  const { focus, filter } = tree.view;
  const importFile = async (input: File) => {
    try {
      const incoming = await readTaskUpload(input);
      const entries = Object.entries(incoming);
      const matched = entries.filter(([key, placement]) => {
        const member = tree.index.members.get(key);
        return (
          member &&
          (projects.has(placement.project) ||
            placement.project === `${member.thread.environmentId}:${member.thread.projectId}`)
        );
      }).length;
      tree.importTasks(incoming);
      toastManager.add({
        type: matched ? "success" : "info",
        title: gt`Task layout imported`,
        description: gt`Matching threads` + " " + matched + " / " + entries.length,
      });
    } catch {
      toastManager.add({ type: "error", title: gt`Could not read this task layout` });
    }
  };
  return (
    <div className="flex min-w-0 flex-col gap-1 px-1 pt-1">
      <div className="flex min-w-0 flex-wrap items-center gap-0.5">
        <button
          type="button"
          className={cn(iconButton, "font-medium")}
          aria-pressed={tasks && filter === "active"}
          onClick={() => {
            onMode(true);
            tree.changeView("active");
          }}
        >
          {gt`Tasks`}
        </button>
        <button
          type="button"
          className={iconButton}
          aria-pressed={!tasks}
          onClick={() => onMode(false)}
        >
          {gt`Forks`}
        </button>
        {tasks ? (
          <>
            <span className="flex-1" />
            {(
              [
                ["pins", PinIcon, gt`Pinned threads`, totals.pinned],
                ["attention", CircleHelpIcon, gt`Needs attention`, totals.attention],
                ["history", HistoryIcon, gt`Snoozed and settled`, totals.history],
              ] as const
            ).map(([id, Icon, label, count]) => (
              <SharedTooltipTrigger
                key={id}
                label={label}
                render={
                  <button
                    type="button"
                    aria-pressed={filter === id}
                    className={cn(
                      iconButton,
                      id === "attention" && count > 0 && "text-warning-foreground",
                    )}
                    aria-label={label}
                    onClick={() => tree.changeView(filter === id ? "active" : id)}
                  >
                    <Icon className="size-3.5" />
                    {id === "history" ? null : count}
                  </button>
                }
              />
            ))}
            <Menu>
              <MenuTrigger
                render={
                  <Button size="icon-micro" variant="ghost-muted" aria-label={gt`Task layout`} />
                }
              >
                <EllipsisIcon className="size-4" />
              </MenuTrigger>
              <MenuPopup align="end">
                <MenuItem
                  disabled={!tree.undo}
                  onClick={() => tree.undo?.()}
                >{gt`Undo last task change`}</MenuItem>
                <MenuItem onClick={() => file.current?.click()}>{gt`Import task layout`}</MenuItem>
                <MenuItem
                  disabled={!Object.keys(tree.assignments).length}
                  onClick={() => downloadTasks(tree.assignments)}
                >{gt`Export task layout`}</MenuItem>
              </MenuPopup>
            </Menu>
            <input
              type="file"
              hidden
              accept=".json,application/json"
              ref={file}
              onChange={(event) => {
                const selected = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (selected) void importFile(selected);
              }}
            />
          </>
        ) : null}
      </div>
      {tasks && focus ? (
        <SharedTooltipTrigger
          label={gt`Exit focus`}
          render={
            <button
              type="button"
              className="flex h-7 min-w-0 items-center gap-2 rounded-md bg-sidebar-row-active px-2 text-left text-xs font-medium text-sidebar-foreground"
              aria-label={gt`Exit focus`}
              onClick={() => tree.changeView(filter)}
            >
              <CrosshairIcon className="size-3.5 shrink-0" />
              <span className="flex-1 truncate">{focus.task || gt`Unassigned`}</span>
              <XIcon className="size-3.5 shrink-0" />
            </button>
          }
        />
      ) : null}
      {tasks && tree.member ? (
        <TaskPicker key={tree.member.key} member={tree.member} tree={tree} projects={projects} />
      ) : null}
    </div>
  );
}

export function TaskBranchRow({
  row,
  tree,
  projects,
}: {
  row: TaskBranch;
  tree: TaskTreeController;
  projects: ReadonlyMap<string, string>;
}) {
  const gt = useGT();
  const { id, placement, expanded, totals } = row;
  const project = row.kind === "project";
  const label = project
    ? (projects.get(placement.project) ?? gt`Unknown project`)
    : placement.task || gt`Unassigned`;
  const Folder = expanded ? FolderOpenIcon : FolderClosedIcon;
  const stats = [
    [totals.attention, CircleHelpIcon, gt`Needs attention`, "text-warning-foreground"],
    [totals.working, CircleDashedIcon, gt`In progress`, "text-success-foreground"],
    [totals.answered, CheckIcon, gt`Response complete`, "text-sidebar-muted-foreground"],
  ] as const;
  const summary = stats
    .filter(([number]) => number > 0)
    .map(([number, , text]) => text + " " + number)
    .join(", ");
  const focusLabel = gt`Focus on ${{ name: label }}`;
  return (
    <li
      className={cn(
        "group/task-branch flex min-w-0 items-center",
        project ? "mt-2 first:mt-0" : "ms-4 border-s border-sidebar-border ps-1.5",
      )}
    >
      <SharedTooltipTrigger
        label={expanded || !summary ? label : label + " · " + summary}
        render={
          <button
            type="button"
            data-sidebar-row={id}
            data-sidebar-parent={project ? undefined : projectRowId(placement.project)}
            aria-expanded={expanded}
            aria-label={label}
            aria-description={expanded ? undefined : summary}
            onClick={() => tree.toggle(row)}
            className={cn(
              "flex h-8 min-w-0 flex-1 items-center gap-1.5 rounded-md px-1.5 text-left text-sidebar-foreground hover:bg-sidebar-row-hover focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
              project ? "text-sm font-semibold" : "text-sm font-medium",
              row.current && "text-info-foreground",
            )}
          >
            <ChevronRightIcon className={cn("size-3.5 shrink-0", expanded && "rotate-90")} />
            {project ? <Folder className="size-3.5 shrink-0" /> : null}
            <span className="min-w-0 flex-1 truncate">{label}</span>
            {stats.map(([number, Icon, text, color]) =>
              number > 0 && !expanded ? (
                <span
                  key={text}
                  aria-label={text + " " + number}
                  className={cn("flex shrink-0 items-center gap-0.5 text-2xs tabular-nums", color)}
                >
                  <Icon className="size-3" />
                  {number}
                </span>
              ) : null,
            )}
            <span className="shrink-0 px-0.5 text-xs font-normal text-sidebar-muted-foreground tabular-nums">
              {totals.total}
            </span>
          </button>
        }
      />
      {!project && !tree.view.focus ? (
        <SharedTooltipTrigger
          label={focusLabel}
          render={
            <button
              type="button"
              data-sidebar-action-for={id}
              aria-label={focusLabel}
              className={cn(iconButton, "opacity-60 hover:opacity-100 focus-visible:opacity-100")}
              onClick={() => tree.changeView(tree.view.filter, placement)}
            >
              <CrosshairIcon className="size-3.5" />
            </button>
          }
        />
      ) : null}
    </li>
  );
}

export function TaskEmptyState({ tree }: { tree: TaskTreeController }) {
  const gt = useGT();
  return (
    <li className="flex flex-col items-center gap-2 px-3 py-6 text-center text-xs text-sidebar-muted-foreground">
      {tree.view.filter === "attention"
        ? gt`Nothing needs your attention`
        : gt`No threads in this view`}
      {tree.view.filter !== "active" ? (
        <Button variant="ghost-muted" size="sm" onClick={() => tree.changeView("active")}>
          {gt`Back to tasks`}
        </Button>
      ) : null}
    </li>
  );
}

function TaskPicker({
  member,
  tree,
  projects,
}: {
  member: TaskMember;
  tree: TaskTreeController;
  projects: ReadonlyMap<string, string>;
}) {
  const gt = useGT();
  const [project, setProject] = useState(member.placement.project);
  const [name, setName] = useState(member.placement.task);
  const task = taskName(name);
  const options = [...projects].filter(([key]) =>
    key.startsWith(member.thread.environmentId + ":"),
  );
  if (!projects.has(project)) options.push([project, gt`Unknown project`]);
  const names = [...(tree.index.names.get(project) ?? [])];
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) tree.cancel();
      }}
    >
      <DialogPopup className="sm:max-w-md">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            if (task && task.length <= MAX_TASK_NAME) tree.assign(member.key, { project, task });
          }}
        >
          <DialogHeader>
            <DialogTitle>{gt`Assign task`}</DialogTitle>
            <DialogDescription>{member.thread.title}</DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-3">
              <p className="text-xs text-muted-foreground">{gt`Only the sidebar on this device changes. Files and fork history stay in place.`}</p>
              <label className="flex flex-col gap-1.5 text-sm">
                {gt`Project`}
                <select
                  className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                  value={project}
                  onChange={(event) => {
                    setProject(event.currentTarget.value);
                    setName("");
                  }}
                >
                  {options.map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1.5 text-sm">
                {gt`Task name`}
                <Input
                  maxLength={MAX_TASK_NAME}
                  value={name}
                  placeholder={gt`New or existing task`}
                  onChange={(event) => setName(event.currentTarget.value)}
                />
              </label>
              {names.length ? (
                <div className="max-h-44 overflow-y-auto">
                  {names.map((item) => (
                    <button
                      type="button"
                      key={item}
                      onClick={() => setName(item)}
                      className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm hover:bg-accent"
                    >
                      <ArrowUpRightIcon className="size-3.5 shrink-0" />
                      <span className="truncate">{item}</span>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          </DialogPanel>
          <DialogFooter>
            {tree.assignments[member.key] ? (
              <Button
                type="button"
                variant="ghost-muted"
                className="me-auto"
                onClick={() => tree.assign(member.key, null)}
              >{gt`Use default`}</Button>
            ) : null}
            <Button type="button" variant="outline" onClick={tree.cancel}>{gt`Cancel`}</Button>
            <Button
              type="submit"
              disabled={!task || task.length > MAX_TASK_NAME}
            >{gt`Save`}</Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
