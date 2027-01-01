# Workspaces

A workspace is a named set of threads, taken from the projects you pick. Choose one, and the sidebar on web and desktop shows only those threads. **Everything** shows all of them.

Switch with the strip on the left edge of the sidebar. With its notifications on, a badge on a workspace shows the most urgent thing there: a thread needs you, failed, finished since you last looked, or is working. Point at the workspace to see which threads. **+** makes a new one, a right-click changes it, and dragging changes the order.

To give a workspace an icon, right-click it and click the square beside its name. Changes to a workspace save as you make them.

To fill a workspace, open its window and choose **Add all** beside a project, which includes threads you start later. To take only some of its sections, click the project's name and choose **Add** beside each one. A new thread in a project you took only sections of shows in the workspace once it's in one of them.

Open threads in the same [thread group](./thread-sidebar.md#thread-groups-beta) list together in a section under its name. To tint each section with its icon's color, turn on **Group color background** in **Settings → Labs**. Click a name to collapse the section. To make one, use **New section** beside the workspace's name, then drag threads into it. Right-click a section to start a thread in it, see only its threads, or pin, settle, snooze, edit or ungroup all of them at once. To undo that, right-click one of the group's threads under Pinned, Settled or Snoozed and choose **Unpin group**, **Reopen group** or **Wake group**. A section you haven't put a thread in stays on this device.

To move a thread to another workspace, drag it onto that workspace in the strip, or right-click it and choose **Move to workspace**. It stays in its project. Drop it on **Everything** to put it back with its project.

To leave a thread out of one workspace, right-click it there and choose **Remove from** that workspace. It keeps showing in Everything and in the other workspaces that have its project. To bring it back, right-click it in Everything, then choose **Move to workspace** and **Show in** that workspace **again**.

To keep a thread one click away in every workspace, drag it to the bottom of the strip, or right-click it and choose **Pin to rail**. It shows as a tile with the first letters of its title and its project's icon. Its badge works like a workspace's. Drag tiles to reorder them. To unpin one, drag it off the strip or right-click it. **Pin** keeps a thread at the top of the current workspace and **Everything**. If a project belongs to several workspaces, this device remembers which one you pinned the thread in.

To look at one project, use the project filter beside **Search**. It lists the current workspace's projects and narrows within it. New thread offers only projects in the workspace and respects this filter. Switching workspace clears the filter.

## CEO threads

A thread where you use the `$ceo` skill gets a crown and stays first: at the top of its section, or at the top of its workspace when it's in no section. Using the skill there again removes the crown. To change it by hand, right-click the thread and choose **Mark as CEO** or **Remove CEO mark**. CEO threads have automatic settlement turned off, including after a merge. You can still settle or snooze them by hand. Removing the crown leaves automatic settlement off until you turn it back on in the thread menu.

## Notifications

A workspace shows no badge in the strip until you turn on **Enable notifications** in its window. It's off for every workspace. The switch changes only the badge: desktop and phone notifications, and **Needs you**, stay as they are.

## What needs you

**Needs you** shows pending questions, approval requests and unread failures across workspaces. Successful completions stay in the regular list.

## Let an agent organize them

Workspaces live in a file that agents can edit. Ask one to “organize my workspaces” and point it at this page, or paste the format below. The sidebar picks up changes when you return to the window or point at the strip, and within a minute or so otherwise.

The file is `workspaces.json` in the folder for [threads without a project](./thread-sidebar.md#start-without-a-project), normally `~/.t3/scratch/workspaces.json`.

```json
{
  "workspaces": [
    { "name": "Wallpapers", "icon": "image", "projects": ["wallpaperX"] },
    { "name": "Work", "projects": ["acme/shop", "/home/me/code/api"] }
  ],
  "pinned": ["14cbd740-ab7b-4b64-b9dd-cf481976873c"]
}
```

- `projects` takes a project's name, its full folder path, or its repository, such as `acme/shop`. A project can be in several workspaces.
- `sections` is optional: single sections of a project, such as `{ "project": "Trail", "name": "Phase 1" }`. T3 Code adds an `id`, which keeps the section when it's renamed.
- `threads` is optional: ids of single threads to show in this workspace instead of the one their project is in.
- `hidden` is optional: ids of threads to leave out of this workspace, though it has their project.
- `notifications` is optional: `true` shows its badge in the strip.
- `icon` is optional: a [Lucide](https://lucide.dev/icons) icon name. Without one, the workspace shows its first letter.

`pinned`, beside `workspaces`, is optional too: ids of the threads pinned to the strip, in order.

If the file has a mistake, a warning shows in the strip, and T3 Code leaves the file alone until it's fixed.

Agents can also group threads inside a workspace with the `t3_thread_group` tool.

## More than one machine

Every connected machine can have its own file. Workspaces with the same name become one. New workspaces are saved on your main machine, and edits go to each machine that has that workspace.

## Delete a workspace

Right-click it, then choose **Delete workspace**. Its threads and projects stay.
