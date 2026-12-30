import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { groupIconFallbacks } from "@t3tools/client-runtime/state/project-grouping";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  planWorkspaceProjects,
  planWorkspaceSections,
  type SidebarWorkspace,
  sidebarWorkspaceKey,
  type WorkspaceEdit,
  type WorkspacePick,
  workspaceProjectKeys,
} from "@t3tools/client-runtime/state/sidebar-workspaces";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ThreadGroup } from "@t3tools/contracts/orchestrationV2";
import { T, useGT, useMessages } from "gt-react";
import {
  ChevronDownIcon,
  ChevronsDownUpIcon,
  ChevronsUpDownIcon,
  PlusIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import type { SidebarProjectSnapshot } from "~/sidebarProjectGrouping";
import { useAtomCommand } from "~/state/use-atom-command";
import { sidebarWorkspaces } from "~/state/workspaces";
import { textDirection } from "~/textDirection";
import { ProjectFavicon, ThreadGroupIcon } from "../ProjectFavicon";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";

/** The sections of a project's threads, by name. */
function sectionsOf(
  group: SidebarProjectSnapshot,
  threads: readonly EnvironmentThreadShell[],
): readonly ThreadGroup[] {
  const members = new Set(
    group.memberProjectRefs.map((ref) => `${ref.environmentId}:${ref.projectId}`),
  );
  const sections = new Map<string, ThreadGroup>();
  for (const thread of threads) {
    if (
      thread.archivedAt === null &&
      thread.group &&
      !sections.has(thread.group.id) &&
      members.has(`${thread.environmentId}:${thread.projectId}`)
    )
      sections.set(thread.group.id, thread.group);
  }
  return [...sections.values()].sort((left, right) => left.name.localeCompare(right.name));
}

/** Adds something to the workspace, or once it is in, says so and takes it out. */
function AddButton(props: {
  /** What it adds, for screen readers. */
  name: string;
  label: string;
  isAdded: boolean;
  onChange: (isAdded: boolean) => void;
}) {
  const gt = useGT();
  return props.isAdded ? (
    <Button
      type="button"
      variant="secondary"
      size="xs"
      aria-label={gt`Remove ${{ name: props.name }}`}
      onClick={() => props.onChange(false)}
    >
      <T>Added</T>
      <XIcon aria-hidden />
    </Button>
  ) : (
    <Button
      type="button"
      variant="outline"
      size="xs"
      aria-label={gt`${{ action: props.label }}: ${{ name: props.name }}`}
      onClick={() => props.onChange(true)}
    >
      <PlusIcon aria-hidden />
      {props.label}
    </Button>
  );
}

function ProjectRow(props: {
  group: SidebarProjectSnapshot;
  threads: readonly EnvironmentThreadShell[];
  pick: WorkspacePick | undefined;
  onPick: (pick: WorkspacePick | null) => void;
  isExpanded: boolean;
  onExpandedChange: (isExpanded: boolean) => void;
}) {
  const gt = useGT();
  const { group, pick, isExpanded } = props;
  const picked = pick === undefined || pick === "all" ? [] : pick;
  const listed = sectionsOf(group, props.threads);
  const sections: readonly ThreadGroup[] = [
    ...listed,
    ...picked.filter(({ id }) => !listed.some((section) => section.id === id)),
  ];
  const name = (
    <>
      <ProjectFavicon
        project={group}
        fallbackProjects={groupIconFallbacks(group.memberProjects, group)}
        className="size-4 shrink-0"
      />
      <span className="min-w-0 truncate" dir={textDirection(group.displayName)}>
        {group.displayName}
      </span>
    </>
  );
  const nameClassName = "flex min-h-9 min-w-0 flex-1 items-center gap-2.5";
  return (
    <li className="text-sm">
      <div className="flex items-center gap-2.5">
        {sections.length > 0 ? (
          <button
            type="button"
            aria-expanded={isExpanded}
            onClick={() => props.onExpandedChange(!isExpanded)}
            className={cn(
              nameClassName,
              "cursor-pointer rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
            )}
          >
            {name}
            <ChevronDownIcon
              aria-hidden
              className={cn("size-3.5 shrink-0 text-muted-foreground", !isExpanded && "-rotate-90")}
            />
            {picked.length > 0 && !isExpanded ? (
              <span className="min-w-0 flex-1 truncate text-right text-xs text-muted-foreground">
                {picked.map((section) => section.name).join(", ")}
              </span>
            ) : null}
          </button>
        ) : (
          <span className={nameClassName}>{name}</span>
        )}
        <AddButton
          name={group.displayName}
          label={gt`Add all`}
          isAdded={pick === "all"}
          onChange={(isAdded) => props.onPick(isAdded ? "all" : null)}
        />
      </div>
      {isExpanded && sections.length > 0 ? (
        <ul aria-label={gt`Sections of ${{ project: group.displayName }}`} className="pb-1 pl-6.5">
          {sections.map((section) => (
            <li key={section.id} className="flex min-h-8 items-center gap-2.5">
              <ThreadGroupIcon icon={section.icon} className="size-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate" dir={textDirection(section.name)}>
                {section.name}
              </span>
              {pick === "all" ? null : (
                <AddButton
                  name={section.name}
                  label={gt`Add`}
                  isAdded={picked.some(({ id }) => id === section.id)}
                  onChange={(isAdded) =>
                    props.onPick(
                      isAdded ? [...picked, section] : picked.filter(({ id }) => id !== section.id),
                    )
                  }
                />
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/** Makes a workspace, or edits or deletes `workspace`. */
export function WorkspaceDialog(props: {
  workspace: SidebarWorkspace | null;
  workspaces: readonly SidebarWorkspace[];
  projectGroups: readonly SidebarProjectSnapshot[];
  threads: readonly EnvironmentThreadShell[];
  /** Where a new workspace is saved. */
  environmentId: EnvironmentId | null;
  onSaved: (workspace: { name: string; projects: readonly string[] } | null) => void;
  onClose: () => void;
}) {
  const { workspace } = props;
  const gt = useGT();
  const messages = useMessages();
  const editFile = useAtomCommand(sidebarWorkspaces.edit, { reportFailure: false });
  const [name, setName] = useState(workspace?.name ?? "");
  const [notifications, setNotifications] = useState(workspace?.notifications === true);
  const [picks, setPicks] = useState<ReadonlyMap<string, WorkspacePick>>(
    () =>
      new Map(
        props.projectGroups.flatMap((group): [string, WorkspacePick][] => {
          const { memberProjects } = group;
          if (workspaceProjectKeys(workspace?.projects ?? [], memberProjects).size > 0)
            return [[group.projectKey, "all"]];
          const sections = (workspace?.sections ?? []).filter(
            ({ project }) => workspaceProjectKeys([project], memberProjects).size > 0,
          );
          if (sections.length === 0) return [];
          const listed = sectionsOf(group, props.threads);
          return [
            [
              group.projectKey,
              sections.map(({ id, name: written }) => {
                const match = listed.find((section) =>
                  id === undefined
                    ? section.name.toLowerCase() === written.trim().toLowerCase()
                    : section.id === id,
                );
                // One whose threads are gone keeps its place under the name in the file.
                return match ?? { id: id ?? written, name: written };
              }),
            ],
          ];
        }),
      ),
  );
  // Opens on the projects it has only some sections of.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(
    () => new Set([...picks].flatMap(([projectKey, pick]) => (pick === "all" ? [] : [projectKey]))),
  );
  const expandable = props.projectGroups
    .filter(
      (group) =>
        sectionsOf(group, props.threads).length > 0 ||
        (picks.get(group.projectKey) ?? "all") !== "all",
    )
    .map((group) => group.projectKey);
  const isAllExpanded = expandable.every((projectKey) => expanded.has(projectKey));
  const setPick = (projectKey: string, pick: WorkspacePick | null) =>
    setPicks((current) => {
      const next = new Map(current);
      if (pick === null || pick.length === 0) next.delete(projectKey);
      else next.set(projectKey, pick);
      return next;
    });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const trimmedName = name.trim();
  const isTaken = props.workspaces.some(
    (other) => other.key !== workspace?.key && other.key === sidebarWorkspaceKey(trimmedName),
  );
  const environmentIds =
    workspace?.environmentIds ?? (props.environmentId === null ? [] : [props.environmentId]);
  const canSave = trimmedName !== "" && !isTaken && environmentIds.length > 0;

  const run = async (
    edit: WorkspaceEdit,
    saved: { name: string; projects: readonly string[] } | null,
  ) => {
    setBusy(true);
    setError(null);
    const results = await Promise.all(
      environmentIds.map((environmentId) => editFile({ environmentId, input: edit })),
    );
    setBusy(false);
    const failed = results.find((result) => result._tag === "Failure");
    if (failed?._tag === "Failure") {
      setError(
        thrownErrorMessage(squashAtomCommandFailure(failed), messages) ??
          gt`Check the connection and try again.`,
      );
      return;
    }
    props.onSaved(saved);
    props.onClose();
  };
  const save = () => {
    if (!canSave || busy) return;
    const entries = workspace?.projects ?? [];
    const { remove, add } = planWorkspaceProjects({
      entries,
      groups: props.projectGroups.map((group) => ({
        projects: group.memberProjects,
        ticked: picks.get(group.projectKey) === "all",
      })),
    });
    const sections = planWorkspaceSections({
      sections: workspace?.sections ?? [],
      groups: props.projectGroups.map((group) => ({
        projects: group.memberProjects,
        pick: picks.get(group.projectKey),
      })),
    });
    const projects = [...entries.filter((entry) => !remove.includes(entry)), ...add];
    void run(
      workspace === null
        ? {
            kind: "create",
            name: trimmedName,
            projects,
            sections: sections.add,
            notifications,
          }
        : {
            kind: "update",
            key: workspace.key,
            name: trimmedName,
            remove,
            add,
            removeSections: sections.remove,
            addSections: sections.add,
            notifications,
          },
      { name: trimmedName, projects },
    );
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) props.onClose();
      }}
    >
      <DialogPopup className="sm:max-w-md">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <DialogHeader>
            <DialogTitle>{workspace === null ? gt`New workspace` : gt`Edit workspace`}</DialogTitle>
            {workspace === null ? null : (
              <DialogDescription>
                <T>Deleting it keeps its threads and projects.</T>
              </DialogDescription>
            )}
          </DialogHeader>
          <DialogPanel>
            <Input
              aria-label={gt`Workspace name`}
              placeholder={gt`Workspace name`}
              autoFocus
              autoComplete="off"
              maxLength={80}
              value={name}
              aria-invalid={isTaken || undefined}
              onChange={(event) => setName(event.currentTarget.value)}
            />
            <label className="flex min-h-8 cursor-pointer items-center justify-between gap-4 text-sm">
              <T>Enable notifications</T>
              <Switch checked={notifications} onCheckedChange={setNotifications} />
            </label>
            <div>
              <div className="flex min-h-8 items-center justify-between gap-4 text-xs font-medium text-muted-foreground">
                <T>Projects</T>
                {expandable.length > 0 ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => setExpanded(new Set(isAllExpanded ? [] : expandable))}
                  >
                    {isAllExpanded ? (
                      <ChevronsDownUpIcon aria-hidden />
                    ) : (
                      <ChevronsUpDownIcon aria-hidden />
                    )}
                    {isAllExpanded ? gt`Collapse all` : gt`Expand all`}
                  </Button>
                ) : null}
              </div>
              <ul aria-label={gt`Projects`}>
                {props.projectGroups.map((group) => (
                  <ProjectRow
                    key={group.projectKey}
                    group={group}
                    threads={props.threads}
                    pick={picks.get(group.projectKey)}
                    onPick={(pick) => setPick(group.projectKey, pick)}
                    isExpanded={expanded.has(group.projectKey)}
                    onExpandedChange={(isExpanded) =>
                      setExpanded((current) => {
                        const next = new Set(current);
                        if (isExpanded) next.add(group.projectKey);
                        else next.delete(group.projectKey);
                        return next;
                      })
                    }
                  />
                ))}
              </ul>
            </div>
            {isTaken || error !== null ? (
              <p role="alert" className="text-sm text-destructive-foreground">
                {isTaken ? gt`A workspace with this name already exists.` : error}
              </p>
            ) : null}
          </DialogPanel>
          <DialogFooter>
            {workspace === null ? null : (
              <span className="flex flex-col sm:mr-auto sm:flex-row">
                <Button
                  type="button"
                  variant="destructive-outline"
                  disabled={busy}
                  onClick={() => void run({ kind: "delete", key: workspace.key }, null)}
                >
                  <T>Delete workspace</T>
                </Button>
              </span>
            )}
            <Button type="button" variant="outline" disabled={busy} onClick={props.onClose}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={busy || !canSave}>
              {workspace === null ? gt`Create workspace` : gt`Save`}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
