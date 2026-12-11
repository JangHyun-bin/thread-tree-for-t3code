import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { msg, useMessages } from "gt-react";

import { toastManager } from "../components/ui/toast";
import { newThreadId } from "../lib/utils";
import { waitForThreadShell } from "../state/entities";
import { threadEnvironment, threadForkProjection } from "../state/threads";
import { useAtomQueryRunner } from "../state/use-atom-query-runner";
import { useOrchestrationCommand } from "../state/use-orchestration-command";

export type DuplicateThreadAvailability = "available" | "empty" | "unavailable";

export function useDuplicateThread() {
  const m = useMessages();
  const readRuns = useAtomQueryRunner(threadForkProjection, {
    refresh: true,
    reportFailure: false,
  });
  const fork = useOrchestrationCommand(threadEnvironment.forkFromRun, { reportFailure: false });

  const availability = async (
    thread: EnvironmentThreadShell,
  ): Promise<DuplicateThreadAvailability> => {
    if (thread.latestRun === null) return "empty";
    const result = await readRuns(
      {
        environmentId: thread.environmentId,
        input: { threadId: thread.id, fields: ["runs"] },
      },
      { signal: AbortSignal.timeout(2500) },
    );
    if (result._tag === "Failure") return "unavailable";
    return result.value.runs.some((run) => run.status === "completed" && run.checkpointId !== null)
      ? "available"
      : "empty";
  };

  const duplicate = async (source: EnvironmentThreadShell) => {
    const target = scopeThreadRef(source.environmentId, newThreadId());
    const result = await fork({
      environmentId: source.environmentId,
      input: {
        sourceThreadId: source.id,
        targetThreadId: target.threadId,
        runId: null,
        title: m(msg`${{ title: source.title }} fork`),
      },
    });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        toastManager.add({
          type: "error",
          title: m(msg("Could not duplicate thread")),
          description: thrownErrorMessage(squashAtomCommandFailure(result), m) ?? undefined,
        });
      }
      return null;
    }
    if (await waitForThreadShell(target)) return target;
    toastManager.add({
      type: "warning",
      title: m(
        msg(
          "The fork was created, but its thread data did not reach this client. Reconnect and try opening it from the sidebar.",
        ),
      ),
    });
    return null;
  };
  return { availability, duplicate };
}
