import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { Icon } from "@/components/ui/icon";
import { writeClipboard } from "../clipboard.ts";
import { ShaPopover } from "../commit/ShaPopover.tsx";
import { GIT_COMMIT_ICON } from "../workstream-icon.ts";

/**
 * Opens a commit in BB's side-panel Commit tab. Returns true when accepted;
 * false lets `<Sha>` fall back to copying the hash.
 */
export type CommitOpener = (sha: string) => boolean;

export const CommitOpenerContext = createContext<CommitOpener | null>(null);

/**
 * Workspace environment ID for on-demand `commitMetadata` lookups in
 * `<ShaPopover>`. Provided alongside `CommitOpenerContext` by thread surfaces.
 */
export const CommitEnvironmentContext = createContext<string | null>(null);

/** Provides both the Commit tab opener and environment ID for inline `<Sha>` chips. */
export function CommitScopeProvider({
  environmentId,
  openCommit,
  children,
}: {
  environmentId: string | null;
  openCommit: CommitOpener | null;
  children: ReactNode;
}) {
  return (
    <CommitEnvironmentContext.Provider value={environmentId}>
      <CommitOpenerContext.Provider value={openCommit}>
        {children}
      </CommitOpenerContext.Provider>
    </CommitEnvironmentContext.Provider>
  );
}

/**
 * An inline commit hash chip, shortened to 7 characters, matching
 * `.ws-brief-pr-chip` and `.ws-thread-chip` with a two-band hover popover
 * (`ShaPopover`). Clicking opens the commit in BB's Commit side-panel tab when
 * a workspace is available, or copies the full SHA otherwise.
 */
export function Sha({
  sha,
  environmentId: environmentIdProp,
  side = "top",
  align = "start",
}: {
  sha: string;
  environmentId?: string | null;
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
}) {
  const openCommit = useContext(CommitOpenerContext);
  const contextEnvironmentId = useContext(CommitEnvironmentContext);
  const environmentId =
    environmentIdProp !== undefined ? environmentIdProp : contextEnvironmentId;
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1_200);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = () => {
    void writeClipboard(sha).then((ok) => {
      if (ok) setCopied(true);
    });
  };

  const short = sha.slice(0, 7);

  return (
    <ShaPopover
      sha={sha}
      environmentId={environmentId}
      canOpen={Boolean(openCommit)}
      copied={copied}
      side={side}
      align={align}
    >
      {(trigger) => (
        <span className="inline-flex max-w-full min-w-0 align-baseline">
          <button
            type="button"
            data-doc-sha={sha}
            data-copied={copied ? "" : undefined}
            aria-label={
              openCommit ? `Open commit ${sha}` : `Copy commit ${sha}`
            }
            aria-describedby={trigger["aria-describedby"]}
            onClick={() => {
              trigger.close();
              if (openCommit) {
                if (!openCommit(sha)) copy();
              } else {
                copy();
              }
            }}
            onPointerEnter={trigger.onPointerEnter}
            onPointerLeave={trigger.onPointerLeave}
            onFocus={trigger.onFocus}
            onBlur={trigger.onBlur}
            onKeyDown={trigger.onKeyDown}
            className="ws-sha-chip"
          >
            <span className="ws-sha-chip-icon" aria-hidden="true">
              <Icon
                name={copied ? "Check" : GIT_COMMIT_ICON}
                aria-hidden
                className="size-[0.95em]"
              />
            </span>
            <span>{short}</span>
          </button>
        </span>
      )}
    </ShaPopover>
  );
}
