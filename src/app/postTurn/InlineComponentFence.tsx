/**
 * BB `experimental_codeFenceRenderer` for inline enhanced-response components
 * interleaved inside assistant Markdown (Thread agent mode).
 *
 * Parses `ws-*` and `ws` / `workstreams` JSON fences through
 * `parseInlineComponent` (enforcing `validateDocument`), renders them via
 * `InlineEnhancedComponentView` with the same live interactions (workstream
 * accent, thread/PR/SHA chips, file links, composer decision drafting, inline
 * git diffs, commit disclosures, and interactive Plan actions) as Presenter
 * documents, shows a calm streaming placeholder while the fence is open, and
 * falls back cleanly to BB's `<Original />` code block when Enhanced responses
 * are off or a fence fails validation.
 */
import { useCallback, useMemo, useRef, useState } from "react";
import {
  UrlLink,
  experimental_FileLink as FileLink,
  experimental_Icon as Icon,
  experimental_useAppPanel,
  useSdk,
  type ExperimentalCodeFenceRendererProps,
} from "@get-bb/plugin-sdk/app";
import {
  DOCUMENT_VERSION,
  ENHANCED_RESPONSE_VERSION,
  PLAN_APPROVAL_MESSAGE,
  documentText,
  type EnhancedDocument,
} from "../../domain/postTurn/document.ts";
import { extractEnhancedResponseCommitPlacement } from "../../domain/postTurn/fileDiffs.ts";
import {
  inlineComponentLabel,
  parseInlineComponent,
  type InlineComponent,
} from "../../domain/postTurn/inlineComponent.ts";
import type {
  DocumentWorkstream,
  PlanOutcome,
} from "../../domain/postTurn/message.ts";
import {
  ambiguousShortRepositories,
  mergePullRequestReferences,
  resolvePrimaryPullRequestRepository,
  type PullRequestDisplayOptions,
  type PullRequestLookupScope,
} from "../../domain/pullRequestMentions.ts";
import { fileTarget } from "../../domain/recap.ts";
import {
  draftThreadComposerReply,
  openThreadCommitTab,
  openThreadFilePreview,
  openThreadUrl,
} from "../commit/panel.ts";
import { useCollapsibleScrollAnchor } from "../collapsibleScrollAnchor.ts";
import { useDebugUi } from "../debug/debug.ts";
import { Hint } from "../Hint.tsx";
import { CopyButton, useCopyFeedback } from "../primitives/index.ts";
import {
  linkedPullRequests,
  usePullRequestSelector,
} from "../pullRequests/store.ts";
import { CHIP_CLASS } from "../recap/marks.tsx";
import { Sha, type CommitOpener } from "../recap/Sha.tsx";
import {
  useSharedServerStateSelector,
  useThreadRecordSelector,
} from "../serverState.ts";
import { colorForWorkstream } from "../../domain/workstreamColor.ts";
import { ThreadChip } from "../thread/ThreadChip.tsx";
import {
  DocumentInteractionsContext,
  FileChipLabel,
  INLINE_LINK_CLASS,
  InlineEnhancedComponentView,
  UrlChipLabel,
  type DocumentFileLinkProps,
  type DocumentInteractions,
  type DocumentPullRequestProps,
  type DocumentRowDiffScopeProps,
  type DocumentShaProps,
  type DocumentUrlLinkProps,
  type PlanControls,
} from "./DocumentView.tsx";
import { EnhancedResponseCommitDisclosures } from "./EnhancedResponseCommitDisclosures.tsx";
import {
  EnhancedResponseRowDiffScope,
  useEnhancedResponseFileDiffs,
} from "./EnhancedResponseFileDiffs.tsx";
import {
  EnhancedResponsePullRequestChip,
  toPullRequestReference,
} from "./PostTurnDocuments.tsx";
import { usePresentationPrefs } from "./prefs.ts";
import { evidenceFilePath } from "./status.tsx";
import { useThreadWorkspace } from "./workspace.ts";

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

const drawThread = (threadId: string, hash?: string) => (
  <ThreadChip threadId={threadId} hash={hash} fallback={threadId} inline />
);

const drawSha = (props: DocumentShaProps) => <Sha {...props} />;

