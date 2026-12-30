import { it as effectIt } from "@effect/vitest";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  type ProjectReadFileInput,
  ProjectWriteFileError,
  type ProjectWriteFileInput,
} from "@t3tools/contracts/project";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { fileContentRevision } from "@t3tools/shared/fileContentRevision";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { describe, expect, it } from "vite-plus/test";

import { AVAILABLE_CONNECTION_STATE, PrimaryConnectionTarget } from "../connection/model.ts";
import * as EnvironmentRegistry from "../connection/registry.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import type * as RpcSession from "../rpc/session.ts";
import type { EnvironmentProject } from "./models.ts";
import { createProjectEnvironmentAtoms } from "./projectCommands.ts";
import {
  applyWorkspaceEdit,
  createSidebarWorkspaceAtoms,
  decodeWorkspacesFile,
  mergeWorkspaces,
  pinWorkspaceKey,
  planWorkspaceProjects,
  planWorkspaceSections,
  SidebarWorkspacesFileError,
  workspaceContents,
  workspaceProjectKeys,
} from "./sidebarWorkspaces.ts";

const local = EnvironmentId.make("local");
const studio = EnvironmentId.make("studio");

const project = (title: string, workspaceRoot = `/code/${title}`, environmentId = local) => ({
  environmentId,
  id: ProjectId.make(workspaceRoot),
  title,
  workspaceRoot,
  repositoryIdentity: null,
});

const file = (workspaces: readonly unknown[], extra = {}) =>
  JSON.stringify({ ...extra, workspaces });

