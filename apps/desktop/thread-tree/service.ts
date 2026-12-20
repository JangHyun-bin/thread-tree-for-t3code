import { classify } from "./codex.ts";
import type { Usage } from "./codex.ts";
import { change, entries, openLayout, pending, stage } from "./layout.ts";
import type { Change } from "./layout.ts";
import { current, effort, model, promptFor, validate } from "./organize.ts";
import type { Scope, PickRow } from "./organize.ts";
import { betaLink, conversation, liveDirectory, readSnapshot, revision } from "./snapshot.ts";
import type { ChatLine } from "./snapshot.ts";

const batchSize = 45;
export function createService(root: string, source = liveDirectory(), infer = classify) {
  let snapshot = readSnapshot(source);
  const store = openLayout(root, snapshot);
  let state = store.read();
  let running: AbortController | undefined;
  function refresh(full = false) {
    const next = readSnapshot(source, full ? undefined : snapshot);
    if (next.environment !== state.environment) throw Error("ENVIRONMENT_CHANGED");
    snapshot = next;
  }
  function view() {
    const { staged, stale } = entries(snapshot, state);
    const threads = snapshot.rows.map(
      ({ first: _first, requests: _requests, answer: _answer, ...row }, i) => ({
        ...row,
        current: current(snapshot.rows[i]!, state, snapshot),
        locked: !!state.locked[row.key],
      }),
    );
    const changed = pending(snapshot, state, "changed").candidates.length;
    const eligible = threads.filter((t) => !t.locked).length;
    return {
      model,
      effort,
      projects: snapshot.projects,
      threads,
      changed,
      eligible,
      staged,
      stale,
      usage: state.draft?.usages,
      created: state.draft?.created,
      undo: state.undo.at(-1)?.length ?? 0,
      stamp: revision([state, snapshot.rows.map((t) => t.revision)]),
    };
  }
  function write(next: typeof state) {
    store.write(next);
    state = next;
  }
  return {
    load(full = false) {
      refresh(full);
      return view();
    },
    edit(stamp: string, edit: Change) {
      if (running) throw Error("BUSY");
      if (stamp !== view().stamp) throw Error("STALE");
      const previous = snapshot;
      refresh(true);
      if (edit.kind === "assign" || edit.kind === "lock") {
        const row = snapshot.rows.find((t) => t.key === edit.key);
        if (!row || row.revision !== previous.rows.find((t) => t.key === edit.key)?.revision)
          throw Error("STALE");
      }
      write(change(snapshot, state, edit));
      return view();
    },
    chat(key: string) {
      return conversation(snapshot, key, source);
    },
    link(key: string) {
      return betaLink(snapshot, key);
    },
    cancel() {
      running?.abort();
    },
    async organize(scope: Scope) {
      if (running) throw Error("BUSY");
      if (scope !== "all" && scope !== "changed") throw Error("INVALID_EDIT");
      const controller = new AbortController();
      running = controller;
      try {
        refresh(true);
        const input = pending(snapshot, state, scope);
        if (!input.candidates.length) return view();
        const items: PickRow[] = [];
        const usages: Usage[] = [];
        for (let offset = 0; offset < input.candidates.length; offset += batchSize) {
          const { result, usage } = await infer(
            promptFor(input, offset, batchSize),
            controller.signal,
          );
          if (controller.signal.aborted) throw Error("CANCELLED");
          const batch = {
            ...input,
            candidates: input.candidates.slice(offset, offset + batchSize),
            elements: input.elements.slice(offset, offset + batchSize),
          };
          try {
            items.push(...validate(batch, result));
          } catch {
            throw Error("INVALID_OUTPUT");
          }
          usages.push(usage);
        }
        refresh(true);
        write(stage(snapshot, state, items, usages));
        return view();
      } catch (error) {
        if (controller.signal.aborted) throw Error("CANCELLED", { cause: error });
        throw error;
      } finally {
        running = undefined;
      }
    },
  };
}

export type View = ReturnType<ReturnType<typeof createService>["load"]>;
export type DisplayRow = View["threads"][number];
export type Result<T> = { ok: true; data: T } | { ok: false; error: string };
export type Bridge = {
  load(full: boolean): Promise<Result<View>>;
  edit(stamp: string, edit: Change): Promise<Result<View>>;
  chat(key: string): Promise<Result<ChatLine[]>>;
  open(key: string): Promise<Result<void>>;
  organize(scope: Scope): Promise<Result<View>>;
  cancel(): Promise<Result<void>>;
};
