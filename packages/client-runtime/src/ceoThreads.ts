import type { EnvironmentThreadShell } from "./state/models.ts";
import { SKILL_MENTION_PATTERN } from "@t3tools/shared/composerInlineTokens";

/** Marks a thread the user turned into a CEO thread. It lives on the thread, so every device sees it. */
export const CEO_THREAD_TAG = "ceo";

export const isCeoThread = (thread: Pick<EnvironmentThreadShell, "tags">) =>
  thread.tags?.includes(CEO_THREAD_TAG) === true;

/** Whether a message invokes the CEO skill, which turns CEO mode on, or off when it is on. */
export const invokesCeoSkill = (text: string) =>
  /^\s*\/ceo(?=\s|$)/.test(text) ||
  [...text.matchAll(SKILL_MENTION_PATTERN)].some((match) => match[2] === CEO_THREAD_TAG);

/** Lists each group's CEO threads first in that group. Expects a group's threads side by side. */
export function ceoThreadsFirst<T extends Pick<EnvironmentThreadShell, "tags" | "group">>(
  threads: readonly T[],
): readonly T[] {
  if (!threads.some((thread) => thread.group && isCeoThread(thread))) return threads;
  const result: T[] = [];
  let groupId: string | undefined;
  let nextCeo = 0;
  for (const thread of threads) {
    if (thread.group?.id !== groupId) {
      groupId = thread.group?.id;
      nextCeo = result.length;
    }
    if (thread.group && isCeoThread(thread)) result.splice(nextCeo++, 0, thread);
    else result.push(thread);
  }
  return result;
}
