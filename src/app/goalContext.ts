import { useSidebarThreadsSelector } from "./useStableSidebarThreads.ts";
import { useCallback, useMemo } from "react";
import {
  colorForWorkstream,
  type WorkstreamColor,
} from "../domain/workstreamColor.ts";
import { useSharedServerStateSelector } from "./serverState.ts";

type GoalContext = {
  /**
   * The thread's name, exactly as the sidebar and every other list show it.
   * Workstreams writes the thread's goal as its title; a title the user or an
   * agent chose stays, and an untitled thread shows BB's placeholder.
   */
  title: string;
  /** The analyzed desired outcome, retained while later turns run. */
  goal: string | null;
  /** The effective (parent-aware) native section ID, or null when unassigned. */
  sectionId: string | null;
  /** The thread's workstream with its identity hue, or null when in no workstream. */
  workstream: { name: string; color: WorkstreamColor } | null;
};

/** What a thread is for: its title, desired outcome, and workstream. */
export function useGoalContext(threadId: string | null): GoalContext | null {
  const selected = useSidebarThreadsSelector(
    useCallback(
      ({ threads, sections }) => {
        if (!threadId) return null;
        const thread = threads.find((item) => item.id === threadId);
        if (!thread) return null;
        // Child threads follow their parent thread's workstream, even when BB
        // keeps a different native section on the child thread itself.
        let top = thread;
        const seen = new Set([top.id]);
        while (top.parentThreadId && !seen.has(top.parentThreadId)) {
          const parent = threads.find((item) => item.id === top.parentThreadId);
          if (!parent) break;
          top = parent;
          seen.add(top.id);
        }
        const section = top.sectionId
          ? (sections.find((item) => item.id === top.sectionId) ?? null)
          : null;
        // Only this thread's ancestry and section reach the subscriber. An
        // unrelated thread update therefore leaves the selected value equal.
        return { thread, top, section };
      },
      [threadId],
    ),
  );
  const settledGoal = useSharedServerStateSelector((server) =>
    threadId ? server.analysis[threadId]?.goal : undefined,
  );
  // Only this workstream's color reaches the subscriber, as its two fields, so
  // another thread's assignment or another workstream's edit renders nothing.
  const sectionId = selected?.section?.id ?? null;
  const hue = useSharedServerStateSelector((server) =>
    sectionId ? colorForWorkstream(sectionId, server.tree).hue : null,
  );
  const level = useSharedServerStateSelector((server) =>
    sectionId ? colorForWorkstream(sectionId, server.tree).level : null,
  );
  return useMemo(() => {
    if (!selected) return null;
    const title = selected.thread.displayTitle;
    const goal = settledGoal;
    return {
      title,
      goal: goal && goal !== title ? goal : null,
      sectionId,
      workstream:
        selected.section && hue !== null && level !== null
          ? { name: selected.section.name, color: { hue, level } }
          : null,
    };
  }, [selected, settledGoal, sectionId, hue, level]);
}
