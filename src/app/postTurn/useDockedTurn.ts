/**
 * Whether a message's turn is the one the docked recap card shows. Every
 * enhanced document in a thread shares one read from the server snapshot (or
 * an on-demand record for an archived thread).
 */
import { useThreadRecordSelector } from "../serverState.ts";

export function useDockedTurn(
  threadId: string | null,
  turnId: string | null,
): boolean | null {
  const docked = useThreadRecordSelector(
    threadId && turnId ? threadId : null,
    ({ recap, dismissed }) => !!recap && recap.turnId === turnId && !dismissed,
  );
  if (!threadId || !turnId) return false;
  return docked ?? null;
}