describe("workspaces.json", () => {
  it("keeps a shared project pin in the chosen workspace and falls back when removed", () => {
    const thread = { id: "t", environmentId: local, projectId: project("api").id, group: null };
    const a = { workspace: { key: "a" }, holds: () => true };
    const b = { workspace: { key: "b" }, holds: () => true };
    expect(pinWorkspaceKey(thread, [a, b], "B")).toBe("b");
    expect(pinWorkspaceKey(thread, [a, b], undefined)).toBe("a");
    expect(
      pinWorkspaceKey(thread, [a, { ...b, workspace: { key: "b", hidden: ["t"] } }], "B"),
    ).toBe("a");
    expect(pinWorkspaceKey(thread, [a, { ...b, holds: () => false }], "B")).toBe("a");
  });

  it("keeps the readable workspaces of a file with bad ones, and none of a file that is not JSON", () => {
    expect(
      decodeWorkspacesFile(
        file([{ name: " Walls ", projects: ["wallpaperX"] }, { projects: ["x"] }, "oops"]),
      ),
    ).toEqual({
      workspaces: [{ name: "Walls", projects: ["wallpaperX"] }],
      pinned: [],
      problem: "partial",
    });
    for (const contents of ['{"workspaces": [', "[]", '{"workspaces": {}}']) {
      expect(decodeWorkspacesFile(contents).problem).toBe("malformed");
      // A save over a file we could not read would lose what the user or an agent wrote.
      expect(applyWorkspaceEdit(contents, { kind: "delete", key: "walls" })).toEqual(
        Result.fail("malformed"),
      );
    }
    expect(decodeWorkspacesFile(null)).toEqual({ workspaces: [], pinned: [], problem: null });
  });

  it("changes only the edited workspace and keeps everything it does not know", () => {
    const contents = file(
      [
        { name: "Walls", color: "teal", projects: ["wallpaperX", "elsewhere"], note: "mine" },
        { broken: true },
      ],
      { version: 7 },
    );
    const edited = applyWorkspaceEdit(contents, {
      kind: "update",
      key: "walls",
      name: "Wallpapers",
      remove: ["wallpaperX"],
      add: ["playlists"],
    });
    expect(JSON.parse(Result.getOrThrow(edited))).toEqual({
      version: 7,
      workspaces: [
        { name: "Wallpapers", color: "teal", projects: ["elsewhere", "playlists"], note: "mine" },
        { broken: true },
      ],
    });
    const other = { kind: "create", name: "WALLS", projects: [] } as const;
    expect(applyWorkspaceEdit(contents, other)).toEqual(Result.fail("exists"));
  });

  it("reorders known pinned threads while preserving pins from another machine", () => {
    const contents = file([], { pinned: ["a", "unknown", "b", "c"] });
    const reordered = applyWorkspaceEdit(contents, {
      kind: "reorder-pinned",
      threadIds: ["c", "a", "b"],
    });
    expect(JSON.parse(Result.getOrThrow(reordered))).toEqual({
      workspaces: [],
      pinned: ["c", "unknown", "a", "b"],
    });
  });

  it("leaves a thread out of one workspace until it is shown or moved there again", () => {
    const contents = file([
      { name: "Work", projects: ["api"], threads: ["t1"] },
      { name: "Home", projects: ["api"], threads: ["t2"] },
    ]);
    const edit = (from: string, change: Parameters<typeof applyWorkspaceEdit>[1]) =>
      Result.getOrThrow(applyWorkspaceEdit(from, change));
    const read = (from: string) => decodeWorkspacesFile(from).workspaces;
    const hide = { kind: "hide-threads", key: "work", threadIds: ["t1"] } as const;

    const hidden = edit(contents, { ...hide, hide: true });
    expect(read(hidden)[0]).toMatchObject({ hidden: ["t1"] });
    expect(read(hidden)[0]).not.toHaveProperty("threads");
    expect(read(hidden)[1]).toMatchObject({ threads: ["t2"] });
    expect(read(edit(hidden, { ...hide, hide: false }))[0]).not.toHaveProperty("hidden");
    const moved = edit(hidden, { kind: "move-threads", key: "work", threadIds: ["t1"] });
    expect(read(moved)[0]).toMatchObject({ threads: ["t1"] });
    expect(read(moved)[0]).not.toHaveProperty("hidden");
  });

  it("merges machines by name", () => {
    const merged = mergeWorkspaces([
      {
        environmentId: local,
        workspaces: [{ name: "Work", projects: ["api", "web"] }],
      },
      {
        environmentId: studio,
        workspaces: [
          { name: "work", projects: ["web", "docs"] },
          { name: "Home", projects: [] },
        ],
      },
    ]);
    expect(merged).toMatchObject([
      {
        key: "work",
        name: "Work",
        projects: ["api", "web", "docs"],
        environmentIds: [local, studio],
      },
      { key: "home", environmentIds: [studio] },
    ]);
  });

  it("matches a project by title, folder or repository", () => {
    const repository = {
      ...project("Checkout"),
      repositoryIdentity: {
        canonicalKey: "github.com/acme/shop",
        locator: { source: "git-remote", remoteName: "origin", remoteUrl: "x" },
        owner: "acme",
        name: "shop",
      } as const,
    };
    const projects = [project("wallpaperX"), project("api", "/srv/api"), repository];
    const keysFor = (...entries: string[]) => [...workspaceProjectKeys(entries, projects)];
    expect(keysFor("WALLPAPERX")).toEqual(["local:/code/wallpaperX"]);
    expect(keysFor("/srv/api/")).toEqual(["local:/srv/api"]);
    expect(keysFor("acme/shop")).toEqual(["local:/code/Checkout"]);
    expect(keysFor("github.com/Acme/Shop")).toEqual(["local:/code/Checkout"]);
    expect(keysFor("", "shop")).toEqual([]);
  });
});

