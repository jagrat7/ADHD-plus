import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ThreadGroup } from "@t3tools/contracts/orchestrationV2";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { fileContentRevision } from "@t3tools/shared/fileContentRevision";
import { normalizeProjectPathForComparison } from "@t3tools/shared/path";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { msg } from "gt-i18n";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { MarkedText, markedTextEnglish } from "../errors/translatable.ts";
import { request } from "../rpc/client.ts";
import type { EnvironmentProject, EnvironmentThreadShell } from "./models.ts";
import type { createProjectEnvironmentAtoms } from "./projectCommands.ts";
import { createAtomCommandScheduler, createEnvironmentCommand } from "./runtime.ts";

/** Lives in the scratch project's root, where agents can edit it by hand. */
export const WORKSPACES_FILE_NAME = "workspaces.json";

const JsonFile = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown));
const JsonFileText = Schema.fromJsonString(Schema.Unknown, { space: 2 });
const FileEntries = Schema.Struct({
  workspaces: Schema.optional(Schema.Array(Schema.Unknown)),
  pinned: Schema.optional(Schema.Array(Schema.String)),
});
const FileSection = Schema.Struct({
  project: Schema.String,
  name: Schema.String,
  id: Schema.optional(Schema.String),
});
const FileEntry = Schema.Struct({
  name: Schema.Trim.check(Schema.isNonEmpty()),
  icon: Schema.optional(Schema.String),
  notifications: Schema.optional(Schema.Boolean),
  projects: Schema.optional(Schema.Array(Schema.String)),
  sections: Schema.optional(Schema.Array(FileSection)),
  threads: Schema.optional(Schema.Array(Schema.String)),
  hidden: Schema.optional(Schema.Array(Schema.String)),
});
const decodeJsonFile = Schema.decodeUnknownOption(JsonFile);
const encodeJsonFile = Schema.encodeUnknownSync(JsonFileText);
const decodeEntries = Schema.decodeUnknownOption(FileEntries);
const decodeEntry = Schema.decodeUnknownOption(FileEntry);

/** One section (thread group) of a project. The id wins over the name, which can change. */
export type WorkspaceSection = typeof FileSection.Type;

export interface SidebarWorkspaceDefinition {
  readonly name: string;
  /** A Lucide icon name. */
  readonly icon?: string | undefined;
  /** Whether the workspace strip badges it. Off unless the file says so. */
  readonly notifications?: boolean | undefined;
  /** Titles, folder paths or repositories, as written. Some can belong to another machine. */
  readonly projects: readonly string[];
  /** Sections the workspace has without the rest of their project. */
  readonly sections?: readonly WorkspaceSection[] | undefined;
  /** Ids of threads put here one by one, whichever project they are in. */
  readonly threads?: readonly string[] | undefined;
  /** Ids of threads this workspace leaves out, though it has their project. */
  readonly hidden?: readonly string[] | undefined;
}

export interface SidebarWorkspace extends SidebarWorkspaceDefinition {
  /** Folds the name's case, so one workspace spelled two ways stays one. */
  readonly key: string;
  readonly environmentIds: readonly EnvironmentId[];
}

export type SidebarWorkspacesProblem =
  /** The file is not JSON of the expected shape, so nothing in it shows and nothing saves to it. */
  | "malformed"
  /** Some entries have no usable name or projects; the others show. */
  | "partial"
  | "unreadable";

export interface SidebarWorkspacesState {
  readonly workspaces: readonly SidebarWorkspace[];
  /** Threads pinned to the workspace strip, in file order, with the machines whose file has them. */
  readonly pinned: ReadonlyArray<{
    readonly threadId: string;
    readonly environmentIds: readonly EnvironmentId[];
  }>;
  readonly problems: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly problem: SidebarWorkspacesProblem;
  }>;
  /** Every machine's file was read, so a workspace that is not listed no longer exists. */
  readonly complete: boolean;
}

const sectionKey = (section: WorkspaceSection) =>
  JSON.stringify([section.project, section.id ?? null, section.name]);

