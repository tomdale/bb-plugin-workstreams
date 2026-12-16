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
import { Stack } from "../layout/index.ts";
import { DisclosureChevron } from "../Disclosure.tsx";
import {
  UrlLink,
  experimental_FileLink as FileLink,
  experimental_Icon as Icon,
  experimental_useAppPanel,
  experimental_useConversationOutline,
  useRealtime,
  useRealtimeConnectionState,
  useRpc,
} from "@get-bb/plugin-sdk/app";
import { usePortalScopeProps } from "@/lib/portal-scope";
import type { RpcContract } from "../../server/contract.ts";
import { notifyThreadSubmitted } from "../upNext/advanceOnSend.ts";
import {
  enhancedResponseImageUrl,
  documentText,
  isEnhancedResponseDocument,
  isPlanDocument,
  validateDocument,
  type EnhancedDocument,
} from "../../domain/postTurn/document.ts";
import { documentSpeechText } from "../../domain/postTurn/speechText.ts";
import {
  createEnhancedResponseMotion,
  type EnhancedResponseMotion,
} from "./enhancedResponseMotion.ts";
import { useEnhancedResponseOverhang } from "./enhancedResponseOverhang.ts";
import { useCollapsibleScrollAnchor } from "../collapsibleScrollAnchor.ts";
import {
  clearAllEnhancedResponseTurns,
  setThreadEnhancedResponseTurns,
} from "./activeEnhancedResponses.ts";
import {
  clearAllPresentationStatuses,
  registerInlineFormHost,
  registerPresentationRefresher,
  setThreadPresentationStatus,
  useIsStandaloneFormFocused,
} from "./enhancedResponseFormState.ts";
import { EnhancedResponseInlineForm } from "./EnhancedResponseInlineForm.tsx";
import { workstreamColorStyle } from "../../domain/workstreamColor.ts";
import { usePendingQuestion } from "../question/pending.ts";
import { usePrReviewSession } from "../prReview/store.ts";
import { useSidebarThread } from "../useStableSidebarThreads.ts";
import {
  parseAssistantRowId,
  type DocumentWorkstream,
  type PlanOutcome,
  type PresentationIssue,
} from "../../domain/postTurn/message.ts";
import { useDebugUi } from "../debug/debug.ts";
import { MissingEnhancedResponseDebugBar } from "./MissingEnhancedResponseDebugBar.tsx";
import {
  ambiguousShortRepositories,
  formatPullRequestRef,
  mergePullRequestReferences,
  pullRequestDisplayParts,
  resolvePrimaryPullRequestRepository,
  type PullRequestDisplayOptions,
  type PullRequestLookupScope,
  type PullRequestReference,
} from "../../domain/pullRequestMentions.ts";
import { extractDocumentPullRequests } from "../../domain/postTurn/documentPullRequests.ts";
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
import { CommitScopeProvider, Sha, type CommitOpener } from "../recap/Sha.tsx";
import { PULL_REQUEST_ICON } from "../workstream-icon.ts";
import {
  draftThreadComposerReply,
  openThreadCommitTab,
  openThreadFilePreview,
  openThreadUrl,
} from "../commit/panel.ts";
import { useGoalContext } from "../goalContext.ts";
import {
  createEnhancedResponseScrollCoordinator,
  findThreadScroller,
  type EnhancedResponseScrollCoordinator,
} from "./enhancedResponseScroll.ts";
import { useThreadWorkspace } from "./workspace.ts";
import { useDockedTurn } from "./useDockedTurn.ts";
import { extractEnhancedResponseCommitPlacement } from "../../domain/postTurn/fileDiffs.ts";
import { EnhancedResponseCommitDisclosures } from "./EnhancedResponseCommitDisclosures.tsx";
import {
  EnhancedResponseRowDiffScope,
  useEnhancedResponseFileDiffs,
} from "./EnhancedResponseFileDiffs.tsx";
import {
  DocumentInteractionsContext,
  DocumentView,
  FileChipLabel,
  INLINE_LINK_CLASS,
  ReadAloudIcon,
  UrlChipLabel,
  type DocumentFileLinkProps,
  type DocumentInteractions,
  type DocumentPullRequestProps,
  type DocumentReadAloud,
  type DocumentRowDiffScopeProps,
  type DocumentShaProps,
  type DocumentUrlLinkProps,
  type PlanControls,
} from "./DocumentView.tsx";
import { useReadAloud } from "./readAloudBridge.ts";

const ROW = "[data-timeline-row-id]";
const ANCHOR = "data-ws-post-turn-anchor";
const DEBUG_ANCHOR = "data-ws-post-turn-debug-anchor";

function isOwnAnchorNode(node: Node): boolean {
  return (
    node instanceof HTMLElement &&
    (node.hasAttribute(ANCHOR) || node.hasAttribute(DEBUG_ANCHOR))
  );
}

function rowScope(row: HTMLElement): HTMLElement | null {
  return (
    row.closest<HTMLElement>('[data-timeline-row-list="top-level"]') ??
    row.parentElement
  );
}
/**
 * Bounded backoff for retrying failed `presentations` RPC reads (for example
 * while the plugin server is reloading and temporarily returns 503 or aborts
 * in-flight requests). Realtime reconnect also resets and retries immediately.
 */
const LOAD_RETRY_DELAYS_MS = [400, 800, 1_600, 3_200, 5_000] as const;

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

function isLastTopLevelTimelineRow(row: HTMLElement): boolean {
  if (
    row.nextElementSibling?.matches(
      "[data-timeline-row-id], [data-timeline-window-spacer]",
    )
  )
    return false;
  const list = row.closest<HTMLElement>('[data-timeline-row-list="top-level"]');
  if (list) {
    const rows = [
      ...list.querySelectorAll<HTMLElement>(
        ":scope > [data-timeline-row-id], :scope > [data-timeline-items] > [data-timeline-row-id]",
      ),
    ];
    return rows.at(-1) === row;
  }
  const container = row.parentElement;
  if (!container) return true;
  const siblings = [...container.children].filter(
    (child): child is HTMLElement =>
      child instanceof HTMLElement &&
      child.hasAttribute("data-timeline-row-id"),
  );
  return siblings.length === 0 || siblings.at(-1) === row;
}

function findAbsorbedRows(
  row: HTMLElement,
  absorbedIds: readonly string[] | undefined,
): HTMLElement[] {
  if (!absorbedIds?.length) return [];
  const scope =
    row.closest<HTMLElement>('[data-timeline-row-list="top-level"]') ??
    row.parentElement;
  if (!scope) return [];
  const wanted = new Set(absorbedIds);
  const found: HTMLElement[] = [];
  for (const candidate of scope.querySelectorAll<HTMLElement>(ROW)) {
    const id = candidate.dataset.timelineRowId;
    if (id && wanted.has(id) && candidate !== row) found.push(candidate);
  }
  return found;
}

