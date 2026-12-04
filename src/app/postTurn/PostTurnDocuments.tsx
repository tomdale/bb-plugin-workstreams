/**
 * Draws each stored enhanced document below the assistant message it was
 * composed for. BB has no slot below a message, so this overlay appends one
 * anchor element to the message's timeline row and portals the document into
 * it. A row qualifies only when its `data-timeline-row-id` equals a stored
 * message id exactly, so a document never lands on a guessed row; when BB's
 * row markup changes, nothing matches and the original response is left as
 * it was.
 *
 * A plan document's Approve and replies send through the server, which
 * records the plan's outcome; every pane then draws the answered plan.
 *
 * Every view reads stored documents and never composes. Rows are found as
 * they mount, so a virtualized row gets its document back when it scrolls
 * into view, and each pane showing the thread draws its own copy. Anchors,
 * the observer, and portals are removed when the overlay unmounts.
 */
import {
  Component,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  UrlLink,
  experimental_FileLink as FileLink,
  experimental_Icon as Icon,
  experimental_useAppPanel,
  useRealtime,
  useRpc,
} from "@get-bb/plugin-sdk/app";
import { usePortalScopeProps } from "@/lib/portal-scope";
import type { RpcContract } from "../../server/contract.ts";
import { notifyThreadSubmitted } from "../upNext/advanceOnSend.ts";
import {
  briefImageUrl,
  documentText,
  isBriefDocument,
  isPlanDocument,
  validateDocument,
  type EnhancedDocument,
} from "../../domain/postTurn/document.ts";
import {
  clearAllBriefTurns,
  setDeferredLateBrief,
  setThreadBriefTurns,
} from "./activeBriefs.ts";
import {
  parseAssistantRowId,
  type DocumentWorkstream,
  type PlanOutcome,
} from "../../domain/postTurn/message.ts";
import {
  ambiguousShortRepositories,
  formatPullRequestRef,
  pullRequestDisplayParts,
  resolvePrimaryPullRequestRepository,
  type PullRequestDisplayOptions,
  type PullRequestLookupScope,
  type PullRequestReference,
} from "../../domain/pullRequestMentions.ts";
import type { TrackedPullRequest } from "../../domain/pullRequests.ts";
import { fileTarget } from "../../domain/recap.ts";
import { evidenceFilePath } from "./status.tsx";
import { Hint } from "../Hint.tsx";
import { mutationTargetElement } from "../mutationRecords.ts";
import { ThreadChip } from "../thread/ThreadChip.tsx";
import { PullRequestPopover } from "../pullRequests/PullRequestPopover.tsx";
import {
  pullRequestCue,
  pullRequestShape,
  pullRequestTone,
  safeExternalUrl,
} from "../pullRequests/model.ts";
import {
  linkedPullRequests,
  usePullRequestSelector,
} from "../pullRequests/store.ts";
import { CHIP_CLASS } from "../recap/marks.tsx";
import { CommitOpenerContext, Sha, type CommitOpener } from "../recap/Sha.tsx";
import { PULL_REQUEST_ICON } from "../workstream-icon.ts";
import {
  openThreadCommitTab,
  openThreadFilePreview,
  openThreadUrl,
} from "../commit/panel.ts";
import { useGoalContext } from "../goalContext.ts";
import { useThreadWorkspace } from "./workspace.ts";
import { useDockedTurn } from "./useDockedTurn.ts";
import {
  DocumentInteractionsContext,
  DocumentView,
  FileChipLabel,
  INLINE_LINK_CLASS,
  UrlChipLabel,
  type DocumentFileLinkProps,
  type DocumentInteractions,
  type DocumentPullRequestProps,
  type DocumentUrlLinkProps,
  type PlanControls,
} from "./DocumentView.tsx";