function loadInlinePlanOutcome(storageKey: string): PlanOutcome | null {
  try {
    const raw = sessionStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PlanOutcome;
    if (parsed?.kind === "approved") return { kind: "approved" };
    if (parsed?.kind === "replied" && typeof parsed.message === "string") {
      return { kind: "replied", message: parsed.message };
    }
  } catch {
    // Ignore storage errors in restricted environments.
  }
  return null;
}

function saveInlinePlanOutcome(storageKey: string, outcome: PlanOutcome): void {
  try {
    sessionStorage.setItem(storageKey, JSON.stringify(outcome));
  } catch {
    // Ignore storage errors in restricted environments.
  }
}

function useThreadWorkstream(threadId: string): DocumentWorkstream | null {
  const tree = useSharedServerStateSelector((server) => server.tree);
  const ownAssignment = useThreadRecordSelector(
    threadId,
    (record) => record.assignment,
  );
  const parentId = ownAssignment?.inheritedFrom ?? null;
  const parentAssignment = useThreadRecordSelector(
    parentId,
    (record) => record.assignment,
  );
  const assignment = parentId ? parentAssignment : ownAssignment;
  return useMemo<DocumentWorkstream | null>(() => {
    const workstreamId = assignment?.workstreamId ?? null;
    if (!workstreamId || !assignment?.label) return null;
    return {
      name: assignment.label,
      color: colorForWorkstream(workstreamId, tree, workstreamId),
    };
  }, [assignment?.label, assignment?.workstreamId, tree]);
}

function InlineComponentBody({
  component,
  threadId,
  storageKey,
}: {
  component: InlineComponent;
  threadId: string;
  storageKey: string;
}) {
  const sdk = useSdk();
  const panel = experimental_useAppPanel();
  const workstream = useThreadWorkstream(threadId);
  const files = useThreadWorkspace(threadId) ?? null;
  const environmentId = files?.environmentId ?? null;
  const hostRef = useRef<HTMLDivElement>(null);
  useCollapsibleScrollAnchor(hostRef);

  const syntheticDoc = useMemo<EnhancedDocument>(
    () =>
      component.kind === "plan"
        ? { version: DOCUMENT_VERSION, plan: component.plan }
        : {
            version: ENHANCED_RESPONSE_VERSION,
            kind: "brief",
            modules: component.modules,
          },
    [component],
  );

  const scopedPrs = usePullRequestSelector(
    (state) => linkedPullRequests(state, threadId).map(toPullRequestReference),
    threadId,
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
  const resolveFileDiff = useEnhancedResponseFileDiffs({
    document: syntheticDoc,
    environmentId,
    workspaceRoot: files?.root ?? null,
    isLatestEnhancedResponse: true,
  });
  const commitPlacement = useMemo(
    () => extractEnhancedResponseCommitPlacement(syntheticDoc),
    [syntheticDoc],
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
        resolveFileDiff && environmentId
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
      copyCode: (code: string) => <CopyButton variant="ghost" text={code} />,
      draftReply: (nextDraft: string, previousDraft: string | null) =>
        draftThreadComposerReply(threadId, nextDraft, previousDraft),
    }),
    [
      canHydrateCommits,
      commitPlacement,
      environmentId,
      files,
      openCommit,
      prDisplay,
      prLookup,
      resolveFileDiff,
      threadId,
    ],
  );

  // Interactive Plan controls (Approve / suggested replies).
  const [sending, setSending] = useState<PlanControls["sending"]>(null);
  const [outcome, setOutcome] = useState<PlanOutcome | null>(() =>
    component.kind === "plan" ? loadInlinePlanOutcome(storageKey) : null,
  );
  const [planError, setPlanError] = useState<string | null>(null);

  const sendPlanAnswer = useCallback(
    async (next: { kind: "approve" } | { kind: "reply"; message: string }) => {
      if (sending || outcome) return;
      setPlanError(null);
      setSending(next);
      try {
        await sdk.threads.send({
          threadId,
          mode: "queue-if-active",
          input: [
            {
              type: "text",
              text:
                next.kind === "approve" ? PLAN_APPROVAL_MESSAGE : next.message,
              mentions: [],
            },
          ],
        });
        const settled: PlanOutcome =
          next.kind === "approve"
            ? { kind: "approved" }
            : { kind: "replied", message: next.message };
        setOutcome(settled);
        saveInlinePlanOutcome(storageKey, settled);
      } catch (cause) {
        setPlanError(
          cause instanceof Error ? cause.message : "Could not send reply.",
        );
      } finally {
        setSending(null);
      }
    },
    [outcome, sdk.threads, sending, storageKey, threadId],
  );

  const planControls = useMemo<PlanControls | undefined>(
    () =>
      component.kind === "plan"
        ? {
            outcome,
            sending,
            error: planError,
            onApprove: () => void sendPlanAnswer({ kind: "approve" }),
            onReply: (message: string) =>
              void sendPlanAnswer({ kind: "reply", message }),
          }
        : undefined,
    [component.kind, outcome, planError, sendPlanAnswer, sending],
  );

  const { copied, copy } = useCopyFeedback();
  const copyControl = useMemo(
    () =>
      component.kind === "plan"
        ? {
            label: copied ? "Copied" : "Copy",
            icon: null,
            onClick: () => copy(documentText(syntheticDoc)),
          }
        : undefined,
    [component.kind, copied, copy, syntheticDoc],
  );

  return (
    <div ref={hostRef} className="min-w-0">
      <DocumentInteractionsContext.Provider value={interactions}>
        <InlineEnhancedComponentView
          component={component}
          workstream={workstream}
          plan={planControls}
          copy={copyControl}
        />
      </DocumentInteractionsContext.Provider>
    </div>
  );
}

