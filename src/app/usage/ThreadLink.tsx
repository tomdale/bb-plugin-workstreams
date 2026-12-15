import { ThreadChip } from "../thread/ThreadChip.tsx";

/**
 * A thread named by its title, as an interactive `ThreadChip` pill with hover
 * popover. A thread the sidebar does not list (a hidden worker thread, an
 * archived one) resolves through `useUnlistedThread` or shows `fallback`.
 */
export function UsageThreadLink({
  threadId,
  fallback,
}: {
  threadId: string;
  fallback?: string;
}) {
  return <ThreadChip threadId={threadId} fallback={fallback} inline />;
}
