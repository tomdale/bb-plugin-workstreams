import { workstreamAncestors, type Workstream } from "./workstreams.ts";

/** BB's id for "Don't work in a project". */
export const NO_PROJECT = "proj_personal";

export type OpenThreadProject = {
  readonly workstreamId: string | null;
  readonly projectId: string | null;
};

export type ExplicitProject =
  | { readonly kind: "project"; readonly projectId: string }
  | { readonly kind: "none" };

/**
 * The explicit default project on `workstreamId` or its parent group,
 * `{ kind: "none" }` when explicitly set to No project (`disabled`), or
 * `null` when left Automatic.
 */
export function explicitProject(
  workstreamId: string | null | undefined,
  workstreams: readonly Workstream[],
): ExplicitProject | null {
  const byId = new Map(
    workstreams.map((workstream) => [workstream.id, workstream]),
  );
  const seen = new Set<string>();
  let id = workstreamId;
  while (id && !seen.has(id)) {
    seen.add(id);
    const workstream = byId.get(id);
    if (!workstream) return null;
    if (workstream.projectSource === "disabled") return { kind: "none" };
    if (workstream.projectId)
      return { kind: "project", projectId: workstream.projectId };
    id = workstream.parentId;
  }
  return null;
}

export function chosenProject(
  workstreamId: string | null | undefined,
  workstreams: readonly Workstream[],
): string | null {
  const chosen = explicitProject(workstreamId, workstreams);
  return chosen?.kind === "project" ? chosen.projectId : null;
}

/**
 * The single project shared by every open top-level thread in `workstreamId`
 * (including descendant workstreams when `workstreamId` is a group), or null
 * when there are no open threads or their projects disagree.
 */
export function unanimousThreadProject(
  workstreamId: string | null | undefined,
  workstreams: readonly Workstream[],
  threads: readonly OpenThreadProject[],
): string | null {
  if (!workstreamId) return null;
  let shared: string | null = null;
  for (const thread of threads) {
    if (!thread.workstreamId) continue;
    let ancestors: string[];
    try {
      ancestors = workstreamAncestors(thread.workstreamId, workstreams);
    } catch {
      continue;
    }
    if (!ancestors.includes(workstreamId)) continue;
    const projectId = thread.projectId || NO_PROJECT;
    if (shared === null) shared = projectId;
    else if (shared !== projectId) return null;
  }
  return shared;
}

/**
 * Computes the unanimous open-thread project for every workstream and group
 * that has at least one open top-level thread and full project agreement.
 */
export function unanimousThreadProjects(
  workstreams: readonly Workstream[],
  threads: readonly OpenThreadProject[],
): Record<string, string> {
  const seen = new Map<string, string | null>();
  for (const thread of threads) {
    if (!thread.workstreamId) continue;
    let ancestors: string[];
    try {
      ancestors = workstreamAncestors(thread.workstreamId, workstreams);
    } catch {
      continue;
    }
    const projectId = thread.projectId || NO_PROJECT;
    for (const id of ancestors) {
      if (!seen.has(id)) seen.set(id, projectId);
      else if (seen.get(id) !== projectId) seen.set(id, null);
    }
  }
  const result: Record<string, string> = {};
  for (const [id, projectId] of seen) {
    if (projectId) result[id] = projectId;
  }
  return result;
}

/**
 * The initial project when starting a new thread from `workstreamId` (sidebar
 * +, Overview, or Todo):
 * 1. Explicit default project on the workstream or its parent group (or No
 *    project when explicitly disabled).
 * 2. Otherwise, the unanimous project of open top-level threads currently in
 *    that workstream (or group).
 * 3. Otherwise, the global `defaultProjectId` setting if set and available,
 *    else No project (`NO_PROJECT`).
 */
export function workstreamProject(
  workstreamId: string | null | undefined,
  workstreams: readonly Workstream[],
  unanimous?: Readonly<Record<string, string | undefined>>,
  available?: ReadonlySet<string>,
  defaultProjectId?: string | null,
): string {
  const usable = (projectId: string | null | undefined): string | null =>
    projectId &&
    (!available || projectId === NO_PROJECT || available.has(projectId))
      ? projectId
      : null;
  const fallback = usable(defaultProjectId || null) ?? NO_PROJECT;
  const explicit = explicitProject(workstreamId, workstreams);
  if (explicit?.kind === "none") return NO_PROJECT;
  if (explicit?.kind === "project")
    return usable(explicit.projectId) ?? fallback;
  return (
    usable(workstreamId ? unanimous?.[workstreamId] : undefined) ?? fallback
  );
}