export const sidebarWorkspaceKey = (name: string) => name.trim().toLowerCase();

interface DecodedFile {
  readonly workspaces: readonly SidebarWorkspaceDefinition[];
  readonly pinned: readonly string[];
  readonly problem: SidebarWorkspacesProblem | null;
}

/** An absent (null) or blank file defines no workspaces. */
export function decodeWorkspacesFile(contents: string | null): DecodedFile {
  if (contents === null || contents.trim() === "")
    return { workspaces: [], pinned: [], problem: null };
  const file = Option.flatMap(decodeJsonFile(contents), decodeEntries);
  if (Option.isNone(file)) return { workspaces: [], pinned: [], problem: "malformed" };
  const entries = file.value.workspaces ?? [];
  const workspaces = entries.flatMap((entry) =>
    Option.match(decodeEntry(entry), {
      onNone: () => [],
      onSome: ({ name, icon, notifications, projects, sections, threads, hidden }) => [
        {
          name,
          ...(icon ? { icon } : {}),
          ...(notifications ? { notifications } : {}),
          projects: projects ?? [],
          ...(sections ? { sections } : {}),
          ...(threads ? { threads } : {}),
          ...(hidden ? { hidden } : {}),
        },
      ],
    }),
  );
  return {
    workspaces,
    pinned: file.value.pinned ?? [],
    problem: workspaces.length < entries.length ? "partial" : null,
  };
}

/** One workspace per name, in file order. The first machine that has it names it. */
export function mergeWorkspaces(
  files: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly workspaces: readonly SidebarWorkspaceDefinition[];
  }>,
): SidebarWorkspace[] {
  const byKey = new Map<
    string,
    {
      name: string;
      icon: string | undefined;
      notifications: boolean;
      projects: Set<string>;
      sections: Map<string, WorkspaceSection>;
      threads: Set<string>;
      hidden: Set<string>;
      ids: Set<EnvironmentId>;
    }
  >();
  for (const { environmentId, workspaces } of files) {
    for (const definition of workspaces) {
      const { name, icon, projects, sections, threads, hidden } = definition;
      const notifications = definition.notifications === true;
      const key = sidebarWorkspaceKey(name);
      const merged = byKey.get(key);
      if (!merged) {
        byKey.set(key, {
          name,
          icon,
          notifications,
          projects: new Set(projects),
          sections: new Map(sections?.map((section) => [sectionKey(section), section])),
          threads: new Set(threads),
          hidden: new Set(hidden),
          ids: new Set([environmentId]),
        });
        continue;
      }
      merged.icon ??= icon;
      merged.notifications ||= notifications;
      for (const thread of threads ?? []) merged.threads.add(thread);
      for (const thread of hidden ?? []) merged.hidden.add(thread);
      merged.ids.add(environmentId);
      for (const project of projects) merged.projects.add(project);
      for (const section of sections ?? []) merged.sections.set(sectionKey(section), section);
    }
  }
  return [...byKey].map(
    ([key, { name, icon, notifications, projects, sections, threads, hidden, ids }]) => ({
      key,
      name,
      ...(icon ? { icon } : {}),
      projects: [...projects],
      ...(sections.size > 0 ? { sections: [...sections.values()] } : {}),
      ...(threads.size > 0 ? { threads: [...threads] } : {}),
      ...(hidden.size > 0 ? { hidden: [...hidden] } : {}),
      ...(notifications ? { notifications } : {}),
      environmentIds: [...ids],
    }),
  );
}

function mergePinned(
  files: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly pinned: readonly string[];
  }>,
): SidebarWorkspacesState["pinned"] {
  const byThreadId = new Map<string, Set<EnvironmentId>>();
  for (const { environmentId, pinned } of files)
    for (const threadId of pinned)
      byThreadId.set(threadId, (byThreadId.get(threadId) ?? new Set()).add(environmentId));
  return [...byThreadId].map(([threadId, ids]) => ({ threadId, environmentIds: [...ids] }));
}