type Item = {
  latestDocument: boolean;
  latestEnhancedResponse: boolean;
  messageId: string;
  workstream: DocumentWorkstream | null;
  document: EnhancedDocument;
  outcome: PlanOutcome | null;
  createdAt?: number;
  absorbedMessageIds?: readonly string[];
};

type Target = {
  scope: HTMLElement | null;
  scroller: HTMLElement | null;
  lastMountedRow: boolean;
  key: string;
  row: HTMLElement;
  host: HTMLElement;
  anchor: HTMLElement;
  item: Item;
  threadPrs: readonly PullRequestReference[];
  motion: EnhancedResponseMotion;
};

type DebugTarget = {
  key: string;
  row: HTMLElement;
  anchor: HTMLElement;
  threadId: string;
  turnId: string;
  messageId: string;
  issue: PresentationIssue | null;
  isPending: boolean;
  isChecking: boolean;
  isLatestRow: boolean;
};

type ThreadPresentations = {
  epoch: number;
  newEnhancedResponses: Set<string>;
  enhancedResponseTurnIds: Set<string>;
  enabled: boolean;
  eligible: boolean;
  items: Map<string, Item>;
  threadPrs: readonly PullRequestReference[];
  docTurns: ReadonlySet<string>;
  issues: Map<string, PresentationIssue>;
  pendingTurns: ReadonlySet<string>;
  checking: boolean;
};

type DebugLayout = {
  lastTurnRow: WeakMap<HTMLElement, Map<string, HTMLElement>>;
  lastThreadRow: WeakMap<HTMLElement, Map<string, HTMLElement>>;
};

function computeDebugLayout(): DebugLayout {
  const lastTurnRow = new WeakMap<HTMLElement, Map<string, HTMLElement>>();
  const lastThreadRow = new WeakMap<HTMLElement, Map<string, HTMLElement>>();
  for (const row of document.querySelectorAll<HTMLElement>(ROW)) {
    const ref = parseAssistantRowId(row.dataset.timelineRowId ?? "");
    if (!ref) continue;
    const scope = rowScope(row);
    if (!scope) continue;
    let turns = lastTurnRow.get(scope);
    if (!turns) {
      turns = new Map();
      lastTurnRow.set(scope, turns);
    }
    turns.set(`${ref.threadId}:${ref.turnId}`, row);
    let threads = lastThreadRow.get(scope);
    if (!threads) {
      threads = new Map();
      lastThreadRow.set(scope, threads);
    }
    threads.set(ref.threadId, row);
  }
  return { lastTurnRow, lastThreadRow };
}

function sameIssue(
  a: PresentationIssue | null,
  b: PresentationIssue | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.messageId === b.messageId &&
    a.turnId === b.turnId &&
    a.kind === b.kind &&
    a.reason === b.reason &&
    (a.traceId ?? null) === (b.traceId ?? null) &&
    a.updatedAt === b.updatedAt
  );
}

function sameDebugTarget(
  a: DebugTarget,
  b: Pick<
    DebugTarget,
    "messageId" | "issue" | "isPending" | "isChecking" | "isLatestRow"
  >,
): boolean {
  return (
    a.messageId === b.messageId &&
    a.isPending === b.isPending &&
    a.isChecking === b.isChecking &&
    a.isLatestRow === b.isLatestRow &&
    sameIssue(a.issue, b.issue)
  );
}

