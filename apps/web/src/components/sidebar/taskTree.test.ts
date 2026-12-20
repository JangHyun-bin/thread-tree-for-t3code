import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { makeThreadFixture } from "../../test-fixtures";
import { indexTasks, projectRowId, readTaskFile, taskRowId, taskRows } from "./taskTree";

function thread(id: string, parent?: string, project = "source", environment = "local") {
  return makeThreadFixture({
    id: ThreadId.make(id),
    projectId: ProjectId.make(project),
    environmentId: EnvironmentId.make(environment),
    lineage: {
      rootThreadId: ThreadId.make(parent ?? id),
      parentThreadId: parent ? ThreadId.make(parent) : null,
      relationshipToParent: parent ? "fork" : null,
    },
  });
}

const projects = new Map([
  ["local:source", "Code"],
  ["local:other", "Design"],
]);
const task = { project: "local:other", task: "Navigation" };
const regular = { filter: "active", focus: null } as const;

describe("task layout", () => {
  it("inherits the nearest assignment only within a source project and never moves a workspace", () => {
    const leaf = thread("leaf", "fork");
    const root = thread("root");
    const index = indexTasks(
      [
        leaf,
        thread("fork", "root"),
        root,
        thread("else", "root", "other"),
        thread("root", undefined, "source", "remote"),
        thread("orphan", "absent"),
      ],
      { "local:root": task, "local:leaf": { ...task, task: "Camera" } },
      new Set(),
      projects,
    );
    expect(index.ordered.map((m) => m.placement.task)).toEqual([
      "Camera",
      "Navigation",
      "Navigation",
      "",
      "",
      "",
    ]);
    expect(root.projectId).toBe("source");
    expect(leaf.lineage.parentThreadId).toBe("fork");
    expect(index.members.get("local:fork")?.placement.project).toBe("local:other");
    expect(index.members.size).toBe(6);
  });

  it("counts a pin once, retains history, and keeps attention visible when its branch folds", () => {
    const rows = [
      { ...thread("pin"), pinnedAt: "2026-01-01T00:00:00.000Z" },
      { ...thread("input"), hasPendingUserInput: true },
      { ...thread("running"), remoteWorking: true },
      thread("archive"),
    ];
    const index = indexTasks(
      rows,
      { "local:pin": task, "local:input": task },
      new Set(["local:archive"]),
      projects,
    );
    expect(index.totals).toMatchObject({
      total: 4,
      attention: 1,
      pinned: 1,
      history: 1,
      working: 1,
    });
    const closed = taskRows(index, regular, { [projectRowId(task.project)]: false }, "local:pin");
    expect(closed.rows[0]).toMatchObject({
      kind: "project",
      expanded: false,
      totals: { total: 2, attention: 1 },
    });
    expect(closed.visible.map((t) => t.id)).not.toContain("input");
    for (const [filter, target] of [
      ["attention", "input"],
      ["pins", "pin"],
      ["history", "archive"],
    ] as const) {
      expect(taskRows(index, { filter, focus: null }, {}, null).visible.map((t) => t.id)).toEqual([
        target,
      ]);
    }
    const focused = taskRows(index, { ...regular, focus: task }, {}, null);
    expect(focused.visible.map((t) => t.id)).toEqual(["pin", "input"]);
    expect(focused.rows[1]).toMatchObject({ id: taskRowId(task) });
  });

  it("recovers from missing projects and broken fork links without orphaning rows", () => {
    const index = indexTasks(
      [thread("a", "b"), thread("b", "a")],
      { "local:a": { ...task, project: "local:missing" } },
      new Set(),
      projects,
    );
    expect(taskRows(index, regular, {}, null).visible.map((t) => t.id)).toEqual(["a", "b"]);
    expect(index.members.get("local:a")?.placement.project).toBe("local:source");
  });

  it("accepts scoped layouts and rejects invalid names, versions, and cross-environment paths", () => {
    const assignments = { "local:mcp:id:fork": task };
    const parse = (data: unknown) => readTaskFile(JSON.stringify(data));
    expect(parse({ version: 1, assignments })).toEqual(assignments);
    expect(() => parse({ version: 2, assignments })).toThrow();
    expect(() => parse({ version: 1, assignments: {} })).toThrow();
    for (const entry of [
      { ...task, task: "  " },
      { ...task, task: "a".repeat(81) },
      { ...task, project: "remote:other" },
      { project: "local:", task: "X" },
      "new",
    ]) {
      expect(() => parse({ version: 1, assignments: { "local:key": entry } })).toThrow();
    }
  });
});
