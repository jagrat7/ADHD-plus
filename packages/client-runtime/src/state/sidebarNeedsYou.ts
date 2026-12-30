import { scopeThreadRef, scopedThreadKey } from "../environment/scoped.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import { ungroupedThreads } from "./threadGroups.ts";
import { isThreadWorking, sortInboxThreadsByReturn } from "./threadInbox.ts";
import { effectiveSnoozed } from "./threadSettled.ts";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
  resolveThreadListStatus,
  resolveThreadRequest,
} from "./threadStatus.ts";

/** The local visit is only for servers that do not track visits; see `resolveThreadLastVisitedAt`. */
export type ReadVisitedAt = (thread: EnvironmentThreadShell) => string | null | undefined;

const keyOf = (thread: Pick<EnvironmentThreadShell, "environmentId" | "id">) =>
  scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));

const isOpenWork = (thread: EnvironmentThreadShell, now: string) =>
  thread.settledOverride !== "settled" && !effectiveSnoozed(thread, { now });

/** Its run ended, well or not, and the user has not opened the thread since. */
function finishedUnread(thread: EnvironmentThreadShell, visitedAt: ReadVisitedAt): boolean {
  const row = { ...thread, lastVisitedAt: visitedAt(thread) };
  if (!hasUnseenCompletion(row)) return false;
  // Background work can hold a thread after its run ends, and an offline one shows its connection.
  return ["ready", "failed", "limited", "action"].includes(resolveThreadListRowStatus(row));
}

/** A failed run needs attention, while a successful completion does not. */
function failedUnread(thread: EnvironmentThreadShell, visitedAt: ReadVisitedAt): boolean {
  const row = { ...thread, lastVisitedAt: visitedAt(thread) };
  if (!hasUnseenCompletion(row)) return false;
  return ["failed", "limited"].includes(resolveThreadListRowStatus(row));
}

/** Which row the open thread keeps in Needs you, fixed for as long as it stays open. */
export interface NeedsYouHold {
  /** The open thread and the filter it was opened under. */
  readonly visit: string | null;
  readonly as: "request" | "failed" | null;
}

export const NO_NEEDS_YOU_HOLD: NeedsYouHold = { visit: null, as: null };

/**
 * The threads the Needs you section lists, requests first. Opening a failed thread reads it and
 * answering a request resolves it, but the open thread stays in the section until the user leaves
 * it, so its row does not move under the pointer. Successful completions stay out of this section.
 */
export function deriveNeedsYou<T extends EnvironmentThreadShell>(input: {
  /** Threads of the current filter that would otherwise list as open or working. */
  readonly listed: readonly T[];
  /** Threads the filter hides. Questions and failed runs still need attention from anywhere. */
  readonly outside: readonly T[];
  readonly openThreadKey: string | null;
  readonly filterKey: string;
  readonly hold: NeedsYouHold;
  readonly visitedAt: ReadVisitedAt;
  readonly returnedAt?: ((thread: T) => number | undefined) | undefined;
}): { readonly threads: readonly T[]; readonly hold: NeedsYouHold } {
  const { openThreadKey, listed, outside } = input;
  const isOpen = (thread: T) => openThreadKey !== null && keyOf(thread) === openThreadKey;
  const openListed = listed.find(isOpen);
  const open = openListed ?? outside.find(isOpen);
  let hold = NO_NEEDS_YOU_HOLD;
  if (open !== undefined) {
    const visit = `${input.filterKey}\n${openThreadKey}`;
    const as =
      resolveThreadRequest(open) !== null
        ? "request"
        : failedUnread(open, input.visitedAt) ||
            (input.hold.visit === visit &&
              input.hold.as === "failed" &&
              ["failed", "limited"].includes(resolveThreadListStatus(open)))
          ? "failed"
          : null;
    hold = input.hold.visit === visit && input.hold.as === as ? input.hold : { visit, as };
  }
  const requests: T[] = [];
  const failed: T[] = [];
  for (const threads of [listed, outside]) {
    for (const thread of threads) {
      if (thread === open) {
        if (hold.as === "request") requests.push(thread);
        else if (hold.as === "failed") failed.push(thread);
      } else if (resolveThreadRequest(thread) !== null) requests.push(thread);
      else if (failedUnread(thread, input.visitedAt)) failed.push(thread);
    }
  }
  const sorted = (threads: readonly T[]) =>
    ungroupedThreads(threads, (flat) => sortInboxThreadsByReturn(flat, input.returnedAt));
  return { threads: [...sorted(requests), ...sorted(failed)], hold };
}

/** The threads that are neither settled nor snoozed. */
export function threadsWithOpenWork<T extends EnvironmentThreadShell>(
  threads: readonly T[],
  now: string,
): T[] {
  return threads.filter((thread) => isOpenWork(thread, now));
}

/** What a tile in the workspace strip reports about a thread, the most urgent first. */
export const THREAD_TILE_STATES = ["needsYou", "failed", "finished", "working"] as const;
export type ThreadTileState = (typeof THREAD_TILE_STATES)[number];

export function threadTileState(
  thread: EnvironmentThreadShell,
  now: string,
  visitedAt: ReadVisitedAt,
): ThreadTileState | null {
  if (!isOpenWork(thread, now)) return null;
  if (resolveThreadRequest(thread) !== null) return "needsYou";
  if (finishedUnread(thread, visitedAt)) {
    const status = resolveThreadListRowStatus({ ...thread, lastVisitedAt: visitedAt(thread) });
    return status === "failed" || status === "limited" ? "failed" : "finished";
  }
  return isThreadWorking(thread) ? "working" : null;
}

export type WorkspaceSummary<T> = Readonly<Record<ThreadTileState, readonly T[]>>;

/** What each workspace has going on, for the workspace strip. */
export function summarizeWorkspaces<T extends EnvironmentThreadShell>(input: {
  /** Threads the list could show, before any project filter. */
  readonly visible: readonly T[];
  readonly holds: ReadonlyArray<(thread: T) => boolean>;
  /** The one workspace a thread counts in, for a thread put there by hand. */
  readonly placedIn?: ((thread: T) => number | undefined) | undefined;
  readonly isHidden?: ((thread: T, index: number) => boolean) | undefined;
  readonly now: string;
  readonly visitedAt: ReadVisitedAt;
}): readonly WorkspaceSummary<T>[] {
  const summaries = input.holds.map((): Record<ThreadTileState, T[]> => ({
    needsYou: [],
    failed: [],
    finished: [],
    working: [],
  }));
  for (const thread of input.visible) {
    const state = threadTileState(thread, input.now, input.visitedAt);
    if (state === null) continue;
    const placed = input.placedIn?.(thread);
    summaries.forEach((summary, index) => {
      if (
        placed === undefined
          ? input.holds[index]!(thread) && !input.isHidden?.(thread, index)
          : index === placed
      )
        summary[state].push(thread);
    });
  }
  return summaries;
}