/** The workspace each thread was put in by hand. It wins over the workspaces of the thread's project. */
export function workspaceByThreadId(
  workspaces: readonly SidebarWorkspace[],
): ReadonlyMap<string, SidebarWorkspace> {
  const result = new Map<string, SidebarWorkspace>();
  for (const workspace of workspaces)
    for (const thread of workspace.threads ?? [])
      if (!result.has(thread)) result.set(thread, workspace);
  return result;
}

export type WorkspaceProject = Pick<
  EnvironmentProject,
  "environmentId" | "id" | "title" | "workspaceRoot" | "repositoryIdentity"
>;

const projectKeyOf = (project: Pick<WorkspaceProject, "environmentId" | "id">) =>
  `${project.environmentId}:${project.id}`;

/** Whether a file's project entry names this project: by title, folder path or repository. */
export function workspaceEntryMatches(entry: string, project: WorkspaceProject): boolean {
  const name = entry.trim().toLowerCase();
  if (name === "") return false;
  if (name === project.title.trim().toLowerCase()) return true;
  if (
    normalizeProjectPathForComparison(entry.trim()) ===
    normalizeProjectPathForComparison(project.workspaceRoot)
  )
    return true;
  const repository = project.repositoryIdentity;
  if (!repository) return false;
  return [
    repository.canonicalKey,
    repository.displayName,
    repository.origin?.canonicalKey,
    repository.origin?.displayName,
    repository.owner && repository.name ? `${repository.owner}/${repository.name}` : undefined,
  ].some((candidate) => candidate?.toLowerCase() === name);
}

/** The `environmentId:projectId` keys of the projects a workspace's entries name. */
export function workspaceProjectKeys(
  entries: readonly string[],
  projects: readonly WorkspaceProject[],
): ReadonlySet<string> {
  return new Set(
    projects
      .filter((project) => entries.some((entry) => workspaceEntryMatches(entry, project)))
      .map(projectKeyOf),
  );
}

type SectionThread = Pick<EnvironmentThreadShell, "environmentId" | "projectId" | "group">;

const sectionMatches = (
  section: Pick<WorkspaceSection, "id" | "name">,
  group: Pick<ThreadGroup, "id" | "name">,
) =>
  section.id === undefined
    ? section.name.trim().toLowerCase() === group.name.trim().toLowerCase()
    : section.id === group.id;

export interface WorkspaceContents {
  /** Every project it takes threads from, whole or by section. */
  readonly projectKeys: ReadonlySet<string>;
  /** Whether its projects and sections bring the thread in. Threads placed or left out by hand are not looked at. */
  readonly holds: (thread: SectionThread) => boolean;
}

export function pinWorkspaceKey(
  thread: SectionThread & { readonly id: string },
  memberships: readonly {
    readonly workspace: Pick<SidebarWorkspace, "key" | "hidden">;
    readonly holds: WorkspaceContents["holds"];
  }[],
  savedName: string | undefined,
) {
  const savedKey = savedName === undefined ? undefined : sidebarWorkspaceKey(savedName);
  let first: string | undefined;
  for (const { workspace, holds } of memberships) {
    if (workspace.hidden?.includes(thread.id) || !holds(thread)) continue;
    if (workspace.key === savedKey) return savedKey;
    first ??= workspace.key;
  }
  return first;
}

export function workspaceContents(
  workspace: Pick<SidebarWorkspaceDefinition, "projects" | "sections">,
  projects: readonly WorkspaceProject[],
): WorkspaceContents {
  const whole = workspaceProjectKeys(workspace.projects, projects);
  const sectionsByProject = new Map<string, WorkspaceSection[]>();
  for (const section of workspace.sections ?? []) {
    for (const key of workspaceProjectKeys([section.project], projects)) {
      const listed = sectionsByProject.get(key);
      if (listed) listed.push(section);
      else sectionsByProject.set(key, [section]);
    }
  }
  return {
    projectKeys: new Set([...whole, ...sectionsByProject.keys()]),
    holds: ({ environmentId, projectId, group }) => {
      const key = projectKeyOf({ environmentId, id: projectId });
      if (whole.has(key)) return true;
      return (
        group != null &&
        sectionsByProject.get(key)?.some((section) => sectionMatches(section, group)) === true
      );
    },
  };
}

