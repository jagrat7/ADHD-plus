import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { ThreadGroup } from "@t3tools/contracts/orchestrationV2";
import type { ContextMenuSource } from "@t3tools/contracts/ipc";
import { useGT } from "gt-react";
import { ChevronDownIcon, FolderIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import { groupIconColor, projectIconTintClassName } from "~/projectIconColors";
import { textDirection } from "~/textDirection";
import { contextMenuSourceOf } from "~/contextMenuSource";
import { ThreadGroupIcon } from "../ProjectFavicon";
import { animateSidebarLayoutChanges } from "../Sidebar.logic";
import { SidebarInput } from "../ui/sidebar";
import { SIDEBAR_SORTABLE_DRAG_DISABLED } from "./SidebarThreadRow";

const LABEL_CLASS_NAME = "flex h-8 w-full items-center px-2.5 text-left text-sm font-semibold";

interface Collapsible {
  readonly isCollapsed: boolean;
  readonly onToggle: () => void;
}

function LabelButton(
  props: Collapsible & {
    readonly rowId?: string;
    readonly className: string;
    readonly onContextMenu?: (
      position: { x: number; y: number },
      source: ContextMenuSource,
    ) => void;
    readonly children: ReactNode;
  },
) {
  return (
    <button
      type="button"
      data-sidebar-row={props.rowId}
      aria-expanded={!props.isCollapsed}
      onClick={props.onToggle}
      onContextMenu={(event) => {
        if (!props.onContextMenu) return;
        event.preventDefault();
        props.onContextMenu({ x: event.clientX, y: event.clientY }, contextMenuSourceOf(event));
      }}
      className={cn(
        LABEL_CLASS_NAME,
        "group/section-label cursor-pointer rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        props.className,
      )}
    >
      {props.children}
      {/* Takes no room until it shows, so a long name can use the whole row. */}
      <ChevronDownIcon
        aria-hidden
        className={cn(
          "ml-auto size-3.5 shrink-0 text-sidebar-muted-foreground",
          props.isCollapsed
            ? "-rotate-90"
            : "hidden group-hover/section-label:block group-focus-visible/section-label:block",
        )}
      />
    </button>
  );
}

/** Gray without an icon color, so every section shows where it ends. */
export function sectionTint(icon: ThreadGroup["icon"]) {
  return groupIconColor(icon) ?? "gray";
}

/** Names the section the threads below it are in. */
export function SidebarTaskLabel(
  props: Collapsible & {
    readonly sortableId: string;
    readonly task: ThreadGroup;
    readonly isTinted: boolean;
    readonly onContextMenu: (position: { x: number; y: number }, source: ContextMenuSource) => void;
  },
) {
  const { task } = props;
  const { setNodeRef, transform, transition } = useSortable({
    id: props.sortableId,
    disabled: SIDEBAR_SORTABLE_DRAG_DISABLED,
    animateLayoutChanges: animateSidebarLayoutChanges,
  });
  return (
    <li
      ref={setNodeRef}
      data-thread-selection-safe
      data-testid="sidebar-task-label"
      className={cn(
        "relative list-none pt-1",
        props.isTinted &&
          cn(
            "isolate before:absolute before:inset-x-0 before:top-1 before:bottom-0 before:-z-10 before:rounded-t-md",
            props.isCollapsed && "before:rounded-b-md",
            projectIconTintClassName(sectionTint(task.icon)),
          ),
      )}
      style={{ transform: CSS.Translate.toString(transform), transition }}
    >
      <LabelButton
        isCollapsed={props.isCollapsed}
        onToggle={props.onToggle}
        onContextMenu={props.onContextMenu}
        rowId={props.sortableId}
        className="text-sidebar-foreground"
      >
        <ThreadGroupIcon icon={task.icon} className="mr-2 size-4 shrink-0" />
        <span className="min-w-0 truncate" dir={textDirection(task.name)}>
          {task.name}
        </span>
      </LabelButton>
    </li>
  );
}

/** Names a new section in place. Enter or leaving the field makes it; Escape drops it. */
export function SidebarSectionNameInput(props: {
  readonly onDone: (name: string) => void;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  return (
    <li data-thread-selection-safe className="list-none pt-1">
      <div className="flex h-8 items-center gap-2 px-2.5">
        <FolderIcon className="size-4 shrink-0 text-(--sidebar-icon-color)" aria-hidden />
        <SidebarInput
          autoFocus
          nativeInput
          maxLength={80}
          aria-label={gt`Section name`}
          placeholder={gt`Section name`}
          className="min-w-0 flex-1"
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Enter") {
              // Focus moves to the section below, which the same key press would toggle.
              event.preventDefault();
              event.currentTarget.blur();
            } else if (event.key === "Escape") props.onCancel();
          }}
          onBlur={(event) => props.onDone(event.currentTarget.value)}
        />
      </div>
    </li>
  );
}