describe("planWorkspaceProjects", () => {
  it("leaves entries for projects this client does not list", () => {
    expect(
      planWorkspaceProjects({
        entries: ["api", "on-another-machine"],
        groups: [
          { projects: [project("api")], ticked: false },
          { projects: [project("web")], ticked: true },
        ],
      }),
    ).toEqual({ remove: ["api"], add: ["web"] });
  });

  it("names a folder when an unticked project has the same title", () => {
    const [one, two] = [project("api", "/one/api"), project("api", "/two/api")];
    expect(
      planWorkspaceProjects({
        entries: ["api"],
        groups: [
          { projects: [one], ticked: true },
          { projects: [two], ticked: false },
        ],
      }),
    ).toEqual({ remove: ["api"], add: ["/one/api"] });
  });

  it("does not widen a row that was already ticked for one of its projects", () => {
    const [root, shop] = [project("repo"), project("shop", "/code/repo/apps/shop")];
    expect(
      planWorkspaceProjects({
        entries: ["shop"],
        groups: [{ projects: [root, shop], ticked: true }],
      }),
    ).toEqual({ remove: [], add: [] });
  });
});

it("takes only the picked sections of a project, and drops them when all of it is picked", () => {
  const [api, web] = [project("api"), project("web")];
  const release = { id: "g1", name: "Release" };
  const groups = (pick: "all" | (typeof release)[] | undefined) => [
    { projects: [api], pick },
    { projects: [web], pick: undefined },
  ];
  const { add } = planWorkspaceSections({ sections: [], groups: groups([release]) });
  expect(add).toEqual([{ project: "api", name: "Release", id: "g1" }]);
  expect(planWorkspaceSections({ sections: add, groups: groups([release]) })).toEqual({
    remove: [],
    add: [],
  });
  expect(planWorkspaceSections({ sections: add, groups: groups("all") }).remove).toEqual(add);

  const { projectKeys, holds } = workspaceContents(
    { projects: ["web"], sections: [...add, { project: "api", name: "by name" }] },
    [api, web],
  );
  const thread = (of: typeof api, group: typeof release | null) => ({
    environmentId: local,
    projectId: of.id,
    group,
  });
  expect(projectKeys.size).toBe(2);
  expect(holds(thread(api, { ...release, name: "Renamed" }))).toBe(true);
  expect(holds(thread(api, { id: "g2", name: "By Name" }))).toBe(true);
  expect(holds(thread(api, null))).toBe(false);
  expect(holds(thread(web, null))).toBe(true);

  const saved = applyWorkspaceEdit(file([{ name: "Work", projects: ["api"] }]), {
    kind: "update",
    key: "work",
    name: "Work",
    remove: ["api"],
    add: [],
    addSections: add,
  });
  expect(decodeWorkspacesFile(Result.getOrThrow(saved)).workspaces).toMatchObject([
    { projects: [], sections: add },
  ]);
});

it("keeps a workspace's icon and notifications through other edits, until they are removed", () => {
  const update = { kind: "update", key: "work", name: "Work", remove: [], add: [] } as const;
  const on = Result.getOrThrow(
    applyWorkspaceEdit(file([{ name: "Work" }]), { ...update, icon: "star", notifications: true }),
  );
  const read = (contents: string) => decodeWorkspacesFile(contents).workspaces[0];
  expect(read(Result.getOrThrow(applyWorkspaceEdit(on, update)))).toMatchObject({
    icon: "star",
    notifications: true,
  });
  const off = read(
    Result.getOrThrow(applyWorkspaceEdit(on, { ...update, icon: null, notifications: false })),
  );
  expect(off).not.toHaveProperty("notifications");
  expect(off).not.toHaveProperty("icon");
});