/**
 * The filter a chosen workspace stands for, or null when its workspace no longer exists. Until every
 * machine's file is read, the entries saved with the choice stand in for it.
 */
export function resolveWorkspaceFilter<
  TGroup extends { readonly memberProjects: readonly WorkspaceProject[] },
>(input: {
  readonly chosen: { readonly name: string | null; readonly projects: readonly string[] };
  readonly state: SidebarWorkspacesState;
  readonly projectsLoaded: boolean;
  readonly groups: readonly TGroup[];
}): {
  readonly workspace: SidebarWorkspace | null;
  /** Rows of the project list the workspace takes a project from. */
  readonly projectGroups: readonly TGroup[];
  /** Null is every project. */
  readonly projectKeys: ReadonlySet<string> | null;
  /** Null holds every thread. */
  readonly holds: WorkspaceContents["holds"] | null;
} | null {
  const { chosen, state, groups } = input;
  if (chosen.name === null)
    return { workspace: null, projectGroups: [], projectKeys: null, holds: null };
  const key = sidebarWorkspaceKey(chosen.name);
  const workspace = state.workspaces.find((candidate) => candidate.key === key) ?? null;
  if (workspace === null && state.complete && input.projectsLoaded) return null;
  const { projectKeys, holds } = workspaceContents(
    workspace ?? chosen,
    groups.flatMap((group) => group.memberProjects),
  );
  return {
    workspace,
    projectGroups: groups.filter((group) =>
      group.memberProjects.some((project) => projectKeys.has(projectKeyOf(project))),
    ),
    projectKeys,
    holds,
  };
}

/**
 * The entry changes that make a workspace hold the ticked projects. `groups` are the rows the user
 * ticks; a row can stand for several projects. Entries that name no listed project are left alone,
 * since they can belong to another machine.
 */
export function planWorkspaceProjects<T extends WorkspaceProject>(input: {
  readonly entries: readonly string[];
  readonly groups: ReadonlyArray<{ readonly projects: readonly T[]; readonly ticked: boolean }>;
}): { readonly remove: readonly string[]; readonly add: readonly string[] } {
  const matches = (entries: readonly string[], project: T) =>
    entries.some((entry) => workspaceEntryMatches(entry, project));
  const unticked = input.groups.flatMap((group) => (group.ticked ? [] : group.projects));
  const remove = input.entries.filter((entry) =>
    unticked.some((project) => workspaceEntryMatches(entry, project)),
  );
  const kept = input.entries.filter((entry) => !remove.includes(entry));
  const add: string[] = [];
  for (const group of input.groups) {
    if (!group.ticked) continue;
    const listed = group.projects.filter((project) => matches(input.entries, project));
    // A row that was already ticked keeps the projects it had, which can be only some of the row's.
    for (const project of listed.length > 0 ? listed : group.projects) {
      if (matches(kept, project) || matches(add, project)) continue;
      const shared = unticked.some((other) => workspaceEntryMatches(project.title, other));
      add.push(shared ? project.workspaceRoot : project.title);
    }
  }
  return { remove, add };
}

/** What a workspace takes from one row of the project list. */
export type WorkspacePick = "all" | ReadonlyArray<Pick<ThreadGroup, "id" | "name">>;

