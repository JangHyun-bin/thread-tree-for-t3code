import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { makeThreadFixture } from "../../test-fixtures";
import { buildSidebarForkTree, visibleSidebarForkRows } from "./forkTree";

function shell(id: string, parent?: string, environment = "local") {
  const threadId = ThreadId.make(id);
  return makeThreadFixture({
    id: threadId,
    environmentId: EnvironmentId.make(environment),
    lineage: {
      rootThreadId: ThreadId.make(parent ?? id),
      parentThreadId: parent === undefined ? null : ThreadId.make(parent),
      relationshipToParent: parent === undefined ? null : "fork",
    },
  });
}

describe("sidebar fork tree", () => {
  it("keeps sibling order and groups descendants even when a child arrives before its parent", () => {
    const tree = buildSidebarForkTree([
      shell("second", "parent"),
      shell("leaf", "first"),
      shell("parent"),
      shell("first", "parent"),
    ]);
    expect([...tree.values()].map(({ thread, depth }) => [thread.id, depth])).toEqual([
      ["parent", 0],
      ["second", 1],
      ["first", 1],
      ["leaf", 2],
    ]);
    expect(visibleSidebarForkRows(tree, new Set(["local:first"])).map((row) => row.key)).toEqual([
      "local:parent",
      "local:second",
      "local:first",
    ]);
  });

  it("keeps a fork visible when its source is filtered out or only exists on another machine", () => {
    const tree = buildSidebarForkTree([
      shell("parent"),
      shell("child", "parent", "remote"),
      shell("orphan", "missing"),
    ]);
    expect([...tree.values()].map((row) => row.parentKey)).toEqual([null, null, null]);
  });

  it("shows every member of a broken lineage once", () => {
    const tree = buildSidebarForkTree([shell("a", "b"), shell("b", "a"), shell("self", "self")]);
    expect(
      [...tree.values()].map(({ key, parentKey, hasChildren }) => [key, parentKey, hasChildren]),
    ).toEqual([
      ["local:self", null, false],
      ["local:a", null, true],
      ["local:b", "local:a", false],
    ]);
  });
});