/** Compact debug-mode bar shown above a raw code block when a `ws-*` fence fails to parse. */
export function InlineComponentDebugErrorBar({
  language,
  error,
}: {
  language: string;
  error: string;
}) {
  return (
    <div
      data-ws-inline-component-debug-error=""
      className="mt-2 mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-[12px] leading-[18px]"
    >
      <Icon
        name="Bug"
        aria-hidden
        className="size-3 shrink-0 text-destructive-text/80"
      />
      <span className="font-medium text-destructive-text">
        {language} failed to render:
      </span>
      <span className="min-w-0 break-words text-destructive-text/90">
        {error}
      </span>
    </div>
  );
}

/**
 * Code-fence renderer registered with `app.slots.experimental_codeFenceRenderer`.
 */
export function InlineComponentFence({
  code,
  language,
  status,
  index,
  message,
  Original,
}: ExperimentalCodeFenceRendererProps) {
  const { prefs } = usePresentationPrefs();
  const debugUi = useDebugUi();
  const threadId = message.threadId;
  const scopedPrs = usePullRequestSelector(
    (state) => linkedPullRequests(state, threadId).map(toPullRequestReference),
    threadId,
  );
  const globalPrs = usePullRequestSelector((state) =>
    state.items.map(toPullRequestReference),
  );
  const knownPrs = useMemo(
    () => mergePullRequestReferences(scopedPrs, globalPrs),
    [scopedPrs, globalPrs],
  );

  const shouldAttemptParse =
    status !== "streaming" ||
    code.trimEnd().endsWith("}") ||
    code.trimEnd().endsWith("]");

  const parsed = useMemo(
    () =>
      shouldAttemptParse
        ? parseInlineComponent(language, code, knownPrs)
        : null,
    [shouldAttemptParse, language, code, knownPrs],
  );

  if (prefs && !prefs.enabled) {
    return <Original />;
  }

  if (parsed?.ok) {
    const storageKey = `ws-inline-plan:${message.id}#${language}#${index}`;
    return (
      <InlineComponentBody
        component={parsed.component}
        threadId={threadId}
        storageKey={storageKey}
      />
    );
  }

  if (status === "streaming") {
    const label = inlineComponentLabel(language, code);
    return (
      <div
        data-ws-inline-component-streaming=""
        className="ws-t-label my-3 flex items-center gap-2 rounded-lg border border-border/60 bg-muted/20 px-3 py-2 text-muted-foreground"
      >
        <span>Rendering {label.toLowerCase()}…</span>
      </div>
    );
  }

  if (debugUi && parsed && !parsed.ok) {
    return (
      <div data-ws-inline-component-fallback="" className="min-w-0">
        <InlineComponentDebugErrorBar
          language={language}
          error={parsed.error}
        />
        <Original />
      </div>
    );
  }

  return <Original />;
}