/** The section changes that go with `planWorkspaceProjects`. A row without a pick has nothing. */
export function planWorkspaceSections<T extends WorkspaceProject>(input: {
  readonly sections: readonly WorkspaceSection[];
  readonly groups: ReadonlyArray<{
    readonly projects: readonly T[];
    readonly pick: WorkspacePick | undefined;
  }>;
}): { readonly remove: readonly WorkspaceSection[]; readonly add: readonly WorkspaceSection[] } {
  const isOf = (section: WorkspaceSection, projects: readonly T[]) =>
    projects.some((project) => workspaceEntryMatches(section.project, project));
  const picksOf = (pick: WorkspacePick | undefined) =>
    pick === undefined || pick === "all" ? [] : pick;
  const remove = input.sections.filter((section) =>
    input.groups.some(
      ({ projects, pick }) =>
        isOf(section, projects) && !picksOf(pick).some((group) => sectionMatches(section, group)),
    ),
  );
  const kept = input.sections.filter((section) => !remove.includes(section));
  const add = new Map<string, WorkspaceSection>();
  for (const row of input.groups) {
    const others = input.groups.flatMap((other) => (other === row ? [] : other.projects));
    for (const { id, name } of picksOf(row.pick)) {
      if (
        kept.some((section) => isOf(section, row.projects) && sectionMatches(section, { id, name }))
      )
        continue;
      for (const project of row.projects) {
        const shared = others.some((other) => workspaceEntryMatches(project.title, other));
        const section = { project: shared ? project.workspaceRoot : project.title, name, id };
        add.set(sectionKey(section), section);
      }
    }
  }
  return { remove, add: [...add.values()] };
}

export type WorkspaceEdit =
  | {
      readonly kind: "create";
      readonly name: string;
      readonly projects: readonly string[];
      readonly sections?: readonly WorkspaceSection[];
      readonly icon?: string | null;
      readonly notifications?: boolean;
    }
  | {
      readonly kind: "update";
      readonly key: string;
      readonly name: string;
      readonly remove: readonly string[];
      readonly add: readonly string[];
      readonly removeSections?: readonly WorkspaceSection[];
      readonly addSections?: readonly WorkspaceSection[];
      /** Null removes it. Left as it is when absent. */
      readonly icon?: string | null;
      /** Left as it is when absent. */
      readonly notifications?: boolean;
    }
  | { readonly kind: "delete"; readonly key: string }
  /** Puts threads in one workspace, or with a null key back with their project's. */
  | {
      readonly kind: "move-threads";
      readonly key: string | null;
      readonly threadIds: readonly string[];
    }
  /** Leaves threads out of one workspace, or shows them there again. */
  | {
      readonly kind: "hide-threads";
      readonly key: string;
      readonly hide: boolean;
      readonly threadIds: readonly string[];
    }
  | { readonly kind: "reorder"; readonly keys: readonly string[] }
  /** Reorders the pinned thread ids while preserving pins this client does not know. */
  | { readonly kind: "reorder-pinned"; readonly threadIds: readonly string[] }
  | {
      readonly kind: "pin-threads";
      readonly pin: boolean;
      readonly threadIds: readonly string[];
    };

export type WorkspaceEditRefusal = "malformed" | "exists" | "missing" | "changed";

type EntryThreads = { threads?: readonly string[]; hidden?: readonly string[] };

/** The entry with the threads taken off these lists, and without a list that ends up empty. */
function withoutThreads(
  entry: unknown,
  lists: ReadonlyArray<keyof EntryThreads>,
  threadIds: readonly string[],
): EntryThreads {
  const next = { ...(entry as EntryThreads) };
  for (const list of lists) {
    const kept = (next[list] ?? []).filter((thread) => !threadIds.includes(thread));
    if (kept.length > 0) next[list] = kept;
    else delete next[list];
  }
  return next;
}

/**
 * The file's new text. It edits the parsed JSON in place, so fields and entries this version does
 * not know stay in the file.
 */
