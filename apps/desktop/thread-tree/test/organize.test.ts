import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeTest from "node:test";
import { change, combine, initial, openLayout, pending, stage } from "../layout.ts";
import { plan, promptFor, validate } from "../organize.ts";
import { createService } from "../service.ts";
import { betaLink, conversation, excerpt, readSnapshot } from "../snapshot.ts";
import { fixture, response, usage } from "./fixture.ts";

function setup(t: NodeTest.TestContext, count?: number) {
  const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "thread-tree-test-"));
  t.after(() => NodeFS.rmSync(home, { force: true, recursive: true }));
  const { source, root } = fixture(home, count);
  const storage = NodePath.join(root, "Organizer", "layout.json");
  const dbfile = NodePath.join(source, "statev2.sqlite");
  const snapshot = readSnapshot(source);
  const service = createService(root, source, async (text) => response(text));
  const store = openLayout(root, snapshot);
  const prefs = store.read();
  const input = plan(snapshot, prefs, "all");
  const { result } = response(promptFor(input));
  const votes = validate(input, result);
  const draft = stage(snapshot, prefs, votes, [usage]);
  return {
    source,
    root,
    storage,
    dbfile,
    snapshot,
    service,
    store,
    prefs,
    input,
    result,
    votes,
    draft,
  };
}
const first = "env-test:mcp:1",
  second = "env-test:mcp:2";

NodeTest.test(
  "read active and pinned incl. settled pin, exclude archives, deleted, snoozed, settled and child agents",
  (t) => {
    const { snapshot, source } = setup(t);
    NodeAssert.equal(snapshot.rows.length, 13);
    NodeAssert.equal(snapshot.rows.filter((t) => t.pinned).length, 3);
    NodeAssert.deepEqual(
      snapshot.rows.slice(0, 4).map((t) => t.status),
      ["completed", "input", "approval", "running"],
    );
    NodeAssert.equal(snapshot.rows[3]?.parent, first);
    NodeAssert.equal(snapshot.rows[3]?.answer, "");
    for (const n of [7, 8, 9, 10, 11])
      NodeAssert.ok(!snapshot.rows.some((t) => t.key === "env-test:mcp:" + n));
    NodeAssert.deepEqual(
      conversation(snapshot, first, source).map((r) => r.role),
      ["user", "assistant"],
    );
    NodeAssert.equal(betaLink(snapshot, first), "t3code://threads/env-test/mcp%3A1");
    NodeAssert.throws(() => betaLink(snapshot, "env-test:mcp:8"), /STALE/);
    NodeAssert.throws(() => conversation(snapshot, "env-test:mcp:7", source), /STALE/);
  },
);

NodeTest.test(
  "only bounded excerpts reach the prompt; no ids, paths, URLs, credentials, tool messages or incomplete text",
  (t) => {
    const { input } = setup(t);
    const prompt = promptFor(input);
    NodeAssert.doesNotMatch(prompt, /env-test|mcp:|unfinished|agent request/);
    for (const secret of [
      "hf_" + "A".repeat(30),
      "sk-" + "b".repeat(20),
      "ghp_" + "0".repeat(20),
      "access_token=hidden",
      "Authorization: Bearer hidden",
      "API key: hidden",
      "https://sample.test/private?q=hidden",
      "/Users/example/private",
      "mail@example.org",
      "~~~\nprivate\n~~~",
      "[Attached file private.txt]",
      "private_key=hidden",
    ]) {
      NodeAssert.equal(excerpt(secret, 100), "");
    }
    NodeAssert.equal(Array.from(excerpt("이름".repeat(125), 30)).length, 30);
  },
);

