import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { UrlLink } from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import { writeClipboard } from "../clipboard.ts";
import { ShaPopover } from "../commit/ShaPopover.tsx";
import { GIT_COMMIT_ICON } from "../workstream-icon.ts";

/**
 * Opens a commit in BB's side-panel Commit tab. Returns true when accepted;
 * false lets `<Sha>` fall back to opening a GitHub URL or copying the hash.
 */
export type CommitOpener = (sha: string) => boolean;

/** Opens an external commit URL (for `experimental_appOverlay` surfaces). */
export type CommitUrlOpener = (url: string) => boolean;

export const CommitOpenerContext = createContext<CommitOpener | null>(null);

/**
 * Workspace environment ID for on-demand `commitMetadata` lookups in
 * `<ShaPopover>`. Provided alongside `CommitOpenerContext` by thread surfaces.
 */
export const CommitEnvironmentContext = createContext<string | null>(null);

/** Optional URL opener routed through a thread's registered navigator. */
export const CommitUrlOpenerContext = createContext<CommitUrlOpener | null>(
  null,
);

/** Provides the Commit tab opener, environment ID, and optional URL opener for `<Sha>` chips. */
export function CommitScopeProvider({
  environmentId,
  openCommit,
  openUrl = null,
  children,
}: {
  environmentId: string | null;
  openCommit: CommitOpener | null;
  openUrl?: CommitUrlOpener | null;
  children: ReactNode;
}) {
  return (
    <CommitEnvironmentContext.Provider value={environmentId}>
      <CommitUrlOpenerContext.Provider value={openUrl}>
        <CommitOpenerContext.Provider value={openCommit}>
          {children}
        </CommitOpenerContext.Provider>
      </CommitUrlOpenerContext.Provider>
    </CommitEnvironmentContext.Provider>
  );
}

function isPlainPrimaryClick(event: {
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}): boolean {
  return (
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

/**
 * An inline commit hash chip, shortened to 7 characters, matching
 * `.ws-enhanced-pr-chip` and `.ws-thread-chip` with a two-band hover popover
 * (`ShaPopover`). Clicking opens the commit in BB's Commit side-panel tab when
 * available in the workspace, opens the linked GitHub commit URL when provided
 * and no local commit is available, or copies the full SHA otherwise.
 */
export function Sha({
  sha,
  url,
  repository,
  label,
  environmentId: environmentIdProp,
  side = "top",
  align = "start",
}: {
  sha: string;
  url?: string;
  repository?: string;
  label?: string;
  environmentId?: string | null;
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
}) {
  const openCommit = useContext(CommitOpenerContext);
  const openUrl = useContext(CommitUrlOpenerContext);
  const contextEnvironmentId = useContext(CommitEnvironmentContext);
  const environmentId =
    environmentIdProp !== undefined ? environmentIdProp : contextEnvironmentId;
  const [copied, setCopied] = useState(false);
  const knownFoundRef = useRef<boolean | null>(null);

  useEffect(() => {
    knownFoundRef.current = null;
  }, [sha, environmentId]);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1_200);
    return () => clearTimeout(timer);
  }, [copied]);

  const onAvailability = useCallback((found: boolean | null) => {
    knownFoundRef.current = found;
  }, []);

  const copy = () => {
    void writeClipboard(sha).then((ok) => {
      if (ok) setCopied(true);
    });
  };

  const short = sha.slice(0, 7);
  const content = (
    <>
      <span className="ws-sha-chip-icon" aria-hidden="true">
        <Icon
          name={copied ? "Check" : GIT_COMMIT_ICON}
          aria-hidden
          className="size-[0.95em]"
        />
      </span>
      <span>{short}</span>
      {label ? <span className="ws-sha-chip-label">{label}</span> : null}
    </>
  );

  return (
    <ShaPopover
      sha={sha}
      url={url}
      repository={repository}
      environmentId={environmentId}
      canOpen={Boolean(openCommit)}
      copied={copied}
      onAvailability={url ? onAvailability : undefined}
      side={side}
      align={align}
    >
      {(trigger) => (
        <span className="inline-flex max-w-full min-w-0 align-baseline">
          {url ? (
            <UrlLink
              href={url}
              data-doc-sha={sha}
              data-doc-url={url}
              aria-label={`Open commit ${sha}${label ? `: ${label}` : ""}`}
              aria-describedby={trigger["aria-describedby"]}
              onClick={(event) => {
                trigger.close();
                if (!isPlainPrimaryClick(event)) return;
                if (
                  openCommit &&
                  knownFoundRef.current !== false &&
                  openCommit(sha)
                ) {
                  event.preventDefault();
                  return;
                }
                if (openUrl?.(url)) {
                  event.preventDefault();
                }
              }}
              onPointerEnter={trigger.onPointerEnter}
              onPointerLeave={trigger.onPointerLeave}
              onFocus={trigger.onFocus}
              onBlur={trigger.onBlur}
              onKeyDown={trigger.onKeyDown}
              className="ws-sha-chip"
            >
              {content}
            </UrlLink>
          ) : (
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
              {content}
            </button>
          )}
        </span>
      )}
    </ShaPopover>
  );
}