const ROW = "[data-timeline-row-id]";
const ANCHOR = "data-ws-post-turn-anchor";
const REPLACED = "data-ws-replaced-original";
const EXPANDED = "data-ws-expanded-original";
/**
 * When a brief arrives for a row that has already been visible on screen for
 * longer than this, offer a quiet "Show brief" bar instead of yanking text
 * mid-read. Opening a thread whose brief is already stored swaps immediately.
 */
const LATE_ARRIVAL_MS = 2_000;

function isPlainPrimaryClick(event: {
  defaultPrevented: boolean;
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}): boolean {
  return (
    !event.defaultPrevented &&
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.shiftKey
  );
}

function hideHost(host: HTMLElement) {
  host.removeAttribute(EXPANDED);
  host.setAttribute(REPLACED, "");
  host.style.display = "none";
}

function restoreHost(host: HTMLElement, expanded = false) {
  host.removeAttribute(REPLACED);
  if (expanded) host.setAttribute(EXPANDED, "");
  else host.removeAttribute(EXPANDED);
  host.style.display = "";
}

type Item = {
  messageId: string;
  workstream: DocumentWorkstream | null;
  document: EnhancedDocument;
  outcome: PlanOutcome | null;
};

type Target = {
  key: string;
  row: HTMLElement;
  host: HTMLElement;
  anchor: HTMLElement;
  item: Item;
  lateArrival: boolean;
};

class Boundary extends Component<
  { children: ReactNode; onError?: () => void },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onError?.();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

const drawThread = (threadId: string) => (
  <ThreadChip threadId={threadId} fallback={threadId} inline />
);

const drawSha = (sha: string) => <Sha sha={sha} />;

function toPullRequestReference(
  pr: Pick<TrackedPullRequest, "url" | "repository" | "number">,
): PullRequestReference {
  return {
    url: pr.url,
    repository: pr.repository,
    number: pr.number,
    ref: formatPullRequestRef(pr.repository, pr.number),
  };
}

function findTrackedPullRequest(
  items: readonly TrackedPullRequest[],
  ref: PullRequestReference,
): TrackedPullRequest | undefined {
  const targetUrl = ref.url.toLowerCase();
  const byUrl = items.find((item) => item.url.toLowerCase() === targetUrl);
  if (byUrl) return byUrl;
  const targetRepo = ref.repository.toLowerCase();
  return items.find(
    (item) =>
      item.number === ref.number &&
      item.repository.toLowerCase() === targetRepo,
  );
}