NodeTest.test(
  "reject missing, duplicate and unexpected ids, invalid targets and cross-project moves",
  (t) => {
    const { input, result } = setup(t);
    const d = result.decisions;
    NodeAssert.throws(() => validate(input, { decisions: d.slice(1) }));
    NodeAssert.throws(() => validate(input, { decisions: [d[1], ...d.slice(1)] }));
    NodeAssert.throws(() =>
      validate(input, { decisions: [{ ...d[0], id: "unknown" }, ...d.slice(1)] }),
    );
    const attempt = (changes: object) =>
      validate(input, { decisions: [{ ...d[0], ...changes }, ...d.slice(1)] })[0]!;
    for (const changes of [
      { action: "keep" },
      { project: "undefined" },
      { project: "__proto__" },
      { reason: "" },
      { task: "<script>bad</script>" },
      { task: "a\nb" },
      { task: "https://example.org" },
      { project: input.projects.find((p) => p.name === "Field")!.id },
    ]) {
      const item = attempt(changes);
      NodeAssert.equal(item.action, "review");
      NodeAssert.deepEqual(item.after, item.before);
    }
    NodeAssert.equal(attempt({ task: "사용자 경험" }).action, "move");
  },
);

NodeTest.test(
  "bulk Apply is atomic, remembers selected items, and leaves others and the source untouched",
  async (t) => {
    const { service, source, root, storage, dbfile } = setup(t);
    const initial = NodeFS.readFileSync(dbfile);
    const baseline = NodeFS.readFileSync(NodePath.join(root, "tasks.json"));
    const ready = await service.organize("all");
    NodeAssert.equal(ready.changed, 0);
    const staged = NodeFS.readFileSync(storage);
    NodeAssert.throws(() => service.edit(ready.stamp, { kind: "apply", keys: [first, first] }));
    NodeAssert.throws(() =>
      service.edit(ready.stamp, { kind: "apply", keys: [first, "env-test:mcp:3"] }),
    );
    NodeAssert.deepEqual(NodeFS.readFileSync(storage), staged);
    const applied = service.edit(ready.stamp, { kind: "apply", keys: [first] });
    NodeAssert.equal(applied.changed, 0);
    NodeAssert.deepEqual(applied.threads[0]!.current, ready.staged[0]!.after);
    NodeAssert.deepEqual(applied.threads.slice(1), ready.threads.slice(1));
    NodeAssert.equal(NodeFS.statSync(storage).mode & 0o777, 0o600);
    NodeAssert.equal(NodeFS.statSync(NodePath.join(root, "Organizer")).mode & 0o777, 0o700);
    NodeAssert.throws(() => service.edit(ready.stamp, { kind: "apply", keys: [second] }), /STALE/);
    const reopened = createService(root, source);
    const back = reopened.edit(reopened.load().stamp, { kind: "undo" });
    NodeAssert.deepEqual(back.threads, ready.threads);
    NodeAssert.equal(back.staged.length, ready.staged.length);
    NodeAssert.deepEqual(NodeFS.readFileSync(dbfile), initial);
    NodeAssert.deepEqual(NodeFS.readFileSync(NodePath.join(root, "tasks.json")), baseline);
  },
);

NodeTest.test(
  "a new message between review and apply invalidates only its own proposal, including with cached thread metadata",
  async (t) => {
    const { dbfile, service } = setup(t);
    const ready = await service.organize("all");
    const db = new NodeSqlite.DatabaseSync(dbfile);
    db.prepare("INSERT INTO orchestration_v2_projection_messages VALUES(?,?,?,?,?,?,?)").run(
      "mcp:1",
      "run1",
      "message-2",
      "2026-01-04T00:00:00Z",
      "user",
      0,
      JSON.stringify({ text: "새 요청", createdBy: "user" }),
    );
    db.close();
    NodeAssert.throws(
      () => service.edit(ready.stamp, { kind: "apply", keys: [first, second] }),
      /STALE/,
    );
    const updated = service.load(true);
    NodeAssert.equal(updated.stale, 1);
    NodeAssert.equal(updated.changed, 1);
    NodeAssert.equal(updated.undo, 0);
    NodeAssert.deepEqual(updated.threads[1]!.current, ready.threads[1]!.current);
    NodeAssert.ok(updated.staged.every((item) => item.key !== first));
    const newReview = await service.organize("changed");
    NodeAssert.equal(newReview.changed, 0);
    NodeAssert.equal(newReview.stale, 0);
    NodeAssert.equal(newReview.staged.length, ready.staged.length);
  },
);