effectIt.effect("saves into the file as it is now, and refuses to replace a newer edit", () =>
  Effect.gen(function* () {
    let disk: string | null = file([{ name: "Agent", projects: ["api"] }]);
    let editDuringSave = false;
    const session = {
      client: {
        [WS_METHODS.projectsReadFile]: (input: ProjectReadFileInput) =>
          Effect.sync(() => {
            const contents = disk ?? "";
            if (editDuringSave) disk = file([{ name: "Newer", projects: [] }]);
            return {
              relativePath: input.relativePath,
              contents,
              byteLength: contents.length,
              truncated: false,
              exists: disk !== null,
            };
          }),
        // As the server compares: a guarded write never creates a file.
        [WS_METHODS.projectsWriteFile]: (input: ProjectWriteFileInput) =>
          Effect.suspend(() => {
            if (
              input.ifRevisions &&
              (disk === null || !input.ifRevisions.includes(fileContentRevision(disk)))
            ) {
              return Effect.fail(
                new ProjectWriteFileError({
                  cwd: input.cwd,
                  relativePath: input.relativePath,
                  failure: "changed_on_disk",
                }),
              );
            }
            disk = input.contents;
            return Effect.succeed({ relativePath: input.relativePath });
          }),
      },
    } as unknown as RpcSession.RpcSession;
    const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
      target: new PrimaryConnectionTarget({
        environmentId: local,
        label: "Local",
        httpBaseUrl: "https://local.example.test",
        wsBaseUrl: "wss://local.example.test",
      }),
      state: yield* SubscriptionRef.make({
        ...AVAILABLE_CONNECTION_STATE,
        desired: true,
        network: "online" as const,
        phase: "connected" as const,
        attempt: 1,
        generation: 1,
      }),
      session: yield* SubscriptionRef.make(Option.some(session)),
      prepared: yield* SubscriptionRef.make(Option.none()),
      connect: Effect.void,
      disconnect: Effect.void,
      retryNow: Effect.void,
    } as unknown as EnvironmentSupervisor.EnvironmentSupervisor["Service"]);
    const runtime = Atom.runtime(
      Layer.mergeAll(
        Layer.succeed(
          EnvironmentRegistry.EnvironmentRegistry,
          EnvironmentRegistry.EnvironmentRegistry.of({
            run: (_id: EnvironmentId, effect: Effect.Effect<unknown>) =>
              Effect.provideService(
                effect,
                EnvironmentSupervisor.EnvironmentSupervisor,
                supervisor,
              ),
            followStream: (_id: EnvironmentId, stream: Stream.Stream<unknown>) =>
              Stream.provideService(
                stream,
                EnvironmentSupervisor.EnvironmentSupervisor,
                supervisor,
              ),
            stateChanges: () => SubscriptionRef.changes(supervisor.state),
          } as unknown as EnvironmentRegistry.EnvironmentRegistry["Service"]),
        ),
        Layer.succeed(
          SecureRandom.SecureRandom,
          SecureRandom.make((size) => new Uint8Array(size)),
        ),
      ),
    );
    const scratch = { ...project("Scratch", "/scratch"), isScratch: true } as EnvironmentProject;
    const registry = AtomRegistry.make();
    yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
    const workspaces = createSidebarWorkspaceAtoms(runtime, {
      projectsAtom: Atom.make([scratch]),
      connectedEnvironmentIdsAtom: Atom.make([local]),
      primaryEnvironmentIdAtom: Atom.make(local),
      files: createProjectEnvironmentAtoms(runtime, { projectAtom: () => Atom.make(null) }),
    });
    registry.mount(workspaces.stateAtom);
    const create = (name: string) =>
      workspaces.edit.run(registry, {
        environmentId: local,
        input: { kind: "create", name, projects: ["web"] },
      });
    const names = () => registry.get(workspaces.stateAtom).workspaces.map(({ name }) => name);

    yield* create("Mine");
    expect(names()).toEqual(["Agent", "Mine"]);

    editDuringSave = true;
    const refused = yield* Effect.flip(create("Lost"));
    expect(refused).toBeInstanceOf(SidebarWorkspacesFileError);
    editDuringSave = false;
    expect(decodeWorkspacesFile(disk).workspaces.map(({ name }) => name)).toEqual(["Newer"]);

    disk = null;
    yield* create("First");
    expect(names()).toEqual(["First"]);
  }),
);