class Boundary extends Component<
  { children: ReactNode; onError?: () => void },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch(error: Error) {
    console.warn(
      "[workstreams] Post-turn document failed to render; restoring original response.",
      error,
    );
    this.props.onError?.();
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

const drawThread = (threadId: string, hash?: string) => (
  <ThreadChip threadId={threadId} hash={hash} fallback={threadId} inline />
);

const drawSha = (props: DocumentShaProps) => <Sha {...props} />;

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

const EnhancedResponsePullRequestChip = memo(
  function EnhancedResponsePullRequestChip({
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
      ? `Pull request ${canonicalRef}: ${title}${cue ? `, ${cue}` : ""}`
      : `Pull request ${canonicalRef}${label ? `: ${label}` : ""}`;
    const content = (
      <>
        <span className="ws-enhanced-pr-icon" aria-hidden="true">
          <Icon
            name={PULL_REQUEST_ICON[shape]}
            aria-hidden
            className="size-[0.95em]"
          />
        </span>
        <span className="min-w-0 truncate">
          {display.prefix ? (
            <span className="ws-enhanced-pr-repo">{display.prefix}</span>
          ) : null}
          <span className="ws-enhanced-pr-num">{display.number}</span>
        </span>
        {label ? <span className="ws-enhanced-pr-label">{label}</span> : null}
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
                  className="ws-enhanced-pr-chip ws-pr-toned"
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
                  className="ws-enhanced-pr-chip ws-pr-toned"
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
            className="ws-enhanced-pr-chip ws-pr-toned"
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
            className="ws-enhanced-pr-chip ws-pr-toned"
          >
            {content}
          </span>
        )}
      </Hint>
    );
  },
);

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
            if (threadId)
              notifyThreadSubmitted(threadId, { preserveComposerDraft: true });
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
  threadPrs,
  row,
  host,
  anchor,
  motion,
  isLatestRow,
  onFreshInlineEnhancedResponse,
}: {
  item: Item;
  threadPrs: readonly PullRequestReference[];
  row: HTMLElement;
  host: HTMLElement;
  anchor: HTMLElement;
  motion: EnhancedResponseMotion;
  isLatestRow: boolean;
  onFreshInlineEnhancedResponse?: (row: HTMLElement, threadId: string) => void;
}) {
  const scope = usePortalScopeProps();
  const panel = experimental_useAppPanel();
  const ref = parseAssistantRowId(item.messageId);
  const threadId = ref?.threadId ?? null;
  const turnId = ref?.turnId ?? null;
  const goalContext = useGoalContext(threadId);
  const workstream = goalContext?.workstream ?? item.workstream;
  const docked = useDockedTurn(threadId, turnId);
  const enhanced = isEnhancedResponseDocument(item.document);
  const thread = useSidebarThread(threadId);
  const isRunning = thread?.status === "active";
  const pending = usePendingQuestion(threadId);
  const prReview = usePrReviewSession(threadId);
  const activeFormId = pending?.id ?? prReview?.session ?? null;
  const standaloneFocused = useIsStandaloneFormFocused(activeFormId, row);
  const matchesPending = Boolean(
    enhanced &&
    !isRunning &&
    pending !== null &&
    !pending.hidden &&
    !standaloneFocused &&
    (pending.turnId === turnId || (pending.turnId === null && isLatestRow)),
  );
  const matchesStreamingReview = Boolean(
    enhanced &&
    !isRunning &&
    pending === null &&
    prReview !== null &&
    !prReview.hidden &&
    !standaloneFocused &&
    isLatestRow,
  );
  const hasInlineForm = matchesPending || matchesStreamingReview;
  const [showOriginal, setShowOriginal] = useState(false);

  useLayoutEffect(() => {
    if (threadId && activeFormId && hasInlineForm)
      return registerInlineFormHost(threadId, activeFormId, row);
  }, [threadId, activeFormId, hasInlineForm, row]);

  // When an enhanced response hosting an inline form arrives while the user is waiting
  // at the bottom of the thread, align the viewport to the top of the enhanced response so
  // the headline and body stay in view above the form.
  const alignedFormIdRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!hasInlineForm || !threadId || !enhanced) return;
    if (alignedFormIdRef.current === activeFormId) return;
    alignedFormIdRef.current = activeFormId;
    if (!anchor.dataset.wsSwap) onFreshInlineEnhancedResponse?.(row, threadId);
  }, [
    activeFormId,
    anchor,
    enhanced,
    hasInlineForm,
    onFreshInlineEnhancedResponse,
    row,
    threadId,
  ]);

  const expanded = useRef(false);
  const disclose = (open: boolean) => {
    expanded.current = open;
    setShowOriginal(open);
    motion.disclose(open, enhanced);
  };

  useLayoutEffect(() => {
    // Enhanced responses sit above the original response so "Show agent response" reveals
    // the original message directly beneath it.
    if (enhanced) {
      if (anchor.nextElementSibling !== host && host.parentNode) {
        host.parentNode.insertBefore(anchor, host);
      }
    } else if (host.nextElementSibling !== anchor && host.parentNode) {
      host.after(anchor);
    }
    motion.mount(expanded.current, enhanced);
    return motion.dispose;
  }, [anchor, enhanced, host, motion]);

  const scopedPrs = usePullRequestSelector(
    (state) => linkedPullRequests(state, threadId).map(toPullRequestReference),
    threadId ?? "",
  );
  const globalPrs = usePullRequestSelector((state) =>
    state.items.map(toPullRequestReference),
  );
  const effectiveScopedPrs = useMemo(
    () => mergePullRequestReferences(scopedPrs, threadPrs),
    [scopedPrs, threadPrs],
  );
  const prLookup = useMemo<PullRequestLookupScope | undefined>(
    () =>
      effectiveScopedPrs.length > 0 || globalPrs.length > 0
        ? { scoped: effectiveScopedPrs, global: globalPrs }
        : undefined,
    [effectiveScopedPrs, globalPrs],
  );
  const workspace = useThreadWorkspace(threadId);
  const files = workspace?.files ?? null;
  const environmentId = files?.environmentId ?? null;
  const prDisplay = useMemo<PullRequestDisplayOptions>(() => {
    const primaryRepository = resolvePrimaryPullRequestRepository(scopedPrs, [
      files?.root,
    ]);
    const ambiguousShortRepos = ambiguousShortRepositories(
      effectiveScopedPrs.length > 0 ? effectiveScopedPrs : globalPrs,
    );
    return { primaryRepository, ambiguousShortRepos };
  }, [scopedPrs, effectiveScopedPrs, globalPrs, files?.root]);
  const openCommit = useMemo<CommitOpener | null>(
    () =>
      environmentId
        ? (sha) => openThreadCommitTab(threadId, sha, environmentId, panel)
        : null,
    [threadId, environmentId, panel],
  );
  const resolveFileDiff = useEnhancedResponseFileDiffs({
    document: item.document,
    environmentId,
    workspaceRoot: files?.root ?? null,
    isLatestEnhancedResponse: item.latestEnhancedResponse,
  });
  const commitPlacement = useMemo(
    () => extractEnhancedResponseCommitPlacement(item.document),
    [item.document],
  );
  const canHydrateCommits =
    commitPlacement.all.length > 0 &&
    (Boolean(environmentId) ||
      commitPlacement.all.some((commit) => Boolean(commit.url)));
  const interactions = useMemo<DocumentInteractions>(
    () => ({
      thread: drawThread,
      sha: drawSha,
      pr: (props: DocumentPullRequestProps) => (
        <EnhancedResponsePullRequestChip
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
          <Hint label={file}>
            <span className={chip ? CHIP_CLASS : "font-mono text-[12px]"}>
              {content}
            </span>
          </Hint>
        );
      },
      wrapRowDiff:
        resolveFileDiff && environmentId && threadId
          ? (props: DocumentRowDiffScopeProps) => (
              <EnhancedResponseRowDiffScope
                files={props.files}
                commitShas={props.commitShas}
                resolve={resolveFileDiff}
                environmentId={environmentId}
                threadId={threadId}
                openCommit={openCommit}
              >
                {props.children}
              </EnhancedResponseRowDiffScope>
            )
          : undefined,
      commitDisclosure: canHydrateCommits
        ? (placementKey: string | "trailing") => {
            const commits =
              placementKey === "trailing"
                ? commitPlacement.trailing
                : commitPlacement.byItem.get(placementKey);
            if (!commits || commits.length === 0) return null;
            return (
              <EnhancedResponseCommitDisclosures
                commits={commits}
                environmentId={environmentId}
                threadId={threadId}
                openCommit={openCommit}
                openUrl={(url) => openThreadUrl(threadId, url)}
              />
            );
          }
        : undefined,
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
      imageSrc: (file: string) =>
        enhancedResponseImageUrl(item.messageId, file),
      draftReply: threadId
        ? (nextDraft: string, previousDraft: string | null) =>
            draftThreadComposerReply(threadId, nextDraft, previousDraft)
        : undefined,
    }),
    [
      canHydrateCommits,
      commitPlacement,
      environmentId,
      files,
      item.messageId,
      openCommit,
      prDisplay,
      prLookup,
      resolveFileDiff,
      threadId,
    ],
  );
  const plan = usePlanControls(item);
  const readAloud = useReadAloud(item.messageId);
  const speechText = useMemo(
    () => (readAloud.available ? documentSpeechText(item.document) : ""),
    [readAloud.available, item.document],
  );
  const readAloudControl: DocumentReadAloud | undefined =
    readAloud.available && threadId && speechText.length > 0
      ? {
          active: readAloud.status !== null,
          onClick: () => readAloud.toggle(threadId, speechText),
        }
      : undefined;
  const [copied, setCopied] = useState(false);
  const enhancedResponseHostRef = useRef<HTMLDivElement>(null);
  useEnhancedResponseOverhang(enhancedResponseHostRef, enhanced);
  useCollapsibleScrollAnchor(enhancedResponseHostRef);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1_500);
    return () => clearTimeout(timer);
  }, [copied]);
  if (!enhanced && showOriginal) {
    return (
      <div
        data-bb-plugin-root=""
        data-bb-plugin={scope["data-bb-plugin"]}
        data-ws-post-turn=""
        data-ws-original-bar=""
        className="mt-2 mb-1 flex items-center gap-2 px-2 text-[12px] leading-[18px] text-muted-foreground"
      >
        <span>Showing original response</span>
        <button
          type="button"
          onClick={() => disclose(false)}
          className="cursor-pointer rounded px-1.5 py-0.5 font-medium text-foreground hover:bg-state-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          {isPlanDocument(item.document) ? "Show plan" : "Show document"}
        </button>
      </div>
    );
  }
  return (
    <>
      <div
        ref={enhancedResponseHostRef}
        data-bb-plugin-root=""
        data-bb-plugin={scope["data-bb-plugin"]}
        data-ws-post-turn=""
        data-ws-historical-response={enhanced && !isLatestRow ? "" : undefined}
        data-ws-has-enhanced-response={enhanced ? "" : undefined}
        // Enhanced responses and plans align with BB's prose column (`px-2`).
        className={
          enhanced || isPlanDocument(item.document)
            ? "mt-4 mb-2 px-2"
            : "mt-1 mb-2"
        }
      >
        <Stack gap="block">
          <Stack
            gap="module"
            style={
              (enhanced || isPlanDocument(item.document)) && workstream?.color
                ? (workstreamColorStyle(
                    workstream.color,
                  ) as React.CSSProperties)
                : undefined
            }
          >
            <CommitScopeProvider
              environmentId={environmentId}
              openCommit={openCommit}
              openUrl={(url) => openThreadUrl(threadId, url)}
            >
              <DocumentInteractionsContext.Provider value={interactions}>
                <DocumentView
                  document={item.document}
                  workstream={workstream}
                  plan={isPlanDocument(item.document) ? plan : undefined}
                  showVerdict={docked === false}
                  createdAt={item.createdAt}
                  readAloud={enhanced ? undefined : readAloudControl}
                  original={
                    enhanced
                      ? undefined
                      : {
                          label: "Original",
                          onClick: () => disclose(true),
                        }
                  }
                  copy={{
                    label: copied ? "Copied" : "Copy",
                    icon: (
                      <Icon
                        name="Copy"
                        aria-hidden
                        className="size-3.5 shrink-0"
                      />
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
            </CommitScopeProvider>
            {hasInlineForm && threadId ? (
              <EnhancedResponseInlineForm
                threadId={threadId}
                pending={matchesPending ? pending : null}
                prReviewSession={matchesStreamingReview ? prReview : null}
                workstream={workstream}
                variant="enhanced"
              />
            ) : null}
          </Stack>
          {enhanced ? (
            <div
              className={
                hasInlineForm
                  ? "ws-enhanced-toggle-row flex items-center gap-3 pt-1"
                  : "ws-enhanced-toggle-row flex items-center gap-3"
              }
            >
              <button
                type="button"
                data-ws-toggle-original=""
                aria-expanded={showOriginal}
                onClick={() => disclose(!expanded.current)}
                className="-ml-1 inline-flex cursor-pointer items-center gap-1.5 rounded px-1 py-0.5 text-[12px] leading-[18px] text-muted-foreground transition-colors hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                <DisclosureChevron
                  open={showOriginal}
                  className="text-current"
                />
                {showOriginal ? "Hide agent response" : "Show agent response"}
              </button>
              {readAloudControl ? (
                <button
                  type="button"
                  data-ws-read-aloud=""
                  aria-pressed={readAloudControl.active}
                  onClick={readAloudControl.onClick}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded px-1 py-0.5 text-[12px] leading-[18px] transition-colors hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring ${
                    readAloudControl.active
                      ? "text-foreground"
                      : "text-muted-foreground"
                  }`}
                >
                  <ReadAloudIcon
                    active={readAloudControl.active}
                    className="size-3 shrink-0"
                  />
                  {readAloudControl.active ? "Stop reading" : "Read aloud"}
                </button>
              ) : null}
            </div>
          ) : null}
        </Stack>
      </div>
      <div data-tts-player-host="" />
    </>
  );
}

/** A thread's stored documents and presentation state; empty while the experiment is off. */
type Lists = Map<string, Promise<ThreadPresentations>>;

function sameItem(a: Item, b: Item): boolean {
  return (
    a.messageId === b.messageId &&
    a.latestEnhancedResponse === b.latestEnhancedResponse &&
    a.latestDocument === b.latestDocument &&
    a.createdAt === b.createdAt &&
    JSON.stringify(a.workstream) === JSON.stringify(b.workstream) &&
    JSON.stringify(a.outcome) === JSON.stringify(b.outcome) &&
    JSON.stringify(a.absorbedMessageIds ?? null) ===
      JSON.stringify(b.absorbedMessageIds ?? null) &&
    JSON.stringify(a.document) === JSON.stringify(b.document)
  );
}

function samePullRequestRefs(
  a: readonly PullRequestReference[],
  b: readonly PullRequestReference[],
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i]!.url !== b[i]!.url) return false;
  }
  return true;
}

type ThreadDocumentProps = {
  threadId: string;
  targets: readonly Target[];
  onFreshInlineEnhancedResponse: (row: HTMLElement, threadId: string) => void;
};

function ThreadDocumentsWithOutline(props: ThreadDocumentProps) {
  const assistant = experimental_useConversationOutline(
    props.threadId,
    "assistant",
  ).items.at(-1);
  const user = experimental_useConversationOutline(
    props.threadId,
    "user",
  ).items.at(-1);
  const latestMessage =
    assistant && user && user.messageSeq > assistant.messageSeq
      ? user
      : assistant;
  return <ThreadDocuments {...props} latestMessageId={latestMessage?.id} />;
}

function ThreadDocuments({
  targets,
  onFreshInlineEnhancedResponse,
  latestMessageId,
}: ThreadDocumentProps & { latestMessageId?: string | undefined }) {
  return targets.map((target) => {
    const isLatestRow =
      target.lastMountedRow &&
      target.item.latestDocument &&
      (latestMessageId === undefined ||
        latestMessageId === target.item.messageId);
    return createPortal(
      <Boundary key={target.key} onError={target.motion.dispose}>
        <DocumentPanel
          item={target.item}
          row={target.row}
          host={target.host}
          anchor={target.anchor}
          motion={target.motion}
          threadPrs={target.threadPrs}
          isLatestRow={isLatestRow}
          onFreshInlineEnhancedResponse={onFreshInlineEnhancedResponse}
        />
      </Boundary>,
      target.anchor,
      target.key,
    );
  });
}

export function PostTurnDocuments() {
  const rpc = useRpc<RpcContract>();
  const debugUi = useDebugUi();
  const debugUiRef = useRef(debugUi);
  useEffect(() => {
    debugUiRef.current = debugUi;
  });
  const [targets, setTargets] = useState<Target[]>([]);
  const [debugTargets, setDebugTargets] = useState<DebugTarget[]>([]);
  const enhancedResponseScrollRef =
    useRef<EnhancedResponseScrollCoordinator | null>(null);
  const armGeneration = useRef<
    (target: DebugTarget) => (() => void) | undefined
  >(() => undefined);
  const loadedEnhancedResponseIdsRef = useRef<Map<string, Set<string>>>(
    new Map(),
  );
  const composingThreadsRef = useRef<Set<string>>(new Set());
  const alignFreshInlineEnhancedResponse = useCallback(
    (row: HTMLElement, threadId: string) => {
      enhancedResponseScrollRef.current?.alignFreshEnhancedResponse(
        row,
        threadId,
      );
    },
    [],
  );
  /** Set by the effect: drop a thread's cached list (null: every thread) and reconcile. */
  const invalidate = useRef<
    (
      threadId: string | null,
      options?: { clearEnhancedResponseTurns?: boolean; disabled?: boolean },
    ) => void
  >(() => {});
  const reconcileDebug = useRef<() => void>(() => {});
  const reconnected = useRef<() => void>(() => {});
  useRealtime("presentations", (payload: unknown) => {
    const threadId = (payload as { threadId?: unknown } | null)?.threadId;
    if (typeof threadId === "string") invalidate.current(threadId);
  });
  const all = useCallback(
    (payload: unknown) =>
      invalidate.current(null, {
        clearEnhancedResponseTurns: true,
        disabled:
          (payload as { prefs?: { enabled?: boolean } } | null)?.prefs
            ?.enabled === false,
      }),
    [],
  );
  useRealtime("presentationPrefs", all);
  useEffect(() => {
    reconcileDebug.current();
  }, [debugUi]);
  const connection = useRealtimeConnectionState();
  const previousConnection = useRef(connection);
  useEffect(() => {
    const was = previousConnection.current;
    previousConnection.current = connection;
    if (connection === "connected" && was !== "connected") {
      reconnected.current();
    }
  }, [connection]);

  useEffect(() => {
    let active = true;
    let counter = 0;
    let scheduled = false;
    let full = true;
    let prune = false;
    let reconcile: Set<string> | "all" | null = null;
    const pending = new Set<HTMLElement>();
    const lists: Lists = new Map();
    const drawn = new Map<HTMLElement, Target>();
    const debugDrawn = new Map<HTMLElement, DebugTarget>();
    const retryAttempts = new Map<string, number>();
    const retryTimers = new Map<string, ReturnType<typeof setTimeout>>();
    let epoch = 0;
    const snapshots = new Map<string, { epoch: number; ids: Set<string> }>();
    type Observation = { messageId: string; host: HTMLElement; epoch: number };
    const raw = new WeakMap<HTMLElement, Observation>();
    const manual = new WeakMap<HTMLElement, Observation>();
    armGeneration.current = (target) => {
      const snapshot = snapshots.get(target.threadId);
      const host = target.anchor.previousElementSibling;
      if (
        !snapshot ||
        !(host instanceof HTMLElement) ||
        !host.matches("[data-message-column]")
      )
        return;
      const intent = {
        messageId: target.messageId,
        host,
        epoch: snapshot.epoch,
      };
      manual.set(target.row, intent);
      return () => {
        if (manual.get(target.row) === intent) manual.delete(target.row);
      };
    };
    const loadedEnhancedResponseIds = new Map<string, Set<string>>();
    loadedEnhancedResponseIdsRef.current = loadedEnhancedResponseIds;
    const composingThreads = new Set<string>();
    composingThreadsRef.current = composingThreads;
    const enhancedResponseScroll = createEnhancedResponseScrollCoordinator();
    enhancedResponseScrollRef.current = enhancedResponseScroll;

    const clearRetry = (threadId: string | null) => {
      if (threadId === null) {
        for (const timer of retryTimers.values()) clearTimeout(timer);
        retryTimers.clear();
        retryAttempts.clear();
        return;
      }
      const existing = retryTimers.get(threadId);
      if (existing !== undefined) {
        clearTimeout(existing);
        retryTimers.delete(threadId);
      }
      retryAttempts.delete(threadId);
    };

    const markReconcile = (threadId: string | null) => {
      if (threadId === null) {
        reconcile = "all";
        return;
      }
      if (reconcile === "all") return;
      reconcile ??= new Set();
      reconcile.add(threadId);
    };

    const scheduleRetry = (threadId: string) => {
      if (!active || retryTimers.has(threadId)) return;
      const attempt = retryAttempts.get(threadId) ?? 0;
      if (attempt >= LOAD_RETRY_DELAYS_MS.length) {
        // Exhausted retries without loading enhanced responses; let RecapCard render its
        // full layout rather than waiting on one that did not arrive.
        setThreadEnhancedResponseTurns(threadId, []);
        setThreadPresentationStatus(threadId, {
          enabled: false,
          checking: false,
          pendingTurnIds: [],
          enhancedResponseTurnIds: [],
        });
        composingThreads.delete(threadId);
        loadedEnhancedResponseIds.set(threadId, new Set());
        enhancedResponseScroll.settleLoaded(
          loadedEnhancedResponseIds,
          composingThreads,
        );
        return;
      }
      retryAttempts.set(threadId, attempt + 1);
      const timer = setTimeout(() => {
        retryTimers.delete(threadId);
        if (!active) return;
        markReconcile(threadId);
        full = true;
        schedule();
      }, LOAD_RETRY_DELAYS_MS[attempt]!);
      retryTimers.set(threadId, timer);
    };

    const load = (threadId: string) => {
      let list = lists.get(threadId);
      if (!list) {
        let settled!: Promise<ThreadPresentations>;
        settled = rpc
          .call("presentations", { threadId })
          .then(
            ({ enabled, eligible, items, pendingTurns, checking, issues }) => {
              const byId = new Map<string, Item>();
              const docPrLists: PullRequestReference[][] = [];
              const docTurns = new Set<string>();
              const enhancedResponseTurnIds = new Set<string>();
              const enhancedResponseMessageIds = new Set<string>();
              const issueById = new Map<string, PresentationIssue>();
              const pendingSet = new Set<string>(
                enabled ? (pendingTurns ?? []) : [],
              );
              if (enabled) {
                for (const entry of items) {
                  const valid = validateDocument(entry.document);
                  if (valid.ok) {
                    byId.set(entry.messageId, {
                      latestDocument: false,
                      latestEnhancedResponse: false,
                      messageId: entry.messageId,
                      workstream: entry.workstream,
                      document: valid.document,
                      outcome: entry.outcome ?? null,
                      ...(typeof entry.createdAt === "number" &&
                      Number.isFinite(entry.createdAt) &&
                      entry.createdAt > 0
                        ? { createdAt: entry.createdAt }
                        : {}),
                      ...(entry.absorbedMessageIds?.length
                        ? { absorbedMessageIds: entry.absorbedMessageIds }
                        : {}),
                    });
                    const docPrs = extractDocumentPullRequests(valid.document);
                    if (docPrs.length > 0) docPrLists.push(docPrs);
                    const parsed = parseAssistantRowId(entry.messageId);
                    if (parsed) docTurns.add(parsed.turnId);
                    if (isEnhancedResponseDocument(valid.document)) {
                      enhancedResponseMessageIds.add(entry.messageId);
                      if (parsed) enhancedResponseTurnIds.add(parsed.turnId);
                    }
                  }
                }
                let latest: Item | undefined;
                let latestBrief: Item | undefined;
                for (const item of byId.values()) {
                  if (
                    !latest ||
                    (item.createdAt ?? 0) >= (latest.createdAt ?? 0)
                  )
                    latest = item;
                  if (
                    isEnhancedResponseDocument(item.document) &&
                    (!latestBrief ||
                      (item.createdAt ?? 0) >= (latestBrief.createdAt ?? 0))
                  )
                    latestBrief = item;
                }
                if (latest) latest.latestDocument = true;
                if (latestBrief) latestBrief.latestEnhancedResponse = true;
                for (const issue of issues ?? []) {
                  issueById.set(issue.messageId, issue);
                }
              }
              const threadPrs =
                docPrLists.length > 0
                  ? mergePullRequestReferences(...docPrLists)
                  : [];
              const previous = snapshots.get(threadId);
              // A failed read or reload starts a new epoch. Successful pending
              // snapshots must not disarm a generation whose RPC is still running.
              const currentEpoch = previous?.epoch ?? ++epoch;
              if (active && lists.get(threadId) === settled) {
                clearRetry(threadId);
                if (enabled)
                  snapshots.set(threadId, {
                    epoch: currentEpoch,
                    ids: enhancedResponseMessageIds,
                  });
                else snapshots.delete(threadId);
                setThreadPresentationStatus(threadId, {
                  enabled,
                  checking: Boolean(checking),
                  pendingTurnIds: pendingSet,
                  enhancedResponseTurnIds: enabled
                    ? enhancedResponseTurnIds
                    : [],
                });
                if (enabled && (Boolean(checking) || pendingSet.size > 0)) {
                  composingThreads.add(threadId);
                } else {
                  composingThreads.delete(threadId);
                }
                loadedEnhancedResponseIds.set(
                  threadId,
                  enabled ? enhancedResponseMessageIds : new Set(),
                );
              }
              return {
                epoch: currentEpoch,
                newEnhancedResponses: new Set(
                  [...enhancedResponseMessageIds].filter(
                    (id) => previous && !previous.ids.has(id),
                  ),
                ),
                enhancedResponseTurnIds,
                enabled,
                eligible: eligible !== false,
                items: byId,
                threadPrs,
                docTurns,
                issues: issueById,
                pendingTurns: pendingSet,
                checking: Boolean(checking),
              };
            },
          );
        // Retry failed reads (such as transient errors during a plugin reload)
        // with bounded backoff, and immediately on realtime reconnect.
        settled.catch(() => {
          if (lists.get(threadId) === settled) {
            lists.delete(threadId);
            snapshots.delete(threadId);
            if (active) scheduleRetry(threadId);
          }
        });
        lists.set(threadId, settled);
        list = settled;
      }
      return list;
    };
    const publishDocs = () => setTargets([...drawn.values()]);
    const publishDebug = () => setDebugTargets([...debugDrawn.values()]);
    const release = (row: HTMLElement) => {
      const target = drawn.get(row);
      if (target) {
        target.motion.dispose();
        target.anchor.remove();
      }
      drawn.delete(row);
    };
    const releaseDebug = (row: HTMLElement): boolean => {
      const target = debugDrawn.get(row);
      if (!target) return false;
      target.anchor.remove();
      debugDrawn.delete(row);
      return true;
    };
    const current = (row: HTMLElement, target: Target) =>
      row.isConnected &&
      target.anchor.isConnected &&
      target.anchor.closest(ROW) === row &&
      target.host.closest(ROW) === row &&
      target.scope === rowScope(row) &&
      target.scroller === findThreadScroller(row) &&
      row.dataset.timelineRowId === target.item.messageId;
    const currentDebug = (row: HTMLElement, target: DebugTarget) =>
      row.isConnected &&
      target.anchor.isConnected &&
      target.anchor.closest(ROW) === row &&
      row.dataset.timelineRowId === target.messageId;

    const judge = async (
      row: HTMLElement,
      shouldReconcile: boolean,
      debugLayout: DebugLayout | null,
      reads: Map<
        string,
        { list: Promise<ThreadPresentations>; data: ThreadPresentations }
      >,
    ): Promise<{ doc: boolean; debug: boolean }> => {
      const id = row.dataset.timelineRowId ?? "";
      const ref = parseAssistantRowId(id);
      if (!ref) return { doc: false, debug: false };
      const existing = drawn.get(row);
      if (existing && !shouldReconcile) {
        return { doc: false, debug: releaseDebug(row) };
      }
      const host =
        existing?.host ??
        row.querySelector<HTMLElement>("[data-message-column]");
      if (!host || host.closest(ROW) !== row)
        return { doc: false, debug: false };
      enhancedResponseScroll.observeRow(row, ref.threadId);
      const list = load(ref.threadId);
      let data: ThreadPresentations;
      try {
        data = await list;
      } catch {
        return { doc: false, debug: false };
      }
      // A list replaced while it loaded (a change, or the setting turned off)
      // is stale; the full scan that replaced it judges the row again.
      if (lists.get(ref.threadId) !== list) return { doc: false, debug: false };
      reads.set(ref.threadId, { list, data });
      const item = data.items.get(id);
      if (
        !active ||
        !row.isConnected ||
        row.dataset.timelineRowId !== id ||
        host.closest(ROW) !== row
      )
        return { doc: false, debug: false };
      if (!item && data.enabled && !host.closest("[data-ws-replaced-original]"))
        raw.set(row, { messageId: id, host, epoch: data.epoch });
      const makeMotion = (anchor: HTMLElement, arrive: boolean) =>
        createEnhancedResponseMotion({
          row,
          host,
          anchor,
          absorbed: findAbsorbedRows(row, item?.absorbedMessageIds),
          ...ref,
          arrive,
          alignment: (fresh) =>
            enhancedResponseScroll.arrivalAlignment(row, ref.threadId, fresh),
        });
      if (existing) {
        if (drawn.get(row) !== existing) return { doc: false, debug: false };
        if (!item) {
          release(row);
          const debugChanged = syncDebug(row, host, id, ref, data, debugLayout);
          return { doc: true, debug: debugChanged };
        }
        const debugCleared = releaseDebug(row);
        if (
          sameItem(existing.item, item) &&
          samePullRequestRefs(existing.threadPrs, data.threadPrs)
        )
          return { doc: false, debug: debugCleared };
        const changedRows =
          JSON.stringify(existing.item.absorbedMessageIds) !==
          JSON.stringify(item.absorbedMessageIds);
        drawn.set(row, {
          ...existing,
          item,
          threadPrs: data.threadPrs,
          motion: changedRows
            ? makeMotion(existing.anchor, false)
            : existing.motion,
        });
        return { doc: true, debug: debugCleared };
      }
      if (!item) {
        return {
          doc: false,
          debug: syncDebug(row, host, id, ref, data, debugLayout),
        };
      }
      if (!active || !row.isConnected || drawn.has(row))
        return { doc: false, debug: false };
      if (row.dataset.timelineRowId !== id) return { doc: false, debug: false };
      const debugCleared = releaseDebug(row);
      // A stale anchor from an earlier lifetime is replaced, never doubled.
      for (const stale of row.querySelectorAll(`[${ANCHOR}]`))
        if (stale.closest(ROW) === row) stale.remove();
      const anchor = document.createElement("div");
      anchor.setAttribute(ANCHOR, "");
      row.append(anchor);
      const observed = (obs: Observation | undefined) =>
        Boolean(
          obs &&
          obs.epoch === data.epoch &&
          obs.host === host &&
          obs.messageId === id,
        );
      const arrive =
        isEnhancedResponseDocument(item.document) &&
        (observed(manual.get(row)) ||
          (data.newEnhancedResponses.has(id) && observed(raw.get(row))));
      raw.delete(row);
      manual.delete(row);
      drawn.set(row, {
        scope: rowScope(row),
        scroller: findThreadScroller(row),
        lastMountedRow: isLastTopLevelTimelineRow(row),
        motion: makeMotion(anchor, arrive),
        key: `${id}#${++counter}`,
        row,
        host,
        anchor,
        item,
        threadPrs: data.threadPrs,
      });
      return { doc: true, debug: debugCleared };
    };

    const syncDebug = (
      row: HTMLElement,
      host: HTMLElement,
      id: string,
      ref: { threadId: string; turnId: string },
      data: ThreadPresentations,
      debugLayout: DebugLayout | null,
    ): boolean => {
      if (
        !active ||
        !debugUiRef.current ||
        !row.isConnected ||
        row.dataset.timelineRowId !== id ||
        !data.enabled ||
        !data.eligible ||
        data.docTurns.has(ref.turnId)
      ) {
        return releaseDebug(row);
      }
      const issue = data.issues.get(id) ?? null;
      const scope = rowScope(row);
      const isLastOfTurn =
        scope && debugLayout
          ? debugLayout.lastTurnRow
              .get(scope)
              ?.get(`${ref.threadId}:${ref.turnId}`) === row
          : true;
      const isLatestRow =
        scope && debugLayout
          ? debugLayout.lastThreadRow.get(scope)?.get(ref.threadId) === row
          : isLastTopLevelTimelineRow(row);
      if (!issue && !isLastOfTurn) {
        return releaseDebug(row);
      }
      const next = {
        messageId: id,
        issue,
        isPending: data.pendingTurns.has(ref.turnId),
        isChecking: data.checking && isLatestRow,
        isLatestRow,
      };
      const existing = debugDrawn.get(row);
      if (existing) {
        if (sameDebugTarget(existing, next)) return false;
        debugDrawn.set(row, { ...existing, ...next });
        return true;
      }
      for (const stale of row.querySelectorAll(`[${DEBUG_ANCHOR}]`))
        if (stale.closest(ROW) === row) stale.remove();
      const anchor = document.createElement("div");
      anchor.setAttribute(DEBUG_ANCHOR, "");
      host.after(anchor);
      debugDrawn.set(row, {
        key: `debug:${id}#${++counter}`,
        row,
        anchor,
        threadId: ref.threadId,
        turnId: ref.turnId,
        ...next,
      });
      return true;
    };

    const refreshWaiters: {
      threadId: string;
      resolve: (docTurns: ReadonlySet<string> | null) => void;
    }[] = [];
    const scan = async () => {
      scheduled = false;
      const waiters = refreshWaiters.splice(0);
      if (!active) {
        for (const waiter of waiters) waiter.resolve(null);
        return;
      }
      let docChanged = false;
      let debugChanged = false;
      if (prune || full) {
        prune = false;
        for (const [row, target] of [...drawn])
          if (!current(row, target)) {
            release(row);
            if (row.isConnected) pending.add(row);
            docChanged = true;
          }
        for (const [row, target] of [...debugDrawn])
          if (!debugUiRef.current || !currentDebug(row, target)) {
            if (releaseDebug(row)) debugChanged = true;
          }
      }
      const activeReconcile = reconcile;
      reconcile = null;
      const rows = full
        ? [...document.querySelectorAll<HTMLElement>(ROW)]
        : [...pending];
      full = false;
      pending.clear();
      const debugLayout = debugUiRef.current ? computeDebugLayout() : null;
      const reads = new Map<
        string,
        { list: Promise<ThreadPresentations>; data: ThreadPresentations }
      >();
      const results = await Promise.all(
        rows.map((row) => {
          const ref = parseAssistantRowId(row.dataset.timelineRowId ?? "");
          const shouldReconcile =
            activeReconcile === "all" ||
            (activeReconcile !== null &&
              ref !== null &&
              activeReconcile.has(ref.threadId));
          return judge(row, shouldReconcile, debugLayout, reads);
        }),
      );
      if (!active) {
        for (const waiter of waiters) waiter.resolve(null);
        return;
      }
      // Reserve arriving cards before publishing stored turn IDs to RecapCard.
      for (const [tid, { list, data }] of reads) {
        if (lists.get(tid) === list)
          setThreadEnhancedResponseTurns(tid, data.enhancedResponseTurnIds);
      }
      for (const result of results) {
        if (result.doc) docChanged = true;
        if (result.debug) debugChanged = true;
      }
      if (docChanged) publishDocs();
      else
        enhancedResponseScroll.settleLoaded(
          loadedEnhancedResponseIds,
          composingThreads,
        );
      if (debugChanged) publishDebug();
      for (const waiter of waiters) {
        const read = reads.get(waiter.threadId);
        if (read && lists.get(waiter.threadId) === read.list) {
          waiter.resolve(read.data.docTurns);
        } else if (scheduled) {
          refreshWaiters.push(waiter);
        } else {
          waiter.resolve(null);
        }
      }
    };
    const schedule = () => {
      if (scheduled) return;
      scheduled = true;
      queueMicrotask(() => void scan());
    };
    const candidate = (row: HTMLElement | null | undefined) => {
      if (row && parseAssistantRowId(row.dataset.timelineRowId ?? "")) {
        pending.add(row);
        if (debugUiRef.current) full = true;
      }
    };
    const observer = new MutationObserver((records) => {
      const changedRows = new Set<string>();
      let layoutChanged = false;
      let docsChanged = false;
      const noteRow = (row: HTMLElement) => {
        if (row.dataset.timelineRowId)
          changedRows.add(row.dataset.timelineRowId);
      };
      for (const record of records) {
        if (
          mutationTargetElement(record)?.closest(
            `[${ANCHOR}], [${DEBUG_ANCHOR}]`,
          )
        )
          continue;
        if (
          record.type === "attributes" &&
          record.target instanceof HTMLElement
        ) {
          noteRow(record.target);
          if (record.oldValue) changedRows.add(record.oldValue);
          raw.delete(record.target);
          manual.delete(record.target);
          candidate(record.target);
          prune = true;
          continue;
        }
        const added = [...record.addedNodes];
        const removed = [...record.removedNodes];
        if (added.every(isOwnAnchorNode) && removed.every(isOwnAnchorNode)) {
          const row = mutationTargetElement(record)?.closest<HTMLElement>(ROW);
          if (row) {
            const target = drawn.get(row);
            if (target && !current(row, target)) {
              release(row);
              docsChanged = true;
              candidate(row);
            }
            const debug = debugDrawn.get(row);
            if (debug && !currentDebug(row, debug)) {
              prune = true;
              candidate(row);
            }
          }
          continue;
        }
        if (
          [...added, ...removed].some(
            (node) =>
              node instanceof Element &&
              node.matches("[data-timeline-window-spacer]"),
          )
        )
          layoutChanged = true;
        candidate(mutationTargetElement(record)?.closest<HTMLElement>(ROW));
        for (const node of added) {
          if (!(node instanceof HTMLElement)) continue;
          if (node.matches(ROW)) {
            candidate(node);
            noteRow(node);
          } else if (node.firstElementChild)
            for (const row of node.querySelectorAll<HTMLElement>(ROW)) {
              candidate(row);
              noteRow(row);
            }
        }
        for (const node of removed) {
          if (!(node instanceof HTMLElement)) continue;
          for (const row of [
            node,
            ...node.querySelectorAll<HTMLElement>(ROW),
          ]) {
            noteRow(row);
            raw.delete(row);
            manual.delete(row);
          }
        }
        if (removed.length && (drawn.size || debugDrawn.size)) prune = true;
      }
      if (changedRows.size)
        for (const target of drawn.values()) {
          const ids = target.item.absorbedMessageIds;
          if (ids?.some((id) => changedRows.has(id)))
            target.motion.syncAbsorbed(findAbsorbedRows(target.row, ids));
        }
      if (layoutChanged || changedRows.size) {
        for (const [row, target] of drawn) {
          const lastMountedRow = isLastTopLevelTimelineRow(row);
          if (lastMountedRow !== target.lastMountedRow) {
            drawn.set(row, { ...target, lastMountedRow });
            docsChanged = true;
          }
        }
      }
      if (docsChanged) publishDocs();
      if (pending.size || prune || full) schedule();
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributeFilter: ["data-timeline-row-id"],
      attributeOldValue: true,
    });
    invalidate.current = (threadId, options) => {
      clearRetry(threadId);
      if (threadId === null) {
        lists.clear();
        snapshots.clear();
        loadedEnhancedResponseIds.clear();
        if (options?.disabled) {
          for (const row of drawn.keys()) release(row);
          for (const row of debugDrawn.keys()) releaseDebug(row);
          publishDocs();
          publishDebug();
        }
        if (options?.clearEnhancedResponseTurns) {
          clearAllEnhancedResponseTurns();
          clearAllPresentationStatuses();
        }
      } else {
        lists.delete(threadId);
        loadedEnhancedResponseIds.delete(threadId);
      }
      markReconcile(threadId);
      full = true;
      schedule();
    };
    reconcileDebug.current = () => {
      full = true;
      prune = true;
      schedule();
    };
    registerPresentationRefresher((tid) => {
      invalidate.current(tid);
      return new Promise<ReadonlySet<string> | null>((resolve) => {
        refreshWaiters.push({ threadId: tid, resolve });
      });
    });
    reconnected.current = () => {
      invalidate.current(null);
    };
    schedule();
    return () => {
      active = false;
      registerPresentationRefresher(null);
      for (const waiter of refreshWaiters.splice(0)) waiter.resolve(null);
      clearRetry(null);
      enhancedResponseScroll.dispose();
      if (enhancedResponseScrollRef.current === enhancedResponseScroll)
        enhancedResponseScrollRef.current = null;
      observer.disconnect();
      invalidate.current = () => {};
      reconcileDebug.current = () => {};
      reconnected.current = () => {};
      for (const row of [...drawn.keys()]) release(row);
      for (const row of [...debugDrawn.keys()]) releaseDebug(row);
    };
  }, [rpc]);

  useLayoutEffect(() => {
    enhancedResponseScrollRef.current?.syncTargets(
      targets.map((target) => target.row),
      loadedEnhancedResponseIdsRef.current,
      composingThreadsRef.current,
    );
  }, [targets]);

  const byThread = useMemo(() => {
    const groups = new Map<string, Target[]>();
    for (const target of targets) {
      const { threadId } = parseAssistantRowId(target.item.messageId)!;
      const group = groups.get(threadId);
      if (group) group.push(target);
      else groups.set(threadId, [target]);
    }
    return groups;
  }, [targets]);

  // Older BB runtimes have timeline rows and stored documents but no conversation outline.
  const runtime = (
    globalThis as {
      __bbPluginRuntime?: { pluginSdkApp?: Record<string, unknown> };
    }
  ).__bbPluginRuntime;
  const Documents = runtime?.pluginSdkApp?.experimental_useConversationOutline
    ? ThreadDocumentsWithOutline
    : ThreadDocuments;
  return (
    <>
      {[...byThread].map(([threadId, group]) => (
        <Documents
          key={threadId}
          threadId={threadId}
          targets={group}
          onFreshInlineEnhancedResponse={alignFreshInlineEnhancedResponse}
        />
      ))}
      {debugTargets.map((target) =>
        createPortal(
          <Boundary key={target.key}>
            <MissingEnhancedResponseDebugBar
              threadId={target.threadId}
              turnId={target.turnId}
              issue={target.issue}
              isPending={target.isPending}
              isChecking={target.isChecking}
              isLatestRow={target.isLatestRow}
              armGeneration={() => armGeneration.current(target)}
            />
          </Boundary>,
          target.anchor,
          target.key,
        ),
      )}
    </>
  );
}