export function applyWorkspaceEdit(
  contents: string | null,
  edit: WorkspaceEdit,
): Result.Result<string, WorkspaceEditRefusal> {
  const blank = contents === null || contents.trim() === "";
  const file = blank ? Option.some<Record<string, unknown>>({}) : decodeJsonFile(contents);
  if (Option.isNone(file) || Option.isNone(decodeEntries(file.value)))
    return Result.fail("malformed");
  if (edit.kind === "reorder-pinned") {
    const { pinned = [], ...rest } = file.value as { pinned?: readonly string[] };
    const rank = new Map(edit.threadIds.map((threadId, index) => [threadId, index] as const));
    const ordered = pinned
      .filter((threadId) => rank.has(threadId))
      .sort((left, right) => rank.get(left)! - rank.get(right)!);
    let nextKnown = 0;
    const next = pinned.map((threadId) => (rank.has(threadId) ? ordered[nextKnown++]! : threadId));
    return Result.succeed(
      `${encodeJsonFile(next.length > 0 ? { ...rest, pinned: next } : rest)}\n`,
    );
  }
  if (edit.kind === "pin-threads") {
    const { pinned = [], ...rest } = file.value as { pinned?: readonly string[] };
    const next = edit.pin
      ? [...new Set([...pinned, ...edit.threadIds])]
      : pinned.filter((thread) => !edit.threadIds.includes(thread));
    return Result.succeed(
      `${encodeJsonFile(next.length > 0 ? { ...rest, pinned: next } : rest)}\n`,
    );
  }
  const entries = (file.value.workspaces ?? []) as readonly unknown[];
  const keyOf = (entry: unknown) =>
    Option.match(decodeEntry(entry), {
      onNone: () => null,
      onSome: ({ name }) => sidebarWorkspaceKey(name),
    });
  if (edit.kind === "hide-threads") {
    const next = entries.map((entry) => {
      if (keyOf(entry) !== edit.key) return entry;
      const rest = withoutThreads(
        entry,
        edit.hide ? ["threads", "hidden"] : ["hidden"],
        edit.threadIds,
      );
      return edit.hide ? { ...rest, hidden: [...(rest.hidden ?? []), ...edit.threadIds] } : rest;
    });
    return Result.succeed(`${encodeJsonFile({ ...file.value, workspaces: next })}\n`);
  }
  if (edit.kind === "reorder") {
    const rank = (entry: unknown) => edit.keys.indexOf(keyOf(entry) ?? "");
    const ranked = entries
      .filter((entry) => rank(entry) >= 0)
      .sort((left, right) => rank(left) - rank(right));
    // Entries the caller does not know keep their place.
    const next = entries.map((entry) => (rank(entry) >= 0 ? ranked.shift() : entry));
    return Result.succeed(`${encodeJsonFile({ ...file.value, workspaces: next })}\n`);
  }
  if (edit.kind === "move-threads") {
    const moved = entries.map((entry) => {
      const key = keyOf(entry);
      if (key === null) return entry;
      const { threads = [], ...rest } = withoutThreads(
        entry,
        key === edit.key ? ["threads", "hidden"] : ["threads"],
        edit.threadIds,
      );
      const next = key === edit.key ? [...threads, ...edit.threadIds] : threads;
      return next.length > 0 ? { ...rest, threads: next } : rest;
    });
    return Result.succeed(`${encodeJsonFile({ ...file.value, workspaces: moved })}\n`);
  }
  const target = edit.kind === "create" ? null : edit.key;
  if (edit.kind !== "delete") {
    const key = sidebarWorkspaceKey(edit.name);
    if (key !== target && entries.some((entry) => keyOf(entry) === key))
      return Result.fail("exists");
  }
  if (edit.kind === "update" && !entries.some((entry) => keyOf(entry) === target))
    return Result.fail("missing");
  const next =
    edit.kind === "create"
      ? [
          ...entries,
          {
            name: edit.name,
            ...(edit.icon ? { icon: edit.icon } : {}),
            projects: edit.projects,
            ...(edit.sections?.length ? { sections: edit.sections } : {}),
            ...(edit.notifications ? { notifications: true } : {}),
          },
        ]
      : edit.kind === "delete"
        ? entries.filter((entry) => keyOf(entry) !== target)
        : entries.map((entry) => {
            if (keyOf(entry) !== target) return entry;
            const {
              projects = [],
              sections = [],
              notifications,
              icon,
              ...rest
            } = entry as {
              icon?: string;
              projects?: readonly string[];
              sections?: readonly WorkspaceSection[];
              notifications?: boolean;
            };
            const dropped = new Set(
              [...(edit.removeSections ?? []), ...(edit.addSections ?? [])].map(sectionKey),
            );
            const nextSections = [
              ...sections.filter((section) => !dropped.has(sectionKey(section))),
              ...(edit.addSections ?? []),
            ];
            const kept = projects.filter((project) => !edit.remove.includes(project));
            const nextIcon = edit.icon === undefined ? icon : edit.icon;
            return {
              ...rest,
              name: edit.name,
              ...(nextIcon ? { icon: nextIcon } : {}),
              projects: [...kept, ...edit.add.filter((project) => !kept.includes(project))],
              ...(nextSections.length > 0 ? { sections: nextSections } : {}),
              ...((edit.notifications ?? notifications) ? { notifications: true } : {}),
            };
          });
  return Result.succeed(`${encodeJsonFile({ ...file.value, workspaces: next })}\n`);
}

