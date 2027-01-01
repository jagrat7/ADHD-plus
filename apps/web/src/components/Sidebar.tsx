import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { type M, msg, T, useGT, useMessages, plural, part } from "gt-react";
import { useSearchQueryHistoryStore } from "../searchQueryHistoryStore";
import { attachSidebarTree } from "../lib/sidebarTree";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  ThreadGroup as ThreadGroupSchema,
  type ThreadGroup,
} from "@t3tools/contracts/orchestrationV2";
import {
  adjacentGroupMembers,
  pinnedThreadsByGroup,
  threadGroupDestinations,
} from "@t3tools/client-runtime/state/thread-groups";
import type { ScopedProjectRef, ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ContextMenuSource } from "@t3tools/contracts/ipc";
import {
  dropThreadContext,
  endThreadContextDrag,
  moveThreadContextDrag as moveThreadContextDragGhost,
} from "./chat/threadContextDrag";
import { discardComposerDraft } from "../lib/discardComposerDraft";
import { requestCustomSnooze } from "./customSnoozeDialogStore";
import { useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import {
  DndContext,
  useSensor,
  useSensors,
  type AutoScrollOptions,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type Modifier,
} from "@dnd-kit/core";
import { SortableContext } from "@dnd-kit/sortable";
import { restrictToFirstScrollableAncestor, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  canSnooze,
  effectiveSnoozed,
  threadWokeAt,
} from "@t3tools/client-runtime/state/thread-settled";
import {
  asLaunchingThread,
  createInboxReturnTracker,
  inboxActiveOrder,
  isThreadWorking,
} from "@t3tools/client-runtime/state/thread-inbox";
import {
  createMemoizedSettledThreadSorter,
  deriveThreadListShelves,
  filterVisibleThreadListThreads,
  partitionThreadList,
  PROJECT_FOLDER_PREVIEW_COUNT,
  resolveOlderSettledScopes,
  canLeadThreadList,
  searchThreadList,
  THREAD_LIST_SETTLED_INITIAL_COUNT,
  THREAD_LIST_SETTLED_PAGE_COUNT,
} from "@t3tools/client-runtime/state/thread-list";
import { activeSortKeys, sortSettledThreads } from "@t3tools/client-runtime/state/thread-sort";
import {
  deriveNeedsYou,
  NO_NEEDS_YOU_HOLD,
  threadsWithOpenWork,
} from "@t3tools/client-runtime/state/sidebar-needs-you";
import { CEO_THREAD_TAG, ceoThreadsFirst, isCeoThread } from "@t3tools/client-runtime/ceo-threads";
import {
  pinWorkspaceKey,
  resolveWorkspaceFilter,
  sidebarWorkspaceKey,
  type SidebarWorkspace,
  workspaceByThreadId,
  workspaceContents,
  type WorkspaceContents,
} from "@t3tools/client-runtime/state/sidebar-workspaces";
import {
  filterSearchableThreads,
  groupProjectIdsByEnvironment,
  leadFor,
  nextShownOrder,
  threadSearchMatchKey,
  threadSearchSubject,
  type ShownOrder,
} from "@t3tools/client-runtime/state/thread-search";
import { foldSearchQuery, rankMessageMatches } from "@t3tools/shared/paletteSearch";
import { findForMessageMatch, openThreadFindOnQuery } from "./chat/threadFindStore";
import {
  threadRuntimeCanArchive,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import {
  parseScopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
  scopedThreadKey,
} from "@t3tools/client-runtime/environment";
import { resolveListedAncestorThreadRef } from "@t3tools/client-runtime/state/threads";

import { ChevronDownIcon, ListFilterIcon, ListPlusIcon, PlusIcon, XIcon } from "lucide-react";
import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { useStore } from "zustand";
import { type AnyRouter, type HistoryState, useMatches, useRouter } from "@tanstack/react-router";

import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { isElectron } from "../env";
import {
  resolveShortcutCommand,
  shortcutLabelForCommand,
  threadJumpCommandForIndex,
  threadJumpIndexFromCommand,
  threadTraversalDirectionFromCommand,
} from "../keybindings";
import { isModelPickerOpen } from "../modelPickerVisibility";
import { isMacPlatform } from "~/lib/utils";
import { readLocalApi } from "../localApi";
import { configuredHostedAppUrl } from "../hostedPairing";
import { useSidebarPendingFileDropStore } from "../sidebarPendingFileDropStore";
import { SidebarFolderDrop } from "./sidebar/SidebarFolderDrop";
import {
  pickableProjectGroups,
  projectDisplayNamesByKey,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import {
  buildSidebarProjectPickerEntries,
  projectGroupsSpanEnvironments,
  resolveSidebarProjectScope,
  filterSidebarProjectScopeKeysByEnvironment,
  resolveSidebarProjectScopeKey,
  getSidebarProjectSettingsKey,
  type SidebarProjectSnapshot,
} from "../sidebarProjectGrouping";
import {
  resolveProjectExpanded,
  type SidebarWorkspaceSelection,
  useUiStateStore,
} from "../uiStateStore";
import {
  getThreadKeysToDeselectAfterDelete,
  useThreadSelectionStore,
} from "../threadSelectionStore";
import {
  canTurnThreadIntoProject,
  useMarkThreadVisited,
  usePinWorkspaces,
  useThreadActions,
} from "../hooks/useThreadActions";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { useProjectPin } from "../hooks/useProjectGroupUpdate";
import { useSidebarProjectGroups } from "../hooks/useSidebarProjectGroups";
import { isCommandPaletteOpen, openCommandPalette } from "../commandPaletteBus";
import { registerAdvanceToNextThread } from "../advanceToNextThread";
import { registerSettleAndAdvance, registerSnoozeAndAdvance } from "../settleAndAdvance";
import { resolveThreadActionProjectRef, startNewThreadFromContext } from "../lib/chatThreadActions";
import { readNewThreadProjectRef } from "../lib/newThreadProject";
import { useClientSettings } from "../hooks/useSettings";
import { useCopyToClipboard } from "../hooks/useCopyToClipboard";
import { useLiveRefresh } from "../hooks/useLiveRefresh";
import { useLocalStorage } from "../hooks/useLocalStorage";
import {
  useEnvironmentIdentities,
  useConnectedEnvironmentIds,
  useEnvironmentMachines,
  usePrimaryEnvironmentId,
} from "../state/environments";
import {
  readThreadShell,
  useAllEnvironmentProjectSnapshotsReady,
  useDelegatedUnderParent,
  useProjects,
  useServerConfigEnvironmentIds,
  useQuietThreadShells,
  readEnvironmentThreadGroupsEnabled,
  readEnvironmentSupportsAutoSettleOptOut,
} from "../state/entities";
import { usePagePanelRef } from "../state/pagePanel";
import { environmentPresentations } from "../state/presentation";
import { primaryServerKeybindingsAtom } from "../state/server";
import { environmentProjects, projectIconFallbacksByKeyAtom } from "../state/projects";
import { threadEnvironment } from "../state/threads";
import { useOlderSettledShelf, useOlderSettledShelfGrowth } from "../state/olderSettledShelf";
import { useThreadSearch } from "../state/queries";
import { threadTriagePermitted, useOrchestrationCommand } from "../state/use-orchestration-command";
import {
  refreshSidebarWorkspaces,
  sidebarWorkspaces,
  useSidebarWorkspaces,
} from "../state/workspaces";
import {
  readEnvironmentScope,
  useEnvironmentScope,
  useEnvironmentsWithScope,
} from "../state/session";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { canShareWithGuestAtom } from "./chat/guestShareAvailability";
import { openGuestShareDialog } from "./chat/guestShareDialogState";
import { threadCanStartHandoff } from "@t3tools/client-runtime/state/peerLinks";
import { canMoveThreadWorkspace, openThreadWorkspaceDialog } from "../state/threadWorkspace";
import { openThreadHandoffDialog, readCanMoveThreads } from "../state/threadHandoff";
import {
  buildThreadRouteParams,
  resolveActiveThreadRouteRef,
  resolveThreadRouteTarget,
} from "../threadRoutes";
import type { SidebarThreadSummary } from "../types";
import { resolveSidebarRowLayout } from "./sidebar/sidebarRowLayout";
import { cn, randomUUID } from "~/lib/utils";
import { useAtomCommand } from "~/state/use-atom-command";
import {
  buildDraftActionMenuItems,
  buildGroupMenuItems,
  buildSidebarThreadMenuItems,
  canMarkLatestRunUnread,
  joinMenuGroups,
  isThreadTriageAction,
  threadActionRequiresOperate,
} from "./threadActionMenu.logic";
import { closeThreadPopout, isThreadPoppedOut, threadPopoutsSupported } from "../threadPopoutStore";
import { popOutThread } from "../threadPopoutActions";
import {
  applySidebarThreadDrop,
  groupSidebarThreadsByProject,
  sidebarFolderExpansionKeys,
  buildBulkTitleRegenerationContextMenuItem,
  buildBulkUnpinContextMenuItem,
  deleteSelectedThreadEntries,
  isSidebarNestedLinkClick,
  isTrailingDoubleClick,
  orderItemsByPreferredIds,
  planSidebarThreadDrop,
  resolveAdjacentThreadId,
  resolveSidebarSweepKeys,
  resolveSidebarDropTarget,
  resolveSidebarDropVerb,
  resolveSidebarReorderableThreadKeys,
  resolveThreadLastVisitedAt,
  shouldCreateNewThreadInCurrentProject,
  resolveScopedNewThreadProjectRef,
  shouldNavigateAfterThreadPark,
  sidebarListItemId,
  sidebarThreadKeyAtY,
  useSnoozeWakeClock,
  threadShortcutContext,
  useThreadJumpHintsVisible,
  type SidebarListItem,
  type SidebarSection,
} from "./Sidebar.logic";
import {
  createSidebarCollisionDetection,
  createSidebarSortingStrategy,
  restrictBelowSidebarLabel,
} from "./Sidebar.drag";
import { SidebarPointerSensor } from "./Sidebar.pointer";
import { createSidebarListMotion } from "./Sidebar.motion";
import { createSidebarShiftGuard } from "./Sidebar.shiftGuard";
import { pickSnoozePreset, resolveSnoozePresets, type SnoozePreset } from "./Sidebar.snooze";
import { deriveProviderEntriesByEnvironment } from "../providerInstances";
import { useStableCallback } from "../hooks/useStableCallback";
import { type SidebarRouteReveal, useActiveRowReveal } from "./sidebar/routeReveal";
import { stackedThreadToast, toastManager } from "./ui/toast";
import { titleRegenerationToast } from "./threadTitleRegenerationToast";
import { copyThreadReference } from "../lib/copyThreadReference";
import { threadChipCopyTarget } from "@t3tools/client-runtime/thread-reference";
import { blockConfirmationShortcut, isInsideKeybindingCapture } from "../shortcuts/dispatcher";
import { Button } from "./ui/button";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";
import { SidebarContent, SidebarGroup, useSidebarMobile } from "./ui/sidebar";
import {
  joinableGroups,
  openThreadGroupDialog,
  ungrouped,
  useSetThreadGroups,
} from "./ThreadGroupDialog";
import { SidebarChromeFooter, SidebarChromeHeader } from "./sidebar/SidebarChrome";
import { isSidebarUtilityPage } from "./sidebar/mainAppLocation";
import { onNavigationBlocked } from "../lib/navigationBlockers";
import { restoreFocusOnThreadReenter } from "../lib/terminalFocus";
import { SidebarHeaderIconButton, SidebarThreadHeader } from "./sidebar/SidebarThreadHeader";
import { SidebarSectionNameInput, SidebarTaskLabel, sectionTint } from "./sidebar/SidebarTaskLabel";
import { SidebarProjectScopeMenu } from "./sidebar/SidebarProjectScopeMenu";
import { SidebarWorkspaceRail } from "./sidebar/SidebarWorkspaceRail";
import {
  composerDraftHasUserContent,
  DraftId,
  useComposerDraftStore,
  usePromotingDraftThreadKeys,
} from "../composerDraftStore";
import { useComposerHandleContext } from "../composerHandleContext";
import { selectThreadTerminalUiState, useTerminalUiStateStore } from "../terminalUiStateStore";
import { useShownThreadRouteTarget } from "../hooks/useShownThreadRouteTarget";
import {
  activeSearchResultIndex,
  createSearchHighlight,
  SidebarRecentSearches,
  SidebarThreadSearchResults,
} from "./sidebar/SidebarSearchResults";
import {
  SortableThreadRow,
  type SidebarProviderEntry,
  type SidebarSweepAction,
} from "./sidebar/SidebarThreadRow";
import {
  draftTerminalLabel,
  SidebarDraftBlock,
  useDraftTerminalLabels,
  useSidebarDrafts,
} from "./sidebar/SidebarDraftBlock";
import {
  SidebarProjectFolderHeader,
  sidebarFolderRowId,
} from "./sidebar/SidebarProjectFolderHeader";
import {
  SidebarDragBoundary,
  SidebarNeedsYouEnd,
  SidebarNeedsYouHeader,
  SidebarSectionHeader,
  SidebarSectionPlaceholder,
} from "./sidebar/SidebarListMarkers";

declare module "@tanstack/react-router" {
  interface HistoryState {
    sidebarFileDropId?: string;
  }
}

let nextFileDropNavigationId = 0;

function sameSidebarProviderEntries(
  left: ReadonlyMap<string, SidebarProviderEntry>,
  right: ReadonlyMap<string, SidebarProviderEntry>,
): boolean {
  if (left.size !== right.size) return false;
  for (const [instanceId, entry] of right) {
    const other = left.get(instanceId);
    if (
      other === undefined ||
      other.driverKind !== entry.driverKind ||
      other.enabled !== entry.enabled ||
      other.displayName !== entry.displayName ||
      other.accentColor !== entry.accentColor ||
      other.acpRegistryAgentId !== entry.acpRegistryAgentId ||
      other.acpRegistryIconUrl !== entry.acpRegistryIconUrl ||
      other.models !== entry.models
    ) {
      return false;
    }
  }
  return true;
}

// Resolve providers per environment because default instance ids collide across environments.
export const sidebarProviderEntriesAtom = Atom.make((get) => {
  const providersByEnvironment = get(environmentPresentations.providersByEnvironmentAtom);
  const derived = deriveProviderEntriesByEnvironment(
    [...get(environmentPresentations.serverConfigsAtom)].map(
      ([environmentId, config]) =>
        [environmentId, providersByEnvironment.get(environmentId) ?? [], config.settings] as const,
    ),
  );
  const previous = Option.getOrNull(
    get.self<ReadonlyMap<string, ReadonlyMap<string, SidebarProviderEntry>>>(),
  );
  const next = new Map<string, ReadonlyMap<string, SidebarProviderEntry>>();
  let changed = previous === null || previous.size !== derived.size;
  for (const [environmentId, entries] of derived) {
    const prior = previous?.get(environmentId);
    if (prior !== undefined && sameSidebarProviderEntries(prior, entries)) {
      next.set(environmentId, prior);
    } else {
      next.set(environmentId, entries);
      changed = true;
    }
  }
  return !changed && previous !== null ? previous : next;
}).pipe(Atom.withLabel("sidebar-provider-entries"));

// Most sidebar renders, such as each environment's reconnect, leave a row's props unchanged.
const MemoSortableThreadRow = memo(SortableThreadRow);

// Rows call the strategy only while dragging, so between drags one fixed strategy keeps them still.
const IDLE_SORTING_STRATEGY = () => null;

// A new strategy changes SortableContext's value, which re-renders every row. React Compiler can't
// memoize one built in the sidebar body from the derived drag order, but it memoizes one built here.
function SidebarSortableContext({
  children,
  items,
  dragging,
  enabled,
  settledOrder,
  settledExpanded,
  settledVisibleCount,
  routeThreadKey,
  snoozedThreadCount,
}: Required<
  Omit<Parameters<typeof createSidebarSortingStrategy>[0], "cardHeight" | "slimHeight">
> & {
  dragging: boolean;
  children: ReactNode;
}) {
  const strategy = dragging
    ? createSidebarSortingStrategy({
        items,
        enabled,
        settledOrder,
        settledExpanded,
        settledVisibleCount,
        routeThreadKey,
        snoozedThreadCount,
      })
    : IDLE_SORTING_STRATEGY;
  return (
    <SortableContext items={items.map(sidebarListItemId)} strategy={strategy}>
      {children}
    </SortableContext>
  );
}

const EMPTY_PROVIDER_ENTRIES: ReadonlyMap<string, SidebarProviderEntry> = new Map();
const EMPTY_THREADS: readonly EnvironmentThreadShell[] = [];
const EMPTY_DRAFT_IDS: readonly DraftId[] = [];

const REVEAL_ROW_CLASS_NAME =
  "flex h-9 w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 text-left text-sm text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground aria-disabled:cursor-default";
const SETTLED_SHELF_EXPANDED_KEY = "t3code:sidebar:settled-expanded";
const SNOOZED_SHELF_EXPANDED_KEY = "t3code:sidebar:snoozed-expanded";
const WORKING_SHELF_EXPANDED_KEY = "t3code:sidebar:working-expanded";

// The key the nested groups used, so a group someone collapsed stays collapsed.
const COLLAPSED_TASKS_KEY = "t3code:sidebar:closed-sections";
const CollapsedTaskIds = Schema.Array(Schema.String);
const NO_COLLAPSED_TASKS: ReadonlyArray<string> = [];
const MAX_COLLAPSED_TASKS = 200;

// A section is a thread group, which lives on its threads. One made here is kept until it is
// removed, so it can be empty.
const OWN_SECTIONS_KEY = "t3code:sidebar:sections";
const OwnSections = Schema.Array(
  Schema.Struct({ group: ThreadGroupSchema, workspaceKey: Schema.NullOr(Schema.String) }),
);
const NO_OWN_SECTIONS: typeof OwnSections.Type = [];
const SECTION_COLORS = ["teal", "orange", "blue", "red", "violet", "lime"] as const;

const inboxReturns = createInboxReturnTracker();
const sortSettled = createMemoizedSettledThreadSorter<EnvironmentThreadShell>();

type SidebarOptimisticDrop = {
  readonly key: string;
  readonly sourceSection: SidebarSection;
  readonly section: "pinned" | "active" | "settled";
  readonly occurredAt: string;
  readonly clearsSnooze: boolean;
  readonly order: readonly string[] | null;
  readonly keysAtDrop: ReadonlyMap<string, string | null>;
  readonly assignedKeys: ReadonlyMap<string, string>;
  /** Set when the drop moves the thread to another task, or out of its own. */
  readonly group?: { readonly to: ThreadGroup | null };
};

/** Threads put in a workspace by hand, which its projects do not decide. */
interface SidebarThreadPlacement {
  readonly byThreadId: ReadonlyMap<string, SidebarWorkspace>;
  /** The current workspace, or null when the list shows them all. */
  readonly currentKey: string | null;
  readonly holds: WorkspaceContents["holds"] | null;
  /** Threads the current workspace leaves out. */
  readonly hiddenIds: readonly string[];
  readonly projectFilterKeys: ReadonlySet<string> | null;
}

function isThreadInScope(
  thread: Pick<EnvironmentThreadShell, "id" | "environmentId" | "projectId" | "group">,
  scopedProjectKeys: ReadonlySet<string> | null,
  placement: SidebarThreadPlacement,
): boolean {
  if (scopedProjectKeys === null) return true;
  const projectKey = `${thread.environmentId}:${thread.projectId}`;
  const placed = placement.currentKey === null ? undefined : placement.byThreadId.get(thread.id);
  return placed === undefined
    ? scopedProjectKeys.has(projectKey) &&
        (placement.holds === null || placement.holds(thread)) &&
        !placement.hiddenIds.includes(thread.id)
    : placed.key === placement.currentKey &&
        (placement.projectFilterKeys === null || placement.projectFilterKeys.has(projectKey));
}

interface SidebarThreadPartitionInput {
  readonly threads: readonly EnvironmentThreadShell[];
  readonly scopedProjectKeys: ReadonlySet<string> | null;
  readonly placement: SidebarThreadPlacement;
  /** Narrows the scoped projects to one thread group. */
  readonly scopedGroupId: string | null;
  /** Tasks linked environments run for a listed thread; they show under it. */
  readonly delegatedUnderParent: ReadonlySet<string>;
  readonly serverConfigs: ReadonlySet<EnvironmentId>;
  readonly connectedEnvironmentIds: readonly EnvironmentId[];
  readonly optimisticDrop: SidebarOptimisticDrop | null;
  readonly workingShelfEnabled: boolean;
  /** Boring mode: folders list active threads by the user's latest message. */
  readonly sortActiveBySend: boolean;
  // Snooze wakes and the Working shelf's exit grace depend on the clock, so the
  // precise snooze-wake tick and the inbox tracker's expiry version are inputs:
  // a new key repartitions without waking the root on every wall-clock minute.
  readonly clockKey: string;
}

const EMPTY_ORDER_KEYS: ReadonlyMap<string, string | null> = new Map();
const EMPTY_REORDERABLE_KEYS: ReadonlySet<string> = new Set();

function deriveSidebarReorderKeys(input: {
  readonly enabled: boolean;
  readonly threads: readonly EnvironmentThreadShell[];
  readonly activeThreads: readonly EnvironmentThreadShell[];
  readonly workingShelfEnabled: boolean;
  readonly inboxReturnAt: (thread: EnvironmentThreadShell) => number | undefined;
  readonly draggableThreadKeys: ReadonlySet<string>;
  readonly threadByKey: ReadonlyMap<string, EnvironmentThreadShell>;
  readonly operableEnvironments: ReadonlySet<EnvironmentId>;
  readonly listsTasks: boolean;
}) {
  if (!input.enabled) {
    return {
      pinnedKeysById: EMPTY_ORDER_KEYS,
      activeKeysById: EMPTY_ORDER_KEYS,
      reorderableKeys: EMPTY_REORDERABLE_KEYS,
    };
  }
  const pinnedKeysById = new Map(
    input.threads.map((thread) => [threadShellKey(thread), thread.pinOrderKey ?? null] as const),
  );
  const activeKeysById = new Map<string, string | null>(
    input.threads.map((thread) => [threadShellKey(thread), thread.activeOrderKey ?? null] as const),
  );
  for (const [thread, key] of activeSortKeys(
    // Without task labels, grouped threads list one by one and none takes its place from its group.
    input.listsTasks
      ? input.activeThreads
      : input.activeThreads.map((thread) => (thread.group ? { ...thread, group: null } : thread)),
    input.workingShelfEnabled ? inboxActiveOrder(input.inboxReturnAt) : undefined,
  )) {
    activeKeysById.set(threadShellKey(thread), key);
  }
  const reorderableKeys = new Set<string>();
  for (const key of input.draggableThreadKeys) {
    const thread = input.threadByKey.get(key);
    if (thread && input.operableEnvironments.has(thread.environmentId)) {
      reorderableKeys.add(key);
    }
  }
  return { pinnedKeysById, activeKeysById, reorderableKeys };
}

const NO_HIDDEN_THREADS: readonly string[] = [];
const isWorkspaceMenuId = (id: string): id is `to-workspace:${string}` =>
  id.startsWith("to-workspace:");

function scrollSidebarToTop(content: HTMLElement | null) {
  content?.closest("[data-slot=scroll-area-viewport]")?.scrollTo({ top: 0 });
}

function threadShellKey(thread: Pick<SidebarThreadSummary, "environmentId" | "id">): string {
  return scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
}

const NO_DRAGGED_ORDER: readonly string[] = [];
function resolveDraggedSettledOrder(
  drag: { readonly activeKey: string; readonly occurredAt: string },
  threadByKey: ReadonlyMap<string, EnvironmentThreadShell>,
  settledThreads: readonly EnvironmentThreadShell[],
) {
  const thread = threadByKey.get(drag.activeKey);
  if (thread === undefined) return NO_DRAGGED_ORDER;
  return sortSettledThreads([
    ...settledThreads.filter((candidate) => threadShellKey(candidate) !== drag.activeKey),
    applySidebarThreadDrop(thread, "settled", drag.occurredAt),
  ]).map(threadShellKey);
}

function routeThreadOnly(
  threads: readonly EnvironmentThreadShell[],
  routeThreadKey: string | null,
): readonly EnvironmentThreadShell[] {
  if (routeThreadKey === null) return EMPTY_THREADS;
  const routeThread = threads.find((thread) => threadShellKey(thread) === routeThreadKey);
  return routeThread === undefined ? EMPTY_THREADS : [routeThread];
}

// Separate hooks cache maps independently of later Sidebar hooks and preserve dnd-kit inputs.
function useSidebarThreads(input: {
  readonly projectScopeKey: string;
  readonly scopedProjectKeys: ReadonlySet<string> | null;
  readonly placement: SidebarThreadPlacement;
  readonly scopedGroupId: string | null;
  readonly serverConfigs: ReadonlySet<EnvironmentId>;
  readonly connectedEnvironmentIds: readonly EnvironmentId[];
  readonly optimisticDrop: SidebarOptimisticDrop | null;
  readonly threads: readonly EnvironmentThreadShell[];
  readonly delegatedUnderParent: ReadonlySet<string>;
  readonly routeRowThreadKey: string | null;
  readonly departingThreadKey: string | null;
  // Set in boring mode: the project groups to fold active threads into, in order.
  readonly folderGroups: readonly SidebarProjectSnapshot[] | null;
  // Keeps folders with no active threads, so a project the user filtered to or pinned can start one.
  readonly keepEmptyFolders: (group: SidebarProjectSnapshot) => boolean;
}) {
  const {
    projectScopeKey,
    scopedProjectKeys,
    scopedGroupId,
    serverConfigs,
    connectedEnvironmentIds,
    optimisticDrop,
    threads,
    delegatedUnderParent,
    routeRowThreadKey,
    departingThreadKey,
    folderGroups,
    keepEmptyFolders: keepEmpty,
  } = input;
  const shelfRouteThreadKey = routeRowThreadKey === departingThreadKey ? null : routeRowThreadKey;
  // Folders already separate the work, so boring mode has no Working shelf.
  const workingShelfEnabled =
    useClientSettings((s) => s.sidebarWorkingShelfEnabled) && folderGroups === null;
  const inboxReturnsVersion = useSyncExternalStore(
    inboxReturns.subscribe,
    inboxReturns.getSnapshot,
  );
  // Minute-quantized clocks would delay second-precise snooze wakes by up to a minute.
  const snoozeWakeClock = useSnoozeWakeClock(threads);
  const [settledShelfExpanded, setSettledShelfExpanded] = useLocalStorage(
    SETTLED_SHELF_EXPANDED_KEY,
    false,
    Schema.Boolean,
  );
  const [snoozedShelfExpanded, setSnoozedShelfExpanded] = useLocalStorage(
    SNOOZED_SHELF_EXPANDED_KEY,
    false,
    Schema.Boolean,
  );
  const [workingShelfExpanded, setWorkingShelfExpanded] = useLocalStorage(
    WORKING_SHELF_EXPANDED_KEY,
    false,
    Schema.Boolean,
  );
  // Shared with the old per-project sidebar, so folders keep their open state.
  const projectExpandedById = useUiStateStore((store) => store.projectExpandedById);
  const setProjectExpanded = useUiStateStore((store) => store.setProjectExpanded);
  const [showAllFolderKeys, setShowAllFolderKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [settledTail, setSettledTail] = useState({
    scopeKey: projectScopeKey,
    count: THREAD_LIST_SETTLED_INITIAL_COUNT,
  });
  if (settledTail.scopeKey !== projectScopeKey) {
    setSettledTail({ scopeKey: projectScopeKey, count: THREAD_LIST_SETTLED_INITIAL_COUNT });
  }
  const settledVisibleCount =
    settledTail.scopeKey === projectScopeKey
      ? settledTail.count
      : THREAD_LIST_SETTLED_INITIAL_COUNT;

  const partition = partitionSidebarThreads({
    threads,
    scopedProjectKeys,
    placement: input.placement,
    scopedGroupId,
    delegatedUnderParent,
    serverConfigs,
    connectedEnvironmentIds,
    optimisticDrop,
    workingShelfEnabled,
    sortActiveBySend: folderGroups !== null,
    clockKey: `${snoozeWakeClock}:${inboxReturnsVersion}`,
  });

  const { pinnedThreads, snoozedThreads, settledThreads, hiddenThreads } = partition;
  // Folders separate threads by project already, and a list of one task needs no label.
  const listsTasks = folderGroups === null && scopedGroupId === null;
  // A CEO thread leads its section, or the whole list when it is in none.
  const leadsList = (thread: EnvironmentThreadShell) =>
    isCeoThread(thread) && !(listsTasks && thread.group);
  const ceoThreads = partition.activeThreads.filter(leadsList);
  const localLastVisitedAtById = useUiStateStore((store) => store.threadLastVisitedAtById);
  const [needsYouHold, setNeedsYouHold] = useState(NO_NEEDS_YOU_HOLD);
  const needsYou = deriveNeedsYou({
    // Boring mode keeps every thread of the filter in its project's folder.
    listed:
      folderGroups === null
        ? [
            ...partition.activeThreads.filter((thread) => !isCeoThread(thread)),
            ...partition.workingThreads,
          ]
        : EMPTY_THREADS,
    outside: partition.outsideThreads,
    openThreadKey: routeRowThreadKey,
    filterKey: projectScopeKey,
    hold: needsYouHold,
    visitedAt: (thread) =>
      resolveThreadLastVisitedAt(
        thread.lastVisitedAt,
        localLastVisitedAtById[threadShellKey(thread)],
      ),
    returnedAt: partition.inboxReturnAt,
  });
  if (needsYou.hold !== needsYouHold) setNeedsYouHold(needsYou.hold);
  const needsYouThreads = needsYou.threads;
  const withoutNeedsYou = (list: readonly EnvironmentThreadShell[]) =>
    needsYouThreads.length === 0
      ? list
      : list.filter((thread) => !needsYouThreads.includes(thread));
  const [collapsedTaskIds, setCollapsedTaskIds] = useLocalStorage(
    COLLAPSED_TASKS_KEY,
    NO_COLLAPSED_TASKS,
    CollapsedTaskIds,
  );
  const openThreads = withoutNeedsYou(
    partition.activeThreads.filter((thread) => !leadsList(thread)),
  );
  const activeThreads = listsTasks
    ? ceoThreadsFirst(adjacentGroupMembers(openThreads, true))
    : openThreads;
  const taskById = new Map<string, ThreadGroup>();
  for (const { group } of threads) {
    // A task's icon lives on its threads; the first that has one shows.
    if (group && !taskById.get(group.id)?.icon) taskById.set(group.id, group);
  }
  const workingThreads = withoutNeedsYou(partition.workingThreads);
  // The open thread keeps a row when the filter hides it, so the user can see where they are.
  const openHiddenThreads = routeThreadOnly(hiddenThreads, routeRowThreadKey).filter(
    (thread) =>
      !needsYouThreads.includes(thread) &&
      (input.placement.currentKey === null || thread.pinnedAt == null),
  );
  const topThreads = [...openHiddenThreads, ...ceoThreads, ...needsYouThreads];
  // Older settled threads load in pages; the shelf lists them only as far as they are loaded.
  const olderSettledShelf = useOlderSettledShelf({
    // Pages hold a project's threads, so they cannot fill a list of one group's.
    scopes:
      scopedGroupId === null
        ? resolveOlderSettledScopes({
            environmentIds: [...serverConfigs.keys()],
            scopedProjectKeys,
          })
        : [],
    expanded: settledShelfExpanded,
    visibleCount: settledVisibleCount,
  });
  const shelves = deriveThreadListShelves({
    workingThreads,
    snoozedThreads,
    settledThreads,
    workingShelfExpanded,
    snoozedShelfExpanded,
    settledShelfExpanded,
    workingRouteThreadKey: routeRowThreadKey,
    parkedRouteThreadKey: shelfRouteThreadKey,
    settledLimit: settledVisibleCount,
    flatGroups: true,
    isListedSettled: olderSettledShelf.isListed,
    unloadedSettledCount: olderSettledShelf.unloadedCount(partition.visibleThreads),
  });
  const olderSettledFailed = useOlderSettledShelfGrowth(
    olderSettledShelf,
    shelves.listedSettledThreads,
  );
  const {
    settledCount,
    hiddenSettledCount,
    renderedSettledThreads,
    visibleSnoozedThreads,
    visibleWorkingThreads,
  } = shelves;
  const projectFolders =
    folderGroups === null
      ? null
      : groupSidebarThreadsByProject(folderGroups, activeThreads, keepEmpty).map((folder) => {
          const collapsed = !resolveProjectExpanded(
            projectExpandedById,
            sidebarFolderExpansionKeys(folder.group),
          );
          const showAll = !collapsed && showAllFolderKeys.has(folder.group.projectKey);
          // A closed folder previews nothing; either way the open thread stays listed.
          const previewCount = collapsed ? 0 : PROJECT_FOLDER_PREVIEW_COUNT;
          const tail = folder.threads.slice(previewCount);
          const hidden = tail.filter((thread) => threadShellKey(thread) !== routeRowThreadKey);
          const listsAll = showAll || hidden.length === 0;
          return {
            group: folder.group,
            collapsed,
            threads: listsAll
              ? folder.threads
              : [
                  ...folder.threads.slice(0, previewCount),
                  ...routeThreadOnly(tail, routeRowThreadKey),
                ],
            hiddenThreads: listsAll ? EMPTY_THREADS : hidden,
            canShowLess: showAll && hidden.length > 0,
          };
        });
  // The open thread and CEO threads keep their row in a collapsed section.
  const isCollapsedAway = (thread: EnvironmentThreadShell) =>
    listsTasks &&
    thread.group != null &&
    collapsedTaskIds.includes(thread.group.id) &&
    !isCeoThread(thread) &&
    threadShellKey(thread) !== routeRowThreadKey;
  const collapsedThreadKeys = new Set(activeThreads.filter(isCollapsedAway).map(threadShellKey));
  const orderedThreads = [
    ...topThreads,
    ...pinnedThreads,
    ...(projectFolders === null
      ? activeThreads
      : projectFolders.flatMap((folder) => folder.threads)),
    ...visibleWorkingThreads,
    ...visibleSnoozedThreads,
    ...renderedSettledThreads,
  ];
  const sectionByThreadKey = new Map<string, SidebarSection>();
  for (const [list, section] of [
    [ceoThreads, "active"],
    [needsYouThreads, "active"],
    [openHiddenThreads, "active"],
    [openHiddenThreads.filter((thread) => partition.isSnoozed(thread)), "snoozed"],
    [openHiddenThreads.filter((thread) => thread.settledOverride === "settled"), "settled"],
    [pinnedThreads, "pinned"],
    [activeThreads, "active"],
    [workingThreads, "working"],
    [snoozedThreads, "snoozed"],
    [settledThreads, "settled"],
  ] as const) {
    for (const thread of list) sectionByThreadKey.set(threadShellKey(thread), section);
  }
  const keysIn = (section: SidebarSection) =>
    new Set([...sectionByThreadKey].flatMap(([key, listed]) => (listed === section ? [key] : [])));
  return {
    ...partition,
    activeThreads,
    workingThreads,
    ceoThreads,
    needsYouThreads,
    listsTasks,
    taskById,
    openHiddenThreads,
    hiddenThreadKeys: new Set(hiddenThreads.map(threadShellKey)),
    workingShelfEnabled,
    threads,
    searchableThreads: [
      ...topThreads.filter((thread) => hiddenThreads.includes(thread)),
      ...(optimisticDrop === null
        ? partition.searchableThreads
        : [
            ...pinnedThreads,
            ...partition.activeThreads,
            ...partition.workingThreads,
            ...snoozedThreads,
            ...settledThreads,
          ]),
    ],
    settledVisibleCount,
    settledCount,
    olderSettledShelf,
    olderSettledFailed,
    hiddenSettledCount,
    showMoreSettled: () =>
      setSettledTail((current) => ({
        scopeKey: current.scopeKey,
        count: current.count + THREAD_LIST_SETTLED_PAGE_COUNT,
      })),
    settledShelfExpanded,
    toggleSettledShelf: () => setSettledShelfExpanded((value) => !value),
    snoozedShelfExpanded,
    toggleSnoozedShelf: () => setSnoozedShelfExpanded((value) => !value),
    workingShelfExpanded,
    toggleWorkingShelf: () => setWorkingShelfExpanded((value) => !value),
    projectFolders,
    toggleProjectFolder: (group: SidebarProjectSnapshot) => {
      const keys = sidebarFolderExpansionKeys(group);
      setProjectExpanded(keys, !resolveProjectExpanded(projectExpandedById, keys));
    },
    toggleProjectFolderShowAll: (projectKey: string) =>
      setShowAllFolderKeys((current) => {
        const next = new Set(current);
        if (!next.delete(projectKey)) next.add(projectKey);
        return next;
      }),
    renderedSettledThreads,
    visibleSnoozedThreads,
    visibleWorkingThreads,
    collapsedThreadKeys,
    collapsedTaskIds,
    toggleTask: (id: string) =>
      setCollapsedTaskIds((current) =>
        current.includes(id)
          ? current.filter((other) => other !== id)
          : [...current, id].slice(-MAX_COLLAPSED_TASKS),
      ),
    orderedThreadKeys: orderedThreads
      .map(threadShellKey)
      .filter((key) => !collapsedThreadKeys.has(key)),
    threadByKey: new Map(orderedThreads.map((thread) => [threadShellKey(thread), thread] as const)),
    settledThreadKeys: keysIn("settled"),
    snoozedThreadKeys: keysIn("snoozed"),
    sectionByThreadKey,
    pinnedKeys: pinnedThreads.map(threadShellKey),
    activeKeys: activeThreads.map(threadShellKey),
  };
}

function partitionSidebarThreads(input: SidebarThreadPartitionInput) {
  const {
    threads,
    scopedProjectKeys,
    scopedGroupId,
    delegatedUnderParent,
    serverConfigs,
    optimisticDrop,
    workingShelfEnabled,
    sortActiveBySend,
  } = input;
  const preciseNow = new Date().toISOString();
  const inboxObservation = inboxReturns.observe(workingShelfEnabled ? threads : null);
  // Availability gates dragging only; sorting stays consistent across clients.
  const partition = partitionThreadList({
    threads:
      scopedProjectKeys === null && scopedGroupId === null
        ? threads
        : threads.filter(
            (thread) =>
              isThreadInScope(thread, scopedProjectKeys, input.placement) &&
              (scopedGroupId === null || thread.group?.id === scopedGroupId),
          ),
    flatGroups: true,
    groupActive: !sortActiveBySend && scopedGroupId === null,
    now: preciseNow,
    delegatedUnderParent,
    workingShelfEnabled,
    sortActiveBySend,
    isWorking: inboxObservation.isWorking,
    inboxReturnAt: inboxObservation.returnedAt,
    sortSettled,
    overrideThread: (thread, threadKey) => {
      if (optimisticDrop === null || optimisticDrop.key !== threadKey)
        // Neither work nor a pin takes a CEO thread out of its section.
        return isCeoThread(thread) &&
          thread.settledOverride !== "settled" &&
          !effectiveSnoozed(thread, { now: preciseNow })
          ? { section: "active", thread }
          : null;
      const projected = applySidebarThreadDrop(
        thread,
        optimisticDrop.section,
        optimisticDrop.occurredAt,
        optimisticDrop.assignedKeys.get(threadKey),
      );
      const group = optimisticDrop.group ? { group: optimisticDrop.group.to } : {};
      const section: SidebarSection =
        optimisticDrop.section === "pinned"
          ? "pinned"
          : optimisticDrop.section === "settled"
            ? "settled"
            : workingShelfEnabled && isThreadWorking(projected)
              ? "working"
              : "active";
      return {
        section,
        thread: optimisticDrop.clearsSnooze
          ? { ...projected, ...group }
          : {
              ...projected,
              ...group,
              snoozedAt: thread.snoozedAt,
              snoozedUntil: thread.snoozedUntil,
            },
      };
    },
  });
  const listed = new Set(partition.visibleThreads);
  const hiddenThreads =
    scopedProjectKeys === null && scopedGroupId === null
      ? EMPTY_THREADS
      : filterVisibleThreadListThreads(threads, { delegatedUnderParent }).filter(
          (thread) => !listed.has(thread),
        );
  const draggableThreadKeys = resolveSidebarReorderableThreadKeys({
    threads: partition.visibleThreads,
    serverConfigs,
    connectedEnvironmentIds: input.connectedEnvironmentIds,
  });
  return {
    pinnedThreads:
      optimisticDrop?.section !== "pinned" || optimisticDrop.order === null
        ? partition.pinnedThreads
        : orderItemsByPreferredIds({
            items: partition.pinnedThreads,
            preferredIds: optimisticDrop.order,
            getId: threadShellKey,
          }),
    draggableThreadKeys,
    activeThreads:
      optimisticDrop?.section !== "active" || optimisticDrop.order === null
        ? partition.activeThreads
        : orderItemsByPreferredIds({
            items: partition.activeThreads,
            preferredIds: optimisticDrop.order,
            getId: threadShellKey,
          }),
    workingThreads: partition.workingThreads,
    snoozedThreads: partition.snoozedThreads,
    settledThreads: partition.settledThreads,
    /** Threads the project or group filter leaves out, and those of them with open work. */
    hiddenThreads,
    outsideThreads: threadsWithOpenWork(hiddenThreads, preciseNow),
    isSnoozed: (thread: EnvironmentThreadShell) => effectiveSnoozed(thread, { now: preciseNow }),
    visibleThreads: partition.visibleThreads,
    searchableThreads: partition.searchableThreads,
    snoozeNow: preciseNow,
    inboxReturnAt: inboxObservation.returnedAt,
  };
}

function isOptimisticDropReleased(input: {
  readonly optimisticDrop: SidebarOptimisticDrop;
  readonly threads: readonly EnvironmentThreadShell[];
  readonly pinnedKeys: readonly string[];
  readonly activeKeys: readonly string[];
  readonly now: string;
}): boolean {
  const { optimisticDrop, threads, pinnedKeys, activeKeys, now } = input;
  const canonicalByKey = new Map(
    threads.map((thread) => [
      scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
      thread,
    ]),
  );
  const thread = canonicalByKey.get(optimisticDrop.key);
  if (thread === undefined || thread.archivedAt !== null) {
    return true;
  }
  const canonicalSection = effectiveSnoozed(thread, { now })
    ? "snoozed"
    : thread.settledOverride === "settled"
      ? "settled"
      : thread.pinnedAt != null
        ? "pinned"
        : "active";
  if (
    canonicalSection !== optimisticDrop.sourceSection &&
    canonicalSection !== optimisticDrop.section
  ) {
    return true;
  }
  if (optimisticDrop.order === null) {
    // Settle emits unpin/unsnooze too; hold projected fields and sort times until the whole move completes.
    if (
      canonicalSection === optimisticDrop.section &&
      thread.pinnedAt == null &&
      (!optimisticDrop.clearsSnooze || thread.snoozedUntil == null)
    ) {
      return true;
    }
    return false;
  }
  if (canonicalSection !== optimisticDrop.section) return false;
  if (optimisticDrop.clearsSnooze && thread.snoozedUntil != null) return false;
  const destinationKeys = optimisticDrop.section === "pinned" ? pinnedKeys : activeKeys;
  const canonicalDestination = destinationKeys.flatMap((key) => {
    const canonical = canonicalByKey.get(key);
    return canonical === undefined ? [] : [canonical];
  });
  const keyByThread = new Map(
    canonicalDestination.map((thread) => [
      scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
      (optimisticDrop.section === "pinned" ? thread.pinOrderKey : thread.activeOrderKey) ?? null,
    ]),
  );
  const heldOrder = optimisticDrop.order;
  const heldKeys = new Set(heldOrder);
  const membershipChanged =
    destinationKeys.length !== heldOrder.length ||
    destinationKeys.some((key) => !heldKeys.has(key));
  const foreignKeyLanded = destinationKeys.some((threadKey) => {
    const currentKey = keyByThread.get(threadKey) ?? null;
    if (currentKey === (optimisticDrop.keysAtDrop.get(threadKey) ?? null)) return false;
    return currentKey !== optimisticDrop.assignedKeys.get(threadKey);
  });
  const allAssignmentsLanded = [...optimisticDrop.assignedKeys].every(
    ([threadKey, orderKey]) => keyByThread.get(threadKey) === orderKey,
  );
  return membershipChanged || foreignKeyLanded || allAssignmentsLanded;
}

// Build maps in a hook so the compiler can prove they are frozen and cache them.
function useSidebarLookups(excludedEnvironmentIds: ReadonlySet<EnvironmentId>) {
  const projects = useProjects();
  const environments = useEnvironmentIdentities();
  const allServerConfigs = useServerConfigEnvironmentIds();
  const serverConfigs =
    excludedEnvironmentIds.size === 0
      ? allServerConfigs
      : new Set([...allServerConfigs].filter((id) => !excludedEnvironmentIds.has(id)));
  const providerEntriesByEnvironment = useAtomValue(sidebarProviderEntriesAtom);
  const projectGroups = useSidebarProjectGroups(excludedEnvironmentIds);
  const groupingSettings = useClientSettings(selectProjectGroupingSettings);
  const projectIconFallbacksByKey = useAtomValue(projectIconFallbacksByKeyAtom(groupingSettings));
  const environmentLabelById = new Map(
    environments.map((environment) => [environment.environmentId, environment.label] as const),
  );
  const projectByKey = new Map(
    projects.map((project) => [`${project.environmentId}:${project.id}`, project] as const),
  );
  const workspacesState = useSidebarWorkspaces();
  const placedByThreadId = workspaceByThreadId(workspacesState.workspaces);
  const workspacesByProjectKey = new Map<
    string,
    { readonly workspace: SidebarWorkspace; readonly holds: WorkspaceContents["holds"] }[]
  >();
  for (const workspace of workspacesState.workspaces) {
    const { projectKeys, holds } = workspaceContents(workspace, projects);
    for (const key of projectKeys) {
      const sharing = workspacesByProjectKey.get(key);
      if (sharing) sharing.push({ workspace, holds });
      else workspacesByProjectKey.set(key, [{ workspace, holds }]);
    }
  }
  const projectDisplayNameByKey = projectDisplayNamesByKey(
    projects,
    projectGroups.map((group) => ({
      key: group.projectKey,
      label: group.displayName,
      memberProjectRefs: group.memberProjectRefs,
    })),
  );
  return {
    environments,
    projects,
    serverConfigs,
    projectGroups,
    environmentLabelById,
    providerEntriesByEnvironment,
    projectByKey,
    projectDisplayNameByKey,
    projectIconFallbacksByKey,
    workspacesState,
    workspacesByProjectKey,
    placedByThreadId,
  };
}

function canOperateThreads(
  threads: ReadonlyArray<Pick<SidebarThreadSummary, "environmentId">>,
  triage = false,
): boolean {
  return threads.every((thread) =>
    triage
      ? threadTriagePermitted(thread.environmentId)
      : readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope),
  );
}

function checkThreadOperations(
  threads: ReadonlyArray<Pick<SidebarThreadSummary, "environmentId">>,
  triage = false,
  m: M,
): boolean {
  if (canOperateThreads(threads, triage)) return true;
  toastManager.add({
    type: "error",
    title: m(msg("Thread action unavailable")),
    description: m(msg("This connection cannot change one or more selected threads.")),
  });
  return false;
}

const SIDEBAR_DRAG_DISTANCE = 6;

// dnd-kit's 20% edge zone at full speed runs the list away while the pointer rests near the bottom.
const SIDEBAR_AUTO_SCROLL: AutoScrollOptions = { threshold: { x: 0, y: 0.05 }, acceleration: 3 };

const SIDEBAR_DRAG_LABEL_HEIGHT = 24;

// Continuations that outlive a render read the open thread from the router.
function readRouteThreadKey(router: AnyRouter): string | null {
  const target = resolveThreadRouteTarget(router.state.matches.at(-1)?.params ?? {});
  const draft =
    target?.kind === "draft"
      ? useComposerDraftStore.getState().getDraftSession(target.draftId)
      : null;
  const ref = resolveActiveThreadRouteRef(target, draft);
  return ref === null ? null : scopedThreadKey(ref);
}

export default function Sidebar({ routeReveal }: { routeReveal: SidebarRouteReveal }) {
  const gt = useGT();
  const messages = useMessages();
  const excludedIds = useUiStateStore((store) => store.sidebarExcludedEnvironmentIds);
  const excludedEnvironmentIds = new Set(excludedIds);
  const {
    environments,
    projects,
    serverConfigs,
    projectGroups,
    environmentLabelById,
    providerEntriesByEnvironment,
    projectByKey,
    projectDisplayNameByKey,
    projectIconFallbacksByKey,
    workspacesState,
    workspacesByProjectKey,
    placedByThreadId,
  } = useSidebarLookups(excludedEnvironmentIds);
  const delegatedUnderParent = useDelegatedUnderParent();
  const router = useRouter();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const composerRef = useComposerHandleContext();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const confirmThreadDelete = useClientSettings((s) => s.confirmThreadDelete);
  const confirmThreadArchive = useClientSettings((s) => s.confirmThreadArchive);
  const timestampFormat = useClientSettings((s) => s.timestampFormat);
  const threadPopoutWindowsEnabled = useClientSettings((s) => s.threadPopoutWindowsEnabled);
  const projectGroupingSettings = useClientSettings(selectProjectGroupingSettings);
  const {
    settleThread,
    unsettleThread,
    snoozeThread,
    unsnoozeThread,
    pinThread,
    unpinThread,
    confirmAndUnpinThread,
    requestThreadGroupUnpinConfirmation,
    requestThreadsUnpinConfirmation,
    turnThreadIntoProject,
    reorderPinnedThread,
    reorderActiveThread,
    markThreadUnread,
    archiveThread,
    deleteThread,
  } = useThreadActions();
  const updateThreadMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const regenerateThreadTitle = useOrchestrationCommand(threadEnvironment.regenerateTitle, {
    reportFailure: false,
  });
  const { copyToClipboard: copyPathToClipboard } = useCopyToClipboard<{ path: string }>({
    onError: (error) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Failed to copy path`,
          description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
        }),
      );
    },
  });
  const { copyToClipboard: copyBranchToClipboard } = useCopyToClipboard<{ branch: string }>({
    target: {
      target: "branch name",
      unavailableMessage: msg("Clipboard API is unavailable while copying branch name."),
      failureMessage: msg("Failed to copy branch name to the clipboard."),
    },
    onError: (error) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Failed to copy branch`,
          description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
        }),
      );
    },
  });
  const { copyToClipboard: copyThreadIdToClipboard } = useCopyToClipboard<{ threadId: ThreadId }>({
    onError: (error) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Failed to copy thread ID`,
          description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
        }),
      );
    },
  });
  const boringSidebarEnabled = useClientSettings((settings) => settings.boringSidebarEnabled);
  const groupTintEnabled = useClientSettings((settings) => settings.sidebarThreadGroupTint);
  const manualProjectOrder = useClientSettings(
    (settings) => settings.sidebarProjectSortOrder === "manual",
  );
  const folderRowsMultiline = useClientSettings((settings) => settings.boringSidebarMultilineRows);
  const storedRowLayout = useClientSettings((settings) => settings.sidebarRowLayout);
  const newThreadContext = useHandleNewThread();
  // Row callbacks capture only the handler; the rest of the context changes with the route.
  const { handleNewThread } = newThreadContext;
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const clearSelection = useThreadSelectionStore((s) => s.clearSelection);
  const toggleThreadSelection = useThreadSelectionStore((s) => s.toggleThread);
  const rangeSelectTo = useThreadSelectionStore((s) => s.rangeSelectTo);
  const acknowledgeWoke = useMarkThreadVisited();
  // A Settings or Usage modal keeps the thread behind it current.
  const routeTarget = useShownThreadRouteTarget().shownTarget;
  // Read matches, not location, so this agrees with the params routeTarget reads.
  const routeUtilityPathname = useMatches({
    select: (matches) =>
      matches.find((match) => isSidebarUtilityPage(match.pathname))?.pathname ?? null,
  });
  const routeDraftThread = useComposerDraftStore((store) =>
    routeTarget?.kind === "draft" ? store.getDraftSession(routeTarget.draftId) : null,
  );
  const routeDraftRedirect = useComposerDraftStore((store) =>
    routeTarget?.kind === "draft" ? store.getPromotedDraftRedirect(routeTarget.draftId) : null,
  );
  const environmentMachineById = useEnvironmentMachines();
  const projectGroupsRef = useRef(projectGroups);
  const persistedProjectScopeKeys = useUiStateStore((store) => store.sidebarProjectScopeKeys);
  const setPersistedProjectScopeKeys = useUiStateStore((store) => store.setSidebarProjectScopeKeys);
  const chosenWorkspace = useUiStateStore((store) => store.sidebarWorkspace);
  // Nothing announces an agent's edit to the file, so look again when the window returns and slowly
  // while it stays in view.
  useLiveRefresh(refreshSidebarWorkspaces, { key: "sidebar-workspaces", intervalMs: 60_000 });
  const allProjectSnapshotsReady = useAllEnvironmentProjectSnapshotsReady();
  const allProjectConfigsReady = useAtomValue(environmentProjects.projectConfigsReadyAtom);
  // Hold dropped rows until server placement is confirmed; block another pickup from replacing the hold.
  const [optimisticDrop, setOptimisticDrop] = useState<SidebarOptimisticDrop | null>(null);
  const threadSearchInputRef = useRef<HTMLInputElement>(null);
  const clearSearchHistoryRef = useRef<HTMLButtonElement>(null);
  const projectScopeTriggerRef = useRef<HTMLButtonElement>(null);
  const [searchFocused, setSearchFocused] = useState(false);
  const [threadSearchQuery, setThreadSearchQuery] = useState("");
  const recentSearches = useSearchQueryHistoryStore((state) => state.queries);
  const [searchHighlight] = useState(createSearchHighlight);
  const isSearchHighlightMoved = useStore(searchHighlight, ({ key }) => key !== null);
  const [lostSearchHighlightKey, setLostSearchHighlightKey] = useState<string | null>(null);
  const clearSearchHighlight = () => searchHighlight.setState({ key: null, scrollIntoView: true });
  const connectedEnvironmentIds = useConnectedEnvironmentIds().filter(
    (id) => !excludedEnvironmentIds.has(id),
  );
  const queuePendingFileDrop = useSidebarPendingFileDropStore((s) => s.queuePendingFileDrop);
  const clearPendingFileDrop = useSidebarPendingFileDropStore((s) => s.clearPendingFileDrop);
  const [renamingThreadRef, setRenamingThreadRef] = useState<ScopedThreadRef | null>(null);
  const canOperateRenamingThread = useEnvironmentScope(
    renamingThreadRef?.environmentId ?? null,
    AuthOrchestrationOperateScope,
  );
  // Losing operate access cancels the rename without committing the title, so
  // the editor does not return and take focus when access comes back.
  if (renamingThreadRef !== null && !canOperateRenamingThread) setRenamingThreadRef(null);
  const renamingThreadKey =
    renamingThreadRef !== null && canOperateRenamingThread
      ? scopedThreadKey(renamingThreadRef)
      : null;
  const [renamingTitle, setRenamingTitle] = useState("");
  const renamingOriginalTitleRef = useRef("");
  const settlingThreadKeysRef = useRef(new Set<string>());
  const threadListRef = useRef<HTMLUListElement | null>(null);
  const searchResultsListRef = useRef<HTMLUListElement | null>(null);
  const sidebarContentRef = useRef<HTMLDivElement | null>(null);
  const dragLabelOffsetRef = useRef(0);
  const listMotionRef = useRef<ReturnType<typeof createSidebarListMotion> | null>(null);
  const shiftGuardRef = useRef<ReturnType<typeof createSidebarShiftGuard> | null>(null);
  const [dragState, setDragState] = useState<{
    readonly activeKey: string;
    readonly activeSection: SidebarSection;
    readonly occurredAt: string;
    readonly activationY: number | null;
    readonly targetSection: SidebarSection | null;
    readonly contextDrag: boolean;
    /** How far drop hints and a row turning into a card can reach past the list end. */
    readonly reach: number;
  } | null>(null);
  const dragSensorRef = useRef<SidebarPointerSensor | null>(null);
  const contextDragKeyRef = useRef<string | null>(null);
  const folderMoveRowRef = useRef<HTMLElement | null>(null);
  const dragScrollRef = useRef<{
    readonly viewport: Element;
    readonly top: number;
    readonly labelHeight: number;
    outside: boolean;
  } | null>(null);
  const [actionSweep, setActionSweep] = useState<{
    action: SidebarSweepAction;
    keys: ReadonlySet<string>;
  } | null>(null);
  const snoozingThreadKeysRef = useRef(new Set<string>());
  const removeFromSelection = useThreadSelectionStore((s) => s.removeFromSelection);
  const openAddProjectCommandPalette = useStableCallback(() => {
    if (isMobile) setOpenMobile(false);
    openCommandPalette({ open: "add-project" });
  });
  const routeThreadRef = resolveActiveThreadRouteRef(
    routeTarget,
    routeDraftThread,
    routeDraftRedirect,
  );
  const routeThreadKey = routeThreadRef ? scopedThreadKey(routeThreadRef) : null;
  const pagePanelRef = usePagePanelRef();
  const shortcutPanelRef = routeThreadRef ?? pagePanelRef;

  // A selection made under one scope can hold threads the next scope hides.
  // The viewport outlives the scope and does not anchor, so a new list starts at the top.
  const chooseWorkspace = useStableCallback((workspace: SidebarWorkspaceSelection | null) => {
    clearSelection();
    useUiStateStore.getState().setSidebarWorkspace(workspace);
    scrollSidebarToTop(sidebarContentRef.current);
  });
  const setProjectScopeKeys = useStableCallback((keys: readonly string[]) => {
    clearSelection();
    setPersistedProjectScopeKeys(keys);
    scrollSidebarToTop(sidebarContentRef.current);
  });
  // A scope whose project is gone reads as all projects once every snapshot has
  // loaded. The stored keys are left alone, so the scope returns with its project.
  // An archived project's scope reads as all projects, matching the menu.
  const projectsLoaded = allProjectSnapshotsReady && allProjectConfigsReady;
  const workspaceFilter =
    chosenWorkspace === null
      ? null
      : resolveWorkspaceFilter({
          chosen: chosenWorkspace,
          state: workspacesState,
          projectsLoaded,
          groups: projectGroups,
        });
  // The project filter offers and narrows the workspace's projects. A pick from elsewhere is ignored.
  const workspaceGroups =
    workspaceFilter === null || workspaceFilter.projectKeys === null
      ? projectGroups
      : workspaceFilter.projectGroups;
  const workspaceProjectKeySet = workspaceFilter?.projectKeys ?? null;
  const scopeGroups = pickableProjectGroups(workspaceGroups);
  const projectScope = resolveSidebarProjectScope({
    groups: workspaceGroups,
    keys: persistedProjectScopeKeys,
    settings: projectGroupingSettings,
    canClearMissingScope: projectsLoaded,
  });
  const { projectScopeKeys } = projectScope;
  const isProjectFiltered = projectScope.scopedProjectKeys !== null;
  const scopedProjectGroups =
    isProjectFiltered || workspaceProjectKeySet === null ? projectScope.projectGroups : scopeGroups;
  // A project row can stand for several projects, of which the workspace may hold only some.
  const scopedProjectKeys =
    projectScope.scopedProjectKeys === null
      ? workspaceProjectKeySet
      : workspaceProjectKeySet === null
        ? projectScope.scopedProjectKeys
        : new Set(
            [...projectScope.scopedProjectKeys].filter((key) => workspaceProjectKeySet.has(key)),
          );
  const currentWorkspace = workspaceFilter?.workspace ?? null;
  const placement: SidebarThreadPlacement = {
    byThreadId: placedByThreadId,
    currentKey:
      workspaceFilter === null || chosenWorkspace?.name == null
        ? null
        : sidebarWorkspaceKey(chosenWorkspace.name),
    holds: workspaceFilter?.holds ?? null,
    hiddenIds: currentWorkspace?.hidden ?? NO_HIDDEN_THREADS,
    projectFilterKeys: projectScope.scopedProjectKeys,
  };
  const workspaceOf = (
    thread: Pick<EnvironmentThreadShell, "id" | "environmentId" | "projectId" | "group">,
  ) =>
    placedByThreadId.get(thread.id) ??
    workspacesByProjectKey
      .get(`${thread.environmentId}:${thread.projectId}`)
      ?.find(({ workspace, holds }) => holds(thread) && !workspace.hidden?.includes(thread.id))
      ?.workspace;
  /** Whether the workspace would list the thread if it did not leave it out. */
  const isHiddenIn = (workspace: SidebarWorkspace, thread: SidebarThreadSummary) =>
    workspace.hidden?.includes(thread.id) === true &&
    !placedByThreadId.has(thread.id) &&
    workspacesByProjectKey
      .get(`${thread.environmentId}:${thread.projectId}`)
      ?.some((entry) => entry.workspace === workspace && entry.holds(thread)) === true;
  const editWorkspaces = useAtomCommand(sidebarWorkspaces.edit, { reportFailure: false });
  const setThreadTag = useOrchestrationCommand(threadEnvironment.setTag, { reportFailure: false });
  /** Keeps a thread that joins this section in the workspace on screen, when it has only some of the project's sections. */
  const addSectionHere = (
    group: ThreadGroup,
    thread: {
      readonly environmentId: EnvironmentId;
      readonly projectId: EnvironmentThreadShell["projectId"];
    },
  ) => {
    const project = projectByKey.get(`${thread.environmentId}:${thread.projectId}`);
    if (
      currentWorkspace === null ||
      placement.holds === null ||
      placement.holds({ ...thread, group }) ||
      !project
    )
      return;
    const { key, name } = currentWorkspace;
    const addSections = [{ project: project.title, name: group.name, id: group.id }];
    for (const environmentId of currentWorkspace.environmentIds)
      void editWorkspaces({
        environmentId,
        input: { kind: "update", key, name, remove: [], add: [], addSections },
      });
  };
  const moveToWorkspace = useStableCallback(
    async (moved: readonly SidebarThreadSummary[], key: string | null) => {
      const { workspaces } = workspacesState;
      const target = workspaces.find((workspace) => workspace.key === key);
      if (moved.length === 0 || (key !== null && !target)) return;
      const threadIds = moved.map((thread) => thread.id);
      const environmentIds = new Set([
        ...(target?.environmentIds ?? []),
        ...workspaces
          .filter((workspace) =>
            workspace.threads?.some((id) => threadIds.some((own) => own === id)),
          )
          .flatMap((workspace) => workspace.environmentIds),
      ]);
      const results = await Promise.all(
        [...environmentIds].map((environmentId) =>
          editWorkspaces({ environmentId, input: { kind: "move-threads", key, threadIds } }),
        ),
      );
      const failed = results.find((result) => result._tag === "Failure");
      clearSelection();
      toastManager.add(
        stackedThreadToast(
          failed?._tag === "Failure"
            ? {
                type: "error",
                title: gt`Failed to move to workspace`,
                description:
                  thrownErrorMessage(squashAtomCommandFailure(failed), messages) ??
                  gt`Check the connection and try again.`,
              }
            : {
                type: "success",
                title: target
                  ? gt`Moved to ${{ workspace: target.name }}`
                  : gt`Moved back to its project's workspace`,
              },
        ),
      );
    },
  );
  const hideInWorkspace = useStableCallback(
    async (
      threads: readonly SidebarThreadSummary[],
      workspace: SidebarWorkspace,
      hide: boolean,
    ) => {
      const threadIds = threads.map((thread) => thread.id);
      const placedHere = threads.filter((thread) => workspace.threads?.includes(thread.id));
      const results = await Promise.all(
        workspace.environmentIds.map((environmentId) =>
          editWorkspaces({
            environmentId,
            input: { kind: "hide-threads", key: workspace.key, hide, threadIds },
          }),
        ),
      );
      clearSelection();
      const failed = results.find((result) => result._tag === "Failure");
      if (failed?._tag === "Failure") {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: hide
              ? gt`Failed to remove from ${{ workspace: workspace.name }}`
              : gt`Failed to show in ${{ workspace: workspace.name }}`,
            description:
              thrownErrorMessage(squashAtomCommandFailure(failed), messages) ??
              gt`Check the connection and try again.`,
          }),
        );
        return;
      }
      if (!hide) return;
      const toastId = toastManager.add(
        stackedThreadToast({
          type: "success",
          title: gt`Removed from ${{ workspace: workspace.name }}`,
          actionProps: {
            children: gt`Undo`,
            onClick: () => {
              toastManager.close(toastId);
              for (const environmentId of workspace.environmentIds)
                void editWorkspaces({
                  environmentId,
                  input: { kind: "hide-threads", key: workspace.key, hide: false, threadIds },
                });
              void moveToWorkspace(placedHere, workspace.key);
            },
          },
        }),
      );
    },
  );
  const isPinnedToRail = (thread: Pick<SidebarThreadSummary, "id">) =>
    workspacesState.pinned.some(({ threadId }) => threadId === thread.id);
  const pinToRail = useStableCallback(
    async (pinned: readonly SidebarThreadSummary[], pin: boolean) => {
      const threadIds = pinned.map((thread) => thread.id);
      const [first] = pinned;
      if (!first) return;
      const environmentIds = pin
        ? [primaryEnvironmentId ?? first.environmentId]
        : new Set(
            workspacesState.pinned
              .filter(({ threadId }) => threadIds.some((own) => own === threadId))
              .flatMap((entry) => entry.environmentIds),
          );
      const results = await Promise.all(
        [...environmentIds].map((environmentId) =>
          editWorkspaces({
            environmentId,
            input: { kind: "pin-threads", pin, threadIds },
          }),
        ),
      );
      clearSelection();
      const failed = results.find((result) => result._tag === "Failure");
      if (failed?._tag !== "Failure") return;
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: pin ? gt`Failed to pin to the rail` : gt`Failed to unpin from the rail`,
          description:
            thrownErrorMessage(squashAtomCommandFailure(failed), messages) ??
            gt`Check the connection and try again.`,
        }),
      );
    },
  );
  const [ownSections, setOwnSections] = useLocalStorage(
    OWN_SECTIONS_KEY,
    NO_OWN_SECTIONS,
    OwnSections,
  );
  const [isNamingSection, setIsNamingSection] = useState(false);
  const shownSections = ownSections.filter(
    (section) => section.workspaceKey === placement.currentKey,
  );
  const createSection = (name: string) => {
    setIsNamingSection(false);
    if (name.trim() === "") return;
    setOwnSections((current) => [
      ...current,
      {
        group: {
          id: randomUUID(),
          name: name.trim(),
          icon: {
            kind: "lucide",
            name: "folder",
            color: SECTION_COLORS[current.length % SECTION_COLORS.length]!,
          },
        },
        workspaceKey: placement.currentKey,
      },
    ]);
  };
  const chooseThreadGroup = useStableCallback((thread: SidebarThreadSummary) => {
    if (!thread.group) return;
    const isInWorkspace =
      placement.currentKey !== null && isThreadInScope(thread, scopedProjectKeys, placement);
    chooseWorkspace({
      name: isInWorkspace ? (chosenWorkspace?.name ?? null) : null,
      projects: isInWorkspace ? (chosenWorkspace?.projects ?? []) : [],
      groupId: thread.group.id,
    });
  });
  const isSearchingThreads = threadSearchQuery.trim().length > 0;
  const showRecentSearches = searchFocused && !isSearchingThreads && recentSearches.length > 0;
  const showThreadList = !isSearchingThreads && !showRecentSearches;
  const allThreads = useQuietThreadShells(isSearchingThreads);
  const protectCeo = useOrchestrationCommand(threadEnvironment.setAutoSettle);
  const protectionAttempts = useRef(new Map<string, number>());
  const configuredEnvironments = useServerConfigEnvironmentIds();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Sync older CEO marks with the server's automatic settlement opt-out.
  useEffect(() => {
    for (const thread of allThreads) {
      if (
        !isCeoThread(thread) ||
        thread.autoSettleDisabledAt != null ||
        thread.archivedAt != null ||
        thread.settledOverride === "settled" ||
        !configuredEnvironments.has(thread.environmentId) ||
        !readEnvironmentSupportsAutoSettleOptOut(thread.environmentId) ||
        !canOperateThreads([thread])
      )
        continue;
      const key = threadShellKey(thread);
      const attempts = protectionAttempts.current;
      // A failed optimistic update also refreshes the shells. Avoid a retry loop while offline.
      if (Date.now() - (attempts.get(key) ?? 0) < 60_000) continue;
      attempts.set(key, Date.now());
      void protectCeo({
        environmentId: thread.environmentId,
        input: { threadId: thread.id, enabled: false },
      });
    }
  }, [allThreads, protectCeo, configuredEnvironments]);
  const threads =
    excludedEnvironmentIds.size === 0
      ? allThreads
      : allThreads.filter((thread) => !excludedEnvironmentIds.has(thread.environmentId));
  const pinWorkspaces = usePinWorkspaces();
  const workspaceThreads =
    currentWorkspace === null
      ? threads
      : threads.map((thread) => {
          if (thread.pinnedAt == null || placedByThreadId.has(thread.id)) return thread;
          const name = pinWorkspaces[threadShellKey(thread)];
          const memberships = workspacesByProjectKey.get(
            `${thread.environmentId}:${thread.projectId}`,
          );
          const owner = pinWorkspaceKey(thread, memberships ?? [], name);
          return owner === currentWorkspace.key
            ? thread
            : { ...thread, pinnedAt: null, pinOrderKey: null };
        });
  const promotingDraftThreadKeys = usePromotingDraftThreadKeys();
  const listedThreads =
    promotingDraftThreadKeys.length === 0
      ? workspaceThreads
      : workspaceThreads.map((thread) =>
          promotingDraftThreadKeys.includes(threadShellKey(thread))
            ? asLaunchingThread(thread)
            : thread,
        );
  const routeRowThreadKey =
    routeThreadRef === null
      ? null
      : scopedThreadKey(resolveListedAncestorThreadRef(routeThreadRef, threads));
  // The open draft's first send names its thread in place; a finalized draft reached by
  // navigation resolves through its redirect instead, and still reveals.
  const routeKeyInPlace = routeDraftThread?.promotedTo != null;
  // An unsent draft or a utility page such as Pull Requests lists no row but is
  // still a route, so returning to the previous thread counts as a new route;
  // null is left for Settings' gap.
  const routeRevealKey =
    routeRowThreadKey ??
    (routeTarget?.kind === "draft"
      ? `draft:${routeTarget.draftId}`
      : routeUtilityPathname === null
        ? null
        : `page:${routeUtilityPathname}`);

  const chosenGroupId = workspaceFilter === null ? null : (chosenWorkspace?.groupId ?? null);
  const scopedGroup =
    chosenGroupId === null
      ? undefined
      : threads.find((thread) => thread.archivedAt === null && thread.group?.id === chosenGroupId)
          ?.group;
  // A group that no longer has threads filters nothing, once every machine has listed its own.
  const scopedGroupId = scopedGroup || !projectsLoaded ? chosenGroupId : null;
  const isFiltered = scopedProjectKeys !== null || scopedGroupId !== null;
  const workspaceName =
    workspaceFilter === null ? null : (workspaceFilter.workspace?.name ?? chosenWorkspace!.name);
  const workspaceLabel =
    workspaceFilter === null
      ? null
      : [workspaceName, scopedGroupId === null ? null : scopedGroup?.name]
          .filter(Boolean)
          .join(" · ") || null;
  const projectFilterLabel = scopedProjectGroups.map((project) => project.displayName).join(", ");
  const filterLabel = isProjectFiltered ? projectFilterLabel : (workspaceLabel ?? "");
  const projectScopeKey = JSON.stringify([
    projectScopeKeys,
    workspaceName,
    scopedGroupId,
    excludedIds,
  ]);
  const changeEnvironmentFilter = useStableCallback((next: ReadonlySet<EnvironmentId>) => {
    const keys = filterSidebarProjectScopeKeysByEnvironment({
      groups: projectGroups,
      environmentIds: environments.map((environment) => environment.environmentId),
      keys: persistedProjectScopeKeys,
      settings: projectGroupingSettings,
      excludedEnvironmentIds: next,
    });
    clearSelection();
    clearSearchHighlight();
    scrollSidebarToTop(sidebarContentRef.current);
    useUiStateStore.setState({
      sidebarExcludedEnvironmentIds: [...next],
      sidebarProjectScopeKeys: [...keys],
    });
  });
  const toggleProjectScopeKey = useStableCallback((key: string) =>
    setProjectScopeKeys(
      projectScopeKeys.includes(key)
        ? persistedProjectScopeKeys.filter(
            (candidate) =>
              resolveSidebarProjectScopeKey({
                groups: projectGroups,
                key: candidate,
                settings: projectGroupingSettings,
              }) !== key,
          )
        : [...persistedProjectScopeKeys, key],
    ),
  );
  const revealActiveRow = useActiveRowReveal(routeReveal, routeRevealKey, routeKeyInPlace);
  const [departingThreadKey, setDepartingThreadKey] = useState<string | null>(null);
  if (departingThreadKey !== null && departingThreadKey !== routeThreadKey) {
    setDepartingThreadKey(null);
  }
  const departRouteThread = (threadKey: string) => setDepartingThreadKey(threadKey);
  const stayOnRouteThread = (threadKey: string) =>
    setDepartingThreadKey((current) => (current === threadKey ? null : current));
  const showProjectEnvironments = projectGroupsSpanEnvironments(projectGroups);
  const rowLayout = resolveSidebarRowLayout(storedRowLayout);
  const searchEnvironmentLabels =
    environmentLabelById.size > 1
      ? Object.fromEntries(
          connectedEnvironmentIds.flatMap((environmentId) => {
            const label = environmentLabelById.get(environmentId);
            return label === undefined ? [] : [[environmentId, label]];
          }),
        )
      : undefined;
  const threadSearch = useThreadSearch(connectedEnvironmentIds, threadSearchQuery, {
    ...(scopedProjectKeys === null
      ? {}
      : {
          projectIdsByEnvironment: groupProjectIdsByEnvironment(
            projects
              .filter((project) => scopedProjectKeys.has(`${project.environmentId}:${project.id}`))
              .map((project) => scopeProjectRef(project.environmentId, project.id)),
          ),
        }),
    ...(searchEnvironmentLabels === undefined
      ? {}
      : { environmentLabels: searchEnvironmentLabels }),
  });
  const routeDraftIdForRows = routeTarget?.kind === "draft" ? routeTarget.draftId : null;
  const draftTerminalLabels = useDraftTerminalLabels();

  const openProjectSettings = useStableCallback(
    (projectGroup: SidebarProjectSnapshot, projectRef?: ScopedProjectRef) => {
      if (isMobile) {
        setOpenMobile(false);
      }
      void router.navigate({
        to: "/projects/$projectKey",
        params: {
          projectKey: getSidebarProjectSettingsKey(
            projectGroup,
            projectGroupingSettings,
            projects,
            projectRef,
          ),
        },
      });
    },
  );
  const { canPinProjectGroup: canPinProject, setProjectGroupPinned } = useProjectPin();
  const [draggedProjectKey, setDraggedProjectKey] = useState<string | null>(null);
  const draggedProject =
    draggedProjectKey === null
      ? undefined
      : projectGroups.find((group) => group.projectKey === draggedProjectKey);
  const dropProject = useStableCallback((target: SidebarProjectSnapshot) => {
    if (!draggedProject) return;
    useUiStateStore
      .getState()
      .reorderProjects(
        projectGroups,
        projectGroups.indexOf(draggedProject),
        projectGroups.indexOf(target),
      );
    setDraggedProjectKey(null);
  });
  const startThreadInProjectFolder = useStableCallback((group: SidebarProjectSnapshot) => {
    if (isMobile) setOpenMobile(false);
    const [entry] = buildSidebarProjectPickerEntries({
      groups: [group],
      preferredProjectRef: resolveThreadActionProjectRef({
        ...newThreadContext,
        activeThread: newThreadContext.activeThread ?? undefined,
      }),
    });
    const target = entry?.targetProject ?? group;
    void handleNewThread(readNewThreadProjectRef(scopeProjectRef(target.environmentId, target.id)));
  });
  const handleProjectFolderContextMenu = useStableCallback(
    (
      group: SidebarProjectSnapshot,
      position: { x: number; y: number },
      source: ContextMenuSource,
    ) => {
      const api = readLocalApi();
      if (!api) return;
      void (async () => {
        const clicked = await settlePromise(() =>
          api.contextMenu.show(
            [
              { id: "new-thread", label: gt`New thread` },
              { id: "copy-path", label: gt`Copy path` },
              ...(canPinProject(group)
                ? [
                    group.pinned
                      ? { id: "unpin", label: gt`Unpin project`, icon: "pin-off" }
                      : { id: "pin", label: gt`Pin project`, icon: "pin" },
                  ]
                : []),
              { id: "project-settings", label: gt`Project settings`, icon: "settings" },
            ],
            position,
            source,
          ),
        );
        if (clicked._tag === "Failure") return;
        switch (clicked.value) {
          case "new-thread":
            startThreadInProjectFolder(group);
            return;
          case "copy-path":
            copyPathToClipboard(group.workspaceRoot, { path: group.workspaceRoot });
            return;
          case "pin":
          case "unpin":
            setProjectGroupPinned(group, clicked.value === "pin");
            return;
          case "project-settings":
            openProjectSettings(group);
            return;
        }
      })();
    },
  );

  const {
    pinnedThreads,
    draggableThreadKeys,
    activeThreads,
    workingThreads,
    snoozedThreads,
    settledThreads,
    ceoThreads,
    needsYouThreads,
    openHiddenThreads,
    hiddenThreadKeys,
    collapsedThreadKeys,
    collapsedTaskIds,
    toggleTask,
    listsTasks,
    taskById,
    inboxReturnAt,
    workingShelfEnabled,
    snoozeNow,
    searchableThreads,
    settledVisibleCount,
    settledCount,
    olderSettledShelf,
    olderSettledFailed,
    hiddenSettledCount,
    showMoreSettled,
    settledShelfExpanded,
    toggleSettledShelf,
    snoozedShelfExpanded,
    toggleSnoozedShelf,
    workingShelfExpanded,
    toggleWorkingShelf,
    projectFolders,
    toggleProjectFolder,
    toggleProjectFolderShowAll,
    renderedSettledThreads,
    visibleSnoozedThreads,
    visibleWorkingThreads,
    orderedThreadKeys,
    threadByKey,
    settledThreadKeys,
    snoozedThreadKeys,
    sectionByThreadKey,
    pinnedKeys,
    activeKeys,
  } = useSidebarThreads({
    projectScopeKey,
    placement,
    scopedProjectKeys,
    scopedGroupId,
    serverConfigs,
    connectedEnvironmentIds,
    optimisticDrop,
    threads: listedThreads,
    delegatedUnderParent,
    routeRowThreadKey,
    departingThreadKey,
    folderGroups: boringSidebarEnabled
      ? scopedProjectKeys === null
        ? // An archived project keeps a folder for its active threads, below the rest.
          [...scopeGroups, ...projectGroups.filter((project) => project.archived)]
        : scopedProjectGroups
      : null,
    keepEmptyFolders: (group) => scopedProjectKeys !== null || (group.pinned && !group.archived),
  });

  const setThreadGroups = useSetThreadGroups();
  // Ranked across environments as the palette ranks them, so one
  // environment's list does not sit above another's better matches; rows
  // lock in place once multi-environment responses settle or the user navigates.
  const searchCandidates = isSearchingThreads
    ? filterSearchableThreads(searchableThreads)
    : searchableThreads;
  const searchProjectTitleOf = (thread: EnvironmentThreadShell) => {
    const key = `${thread.environmentId}:${thread.projectId}` as const;
    const project = projectByKey.get(key);
    return project && !project.isScratch
      ? (projectDisplayNameByKey.get(key) ?? project.title)
      : null;
  };
  const searchEnvironmentLabelOf =
    environmentLabelById.size > 1
      ? (thread: EnvironmentThreadShell) => environmentLabelById.get(thread.environmentId) ?? null
      : undefined;
  const threadByMatchKey =
    threadSearch.matches.length === 0
      ? null
      : new Map(
          searchCandidates.map((thread) => [
            threadSearchMatchKey({ environmentId: thread.environmentId, threadId: thread.id }),
            thread,
          ]),
        );
  const searchSubjectOf = (key: string) => {
    const thread = threadByMatchKey?.get(key);
    return thread
      ? threadSearchSubject(
          thread,
          searchProjectTitleOf(thread),
          searchEnvironmentLabelOf?.(thread),
        )
      : undefined;
  };
  // oxlint-disable-next-line react/purity -- Recency ranking samples the clock when the search matches change; the compiler recomputes it only then.
  const searchRankedAt = Date.now();
  const rankedServerMatches =
    threadByMatchKey === null
      ? []
      : rankMessageMatches(
          threadSearch.matches,
          (match) => searchSubjectOf(threadSearchMatchKey(match)),
          foldSearchQuery(threadSearchQuery),
          searchRankedAt,
          // A list filter, as on mobile: a pick would move rows unexplained.
          { picks: false },
        );
  const serverMatchByKey = new Map(
    rankedServerMatches.map((match) => [threadSearchMatchKey(match), match] as const),
  );
  const [shownMessageOrder, setShownMessageOrder] = useState<ShownOrder | null>(null);
  const messageOrder = nextShownOrder(
    shownMessageOrder,
    threadSearch.query,
    [...serverMatchByKey.keys()],
    Number.POSITIVE_INFINITY,
    {
      locked: isSearchHighlightMoved || threadSearch.isSettled,
      canLead: (key) =>
        canLeadThreadList({
          match: serverMatchByKey.get(key),
          subject: searchSubjectOf(key),
          openThreadKey: routeRowThreadKey,
          query: threadSearch.query,
          now: searchRankedAt,
        }),
    },
  );
  if (messageOrder !== shownMessageOrder) setShownMessageOrder(messageOrder);
  const leadKey = leadFor(messageOrder, threadSearchQuery);
  const { results: threadSearchResults, contentMatches: threadContentResults } = searchThreadList(
    searchCandidates,
    threadSearchQuery,
    new Map(messageOrder.keys.map((key) => [key, { leads: key === leadKey }])),
    undefined,
    {
      projectTitleOf: searchProjectTitleOf,
      ...(searchEnvironmentLabelOf === undefined
        ? {}
        : { environmentLabelOf: searchEnvironmentLabelOf }),
      // Keep the unvirtualized sidebar search list bounded when a query matches a large project name.
      titleLimit: 50,
    },
  );
  // Only rows listed for their messages show one, and open find on it.
  const threadSearchMatchByKey = new Map(
    threadContentResults.flatMap((thread) => {
      const key = threadSearchMatchKey({
        environmentId: thread.environmentId,
        threadId: thread.id,
      });
      const match = serverMatchByKey.get(key);
      return match ? [[key, match] as const] : [];
    }),
  );
  const searchResultKeys = showRecentSearches
    ? recentSearches
    : threadSearchResults.map((thread) =>
        scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
      );

  // Reads the highlight without following it, so a move does not render the sidebar.
  const missingSearchHighlightKey = useStore(searchHighlight, ({ key }) =>
    key === null || searchResultKeys.includes(key) ? null : key,
  );
  if (missingSearchHighlightKey !== null && missingSearchHighlightKey !== lostSearchHighlightKey) {
    setLostSearchHighlightKey(missingSearchHighlightKey);
  }
  const readActiveSearchResultIndex = () =>
    activeSearchResultIndex(searchResultKeys, searchHighlight.getState().key, showRecentSearches);
  const highlightSearchResult = (index: number, isKeyboard: boolean) => {
    // Setting the same null again can still render the sidebar once.
    if (lostSearchHighlightKey !== null) setLostSearchHighlightKey(null);
    searchHighlight.setState({
      key: searchResultKeys[index] ?? null,
      isKeyboard,
      scrollIntoView: isKeyboard,
    });
  };
  const highlightHoveredSearchResult = useStableCallback((index: number) => {
    if (readActiveSearchResultIndex() !== index) highlightSearchResult(index, false);
  });

  const orderedThreadKeysRef = useRef(orderedThreadKeys);
  // Read changing maps/sets through refs so streamed events preserve row callbacks.
  const threadByKeyRef = useRef(threadByKey);
  const settledThreadKeysRef = useRef(settledThreadKeys);
  const snoozedThreadKeysRef = useRef(snoozedThreadKeys);

  const { draftIds, routeDraftComposer } = useSidebarDrafts(
    scopedProjectKeys,
    routeDraftIdForRows,
    draftTerminalLabels,
    excludedEnvironmentIds,
  );
  // Draft rows sit above the threads, so jumps and traversal reach them first.
  // Search hides them, so they drop out while it is open.
  const listedDraftIds = showThreadList ? draftIds : EMPTY_DRAFT_IDS;
  const draftIdByRowKey = new Map<string, DraftId>(listedDraftIds.map((id) => [`draft:${id}`, id]));
  const orderedRowKeys = [...draftIdByRowKey.keys(), ...orderedThreadKeys];
  const routeDraftRowKey = `draft:${routeDraftIdForRows}`;
  const routeRowKey = draftIdByRowKey.has(routeDraftRowKey) ? routeDraftRowKey : routeRowThreadKey;

  const jumpLabelByKey = (() => {
    const mapping = new Map<string, string>();
    for (const [index, rowKey] of orderedRowKeys.entries()) {
      const jumpCommand = threadJumpCommandForIndex(index);
      if (!jumpCommand) break;
      const label = shortcutLabelForCommand(keybindings, jumpCommand);
      if (label) mapping.set(rowKey, label);
    }
    return mapping;
  })();

  const navigateToThread = (threadRef: ScopedThreadRef, state?: HistoryState) => {
    if (useThreadSelectionStore.getState().selectedThreadKeys.size > 0) {
      clearSelection();
    }
    if (isMobile) {
      setOpenMobile(false);
    }
    return router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(threadRef),
      ...(state ? { state } : {}),
    });
  };

  const navigateToDraft = (draftId: DraftId, state?: HistoryState) => {
    clearSelection();
    if (isMobile) {
      setOpenMobile(false);
    }
    return router.navigate({
      to: "/draft/$draftId",
      params: { draftId },
      ...(state ? { state } : {}),
    });
  };

  const handleFileDrop = async (target: ScopedThreadRef | DraftId, files: File[]) => {
    const location =
      typeof target === "string"
        ? ({ to: "/draft/$draftId", params: { draftId: target } } as const)
        : ({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(target) } as const);
    const landedBefore = router.buildLocation(location).pathname === router.state.location.pathname;
    if (landedBefore) {
      queuePendingFileDrop({ target, files });
      return;
    }

    // Hand files to the composer only once this drop's own history entry commits. Wait on that
    // entry, not navigate: TanStack leaves navigate pending when a blocker declines the push,
    // and settles it early when a later navigation starts.
    const navigationId = `sidebar-file-drop-${(nextFileDropNavigationId += 1)}`;
    const settled = Promise.withResolvers<void>();
    let queuedId: string | null = null;
    const unsubscribeCommit = router.history.subscribe(({ location }) => {
      if (location.state.sidebarFileDropId !== navigationId) return;
      if (queuedId === null) queuedId = queuePendingFileDrop({ target, files });
      settled.resolve();
    });
    const unsubscribeBlocked = onNavigationBlocked(router.history, (state) => {
      if (state.sidebarFileDropId === navigationId) settled.resolve();
    });
    const state = { sidebarFileDropId: navigationId };
    const navigation =
      typeof target === "string" ? navigateToDraft(target, state) : navigateToThread(target, state);
    navigation.catch(() => {
      if (queuedId !== null) clearPendingFileDrop(queuedId);
      settled.resolve();
    });
    await settled.promise;
    unsubscribeCommit();
    unsubscribeBlocked();
  };

  const changeThreadSearch = (query: string) => {
    setThreadSearchQuery(query);
    searchHighlight.setState({ key: null, isKeyboard: false, scrollIntoView: true });
  };
  const clearThreadSearch = () => {
    useSearchQueryHistoryStore.getState().remember(threadSearchQuery);
    changeThreadSearch("");
  };
  const selectThreadSearchResult = useStableCallback((thread: EnvironmentThreadShell) => {
    useSearchQueryHistoryStore.getState().remember(threadSearchQuery);
    const ref = scopeThreadRef(thread.environmentId, thread.id);
    // A row listed for a message match opens find on it, as the palette does.
    const match = threadSearchMatchByKey.get(
      threadSearchMatchKey({ environmentId: thread.environmentId, threadId: thread.id }),
    );
    const query = threadSearch.query;
    navigateToThread(ref);
    if (match) openThreadFindOnQuery(scopedThreadKey(ref), findForMessageMatch(match, query));
  });
  const handleThreadSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape" && !showThreadList) {
      event.preventDefault();
      event.stopPropagation();
      if (isSearchingThreads) clearThreadSearch();
      else event.currentTarget.blur();
      return;
    }
    const count = searchResultKeys.length;
    if (count === 0) {
      if (event.key === "Enter" && isSearchingThreads)
        useSearchQueryHistoryStore.getState().remember(threadSearchQuery);
      return;
    }
    const activeIndex = readActiveSearchResultIndex();
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      const from = activeIndex < 0 && step < 0 ? 0 : activeIndex;
      highlightSearchResult((from + step + count) % count, true);
      return;
    }
    if (event.key === "Enter" && activeIndex >= 0) {
      event.preventDefault();
      if (showRecentSearches) {
        changeThreadSearch(recentSearches[activeIndex]!);
        return;
      }
      const result = threadSearchResults[activeIndex];
      if (result) selectThreadSearchResult(result);
    }
  };

  // The ref write stops the compiler memoizing this, and every row receives it.
  const startThreadRename = useStableCallback((threadRef: ScopedThreadRef, title: string) => {
    if (!readEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope)) return;
    setRenamingThreadRef(threadRef);
    setRenamingTitle(title);
    renamingOriginalTitleRef.current = title;
  });
  const cancelThreadRename = () => setRenamingThreadRef(null);
  const commitThreadRename = (threadRef: ScopedThreadRef, title: string) => {
    const originalTitle = renamingOriginalTitleRef.current;
    void (async () => {
      if (!readEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope)) return;
      const trimmed = title.trim();
      setRenamingThreadRef(null);
      if (trimmed.length === 0) {
        toastManager.add({ type: "warning", title: gt`Thread title cannot be empty` });
        return;
      }
      if (trimmed === originalTitle) return;
      const result = await updateThreadMetadata({
        environmentId: threadRef.environmentId,
        input: { threadId: threadRef.threadId, title: trimmed },
      });
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Failed to rename thread`,
            description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
          }),
        );
      }
    })();
  };

  const readOpensPullRequestsInRightPanel = useStableCallback(() => routeThreadRef !== null);
  const handleThreadClick = (event: ReactMouseEvent, threadRef: ScopedThreadRef) => {
    if (isSidebarNestedLinkClick(event.target)) return;
    const isMac = isMacPlatform(navigator.platform);
    const isModClick = isMac ? event.metaKey : event.ctrlKey;
    const threadKey = scopedThreadKey(threadRef);
    const openThreadKey =
      routeRowThreadKey !== null && orderedThreadKeysRef.current.includes(routeRowThreadKey)
        ? routeRowThreadKey
        : null;
    if (isModClick) {
      event.preventDefault();
      toggleThreadSelection(threadKey, openThreadKey);
      return;
    }
    if (event.shiftKey) {
      event.preventDefault();
      rangeSelectTo(threadKey, orderedThreadKeysRef.current, openThreadKey);
      return;
    }
    // macOS keeps counting quick clicks across rows, so only the open row's trailing click is a double-click.
    if (routeThreadKey === threadKey) {
      if (isTrailingDoubleClick(event.detail)) return;
      // Staying on the same route skips the usual thread-entry focus effect.
      if (event.detail === 1 && !isMobile && !window.matchMedia("(pointer: coarse)").matches) {
        const { terminalOpen } = selectThreadTerminalUiState(
          useTerminalUiStateStore.getState().terminalUiStateByThreadKey,
          threadRef,
        );
        if (!terminalOpen) composerRef?.current?.focusAtEnd();
      }
    }
    navigateToThread(threadRef);
    if (routeThreadKey !== threadKey) return;
    const doc = event.currentTarget.ownerDocument;
    restoreFocusOnThreadReenter(threadRef, doc);
    if (renamingThreadKey === threadKey) return;
    // Focus left the row, so its own F2 rename cannot see the key; honour F2 as the next key.
    const disarm = () => {
      doc.removeEventListener("keydown", onNextKey, true);
      doc.removeEventListener("pointerdown", disarm, true);
    };
    const onNextKey = (keyEvent: KeyboardEvent) => {
      disarm();
      const thread = threadByKeyRef.current.get(threadKey);
      if (keyEvent.key !== "F2" || keyEvent.defaultPrevented || !thread) return;
      // Focus may be back in a terminal, which must not also send F2 to its program.
      keyEvent.preventDefault();
      keyEvent.stopPropagation();
      startThreadRename(threadRef, thread.title);
    };
    doc.addEventListener("keydown", onNextKey, true);
    doc.addEventListener("pointerdown", disarm, true);
  };
  const handleThreadClickStable = useStableCallback(handleThreadClick);

  // Snapshot navigation before partition mutation; background parks use a null plan.
  const planForwardNavigation = (
    threadKey: string,
    coParkingKeys?: ReadonlySet<string>,
    wrap = true,
  ): (() => void) | null => {
    if (readRouteThreadKey(router) !== threadKey) return null;
    const shell = threadByKeyRef.current.get(threadKey);
    const orderedKeys = orderedThreadKeysRef.current;
    const settledKeys = settledThreadKeysRef.current;
    const snoozedKeys = snoozedThreadKeysRef.current;
    const anchorKey = routeThreadKey === threadKey ? routeRowThreadKey : null;
    const currentIndex = orderedKeys.indexOf(anchorKey ?? threadKey);
    const nextCardRefs =
      currentIndex === -1
        ? []
        : [
            ...orderedKeys.slice(currentIndex + 1),
            ...(wrap ? orderedKeys.slice(0, currentIndex) : []),
          ].flatMap((key) => {
            const thread = threadByKeyRef.current.get(key);
            return thread &&
              !settledKeys.has(key) &&
              !snoozedKeys.has(key) &&
              !coParkingKeys?.has(key)
              ? [scopeThreadRef(thread.environmentId, thread.id)]
              : [];
          });
    return () => {
      // Another client can delete, settle or snooze a candidate while the park is pending.
      const now = new Date().toISOString();
      const nextRef = nextCardRefs.find((ref) => {
        const thread = readThreadShell(ref);
        return (
          thread !== null &&
          thread.settledOverride !== "settled" &&
          !effectiveSnoozed(thread, { now })
        );
      });
      if (nextRef) navigateToThread(nextRef);
      else if (shell) {
        void handleNewThread(
          readNewThreadProjectRef(scopeProjectRef(shell.environmentId, shell.projectId)),
        );
      } else void router.navigate({ to: "/" });
    };
  };

  const attemptSettle = (
    threadRef: ScopedThreadRef,
    opts: { coSettlingKeys?: ReadonlySet<string> } = {},
  ) => {
    void (async () => {
      const threadKey = scopedThreadKey(threadRef);
      if (settlingThreadKeysRef.current.has(threadKey)) return;
      settlingThreadKeysRef.current.add(threadKey);
      const navigateAfterSettle = planForwardNavigation(threadKey, opts.coSettlingKeys);
      if (navigateAfterSettle) departRouteThread(threadKey);
      const result = await settleThread(threadRef);
      settlingThreadKeysRef.current.delete(threadKey);
      if (result._tag === "Failure") {
        stayOnRouteThread(threadKey);
        if (!isAtomCommandInterrupted(result)) {
          const error = squashAtomCommandFailure(result);
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: gt`Failed to settle thread`,
              description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
            }),
          );
        }
        return;
      }
      if (
        shouldNavigateAfterThreadPark({
          threadKey,
          currentThreadKey: readRouteThreadKey(router),
          action: "settle",
          now: new Date().toISOString(),
          thread: readThreadShell(threadRef),
        })
      ) {
        navigateAfterSettle?.();
      } else {
        stayOnRouteThread(threadKey);
      }
    })();
  };
  const attemptSettleStable = useStableCallback(attemptSettle);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers this sidebar's settle handler in the module-level settleAndAdvance registry
  useEffect(() => registerSettleAndAdvance(attemptSettleStable), [attemptSettleStable]);
  // Send-and-next stops at the end of the list (new thread) instead of wrapping to the top.
  const planNextThreadStable = useStableCallback(
    (threadRef: ScopedThreadRef) =>
      planForwardNavigation(scopedThreadKey(threadRef), undefined, false) ?? (() => {}),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers this sidebar's list order in the module-level advanceToNextThread registry
  useEffect(() => registerAdvanceToNextThread(planNextThreadStable), [planNextThreadStable]);
  const settleThreads = (threadKeys: readonly string[]) => {
    const coSettlingKeys = new Set(threadKeys);
    for (const threadKey of threadKeys) {
      const thread = threadByKeyRef.current.get(threadKey);
      if (!thread || thread.settledOverride === "settled") continue;
      attemptSettle(scopeThreadRef(thread.environmentId, thread.id), { coSettlingKeys });
    }
  };
  const attemptUnsettle = (threadRef: ScopedThreadRef) => {
    void (async () => {
      const result = await unsettleThread(threadRef);
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Failed to un-settle thread`,
            description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
          }),
        );
      }
    })();
  };
  const attemptUnsnooze = (threadRef: ScopedThreadRef) => {
    void (async () => {
      const result = await unsnoozeThread(threadRef);
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Failed to wake thread`,
            description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
          }),
        );
      }
    })();
  };
  const restrictBelowPins: Modifier = (args) =>
    restrictBelowSidebarLabel(args, dragLabelOffsetRef.current);
  const dndModifiers = [
    restrictToVerticalAxis,
    restrictBelowPins,
    restrictToFirstScrollableAncestor,
  ];
  const attachListMotionRef = (node: HTMLUListElement) => {
    threadListRef.current = node;
    const motion = createSidebarListMotion(node);
    listMotionRef.current = motion;
    motion.update(false);
    const shiftGuard = createSidebarShiftGuard(node);
    shiftGuardRef.current = shiftGuard;
    return () => {
      // Search replaces this list while the Sidebar stays mounted, and a drag
      // whose rows are gone can never drop. The compiler memoizes this callback
      // with no deps (it reads only refs), so the cleanup runs only on unmount.
      dragSensorRef.current?.cancel();
      motion.dispose();
      shiftGuard.dispose();
      if (listMotionRef.current === motion) listMotionRef.current = null;
      if (shiftGuardRef.current === shiftGuard) shiftGuardRef.current = null;
      if (threadListRef.current === node) threadListRef.current = null;
    };
  };

  const attachTreeRef = (node: HTMLUListElement) => {
    const detachMotion = attachListMotionRef(node);
    const detachTree = attachSidebarTree(node);
    return () => {
      detachTree?.();
      detachMotion();
    };
  };

  // Folder rows drag out to the composer or onto another project's folder. Folders own their
  // order, so nothing sorts in the list.
  const isContextDrag =
    projectFolders !== null ||
    dragState?.contextDrag === true ||
    dragState?.activeSection === "working";
  const dragTargetSection = isContextDrag ? null : (dragState?.targetSection ?? null);
  const finishThreadDrag = (started: boolean) => {
    dragSensorRef.current = null;
    contextDragKeyRef.current = null;
    const scroll = dragScrollRef.current;
    dragScrollRef.current = null;
    endThreadContextDrag();
    showFolderMoveTarget(null);
    if (started) {
      listMotionRef.current?.release(scroll && !scroll.outside ? scroll.labelHeight : 0);
      setDragState(null);
    }
  };
  const attachDragSensor = (sensor: SidebarPointerSensor) => {
    dragSensorRef.current = sensor;
  };
  const cancelThreadDrag = () => {
    dragSensorRef.current?.cancel();
  };
  const contextDragThreads = (): ReadonlyArray<ScopedThreadRef> => {
    const key = contextDragKeyRef.current;
    if (key === null) return [];
    const selected = useThreadSelectionStore.getState().selectedThreadKeys;
    const keys = selected.has(key) ? [...selected] : [key];
    return keys.flatMap((candidate) => {
      const ref = parseScopedThreadKey(candidate);
      return ref ? [ref] : [];
    });
  };
  // The folder a lone thread would move to, opened in the menu's "Move to project" dialog.
  const resolveFolderMove = (point: { x: number; y: number }) => {
    const key = contextDragKeyRef.current;
    const thread = key === null ? undefined : threadByKeyRef.current.get(key);
    if (
      !thread ||
      contextDragThreads().length !== 1 ||
      !canMoveThreadWorkspace(thread) ||
      !threadRuntimeCanArchive(thread.runtime)
    ) {
      return null;
    }
    const row = document
      .elementFromPoint(point.x, point.y)
      ?.closest<HTMLElement>("[data-project-folder]");
    const group = row
      ? projectGroupsRef.current.find((group) => group.projectKey === row.dataset.projectFolder)
      : undefined;
    const members = group?.memberProjects.filter(
      (member) => member.environmentId === thread.environmentId,
    );
    if (!row || !members || members.some((member) => member.id === thread.projectId)) return null;
    const project = members.find((member) => !member.archivedAt && !member.isScratch);
    return project ? { row, thread, projectId: project.id } : null;
  };
  const showFolderMoveTarget = (row: HTMLElement | null) => {
    if (folderMoveRowRef.current === row) return;
    folderMoveRowRef.current?.removeAttribute("data-thread-move-over");
    row?.setAttribute("data-thread-move-over", "");
    folderMoveRowRef.current = row;
  };
  const resolveWorkspaceDrop = (point: { x: number; y: number }) =>
    document
      .elementFromPoint(point.x, point.y)
      ?.closest<HTMLElement>("[data-workspace-drop],[data-rail-pin-drop]") ?? null;
  const pointerOutsideThreadList = (point: { x: number; y: number }) => {
    // Search results replace the thread list, so only one of them is mounted.
    const bounds = (threadListRef.current ?? searchResultsListRef.current)?.getBoundingClientRect();
    return bounds !== undefined && (point.x < bounds.left || point.x > bounds.right);
  };
  // The path out of the list often crosses dnd-kit's edge zone, which autoscrolls the sidebar.
  const restoreDragScroll = () => {
    const scroll = dragScrollRef.current;
    if (!scroll) return;
    scroll.outside = true;
    if (scroll.viewport.scrollTop !== scroll.top) scroll.viewport.scrollTop = scroll.top;
  };
  const moveThreadContextDrag = (point: { x: number; y: number }) => {
    // Search results cannot reorder, so their context preview starts inside the list.
    const contextDrag = searchResultsListRef.current !== null || pointerOutsideThreadList(point);
    const scroll = dragScrollRef.current;
    const updateDragState = () =>
      setDragState((current) =>
        current === null || current.contextDrag === contextDrag
          ? current
          : { ...current, contextDrag },
      );
    // The list regains the labels' room before the scroll back, or a short list clamps it.
    if (!contextDrag && scroll?.outside) flushSync(updateDragState);
    else updateDragState();
    const folderMove = contextDrag ? null : resolveFolderMove(point);
    showFolderMoveTarget(folderMove?.row ?? (contextDrag ? resolveWorkspaceDrop(point) : null));
    if (!contextDrag) {
      if (scroll?.outside) {
        scroll.outside = false;
        scroll.viewport.scrollTop = scroll.top + scroll.labelHeight;
      }
      if (folderMove === null) {
        endThreadContextDrag();
        return false;
      }
      moveThreadContextDragGhost(point, {
        title: folderMove.thread.title.trim() || gt`Thread`,
        count: 1,
      });
      return true;
    }
    restoreDragScroll();
    const threads = contextDragThreads();
    const dragKey = contextDragKeyRef.current ?? "";
    const threadRef = parseScopedThreadKey(dragKey);
    const title = (threadRef && readThreadShell(threadRef)?.title.trim()) || gt`Thread`;
    moveThreadContextDragGhost(point, { title, count: threads.length });
    return true;
  };
  const dropThreadContextDrag = (point: { x: number; y: number }) => {
    const folderMove = resolveFolderMove(point);
    if (folderMove) {
      const { thread, projectId } = folderMove;
      openThreadWorkspaceDialog(
        scopeThreadRef(thread.environmentId, thread.id),
        "project",
        projectId,
      );
      return true;
    }
    if (!pointerOutsideThreadList(point)) return false;
    restoreDragScroll();
    const workspaceTile = resolveWorkspaceDrop(point);
    if (workspaceTile) {
      const dropped = contextDragThreads().flatMap((ref) => readThreadShell(ref) ?? []);
      if (workspaceTile.dataset.railPinDrop !== undefined) void pinToRail(dropped, true);
      else void moveToWorkspace(dropped, workspaceTile.dataset.workspaceDrop || null);
      return true;
    }
    dropThreadContext(point, contextDragThreads());
    return true;
  };
  // useSensor memoizes options identity; fresh options rebuild DndContext and every sortable row.
  const pointerSensorOptions = {
    distance: SIDEBAR_DRAG_DISTANCE,
    onAttach: attachDragSensor,
    onFinish: finishThreadDrag,
    onMove: moveThreadContextDrag,
    onDrop: dropThreadContextDrag,
    commitReleasePosition: true,
  };
  const dndSensors = useSensors(useSensor(SidebarPointerSensor, pointerSensorOptions));
  const sectionByThreadKeyRef = useRef(sectionByThreadKey);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes committed list data to refs read by stable drag and sweep callbacks
  useLayoutEffect(() => {
    projectGroupsRef.current = projectGroups;
    orderedThreadKeysRef.current = orderedThreadKeys;
    threadByKeyRef.current = threadByKey;
    settledThreadKeysRef.current = settledThreadKeys;
    snoozedThreadKeysRef.current = snoozedThreadKeys;
    sectionByThreadKeyRef.current = sectionByThreadKey;
  });
  const startActionSweep = useStableCallback(
    (threadRef: ScopedThreadRef, action: SidebarSweepAction, event: PointerEvent) => {
      const originKey = scopedThreadKey(threadRef);
      const originSection = sectionByThreadKeyRef.current.get(originKey);
      const canApply = (key: string) => {
        const thread = threadByKeyRef.current.get(key);
        return (
          thread !== undefined &&
          sectionByThreadKeyRef.current.get(key) === originSection &&
          serverConfigs.has(thread.environmentId)
        );
      };
      let targetKey: string | null = null;
      let sweptKeys: string[] = [];
      const sweepTo = (key: string | null) => {
        if (key === null || key === targetKey) return;
        targetKey = key;
        sweptKeys = resolveSidebarSweepKeys(orderedThreadKeysRef.current, originKey, key, canApply);
        setActionSweep({ action, keys: new Set(sweptKeys) });
      };
      dragSensorRef.current = new SidebarPointerSensor({
        active: originKey,
        event,
        options: {
          distance: SIDEBAR_DRAG_DISTANCE,
          onAttach: () => {},
          onFinish: () => {
            dragSensorRef.current = null;
            setActionSweep(null);
          },
          // Leaving the list backs out of the press: show no sweep, and a release there applies nothing.
          onMove: (point) => {
            if (!pointerOutsideThreadList(point)) return false;
            targetKey = null;
            sweptKeys = [];
            setActionSweep(null);
            return true;
          },
          onDrop: pointerOutsideThreadList,
        },
        onPending: () => {},
        onStart: () => sweepTo(originKey),
        onMove: ({ y }) =>
          sweepTo(threadListRef.current && sidebarThreadKeyAtY(threadListRef.current, y)),
        onEnd: () => {
          const keys = sweptKeys.filter(canApply);
          if (action === "settle") {
            settleThreads(keys);
            return;
          }
          for (const key of keys) {
            const ref = parseScopedThreadKey(key);
            if (ref === null) continue;
            if (action === "unsettle") attemptUnsettle(ref);
            else attemptUnsnooze(ref);
          }
        },
        onCancel: () => {},
        onAbort: () => {},
      });
    },
  );
  // Release during render when server state catches up so canonical order appears in the same frame.
  if (
    optimisticDrop !== null &&
    isOptimisticDropReleased({
      optimisticDrop,
      threads,
      pinnedKeys,
      activeKeys,
      now: snoozeNow,
    })
  ) {
    setOptimisticDrop(null);
  }
  const attemptPin = (threadRef: ScopedThreadRef) => {
    void (async () => {
      const result = await pinThread(threadRef);
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Failed to pin thread`,
            description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
          }),
        );
      }
    })();
  };
  const attemptUnpin = (
    threadRef: ScopedThreadRef,
    confirmation?: ReturnType<typeof requestThreadGroupUnpinConfirmation>,
  ) => {
    void (async () => {
      const result = await confirmAndUnpinThread(threadRef, confirmation);
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Failed to unpin thread`,
            description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
          }),
        );
      }
    })();
  };
  const handleThreadDragStart = (event: DragStartEvent) => {
    const activeKey = String(event.active.id);
    contextDragKeyRef.current = activeKey;
    const activeSection = sectionByThreadKey.get(activeKey);
    if (activeSection === undefined) return;
    listMotionRef.current?.suspend();
    const list = threadListRef.current;
    const viewport = list?.closest('[data-slot="scroll-area-viewport"]');
    // The labels are sized in rem, and the interface font size setting changes the root size.
    const labelHeight =
      (SIDEBAR_DRAG_LABEL_HEIGHT *
        Number.parseFloat(getComputedStyle(document.documentElement).fontSize)) /
      16;
    // dnd-kit compensates for the headers above the lifted row once, on pickup.
    dragScrollRef.current =
      viewport && projectFolders === null && activeSection !== "working"
        ? {
            viewport,
            top: viewport.scrollTop,
            labelHeight: labelHeight * (activeSection === "pinned" ? 1 : 2),
            outside: false,
          }
        : null;
    // The lifted row stops under the label of the first section it can drop in.
    const header = list?.querySelector<HTMLElement>('[data-testid="sidebar-pinned-header"]');
    if (list && header) {
      const listRect = list.getBoundingClientRect();
      const scale = list.offsetWidth > 0 ? listRect.width / list.offsetWidth : 1;
      dragLabelOffsetRef.current =
        header.getBoundingClientRect().top - listRect.top + labelHeight * scale;
    } else {
      dragLabelOffsetRef.current = 0;
    }
    const firstShelf = list?.querySelector(
      '[data-testid="sidebar-working-header"], [data-testid="sidebar-snoozed-header"], [data-testid="sidebar-settled-header"]',
    );
    const scale = labelHeight / SIDEBAR_DRAG_LABEL_HEIGHT;
    // Match the sorting strategy's measured card height and fallback when the list has only slim rows.
    const cardGrowth =
      activeSection === "settled" || activeSection === "snoozed"
        ? (list
            ?.querySelector('[data-testid="sidebar-row-card"]')
            ?.closest("li")
            ?.getBoundingClientRect().height ?? 82 * scale) -
          36 * scale
        : 0;
    const hints =
      Number(
        activeThreads.length === 0 || (activeSection === "active" && activeThreads.length === 1),
      ) +
      Number(
        renderedSettledThreads.length === 0 ||
          (activeSection === "settled" && renderedSettledThreads.length === 1),
      );
    setDragState({
      activeKey,
      activeSection,
      targetSection: activeSection,
      contextDrag: false,
      // Two labels, the hints, and a slim row turning into a card, less the space above the shelves
      // and the room the list gains for the labels.
      reach:
        2 * labelHeight +
        hints * (36 * scale + 1) +
        cardGrowth -
        (firstShelf ? Number.parseFloat(getComputedStyle(firstShelf).marginTop) : 0) -
        (viewport && dragScrollRef.current
          ? Math.max(
              0,
              viewport.clientHeight + dragScrollRef.current.labelHeight - viewport.scrollHeight,
            )
          : 0),
      occurredAt: new Date().toISOString(),
      activationY:
        event.activatorEvent instanceof PointerEvent ? event.activatorEvent.clientY : null,
    });
  };
  const hasProjectFolders = projectFolders !== null && projectFolders.length > 0;
  // Subscribe to draft content only when an otherwise empty sidebar could toggle its empty state.
  const canShowEmptyState =
    showThreadList &&
    draftIds.length === 0 &&
    needsYouThreads.length + ceoThreads.length + openHiddenThreads.length === 0 &&
    !hasProjectFolders &&
    pinnedThreads.length + activeThreads.length + workingThreads.length + snoozedThreads.length ===
      0 &&
    (settledCount === 0 || isFiltered);
  const showEmptyState = useComposerDraftStore(
    (store) =>
      canShowEmptyState &&
      !Object.entries(store.draftThreadsByThreadKey).some(
        ([draftKey, session]) =>
          session.promotedTo == null &&
          !excludedEnvironmentIds.has(session.environmentId) &&
          (scopedProjectKeys === null ||
            scopedProjectKeys.has(`${session.environmentId}:${session.projectId}`)) &&
          (draftTerminalLabel(session, draftTerminalLabels) !== null ||
            composerDraftHasUserContent(store.draftsByThreadKey[draftKey])),
      ),
  );
  const sidebarListItemsFresh = ((): readonly SidebarListItem[] => {
    const rowsOf = (
      list: readonly EnvironmentThreadShell[],
      section: SidebarSection,
    ): SidebarListItem[] =>
      list.map((thread) => ({ kind: "thread", key: threadShellKey(thread), section }));
    // Boring mode keeps a pinned open project or one the user filtered to, so it can start a thread.
    if (
      !hasProjectFolders &&
      !(listsTasks && shownSections.length > 0) &&
      pinnedThreads.length +
        activeThreads.length +
        workingThreads.length +
        snoozedThreads.length +
        settledCount ===
        0
    ) {
      return [];
    }
    const items: SidebarListItem[] = [{ kind: "marker", marker: "pinned-header" }];
    const pinnedRows = rowsOf(pinnedThreads, "pinned");
    items.push(...pinnedRows);
    items.push({ kind: "marker", marker: "pinned-divider" });
    const activeRows: SidebarListItem[] = listsTasks
      ? shownSections
          .filter(({ group }) => !activeThreads.some((thread) => thread.group?.id === group.id))
          .map(({ group }) => ({
            kind: "group",
            key: `group:active:${group.id}`,
            section: "active",
            group: group.id,
          }))
      : [];
    let task: string | null = null;
    for (const thread of activeThreads) {
      const group = (listsTasks && thread.group?.id) || null;
      const key = threadShellKey(thread);
      if (group !== null && group !== task)
        activeRows.push({
          kind: "group",
          key: `group:active:${group}`,
          section: "active",
          group,
          ...(collapsedTaskIds.includes(group) ? { collapsed: true } : {}),
        });
      task = group;
      activeRows.push({
        kind: "thread",
        key,
        section: "active",
        ...(group ? { group } : {}),
        ...(collapsedThreadKeys.has(key) ? { hidden: true } : {}),
      });
    }
    items.push({ kind: "marker", marker: "active-placeholder" });
    items.push(...activeRows);
    if (workingThreads.length > 0) {
      items.push({ kind: "marker", marker: "working-header" });
      items.push(...rowsOf(visibleWorkingThreads, "working"));
    }
    if (snoozedThreads.length > 0) {
      items.push({ kind: "marker", marker: "snoozed-header" });
      items.push(...rowsOf(visibleSnoozedThreads, "snoozed"));
    }
    items.push({ kind: "marker", marker: "settled-header" });
    const settledRows = rowsOf(renderedSettledThreads, "settled");
    items.push({ kind: "marker", marker: "settled-placeholder" });
    items.push(...settledRows);
    return items;
  })();
  // Preserve the list while streamed updates leave order unchanged to retain row memoization.
  const sidebarListItemsKey = sidebarListItemsFresh
    .map((item) =>
      item.kind === "marker"
        ? item.marker
        : `${item.section}:${item.key}:${item.group ?? ""}:${item.kind === "group" ? item.collapsed : item.hidden}`,
    )
    .join("\n");
  const [sidebarListItemsState, setSidebarListItems] = useState(sidebarListItemsFresh);
  const [sidebarListItemsKeyState, setSidebarListItemsKeyState] = useState(sidebarListItemsKey);
  let sidebarListItems = sidebarListItemsState;
  if (sidebarListItemsKeyState !== sidebarListItemsKey) {
    setSidebarListItemsKeyState(sidebarListItemsKey);
    setSidebarListItems(sidebarListItemsFresh);
    // Update the local list too; threadByKey already omits rows moved into collapsed shelves.
    sidebarListItems = sidebarListItemsFresh;
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels the dnd-kit drag sensor when the dragged row leaves the list
  useEffect(() => {
    if (
      dragState !== null &&
      !sidebarListItems.some((item) => item.kind !== "marker" && item.key === dragState.activeKey)
    ) {
      cancelThreadDrag();
    }
  }, [cancelThreadDrag, dragState, sidebarListItems]);
  // Only order, section, or draft changes need layout reads and motion.
  const listMotionLayoutKey = [
    openHiddenThreads.map(threadShellKey).join("\n"),
    ceoThreads.map(threadShellKey).join("\n"),
    needsYouThreads.map(threadShellKey).join("\n"),
    sidebarListItemsKey,
    projectFolders
      ?.map(
        (folder) =>
          `${folder.group.projectKey}:${folder.canShowLess}:${folder.threads.map(threadShellKey).join(",")}`,
      )
      .join("\n") ?? "",
    draftIds.join("\n"),
  ].join("\0");
  const listMotionAnimate = dragState === null && sidebarListItems.length + draftIds.length > 0;
  // Cache on both fields so layout-key changes trigger the effect even when animate is unchanged.
  const listMotionPass = { layoutKey: listMotionLayoutKey, animate: listMotionAnimate };
  const shelfLayoutKey = [
    workingShelfExpanded,
    snoozedShelfExpanded,
    settledShelfExpanded,
    showEmptyState,
  ].join(":");
  const previousShelfLayoutKeyRef = useRef(shelfLayoutKey);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records moved rows and updates list motion after each layout-affecting commit
  useLayoutEffect(() => {
    shiftGuardRef.current?.update();
    // Expanding a shelf or hiding the empty state shifts offsets even for stationary rows.
    const shelvesUnchanged = previousShelfLayoutKeyRef.current === shelfLayoutKey;
    previousShelfLayoutKeyRef.current = shelfLayoutKey;
    listMotionRef.current?.update(listMotionPass.animate && shelvesUnchanged);
  }, [listMotionPass, shelfLayoutKey]);
  const handleThreadDragOver = (event: DragOverEvent) => {
    const target = event.over
      ? resolveSidebarDropTarget(sidebarListItems, String(event.active.id), String(event.over.id))
      : null;
    const targetSection = target?.section ?? null;
    setDragState((current) =>
      current === null ||
      current.activeKey !== String(event.active.id) ||
      current.targetSection === targetSection
        ? current
        : { ...current, targetSection },
    );
  };

  // Keep non-drag orders constant to preserve sorting strategy and row identity during streaming.
  const draggedSettledOrder =
    dragState === null
      ? NO_DRAGGED_ORDER
      : resolveDraggedSettledOrder(dragState, threadByKey, settledThreads);
  const operableEnvironments = useEnvironmentsWithScope(
    connectedEnvironmentIds.map((environmentId) => ({ environmentId })),
    AuthOrchestrationOperateScope,
  );
  const { pinnedKeysById, activeKeysById, reorderableKeys } = deriveSidebarReorderKeys({
    enabled: dragState !== null,
    threads: listedThreads,
    activeThreads,
    workingShelfEnabled,
    inboxReturnAt,
    draggableThreadKeys,
    threadByKey,
    operableEnvironments,
    listsTasks,
  });
  const draggedKey = dragState?.activeKey;
  const dragActivationY = dragState?.activationY;
  // What dropping the dragged row on `overId` does. Null when the drop changes nothing.
  const planDrop = (activeKey: string, overId: string) => {
    const target = resolveSidebarDropTarget(sidebarListItems, activeKey, overId);
    if (target === null) return null;
    const thread = threadByKey.get(activeKey);
    const source = sectionByThreadKey.get(activeKey);
    if (thread === undefined || source === undefined) return null;
    const plan = planSidebarThreadDrop({
      activeKey,
      activeSection: source,
      activePinned: thread.pinnedAt != null,
      activeSettled: thread.settledOverride === "settled",
      supportsSettlement: serverConfigs.has(thread.environmentId),
      target,
      pinnedOrder: pinnedKeys,
      pinnedKeysById,
      reorderableKeys,
      activeOrder: activeKeys,
      activeKeysById,
    });
    const own = thread.group?.id ?? null;
    const task =
      target.group === null
        ? null
        : (taskById.get(target.group) ??
          shownSections.find((section) => section.group.id === target.group)?.group);
    // A thread that comes back from Snoozed or Settled, or leaves Pinned, keeps its task.
    const group =
      !listsTasks ||
      task === undefined ||
      target.group === own ||
      source !== "active" ||
      target.section !== "active" ||
      !reorderableKeys.has(activeKey) ||
      !readEnvironmentThreadGroupsEnabled(thread.environmentId)
        ? undefined
        : { to: task };
    if (plan.kind !== "none") return { target, thread, source, plan, group };
    // Only a drop that keeps the order can change the task with no key to write.
    const keepsOrder =
      target.activeOrder.length === activeKeys.length &&
      target.activeOrder.every((key, index) => key === activeKeys[index]);
    return group && keepsOrder && target.heir === undefined
      ? { target, thread, source, plan, group }
      : null;
  };
  const dndCollisionDetection =
    draggedKey === undefined
      ? createSidebarCollisionDetection(() => true)
      : createSidebarCollisionDetection((id) => planDrop(draggedKey, id) !== null, {
          items: sidebarListItems,
          activationY: dragActivationY ?? null,
        });
  const handleThreadDragEnd = (event: DragEndEvent) => {
    if (projectFolders !== null) return;
    // dnd-kit publishes `over` in an effect, one commit behind the measured collisions.
    const overId = event.collisions?.[0]?.id ?? event.over?.id;
    const planned = overId === undefined ? null : planDrop(String(event.active.id), String(overId));
    if (planned === null) return;
    const { plan, target, thread: activeThread, group } = planned;
    const activeKey = threadShellKey(activeThread);
    const threadRef = scopeThreadRef(activeThread.environmentId, activeThread.id);
    if (plan.kind === "settle" && settlingThreadKeysRef.current.has(activeKey)) return;
    const assignments =
      plan.kind === "pin"
        ? [
            ...(plan.orderKey === undefined ? [] : [{ id: activeKey, orderKey: plan.orderKey }]),
            ...plan.extraAssignments,
          ]
        : plan.kind === "reorder-pinned" || plan.kind === "move-active"
          ? plan.assignments
          : [];
    if (
      !checkThreadOperations(
        [activeKey, ...assignments.map(({ id }) => id)].flatMap((key) => {
          const thread = threadByKey.get(key);
          return thread ? [thread] : [];
        }),
        undefined,
        messages,
      )
    )
      return;
    const drop = {
      key: activeKey,
      sourceSection: planned.source,
      section: target.section,
      occurredAt: new Date().toISOString(),
      clearsSnooze:
        plan.kind === "pin" ||
        plan.kind === "settle" ||
        (plan.kind === "move-active" && plan.unsnooze),
      order: plan.kind === "settle" ? null : plan.kind === "none" ? target.activeOrder : plan.order,
      // Stored keys, not sort keys: an unpinned row gaining its implied key is not a foreign write.
      keysAtDrop:
        target.section === "active"
          ? new Map([...threadByKey].map(([key, thread]) => [key, thread.activeOrderKey ?? null]))
          : pinnedKeysById,
      assignedKeys: new Map(assignments.map(({ id, orderKey }) => [id, orderKey])),
      ...(group ? { group } : {}),
    };
    setOptimisticDrop(drop);
    if (group?.to && !placedByThreadId.has(activeThread.id)) addSectionHere(group.to, activeThread);
    void (async () => {
      const run = async (
        operation: Promise<AtomCommandResult<unknown, unknown>>,
        title: string,
      ) => {
        const result = await operation;
        if (result._tag === "Success") return true;
        setOptimisticDrop((current) => (current === drop ? null : current));
        if (!isAtomCommandInterrupted(result)) {
          const error = squashAtomCommandFailure(result);
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title,
              description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
            }),
          );
        }
        return false;
      };
      switch (plan.kind) {
        case "settle": {
          settlingThreadKeysRef.current.add(activeKey);
          const navigateAfterSettle = planForwardNavigation(activeKey);
          if (navigateAfterSettle) departRouteThread(activeKey);
          const settled = await run(settleThread(threadRef), gt`Failed to settle thread`).finally(
            () => settlingThreadKeysRef.current.delete(activeKey),
          );
          if (
            settled &&
            shouldNavigateAfterThreadPark({
              threadKey: activeKey,
              currentThreadKey: readRouteThreadKey(router),
              action: "settle",
              now: new Date().toISOString(),
              thread: readThreadShell(threadRef),
            })
          )
            navigateAfterSettle?.();
          else stayOnRouteThread(activeKey);
          return;
        }
        case "move-active":
          if (plan.unpin && !(await run(unpinThread(threadRef), gt`Failed to unpin thread`)))
            return;
          if (
            plan.unsettle &&
            !(await run(unsettleThread(threadRef), gt`Failed to un-settle thread`))
          )
            return;
          if (plan.unsnooze && !(await run(unsnoozeThread(threadRef), gt`Failed to wake thread`)))
            return;
          break;
        case "pin":
          if (
            !(await run(
              pinThread(threadRef, plan.orderKey === undefined ? {} : { orderKey: plan.orderKey }),
              gt`Failed to pin thread`,
            ))
          )
            return;
          break;
        case "reorder-pinned":
        case "none":
          break;
      }
      if (group) {
        const failed = await setThreadGroups([{ thread: activeThread, group: group.to }]);
        if (failed.length > 0) {
          setOptimisticDrop((current) => (current === drop ? null : current));
          return;
        }
      }
      const keyWrites =
        plan.kind === "pin" ? plan.extraAssignments : plan.kind === "none" ? [] : plan.assignments;
      for (const assignment of keyWrites) {
        const thread = threadByKey.get(assignment.id);
        if (thread === undefined) continue;
        const ref = scopeThreadRef(thread.environmentId, thread.id);
        if (
          !(await run(
            plan.kind === "move-active"
              ? reorderActiveThread(ref, assignment.orderKey)
              : reorderPinnedThread(ref, assignment.orderKey),
            plan.kind === "move-active"
              ? gt`Failed to reorder active threads`
              : gt`Failed to reorder pinned threads`,
          ))
        )
          return;
      }
    })();
  };
  const performSnooze = async (
    threadRef: ScopedThreadRef,
    preset: Pick<SnoozePreset, "snoozedUntil">,
    opts: { coSnoozingKeys?: ReadonlySet<string> } = {},
  ) => {
    const threadKey = scopedThreadKey(threadRef);
    if (snoozingThreadKeysRef.current.has(threadKey)) {
      return { status: "skipped" } as const;
    }
    snoozingThreadKeysRef.current.add(threadKey);
    const navigateAfterSnooze = planForwardNavigation(threadKey, opts.coSnoozingKeys);
    if (navigateAfterSnooze) departRouteThread(threadKey);
    const result = await snoozeThread(threadRef, preset.snoozedUntil);
    snoozingThreadKeysRef.current.delete(threadKey);
    if (result._tag === "Failure") {
      stayOnRouteThread(threadKey);
      return isAtomCommandInterrupted(result)
        ? ({ status: "interrupted" } as const)
        : ({ status: "failure", error: squashAtomCommandFailure(result) } as const);
    }
    if (
      shouldNavigateAfterThreadPark({
        threadKey,
        currentThreadKey: readRouteThreadKey(router),
        action: "snooze",
        now: new Date().toISOString(),
        thread: readThreadShell(threadRef),
      })
    ) {
      navigateAfterSnooze?.();
    } else {
      stayOnRouteThread(threadKey);
    }
    return { status: "success" } as const;
  };
  const attemptSnooze = useStableCallback(
    (
      threadRef: ScopedThreadRef,
      preset: Pick<SnoozePreset, "snoozedUntil">,
      opts: { coSnoozingKeys?: ReadonlySet<string> } = {},
    ) => {
      void (async () => {
        const outcome = await performSnooze(threadRef, preset, opts);
        if (outcome.status === "failure") {
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: gt`Failed to snooze thread`,
              description: thrownErrorMessage(outcome.error, messages) ?? gt`An error occurred.`,
            }),
          );
          return;
        }
      })();
    },
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers this sidebar's snooze handler in the module-level snoozeAndAdvance registry
  useEffect(() => registerSnoozeAndAdvance(attemptSnooze), [attemptSnooze]);

  const snoozeThreads = async (
    selectedThreads: readonly EnvironmentThreadShell[],
    preset: Pick<SnoozePreset, "snoozedUntil">,
  ) => {
    if (!checkThreadOperations(selectedThreads, true, messages)) return;
    const coSnoozingKeys = new Set(selectedThreads.map(threadShellKey));
    clearSelection();
    const outcomes = await Promise.all(
      selectedThreads.map(async (thread) => {
        const threadRef = scopeThreadRef(thread.environmentId, thread.id);
        const outcome = await performSnooze(threadRef, preset, { coSnoozingKeys });
        return { outcome, threadRef };
      }),
    );
    const snoozedThreadRefs = outcomes.flatMap(({ outcome, threadRef }) =>
      outcome.status === "success" ? [threadRef] : [],
    );
    const failures = outcomes.flatMap(({ outcome }) =>
      outcome.status === "failure" ? [outcome.error] : [],
    );

    if (failures.length > 0) {
      const firstError = failures[0];
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title:
            snoozedThreadRefs.length > 0
              ? gt`${plural(
                  { count: failures.length },
                  {
                    one: part`Failed to snooze ${{ count: failures.length }} thread`,
                    other: part`Failed to snooze ${{ count: failures.length }} threads`,
                  },
                )}`
              : gt`Failed to snooze threads`,
          description: thrownErrorMessage(firstError, messages) ?? gt`An error occurred.`,
        }),
      );
    }
  };

  const unpinGroup = (group: ThreadGroup) => {
    const pinned = pinnedThreadsByGroup(threads).get(group.id) ?? [];
    if (!checkThreadOperations(pinned, undefined, messages)) return;
    const confirmation = requestThreadGroupUnpinConfirmation(group.name);
    for (const thread of pinned)
      attemptUnpin(scopeThreadRef(thread.environmentId, thread.id), confirmation);
  };
  const openSectionMenu = async (
    group: ThreadGroup,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => {
    const api = readLocalApi();
    if (!api) return;
    const members = threads.filter(
      (thread) => thread.archivedAt === null && thread.group?.id === group.id,
    );
    // Needs you and Working take threads out of the section, but they are still in the group.
    const open = [
      ...activeThreads,
      ...workingThreads,
      ...needsYouThreads.filter((thread) => isThreadInScope(thread, scopedProjectKeys, placement)),
    ].filter((thread) => thread.group?.id === group.id);
    const unpinned = open.filter((thread) => thread.pinnedAt == null);
    const pinned = pinnedThreadsByGroup(threads).get(group.id) ?? [];
    const emptySectionProject = (scopedProjectKeys ? scopedProjectGroups : scopeGroups).find(
      (candidate) => !candidate.isScratch,
    )?.memberProjectRefs[0];
    const destinations =
      members.length === 0
        ? emptySectionProject
          ? [{ projectRef: emptySectionProject, projectLabel: "", environmentLabel: null }]
          : []
        : threadGroupDestinations({
            members,
            projectLabel: ({ environmentId, projectId }) => {
              const key = `${environmentId}:${projectId}` as const;
              const project = projectByKey.get(key);
              return (!scopedProjectKeys || scopedProjectKeys.has(key)) &&
                project &&
                project.archivedAt == null &&
                connectedEnvironmentIds.includes(environmentId) &&
                readEnvironmentThreadGroupsEnabled(environmentId) &&
                readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
                ? (projectDisplayNameByKey.get(key) ?? project.title)
                : null;
            },
            environmentLabel: (environmentId) => environmentLabelById.get(environmentId) ?? null,
          });
    const now = new Date();
    const presets = open[0]
      ? resolveSnoozePresets(now, timestampFormat, open[0].environmentId, messages)
      : [];
    const canPin = (targets: readonly EnvironmentThreadShell[]) =>
      targets.every((thread) => serverConfigs.has(thread.environmentId)) &&
      canOperateThreads(targets);
    const canTriage = open.length > 0 && canOperateThreads(open, true);
    const canEdit = members.length > 0 && canOperateThreads(members);
    const clicked = await settlePromise(() =>
      api.contextMenu.show(
        [
          {
            id: "new-thread",
            label: gt`New thread in group`,
            icon: "message-square-plus",
            disabled: destinations.length === 0,
            ...(destinations.length > 1
              ? {
                  children: destinations.map((destination, index) => ({
                    id: `new-thread:${index}`,
                    label: destination.projectLabel,
                    ...(destination.environmentLabel
                      ? { detail: destination.environmentLabel }
                      : {}),
                  })),
                }
              : {}),
          },
          ...(members.length > 0 ? [{ id: "show", label: gt`Show only this group` }] : []),
          ...(unpinned.length > 0 || pinned.length === 0
            ? [
                {
                  id: "pin",
                  label: gt`Pin group`,
                  icon: "pin",
                  separatorBefore: true,
                  disabled: unpinned.length === 0 || !canPin(unpinned),
                },
              ]
            : []),
          ...(pinned.length > 0
            ? [
                {
                  id: "unpin",
                  label: gt`Unpin group`,
                  icon: "pin-off",
                  separatorBefore: unpinned.length === 0,
                  disabled: !canPin(pinned),
                },
              ]
            : []),
          { id: "settle", label: gt`Settle group`, icon: "circle-check", disabled: !canTriage },
          {
            id: "snooze",
            label: gt`Snooze group`,
            icon: "clock",
            disabled:
              !canTriage || !open.every((thread) => canSnooze(thread, { now: now.toISOString() })),
            children: [
              ...presets.map((preset) => ({
                id: `snooze:${preset.id}`,
                label: preset.label,
                detail: preset.whenLabel,
              })),
              {
                id: "snooze:custom",
                label: gt`Custom…`,
                separatorBefore: presets.length > 0,
              },
            ],
          },
          {
            id: "rename",
            label: gt`Edit group`,
            icon: "pencil",
            separatorBefore: true,
            disabled: !canEdit,
          },
          members.length > 0
            ? { id: "remove", label: gt`Ungroup threads`, icon: "ungroup", disabled: !canEdit }
            : { id: "remove", label: gt`Remove section`, icon: "ungroup" },
        ],
        position,
        source,
      ),
    );
    if (clicked._tag === "Failure" || clicked.value === null) return;
    if (clicked.value.startsWith("new-thread")) {
      const destination = destinations[Number(clicked.value.split(":")[1] ?? 0)];
      if (!destination) return;
      if (isMobile) setOpenMobile(false);
      addSectionHere(group, destination.projectRef);
      void handleNewThread(
        members.length > 0 || scopedProjectKeys
          ? destination.projectRef
          : readNewThreadProjectRef(destination.projectRef),
        { group },
      );
      return;
    }
    if (clicked.value.startsWith("snooze:")) {
      const preset =
        clicked.value === "snooze:custom"
          ? await requestCustomSnooze()
          : pickSnoozePreset(
              presets,
              clicked.value.slice("snooze:".length),
              timestampFormat,
              open[0]!.environmentId,
              messages,
            );
      if (preset) await snoozeThreads(open, preset);
      return;
    }
    switch (clicked.value) {
      case "show":
        chooseThreadGroup(members[0]!);
        return;
      case "pin":
        if (!checkThreadOperations(unpinned, undefined, messages)) return;
        // Each pin goes to the top of Pinned, so pin the last thread first.
        for (const thread of unpinned.toReversed())
          attemptPin(scopeThreadRef(thread.environmentId, thread.id));
        return;
      case "unpin":
        unpinGroup(group);
        return;
      case "settle":
        if (checkThreadOperations(open, true, messages)) settleThreads(open.map(threadShellKey));
        return;
      case "rename":
        openThreadGroupDialog({ kind: "rename", group, threads: members });
        return;
      case "remove":
        setOwnSections((current) => current.filter((section) => section.group.id !== group.id));
        if (members.length > 0)
          openThreadGroupDialog({ kind: "dissolve", group, threads: members });
    }
  };

  const handleMultiSelectContextMenu = useStableCallback(
    async (position: { x: number; y: number }, source: ContextMenuSource) => {
      const api = readLocalApi();
      if (!api) return;
      const selectedThreadKeys = [...useThreadSelectionStore.getState().selectedThreadKeys];
      const threadKeys = selectedThreadKeys.filter((threadKey) =>
        threadByKeyRef.current.has(threadKey),
      );
      if (threadKeys.length === 0) return;
      const count = threadKeys.length;
      const selectionNow = new Date();
      const selectedThreads = threadKeys.flatMap((threadKey) => {
        const thread = threadByKeyRef.current.get(threadKey);
        return thread ? [thread] : [];
      });
      const settlingThreads = selectedThreads.filter(
        (thread) => thread.settledOverride !== "settled",
      );
      const canSnoozeSelection = selectedThreads.every(
        (thread) =>
          serverConfigs.has(thread.environmentId) &&
          canSnooze(thread, { now: selectionNow.toISOString() }),
      );
      const titleRegenerationThreads = selectedThreads.filter((thread) =>
        serverConfigs.has(thread.environmentId),
      );
      const regeneratableTitleThreads = titleRegenerationThreads.filter(
        (thread) => thread.titleRegeneration == null,
      );
      const titleRegenerationMenuItem = buildBulkTitleRegenerationContextMenuItem(
        {
          supportedCount: titleRegenerationThreads.length,
          actionableCount: regeneratableTitleThreads.length,
        },
        messages,
      );
      const pinnedSelectedThreads = selectedThreads.filter(
        (thread) => serverConfigs.has(thread.environmentId) && thread.pinnedAt != null,
      );
      const unpinMenuItem = buildBulkUnpinContextMenuItem(
        {
          pinnedCount: pinnedSelectedThreads.length,
        },
        messages,
      );
      // Same rule as the single-thread menu: only a settled, completed run can be marked unread.
      const markUnreadThreads = selectedThreads.filter(
        (thread) =>
          canMarkLatestRunUnread(thread.latestRun, thread.source) &&
          threadRuntimeCanArchive(thread.runtime),
      );
      // Presets sync across environments, so the first selected thread's stand for all.
      const menuOpenedAt = new Date();
      const snoozePresets = resolveSnoozePresets(
        menuOpenedAt,
        timestampFormat,
        selectedThreads[0]!.environmentId,
        messages,
      );
      const groups = joinableGroups(selectedThreads);
      const threadsHere = selectedThreads.filter((thread) =>
        isThreadInScope(thread, scopedProjectKeys, placement),
      );
      const clicked = await settlePromise(() =>
        api.contextMenu.show(
          // Same groups as the single-thread menu: status, edit and organize, remove.
          joinMenuGroups([
            [
              ...(unpinMenuItem
                ? [{ ...unpinMenuItem, disabled: !canOperateThreads(pinnedSelectedThreads) }]
                : []),
              ...(canSnoozeSelection
                ? [
                    {
                      id: "snooze",
                      label: gt`Snooze (${{ count }})`,
                      disabled: !canOperateThreads(selectedThreads, true),
                      children: [
                        ...snoozePresets.map((preset) => ({
                          id: `snooze:${preset.id}`,
                          label: preset.label,
                          detail: preset.whenLabel,
                          disabled: !canOperateThreads(selectedThreads, true),
                        })),
                        {
                          id: "snooze:custom",
                          label: gt`Custom…`,
                          separatorBefore: snoozePresets.length > 0,
                          disabled: !canOperateThreads(selectedThreads, true),
                        },
                      ],
                    },
                  ]
                : []),
              {
                id: "settle",
                label: gt`Settle (${{ count: settlingThreads.length }})`,
                disabled: settlingThreads.length === 0 || !canOperateThreads(settlingThreads, true),
              },
              ...(markUnreadThreads.length > 0
                ? [
                    {
                      id: "mark-unread",
                      label: gt`Mark unread (${{ count: markUnreadThreads.length }})`,
                    },
                  ]
                : []),
            ],
            [
              ...(titleRegenerationMenuItem
                ? [
                    {
                      ...titleRegenerationMenuItem,
                      disabled:
                        titleRegenerationMenuItem.disabled ||
                        !canOperateThreads(regeneratableTitleThreads),
                    },
                  ]
                : []),
              ...(groups
                ? buildGroupMenuItems(
                    {
                      grouped: selectedThreads.some((thread) => thread.group),
                      groups,
                      disabled: !canOperateThreads(selectedThreads),
                    },
                    messages,
                  )
                : []),
            ],
            [
              ...(currentWorkspace && threadsHere.length > 0
                ? [
                    {
                      id: "hide-in-workspace",
                      label: gt`Remove from ${{ workspace: currentWorkspace.name }} (${{ count: threadsHere.length }})`,
                    },
                  ]
                : []),
              {
                id: "delete",
                label: gt`Delete (${{ count }})`,
                destructive: true,
                disabled: !canOperateThreads(selectedThreads),
              },
            ],
          ]),
          position,
          source,
        ),
      );
      if (clicked._tag === "Failure" || clicked.value === null) return;
      if (clicked.value === "hide-in-workspace") {
        if (currentWorkspace) void hideInWorkspace(threadsHere, currentWorkspace, true);
        return;
      }
      const actionTargets =
        clicked.value === "unpin"
          ? pinnedSelectedThreads
          : clicked.value === "regenerate-title"
            ? regeneratableTitleThreads
            : clicked.value === "settle"
              ? settlingThreads.flatMap((thread) => {
                  const current = threadByKeyRef.current.get(
                    scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
                  );
                  return current && current.settledOverride !== "settled" ? [current] : [];
                })
              : selectedThreads;
      if (clicked.value === "settle" && actionTargets.length === 0) return;
      if (
        clicked.value !== "mark-unread" &&
        !checkThreadOperations(actionTargets, isThreadTriageAction(clicked.value), messages)
      )
        return;
      // Read again: a group can be renamed or removed while the menu is open.
      const joined = joinableGroups(selectedThreads)?.find(
        (g) => clicked.value === `group:${g.id}`,
      );
      if (joined || clicked.value === "group" || clicked.value === "ungroup") {
        clearSelection();
        if (joined)
          void setThreadGroups(selectedThreads.map((thread) => ({ thread, group: joined })));
        else if (clicked.value === "group")
          openThreadGroupDialog({ kind: "add", threads: selectedThreads });
        else void setThreadGroups(ungrouped(selectedThreads));
        return;
      }
      if (clicked.value?.startsWith("snooze:")) {
        const preset =
          clicked.value === "snooze:custom"
            ? await requestCustomSnooze()
            : pickSnoozePreset(
                snoozePresets,
                clicked.value.slice("snooze:".length),
                timestampFormat,
                selectedThreads[0]!.environmentId,
                messages,
              );
        if (preset) {
          await snoozeThreads(selectedThreads, preset);
        }
        return;
      }
      if (clicked.value === "unpin") {
        const confirmation =
          pinnedSelectedThreads.length > 1
            ? requestThreadsUnpinConfirmation(pinnedSelectedThreads.length)
            : undefined;
        for (const thread of pinnedSelectedThreads) {
          attemptUnpin(scopeThreadRef(thread.environmentId, thread.id), confirmation);
        }
        clearSelection();
        return;
      }
      if (clicked.value === "regenerate-title") {
        clearSelection();
        const toast = titleRegenerationToast(
          await Promise.all(
            regeneratableTitleThreads.map((thread) =>
              regenerateThreadTitle({
                environmentId: thread.environmentId,
                input: { threadId: thread.id },
              }),
            ),
          ),
          messages,
        );
        if (toast) toastManager.add(toast);
        return;
      }
      if (clicked.value === "settle") {
        settleThreads(
          actionTargets.map((thread) =>
            scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
          ),
        );
        clearSelection();
        return;
      }
      if (clicked.value === "mark-unread") {
        for (const thread of markUnreadThreads) {
          markThreadUnread(scopeThreadRef(thread.environmentId, thread.id));
        }
        clearSelection();
        return;
      }
      if (clicked.value !== "delete") return;
      if (confirmThreadDelete) {
        const confirmed = await settlePromise(() =>
          api.dialogs.confirm(
            [
              gt`${plural(
                { count },
                {
                  one: part`Delete ${{ count }} thread?`,
                  other: part`Delete ${{ count }} threads?`,
                },
              )}`,
              gt`This permanently clears conversation history for these threads.`,
            ].join("\n"),
            { variant: "destructive" },
          ),
        );
        if (confirmed._tag === "Failure" || !confirmed.value) return;
      }
      if (
        !checkThreadOperations(
          threadKeys.flatMap((threadKey) => {
            const thread = threadByKeyRef.current.get(threadKey);
            return thread ? [thread] : [];
          }),
          undefined,
          messages,
        )
      )
        return;
      const { deletedThreadKeys, firstFailure } = await deleteSelectedThreadEntries({
        entries: threadKeys.map((threadKey) => ({ threadKey })),
        delete: async ({ threadKey }, deletedThreadKeys) => {
          const thread = threadByKeyRef.current.get(threadKey);
          if (!thread) return null;
          return deleteThread(scopeThreadRef(thread.environmentId, thread.id), {
            deletedThreadKeys,
          });
        },
      });
      if (firstFailure !== null) {
        const firstError = squashAtomCommandFailure(firstFailure);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Failed to delete threads`,
            description: thrownErrorMessage(firstError, messages) ?? gt`An error occurred.`,
          }),
        );
      }
      removeFromSelection(
        getThreadKeysToDeselectAfterDelete(selectedThreadKeys, deletedThreadKeys, (threadKey) => {
          const threadRef = parseScopedThreadKey(threadKey);
          return threadRef !== null && readThreadShell(threadRef) !== null;
        }),
      );
    },
  );

  const handleDraftContextMenu = useStableCallback(
    (draftId: DraftId, position: { x: number; y: number }, source: ContextMenuSource) => {
      void (async () => {
        const api = readLocalApi();
        const session = useComposerDraftStore.getState().getDraftSession(draftId);
        if (!api || !session || session.promotedTo) return;
        const projectGroup = projectGroupsRef.current.find((group) =>
          group.memberProjectRefs.some(
            (ref) =>
              ref.environmentId === session.environmentId && ref.projectId === session.projectId,
          ),
        );
        const workspacePath =
          session.worktreePath ??
          projectByKey.get(`${session.environmentId}:${session.projectId}`)?.workspaceRoot;
        const clicked = await settlePromise(() =>
          api.contextMenu.show(
            buildDraftActionMenuItems(
              {
                hasPath: Boolean(workspacePath),
                hasBranch: Boolean(session.branch),
                hasProject: projectGroup != null,
              },
              messages,
            ),
            position,
            source,
          ),
        );
        if (clicked._tag === "Failure") return;
        switch (clicked.value) {
          case "project-settings":
            if (projectGroup)
              openProjectSettings(projectGroup, {
                environmentId: session.environmentId,
                projectId: session.projectId,
              });
            return;
          case "copy-path":
            if (workspacePath) copyPathToClipboard(workspacePath, { path: workspacePath });
            return;
          case "copy-branch":
            if (session.branch) copyBranchToClipboard(session.branch, { branch: session.branch });
            return;
          case "discard": {
            // The menu may outlive draft promotion; discarding then would strand the send.
            const current = useComposerDraftStore.getState().getDraftSession(draftId);
            if (current && !current.promotedTo) discardComposerDraft(draftId);
            return;
          }
        }
      })();
    },
  );

  const handleThreadContextMenu = useStableCallback(
    (
      threadRef: ScopedThreadRef,
      position: { x: number; y: number },
      source: ContextMenuSource,
      fromSearch = false,
    ) => {
      void (async () => {
        const api = readLocalApi();
        if (!api) return;
        const threadKey = scopedThreadKey(threadRef);
        const selectionState = useThreadSelectionStore.getState();
        // Search results are not selectable rows, so they always act on their own thread.
        if (
          !fromSearch &&
          selectionState.hasSelection() &&
          selectionState.selectedThreadKeys.has(threadKey)
        ) {
          await handleMultiSelectContextMenu(position, source);
          return;
        }
        // Search results also reach threads in collapsed shelves, which are not rendered rows.
        const thread =
          threadByKeyRef.current.get(threadKey) ??
          searchableThreads.find((candidate) => threadShellKey(candidate) === threadKey) ??
          readThreadShell(threadRef);
        if (!thread) return;
        // A thread pinned to the rail can be outside the workspace, so the list has no section for it.
        const isOutsideList = !threadByKeyRef.current.has(threadKey);
        const threadWorkspacePath =
          thread.worktreePath ??
          projectByKey.get(`${thread.environmentId}:${thread.projectId}`)?.workspaceRoot ??
          null;
        const configLoaded = serverConfigs.has(thread.environmentId);
        const isRegeneratingTitle = thread.titleRegeneration != null;
        const isSettled =
          settledThreadKeysRef.current.has(threadKey) ||
          (isOutsideList && thread.settledOverride === "settled");
        const isSnoozed =
          snoozedThreadKeysRef.current.has(threadKey) ||
          (isOutsideList && effectiveSnoozed(thread, { now: new Date().toISOString() }));
        const isPinned = thread.pinnedAt != null;
        const isRailPinned = isPinnedToRail(thread);
        const snoozePresets = resolveSnoozePresets(
          new Date(),
          timestampFormat,
          thread.environmentId,
          messages,
        );
        // Pinned, Snoozed and Settled have no section headings, so their rows act for the group.
        const groupAction = isSettled
          ? { label: gt`Reopen group`, targets: settledThreads, run: attemptUnsettle }
          : isSnoozed
            ? { label: gt`Wake group`, targets: snoozedThreads, run: attemptUnsnooze }
            : isPinned
              ? { label: gt`Unpin group`, targets: threads.filter((t) => t.pinnedAt != null) }
              : null;
        const groupTargets = thread.group
          ? (groupAction?.targets.filter((t) => t.group?.id === thread.group?.id) ?? [])
          : [];
        // The menu item the user reads decides the action, also when the pop-out closes meanwhile.
        const wasPoppedOut = isThreadPoppedOut(threadRef);
        const clicked = await settlePromise(() =>
          api.contextMenu.show(
            [
              ...(thread.group
                ? [{ id: "show-group" as const, label: gt`Show only this group` }]
                : []),
              ...(groupAction && groupTargets.length > 1
                ? [
                    {
                      id: "restore-group" as const,
                      label: groupAction.label,
                      disabled: !canOperateThreads(groupTargets, groupAction.run !== undefined),
                    },
                  ]
                : []),
              ...(currentWorkspace && isThreadInScope(thread, scopedProjectKeys, placement)
                ? [
                    {
                      id: "hide-in-workspace" as const,
                      label: gt`Remove from ${{ workspace: currentWorkspace.name }}`,
                    },
                  ]
                : []),
              {
                id: "rail-pin" as const,
                label: isRailPinned ? gt`Unpin from rail` : gt`Pin to rail`,
              },
              {
                id: "ceo" as const,
                label: isCeoThread(thread) ? gt`Remove CEO mark` : gt`Mark as CEO`,
                disabled: !readEnvironmentScope(
                  threadRef.environmentId,
                  AuthOrchestrationOperateScope,
                ),
              },
              ...(workspacesState.workspaces.length > 0
                ? [
                    {
                      id: "to-workspace" as const,
                      label: gt`Move to workspace`,
                      children: [
                        ...workspacesState.workspaces.map((workspace) => ({
                          id: `to-workspace:${workspace.key}` as const,
                          label: isHiddenIn(workspace, thread)
                            ? gt`Show in ${{ workspace: workspace.name }} again`
                            : workspace.name,
                          disabled: workspaceOf(thread) === workspace,
                        })),
                        ...(placedByThreadId.has(thread.id)
                          ? [
                              {
                                id: "to-workspace:" as const,
                                label: gt`Back to its project's workspace`,
                                separatorBefore: true,
                              },
                            ]
                          : []),
                      ],
                    },
                  ]
                : []),
              ...buildSidebarThreadMenuItems(
                {
                  canOperate: readEnvironmentScope(
                    threadRef.environmentId,
                    AuthOrchestrationOperateScope,
                  ),
                  canTriage: threadTriagePermitted(threadRef.environmentId),
                  ...(readEnvironmentThreadGroupsEnabled(thread.environmentId)
                    ? { grouped: !!thread.group }
                    : {}),
                  branch: thread.branch ?? null,
                  isPinned,
                  isSettled,
                  isSnoozed,
                  canSnoozeNow: canSnooze(thread, { now: new Date().toISOString() }),
                  isRegeneratingTitle,
                  isRunning: !threadRuntimeCanArchive(thread.runtime),
                  hasCompletedRun: canMarkLatestRunUnread(thread.latestRun, thread.source),
                  canShareWithGuest: appAtomRegistry.get(
                    canShareWithGuestAtom(threadRef.environmentId),
                  ),
                  canMoveWorkspace: canMoveThreadWorkspace(thread),
                  canContinueElsewhere:
                    threadCanStartHandoff(thread.handoff) &&
                    readCanMoveThreads(threadRef.environmentId),
                  canTurnIntoProject: canTurnThreadIntoProject(threadRef),
                  canRename: !fromSearch,
                  // With Labs off, an open window still offers its way back.
                  canPopout: threadPopoutsSupported && (threadPopoutWindowsEnabled || wasPoppedOut),
                  isPoppedOut: wasPoppedOut,
                  ...(threadKey === routeThreadKey
                    ? { shortcutLabel: (command) => shortcutLabelForCommand(keybindings, command) }
                    : {}),
                  supports: {
                    settlement: configLoaded,
                    snooze: configLoaded,
                    pinning: configLoaded,
                    titleRegeneration: configLoaded,
                  },
                  snoozePresets,
                  confirmsDelete: confirmThreadDelete,
                },
                messages,
              ),
            ],
            position,
            source,
            { minWidth: 176 },
          ),
        );
        if (clicked._tag === "Failure" || clicked.value === null) return;
        if (clicked.value === "to-workspace") return;
        if (isWorkspaceMenuId(clicked.value)) {
          const key = clicked.value.slice("to-workspace:".length) || null;
          const hiddenIn = workspacesState.workspaces.find(
            (workspace) => workspace.key === key && isHiddenIn(workspace, thread),
          );
          if (hiddenIn) void hideInWorkspace([thread], hiddenIn, false);
          else void moveToWorkspace([thread], key);
          return;
        }
        if (clicked.value === "hide-in-workspace") {
          if (currentWorkspace) void hideInWorkspace([thread], currentWorkspace, true);
          return;
        }
        if (clicked.value === "rail-pin") {
          void pinToRail([thread], !isRailPinned);
          return;
        }
        if (clicked.value === "show-group") {
          chooseThreadGroup(thread);
          return;
        }
        if (clicked.value === "restore-group") {
          if (!groupAction?.run) {
            if (thread.group) unpinGroup(thread.group);
          } else if (checkThreadOperations(groupTargets, true, messages)) {
            for (const target of groupTargets)
              groupAction.run(scopeThreadRef(target.environmentId, target.id));
          }
          return;
        }
        if (clicked.value === "ceo") {
          const result = await setThreadTag({
            environmentId: threadRef.environmentId,
            input: {
              threadId: threadRef.threadId,
              tag: CEO_THREAD_TAG,
              tagged: !isCeoThread(thread),
            },
          });
          if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
            toastManager.add(
              stackedThreadToast({
                type: "error",
                title: gt`Failed to change the CEO mark`,
                description:
                  thrownErrorMessage(squashAtomCommandFailure(result), messages) ??
                  gt`An error occurred.`,
              }),
            );
          }
          return;
        }
        if (
          threadActionRequiresOperate(clicked.value) &&
          !checkThreadOperations([thread], isThreadTriageAction(clicked.value), messages)
        )
          return;
        if (clicked.value?.startsWith("snooze:")) {
          const preset =
            clicked.value === "snooze:custom"
              ? await requestCustomSnooze()
              : pickSnoozePreset(
                  snoozePresets,
                  clicked.value.slice("snooze:".length),
                  timestampFormat,
                  thread.environmentId,
                  messages,
                );
          if (preset) attemptSnooze(threadRef, preset);
          return;
        }
        switch (clicked.value) {
          case "group":
            openThreadGroupDialog({ kind: "add", threads: [thread] });
            return;
          case "ungroup":
            void setThreadGroups(ungrouped([thread]));
            return;
          case "popout":
            if (wasPoppedOut) closeThreadPopout(threadRef);
            else popOutThread(threadRef, messages);
            return;
          case "settle":
            attemptSettle(threadRef);
            return;
          case "unsettle":
            attemptUnsettle(threadRef);
            return;
          case "unsnooze":
            attemptUnsnooze(threadRef);
            return;
          case "pin":
            attemptPin(threadRef);
            return;
          case "unpin":
            attemptUnpin(threadRef);
            return;
          case "turn-into-project": {
            const result = await turnThreadIntoProject(threadRef);
            if (result._tag === "Success") {
              toastManager.add({
                type: "success",
                title: gt`Project created`,
                description: thread.title,
              });
            } else if (!isAtomCommandInterrupted(result)) {
              const error = squashAtomCommandFailure(result);
              toastManager.add(
                stackedThreadToast({
                  type: "error",
                  title: gt`Could not turn thread into a project`,
                  description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
                }),
              );
            }
            return;
          }
          case "rename":
            startThreadRename(threadRef, thread.title);
            return;
          case "share-guest":
            openGuestShareDialog(threadRef);
            return;
          case "move-workspace":
            openThreadWorkspaceDialog(threadRef, "project");
            return;
          case "continue-elsewhere":
            openThreadHandoffDialog(threadRef);
            return;
          case "regenerate-title": {
            if (isRegeneratingTitle) return;
            const toast = titleRegenerationToast(
              [
                await regenerateThreadTitle({
                  environmentId: threadRef.environmentId,
                  input: { threadId: threadRef.threadId },
                }),
              ],
              messages,
            );
            if (toast) toastManager.add(toast);
            return;
          }
          case "mark-unread":
            markThreadUnread(threadRef);
            return;
          case "copy-path":
            if (!threadWorkspacePath) {
              toastManager.add(
                stackedThreadToast({
                  type: "error",
                  title: gt`Path unavailable`,
                  description: gt`This thread does not have a workspace path to copy.`,
                }),
              );
              return;
            }
            copyPathToClipboard(threadWorkspacePath, { path: threadWorkspacePath });
            return;
          case "copy-branch":
            if (thread.branch) {
              copyBranchToClipboard(thread.branch, { branch: thread.branch });
            }
            return;
          case "copy-thread":
            void copyThreadReference(
              threadChipCopyTarget(threadRef, thread.title, configuredHostedAppUrl(), messages),
            );
            return;
          case "copy-thread-id":
            copyThreadIdToClipboard(thread.id, { threadId: thread.id });
            return;
          case "archive": {
            if (confirmThreadArchive) {
              const confirmed = await settlePromise(() =>
                api.dialogs.confirm(gt`Archive thread "${{ title: thread.title }}"?`),
              );
              if (confirmed._tag === "Failure" || !confirmed.value) return;
            }
            let didArchive = false;
            const result = await archiveThread(threadRef, {
              onArchived: () => {
                didArchive = true;
              },
            });
            if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
              const error = squashAtomCommandFailure(result);
              toastManager.add(
                stackedThreadToast({
                  type: "error",
                  title: didArchive
                    ? gt`Thread archived, but navigation failed`
                    : gt`Failed to archive thread`,
                  description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
                }),
              );
              return;
            }
            return;
          }
          case "delete": {
            if (confirmThreadDelete) {
              const confirmed = await settlePromise(() =>
                api.dialogs.confirm(
                  [
                    gt`Delete thread "${{ title: thread.title }}"?`,
                    gt`This permanently clears conversation history for this thread.`,
                  ].join("\n"),
                  { variant: "destructive" },
                ),
              );
              if (confirmed._tag === "Failure" || !confirmed.value) return;
            }
            const result = await deleteThread(threadRef);
            if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
              const error = squashAtomCommandFailure(result);
              toastManager.add(
                stackedThreadToast({
                  type: "error",
                  title: gt`Failed to delete thread`,
                  description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
                }),
              );
              return;
            }
            return;
          }
          default:
            return;
        }
      })();
    },
  );
  const handleSearchResultContextMenu = useStableCallback(
    (threadRef: ScopedThreadRef, position: { x: number; y: number }, source: ContextMenuSource) =>
      handleThreadContextMenu(threadRef, position, source, true),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to window keydown for thread navigation shortcuts using the current thread list
  useEffect(() => {
    const onWindowKeyDown = (event: KeyboardEvent, capture: boolean) => {
      if (event.defaultPrevented || event.repeat || isCommandPaletteOpen() || isModelPickerOpen()) {
        return;
      }
      if (isInsideKeybindingCapture(event.target)) return;
      const command = resolveShortcutCommand(event, keybindings, {
        platform: navigator.platform,
        matchCommand: (candidate) =>
          capture
            ? threadTraversalDirectionFromCommand(candidate) !== null
            : threadJumpIndexFromCommand(candidate) !== null,
        readContext: () => threadShortcutContext(shortcutPanelRef),
      });
      const navigateToRowKey = (targetRowKey: string | null) => {
        if (!targetRowKey) return false;
        const targetDraftId = draftIdByRowKey.get(targetRowKey);
        const targetThread = threadByKey.get(targetRowKey);
        if (targetDraftId === undefined && !targetThread) return false;
        event.preventDefault();
        event.stopPropagation();
        if (targetDraftId !== undefined) navigateToDraft(targetDraftId);
        else if (targetThread)
          navigateToThread(scopeThreadRef(targetThread.environmentId, targetThread.id));
        return true;
      };
      // Traversal runs before a focused editor can consume the key. Jumps wait for the
      // bubble phase, because focused widgets (the SSH host suggestions) claim them.
      const traversalDirection = capture ? threadTraversalDirectionFromCommand(command) : null;
      const jumpIndex = capture ? null : threadJumpIndexFromCommand(command ?? "");
      if (traversalDirection === null && jumpIndex === null) return;
      if (blockConfirmationShortcut(event)) return;
      if (traversalDirection !== null) {
        navigateToRowKey(
          resolveAdjacentThreadId({
            threadIds: orderedRowKeys,
            currentThreadId: routeRowKey,
            direction: traversalDirection,
          }),
        );
        return;
      }
      if (jumpIndex === null) return;
      navigateToRowKey(orderedRowKeys[jumpIndex] ?? null);
    };
    const onCaptureKeyDown = (event: KeyboardEvent) => onWindowKeyDown(event, true);
    const onBubbleKeyDown = (event: KeyboardEvent) => onWindowKeyDown(event, false);
    window.addEventListener("keydown", onCaptureKeyDown, true);
    window.addEventListener("keydown", onBubbleKeyDown);
    return () => {
      window.removeEventListener("keydown", onCaptureKeyDown, true);
      window.removeEventListener("keydown", onBubbleKeyDown);
    };
  }, [
    draftIdByRowKey,
    keybindings,
    navigateToDraft,
    navigateToThread,
    orderedRowKeys,
    routeRowKey,
    shortcutPanelRef,
    threadByKey,
  ]);

  const showJumpHints = useThreadJumpHintsVisible(keybindings, shortcutPanelRef);
  const draftJumpLabelById = showJumpHints
    ? new Map(
        listedDraftIds.flatMap((id) => {
          const label = jumpLabelByKey.get(`draft:${id}`);
          return label ? [[id, label] as const] : [];
        }),
      )
    : null;

  const viewed = newThreadContext.activeThread ?? newThreadContext.activeDraftThread;
  const hasEnvironmentFilter = excludedEnvironmentIds.size > 0;
  const canReuseCurrentProject = shouldCreateNewThreadInCurrentProject(
    hasEnvironmentFilter,
    scopeGroups.length,
    projectGroups.length,
  );
  const handleNewThreadClick = (event?: ReactMouseEvent) => {
    const scopedProjectRef = resolveScopedNewThreadProjectRef({
      shiftKey: event?.shiftKey ?? false,
      scopedProjectGroups:
        hasEnvironmentFilter && scopeGroups.length === 1
          ? scopeGroups
          : boringSidebarEnabled
            ? []
            : scopedProjectGroups,
      viewed,
    });
    if (scopedProjectRef) {
      if (isMobile) setOpenMobile(false);
      void handleNewThread(readNewThreadProjectRef(scopedProjectRef));
      return;
    }
    if (event?.shiftKey || canReuseCurrentProject) {
      if (isMobile) setOpenMobile(false);
      // With no current or open project, such as when every project is archived, pick one.
      void startNewThreadFromContext({
        activeDraftThread: newThreadContext.activeDraftThread,
        activeThread: newThreadContext.activeThread ?? undefined,
        defaultProjectRef: newThreadContext.defaultProjectRef,
        handleNewThread: (ref) => handleNewThread(readNewThreadProjectRef(ref)),
      }).then((started) => {
        if (!started) openCommandPalette({ open: "new-thread-in" });
      });
      return;
    }
    if (isMobile) setOpenMobile(false);
    openCommandPalette({ open: "new-thread-in" });
  };

  const newThreadShortcutLabel =
    shortcutLabelForCommand(keybindings, "chat.new") ??
    (canReuseCurrentProject ? shortcutLabelForCommand(keybindings, "chat.newLocal") : undefined);
  const newThreadInProjectShortcutLabel = shortcutLabelForCommand(keybindings, "chat.newLocal");
  return (
    <SidebarFolderDrop>
      <SidebarChromeHeader isElectron={isElectron} />
      <div className="flex min-h-0 flex-1">
        {projects.length > 0 ? (
          <SidebarWorkspaceRail
            environments={environments}
            projectGroups={pickableProjectGroups(projectGroups)}
            projects={projects}
            workspacesState={workspacesState}
            chosen={workspaceFilter === null ? null : chosenWorkspace}
            threads={threads}
            delegatedUnderParent={delegatedUnderParent}
            now={snoozeNow}
            onChoose={chooseWorkspace}
            primaryEnvironmentId={primaryEnvironmentId}
            openThreadId={routeThreadRef?.threadId ?? null}
            isDraggingThread={dragState !== null}
            onUnpin={(thread) => void pinToRail([thread], false)}
            onOpenThread={(thread) =>
              void navigateToThread(scopeThreadRef(thread.environmentId, thread.id))
            }
            onThreadMenu={(thread, position) =>
              handleThreadContextMenu(
                scopeThreadRef(thread.environmentId, thread.id),
                position,
                "mouse",
                true,
              )
            }
          />
        ) : null}
        <div className="flex min-w-0 flex-1 flex-col">
          <SidebarContent
            ref={sidebarContentRef}
            className={cn(
              "min-h-full",
              // dnd-kit scrolls by the labels that open above the lifted row; a short list must have that room.
              dragState !== null &&
                !isContextDrag &&
                (dragState.activeSection === "pinned"
                  ? "min-h-[calc(100%+1.5rem)]"
                  : "min-h-[calc(100%+3rem)]"),
            )}
            fixedHeader={
              <SidebarGroup
                className="z-[1]"
                onBlur={(event) => {
                  const next = event.relatedTarget;
                  if (
                    next &&
                    (event.currentTarget.contains(next) || next === clearSearchHistoryRef.current)
                  ) {
                    return;
                  }
                  setSearchFocused(false);
                  if (showRecentSearches) clearSearchHighlight();
                }}
              >
                {workspaceFilter !== null || workspacesState.workspaces.length > 0 ? (
                  <div className="flex h-8 min-w-0 items-center gap-2 px-2">
                    <span className="min-w-0 truncate text-sm font-semibold" dir="auto">
                      {workspaceName ?? <T>Everything</T>}
                    </span>
                    {scopedGroupId !== null && scopedGroup ? (
                      <SharedTooltipTrigger
                        label={<T>Show all groups</T>}
                        render={
                          <Button
                            variant="outline"
                            size="xs"
                            className="min-w-0 shrink"
                            onClick={() =>
                              chooseWorkspace(
                                chosenWorkspace?.name == null
                                  ? null
                                  : { ...chosenWorkspace, groupId: null },
                              )
                            }
                            onContextMenu={(event) => {
                              event.preventDefault();
                              openThreadGroupDialog({
                                kind: "rename",
                                group: scopedGroup,
                                threads: threads.filter(
                                  (thread) =>
                                    thread.archivedAt === null &&
                                    thread.group?.id === scopedGroup.id,
                                ),
                              });
                            }}
                          />
                        }
                      >
                        <span className="truncate" dir="auto">
                          {scopedGroup.name}
                        </span>
                        <XIcon aria-hidden />
                      </SharedTooltipTrigger>
                    ) : null}
                    {listsTasks && showThreadList ? (
                      <span className="ml-auto flex shrink-0">
                        <SidebarHeaderIconButton
                          label={gt`New section`}
                          onClick={() => setIsNamingSection(true)}
                        >
                          <ListPlusIcon />
                        </SidebarHeaderIconButton>
                      </span>
                    ) : null}
                  </div>
                ) : null}
                <SidebarThreadHeader
                  hasProjects={projects.length > 0 || excludedIds.length > 0}
                  projectScope={
                    <SidebarProjectScopeMenu
                      triggerRef={projectScopeTriggerRef}
                      environments={environments}
                      excludedEnvironmentIds={excludedEnvironmentIds}
                      onChangeEnvironmentFilter={changeEnvironmentFilter}
                      scopeGroups={scopeGroups}
                      scopedProjectGroups={isProjectFiltered ? scopedProjectGroups : []}
                      projectScopeKeys={projectScopeKeys}
                      showProjectEnvironments={showProjectEnvironments}
                      primaryEnvironmentId={primaryEnvironmentId}
                      environmentMachineById={environmentMachineById}
                      keybindings={keybindings}
                      onSetProjectScopeKeys={setProjectScopeKeys}
                      onToggleProjectScopeKey={toggleProjectScopeKey}
                      onOpenProjectSettings={openProjectSettings}
                      onOpenAddProject={openAddProjectCommandPalette}
                    />
                  }
                  onNewThread={handleNewThreadClick}
                  newThreadDisabled={projects.length === 0}
                  newThreadShortcutLabel={newThreadShortcutLabel}
                  newThreadInProjectShortcutLabel={newThreadInProjectShortcutLabel}
                  showNewThreadInProjectHint={!canReuseCurrentProject}
                  searchInputRef={threadSearchInputRef}
                  searchQuery={threadSearchQuery}
                  onSearchQueryChange={changeThreadSearch}
                  onSearchFocus={() => setSearchFocused(true)}
                  onSearchKeyDown={handleThreadSearchKeyDown}
                  isSearching={isSearchingThreads}
                  searchResultKeys={searchResultKeys}
                  searchHighlight={searchHighlight}
                  onClearSearch={clearThreadSearch}
                />
                {isProjectFiltered && !showEmptyState ? (
                  <div className="mt-1 flex px-2">
                    <SharedTooltipTrigger
                      label={<T>Show all projects</T>}
                      render={
                        <Button
                          variant="outline"
                          size="xs"
                          className="max-w-full"
                          onClick={(event) => {
                            setProjectScopeKeys([]);
                            // Clearing unmounts this button; keyboard clicks (detail 0) keep focus in the header.
                            if (event.detail === 0) projectScopeTriggerRef.current?.focus();
                          }}
                        />
                      }
                    >
                      <span className="sr-only">
                        <T>Show all projects</T>
                      </span>
                      <ListFilterIcon aria-hidden />
                      <span className="truncate" dir="auto">
                        {projectFilterLabel}
                      </span>
                      <XIcon aria-hidden />
                    </SharedTooltipTrigger>
                  </div>
                ) : null}
              </SidebarGroup>
            }
          >
            <SidebarGroup className="flex-1" role="presentation">
              {showRecentSearches ? (
                <>
                  <SidebarRecentSearches
                    queries={recentSearches}
                    highlight={searchHighlight}
                    onHighlight={highlightHoveredSearchResult}
                    onSelect={(query) => {
                      changeThreadSearch(query);
                      threadSearchInputRef.current?.focus();
                    }}
                  />
                  <div className="mt-2 pl-0.5">
                    <Button
                      ref={clearSearchHistoryRef}
                      size="xs-multiline"
                      variant="ghost-muted"
                      onPointerDown={(event) => event.preventDefault()}
                      onBlur={() => {
                        setSearchFocused(false);
                        clearSearchHighlight();
                      }}
                      onClick={() => {
                        changeThreadSearch("");
                        useSearchQueryHistoryStore.getState().clear();
                        threadSearchInputRef.current?.focus();
                      }}
                    >
                      <span className="text-xs font-normal opacity-75">{gt`Clear search history`}</span>
                    </Button>
                  </div>
                </>
              ) : null}
              {isSearchingThreads ? (
                threadSearchResults.length > 0 ? (
                  <DndContext
                    sensors={dndSensors}
                    autoScroll={false}
                    onDragStart={(event) => {
                      contextDragKeyRef.current = String(event.active.id);
                    }}
                  >
                    <SidebarThreadSearchResults
                      listRef={searchResultsListRef}
                      results={threadSearchResults}
                      resultKeys={searchResultKeys}
                      highlight={searchHighlight}
                      lostHighlightKey={lostSearchHighlightKey}
                      routeThreadKey={routeRowThreadKey}
                      settledThreadKeys={settledThreadKeys}
                      projectByKey={projectByKey}
                      projectIconFallbacksByKey={projectIconFallbacksByKey}
                      projectDisplayNameByKey={projectDisplayNameByKey}
                      environmentLabelById={environmentLabelById}
                      environmentMachineById={environmentMachineById}
                      providerEntriesByEnvironment={providerEntriesByEnvironment}
                      matchByKey={threadSearchMatchByKey}
                      searchQuery={threadSearchQuery}
                      searchMatchQuery={threadSearch.query}
                      onHighlight={highlightHoveredSearchResult}
                      onSelect={selectThreadSearchResult}
                      onContextMenu={handleSearchResultContextMenu}
                      onFileDropThreads={handleFileDrop}
                    />
                  </DndContext>
                ) : (
                  <p
                    role="status"
                    className="px-2 py-6 text-center text-xs text-sidebar-muted-foreground"
                  >
                    {threadSearch.isPending
                      ? gt`Searching thread messages…`
                      : threadSearch.failed
                        ? gt`Couldn't search thread messages`
                        : gt`No threads found`}
                  </p>
                )
              ) : null}
              {/* A scope can hide every active thread; say so even when its project still has settled ones. */}
              {showEmptyState ? (
                <div className="flex flex-col items-center gap-2 px-2 py-6 text-center text-xs text-muted-foreground/60">
                  {projects.length === 0 ? (
                    <>
                      <span>
                        <T>No projects yet</T>
                      </span>
                      <button
                        type="button"
                        onClick={openAddProjectCommandPalette}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-sidebar-border px-2.5 py-1 text-2xs font-medium text-sidebar-muted-foreground transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
                      >
                        <PlusIcon className="-mx-0.5 size-3" />
                        <T>Add project</T>
                      </button>
                    </>
                  ) : isFiltered ? (
                    <>
                      <span>
                        {settledCount > 0
                          ? isProjectFiltered && scopedProjectGroups.length > 1
                            ? gt`No active threads in these projects`
                            : gt`No active threads in ${{ project: filterLabel }}`
                          : isProjectFiltered && scopedProjectGroups.length > 1
                            ? gt`No threads in these projects yet`
                            : gt`No threads in ${{ project: filterLabel }} yet`}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          isProjectFiltered ? setProjectScopeKeys([]) : chooseWorkspace(null)
                        }
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-sidebar-border px-2.5 py-1 text-2xs font-medium text-sidebar-muted-foreground transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
                      >
                        {isProjectFiltered ? <T>Show all projects</T> : <T>Show everything</T>}
                      </button>
                    </>
                  ) : hasEnvironmentFilter ? (
                    <>
                      <span>
                        <T>No threads in the selected environments</T>
                      </span>
                      <button
                        type="button"
                        onClick={() => changeEnvironmentFilter(new Set())}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-sidebar-border px-2.5 py-1 text-2xs font-medium text-sidebar-muted-foreground transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
                      >
                        <T>Show all environments</T>
                      </button>
                    </>
                  ) : (
                    <T>No threads yet</T>
                  )}
                </div>
              ) : null}
              {showThreadList ? (
                <DndContext
                  sensors={dndSensors}
                  autoScroll={isContextDrag ? false : SIDEBAR_AUTO_SCROLL}
                  collisionDetection={dndCollisionDetection}
                  modifiers={dndModifiers}
                  onDragStart={handleThreadDragStart}
                  onDragOver={handleThreadDragOver}
                  onDragEnd={handleThreadDragEnd}
                >
                  <SidebarSortableContext
                    items={sidebarListItems}
                    dragging={dragState !== null}
                    enabled={!isContextDrag}
                    settledOrder={draggedSettledOrder}
                    settledExpanded={settledShelfExpanded}
                    settledVisibleCount={settledVisibleCount}
                    routeThreadKey={routeRowThreadKey}
                    snoozedThreadCount={snoozedThreads.length}
                  >
                    <ul
                      ref={attachTreeRef}
                      // Presentation flattens VoiceOver's list interaction boundary while preserving descendant
                      // controls.
                      role="presentation"
                      className={cn(
                        "relative flex flex-col gap-px",
                        sidebarListItems.length > 0 && "flex-1",
                        actionSweep !== null && "**:pointer-events-none",
                        // Projected rows (two boundary labels, two hints) extend the scroll range; a range that
                        // shrinks as the target changes clamps scrollTop and flips the target under a still pointer.
                        dragState !== null &&
                          !isContextDrag &&
                          "after:pointer-events-none after:absolute after:inset-x-0 after:-bottom-(--sidebar-drag-reach) after:h-px after:content-['']",
                      )}
                      style={
                        dragState === null
                          ? undefined
                          : ({ "--sidebar-drag-reach": `${dragState.reach}px` } as CSSProperties)
                      }
                    >
                      {(() => {
                        const renderThreadRow = (
                          thread: EnvironmentThreadShell,
                          section: SidebarSection,
                          // The tree row of the project folder this row sits in.
                          folderRow?: string,
                          // Rows above the regular list keep a card's look and take no drag.
                          isTopRow = false,
                          isLastOfTask = false,
                        ) => {
                          const threadKey = scopedThreadKey(
                            scopeThreadRef(thread.environmentId, thread.id),
                          );
                          const isCard =
                            isTopRow ||
                            section === "active" ||
                            section === "pinned" ||
                            section === "working";
                          const rowVariant = folderRow
                            ? folderRowsMultiline
                              ? "folder-multiline"
                              : "folder"
                            : isCard
                              ? "card"
                              : "slim";
                          const isOutside = isTopRow && hiddenThreadKeys.has(threadKey);
                          const workspace = isOutside ? workspaceOf(thread) : undefined;
                          return (
                            <MemoSortableThreadRow
                              key={threadKey}
                              sortableId={threadKey}
                              contextDrag={isContextDrag}
                              sortableDisabled={
                                isTopRow ||
                                renamingThreadKey === threadKey ||
                                !draggableThreadKeys.has(threadKey) ||
                                optimisticDrop !== null
                              }
                              thread={thread}
                              variant={rowVariant}
                              tag={workspace?.name ?? (isOutside ? "" : undefined)}
                              onChooseGroup={chooseThreadGroup}
                              underTaskLabel={listsTasks && !isTopRow && section === "active"}
                              groupTint={
                                groupTintEnabled &&
                                listsTasks &&
                                !isTopRow &&
                                section === "active" &&
                                thread.group
                                  ? sectionTint(taskById.get(thread.group.id)?.icon)
                                  : undefined
                              }
                              lastInGroup={isLastOfTask}
                              layout={rowLayout}
                              section={section}
                              navigationParent={
                                folderRow ??
                                (!isTopRow &&
                                (section === "working" ||
                                  section === "snoozed" ||
                                  section === "settled")
                                  ? `shelf:${section}`
                                  : undefined)
                              }
                              variantAction={
                                section === "snoozed"
                                  ? "unsnooze"
                                  : section === "settled"
                                    ? "unsettle"
                                    : "settle"
                              }
                              settlementSupported={serverConfigs.has(thread.environmentId)}
                              snoozeSupported={serverConfigs.has(thread.environmentId)}
                              pinningSupported={serverConfigs.has(thread.environmentId)}
                              multiplePullRequestsSupported={serverConfigs.has(
                                thread.environmentId,
                              )}
                              isPinned={thread.pinnedAt != null}
                              dropVerb={
                                dragState?.activeKey === threadKey
                                  ? resolveSidebarDropVerb(
                                      dragState.activeSection,
                                      dragTargetSection,
                                    )
                                  : null
                              }
                              dragOverPinned={
                                dragState?.activeKey === threadKey && dragTargetSection === "pinned"
                              }
                              sweepAction={
                                actionSweep?.keys.has(threadKey) ? actionSweep.action : null
                              }
                              snoozedUntil={
                                section === "snoozed" ? (thread.snoozedUntil ?? null) : null
                              }
                              wokeAt={threadWokeAt(thread, { now: snoozeNow })}
                              isActive={routeRowThreadKey === threadKey}
                              revealRef={
                                routeRowThreadKey === threadKey ? revealActiveRow : undefined
                              }
                              isRouteThread={routeThreadKey === threadKey}
                              readOpensPullRequestsInRightPanel={readOpensPullRequestsInRightPanel}
                              jumpLabel={
                                showJumpHints ? (jumpLabelByKey.get(threadKey) ?? null) : null
                              }
                              environmentLabel={
                                environmentLabelById.get(thread.environmentId) ?? null
                              }
                              environmentMachine={
                                environmentMachineById.get(thread.environmentId) ?? "server"
                              }
                              project={
                                projectByKey.get(`${thread.environmentId}:${thread.projectId}`) ??
                                null
                              }
                              projectIconFallbacks={projectIconFallbacksByKey.get(
                                `${thread.environmentId}:${thread.projectId}`,
                              )}
                              projectDisplayName={
                                projectDisplayNameByKey.get(
                                  `${thread.environmentId}:${thread.projectId}`,
                                ) ?? null
                              }
                              providerEntryByInstanceId={
                                providerEntriesByEnvironment.get(thread.environmentId) ??
                                EMPTY_PROVIDER_ENTRIES
                              }
                              timestampFormat={timestampFormat}
                              onThreadClick={handleThreadClickStable}
                              onThreadActivate={navigateToThread}
                              onStartRename={startThreadRename}
                              onRenameTitleChange={setRenamingTitle}
                              onCommitRename={commitThreadRename}
                              onCancelRename={cancelThreadRename}
                              isRenaming={renamingThreadKey === threadKey}
                              renamingTitle={renamingThreadKey === threadKey ? renamingTitle : ""}
                              onContextMenu={handleThreadContextMenu}
                              onSettle={attemptSettleStable}
                              onActionSweepStart={startActionSweep}
                              onUnsettle={attemptUnsettle}
                              onSnooze={attemptSnooze}
                              onUnsnooze={attemptUnsnooze}
                              onUnpin={attemptUnpin}
                              onAcknowledgeWoke={acknowledgeWoke}
                              onFileDropThreads={handleFileDrop}
                            />
                          );
                        };
                        const from = isContextDrag ? null : (dragState?.activeSection ?? null);
                        const items: ReactNode[] = [
                          ...openHiddenThreads.map((thread) =>
                            renderThreadRow(
                              thread,
                              sectionByThreadKey.get(threadShellKey(thread)) ?? "active",
                              undefined,
                              true,
                            ),
                          ),
                          ...ceoThreads.map((thread) =>
                            renderThreadRow(thread, "active", undefined, true),
                          ),
                          ...(needsYouThreads.length === 0
                            ? []
                            : [
                                <SidebarNeedsYouHeader
                                  key="needs-you-header"
                                  label={gt({ context: "sidebar section" })`Needs you`}
                                  count={needsYouThreads.length}
                                />,
                                ...needsYouThreads.map((thread) =>
                                  renderThreadRow(thread, "active", undefined, true),
                                ),
                              ]),
                          ...(openHiddenThreads.length +
                            ceoThreads.length +
                            needsYouThreads.length ===
                          0
                            ? []
                            : [<SidebarNeedsYouEnd key="needs-you-end" />]),
                          isNamingSection && listsTasks ? (
                            <SidebarSectionNameInput
                              key="new-section"
                              onDone={createSection}
                              onCancel={() => setIsNamingSection(false)}
                            />
                          ) : null,
                          <SidebarDraftBlock
                            key="draft-sessions"
                            draftIds={draftIds}
                            routeDraftComposer={routeDraftComposer}
                            terminalLabels={draftTerminalLabels}
                            jumpLabelByDraftId={draftJumpLabelById}
                            projectByKey={projectByKey}
                            projectIconFallbacksByKey={projectIconFallbacksByKey}
                            projectDisplayNameByKey={projectDisplayNameByKey}
                            routeDraftId={routeDraftIdForRows}
                            layout={rowLayout}
                            onNavigateToDraft={navigateToDraft}
                            onDraftContextMenu={handleDraftContextMenu}
                            onFileDropDraft={handleFileDrop}
                          />,
                        ];
                        // True after a task's label, until the threads on no task start.
                        let labelledTasks = false;
                        for (const [index, item] of sidebarListItems.entries()) {
                          if (item.kind === "group") {
                            const own = shownSections.find(({ group }) => group.id === item.group);
                            const task = taskById.get(item.group) ?? own?.group;
                            if (projectFolders !== null || !task) continue;
                            items.push(
                              <SidebarTaskLabel
                                key={item.key}
                                sortableId={item.key}
                                task={task}
                                isTinted={groupTintEnabled}
                                isCollapsed={collapsedTaskIds.includes(item.group)}
                                onToggle={() => toggleTask(item.group)}
                                onContextMenu={(position, source) =>
                                  void openSectionMenu(task, position, source)
                                }
                              />,
                            );
                            labelledTasks = true;
                            continue;
                          }
                          if (item.kind === "thread") {
                            if (
                              labelledTasks &&
                              item.section === "active" &&
                              item.group === undefined
                            ) {
                              labelledTasks = false;
                              items.push(
                                // Sets the threads in no section apart from the last section.
                                <li key="tasks-end" aria-hidden className="h-3 list-none" />,
                              );
                            }
                            // Folders draw active rows in their own place below.
                            if (projectFolders !== null && item.section === "active") continue;
                            if (!item.hidden) {
                              const next = sidebarListItems[index + 1];
                              items.push(
                                renderThreadRow(
                                  threadByKey.get(item.key)!,
                                  item.section,
                                  undefined,
                                  false,
                                  next?.kind !== "thread" || next.group !== item.group,
                                ),
                              );
                            }
                            continue;
                          }
                          if (projectFolders !== null && item.marker === "active-placeholder") {
                            for (const folder of projectFolders) {
                              const folderRow = sidebarFolderRowId(folder.group.projectKey);
                              const showMore = !folder.collapsed && folder.hiddenThreads.length > 0;
                              items.push(
                                <SidebarProjectFolderHeader
                                  key={`project-folder:${folder.group.projectKey}`}
                                  group={folder.group}
                                  collapsed={folder.collapsed}
                                  hiddenThreads={folder.hiddenThreads}
                                  onDragProject={
                                    manualProjectOrder ? setDraggedProjectKey : undefined
                                  }
                                  draggedProject={draggedProject}
                                  onDropProject={dropProject}
                                  onToggle={toggleProjectFolder}
                                  onNewThread={startThreadInProjectFolder}
                                  onContextMenu={handleProjectFolderContextMenu}
                                />,
                              );
                              for (const thread of folder.threads) {
                                items.push(renderThreadRow(thread, "active", folderRow));
                              }
                              if (showMore || folder.canShowLess) {
                                items.push(
                                  <li
                                    key={`project-folder-more:${folder.group.projectKey}`}
                                    className="list-none"
                                  >
                                    <button
                                      type="button"
                                      data-sidebar-row={`${folderRow}:more`}
                                      data-sidebar-parent={folderRow}
                                      onClick={() =>
                                        toggleProjectFolderShowAll(folder.group.projectKey)
                                      }
                                      className={REVEAL_ROW_CLASS_NAME}
                                    >
                                      <ChevronDownIcon
                                        aria-hidden
                                        className={cn("size-4 shrink-0", !showMore && "rotate-180")}
                                      />
                                      {showMore
                                        ? gt`${plural(
                                            { count: folder.hiddenThreads.length },
                                            {
                                              one: part`Show ${{ count: folder.hiddenThreads.length }} more`,
                                              other: part`Show ${{ count: folder.hiddenThreads.length }} more`,
                                            },
                                          )}`
                                        : gt`Show less`}
                                    </button>
                                  </li>,
                                );
                              }
                            }
                            continue;
                          }
                          switch (item.marker) {
                            case "pinned-header":
                              items.push(
                                <SidebarDragBoundary
                                  key="pinned-header"
                                  marker="pinned-header"
                                  label={gt({ context: "sidebar section" })`Pinned`}
                                  visible={from !== null}
                                  isDropTarget={dragTargetSection === "pinned"}
                                />,
                              );
                              break;
                            case "pinned-divider":
                              items.push(
                                <SidebarDragBoundary
                                  key="pinned-divider"
                                  marker="pinned-divider"
                                  label={gt({ context: "sidebar section" })`Active`}
                                  visible={from !== null}
                                  isDropTarget={dragTargetSection === "active"}
                                />,
                              );
                              break;
                            case "active-placeholder":
                              items.push(
                                <SidebarSectionPlaceholder
                                  key="active-placeholder"
                                  marker="active-placeholder"
                                  label={gt({ context: "sidebar section" })`Active`}
                                  showHint={
                                    from !== null &&
                                    (activeThreads.length === 0 ||
                                      (from === "active" &&
                                        activeThreads.length === 1 &&
                                        dragTargetSection !== null &&
                                        dragTargetSection !== "active"))
                                  }
                                  isDropTarget={dragTargetSection === "active"}
                                />,
                              );
                              break;
                            case "working-header":
                              items.push(
                                <SidebarSectionHeader
                                  key="working-shelf-header"
                                  marker="working-header"
                                  className="mt-auto"
                                  label={gt({ context: "sidebar section" })`Working`}
                                  count={workingThreads.length}
                                  toggle={{
                                    expanded: workingShelfExpanded,
                                    onToggle: toggleWorkingShelf,
                                  }}
                                />,
                              );
                              break;
                            case "snoozed-header":
                              items.push(
                                <SidebarSectionHeader
                                  key="snoozed-shelf-header"
                                  marker="snoozed-header"
                                  className={cn(workingThreads.length === 0 && "mt-auto")}
                                  label={gt({ context: "sidebar section" })`Snoozed`}
                                  count={snoozedThreads.length}
                                  toggle={{
                                    expanded: snoozedShelfExpanded,
                                    onToggle: toggleSnoozedShelf,
                                  }}
                                />,
                              );
                              break;
                            case "settled-header":
                              items.push(
                                <SidebarSectionHeader
                                  key="settled-shelf-header"
                                  marker="settled-header"
                                  className={cn(
                                    workingThreads.length + snoozedThreads.length === 0 &&
                                      "mt-auto",
                                  )}
                                  label={gt({ context: "sidebar section" })`Settled`}
                                  count={settledCount}
                                  dragging={from !== null}
                                  isDropTarget={dragTargetSection === "settled"}
                                  toggle={{
                                    expanded: settledShelfExpanded,
                                    onToggle: toggleSettledShelf,
                                  }}
                                />,
                              );
                              break;
                            case "settled-placeholder":
                              items.push(
                                <SidebarSectionPlaceholder
                                  key="settled-placeholder"
                                  marker="settled-placeholder"
                                  label={gt({ context: "sidebar section" })`Settled`}
                                  showHint={
                                    from !== null &&
                                    (renderedSettledThreads.length === 0 ||
                                      (from === "settled" &&
                                        renderedSettledThreads.length === 1 &&
                                        dragTargetSection !== null &&
                                        dragTargetSection !== "settled"))
                                  }
                                  isDropTarget={dragTargetSection === "settled"}
                                />,
                              );
                              break;
                          }
                        }
                        return items;
                      })()}
                      {settledShelfExpanded && hiddenSettledCount > 0 ? (
                        <li className="list-none">
                          <button
                            type="button"
                            data-sidebar-row="settled:more"
                            data-sidebar-parent="shelf:settled"
                            aria-disabled={olderSettledShelf.loading}
                            onClick={() => {
                              if (olderSettledShelf.loading) return;
                              olderSettledShelf.retry();
                              // A failed page was already counted when it was first asked for.
                              if (!olderSettledFailed) showMoreSettled();
                            }}
                            className={REVEAL_ROW_CLASS_NAME}
                          >
                            {/* Plus means "add", so revealing more uses a chevron. */}
                            <ChevronDownIcon aria-hidden className="size-4 shrink-0" />
                            {olderSettledShelf.loading
                              ? gt`Loading`
                              : olderSettledFailed
                                ? gt`Could not load older threads. Retry`
                                : gt`${plural(
                                    {
                                      count: Math.min(
                                        hiddenSettledCount,
                                        THREAD_LIST_SETTLED_PAGE_COUNT,
                                      ),
                                    },
                                    {
                                      one: part`Show ${{ count: Math.min(hiddenSettledCount, THREAD_LIST_SETTLED_PAGE_COUNT) }} more`,
                                      other: part`Show ${{ count: Math.min(hiddenSettledCount, THREAD_LIST_SETTLED_PAGE_COUNT) }} more`,
                                    },
                                  )}`}
                          </button>
                        </li>
                      ) : null}
                    </ul>
                  </SidebarSortableContext>
                </DndContext>
              ) : null}
            </SidebarGroup>
          </SidebarContent>
        </div>
      </div>
      <SidebarChromeFooter isElectron={isElectron} />
    </SidebarFolderDrop>
  );
}
