import {
  summarizeWorkspaces,
  threadTileState,
  THREAD_TILE_STATES,
  type ThreadTileState,
} from "@t3tools/client-runtime/state/sidebar-needs-you";
import { resolveThreadRequest } from "@t3tools/client-runtime/state/thread-status";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  type SidebarWorkspace,
  sidebarWorkspaceKey,
  workspaceByThreadId,
  workspaceContents,
  type SidebarWorkspacesState,
} from "@t3tools/client-runtime/state/sidebar-workspaces";
import { groupIconFallbacks } from "@t3tools/client-runtime/state/project-grouping";
import { filterVisibleThreadListThreads } from "@t3tools/client-runtime/state/thread-list";
import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  type DragMoveEvent,
  DragOverlay,
  MouseSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  arrayMove,
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import {
  CheckIcon,
  CircleDashedIcon,
  LayersIcon,
  type LucideIcon,
  MessageCircleQuestionIcon,
  PinIcon,
  PlusIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { cn } from "~/lib/utils";
import type { SidebarProjectSnapshot } from "~/sidebarProjectGrouping";
import { useAtomCommand } from "~/state/use-atom-command";
import { refreshSidebarWorkspaces, sidebarWorkspaces } from "~/state/workspaces";
import type { Project } from "~/types";
import type { SidebarWorkspaceSelection } from "~/uiStateStore";
import { ProjectFavicon, ProjectIconGlyph } from "../ProjectFavicon";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { WorkspaceDialog } from "./WorkspaceDialog";

const TILE_STATES: Record<
  ThreadTileState,
  {
    Icon: LucideIcon;
    /** Reads better than the icon at badge size. */ sign?: string;
    badge: string;
    text: string;
  }
> = {
  needsYou: {
    Icon: MessageCircleQuestionIcon,
    sign: "?",
    badge: "bg-info text-sidebar",
    text: "text-info-foreground",
  },
  failed: {
    Icon: TriangleAlertIcon,
    sign: "!",
    badge: "bg-error text-sidebar",
    text: "text-error-foreground",
  },
  finished: {
    Icon: CheckIcon,
    badge: "bg-success text-sidebar",
    text: "text-success-foreground",
  },
  // Nothing to do about these yet, so they stay quiet.
  working: {
    Icon: CircleDashedIcon,
    badge: "bg-sidebar text-(--sidebar-icon-color)",
    text: "text-muted-foreground",
  },
};

function TileBadge(props: { readonly state: ThreadTileState }) {
  const { Icon, sign, badge } = TILE_STATES[props.state];
  return (
    <span
      aria-hidden
      data-tile-badge={props.state}
      className={cn(
        "absolute -top-1.5 -right-1.5 grid size-4 place-items-center rounded-sm text-3xs leading-none font-bold ring-2 ring-sidebar",
        badge,
      )}
    >
      {sign ? sign : <Icon className="size-3" strokeWidth={2.5} />}
    </span>
  );
}

const TOOLTIP_THREADS = 6;

/** The tile's name, then which threads its badge is about and what happened to each. */
function TileDetails(props: {
  readonly name: string;
  readonly threads: ReadonlyArray<readonly [ThreadTileState, EnvironmentThreadShell]>;
  readonly statusText: (state: ThreadTileState, thread: EnvironmentThreadShell) => string;
}) {
  const gt = useGT();
  return (
    <div className="flex max-w-72 flex-col gap-1.5 py-0.5">
      <span className="font-semibold">{props.name}</span>
      {props.threads.slice(0, TOOLTIP_THREADS).map(([state, thread]) => {
        const { Icon, text } = TILE_STATES[state];
        return (
          <span key={`${thread.environmentId}:${thread.id}`} className="flex items-center gap-2">
            <Icon aria-hidden className={cn("size-3.5 shrink-0", text)} />
            <span className="min-w-0 flex-1 truncate">{thread.title.trim() || gt`Thread`}</span>
            <span className={cn("shrink-0", text)}>{props.statusText(state, thread)}</span>
          </span>
        );
      })}
      {props.threads.length > TOOLTIP_THREADS ? (
        <span className="text-muted-foreground">{gt`And more`}</span>
      ) : null}
    </div>
  );
}

function RailTile(props: {
  readonly label: string;
  readonly tooltip?: ReactNode;
  readonly isFilled?: boolean;
  readonly isCurrent?: boolean;
  readonly badge?: ThreadTileState | undefined;
  /** Threads dropped here move to this workspace; "" puts them back with their project. */
  readonly dropKey?: string;
  readonly onClick: () => void;
  readonly onMenu?: (position: { readonly x: number; readonly y: number }) => void;
  readonly children: ReactNode;
}) {
  const { badge, isCurrent = false } = props;
  return (
    <SharedTooltipTrigger
      label={props.tooltip ?? props.label}
      side="right"
      sideOffset={10}
      render={
        <button
          type="button"
          aria-label={props.label}
          aria-current={isCurrent || undefined}
          data-workspace-drop={props.dropKey}
          onClick={props.onClick}
          onContextMenu={(event) => {
            if (!props.onMenu) return;
            event.preventDefault();
            props.onMenu({ x: event.clientX, y: event.clientY });
          }}
          className={cn(
            "relative isolate grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg outline-none data-thread-move-over:scale-115 data-thread-move-over:ring-2 data-thread-move-over:ring-primary data-thread-move-over:ring-inset focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
            isCurrent
              ? "bg-sidebar-foreground/15 text-sidebar-foreground"
              : [
                  "text-(--sidebar-icon-color) hover:bg-sidebar-row-hover",
                  props.isFilled && "bg-sidebar-foreground/5",
                ],
          )}
        />
      }
    >
      {props.children}
      {badge ? <TileBadge state={badge} /> : null}
    </SharedTooltipTrigger>
  );
}

function SortableTile(props: { readonly id: string; readonly children: ReactNode }) {
  const { setNodeRef, listeners, transform, transition, isDragging } = useSortable({
    id: props.id,
  });
  return (
    <div
      ref={setNodeRef}
      {...listeners}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn("shrink-0", isDragging && "z-10 opacity-80")}
    >
      {props.children}
    </div>
  );
}