const BriefPullRequestChip = memo(function BriefPullRequestChip({
  pr,
  label,
  threadId,
  displayOptions,
}: DocumentPullRequestProps & {
  threadId: string | null;
  displayOptions?: PullRequestDisplayOptions;
}) {
  const tracked = usePullRequestSelector(
    (state) => findTrackedPullRequest(state.items, pr),
    `${pr.url}\n${pr.ref}`,
  );
  const shape = tracked ? pullRequestShape(tracked.status) : "open";
  const tone = tracked ? pullRequestTone(tracked) : "muted";
  const href = safeExternalUrl(tracked?.url ?? pr.url);
  const repository = tracked?.repository ?? pr.repository;
  const number = tracked?.number ?? pr.number;
  const canonicalRef = formatPullRequestRef(repository, number);
  const display = pullRequestDisplayParts(
    { repository, number },
    displayOptions,
  );
  const title = tracked?.title.trim() || label || `Pull request ${number}`;
  const cue = tracked ? pullRequestCue(tracked) : null;
  const ariaLabel = tracked
    ? `Pull request ${canonicalRef}: ${title}${cue ? `, ${cue.text}` : ""}`
    : `Pull request ${canonicalRef}${label ? `: ${label}` : ""}`;
  const content = (
    <>
      <span className="ws-brief-pr-icon" aria-hidden="true">
        <Icon
          name={PULL_REQUEST_ICON[shape]}
          aria-hidden
          className="size-[0.95em]"
        />
      </span>
      <span className="min-w-0 truncate">
        {display.prefix ? (
          <span className="ws-brief-pr-repo">{display.prefix}</span>
        ) : null}
        <span className="ws-brief-pr-num">{display.number}</span>
      </span>
      {label ? <span className="ws-brief-pr-label">{label}</span> : null}
    </>
  );
  if (tracked) {
    return (
      <PullRequestPopover
        pr={tracked}
        shape={shape}
        tone={tone}
        side="top"
        align="start"
      >
        {(trigger) => (
          <span className="inline-flex max-w-full min-w-0 align-baseline">
            {href ? (
              <UrlLink
                href={href}
                data-doc-pr={canonicalRef}
                data-status={tracked.status}
                data-tone={tone}
                aria-label={ariaLabel}
                aria-describedby={trigger["aria-describedby"]}
                className="ws-brief-pr-chip ws-pr-toned"
                onClick={(event) => {
                  trigger.close();
                  if (!isPlainPrimaryClick(event)) return;
                  if (openThreadUrl(threadId, href)) {
                    event.preventDefault();
                  }
                }}
                onPointerEnter={trigger.onPointerEnter}
                onPointerLeave={trigger.onPointerLeave}
                onFocus={trigger.onFocus}
                onBlur={trigger.onBlur}
                onKeyDown={trigger.onKeyDown}
              >
                {content}
              </UrlLink>
            ) : (
              <span
                data-doc-pr={canonicalRef}
                data-status={tracked.status}
                data-tone={tone}
                aria-label={ariaLabel}
                className="ws-brief-pr-chip ws-pr-toned"
                onPointerEnter={trigger.onPointerEnter}
                onPointerLeave={trigger.onPointerLeave}
              >
                {content}
              </span>
            )}
          </span>
        )}
      </PullRequestPopover>
    );
  }
  const hint = (
    <span className="flex flex-col gap-0.5">
      <span className="font-medium tabular-nums">{canonicalRef}</span>
      {label ? <span>{label}</span> : null}
      <span className="text-muted-foreground">Open on GitHub</span>
    </span>
  );
  return (
    <Hint side="top" label={hint}>
      {href ? (
        <UrlLink
          href={href}
          data-doc-pr={canonicalRef}
          data-tone={tone}
          aria-label={ariaLabel}
          className="ws-brief-pr-chip ws-pr-toned"
          onClick={(event) => {
            if (!isPlainPrimaryClick(event)) return;
            if (openThreadUrl(threadId, href)) {
              event.preventDefault();
            }
          }}
        >
          {content}
        </UrlLink>
      ) : (
        <span
          data-doc-pr={canonicalRef}
          data-tone={tone}
          aria-label={ariaLabel}
          className="ws-brief-pr-chip ws-pr-toned"
        >
          {content}
        </span>
      )}
    </Hint>
  );
});

function CodeCopyButton({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1_500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard?.writeText(code).then(
          () => setCopied(true),
          () => {},
        );
      }}
      className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[11px] leading-4 text-muted-foreground hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
    >
      <Icon
        name={copied ? "Check" : "Copy"}
        aria-hidden
        className="size-3 shrink-0"
      />
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

type Answer = NonNullable<PlanControls["sending"]>;

/**
 * A plan's controls. The clicked answer is drawn as sent while the server
 * records and sends it, and stays drawn until the stored outcome arrives; a
 * refusal restores the open plan with the server's reason.
 */
