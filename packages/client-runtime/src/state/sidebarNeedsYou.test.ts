import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentThreadShell } from "./models.ts";
import {
  deriveNeedsYou,
  NO_NEEDS_YOU_HOLD,
  threadsWithOpenWork,
  summarizeWorkspaces,
} from "./sidebarNeedsYou.ts";
import { partitionThreadList } from "./threadList.ts";

const VISITED = "2026-04-10T09:00:00.000Z";
const FINISHED = "2026-04-10T10:00:00.000Z";
const NOW = "2026-04-10T12:00:00.000Z";

function shell(id: string, fields: Partial<EnvironmentThreadShell> = {}): EnvironmentThreadShell {
  const thread: Partial<EnvironmentThreadShell> = {
    id: ThreadId.make(id),
    environmentId: EnvironmentId.make("local"),
    projectId: ProjectId.make("web"),
    title: id,
    createdAt: "2026-04-10T00:00:00.000Z",
    updatedAt: "2026-04-10T00:00:00.000Z",
    archivedAt: null,
    settledOverride: null,
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: ThreadId.make(id) },
    latestRun: null,
    runtime: null,
    lastVisitedAt: VISITED,
    ...fields,
  };
  return thread as EnvironmentThreadShell;
}

const run = (status: string, completedAt: string | null) =>
  ({ status, completedAt, requestedAt: VISITED }) as EnvironmentThreadShell["latestRun"];
const finished = (id: string, fields: Partial<EnvironmentThreadShell> = {}) =>
  shell(id, { latestRun: run("completed", FINISHED), ...fields });
const failed = (id: string, fields: Partial<EnvironmentThreadShell> = {}) =>
  shell(id, {
    latestRun: run("failed", FINISHED),
    runtime: { status: "failed" } as EnvironmentThreadShell["runtime"],
    ...fields,
  });
const asking = (id: string, fields: Partial<EnvironmentThreadShell> = {}) =>
  shell(id, { hasPendingApprovals: true, ...fields });

const derive = (input: Partial<Parameters<typeof deriveNeedsYou<EnvironmentThreadShell>>[0]>) => {
  const result = deriveNeedsYou({
    listed: [],
    outside: [],
    openThreadKey: null,
    filterKey: "all",
    hold: NO_NEEDS_YOU_HOLD,
    visitedAt: (thread) => thread.lastVisitedAt,
    ...input,
  });
  return { ids: result.threads.map((thread) => thread.id), hold: result.hold };
};

describe("deriveNeedsYou", () => {
  it("lists questions and failed threads, but not successful completions", () => {
    const { ids } = derive({
      listed: [
        shell("idle"),
        finished("done"),
        finished("read", { lastVisitedAt: NOW }),
        asking("approval"),
        shell("subagent", { pendingSubagentRequest: "user_input" }),
        failed("failed"),
      ],
      outside: [finished("done-elsewhere"), asking("asks-elsewhere"), failed("failed-elsewhere")],
    });
    expect(new Set(ids.slice(0, 3))).toEqual(new Set(["approval", "subagent", "asks-elsewhere"]));
    expect(new Set(ids.slice(3))).toEqual(new Set(["failed", "failed-elsewhere"]));
  });

  it("keeps an opened failed thread until the user leaves it, then drops it", () => {
    const opened = derive({ listed: [failed("a")], openThreadKey: "local:a" });
    expect(opened.ids).toEqual(["a"]);
    const read = failed("a", { lastVisitedAt: NOW });
    const visited = derive({ listed: [read], openThreadKey: "local:a", hold: opened.hold });
    expect(visited.ids).toEqual(["a"]);
    // A steady hold keeps the sidebar from rendering again.
    expect(visited.hold).toBe(opened.hold);
    const left = derive({
      listed: [read, shell("b")],
      openThreadKey: "local:b",
      hold: opened.hold,
    });
    expect(left.ids).toEqual([]);
    expect(derive({ listed: [read], openThreadKey: "local:a", hold: left.hold }).ids).toEqual([]);
  });

  it("does not pull in a thread that finishes while it is open, but does once it asks", () => {
    const working = derive({ listed: [shell("a")], openThreadKey: "local:a" });
    const done = derive({
      listed: [finished("a")],
      openThreadKey: "local:a",
      hold: working.hold,
    });
    expect(done.ids).toEqual([]);
    const asks = derive({ listed: [asking("a")], openThreadKey: "local:a", hold: done.hold });
    expect(asks.ids).toEqual(["a"]);
    // A resolved request must not keep a successful completion in Needs you.
    expect(
      derive({ listed: [finished("a")], openThreadKey: "local:a", hold: asks.hold }).ids,
    ).toEqual([]);
  });

  it("does not count settled and snoozed threads as open work", () => {
    const threads = [
      asking("settled", { settledOverride: "settled" }),
      shell("snoozed", { snoozedAt: VISITED, snoozedUntil: "2099-01-01T00:00:00.000Z" }),
      asking("open"),
    ];
    expect(threadsWithOpenWork(threads, NOW)).toEqual([threads[2]]);
  });
});

it("summarizeWorkspaces lists a thread under what happened to it, in each workspace with its project", () => {
  const [web, both] = summarizeWorkspaces({
    visible: [
      asking("ask", { latestRun: run("completed", FINISHED) }),
      finished("done"),
      shell("broke", {
        latestRun: run("failed", FINISHED),
        runtime: { status: "failed" } as EnvironmentThreadShell["runtime"],
      }),
      finished("settled", { settledOverride: "settled" }),
      finished("api", { projectId: ProjectId.make("api") }),
    ],
    holds: [(thread) => thread.projectId === "web", () => true],
    now: NOW,
    visitedAt: (thread) => thread.lastVisitedAt,
  });
  const ids = (threads: readonly EnvironmentThreadShell[]) => threads.map((thread) => thread.id);
  expect(ids(web!.needsYou)).toEqual(["ask"]);
  expect(ids(web!.failed)).toEqual(["broke"]);
  expect(ids(web!.finished)).toEqual(["done"]);
  expect(ids(both!.finished)).toEqual(["done", "api"]);
});

it("lists grouped threads at their own places when groups are flat", () => {
  const group = { id: "g", name: "G" };
  const threads = [
    shell("grouped-old", { createdAt: "2026-04-01T00:00:00.000Z", group }),
    shell("loose", { createdAt: "2026-04-02T00:00:00.000Z" }),
    shell("grouped-new", { createdAt: "2026-04-03T00:00:00.000Z", group }),
    shell("pinned", { pinnedAt: VISITED, group }),
  ];
  const ids = (flatGroups: boolean) => {
    const { pinnedThreads, activeThreads } = partitionThreadList({ threads, now: NOW, flatGroups });
    return [pinnedThreads, activeThreads].map((list) => list.map((thread) => thread.id));
  };
  expect(ids(true)).toEqual([["pinned"], ["grouped-new", "loose", "grouped-old"]]);
  // Mobile still lists groups together.
  expect(ids(false)[1]).toEqual(["loose"]);
  expect(partitionThreadList({ threads, now: NOW, flatGroups: true }).activeThreads[0]).toBe(
    threads[2],
  );
});