function SortablePinnedTile(props: { readonly id: string; readonly children: ReactNode }) {
  const { setNodeRef, listeners, transform, transition, isDragging } = useSortable({
    id: props.id,
  });
  return (
    <div
      ref={setNodeRef}
      {...listeners}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn("shrink-0", isDragging && "opacity-30")}
    >
      {props.children}
    </div>
  );
}

const pinKey = (thread: EnvironmentThreadShell) => `${thread.environmentId}:${thread.id}`;

/** Up to two letters that tell pinned threads apart, from the first words of the title. */
const threadInitials = (title: string) =>
  title
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => Array.from(word)[0])
    .join("") || "?";

/** The strip beside the thread list that switches workspace and shows what each one is doing. */
export function SidebarWorkspaceRail(props: {
  readonly environments: readonly { environmentId: EnvironmentId; label: string }[];
  readonly projectGroups: readonly SidebarProjectSnapshot[];
  readonly projects: readonly Project[];
  readonly workspacesState: SidebarWorkspacesState;
  readonly chosen: SidebarWorkspaceSelection | null;
  readonly threads: readonly EnvironmentThreadShell[];
  readonly delegatedUnderParent: ReadonlySet<string>;
  readonly now: string;
  readonly onChoose: (workspace: SidebarWorkspaceSelection | null) => void;
  readonly primaryEnvironmentId: EnvironmentId | null;
  readonly openThreadId: string | null;
  readonly isDraggingThread: boolean;
  readonly onUnpin: (thread: EnvironmentThreadShell) => void;
  readonly onOpenThread: (thread: EnvironmentThreadShell) => void;
  readonly onThreadMenu: (
    thread: EnvironmentThreadShell,
    position: { readonly x: number; readonly y: number },
  ) => void;
}) {
  const gt = useGT();
  const { chosen, projects } = props;
  const { problems } = props.workspacesState;
  const editWorkspaces = useAtomCommand(sidebarWorkspaces.edit, { reportFailure: true });
  // The order just dropped, shown until the file has it.
  const [droppedOrder, setDroppedOrder] = useState<readonly string[] | null>(null);
  const workspaces =
    droppedOrder === null
      ? props.workspacesState.workspaces
      : [...props.workspacesState.workspaces].sort(
          (left, right) => droppedOrder.indexOf(left.key) - droppedOrder.indexOf(right.key),
        );
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 5 } }));
  const reorder = async ({ active, over }: DragEndEvent) => {
    const keys = workspaces.map((workspace) => workspace.key);
    const from = keys.indexOf(String(active.id));
    const to = over ? keys.indexOf(String(over.id)) : -1;
    if (from < 0 || to < 0 || from === to) return;
    const order = arrayMove(keys, from, to);
    setDroppedOrder(order);
    const environmentIds = new Set(workspaces.flatMap((workspace) => workspace.environmentIds));
    await Promise.all(
      [...environmentIds].map((environmentId) =>
        editWorkspaces({ environmentId, input: { kind: "reorder", keys: order } }),
      ),
    );
    setDroppedOrder((current) => (current === order ? null : current));
  };
  const [editing, setEditing] = useState<{ readonly workspace: SidebarWorkspace | null } | null>(
    null,
  );
  const placedByThreadId = workspaceByThreadId(workspaces);
  const summaries = summarizeWorkspaces({
    visible: filterVisibleThreadListThreads(props.threads, {
      delegatedUnderParent: props.delegatedUnderParent,
    }),
    holds: workspaces.map((workspace) => workspaceContents(workspace, projects).holds),
    placedIn: (thread) => {
      const workspace = placedByThreadId.get(thread.id);
      return workspace && workspaces.indexOf(workspace);
    },
    isHidden: (thread, index) => workspaces[index]!.hidden?.includes(thread.id) === true,
    now: props.now,
    visitedAt: (thread) => thread.lastVisitedAt,
  });
  const chosenKey = chosen?.name == null ? null : sidebarWorkspaceKey(chosen.name);
  const problem = problems[0]?.problem;
  const pinnedThreads = props.workspacesState.pinned.flatMap(
    ({ threadId }) => props.threads.find((thread) => thread.id === threadId) ?? [],
  );
  const [droppedPinOrder, setDroppedPinOrder] = useState<readonly string[] | null>(null);
  const orderedPinnedThreads =
    droppedPinOrder === null
      ? pinnedThreads
      : [...pinnedThreads].sort((left, right) => {
          const leftIndex = droppedPinOrder.indexOf(pinKey(left));
          const rightIndex = droppedPinOrder.indexOf(pinKey(right));
          return (
            (leftIndex < 0 ? Number.MAX_SAFE_INTEGER : leftIndex) -
            (rightIndex < 0 ? Number.MAX_SAFE_INTEGER : rightIndex)
          );
        });

  const railRef = useRef<HTMLElement>(null);
  const [draggedPin, setDraggedPin] = useState<{
    readonly key: string;
    readonly isOffRail: boolean;
  } | null>(null);
  const isOffRail = ({ activatorEvent, delta }: DragMoveEvent) => {
    const rail = railRef.current?.getBoundingClientRect();
    if (!rail || !(activatorEvent instanceof MouseEvent)) return false;
    const x = activatorEvent.clientX + delta.x;
    return x < rail.left || x > rail.right;
  };
  const draggedThread = pinnedThreads.find((thread) => pinKey(thread) === draggedPin?.key);
  const reorderPinned = async ({ active, over }: DragEndEvent) => {
    if (!over || String(active.id) === String(over.id)) return;
    const keys = orderedPinnedThreads.map(pinKey);
    const from = keys.indexOf(String(active.id));
    const to = keys.indexOf(String(over.id));
    if (from < 0 || to < 0) return;
    const order = arrayMove(keys, from, to);
    setDroppedPinOrder(order);
    const orderedThreadIds = order.flatMap(
      (key) => orderedPinnedThreads.find((thread) => pinKey(thread) === key)?.id ?? [],
    );
    const environmentIds = new Set(
      props.workspacesState.pinned.flatMap((pin) => pin.environmentIds),
    );
    await Promise.all(
      [...environmentIds].map((environmentId) =>
        editWorkspaces({
          environmentId,
          input: { kind: "reorder-pinned", threadIds: orderedThreadIds },
        }),
      ),
    );
    setDroppedPinOrder((current) => (current === order ? null : current));
  };

  const statusText = (state: ThreadTileState, thread: EnvironmentThreadShell) => {
    if (state === "finished") return gt`Finished`;
    if (state === "failed") return gt`Failed`;
    if (state === "working") return gt`Working`;
    const request = resolveThreadRequest(thread);
    return request === "approval"
      ? gt`Wants approval`
      : request === "input"
        ? gt`Has a question`
        : gt`Needs you`;
  };
  const stateCount = (state: ThreadTileState, count: number) =>
    state === "needsYou"
      ? gt`Needs you: ${{ count }}`
      : state === "failed"
        ? gt`Failed: ${{ count }}`
        : state === "finished"
          ? gt`Finished: ${{ count }}`
          : gt`Working: ${{ count }}`;

  const pinnedTile = (thread: EnvironmentThreadShell) => {
    const title = thread.title.trim() || gt`Thread`;
    const state = threadTileState(thread, props.now, (shell) => shell.lastVisitedAt);
    const project = props.projectGroups.find((group) =>
      group.memberProjectRefs.some(
        (ref) => ref.environmentId === thread.environmentId && ref.projectId === thread.projectId,
      ),
    );
    return (
      <RailTile
        label={[title, project?.displayName, state && statusText(state, thread)]
          .filter(Boolean)
          .join(" · ")}
        isFilled
        isCurrent={thread.id === props.openThreadId}
        badge={state ?? undefined}
        onClick={() => props.onOpenThread(thread)}
        onMenu={(position) => props.onThreadMenu(thread, position)}
      >
        <span className="flex flex-col items-center gap-0.5">
          {project ? (
            <ProjectFavicon
              project={project}
              fallbackProjects={groupIconFallbacks(project.memberProjects, project)}
              className="size-4"
            />
          ) : null}
          <span className="text-3xs leading-none font-semibold uppercase">
            {threadInitials(title)}
          </span>
        </span>
      </RailTile>
    );
  };

  return (
    <nav
      ref={railRef}
      aria-label={gt`Workspaces`}
      onPointerEnter={refreshSidebarWorkspaces}
      className="flex w-12 shrink-0 flex-col items-center gap-2.5 overflow-y-auto border-r border-sidebar-border py-2.5 [scrollbar-width:none]"
    >
      <RailTile
        label={gt`Everything`}
        isCurrent={chosenKey === null}
        dropKey=""
        onClick={() => props.onChoose(null)}
      >
        <LayersIcon className="size-4" />
      </RailTile>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[restrictToVerticalAxis]}
        onDragEnd={(event) => void reorder(event)}
      >
        <SortableContext
          items={workspaces.map((workspace) => workspace.key)}
          strategy={verticalListSortingStrategy}
        >
          {workspaces.map((workspace, index) => {
            const summary = summaries[index]!;
            const states = THREAD_TILE_STATES.filter((state) => summary[state].length > 0);
            const [first] = states;
            const isCurrent = workspace.key === chosenKey;
            return (
              <SortableTile key={workspace.key} id={workspace.key}>
                <RailTile
                  label={[
                    workspace.name,
                    ...states.map((state) => stateCount(state, summary[state].length)),
                  ].join(" · ")}
                  tooltip={
                    <TileDetails
                      name={workspace.name}
                      threads={states.flatMap((state) =>
                        summary[state].map((thread) => [state, thread] as const),
                      )}
                      statusText={statusText}
                    />
                  }
                  isCurrent={isCurrent}
                  dropKey={workspace.key}
                  badge={workspace.notifications ? first : undefined}
                  onClick={() =>
                    props.onChoose({
                      name: workspace.name,
                      projects: workspace.projects,
                      groupId: null,
                    })
                  }
                  onMenu={() => setEditing({ workspace })}
                >
                  {workspace.icon ? (
                    <ProjectIconGlyph
                      icon={{ kind: "lucide", name: workspace.icon, color: "gray" }}
                      className="size-4"
                    />
                  ) : (
                    <span className="text-sm font-semibold uppercase">
                      {Array.from(workspace.name)[0]}
                    </span>
                  )}
                </RailTile>
              </SortableTile>
            );
          })}
        </SortableContext>
      </DndContext>
      <RailTile label={gt`New workspace`} onClick={() => setEditing({ workspace: null })}>
        <PlusIcon className="size-4" />
      </RailTile>
      {problem ? (
        <RailTile
          label={
            problem === "malformed"
              ? gt`workspaces.json is not valid. Fix the file to use its workspaces.`
              : problem === "partial"
                ? gt`Some workspaces in workspaces.json have no name or a wrong value.`
                : gt`workspaces.json can't be read.`
          }
          onClick={refreshSidebarWorkspaces}
        >
          <TriangleAlertIcon className="size-4 text-warning" />
        </RailTile>
      ) : null}
      <div
        data-rail-pin-drop
        className="group/pins flex w-full flex-1 flex-col items-center gap-2.5 outline-none"
      >
        {pinnedThreads.length > 0 || props.isDraggingThread ? (
          <span aria-hidden className="h-px w-5 shrink-0 bg-sidebar-border" />
        ) : null}
        <DndContext
          sensors={sensors}
          autoScroll={false}
          collisionDetection={closestCenter}
          onDragStart={({ active }) => setDraggedPin({ key: String(active.id), isOffRail: false })}
          onDragMove={(event) => {
            const isOff = isOffRail(event);
            setDraggedPin((current) =>
              current && current.isOffRail !== isOff ? { ...current, isOffRail: isOff } : current,
            );
          }}
          onDragCancel={() => setDraggedPin(null)}
          onDragEnd={(event) => {
            setDraggedPin(null);
            if (draggedThread && isOffRail(event)) props.onUnpin(draggedThread);
            else void reorderPinned(event);
          }}
        >
          <SortableContext
            items={orderedPinnedThreads.map(pinKey)}
            strategy={verticalListSortingStrategy}
          >
            {orderedPinnedThreads.map((thread) => (
              <SortablePinnedTile key={pinKey(thread)} id={pinKey(thread)}>
                {pinnedTile(thread)}
              </SortablePinnedTile>
            ))}
          </SortableContext>
          {createPortal(
            <DragOverlay
              className={cn("pointer-events-none", draggedPin?.isOffRail && "opacity-50")}
              dropAnimation={null}
              zIndex={100}
            >
              {draggedThread ? pinnedTile(draggedThread) : null}
            </DragOverlay>,
            document.body,
          )}
        </DndContext>
        {props.isDraggingThread ? (
          <span
            aria-hidden
            className="grid size-8 shrink-0 place-items-center rounded-lg border border-dashed border-sidebar-foreground/40 text-(--sidebar-icon-color) group-data-thread-move-over/pins:scale-115 group-data-thread-move-over/pins:border-solid group-data-thread-move-over/pins:border-primary group-data-thread-move-over/pins:text-primary"
          >
            <PinIcon className="size-4" />
          </span>
        ) : null}
      </div>
      {editing === null ? null : (
        <WorkspaceDialog
          workspace={editing.workspace}
          workspaces={workspaces}
          projectGroups={props.projectGroups}
          threads={props.threads}
          environmentId={props.primaryEnvironmentId ?? props.environments[0]?.environmentId ?? null}
          onSaved={(saved, key) => {
            const wasChosen = key !== null && chosenKey === key;
            if (saved === null) {
              if (wasChosen) props.onChoose(null);
            } else if (key === null || wasChosen) {
              props.onChoose({ ...saved, groupId: wasChosen ? (chosen?.groupId ?? null) : null });
            }
          }}
          onClose={() => setEditing(null)}
        />
      )}
    </nav>
  );
}
