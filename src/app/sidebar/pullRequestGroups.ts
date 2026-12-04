/**
 * Which threads' pull requests each workstream group draws. A group draws the
 * pull requests its own threads link, and those of the workstreams listed
 * inline under it, since those have no header of their own. A nested
 * workstream with a header draws its own. A pull request linked from threads
 * in two groups shows in both; one no listed thread links shows nowhere.
 */
import type { GroupArrangement, WorkstreamNode } from "../../domain/groups.ts";
import type { WorkstreamThread } from "../../domain/project.ts";

/** Group id → the ids of the threads whose pull requests it draws. */
export type PullRequestScopes = Readonly<Record<string, readonly string[]>>;

export function pullRequestScopes<T extends WorkstreamThread>(
  arrangement: GroupArrangement<T>,
): PullRequestScopes {
  const scopes: Record<string, string[]> = {};
  /** The threads a node lists: its rows and its inline workstreams' rows. */
  const listed = (node: WorkstreamNode<T>): string[] => [
    ...node.rows.map((row) => row.thread.id),
    ...node.workstreams.filter((sub) => sub.inline).flatMap(listed),
  ];
  const visit = (node: WorkstreamNode<T>) => {
    const ids = listed(node);
    if (ids.length > 0) scopes[node.id] = [...new Set(ids)];
    for (const sub of node.workstreams) if (!sub.inline) visit(sub);
  };
  for (const node of [
    ...arrangement.focused,
    ...arrangement.populated,
    ...arrangement.dormant,
    arrangement.other,
  ])
    visit(node);
  return scopes;
}