function usePlanControls(item: Item): PlanControls {
  const rpc = useRpc<RpcContract>();
  const [sending, setSending] = useState<Answer | null>(null);
  const [settled, setSettled] = useState<PlanOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const answer = useCallback(
    (next: Answer) => {
      if (sending || settled || item.outcome) return;
      setError(null);
      setSending(next);
      const threadId = parseAssistantRowId(item.messageId)?.threadId ?? "";
      rpc
        .call("presentation_answer", {
          threadId,
          messageId: item.messageId,
          answer: next,
        })
        .then(
          ({ outcome }) => {
            setSettled(outcome);
            if (threadId) notifyThreadSubmitted(threadId);
          },
          (failure: unknown) =>
            setError(
              failure instanceof Error && failure.message
                ? failure.message
                : "The answer wasn't sent.",
            ),
        )
        .finally(() => setSending(null));
    },
    [rpc, item, sending, settled],
  );
  return {
    outcome: item.outcome ?? settled,
    sending,
    error,
    onApprove: () => answer({ kind: "approve" }),
    onReply: (message) => answer({ kind: "reply", message }),
  };
}

function DocumentPanel({
  item,
  host,
  anchor,
  lateArrival,
}: {
  item: Item;
  host: HTMLElement;
  anchor: HTMLElement;
  lateArrival: boolean;
}) {
  const scope = usePortalScopeProps();
  const panel = experimental_useAppPanel();
  const ref = parseAssistantRowId(item.messageId);
  const threadId = ref?.threadId ?? null;
  const turnId = ref?.turnId ?? null;
  const goalContext = useGoalContext(threadId);
  const workstream = goalContext ? goalContext.workstream : item.workstream;
  const docked = useDockedTurn(threadId, turnId);
  const [showOriginal, setShowOriginal] = useState(lateArrival);
  const [toggled, setToggled] = useState(false);
  const brief = isBriefDocument(item.document);
  const deferredLate = brief && lateArrival && !toggled && showOriginal;

  useEffect(() => {
    if (!threadId || !turnId || !brief) return;
    setDeferredLateBrief(threadId, turnId, deferredLate);
    return () => setDeferredLateBrief(threadId, turnId, false);
  }, [threadId, turnId, brief, deferredLate]);

  useLayoutEffect(() => {
    // Briefs sit above the original response so "Show agent response" reveals
    // the original message directly beneath the brief. Deferred late-arrivals
    // keep the "Turn brief ready" bar below the original message until clicked.
    if (brief && !deferredLate) {
      if (anchor.nextElementSibling !== host && host.parentNode) {
        host.parentNode.insertBefore(anchor, host);
      }
    } else if (host.nextElementSibling !== anchor && host.parentNode) {
      host.after(anchor);
    }
    if (!showOriginal) {
      hideHost(host);
      return () => restoreHost(host);
    }
    restoreHost(host, brief && !deferredLate);
    return () => restoreHost(host);
  }, [anchor, brief, deferredLate, host, showOriginal]);

  const scopedPrs = usePullRequestSelector(
    (state) => linkedPullRequests(state, threadId).map(toPullRequestReference),
    threadId ?? "",
  );
  const globalPrs = usePullRequestSelector((state) =>
    state.items.map(toPullRequestReference),
  );
  const prLookup = useMemo<PullRequestLookupScope | undefined>(
    () =>
      scopedPrs.length > 0 || globalPrs.length > 0
        ? { scoped: scopedPrs, global: globalPrs }
        : undefined,
    [scopedPrs, globalPrs],
  );
  const workspace = useThreadWorkspace(threadId);
  const files = workspace?.files ?? null;
  const environmentId = files?.environmentId ?? null;
  const prDisplay = useMemo<PullRequestDisplayOptions>(() => {
    const primaryRepository = resolvePrimaryPullRequestRepository(scopedPrs, [
      files?.root,
    ]);
    const ambiguousShortRepos = ambiguousShortRepositories(
      scopedPrs.length > 0 ? scopedPrs : globalPrs,
    );
    return { primaryRepository, ambiguousShortRepos };
  }, [scopedPrs, globalPrs, files?.root]);
  const openCommit = useMemo<CommitOpener | null>(
    () =>
      environmentId
        ? (sha) => openThreadCommitTab(threadId, sha, environmentId, panel)
        : null,
    [threadId, environmentId, panel],
  );
  const interactions = useMemo<DocumentInteractions>(
    () => ({
      thread: drawThread,
      sha: drawSha,
      pr: (props: DocumentPullRequestProps) => (
        <BriefPullRequestChip
          {...props}
          threadId={threadId}
          displayOptions={prDisplay}
        />
      ),
      prLookup,
      file: ({ file, label, line, endLine, chip }: DocumentFileLinkProps) => {
        const resolved = evidenceFilePath(file, files?.root ?? null);
        const target = resolved ? fileTarget(resolved, files) : null;
        const location = line
          ? {
              kind: "range" as const,
              startLine: line,
              endLine: endLine ?? line,
            }
          : null;
        const content = chip ? <FileChipLabel label={label} /> : label;
        if (target) {
          return (
            <FileLink
              target={target}
              location={location}
              title={file}
              className={chip ? CHIP_CLASS : INLINE_LINK_CLASS}
              onClick={(event) => {
                if (!isPlainPrimaryClick(event)) return;
                if (openThreadFilePreview(threadId, { target, location })) {
                  event.preventDefault();
                }
              }}
            >
              {content}
            </FileLink>
          );
        }
        return (
          <span
            title={file}
            className={chip ? CHIP_CLASS : "font-mono text-[12px]"}
          >
            {content}
          </span>
        );
      },
      url: ({ url, label, chip }: DocumentUrlLinkProps) => (
        <UrlLink
          href={url}
          className={chip ? CHIP_CLASS : INLINE_LINK_CLASS}
          onClick={(event) => {
            if (!isPlainPrimaryClick(event)) return;
            if (openThreadUrl(threadId, url)) {
              event.preventDefault();
            }
          }}
        >
          {chip ? <UrlChipLabel label={label} /> : label}
        </UrlLink>
      ),
      copyCode: (code: string) => <CodeCopyButton code={code} />,
      imageSrc: (file: string) => briefImageUrl(item.messageId, file),
    }),
    [files, item.messageId, prDisplay, prLookup, threadId],
  );
  const plan = usePlanControls(item);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1_500);
    return () => clearTimeout(timer);
  }, [copied]);
  if (deferredLate || (!brief && showOriginal)) {
    return (
      <div
        data-bb-plugin-root=""
        data-bb-plugin={scope["data-bb-plugin"]}
        data-ws-post-turn=""
        data-ws-original-bar=""
        className="mt-2 mb-1 flex items-center gap-2 px-2 text-[12px] leading-[18px] text-muted-foreground"
      >
        <span>
          {lateArrival && !toggled
            ? "Turn brief ready"
            : "Showing original response"}
        </span>
        <button
          type="button"
          onClick={() => {
            setToggled(true);
            setShowOriginal(false);
          }}
          className="cursor-pointer rounded px-1.5 py-0.5 font-medium text-foreground hover:bg-state-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          Show brief
        </button>
      </div>
    );
  }
  return (
    <div
      data-bb-plugin-root=""
      data-bb-plugin={scope["data-bb-plugin"]}
      data-ws-post-turn=""
      // Briefs and plans align with BB's prose column (`px-2`).
      className={
        isPlanDocument(item.document) || brief ? "mt-2 mb-2 px-2" : "mt-1 mb-2"
      }
    >
      <CommitOpenerContext.Provider value={openCommit}>
        <DocumentInteractionsContext.Provider value={interactions}>
          <DocumentView
            document={item.document}
            workstream={workstream}
            plan={isPlanDocument(item.document) ? plan : undefined}
            showVerdict={docked === false}
            original={
              brief
                ? undefined
                : {
                    label: "Original",
                    onClick: () => {
                      setToggled(true);
                      setShowOriginal(true);
                    },
                  }
            }
            copy={{
              label: copied ? "Copied" : "Copy",
              icon: (
                <Icon name="Copy" aria-hidden className="size-3.5 shrink-0" />
              ),
              onClick: () => {
                // A refused clipboard leaves the label as it was.
                void navigator.clipboard
                  ?.writeText(documentText(item.document))
                  .then(
                    () => setCopied(true),
                    () => {},
                  );
              },
            }}
          />
        </DocumentInteractionsContext.Provider>
      </CommitOpenerContext.Provider>
      {brief ? (
        <div className="mt-1.5 flex items-center">
          <button
            type="button"
            data-ws-toggle-original=""
            aria-expanded={showOriginal}
            onClick={() => {
              setToggled(true);
              setShowOriginal((v) => !v);
            }}
            className="inline-flex cursor-pointer items-center gap-1 rounded px-1 py-0.5 text-[12px] leading-[18px] text-muted-foreground transition-colors hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            <Icon
              name={showOriginal ? "ChevronDown" : "ChevronRight"}
              aria-hidden
              className="size-3.5 shrink-0 opacity-75"
            />
            {showOriginal ? "Hide agent response" : "Show agent response"}
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** A thread's stored documents by message id; empty while the experiment is off. */
type Lists = Map<string, Promise<Map<string, Item>>>;

export function PostTurnDocuments() {
  const rpc = useRpc<RpcContract>();
  const [targets, setTargets] = useState<Target[]>([]);
  /** Set by the effect: drop a thread's cached list (null: every thread) and redraw. */
  const invalidate = useRef<(threadId: string | null) => void>(() => {});
  useRealtime("presentations", (payload: unknown) => {
    const threadId = (payload as { threadId?: unknown } | null)?.threadId;
    if (typeof threadId === "string") invalidate.current(threadId);
  });
  const all = useCallback(() => invalidate.current(null), []);
  useRealtime("presentationPrefs", all);

  useEffect(() => {
    let active = true;
    let counter = 0;
    let scheduled = false;
    let full = true;
    let prune = false;
    const pending = new Set<HTMLElement>();
    const lists: Lists = new Map();
    const drawn = new Map<HTMLElement, Target>();
    /** When a row was first seen without a stored document, to avoid late mid-read swaps. */
    const seenWithoutDoc = new WeakMap<HTMLElement, number>();

    const load = (threadId: string) => {
      let list = lists.get(threadId);
      if (!list) {
        list = rpc
          .call("presentations", { threadId })
          .then(({ enabled, items }) => {
            const byId = new Map<string, Item>();
            const briefTurnIds = new Set<string>();
            if (!enabled) {
              setThreadBriefTurns(threadId, []);
              return byId;
            }
            for (const entry of items) {
              const valid = validateDocument(entry.document);
              if (valid.ok) {
                byId.set(entry.messageId, {
                  messageId: entry.messageId,
                  workstream: entry.workstream,
                  document: valid.document,
                  outcome: entry.outcome ?? null,
                });
                if (isBriefDocument(valid.document)) {
                  const parsed = parseAssistantRowId(entry.messageId);
                  if (parsed) briefTurnIds.add(parsed.turnId);
                }
              }
            }
            setThreadBriefTurns(threadId, briefTurnIds);
            return byId;
          });
        const settled = list;
        // A failed read is retried when a row of the thread next appears.
        settled.catch(() => {
          if (lists.get(threadId) === settled) lists.delete(threadId);
        });
        lists.set(threadId, settled);
      }
      return list;
    };
    const publish = () => setTargets([...drawn.values()]);
    const release = (row: HTMLElement) => {
      const target = drawn.get(row);
      if (target) {
        restoreHost(target.host);
        target.anchor.remove();
      }
      drawn.delete(row);
    };
    const current = (row: HTMLElement, target: Target) =>
      row.isConnected &&
      target.anchor.parentElement === row &&
      row.dataset.timelineRowId === target.item.messageId;

    const judge = async (row: HTMLElement): Promise<boolean> => {
      const id = row.dataset.timelineRowId ?? "";
      const ref = parseAssistantRowId(id);
      if (!ref || drawn.has(row)) return false;
      const host = row.querySelector<HTMLElement>("[data-message-column]");
      if (!host || host.closest(ROW) !== row) return false;
      const list = load(ref.threadId);
      let items: Map<string, Item>;
      try {
        items = await list;
      } catch {
        return false;
      }
      // A list replaced while it loaded (a change, or the setting turned off)
      // is stale; the full scan that replaced it judges the row again.
      if (lists.get(ref.threadId) !== list) return false;
      const item = items.get(id);
      if (!item) {
        if (!seenWithoutDoc.has(row)) seenWithoutDoc.set(row, Date.now());
        return false;
      }
      if (!active || !row.isConnected || drawn.has(row)) return false;
      if (row.dataset.timelineRowId !== id) return false;
      const firstMissedAt = seenWithoutDoc.get(row);
      const lateArrival =
        firstMissedAt !== undefined &&
        Date.now() - firstMissedAt > LATE_ARRIVAL_MS;
      seenWithoutDoc.delete(row);
      // A stale anchor from an earlier lifetime is replaced, never doubled.
      for (const stale of row.querySelectorAll(`:scope > [${ANCHOR}]`))
        stale.remove();
      const anchor = document.createElement("div");
      anchor.setAttribute(ANCHOR, "");
      row.append(anchor);
      drawn.set(row, {
        key: `${id}#${++counter}`,
        row,
        host,
        anchor,
        item,
        lateArrival,
      });
      return true;
    };

    const scan = async () => {
      scheduled = false;
      if (!active) return;
      let changed = false;
      if (prune || full) {
        prune = false;
        for (const [row, target] of [...drawn])
          if (!current(row, target)) {
            release(row);
            changed = true;
          }
      }
      const rows = full
        ? [...document.querySelectorAll<HTMLElement>(ROW)]
        : [...pending];
      full = false;
      pending.clear();
      const results = await Promise.all(rows.map(judge));
      if (!active) return;
      if (changed || results.some(Boolean)) publish();
    };
    const schedule = () => {
      if (scheduled) return;
      scheduled = true;
      queueMicrotask(() => void scan());
    };
    const candidate = (row: HTMLElement | null | undefined) => {
      if (row && parseAssistantRowId(row.dataset.timelineRowId ?? ""))
        pending.add(row);
    };
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        candidate(mutationTargetElement(record)?.closest<HTMLElement>(ROW));
        for (const node of record.addedNodes) {
          if (!(node instanceof HTMLElement)) continue;
          if (node.matches(ROW)) candidate(node);
          else if (node.firstElementChild)
            for (const row of node.querySelectorAll<HTMLElement>(ROW))
              candidate(row);
        }
        if (record.removedNodes.length && drawn.size) prune = true;
      }
      if (pending.size || prune) schedule();
    });
    observer.observe(document.body, { subtree: true, childList: true });
    invalidate.current = (threadId) => {
      if (threadId === null) {
        lists.clear();
        clearAllBriefTurns();
      } else {
        lists.delete(threadId);
      }
      let changed = false;
      for (const [row, target] of [...drawn])
        if (
          threadId === null ||
          target.item.messageId.startsWith(`${threadId}:`)
        ) {
          release(row);
          changed = true;
        }
      if (changed) publish();
      full = true;
      schedule();
    };
    schedule();
    return () => {
      active = false;
      observer.disconnect();
      invalidate.current = () => {};
      for (const row of [...drawn.keys()]) release(row);
    };
  }, [rpc]);

  return targets.map((target) =>
    createPortal(
      <Boundary key={target.key} onError={() => restoreHost(target.host)}>
        <DocumentPanel
          item={target.item}
          host={target.host}
          anchor={target.anchor}
          lateArrival={target.lateArrival}
        />
      </Boundary>,
      target.anchor,
      target.key,
    ),
  );
}