export class SidebarWorkspacesFileError extends Schema.TaggedError<SidebarWorkspacesFileError>()(
  "SidebarWorkspacesFileError",
  { i18nMessage: MarkedText },
) {
  override get message(): string {
    return markedTextEnglish(this.i18nMessage);
  }
}

const REFUSALS: Record<WorkspaceEditRefusal, MarkedText> = {
  malformed: [msg("workspaces.json is not valid. Fix the file, then save again.")],
  exists: [msg("A workspace with this name already exists.")],
  missing: [msg("This workspace was renamed or removed in workspaces.json.")],
  changed: [msg("workspaces.json changed while saving. Save again.")],
};
const refuse = (reason: WorkspaceEditRefusal) =>
  new SidebarWorkspacesFileError({ i18nMessage: REFUSALS[reason] });

interface FileTarget {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
}

const readInput = (cwd: string) => ({
  cwd,
  relativePath: WORKSPACES_FILE_NAME,
  allowMissing: true,
});

type FileText = { readonly contents: string | null } | "pending" | "unreadable";

const sameFileText = (left: FileText, right: FileText) =>
  left === right ||
  (typeof left === "object" && typeof right === "object" && left.contents === right.contents);

export function createSidebarWorkspaceAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | SecureRandom.SecureRandom | R, E>,
  options: {
    readonly projectsAtom: Atom.Atom<ReadonlyArray<EnvironmentProject>>;
    readonly connectedEnvironmentIdsAtom: Atom.Atom<ReadonlyArray<EnvironmentId>>;
    readonly primaryEnvironmentIdAtom: Atom.Atom<EnvironmentId | null>;
    readonly files: Pick<
      ReturnType<typeof createProjectEnvironmentAtoms<R, E>>,
      "readFile" | "writeFile" | "openScratch"
    >;
  },
) {
  const { files } = options;
  // One JSON string, so project updates that leave the scratch folders alone stop here.
  const targetsKeyAtom = Atom.make((get) => {
    const primary = get(options.primaryEnvironmentIdAtom);
    const targets = get(options.projectsAtom).flatMap((project): FileTarget[] =>
      project.isScratch === true
        ? [{ environmentId: project.environmentId, cwd: project.workspaceRoot }]
        : [],
    );
    return JSON.stringify(
      targets.sort(
        (left, right) =>
          Number(right.environmentId === primary) - Number(left.environmentId === primary),
      ),
    );
  });
  const parseTargets = (key: string) => JSON.parse(key) as readonly FileTarget[];

  const textAtom = Atom.family((key: string) => {
    const { environmentId, cwd } = JSON.parse(key) as FileTarget;
    return Atom.make((get): FileText => {
      const result = get(files.readFile({ environmentId, input: readInput(cwd) }));
      return Option.match(AsyncResult.value(result), {
        onNone: () => (result._tag === "Failure" ? ("unreadable" as const) : ("pending" as const)),
        onSome: (file) =>
          file.truncated
            ? ("unreadable" as const)
            : { contents: file.exists === false ? null : file.contents },
      });
    }).pipe(Atom.withEquality(sameFileText));
  });
  // Its only input holds still while the text does, so a refresh that finds nothing new parses nothing.
  const decodedAtom = Atom.family((key: string) =>
    Atom.make((get) => {
      const text = get(textAtom(key));
      return typeof text === "object" ? decodeWorkspacesFile(text.contents) : text;
    }),
  );

  const stateAtom = Atom.make((get): SidebarWorkspacesState => {
    const connected = new Set(get(options.connectedEnvironmentIdsAtom));
    const read = parseTargets(get(targetsKeyAtom)).map((target) => ({
      environmentId: target.environmentId,
      file: get(decodedAtom(JSON.stringify(target))),
    }));
    return {
      workspaces: mergeWorkspaces(
        read.flatMap(({ environmentId, file }) =>
          typeof file === "object" ? [{ environmentId, workspaces: file.workspaces }] : [],
        ),
      ),
      pinned: mergePinned(
        read.flatMap(({ environmentId, file }) =>
          typeof file === "object" ? [{ environmentId, pinned: file.pinned }] : [],
        ),
      ),
      problems: read.flatMap(({ environmentId, file }) => {
        const problem =
          typeof file === "object" ? file.problem : file === "unreadable" ? file : null;
        return problem !== null && connected.has(environmentId) ? [{ environmentId, problem }] : [];
      }),
      complete: read.every(({ file }) => typeof file === "object" && file.problem === null),
    };
  }).pipe(Atom.withLabel("sidebar-workspaces"));

  const refresh = (registry: AtomRegistry.AtomRegistry) => {
    const connected = new Set(registry.get(options.connectedEnvironmentIdsAtom));
    for (const { environmentId, cwd } of parseTargets(registry.get(targetsKeyAtom))) {
      if (connected.has(environmentId))
        registry.refresh(files.readFile({ environmentId, input: readInput(cwd) }));
    }
  };

  /** Edits one machine's file against its text right now, so an agent's newer edit is kept. */
  const edit = createEnvironmentCommand(runtime, {
    label: "sidebar-workspaces:edit",
    scheduler: createAtomCommandScheduler(),
    concurrency: {
      mode: "serial",
      key: (target: { readonly environmentId: EnvironmentId; readonly input: WorkspaceEdit }) =>
        target.environmentId,
    },
    execute: Effect.fn("SidebarWorkspaces.edit")(function* (
      change: WorkspaceEdit,
      registry: AtomRegistry.AtomRegistry,
      environmentId: EnvironmentId,
    ) {
      const scratch =
        registry
          .get(options.projectsAtom)
          .find(
            (project) => project.environmentId === environmentId && project.isScratch === true,
          ) ?? (yield* files.openScratch.run(registry, { environmentId, input: {} }));
      const cwd = scratch.workspaceRoot;
      const current = yield* request(WS_METHODS.projectsReadFile, readInput(cwd));
      const contents = current.exists === false ? null : current.contents;
      const next = current.truncated
        ? Result.fail<WorkspaceEditRefusal>("malformed")
        : applyWorkspaceEdit(contents, change);
      if (Result.isFailure(next)) return yield* refuse(next.failure);
      yield* files.writeFile
        .run(registry, {
          environmentId,
          input: {
            cwd,
            relativePath: WORKSPACES_FILE_NAME,
            contents: next.success,
            // A guarded write never creates a file, so only an existing one names its revision.
            ...(contents === null ? {} : { ifRevisions: [fileContentRevision(contents)] }),
          },
        })
        .pipe(
          Effect.catchIf(
            (error) =>
              error instanceof Error && "failure" in error && error.failure === "changed_on_disk",
            () => Effect.fail(refuse("changed")),
          ),
        );
      // Wait for the new text, so the caller can select a workspace it just made.
      const file = files.readFile({ environmentId, input: readInput(cwd) });
      registry.refresh(file);
      yield* AtomRegistry.getResult(registry, file, { suspendOnWaiting: true }).pipe(
        Effect.timeoutOption("5 seconds"),
        Effect.ignore,
      );
    }),
  });

  return { stateAtom, refresh, edit };
}
