import { useAtomValue } from "@effect/atom-react";
import { createSidebarWorkspaceAtoms } from "@t3tools/client-runtime/state/sidebar-workspaces";

import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentSummaries } from "./presentation";
import { primaryEnvironmentIdAtom } from "./primaryEnvironment";
import { environmentProjects, projectEnvironment } from "./projects";

export const sidebarWorkspaces = createSidebarWorkspaceAtoms(connectionAtomRuntime, {
  projectsAtom: environmentProjects.projectsAtom,
  connectedEnvironmentIdsAtom: environmentSummaries.connectedEnvironmentIdsAtom,
  primaryEnvironmentIdAtom,
  files: projectEnvironment,
});

export function useSidebarWorkspaces() {
  return useAtomValue(sidebarWorkspaces.stateAtom);
}

export function readSidebarWorkspaces() {
  return appAtomRegistry.get(sidebarWorkspaces.stateAtom);
}

/** Reads the files again: nothing announces an agent's edit. */
export function refreshSidebarWorkspaces() {
  sidebarWorkspaces.refresh(appAtomRegistry);
}