NodeTest.test(
  "explicit locks survive full review and unlock restores eligibility, keep leaves the layout untouched",
  (t) => {
    const { draft, snapshot, votes } = setup(t);
    const kept = change(snapshot, draft, { kind: "keep", keys: [first] });
    NodeAssert.deepEqual(draft.assignments, kept.assignments);
    NodeAssert.equal(pending(snapshot, kept, "changed").candidates.length, 0);
    const locked = change(snapshot, kept, {
      kind: "assign",
      key: second,
      lock: true,
      target: votes[1]!.after,
    });
    NodeAssert.ok(!pending(snapshot, locked, "all").candidates.some((t) => t.key === second));
    const unlocked = change(snapshot, locked, { kind: "lock", key: second, lock: false });
    NodeAssert.deepEqual(
      pending(snapshot, unlocked, "changed").candidates.map((t) => t.key),
      [second],
    );
    NodeAssert.throws(
      () =>
        change(snapshot, locked, {
          kind: "assign",
          key: first,
          lock: true,
          target: { project: "other", task: "name" },
        }),
      /INVALID_EDIT/,
    );
  },
);
NodeTest.test(
  "agreement distinguishes task wording from action disagreement and rejects unrelated snapshots",
  (t) => {
    const { votes } = setup(t);
    const alternate = structuredClone(votes);
    alternate[0]!.after.task = "다른 표현";
    alternate[1]!.action = "keep";
    alternate[1]!.after = alternate[1]!.before;
    const result = combine([votes, alternate, votes]);
    NodeAssert.equal(result[0]?.agreement, 2);
    NodeAssert.equal(result[0]?.split, false);
    NodeAssert.equal(result[1]?.split, true);
    NodeAssert.equal(result[1]?.action, "review");
    NodeAssert.deepEqual(result[1]?.after, result[1]?.before);
    NodeAssert.equal(result[2]?.agreement, 3);
    alternate[0]!.fingerprint = "different";
    NodeAssert.throws(() => combine([votes, alternate]), /STALE/);
  },
);
NodeTest.test("existing layout has precedence and an external update is never overwritten", (t) => {
  const { snapshot, root, store, storage } = setup(t);
  const other = openLayout(root, snapshot);
  other.read();
  store.write(initial(snapshot));
  NodeAssert.throws(() => other.write(initial(snapshot)), /EXTERNAL_CHANGE/);
  const bytes = NodeFS.readFileSync(storage, "utf8");
  NodeFS.writeFileSync(storage, bytes.replace("env-test", "other"));
  NodeAssert.throws(() => openLayout(root, snapshot).read(), /INVALID_LAYOUT/);
});
NodeTest.test(
  "concurrent runs, edits and cancelled or invalid generations cannot replace a draft",
  async (t) => {
    const { root, source, storage, service } = setup(t);
    const ready = await service.organize("all");
    const before = NodeFS.readFileSync(storage);
    const busy = createService(
      root,
      source,
      async (_p, signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(Error("CANCELLED")), { once: true });
        }),
    );
    const promise = busy.organize("all");
    await NodeAssert.rejects(busy.organize("all"), /BUSY/);
    NodeAssert.throws(() => busy.edit(ready.stamp, { kind: "apply", keys: [first] }), /BUSY/);
    busy.cancel();
    await NodeAssert.rejects(promise, /CANCELLED/);
    const bad = createService(root, source, async () => ({ usage, result: { decisions: [] } }));
    await NodeAssert.rejects(bad.organize("all"), /INVALID_OUTPUT/);
    NodeAssert.deepEqual(NodeFS.readFileSync(storage), before);
  },
);
NodeTest.test(
  "multiple batches commit together, with zero further calls when only unchanged items remain",
  async (t) => {
    const { root, source, storage } = setup(t, 100);
    let calls = 0;
    const service = createService(root, source, async (p) => {
      calls++;
      if (calls === 2) throw Error("USAGE_LIMIT");
      return response(p);
    });
    await NodeAssert.rejects(service.organize("all"), /USAGE_LIMIT/);
    NodeAssert.throws(() => NodeFS.readFileSync(storage), /ENOENT/);
    const view = await service.organize("all");
    NodeAssert.equal(view.staged.length, 95);
    NodeAssert.equal(calls, 5);
    await service.organize("changed");
    NodeAssert.equal(calls, 5);
  },
);
