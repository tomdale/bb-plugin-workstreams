/**
 * Draws an enhanced response document below an assistant reply in BB.
 *
 * It imports nothing from the BB SDK so it can also render standalone in the
 * component gallery and tests. Interactive affordances (the Copy action,
 * thread chips, commit links, file previews, external links, code
 * copy, and a plan's Approve and replies) are supplied by the caller through
 * props and `DocumentInteractionsContext`, while folded content uses
 * `<details>`, which opens without script.
 *
 * Every string is rendered as React text, and links are validated paths or
 * HTTP(S) URLs, so a document's content can never become markup.
 */
import {
  Fragment,
  createContext,
  useCallback,
  useContext,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { Button } from "../../../components/ui/button.tsx";
import { RadioGroup } from "../../../components/ui/radio-group.tsx";
import { useClock } from "../clock.ts";
import { DisclosureChevron } from "../Disclosure.tsx";
import { Diffstat } from "../kits/code/index.ts";
import { NeutralRadioGroupItem, TimeHint } from "../primitives/index.ts";
import { ImageLightbox } from "./ImageLightbox.tsx";
import {
  AnimatedCollapse,
  AnimatedDetails,
  AnimatedHeight,
  canAnimateDisclosures,
  fadeInDisclosurePreview,
} from "./disclosureMotion.tsx";
import { KeyValueList, KeyValueRow, MarkRow, Stack } from "../layout/index.ts";
import {
  isCommitHash,
  isCommitRefLabel,
  parseGitHubCommitUrl,
  splitCommitHashes,
} from "../../domain/commitHash.ts";
import {
  checksSummary,
  excerptCopyText,
  fileDisplayLabel,
  foldedTotals,
  isEnhancedResponseDocument,
  isPlanDocument,
  listItemParts,
  plainText,
  scopeQualifier,
  totalsText,
  type Block,
  type EnhancedResponseDocument,
  type EnhancedResponseModule,
  type EnhancedDocument,
  type ExcerptAnnotation,
  type ExcerptAnnotationTone,
  type FindingAppendix,
  type FindingBlock,
  type FindingGroup,
  type FindingItem,
  type FindingKind,
  type FindingLocation,
  type FindingSection,
  type FindingSeverity,
  type FindingsEnhancedResponseModule,
  type FlowLane,
  type LinkItem,
  type Plan,
  type EnhancedResponsePullRequestState,
  type RichText,
  type TextSpan,
  type VisualTone,
} from "../../domain/postTurn/document.ts";
import {
  extractRawRichTextFileRefs,
  extractRichTextCommitShas,
  firstFileMentionIndices,
} from "../../domain/postTurn/fileDiffs.ts";
import { extractDocumentPullRequests } from "../../domain/postTurn/documentPullRequests.ts";
import {
  parseGitHubMarkdown,
  type GitHubBlock,
  type GitHubInline,
} from "../../domain/postTurn/githubMarkdown.ts";
import { parseInlineCode } from "../../domain/postTurn/inlineMarkdown.ts";
import {
  buildExcerptDiffRows,
  resolveHighlightFamily,
  tokenizeCodeLine,
  type HighlightFamily,
  type SyntaxTokenKind,
} from "./codeHighlight.ts";
import {
  parseSlackMrkdwn,
  slackAuthorInitials,
  slackAuthorTone,
  slackCompactTime,
  type SlackInline,
} from "../../domain/postTurn/slackMrkdwn.ts";
import {
  exactPullRequestMention,
  isPullRequestRefLabel,
  mergePullRequestReferences,
  parseExactPullRequestReferenceUrl,
  pullRequestDisplayParts,
  splitPullRequestMentions,
  type PullRequestLookupScope,
  type PullRequestReference,
} from "../../domain/pullRequestMentions.ts";
import { relativeAgeLabel } from "../../domain/presentation.ts";
import {
  parseExactThreadMention,
  splitThreadMentions,
} from "../../domain/threadMentions.ts";
import type {
  DocumentWorkstream,
  PlanOutcome,
} from "../../domain/postTurn/message.ts";
import { workstreamColorStyle } from "../../domain/workstreamColor.ts";
import {
  CHECK,
  CHIP_CLASS,
  FILE,
  Glyph,
  INLINE_LINK_CLASS,
  LINK,
  MARK_CLASS,
} from "../recap/marks.tsx";
import {
  CHECK_STATUS,
  reportsFailure,
  SECONDARY_CLASS,
  StatusMark,
  StatusWord,
} from "./status.tsx";

/** Attribute naming each block's field path, so diagnostics point at it. */
const PATH = "data-doc-path";

const INFO =
  "M8 2.75a5.25 5.25 0 1 0 0 10.5 5.25 5.25 0 1 0 0-10.5Z M8 7.25v3.5 M8 5.25v.01";
const USER =
  "M8 7.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z M3.25 13.5a4.75 4.75 0 0 1 9.5 0";
const SLACK_LOCK =
  "M5.5 7V5.25a2.5 2.5 0 0 1 5 0V7 M4 7h8a1 1 0 0 1 1 1v4.5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Z";
const PR_OPEN_PATH =
  "M1.5 3.25a2.25 2.25 0 1 1 3 2.122v5.256a2.251 2.251 0 1 1-1.5 0V5.372A2.25 2.25 0 0 1 1.5 3.25Zm5.677-.177L9.573.677A.25.25 0 0 1 10 .854V2.5h1A2.5 2.5 0 0 1 13.5 5v5.628a2.251 2.251 0 1 1-1.5 0V5a1 1 0 0 0-1-1h-1v1.646a.25.25 0 0 1-.427.177L7.177 3.427a.25.25 0 0 1 0-.354ZM3.75 2.5a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm0 9.5a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm8.25.75a.75.75 0 1 0 1.5 0 .75.75 0 0 0-1.5 0Z";
const GIT_COMMIT_PATH =
  "M11.93 8.5a4.002 4.002 0 0 1-7.86 0H.75a.75.75 0 0 1 0-1.5h3.32a4.002 4.002 0 0 1 7.86 0h3.32a.75.75 0 0 1 0 1.5Zm-1.43-.75a2.5 2.5 0 1 0-5 0 2.5 2.5 0 0 0 5 0Z";

export { INLINE_LINK_CLASS };

export type DocumentFileLinkProps = {
  file: string;
  label: string;
  line?: number;
  endLine?: number;
  chip?: boolean;
};

export type DocumentUrlLinkProps = {
  url: string;
  label: string;
  chip?: boolean;
};

export type DocumentPullRequestProps = {
  pr: PullRequestReference;
  /** Optional descriptive label shown alongside the ref on link/artifact chips. */
  label?: string;
  chip?: boolean;
};

export type DocumentShaProps = {
  sha: string;
  url?: string;
  repository?: string;
  label?: string;
};

export type DocumentRowDiffScopeProps = {
  files: readonly string[];
  commitShas: readonly string[];
  children: ReactNode;
};

export type DocumentRowDiffContextValue = {
  renderStatChip: (rawFile: string) => ReactNode;
  renderPanels: () => ReactNode;
};

export const RowDiffContext = createContext<DocumentRowDiffContextValue | null>(
  null,
);

/**
 * Interactive renderers supplied by the live BB host (`PostTurnDocuments`).
 * In the static preview host, none are supplied and `DocumentView` draws the
 * same visual shapes as static elements so screenshots reflect the live view.
 */
export type DocumentInteractions = {
  thread?: (threadId: string, hash?: string) => ReactNode;
  sha?: (props: DocumentShaProps) => ReactNode;
  pr?: (props: DocumentPullRequestProps) => ReactNode;
  /** Pull request lookup scope for resolving plain-text PR refs in stored enhanced responses. */
  prLookup?: PullRequestLookupScope;
  file?: (props: DocumentFileLinkProps) => ReactNode;
  wrapRowDiff?: (props: DocumentRowDiffScopeProps) => ReactNode;
  commitDisclosure?: (placementKey: string | "trailing") => ReactNode;
  url?: (props: DocumentUrlLinkProps) => ReactNode;
  copyCode?: (code: string) => ReactNode;
  imageSrc?: (file: string) => string | null;
  draftReply?: (nextDraft: string, previousDraft: string | null) => boolean;
};

export const DocumentInteractionsContext =
  createContext<DocumentInteractions | null>(null);

function StaticSha({ sha, url, label }: DocumentShaProps) {
  return (
    <span data-doc-sha={sha} data-doc-url={url} className="ws-sha-chip">
      <span className="ws-sha-chip-icon" aria-hidden="true">
        <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
          <path d={GIT_COMMIT_PATH} />
        </svg>
      </span>
      <span>{sha.slice(0, 7)}</span>
      {label ? <span className="ws-sha-chip-label">{label}</span> : null}
    </span>
  );
}

function CommitHash(props: DocumentShaProps) {
  const interactions = useContext(DocumentInteractionsContext);
  if (interactions?.sha) return <>{interactions.sha(props)}</>;
  return <StaticSha {...props} />;
}

function FileChipLabel({ label }: { label: string }) {
  return (
    <>
      <Glyph path={FILE} className="h-3 w-3 shrink-0 opacity-70" />
      <span className="truncate">{label}</span>
    </>
  );
}

function UrlChipLabel({ label }: { label: string }) {
  return (
    <>
      <Glyph path={LINK} className="h-3 w-3 shrink-0 opacity-70" />
      <span className="truncate">{label}</span>
    </>
  );
}

export { FileChipLabel, UrlChipLabel };

function InlineFileLink({
  file,
  label,
  line,
  endLine,
}: {
  file: string;
  label: string;
  line?: number;
  endLine?: number;
}) {
  const interactions = useContext(DocumentInteractionsContext);
  if (interactions?.file)
    return (
      <>{interactions.file({ file, label, line, endLine, chip: false })}</>
    );
  return (
    <span data-doc-file={file} className={INLINE_LINK_CLASS}>
      {label}
    </span>
  );
}

function PullRequestRefChip({
  pr,
  label,
  chip = false,
}: DocumentPullRequestProps) {
  const interactions = useContext(DocumentInteractionsContext);
  const customLabel =
    chip && label && !isPullRequestRefLabel(label, pr) ? label : undefined;
  if (interactions?.pr) {
    return <>{interactions.pr({ pr, label: customLabel, chip })}</>;
  }
  const display = pullRequestDisplayParts(pr);
  return (
    <span
      data-doc-pr={pr.ref}
      data-doc-url={pr.url}
      data-tone="muted"
      className="ws-enhanced-pr-chip ws-pr-toned"
    >
      <span className="ws-enhanced-pr-icon" aria-hidden="true">
        <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
          <path d={PR_OPEN_PATH} />
        </svg>
      </span>
      <span className="min-w-0 truncate">
        {display.prefix ? (
          <span className="ws-enhanced-pr-repo">{display.prefix}</span>
        ) : null}
        <span className="ws-enhanced-pr-num">{display.number}</span>
      </span>
      {customLabel ? (
        <span className="ws-enhanced-pr-label">{customLabel}</span>
      ) : null}
    </span>
  );
}

function PlainExternalUrlLink({ url, label }: { url: string; label: string }) {
  const interactions = useContext(DocumentInteractionsContext);
  if (interactions?.url)
    return <>{interactions.url({ url, label, chip: false })}</>;
  return (
    <span data-doc-url={url} className={INLINE_LINK_CLASS}>
      {label}
    </span>
  );
}

function InlineUrlLink({ url, label }: { url: string; label: string }) {
  const pr = parseExactPullRequestReferenceUrl(url);
  if (pr) return <PullRequestRefChip pr={pr} />;
  const commit = parseGitHubCommitUrl(url);
  if (commit) {
    return (
      <CommitHash
        sha={commit.sha}
        url={commit.url}
        repository={commit.repository}
        label={isCommitRefLabel(label, commit) ? undefined : label}
      />
    );
  }
  return <PlainExternalUrlLink url={url} label={label} />;
}

const BARE_URL = /https?:\/\/[^\s<>()|"'`]+/g;
const TRAILING_URL_PUNCT = /[.,;:!?]+$/;

function splitBareUrls(text: string): (string | { url: string })[] {
  const parts: (string | { url: string })[] = [];
  let at = 0;
  for (const match of text.matchAll(BARE_URL)) {
    const raw = match[0];
    const clean = raw.replace(TRAILING_URL_PUNCT, "");
    try {
      const parsed = new URL(clean);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") continue;
    } catch {
      continue;
    }
    if (match.index > at) parts.push(text.slice(at, match.index));
    parts.push({ url: clean });
    at = match.index + clean.length;
  }
  if (at < text.length || parts.length === 0) parts.push(text.slice(at));
  return parts;
}

function ThreadChip({ threadId, hash }: { threadId: string; hash?: string }) {
  const interactions = useContext(DocumentInteractionsContext);
  const mention = interactions?.thread ?? null;
  if (!mention) {
    return (
      <span
        data-doc-thread={threadId}
        data-tone="muted"
        data-inline=""
        className="ws-thread-chip ws-thread-toned"
      >
        <span className="ws-thread-chip-icon" aria-hidden="true">
          <Glyph path={USER} className="size-[0.95em]" />
        </span>
        <span className="min-w-0 truncate">{threadId}</span>
      </span>
    );
  }
  return <>{mention(threadId, hash)}</>;
}

function LiteralLine({ text }: { text: string }) {
  const interactions = useContext(DocumentInteractionsContext);
  const prLookup = interactions?.prLookup;
  const renderHashes = (chunk: string, keyPrefix: string) => {
    const parts = splitCommitHashes(chunk);
    if (parts.length === 1 && typeof parts[0] === "string") return chunk;
    return parts.map((part, j) =>
      typeof part === "string" ? (
        <span key={`${keyPrefix}-${j}`}>{part}</span>
      ) : (
        <CommitHash key={`${keyPrefix}-${j}`} sha={part.sha} />
      ),
    );
  };
  const renderPrsAndHashes = (chunk: string, keyPrefix: string) => {
    const parts = splitPullRequestMentions(chunk, prLookup);
    if (parts.length === 1 && typeof parts[0] === "string")
      return renderHashes(chunk, keyPrefix);
    return parts.map((part, j) =>
      typeof part === "string" ? (
        <span key={`${keyPrefix}-p${j}`}>
          {renderHashes(part, `${keyPrefix}-p${j}`)}
        </span>
      ) : (
        <PullRequestRefChip key={`${keyPrefix}-p${j}`} pr={part.pr} />
      ),
    );
  };
  const renderUrlsPrsAndHashes = (chunk: string, keyPrefix: string) => {
    const parts = splitBareUrls(chunk);
    if (parts.length === 1 && typeof parts[0] === "string")
      return renderPrsAndHashes(chunk, keyPrefix);
    return parts.map((part, j) =>
      typeof part === "string" ? (
        <span key={`${keyPrefix}-u${j}`}>
          {renderPrsAndHashes(part, `${keyPrefix}-u${j}`)}
        </span>
      ) : (
        <InlineUrlLink
          key={`${keyPrefix}-u${j}`}
          url={part.url}
          label={part.url}
        />
      ),
    );
  };
  const mentions = splitThreadMentions(text);
  if (mentions.length === 1 && typeof mentions[0] === "string")
    return <>{renderUrlsPrsAndHashes(text, "t")}</>;
  return (
    <>
      {mentions.map((part, i) =>
        typeof part === "string" ? (
          <span key={i}>{renderUrlsPrsAndHashes(part, `m${i}`)}</span>
        ) : (
          <ThreadChip key={i} threadId={part.threadId} hash={part.hash} />
        ),
      )}
    </>
  );
}

/**
 * A literal string, with line breaks, `@thread:<id>` mentions, bare HTTP(S)
 * URLs, pull request references, and lowercase commit hashes rendered through
 * the active interaction context (or their static preview form).
 */
function Literal({
  text,
  preserveNewlines = false,
}: {
  text: string;
  preserveNewlines?: boolean;
}) {
  if (preserveNewlines || (!text.includes("\n") && !text.includes("\r"))) {
    return <LiteralLine text={text} />;
  }
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  return (
    <>
      {lines.map((line, i) => (
        <Fragment key={i}>
          {i > 0 ? <br /> : null}
          {line ? <LiteralLine text={line} /> : null}
        </Fragment>
      ))}
    </>
  );
}

function InlineCodeOrToken({
  code,
  className,
}: {
  code: string;
  className: string;
}) {
  const interactions = useContext(DocumentInteractionsContext);
  const parsedThread = parseExactThreadMention(code);
  if (parsedThread) {
    return (
      <ThreadChip threadId={parsedThread.threadId} hash={parsedThread.hash} />
    );
  }
  const pr = exactPullRequestMention(code, interactions?.prLookup);
  if (pr) return <PullRequestRefChip pr={pr} />;
  if (isCommitHash(code)) return <CommitHash sha={code.trim()} />;
  return <code className={className}>{code}</code>;
}

/** Max unbreakable code token length kept intact inside table cells. */
const TABLE_CODE_NO_BREAK_MAX = 32;

function hasLongUnbreakableToken(value: string): boolean {
  let run = 0;
  for (let i = 0; i < value.length; i += 1) {
    if (value.charCodeAt(i) <= 32) {
      run = 0;
    } else {
      run += 1;
      if (run > TABLE_CODE_NO_BREAK_MAX) return true;
    }
  }
  return false;
}

function Rich({
  text,
  diffSpanIndices,
  inTableCell = false,
  preserveNewlines = false,
}: {
  text: RichText;
  diffSpanIndices?: ReadonlySet<number>;
  inTableCell?: boolean;
  preserveNewlines?: boolean;
}) {
  const interactions = useContext(DocumentInteractionsContext);
  const rowDiff = useContext(RowDiffContext);
  if (typeof text === "string")
    return <Literal text={text} preserveNewlines={preserveNewlines} />;
  return (
    <>
      {text.map((span, i) => {
        if (typeof span === "string")
          return (
            <span key={i}>
              <Literal text={span} preserveNewlines={preserveNewlines} />
            </span>
          );
        if ("bold" in span)
          return (
            <strong key={i} className="font-semibold text-foreground">
              <Literal text={span.bold} preserveNewlines={preserveNewlines} />
            </strong>
          );
        if ("italic" in span)
          return (
            <em key={i} className="italic">
              <Literal text={span.italic} preserveNewlines={preserveNewlines} />
            </em>
          );
        if ("code" in span) {
          const parsedThread = parseExactThreadMention(span.code);
          if (parsedThread)
            return (
              <ThreadChip
                key={i}
                threadId={parsedThread.threadId}
                hash={parsedThread.hash}
              />
            );
          const pr = exactPullRequestMention(span.code, interactions?.prLookup);
          if (pr) return <PullRequestRefChip key={i} pr={pr} />;
          if (isCommitHash(span.code))
            return <CommitHash key={i} sha={span.code.trim()} />;
          const chip =
            diffSpanIndices?.has(i) && rowDiff
              ? rowDiff.renderStatChip(span.code)
              : null;
          const wrapClass =
            inTableCell && !hasLongUnbreakableToken(span.code)
              ? "[overflow-wrap:break-word]"
              : "[overflow-wrap:anywhere]";
          return (
            <Fragment key={i}>
              <code
                className={`ws-t-code rounded-sm bg-surface-recessed px-1 py-px ${wrapClass}`}
              >
                {span.code}
              </code>
              {chip}
            </Fragment>
          );
        }
        if ("url" in span)
          return <InlineUrlLink key={i} url={span.url} label={span.label} />;
        const chip =
          diffSpanIndices?.has(i) && rowDiff
            ? rowDiff.renderStatChip(span.file)
            : null;
        return (
          <Fragment key={i}>
            <InlineFileLink
              file={span.file}
              label={
                span.label ??
                fileDisplayLabel(span.file, span.line, span.endLine)
              }
              line={span.line}
              endLine={span.endLine}
            />
            {chip}
          </Fragment>
        );
      })}
    </>
  );
}

const PARAGRAPH_BREAK_RE = /\n[ \t]*\n+/;

/** Splits a `RichText` value on blank lines while preserving inline spans and optional diff-chip indices. */
function splitRichTextParagraphsWithIndices(
  value: RichText,
  diffSpanIndices?: ReadonlySet<number>,
): Array<{ text: RichText; diffSpanIndices?: ReadonlySet<number> }> {
  if (typeof value === "string") {
    const normalized = value.replace(/\r\n?/g, "\n");
    if (!PARAGRAPH_BREAK_RE.test(normalized)) return [{ text: value }];
    const parts = normalized
      .split(PARAGRAPH_BREAK_RE)
      .map((part) => part.trim())
      .filter(Boolean);
    return parts.length > 0
      ? parts.map((text) => ({ text }))
      : [{ text: value }];
  }
  const hasBreak = value.some(
    (span) =>
      typeof span === "string" &&
      PARAGRAPH_BREAK_RE.test(span.replace(/\r\n?/g, "\n")),
  );
  if (!hasBreak) return [{ text: value, diffSpanIndices }];
  const paragraphs: Array<{
    text: RichText;
    diffSpanIndices?: ReadonlySet<number>;
  }> = [];
  let current: Array<{ span: TextSpan; marked: boolean }> = [];
  const flush = () => {
    const entries = [...current];
    current = [];
    while (entries.length > 0 && typeof entries[0]?.span === "string") {
      const trimmed = entries[0].span.replace(/^[\s\n]+/, "");
      if (trimmed) {
        entries[0] = { span: trimmed, marked: entries[0].marked };
        break;
      }
      entries.shift();
    }
    while (
      entries.length > 0 &&
      typeof entries[entries.length - 1]?.span === "string"
    ) {
      const last = entries[entries.length - 1]!;
      const trimmed = (last.span as string).replace(/[\s\n]+$/, "");
      if (trimmed) {
        entries[entries.length - 1] = { span: trimmed, marked: last.marked };
        break;
      }
      entries.pop();
    }
    if (entries.length === 0) return;
    if (entries.length === 1 && typeof entries[0]!.span === "string") {
      paragraphs.push({ text: entries[0]!.span });
      return;
    }
    const spans: TextSpan[] = [];
    let remapped: Set<number> | undefined;
    entries.forEach((entry, idx) => {
      spans.push(entry.span);
      if (entry.marked) {
        if (!remapped) remapped = new Set<number>();
        remapped.add(idx);
      }
    });
    paragraphs.push({ text: spans, diffSpanIndices: remapped });
  };
  value.forEach((span, origIdx) => {
    if (typeof span !== "string") {
      current.push({
        span,
        marked: Boolean(diffSpanIndices?.has(origIdx)),
      });
      return;
    }
    const parts = span.replace(/\r\n?/g, "\n").split(PARAGRAPH_BREAK_RE);
    const first = parts[0];
    if (first) current.push({ span: first, marked: false });
    for (let i = 1; i < parts.length; i += 1) {
      flush();
      const part = parts[i];
      if (part) current.push({ span: part, marked: false });
    }
  });
  flush();
  return paragraphs.length > 0
    ? paragraphs
    : [{ text: value, diffSpanIndices }];
}

function RichParagraphs({
  text,
  className,
  diffSpanIndices,
  path,
  dataAttr,
}: {
  text: RichText;
  className: string;
  diffSpanIndices?: ReadonlySet<number>;
  path?: string;
  dataAttr?: Record<string, string>;
}) {
  const paragraphs = splitRichTextParagraphsWithIndices(text, diffSpanIndices);
  const pathProps = path ? { [PATH]: path } : undefined;
  if (paragraphs.length === 1) {
    const only = paragraphs[0] ?? { text, diffSpanIndices };
    return (
      <p {...pathProps} {...dataAttr} className={className}>
        <Rich text={only.text} diffSpanIndices={only.diffSpanIndices} />
      </p>
    );
  }
  return (
    <div {...pathProps} {...dataAttr} className="space-y-2">
      {paragraphs.map((paragraph, idx) => (
        <p key={idx} className={className}>
          <Rich
            text={paragraph.text}
            diffSpanIndices={paragraph.diffSpanIndices}
          />
        </p>
      ))}
    </div>
  );
}

function RowDiffPanels() {
  const rowDiff = useContext(RowDiffContext);
  return rowDiff ? <>{rowDiff.renderPanels()}</> : null;
}

function wrapWithRowDiff(
  interactions: DocumentInteractions | null,
  values: readonly (RichText | undefined)[],
  children: ReactNode,
): ReactNode {
  if (!interactions?.wrapRowDiff) return children;
  const files = extractRawRichTextFileRefs(values);
  if (files.length === 0) return children;
  const commitShas = extractRichTextCommitShas(values);
  return interactions.wrapRowDiff({ files, commitShas, children });
}

function Rows({
  block,
  path,
  leadingHeadRule = false,
}: {
  block: Extract<Block, { type: "rows" }>;
  path: string;
  leadingHeadRule?: boolean;
}) {
  const interactions = useContext(DocumentInteractionsContext);
  return (
    <div
      {...{ [PATH]: path }}
      data-doc-rows=""
      data-enhanced-gutter=""
      className="min-w-0"
    >
      {block.title ? (
        <div className="ws-enhanced-head">
          <p className="ws-t-h2 m-0 text-(--ws-accent-muted,var(--muted-foreground)) [text-wrap:balance]">
            <Rich text={block.title} />
          </p>
          <span
            data-leading-rule={leadingHeadRule ? "" : undefined}
            className="ws-enhanced-head-rule"
            aria-hidden="true"
          />
        </div>
      ) : null}
      <KeyValueList labelAlign="end" className="ws-t-detail">
        {block.items.map((item, i) => {
          const mentionIndices = interactions?.wrapRowDiff
            ? firstFileMentionIndices([item.text, item.detail])
            : null;
          const body = (
            <>
              <div className="ws-enhanced-row-lead [text-wrap:pretty]">
                <Rich text={item.text} diffSpanIndices={mentionIndices?.[0]} />
              </div>
              {item.detail ? (
                <div className="ws-enhanced-row-detail ws-t-detail">
                  <RichParagraphs
                    text={item.detail}
                    diffSpanIndices={mentionIndices?.[1]}
                    className="m-0 [text-wrap:pretty]"
                  />
                </div>
              ) : null}
              <RowDiffPanels />
              {interactions?.commitDisclosure?.(`${path}.items[${i}]`)}
            </>
          );
          return (
            <KeyValueRow
              key={i}
              {...{ [PATH]: `${path}.items[${i}]` }}
              label={<Rich text={item.label} />}
            >
              {wrapWithRowDiff(interactions, [item.text, item.detail], body)}
            </KeyValueRow>
          );
        })}
      </KeyValueList>
    </div>
  );
}

function LinksBlock({
  block,
  path,
}: {
  block: Extract<Block, { type: "links" }>;
  path: string;
}) {
  const interactions = useContext(DocumentInteractionsContext);
  const renderChip = (item: LinkItem) => {
    if ("url" in item) {
      const pr = parseExactPullRequestReferenceUrl(item.url);
      if (pr) {
        return (
          <PullRequestRefChip
            pr={pr}
            label={
              isPullRequestRefLabel(item.label, pr) ? undefined : item.label
            }
            chip
          />
        );
      }
      const commit = parseGitHubCommitUrl(item.url);
      if (commit) {
        return (
          <CommitHash
            sha={commit.sha}
            url={commit.url}
            repository={commit.repository}
            label={
              isCommitRefLabel(item.label, commit) ? undefined : item.label
            }
          />
        );
      }
      if (interactions?.url)
        return interactions.url({
          url: item.url,
          label: item.label,
          chip: true,
        });
      return (
        <span
          data-doc-url={item.url}
          className={
            CHIP_CLASS
          } /* slop-ok: 2 Matches RecapCard's Links pill chips */
        >
          <UrlChipLabel label={item.label} />
        </span>
      );
    }
    if (interactions?.file)
      return interactions.file({
        file: item.file,
        label: item.label,
        line: item.line,
        endLine: item.endLine,
        chip: true,
      });
    return (
      <span
        data-doc-file={item.file}
        className={
          CHIP_CLASS
        } /* slop-ok: 2 Matches RecapCard's Links pill chips */
      >
        <FileChipLabel label={item.label} />
      </span>
    );
  };
  return (
    <div
      {...{ [PATH]: path }}
      data-doc-links=""
      data-enhanced-gutter={block.title ? "" : undefined}
      className={`min-w-0${block.title ? " ws-enhanced-gutter-section" : ""}`}
    >
      {block.title ? (
        <p className="ws-enhanced-gutter-title ws-t-h2 m-0 text-(--ws-accent-muted,var(--muted-foreground)) [text-wrap:balance]">
          <Rich text={block.title} />
        </p>
      ) : null}
      <ul
        aria-label={block.title ? plainText(block.title) : "Links"}
        className="m-0 flex min-w-0 list-none flex-wrap gap-1.5 p-0"
      >
        {block.items.map((item, i) => (
          <li
            key={i}
            {...{ [PATH]: `${path}.items[${i}]` }}
            className="min-w-0 max-w-full"
          >
            {renderChip(item)}
          </li>
        ))}
      </ul>
    </div>
  );
}

function CodeBlock({
  block,
  path,
}: {
  block: Extract<Block, { type: "code" }>;
  path: string;
}) {
  const interactions = useContext(DocumentInteractionsContext);
  const copy = interactions?.copyCode
    ? interactions.copyCode(block.code)
    : null;
  return (
    <div
      {...{ [PATH]: path }}
      data-doc-code=""
      className="min-w-0 overflow-hidden rounded-md bg-surface-recessed"
    >
      {block.label || copy ? (
        <div className="flex min-w-0 items-center gap-2 border-b border-border/60 px-3 py-1.5">
          <span className="min-w-0 flex-1 truncate text-[11px] font-medium text-muted-foreground">
            {block.label ? <Rich text={block.label} /> : null}
          </span>
          {copy}
        </div>
      ) : null}
      <pre
        role="region"
        aria-label="Code block"
        data-doc-scroll=""
        tabIndex={0}
        className="m-0 overflow-x-auto px-3 py-2.5 font-mono text-[12px] leading-[18px] text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        <code>{block.code}</code>
      </pre>
    </div>
  );
}

function Checks({
  block,
  path,
}: {
  block: Extract<Block, { type: "checks" }>;
  path: string;
}) {
  const failing = block.items.some((item) => reportsFailure(item.result));
  const qualifier = scopeQualifier(block.scope);
  const summary = block.title
    ? plainText(block.title)
    : checksSummary(block.items, qualifier);
  const folded = foldedTotals(block.items, qualifier);
  return (
    <AnimatedDetails
      {...{ [PATH]: path }}
      data-doc-checks=""
      defaultOpen={failing || undefined}
      className={`group/checks min-w-0 overflow-hidden rounded-lg border ${
        failing ? "border-(--ws-failed-border)" : "border-border"
      }`}
    >
      <summary className="ws-enhanced-disclosure group/checks-summary flex list-none items-baseline gap-2 rounded-lg px-3.5 py-2.5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring group-open/checks:rounded-b-none [&::-webkit-details-marker]:hidden">
        <DisclosureChevron
          className={`${MARK_CLASS} self-start group-hover/checks-summary:text-foreground group-open/checks:rotate-90 group-open/checks:text-foreground`}
        />
        <span
          className={`min-w-0 flex-1 font-medium ${
            failing ? "text-(--ws-failed-text)" : "text-foreground"
          }`}
        >
          {summary}
        </span>
        {folded ? (
          <span
            data-doc-folded-totals=""
            className={`shrink-0 text-muted-foreground ${SECONDARY_CLASS}`}
          >
            {folded}
          </span>
        ) : null}
      </summary>
      {block.scope && !qualifier ? (
        <p
          className={`m-0 px-3.5 pb-1 text-muted-foreground ${SECONDARY_CLASS}`}
        >
          <Rich text={block.scope} />
        </p>
      ) : null}
      <ul className="m-0 list-none divide-y divide-border border-t border-border p-0">
        {block.items.map((item, i) => {
          const status = CHECK_STATUS[item.result];
          return (
            <MarkRow
              as="li"
              key={i}
              {...{ [PATH]: `${path}.items[${i}]` }}
              mark={<StatusMark status={status} />}
              trailing={<StatusWord status={status} />}
              className="px-3.5 py-2"
            >
              <div className={reportsFailure(item.result) ? "font-medium" : ""}>
                <Rich text={item.name} />
              </div>
              {item.totals ? (
                <div
                  className={`mt-0.5 tabular-nums text-muted-foreground ${SECONDARY_CLASS}`}
                >
                  {totalsText(item.totals)}
                </div>
              ) : null}
              {item.detail ? (
                <div
                  className={`mt-0.5 text-muted-foreground ${SECONDARY_CLASS}`}
                >
                  <RichParagraphs
                    text={item.detail}
                    className="m-0 [text-wrap:pretty]"
                  />
                </div>
              ) : null}
            </MarkRow>
          );
        })}
      </ul>
    </AnimatedDetails>
  );
}

function Table({
  block,
  path,
}: {
  block: Extract<Block, { type: "table" }>;
  path: string;
}) {
  const label = block.title ? plainText(block.title) : undefined;
  return (
    <figure {...{ [PATH]: path }} className="m-0 min-w-0">
      {block.title ? (
        <figcaption className="mb-1 font-medium text-foreground">
          <Rich text={block.title} />
        </figcaption>
      ) : null}
      <div
        role="region"
        aria-label={label ?? "Table"}
        tabIndex={0}
        data-doc-scroll=""
        className="min-w-0 overflow-x-auto rounded-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        <table className="w-full border-separate border-spacing-0 text-left">
          <thead>
            <tr>
              {block.columns.map((column, i) => (
                <th
                  key={i}
                  scope="col"
                  className="ws-t-label border-b border-border bg-muted/60 py-2 pr-4 align-bottom font-semibold whitespace-nowrap text-foreground/85 first:rounded-tl-md first:pl-2.5 last:rounded-tr-md last:pr-2.5"
                >
                  <Rich text={column} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {block.rows.map((row, i) => (
              <tr key={i} {...{ [PATH]: `${path}.rows[${i}]` }}>
                {row.map((value, j) => (
                  <td
                    key={j}
                    className={`border-b border-border/80 py-2 pr-4 align-top tabular-nums first:pl-2.5 last:pr-2.5 ${
                      i === block.rows.length - 1 ? "border-b-0" : ""
                    } ${typeof value === "number" ? "whitespace-nowrap" : ""}`}
                  >
                    {typeof value === "number" ? (
                      value.toLocaleString("en-US")
                    ) : (
                      <Rich text={value} inTableCell />
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {block.caption ? (
        <div className="mt-2">
          <RichParagraphs
            text={block.caption}
            className={`m-0 text-muted-foreground ${SECONDARY_CLASS} [text-wrap:pretty]`}
          />
        </div>
      ) : null}
    </figure>
  );
}

/**
 * Blocks in order. The first top-level section's title is the document's
 * headline, in the workstream's color; later top-level sections sit behind a
 * hairline divider with a quieter heading, and a nested section takes a muted
 * subheading.
 */
function Blocks({
  blocks,
  path,
  depth,
}: {
  blocks: readonly Block[];
  path: string;
  depth: number;
}) {
  const headline =
    depth === 0 ? blocks.findIndex((block) => block.type === "section") : -1;
  return (
    <>
      {blocks.map((block, i) => {
        const at = `${path}[${i}]`;
        const data = { [PATH]: at };
        switch (block.type) {
          case "paragraph":
            return (
              <RichParagraphs
                key={i}
                path={at}
                text={block.text}
                className="m-0 [text-wrap:pretty]"
              />
            );
          case "list": {
            const List = block.ordered ? "ol" : "ul";
            return (
              <List
                key={i}
                {...data}
                className={`m-0 space-y-1.5 pl-5 ${block.ordered ? "list-decimal" : "list-disc"}`}
              >
                {block.items.map((item, j) => {
                  const parts = listItemParts(item);
                  return (
                    <li key={j} className="[text-wrap:pretty]">
                      <Rich text={parts.text} />
                      {parts.detail ? (
                        <div
                          className={`mt-0.5 text-muted-foreground ${SECONDARY_CLASS}`}
                        >
                          <RichParagraphs
                            text={parts.detail}
                            className="m-0 [text-wrap:pretty]"
                          />
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </List>
            );
          }
          case "rows":
            return <Rows key={i} block={block} path={at} />;
          case "links":
            return <LinksBlock key={i} block={block} path={at} />;
          case "code":
            return <CodeBlock key={i} block={block} path={at} />;
          case "note":
            return (
              <MarkRow
                key={i}
                {...data}
                data-doc-note=""
                mark={
                  <Glyph
                    path={INFO}
                    className={`${MARK_CLASS} text-(--ws-info-text)`}
                  />
                }
                className="rounded-lg border border-(--ws-info-border) bg-(--ws-info-surface) px-3.5 py-2.5" /* slop-ok: 1 Tom approved this bordered note in the C07 design */
              >
                <RichParagraphs
                  text={block.text}
                  className="m-0 [text-wrap:pretty]"
                />
              </MarkRow>
            );
          case "callout":
            return (
              <div
                key={i}
                {...data}
                data-doc-callout=""
                className="rounded-lg border border-(--ws-info-border) bg-(--ws-info-surface) px-4 py-3" /* slop-ok: 1 Tom approved this bordered callout in the C11 design */
              >
                {block.label ? (
                  <p
                    className={`m-0 font-medium text-(--ws-info-text) ${SECONDARY_CLASS}`}
                  >
                    <Rich text={block.label} />
                  </p>
                ) : null}
                <p className="m-0 text-[15px] font-semibold leading-[22px] text-foreground [text-wrap:pretty]">
                  <Rich text={block.title} />
                </p>
                {block.text ? (
                  <div className="mt-1">
                    <RichParagraphs
                      text={block.text}
                      className="m-0 text-muted-foreground [text-wrap:pretty]"
                    />
                  </div>
                ) : null}
              </div>
            );
          case "checks":
            return <Checks key={i} block={block} path={at} />;
          case "table":
            return <Table key={i} block={block} path={at} />;
          case "section":
            return (
              <section
                key={i}
                {...data}
                className={`flex min-w-0 flex-col gap-3 ${
                  depth === 0 && i > 0 ? "border-t border-border pt-3" : ""
                }`}
              >
                {headline === i ? (
                  <h3 className="ws-workstream-name m-0 text-[16px] font-semibold leading-[23px] tracking-[-0.01em] [text-wrap:balance]">
                    <Rich text={block.title} />
                  </h3>
                ) : depth === 0 ? (
                  <h3 className="m-0 text-[13px] font-semibold leading-[19px] text-foreground">
                    <Rich text={block.title} />
                  </h3>
                ) : (
                  <h4 className="m-0 text-[12px] font-semibold leading-[18px] text-muted-foreground">
                    <Rich text={block.title} />
                  </h4>
                )}
                <Blocks
                  blocks={block.blocks}
                  path={`${at}.blocks`}
                  depth={depth + 1}
                />
              </section>
            );
        }
      })}
    </>
  );
}

const WARNING = "M8 2.5 14 13H2L8 2.5Z M8 6.5v3 M8 11.25v.01";

const FINDING_SEMANTICS: Record<FindingKind, { label: string; tone: string }> =
  {
    bug: { label: "Defect", tone: "text-(--ws-enhanced-tone-failed)" },
    risk: { label: "Risk", tone: "text-(--ws-enhanced-tone-risk)" },
    question: { label: "Question", tone: "text-(--ws-enhanced-tone-info)" },
    fixed: { label: "Fixed", tone: "text-(--ws-enhanced-tone-complete)" },
    win: { label: "Verified", tone: "text-(--ws-enhanced-tone-complete)" },
    cause: { label: "Cause", tone: "text-muted-foreground" },
    gap: { label: "Gap", tone: "text-muted-foreground" },
    change: { label: "Changed", tone: "text-muted-foreground" },
    note: { label: "Note", tone: "text-muted-foreground" },
  };

const HEADING_LABEL_STEMS: Readonly<Record<string, readonly string[]>> = {
  defect: ["defect", "bug", "failure", "error", "blocker"],
  blocker: ["block"],
  risk: ["risk", "watch", "trade-off", "tradeoff", "caveat", "warning"],
  question: ["question", "decision", "open"],
  fixed: ["fixed", "resolved"],
  verified: ["verified", "worked", "passed", "win"],
  cause: ["cause", "why"],
  gap: ["gap", "untested", "deferred", "missing"],
  changed: ["changed", "change", "shipped", "updated"],
  note: ["note", "context"],
};

function headingRepeatsLabel(title: string, label: string): boolean {
  const normalizedTitle = title.toLowerCase();
  const normalizedLabel = label.trim().toLowerCase();
  if (!normalizedLabel) return false;
  if (normalizedTitle.includes(normalizedLabel)) return true;
  const stems = HEADING_LABEL_STEMS[normalizedLabel];
  return Boolean(stems?.some((stem) => normalizedTitle.includes(stem)));
}

export type DocumentAction = {
  label: string;
  onClick?: () => void;
};

export type DocumentCopy = {
  label: string;
  icon: ReactNode;
  /** Absent in the preview, where the button is drawn but does nothing. */
  onClick?: () => void;
};

export type DocumentReadAloud = {
  active: boolean;
  onClick: () => void;
};

export function ReadAloudIcon({
  active,
  className = "size-3 shrink-0",
}: {
  active: boolean;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      {active ? (
        <rect x="3.5" y="3.5" width="9" height="9" rx="1.5" />
      ) : (
        <path d="M4.5 2.5v11l9-5.5z" />
      )}
    </svg>
  );
}

/**
 * What a plan's reader can do. Without it, as in the preview, an open plan is
 * drawn with Approve and its replies, which do nothing.
 */
export type PlanControls = {
  outcome: PlanOutcome | null;
  /** An answer on its way: drawn as sent, with every control disabled. */
  sending: { kind: "approve" } | { kind: "reply"; message: string } | null;
  /** Why the last answer was not sent. */
  error: string | null;
  onApprove: () => void;
  onReply: (message: string) => void;
};

function HeaderAction({ action }: { action: DocumentAction }) {
  return (
    <button
      type="button"
      onClick={action.onClick}
      className="ws-t-control inline-flex min-h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 py-1 whitespace-nowrap text-muted-foreground hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
    >
      {action.label}
    </button>
  );
}

const SEVERITY_TONES: Record<FindingSeverity, { text: string; dot: string }> = {
  high: { text: "text-(--ws-enhanced-tone-failed)", dot: "bg-(--ws-failed)" },
  medium: {
    text: "text-(--ws-enhanced-tone-risk)",
    dot: "bg-(--ws-needs-input)",
  },
  low: { text: "text-muted-foreground", dot: "bg-muted-foreground" },
};

function findingPairLabels(kind: FindingKind): [string, string] {
  if (kind === "question") return ["Options", "Question"];
  if (kind === "gap") return ["What’s missing", "Proposed test"];
  return ["What happens", "Proposed fix"];
}

function FindingSourceChip({ source }: { source: FindingLocation }) {
  const interactions = useContext(DocumentInteractionsContext);
  if ("url" in source) {
    const pr = parseExactPullRequestReferenceUrl(source.url);
    if (pr) {
      return (
        <PullRequestRefChip
          pr={pr}
          label={
            isPullRequestRefLabel(source.label, pr) ? undefined : source.label
          }
          chip
        />
      );
    }
    if (interactions?.url) {
      return (
        <>
          {interactions.url({
            url: source.url,
            label: source.label,
            chip: true,
          })}
        </>
      );
    }
    return (
      <span
        data-doc-url={source.url}
        className={
          CHIP_CLASS
        } /* slop-ok: 2 Matches Workstreams clickable link chip */
      >
        <UrlChipLabel label={source.label} />
      </span>
    );
  }
  const label =
    source.label ?? fileDisplayLabel(source.file, source.line, source.endLine);
  if (interactions?.file) {
    return (
      <>
        {interactions.file({
          file: source.file,
          label,
          line: source.line,
          endLine: source.endLine,
          chip: true,
        })}
      </>
    );
  }
  return (
    <span
      data-doc-file={source.file}
      className={
        CHIP_CLASS
      } /* slop-ok: 2 Matches Workstreams clickable file chip */
    >
      <FileChipLabel label={label} />
    </span>
  );
}

function ListModule({
  mod,
  path,
}: {
  mod: Extract<EnhancedResponseModule, { type: "list" }>;
  path: string;
}) {
  const interactions = useContext(DocumentInteractionsContext);
  const List = mod.ordered ? "ol" : "ul";
  return (
    <div
      {...{ [PATH]: path }}
      data-doc-list=""
      data-enhanced-gutter={mod.title ? "" : undefined}
      className={`min-w-0${mod.title ? " ws-enhanced-gutter-section" : ""}`}
    >
      {mod.title ? (
        <p className="ws-enhanced-gutter-title ws-t-h2 m-0 text-(--ws-accent-muted,var(--muted-foreground)) [text-wrap:balance]">
          <Rich text={mod.title} />
        </p>
      ) : null}
      <List
        className={`m-0 min-w-0 max-w-[58ch] space-y-2 pl-4 text-foreground marker:text-muted-foreground ${
          mod.ordered ? "list-decimal marker:tabular-nums" : "list-disc"
        }`}
      >
        {mod.items.map((item, i) => {
          const parts = listItemParts(item);
          const primary = mod.ordered
            ? stripLeadingNumber(parts.text)
            : parts.text;
          const mentionIndices = interactions?.wrapRowDiff
            ? firstFileMentionIndices([primary, parts.detail])
            : null;
          const body = (
            <>
              {parts.detail ? (
                <span className="font-medium text-foreground">
                  <Rich text={primary} diffSpanIndices={mentionIndices?.[0]} />
                </span>
              ) : (
                <Rich text={primary} diffSpanIndices={mentionIndices?.[0]} />
              )}
              {parts.detail ? (
                <div className="ws-t-detail mt-0.5 text-muted-foreground">
                  <RichParagraphs
                    text={parts.detail}
                    diffSpanIndices={mentionIndices?.[1]}
                    className="m-0 [text-wrap:pretty]"
                  />
                </div>
              ) : null}
              <RowDiffPanels />
              {interactions?.commitDisclosure?.(`${path}.items[${i}]`)}
            </>
          );
          return (
            <li
              key={i}
              {...{ [PATH]: `${path}.items[${i}]` }}
              className="ws-t-body [text-wrap:pretty]"
            >
              {wrapWithRowDiff(interactions, [primary, parts.detail], body)}
            </li>
          );
        })}
      </List>
    </div>
  );
}

function ProseModule({
  mod,
  path,
}: {
  mod: Extract<EnhancedResponseModule, { type: "prose" }>;
  path: string;
}) {
  const interactions = useContext(DocumentInteractionsContext);
  return (
    <div
      {...{ [PATH]: path }}
      data-doc-prose=""
      data-enhanced-gutter={mod.title ? "" : undefined}
      className={`ws-enhanced-prose min-w-0${mod.title ? " ws-enhanced-gutter-section" : ""}`}
    >
      {mod.title ? (
        <h4 className="ws-enhanced-gutter-title ws-enhanced-prose-title ws-t-h2 m-0 text-(--ws-accent-muted,var(--muted-foreground)) [text-wrap:balance]">
          <Rich text={mod.title} />
        </h4>
      ) : null}
      <div className="ws-enhanced-prose-body flex min-w-0 max-w-(--ws-measure-prose) flex-col gap-3 text-foreground">
        {mod.blocks.map((entry, bIdx) => {
          const blockPath = `${path}.blocks[${bIdx}]`;
          if (entry.type === "paragraph") {
            const mentionIndices = interactions?.wrapRowDiff
              ? firstFileMentionIndices([entry.text])
              : null;
            const body = (
              <>
                <RichParagraphs
                  text={entry.text}
                  diffSpanIndices={mentionIndices?.[0]}
                  className="ws-t-body m-0 [text-wrap:pretty]"
                />
                <RowDiffPanels />
                {interactions?.commitDisclosure?.(blockPath)}
              </>
            );
            return (
              <div key={bIdx} {...{ [PATH]: blockPath }} className="min-w-0">
                {wrapWithRowDiff(interactions, [entry.text], body)}
              </div>
            );
          }
          const List = entry.ordered ? "ol" : "ul";
          return (
            <List
              key={bIdx}
              {...{ [PATH]: blockPath }}
              className={`m-0 space-y-1.5 pl-4 text-foreground marker:text-muted-foreground ${
                entry.ordered ? "list-decimal marker:tabular-nums" : "list-disc"
              }`}
            >
              {entry.items.map((item, i) => {
                const parts = listItemParts(item);
                const primary = entry.ordered
                  ? stripLeadingNumber(parts.text)
                  : parts.text;
                const mentionIndices = interactions?.wrapRowDiff
                  ? firstFileMentionIndices([primary, parts.detail])
                  : null;
                const itemPath = `${blockPath}.items[${i}]`;
                const body = (
                  <>
                    {parts.detail ? (
                      <span className="font-medium text-foreground">
                        <Rich
                          text={primary}
                          diffSpanIndices={mentionIndices?.[0]}
                        />
                      </span>
                    ) : (
                      <Rich
                        text={primary}
                        diffSpanIndices={mentionIndices?.[0]}
                      />
                    )}
                    {parts.detail ? (
                      <div className="ws-t-detail mt-0.5 text-muted-foreground">
                        <RichParagraphs
                          text={parts.detail}
                          diffSpanIndices={mentionIndices?.[1]}
                          className="m-0 [text-wrap:pretty]"
                        />
                      </div>
                    ) : null}
                    <RowDiffPanels />
                    {interactions?.commitDisclosure?.(itemPath)}
                  </>
                );
                return (
                  <li
                    key={i}
                    {...{ [PATH]: itemPath }}
                    className="ws-t-body [text-wrap:pretty]"
                  >
                    {wrapWithRowDiff(
                      interactions,
                      [primary, parts.detail],
                      body,
                    )}
                  </li>
                );
              })}
            </List>
          );
        })}
      </div>
    </div>
  );
}

type FindingRailMode = "kind" | "num" | "none";

function resolveFindingRail(
  items: readonly FindingItem[],
  ordered: boolean,
  sectionTitle: string,
): FindingRailMode {
  const allPlainNotes = items.every(
    (item) => item.kind === "note" && !item.label?.trim(),
  );
  if (!allPlainNotes) {
    const labels = items.map(
      (item) => item.label?.trim() || FINDING_SEMANTICS[item.kind].label,
    );
    const distinct = new Set(labels);
    const redundantWithHeading = Boolean(
      distinct.size === 1 &&
      labels[0] &&
      headingRepeatsLabel(sectionTitle, labels[0]),
    );
    if (distinct.size > 1 || (!ordered && !redundantWithHeading)) {
      return "kind";
    }
  }
  return ordered ? "num" : "none";
}

function isUntitledContinuationBlock(block: FindingBlock | undefined): boolean {
  return Boolean(
    block &&
    (block.type === "list" || block.type === "paragraph") &&
    !block.title,
  );
}

function FindingDetailBlock({
  block,
  path,
  continued = false,
  fallbackTitle,
}: {
  block: FindingBlock;
  path: string;
  continued?: boolean;
  fallbackTitle?: string;
}) {
  if (block.type === "excerpt") {
    return <ExcerptModule mod={block} path={path} embedded />;
  }
  const heading = block.title ? (
    <Rich text={block.title} />
  ) : fallbackTitle ? (
    fallbackTitle
  ) : null;
  const containerClass = continued
    ? "px-4 pb-3 pt-0"
    : "border-t border-border/60 px-4 py-3 first:border-t-0";

  if (block.type === "paragraph") {
    return (
      <div {...{ [PATH]: path }} className={containerClass}>
        {heading ? (
          <h4 className="ws-t-label m-0 mb-1 font-semibold text-muted-foreground">
            {heading}
          </h4>
        ) : null}
        <RichParagraphs
          text={block.text}
          className="ws-t-detail m-0 max-w-[58ch] text-foreground [text-wrap:pretty]"
        />
      </div>
    );
  }
  if (block.type === "rows") {
    return (
      <div
        {...{ [PATH]: path }}
        data-doc-finding-rows=""
        className={containerClass}
      >
        {heading ? (
          <h4 className="ws-t-label m-0 mb-1.5 font-semibold text-muted-foreground">
            {heading}
          </h4>
        ) : null}
        <KeyValueList labelWidth="wide" className="ws-t-detail">
          {block.items.map((row, idx) => (
            <KeyValueRow
              key={idx}
              {...{ [PATH]: `${path}.items[${idx}]` }}
              label={<Rich text={row.label} />}
            >
              <div className="text-foreground [text-wrap:pretty]">
                <Rich text={row.text} />
              </div>
              {row.detail ? (
                <div className="mt-0.5 text-muted-foreground">
                  <RichParagraphs
                    text={row.detail}
                    className="m-0 [text-wrap:pretty]"
                  />
                </div>
              ) : null}
            </KeyValueRow>
          ))}
        </KeyValueList>
      </div>
    );
  }
  const List = block.ordered ? "ol" : "ul";
  return (
    <div {...{ [PATH]: path }} className={containerClass}>
      {heading ? (
        <h4 className="ws-t-label m-0 mb-1.5 font-semibold text-muted-foreground">
          {heading}
        </h4>
      ) : null}
      <List
        className={`ws-t-detail m-0 max-w-[58ch] space-y-1.5 pl-4 text-foreground marker:text-muted-foreground ${
          block.ordered ? "list-decimal marker:tabular-nums" : "list-disc"
        }`}
      >
        {block.items.map((entry, idx) => {
          const parts = listItemParts(entry);
          const primary = block.ordered
            ? stripLeadingNumber(parts.text)
            : parts.text;
          return (
            <li key={idx} className="[text-wrap:pretty]">
              {parts.detail ? (
                <span className="font-medium text-foreground">
                  <Rich text={primary} />
                </span>
              ) : (
                <Rich text={primary} />
              )}
              {parts.detail ? (
                <div className="mt-0.5 text-muted-foreground">
                  <RichParagraphs
                    text={parts.detail}
                    className="m-0 [text-wrap:pretty]"
                  />
                </div>
              ) : null}
            </li>
          );
        })}
      </List>
    </div>
  );
}

function FindingDetailSheet({
  item,
  path,
}: {
  item: FindingItem;
  path: string;
}) {
  const sources = item.sources ?? [];
  const blocks = item.blocks ?? [];
  const v = item.verification;
  const [detailHeading, actionHeading] = findingPairLabels(item.kind);
  const hasFooter = Boolean(sources.length > 0 || v?.summary || v?.proof);
  const detailFollowedByUntitled =
    Boolean(item.detail) && isUntitledContinuationBlock(blocks[0]);

  return (
    <div
      className="overflow-hidden rounded-lg border border-border/70 bg-surface-recessed" /* slop-ok: 2 Recessed finding proof sheet matching Workstreams Surface */
    >
      {v?.note ? (
        <div
          data-doc-finding-verification-note=""
          className="ws-t-label border-b border-border/60 bg-(--ws-needs-input-surface) px-4 py-2 text-muted-foreground [text-wrap:pretty]"
        >
          <Rich text={v.note} />
        </div>
      ) : null}
      {item.detail ? (
        <div
          className={detailFollowedByUntitled ? "px-4 pb-2 pt-3" : "px-4 py-3"}
        >
          <h4 className="ws-t-label m-0 mb-1 font-semibold text-muted-foreground">
            {detailHeading}
          </h4>
          <RichParagraphs
            text={item.detail}
            className="ws-t-detail m-0 max-w-[58ch] text-foreground [text-wrap:pretty]"
          />
        </div>
      ) : null}
      {blocks.map((block, bIdx) => {
        const prevIsBand =
          bIdx === 0
            ? Boolean(item.detail)
            : blocks[bIdx - 1]?.type !== "excerpt";
        const continued = prevIsBand && isUntitledContinuationBlock(block);
        const fallbackTitle =
          bIdx === 0 && !item.detail && block.type !== "excerpt"
            ? detailHeading
            : undefined;
        return (
          <FindingDetailBlock
            key={bIdx}
            block={block}
            path={`${path}.blocks[${bIdx}]`}
            continued={continued}
            fallbackTitle={fallbackTitle}
          />
        );
      })}
      {item.action ? (
        <div className="border-t border-border/60 bg-background/50 px-4 py-3 first:border-t-0">
          <h4 className="ws-t-label m-0 mb-1 font-semibold text-muted-foreground">
            {actionHeading}
          </h4>
          <RichParagraphs
            text={item.action}
            className="ws-t-detail m-0 max-w-[58ch] text-foreground [text-wrap:pretty]"
          />
        </div>
      ) : null}
      {hasFooter ? (
        <div className="flex flex-col gap-2 border-t border-border/60 px-4 py-2.5 first:border-t-0">
          {sources.length > 0 ? (
            <div
              data-doc-finding-sources=""
              className="flex flex-wrap items-center gap-1.5"
            >
              {sources.map((src, sIdx) => (
                <FindingSourceChip key={sIdx} source={src} />
              ))}
            </div>
          ) : null}
          {v?.summary || v?.proof ? (
            v.proof ? (
              <AnimatedDetails
                data-doc-finding-proof=""
                className="group/proof min-w-0"
              >
                <summary className="ws-t-label inline-flex cursor-pointer list-none items-center gap-1.5 text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                  <DisclosureChevron className="size-3 text-current group-open/proof:rotate-90" />
                  <span>
                    {v.summary
                      ? `Verification and provenance (${v.summary})`
                      : "Verification and provenance"}
                  </span>
                </summary>
                <div className="mt-2">
                  <RichParagraphs
                    text={v.proof}
                    className="ws-t-detail m-0 max-w-[58ch] text-muted-foreground [text-wrap:pretty]"
                  />
                </div>
              </AnimatedDetails>
            ) : (
              <p className="ws-t-label m-0 text-muted-foreground">
                {v.summary}
              </p>
            )
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function findingHasExpand(item: FindingItem): boolean {
  const v = item.verification;
  return Boolean(
    item.detail ||
    (item.blocks?.length ?? 0) > 0 ||
    item.action ||
    (item.sources?.length ?? 0) > 0 ||
    v?.note ||
    v?.summary ||
    v?.proof,
  );
}

function FindingRow({
  item,
  index,
  path,
  rail,
  nested = false,
}: {
  item: FindingItem;
  index: number;
  path: string;
  rail: FindingRailMode;
  nested?: boolean;
}) {
  const semantic = FINDING_SEMANTICS[item.kind];
  const label = item.label?.trim() || semantic.label;
  const hasExpand = findingHasExpand(item);
  const v = item.verification;

  const stackNode = (
    <span className="flex min-w-0 flex-col gap-0.5">
      <span
        className={
          nested
            ? "ws-t-body font-medium text-foreground [text-wrap:pretty]"
            : "ws-enhanced-finding-summary [text-wrap:pretty]"
        }
      >
        <Rich text={item.summary} />
      </span>
      {item.glance ? (
        <span className="ws-finding-glance ws-t-detail max-w-[58ch] text-muted-foreground [text-wrap:pretty]">
          <Rich text={item.glance} />
        </span>
      ) : null}
    </span>
  );

  const chevronNode = hasExpand ? (
    <DisclosureChevron className="group-hover/finding-summary:text-foreground group-open/finding:rotate-90 group-open/finding:text-foreground" />
  ) : null;

  const flagNode = v?.flag ? (
    <span
      data-doc-finding-flag=""
      className="ws-finding-flag ws-t-label whitespace-nowrap text-muted-foreground"
    >
      {v.flag}
    </span>
  ) : null;

  const hasTrailing = Boolean(flagNode || chevronNode);
  const trailingNode = hasTrailing ? (
    <span
      className={`inline-flex shrink-0 self-start items-center gap-2.5 ${
        nested ? "h-(--ws-t-body-lh)" : "h-(--ws-t-lead-row-lh)"
      }`}
    >
      {flagNode}
      {chevronNode}
    </span>
  ) : null;

  if (nested) {
    const sheet = hasExpand ? (
      <div data-doc-finding-sheet="" className="ws-finding-nested-detail pb-3">
        <FindingDetailSheet item={item} path={path} />
      </div>
    ) : null;

    return (
      <li
        {...{ [PATH]: path }}
        className="border-b border-border/60 last:border-b-0"
      >
        {hasExpand ? (
          <AnimatedDetails className="group/finding">
            <summary
              data-trailing={hasTrailing ? "true" : undefined}
              data-interactive="true"
              className="ws-finding-nested-row group/finding-summary list-none py-2.5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring [&::-webkit-details-marker]:hidden"
            >
              <span className="min-w-0">{stackNode}</span>
              {trailingNode}
            </summary>
            {sheet}
          </AnimatedDetails>
        ) : (
          <div
            data-trailing={hasTrailing ? "true" : undefined}
            className="ws-finding-nested-row py-2.5"
          >
            <span className="min-w-0">{stackNode}</span>
            {trailingNode}
          </div>
        )}
      </li>
    );
  }

  // Top-level row aligned to enhanced response's 8rem right-aligned left margin.
  const marginNode =
    rail === "kind" ? (
      <span
        data-doc-finding-label=""
        className={`ws-finding-label inline-flex ${semantic.tone}`}
      >
        {label}
      </span>
    ) : rail === "num" ? (
      <span
        data-doc-finding-num=""
        className="ws-finding-label inline-flex tabular-nums text-muted-foreground"
      >
        {index + 1}
      </span>
    ) : (
      <span aria-hidden="true" />
    );

  const sheet = hasExpand ? (
    <div data-doc-finding-sheet="" className="ws-finding-detail pb-4">
      <FindingDetailSheet item={item} path={path} />
    </div>
  ) : null;

  return (
    <li {...{ [PATH]: path }}>
      {hasExpand ? (
        <AnimatedDetails className="group/finding">
          <summary
            data-rail={rail}
            data-trailing={hasTrailing ? "true" : undefined}
            data-interactive="true"
            className="ws-finding-row group/finding-summary list-none py-2.5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring [&::-webkit-details-marker]:hidden"
          >
            {marginNode}
            <span className="min-w-0">{stackNode}</span>
            {trailingNode}
          </summary>
          {sheet}
        </AnimatedDetails>
      ) : (
        <div
          data-rail={rail}
          data-trailing={hasTrailing ? "true" : undefined}
          className="ws-finding-row py-2.5"
        >
          {marginNode}
          <span className="min-w-0">{stackNode}</span>
          {trailingNode}
        </div>
      )}
    </li>
  );
}

function FindingGroupRow({
  group,
  path,
  sectionSeverity,
  forceOpen,
}: {
  group: FindingGroup;
  path: string;
  sectionSeverity?: FindingSeverity;
  forceOpen: boolean | null;
}) {
  const [open, setOpen] = useState(() =>
    forceOpen !== null ? forceOpen : group.collapsed === false,
  );
  const [prevForceOpen, setPrevForceOpen] = useState(forceOpen);
  if (prevForceOpen !== forceOpen) {
    setPrevForceOpen(forceOpen);
    if (forceOpen !== null) setOpen(forceOpen);
  }

  const countTone = sectionSeverity
    ? SEVERITY_TONES[sectionSeverity].text
    : "text-muted-foreground";

  return (
    <li
      {...{ [PATH]: path }}
      data-doc-finding-group=""
      className="border-b border-border/60 last:border-b-0"
    >
      <AnimatedDetails
        className="group/fgroup"
        open={open}
        onOpenChange={setOpen}
      >
        <summary className="ws-finding-group-summary group/fgroup-summary list-none py-2.5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
          <span className="flex min-w-0 max-w-[60ch] flex-col gap-0.5">
            <span className="ws-enhanced-finding-summary [text-wrap:pretty]">
              <Rich text={group.title} />
            </span>
            {group.summary ? (
              <span className="ws-t-detail text-muted-foreground [text-wrap:pretty]">
                <Rich text={group.summary} />
              </span>
            ) : null}
          </span>
          <span className="inline-flex shrink-0 items-center gap-2.5">
            <span
              className={`ws-t-label font-semibold tabular-nums ${countTone}`}
            >
              {group.items.length}
            </span>
            <DisclosureChevron className="group-hover/fgroup-summary:text-foreground group-open/fgroup:rotate-90 group-open/fgroup:text-foreground" />
          </span>
        </summary>
        <ul className="m-0 list-none pb-2 pl-4 pr-0">
          {group.items.map((item, j) => (
            <FindingRow
              key={j}
              item={item}
              index={j}
              path={`${path}.items[${j}]`}
              rail="none"
              nested
            />
          ))}
        </ul>
      </AnimatedDetails>
    </li>
  );
}

function FindingSectionView({
  section,
  path,
  first,
  hideHeadRule = false,
  leadingHeadRule = false,
}: {
  section: FindingSection;
  path: string;
  first: boolean;
  hideHeadRule?: boolean;
  leadingHeadRule?: boolean;
}) {
  const [expandAll, setExpandAll] = useState<boolean | null>(null);
  const titleText = section.title ? plainText(section.title) : "";
  const severityTone = section.severity
    ? SEVERITY_TONES[section.severity]
    : null;
  const groups = section.groups ?? [];
  const rawItems = section.items ?? [];

  const hasNonFixed = rawItems.some((item) => item.kind !== "fixed");
  const primaryItems = hasNonFixed
    ? rawItems.filter((item) => item.kind !== "fixed")
    : rawItems;
  const settledFixed = hasNonFixed
    ? rawItems.filter((item) => item.kind === "fixed")
    : [];

  const rail =
    primaryItems.length > 0
      ? resolveFindingRail(primaryItems, Boolean(section.ordered), titleText)
      : "none";
  const List = section.ordered ? "ol" : "ul";

  return (
    <div
      {...{ [PATH]: path }}
      data-doc-finding-section=""
      className={first ? "min-w-0" : "mt-5 min-w-0"}
    >
      {section.title || groups.length > 1 ? (
        <div className="ws-enhanced-head">
          {section.title ? (
            <p className="ws-t-h2 m-0 text-(--ws-accent-muted,var(--muted-foreground)) [text-wrap:balance]">
              {severityTone ? (
                <span
                  aria-hidden="true"
                  className={`mr-1.5 inline-block size-1.5 -translate-y-[0.06em] rounded-full align-middle ${severityTone.dot}`}
                />
              ) : null}
              <Rich text={section.title} />
            </p>
          ) : (
            <span />
          )}
          <div className="flex min-w-0 items-center gap-3">
            {hideHeadRule ? null : (
              <span
                data-leading-rule={leadingHeadRule ? "" : undefined}
                className="ws-enhanced-head-rule flex-1"
                aria-hidden="true"
              />
            )}
            {groups.length > 1 ? (
              <button
                type="button"
                aria-expanded={expandAll === true}
                data-doc-findings-toggle-all=""
                onClick={() => setExpandAll((prev) => !(prev === true))}
                className="ws-t-control mb-1 ml-auto shrink-0 cursor-pointer rounded-md px-1.5 py-0.5 text-muted-foreground transition-colors duration-150 hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                {expandAll === true ? "Collapse all" : "Expand all"}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
      <div className="ws-layout-container w-full">
        {groups.length > 0 ? (
          <ul className="ws-enhanced-spine m-0 list-none p-0">
            {groups.map((group, gIdx) => (
              <FindingGroupRow
                key={gIdx}
                group={group}
                path={`${path}.groups[${gIdx}]`}
                sectionSeverity={section.severity}
                forceOpen={expandAll}
              />
            ))}
          </ul>
        ) : (
          <List className="ws-enhanced-gutter-list">
            {primaryItems.map((item, i) => (
              <FindingRow
                key={i}
                item={item}
                index={i}
                path={`${path}.items[${i}]`}
                rail={rail}
              />
            ))}
          </List>
        )}
      </div>
      {settledFixed.length > 0 ? (
        <ul
          data-doc-findings-settled=""
          className="ws-enhanced-gutter-list mt-1"
        >
          {settledFixed.map((item, i) => (
            <li key={i}>
              <div className="ws-finding-row py-2.5">
                <span className="ws-finding-label inline-flex text-(--ws-enhanced-tone-complete)">
                  {item.label?.trim() || "Fixed"}
                </span>
                <span className="ws-t-detail max-w-[58ch] text-muted-foreground [text-wrap:pretty]">
                  <Rich text={item.summary} />
                </span>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function FindingAppendicesBar({
  appendices,
  path,
}: {
  appendices: readonly FindingAppendix[];
  path: string;
}) {
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const [renderedIdx, setRenderedIdx] = useState<number | null>(null);
  if (activeIdx !== null && activeIdx !== renderedIdx) {
    setRenderedIdx(activeIdx);
  }
  const active = activeIdx !== null ? (appendices[activeIdx] ?? null) : null;
  const shown = renderedIdx !== null ? (appendices[renderedIdx] ?? null) : null;

  return (
    <div
      {...{ [PATH]: path }}
      data-doc-finding-appendices=""
      className="ws-enhanced-spine mt-4 border-t border-border/60 pt-3"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {appendices.map((app, i) => {
          const isOpen = activeIdx === i;
          return (
            <button
              key={i}
              type="button"
              aria-expanded={isOpen}
              data-doc-finding-appendix-trigger={String(i)}
              onClick={() => setActiveIdx((prev) => (prev === i ? null : i))}
              className={`ws-t-label -ml-1.5 inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-1 transition-colors duration-150 hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring ${
                isOpen
                  ? "bg-surface-recessed text-foreground"
                  : "text-muted-foreground"
              }`}
            >
              <DisclosureChevron
                open={isOpen}
                className="size-3 text-current"
              />
              <span>{app.label}</span>
            </button>
          );
        })}
      </div>
      <AnimatedCollapse open={active !== null}>
        {shown ? (
          <AnimatedHeight watchKey={renderedIdx ?? "closed"}>
            <div
              key={renderedIdx ?? "closed"}
              data-doc-finding-appendix-panel=""
              className="ws-doc-fade-in ws-t-detail mt-2.5 rounded-lg border border-border/70 bg-surface-recessed px-3.5 py-3 text-foreground"
            >
              {shown.summary ? (
                <div className="mb-2">
                  <RichParagraphs
                    text={shown.summary}
                    className="m-0 max-w-[58ch] text-muted-foreground [text-wrap:pretty]"
                  />
                </div>
              ) : null}
              {shown.paragraphs?.length ? (
                <div className="flex max-w-[58ch] flex-col gap-2 text-muted-foreground">
                  {shown.paragraphs.map((p, pIdx) => (
                    <RichParagraphs
                      key={pIdx}
                      text={p}
                      className="m-0 [text-wrap:pretty]"
                    />
                  ))}
                </div>
              ) : null}
              {shown.items?.length ? (
                <ul className="m-0 max-h-72 list-none divide-y divide-border/50 overflow-y-auto p-0">
                  {shown.items.map((entry, eIdx) => (
                    <li key={eIdx} className="py-1.5 first:pt-0 last:pb-0">
                      <div className="min-w-0">
                        <div className="[text-wrap:pretty]">
                          <Rich text={entry.text} />
                        </div>
                        {entry.detail ? (
                          <div className="mt-0.5 text-muted-foreground">
                            <RichParagraphs
                              text={entry.detail}
                              className="m-0 [text-wrap:pretty]"
                            />
                          </div>
                        ) : null}
                        {entry.source ? (
                          <div className="mt-1">
                            <FindingSourceChip source={entry.source} />
                          </div>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </AnimatedHeight>
        ) : null}
      </AnimatedCollapse>
    </div>
  );
}

/**
 * A proportional severity hairline only shows a split when at least two
 * severity buckets are non-zero; a single-bucket bar (especially 100% low in
 * `bg-border`) draws a solid 3px horizontal line.
 */
function hasSeverityDistribution(
  dist: FindingsEnhancedResponseModule["distribution"],
): dist is NonNullable<FindingsEnhancedResponseModule["distribution"]> {
  if (!dist) return false;
  const nonZeroBuckets =
    Number(dist.high > 0) + Number(dist.medium > 0) + Number(dist.low > 0);
  return nonZeroBuckets >= 2;
}

type LeadingBodyRule = "distribution" | "head" | null;

function leadingBodyRule(
  modules: readonly EnhancedResponseModule[],
): LeadingBodyRule {
  const first = modules[0];
  if (!first) return null;
  if (first.type === "rows") {
    return first.title ? "head" : null;
  }
  if (first.type === "findings") {
    if (hasSeverityDistribution(first.distribution)) return "distribution";
    const firstSection = first.sections[0];
    if (
      firstSection &&
      (firstSection.title || (firstSection.groups?.length ?? 0) > 1)
    ) {
      return "head";
    }
  }
  return null;
}

function FindingsModule({
  mod,
  path,
  leadingHeadRule = false,
}: {
  mod: FindingsEnhancedResponseModule;
  path: string;
  leadingHeadRule?: boolean;
}) {
  const dist = mod.distribution;
  const showDistribution = hasSeverityDistribution(dist);
  const distTotal = showDistribution ? dist.high + dist.medium + dist.low : 0;

  return (
    <div
      {...{ [PATH]: path }}
      data-doc-findings=""
      data-enhanced-gutter=""
      className="min-w-0"
    >
      {showDistribution ? (
        <div
          data-doc-finding-distribution=""
          aria-label={`${dist.high} High, ${dist.medium} Medium, ${dist.low} Low`}
          className="ws-finding-rule ws-enhanced-spine mb-5"
        >
          {dist.high > 0 ? (
            <span
              className="min-w-2 bg-(--ws-failed)"
              style={{ width: `${(dist.high / distTotal) * 100}%` }}
            />
          ) : null}
          {dist.medium > 0 ? (
            <span
              className="min-w-1.5 bg-(--ws-needs-input)"
              style={{ width: `${(dist.medium / distTotal) * 100}%` }}
            />
          ) : null}
          {dist.low > 0 ? (
            <span
              className="flex-1 bg-border"
              style={{ width: `${(dist.low / distTotal) * 100}%` }}
            />
          ) : null}
        </div>
      ) : null}
      {mod.sections.map((section, i) => (
        <FindingSectionView
          key={i}
          section={section}
          path={`${path}.sections[${i}]`}
          first={i === 0}
          hideHeadRule={i === 0 && showDistribution}
          leadingHeadRule={i === 0 && !showDistribution && leadingHeadRule}
        />
      ))}
      {mod.appendices?.length ? (
        <FindingAppendicesBar
          appendices={mod.appendices}
          path={`${path}.appendices`}
        />
      ) : null}
    </div>
  );
}

function EnhancedResponseChecksModule({
  mod,
  path,
}: {
  mod: Extract<EnhancedResponseModule, { type: "checks" }>;
  path: string;
}) {
  const failing = mod.items.some((item) => reportsFailure(item.result));
  const qualifier = scopeQualifier(mod.scope);
  const summary = mod.title
    ? plainText(mod.title)
    : checksSummary(mod.items, qualifier);
  const folded = foldedTotals(mod.items, qualifier);
  return (
    <AnimatedDetails
      {...{ [PATH]: path }}
      data-doc-checks=""
      data-enhanced-boxed=""
      defaultOpen={failing || undefined}
      className="group/checks min-w-0 overflow-hidden rounded-lg border border-border"
    >
      <summary className="ws-enhanced-disclosure group/checks-summary ws-t-body flex list-none items-center gap-2 rounded-lg px-3 py-2 font-medium focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring group-open/checks:rounded-b-none [&::-webkit-details-marker]:hidden">
        <DisclosureChevron className="group-hover/checks-summary:text-foreground group-open/checks:rotate-90 group-open/checks:text-foreground" />
        <span
          className={`min-w-0 flex-1 ${
            failing ? "text-(--ws-failed-text)" : "text-foreground"
          }`}
        >
          {summary}
        </span>
        {folded ? (
          <span
            data-doc-folded-totals=""
            className="ws-t-detail shrink-0 font-normal tabular-nums text-muted-foreground"
          >
            {folded}
          </span>
        ) : null}
      </summary>
      {mod.scope && !qualifier ? (
        <p className="ws-t-detail m-0 px-3 pb-1.5 text-muted-foreground">
          <Rich text={mod.scope} />
        </p>
      ) : null}
      <ul className="m-0 list-none border-t border-border/60 p-0">
        {mod.items.map((item, i) => {
          const passed = item.result === "passed";
          const failed = item.result === "failed";
          const blocked = item.result === "blocked";
          const glyph = passed ? "✓" : failed ? "✕" : blocked ? "!" : "–";
          const glyphClass = passed
            ? "text-(--ws-complete-text) font-semibold"
            : failed
              ? "text-(--ws-failed-text) font-semibold"
              : blocked
                ? "text-(--ws-needs-input-text) font-semibold"
                : "text-muted-foreground";
          const ariaLabel = CHECK_STATUS[item.result].word;
          return (
            <MarkRow
              as="li"
              key={i}
              {...{ [PATH]: `${path}.items[${i}]` }}
              mark={
                <span
                  role="img"
                  aria-label={ariaLabel}
                  className={`text-center ${glyphClass}`}
                >
                  {glyph}
                </span>
              }
              className="ws-t-detail border-b border-border/60 px-3 py-2 last:border-b-0"
            >
              <strong className="font-medium text-foreground">
                <Rich text={item.name} />
              </strong>
              {item.totals ? (
                <span className="mt-0.5 block tabular-nums text-muted-foreground">
                  {totalsText(item.totals)}
                </span>
              ) : null}
              {item.detail ? (
                <div className="mt-0.5 text-muted-foreground">
                  <RichParagraphs
                    text={item.detail}
                    className="m-0 [text-wrap:pretty]"
                  />
                </div>
              ) : null}
            </MarkRow>
          );
        })}
      </ul>
    </AnimatedDetails>
  );
}

function ComparisonModule({
  mod,
  path,
}: {
  mod: Extract<EnhancedResponseModule, { type: "comparison" }>;
  path: string;
}) {
  const label = mod.title ? plainText(mod.title) : "Comparison";
  return (
    <figure
      {...{ [PATH]: path }}
      data-doc-comparison=""
      data-enhanced-gutter={mod.title ? "" : undefined}
      data-gutter-align={mod.title ? "start" : undefined}
      className={`m-0 min-w-0${mod.title ? " ws-enhanced-gutter-section" : ""}`}
    >
      {mod.title ? (
        <figcaption className="ws-enhanced-gutter-title m-0">
          <span className="ws-t-h2 block text-(--ws-accent-muted,var(--muted-foreground)) [text-wrap:balance]">
            <Rich text={mod.title} />
          </span>
        </figcaption>
      ) : null}
      <div className="min-w-0">
        <div
          role="region"
          aria-label={label}
          tabIndex={0}
          data-doc-scroll=""
          className="min-w-0 overflow-x-auto rounded-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <table className="ws-t-detail w-full border-separate border-spacing-0 text-left">
            <thead>
              <tr>
                {mod.columns.map((column, i) => (
                  <th
                    key={i}
                    scope="col"
                    className="ws-t-label border-b border-border bg-muted/60 py-2 pr-4 align-bottom font-semibold whitespace-nowrap text-foreground/85 first:rounded-tl-md first:pl-2.5 last:rounded-tr-md last:pr-2.5"
                  >
                    <Rich text={column} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {mod.rows.map((row, i) => (
                <tr
                  key={i}
                  {...{ [PATH]: `${path}.rows[${i}]` }}
                  data-recommended={row.recommended ? "" : undefined}
                  className={
                    row.recommended
                      ? "bg-[var(--ws-accent-surface,color-mix(in_oklab,var(--ws-info)_8%,transparent))]"
                      : undefined
                  }
                >
                  {row.cells.map((value, j) => (
                    <td
                      key={j}
                      className={`border-b border-border/80 py-2 pr-4 align-top tabular-nums first:pl-2.5 last:pr-2.5 ${
                        i === mod.rows.length - 1 ? "border-b-0" : ""
                      } ${
                        row.recommended
                          ? `font-semibold text-foreground ${
                              i === mod.rows.length - 1
                                ? "first:rounded-bl-md last:rounded-br-md"
                                : ""
                            }`
                          : "text-foreground/85"
                      } ${typeof value === "number" ? "whitespace-nowrap" : ""}`}
                    >
                      {typeof value === "number" ? (
                        value.toLocaleString("en-US")
                      ) : (
                        <Rich text={value} inTableCell />
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {mod.note ? (
          <div className="mt-1.5">
            <RichParagraphs
              text={mod.note}
              className="ws-t-detail m-0 max-w-[58ch] text-muted-foreground [text-wrap:pretty]"
            />
          </div>
        ) : null}
      </div>
    </figure>
  );
}

function stripLeadingNumber(text: RichText): RichText {
  if (typeof text === "string") return text.replace(/^\s*\d+[.)]\s+/, "");
  if (text.length > 0 && typeof text[0] === "string") {
    const cleaned = text[0].replace(/^\s*\d+[.)]\s+/, "");
    return cleaned === text[0] ? text : [cleaned, ...text.slice(1)];
  }
  return text;
}

function ReviewModule({
  mod,
  path,
}: {
  mod: Extract<EnhancedResponseModule, { type: "review" }>;
  path: string;
}) {
  return (
    <div
      {...{ [PATH]: path }}
      data-doc-review=""
      data-enhanced-gutter=""
      className="ws-t-body ws-enhanced-gutter-section min-w-0"
    >
      <p className="ws-enhanced-gutter-title ws-t-h2 m-0 text-(--ws-accent-muted,var(--muted-foreground)) [text-wrap:balance]">
        {mod.title ? <Rich text={mod.title} /> : "Review"}
      </p>
      <ol className="ws-enhanced-steps m-0 min-w-0 max-w-(--ws-measure-prose) list-decimal space-y-1.5 pl-4 text-foreground marker:tabular-nums marker:text-muted-foreground">
        {mod.items.map((step, i) => (
          <li
            key={i}
            {...{ [PATH]: `${path}.items[${i}]` }}
            className="[text-wrap:pretty]"
          >
            <Rich text={stripLeadingNumber(step)} />
          </li>
        ))}
      </ol>
    </div>
  );
}

function DiscussionModule({
  mod,
  path,
}: {
  mod: Extract<EnhancedResponseModule, { type: "discussion" }>;
  path: string;
}) {
  return (
    <AnimatedDetails
      {...{ [PATH]: path }}
      data-doc-discussion=""
      data-enhanced-divided=""
      className="group/discussion min-w-0"
    >
      <summary className="ws-enhanced-disclosure group/discussion-summary ws-t-h3 flex list-none items-center gap-1.5 py-1 pr-2 text-(--ws-enhanced-ws,var(--foreground)) focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <DisclosureChevron className="text-(--ws-enhanced-ws,var(--muted-foreground)) group-hover/discussion-summary:text-(--ws-enhanced-ws,var(--foreground)) group-open/discussion:rotate-90 group-open/discussion:text-(--ws-enhanced-ws,var(--foreground))" />
        <span className="[text-wrap:balance]">
          {mod.title ? <Rich text={mod.title} /> : "Discussion"}
        </span>
      </summary>
      <div className="ws-t-body mt-2.5 flex flex-col gap-3 text-foreground">
        {mod.paragraphs?.length ? (
          <div className="flex max-w-[58ch] flex-col gap-3">
            {mod.paragraphs.map((paragraph, i) => (
              <RichParagraphs
                key={i}
                path={`${path}.paragraphs[${i}]`}
                text={paragraph}
                className="m-0 [text-wrap:pretty]"
              />
            ))}
          </div>
        ) : null}
        {mod.items?.length ? (
          <div className="max-w-[66ch]">
            <KeyValueList labelWidth="wide" className="ws-t-detail">
              {mod.items.map((item, i) => (
                <KeyValueRow
                  key={i}
                  {...{ [PATH]: `${path}.items[${i}]` }}
                  label={<Rich text={item.label} />}
                >
                  <div className="[text-wrap:pretty]">
                    <Rich text={item.text} />
                  </div>
                  {item.detail ? (
                    <div className="mt-0.5 text-muted-foreground">
                      <RichParagraphs
                        text={item.detail}
                        className="m-0 [text-wrap:pretty]"
                      />
                    </div>
                  ) : null}
                </KeyValueRow>
              ))}
            </KeyValueList>
          </div>
        ) : null}
      </div>
    </AnimatedDetails>
  );
}

function DecisionsModule({
  mod,
  path,
}: {
  mod: Extract<EnhancedResponseModule, { type: "decisions" }>;
  path: string;
}) {
  const interactions = useContext(DocumentInteractionsContext);
  const groupId = useId();
  const [selected, setSelected] = useState<Readonly<Record<number, number>>>(
    {},
  );
  const [drafted, setDrafted] = useState(false);
  const lastDraftRef = useRef<string | null>(null);

  const handleSelect = (itemIndex: number, optionIndex: number) => {
    const nextSelected = { ...selected, [itemIndex]: optionIndex };
    setSelected(nextSelected);
    if (!interactions?.draftReply) return;
    const parts: string[] = [];
    mod.items.forEach((item, idx) => {
      const chosen = nextSelected[idx];
      if (chosen !== undefined) {
        const opt = item.options[chosen];
        if (opt?.replyText.trim()) parts.push(opt.replyText.trim());
      }
    });
    const nextDraft = parts.join("\n");
    if (!nextDraft) return;
    if (interactions.draftReply(nextDraft, lastDraftRef.current)) {
      lastDraftRef.current = nextDraft;
      setDrafted(true);
    }
  };

  return (
    <div
      {...{ [PATH]: path }}
      data-doc-decisions=""
      data-enhanced-gutter=""
      className="ws-enhanced-decisions ws-enhanced-gutter-section min-w-0"
    >
      <h4 className="ws-enhanced-gutter-title ws-t-h2 m-0 text-(--ws-accent-muted,var(--muted-foreground)) [text-wrap:balance]">
        {mod.title ? <Rich text={mod.title} /> : "Decisions"}
      </h4>
      <div className="flex min-w-0 max-w-(--ws-measure-prose) flex-col gap-4">
        {mod.intro ? (
          <RichParagraphs
            path={`${path}.intro`}
            text={mod.intro}
            className="ws-t-body m-0 text-muted-foreground [text-wrap:pretty]"
          />
        ) : null}
        {mod.items.map((item, itemIndex) => {
          const promptId = `${groupId}-q-${itemIndex}`;
          const chosen = selected[itemIndex];
          const primaryPrompt =
            mod.items.length > 1
              ? stripLeadingNumber(item.prompt)
              : item.prompt;
          return (
            <div
              key={itemIndex}
              {...{ [PATH]: `${path}.items[${itemIndex}]` }}
              className="min-w-0"
            >
              <p
                id={promptId}
                className="ws-t-body m-0 font-medium text-foreground [text-wrap:pretty]"
              >
                {mod.items.length > 1 ? (
                  <span className="mr-1.5 tabular-nums text-muted-foreground">
                    {itemIndex + 1}.
                  </span>
                ) : null}
                <Rich text={primaryPrompt} />
              </p>
              <RadioGroup
                aria-labelledby={promptId}
                value={chosen !== undefined ? String(chosen) : ""}
                onValueChange={(value) => {
                  const idx = Number.parseInt(value, 10);
                  if (Number.isInteger(idx) && idx >= 0) {
                    handleSelect(itemIndex, idx);
                  }
                }}
                className="mt-2 gap-1"
              >
                {item.options.map((option, optIndex) => {
                  const optId = `${promptId}-opt-${optIndex}`;
                  const isSelected = chosen === optIndex;
                  return (
                    <label
                      key={optIndex}
                      htmlFor={optId}
                      {...{
                        [PATH]: `${path}.items[${itemIndex}].options[${optIndex}]`,
                      }}
                      data-doc-decision-option=""
                      data-selected={isSelected ? "" : undefined}
                      className="ws-enhanced-decision-option -mx-2.5 flex cursor-pointer items-start gap-2.5 rounded-md px-2.5 py-2 transition-colors"
                    >
                      <NeutralRadioGroupItem
                        id={optId}
                        value={String(optIndex)}
                        className="mt-0.5 shrink-0 shadow-none"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline justify-between gap-2">
                          <span className="ws-t-body font-medium text-foreground [text-wrap:pretty]">
                            <Rich text={option.label} />
                          </span>
                          {option.recommended ? (
                            <span className="ws-t-label shrink-0 text-(--ws-accent-muted,var(--muted-foreground))">
                              Recommended
                            </span>
                          ) : null}
                        </span>
                        {option.description ? (
                          <span className="ws-t-detail mt-0.5 block text-muted-foreground [text-wrap:pretty]">
                            <Rich text={option.description} />
                          </span>
                        ) : null}
                      </span>
                    </label>
                  );
                })}
              </RadioGroup>
            </div>
          );
        })}
        <AnimatedCollapse open={drafted}>
          <p
            role="status"
            aria-live="polite"
            data-doc-decisions-status=""
            className="ws-t-label m-0 text-muted-foreground"
          >
            Added to reply draft
          </p>
        </AnimatedCollapse>
      </div>
    </div>
  );
}

/** Word-wraps a short label into at most `maxLines` lines for SVG flow boxes. */
function wrapSvgText(
  text: string,
  maxChars: number,
  maxLines = 2,
): readonly string[] {
  const clean = text.trim().replace(/\s+/g, " ");
  if (clean.length <= maxChars || maxLines <= 1) return [clean];
  const words = clean.split(" ");
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    if (!current) {
      current = word;
      continue;
    }
    if (current.length + 1 + word.length <= maxChars) {
      current = `${current} ${word}`;
    } else if (lines.length + 1 < maxLines) {
      lines.push(current);
      current = word;
    } else {
      current = `${current} ${word}`;
    }
  }
  if (current) lines.push(current);
  return lines;
}

type LaidOutFlowStep = {
  x: number;
  y: number;
  w: number;
  h: number;
  lines: readonly string[];
  emphasize: boolean;
};

type LaidOutFlowExit = {
  midY: number;
  labelY: number;
  labelLines: readonly string[];
  detailY: number;
  detailLines: readonly string[];
  curvePath: string;
};

type LaidOutFlowLane = {
  label: string;
  labelY: number;
  tone: VisualTone;
  steps: readonly LaidOutFlowStep[];
  arrows: readonly { x1: number; x2: number; y: number }[];
  exits: readonly LaidOutFlowExit[];
  exitTextX: number;
};

const FLOW_SVG_WIDTH = 680;

function layoutFlowSvg(lanes: readonly FlowLane[]): {
  height: number;
  lanes: readonly LaidOutFlowLane[];
} {
  const PAD_X = 2;
  const ARROW_GAP = 26;
  const EXIT_CURVE_W = 36;
  const EXIT_COL_W = 224;
  const LANE_GAP = 24;
  const LABEL_TO_BODY = 20;

  let cursorY = 4;
  const laidOut: LaidOutFlowLane[] = [];

  for (const lane of lanes) {
    const tone: VisualTone = lane.tone ?? "neutral";
    const hasExits = Boolean(lane.exits?.length);
    const stepAreaW = hasExits
      ? FLOW_SVG_WIDTH - PAD_X * 2 - EXIT_CURVE_W - EXIT_COL_W
      : FLOW_SVG_WIDTH - PAD_X * 2;
    const stepCount = lane.steps.length;
    const availBoxW = Math.max(
      120,
      stepAreaW - Math.max(0, stepCount - 1) * ARROW_GAP,
    );
    const maxLineChars = Math.max(
      12,
      Math.min(26, Math.floor((availBoxW / stepCount - 10) / 5.9)),
    );
    const wrappedSteps = lane.steps.map((step) =>
      wrapSvgText(plainText(step), maxLineChars, 2),
    );
    const maxStepLines = wrappedSteps.reduce(
      (max, lines) => Math.max(max, lines.length),
      1,
    );
    const boxH = maxStepLines > 1 ? 44 : 34;

    const rawWidths = wrappedSteps.map((lines) => {
      const longest = lines.reduce((m, l) => Math.max(m, l.length), 0);
      return Math.min(220, Math.max(88, Math.round(longest * 6.7 + 26)));
    });
    const rawSum = rawWidths.reduce((s, w) => s + w, 0);
    const scale = rawSum > availBoxW ? availBoxW / rawSum : 1;
    const widths = rawWidths.map((w) => Math.floor(w * scale));

    const exitEntries = (lane.exits ?? []).map((exit) => {
      const labelLines = wrapSvgText(plainText(exit.label), 38, 2);
      const detailLines = exit.detail
        ? wrapSvgText(plainText(exit.detail), 42, 2)
        : [];
      const rowH =
        labelLines.length * 14 +
        (detailLines.length > 0 ? detailLines.length * 13 + 2 : 0) +
        6;
      return { labelLines, detailLines, rowH };
    });
    const exitsH =
      exitEntries.length > 0
        ? exitEntries.reduce((s, e) => s + e.rowH, 0) +
          (exitEntries.length - 1) * 4
        : 0;

    const labelY = cursorY + 12;
    const bodyTop = cursorY + LABEL_TO_BODY;
    const bodyH = Math.max(boxH, exitsH);
    const boxTop = bodyTop + Math.round((bodyH - boxH) / 2);
    const boxMidY = boxTop + boxH / 2;

    const steps: LaidOutFlowStep[] = [];
    const arrows: { x1: number; x2: number; y: number }[] = [];
    let x = PAD_X;
    for (let i = 0; i < stepCount; i++) {
      const w = widths[i]!;
      steps.push({
        x,
        y: boxTop,
        w,
        h: boxH,
        lines: wrappedSteps[i]!,
        emphasize: hasExits && i === stepCount - 1,
      });
      if (i > 0) {
        const prev = steps[i - 1]!;
        arrows.push({
          x1: prev.x + prev.w,
          x2: x - 2,
          y: boxMidY,
        });
      }
      x += w + ARROW_GAP;
    }

    const lastStep = steps[steps.length - 1]!;
    const exitStartX = lastStep.x + lastStep.w;
    const exitEndX = exitStartX + EXIT_CURVE_W - 2;
    const exitTextX = exitEndX + 8;

    const exits: LaidOutFlowExit[] = [];
    let exitCursor = bodyTop + Math.round((bodyH - exitsH) / 2);
    const exitCount = exitEntries.length;
    exitEntries.forEach((entry, idx) => {
      const midY = exitCursor + entry.rowH / 2;
      const spread =
        exitCount <= 1
          ? 0
          : (idx / (exitCount - 1) - 0.5) * Math.min(18, boxH * 0.48);
      const startY = Math.round((boxMidY + spread) * 10) / 10;
      const ctrlOffset = Math.round(EXIT_CURVE_W * 0.5);
      const curvePath =
        Math.abs(startY - midY) < 1
          ? `M ${exitStartX} ${startY} L ${exitEndX} ${midY}`
          : `M ${exitStartX} ${startY} C ${exitStartX + ctrlOffset} ${startY}, ${exitEndX - ctrlOffset} ${midY}, ${exitEndX} ${midY}`;
      const labelYPos = exitCursor + 13;
      const detailYPos = labelYPos + entry.labelLines.length * 14 + 1;
      exits.push({
        midY,
        labelY: labelYPos,
        labelLines: entry.labelLines,
        detailY: detailYPos,
        detailLines: entry.detailLines,
        curvePath,
      });
      exitCursor += entry.rowH + 4;
    });

    laidOut.push({
      label: plainText(lane.label),
      labelY,
      tone,
      steps,
      arrows,
      exits,
      exitTextX,
    });
    cursorY = bodyTop + bodyH + LANE_GAP;
  }

  return {
    height: Math.max(60, cursorY - LANE_GAP + 6),
    lanes: laidOut,
  };
}

function FlowModule({
  mod,
  path,
}: {
  mod: Extract<EnhancedResponseModule, { type: "flow" }>;
  path: string;
}) {
  const rawId = useId();
  const markerBase = `ws-flow-${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const layout = useMemo(() => layoutFlowSvg(mod.lanes), [mod.lanes]);
  const ariaSummary = useMemo(
    () =>
      mod.lanes
        .map((lane) => {
          const base = `${plainText(lane.label)}: ${lane.steps.map(plainText).join(" -> ")}`;
          if (!lane.exits?.length) return base;
          return `${base} (exits: ${lane.exits.map((e) => plainText(e.label)).join(", ")})`;
        })
        .join("; "),
    [mod.lanes],
  );
  const usedTones = useMemo(() => {
    const set = new Set<VisualTone>(["neutral"]);
    for (const lane of layout.lanes) set.add(lane.tone);
    return [...set];
  }, [layout.lanes]);

  return (
    <div
      {...{ [PATH]: path }}
      data-doc-flow=""
      data-enhanced-gutter={mod.title ? "" : undefined}
      className={`ws-enhanced-flow min-w-0${mod.title ? " ws-enhanced-gutter-section" : ""}`}
    >
      {mod.title ? (
        <h4 className="ws-enhanced-gutter-title ws-t-h2 m-0 text-(--ws-accent-muted,var(--muted-foreground)) [text-wrap:balance]">
          <Rich text={mod.title} />
        </h4>
      ) : null}
      <div className="flex min-w-0 flex-col gap-3">
        {mod.intro ? (
          <RichParagraphs
            path={`${path}.intro`}
            text={mod.intro}
            className="ws-t-body m-0 max-w-(--ws-measure-prose) text-muted-foreground [text-wrap:pretty]"
          />
        ) : null}
        <div className="ws-enhanced-flow-well rounded-md bg-surface-recessed/50 px-4 py-3.5">
          <svg
            className="ws-enhanced-flow-svg block h-auto w-full"
            viewBox={`0 0 ${FLOW_SVG_WIDTH} ${layout.height}`}
            role="img"
            aria-label={ariaSummary}
          >
            <defs>
              {usedTones.map((tone) => (
                <marker
                  key={tone}
                  id={`${markerBase}-${tone}`}
                  data-ws-vis-tone={tone}
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path
                    d="M 1 1 L 8 5 L 1 9 z"
                    className="ws-enhanced-flow-arrow-head"
                  />
                </marker>
              ))}
            </defs>
            {layout.lanes.map((lane, lIdx) => (
              <g
                key={lIdx}
                data-doc-flow-lane={String(lIdx)}
                data-ws-vis-tone={lane.tone}
              >
                <text
                  x="2"
                  y={lane.labelY}
                  fontSize="11.5"
                  fontWeight="600"
                  className="ws-enhanced-flow-lane-label"
                >
                  {lane.label}
                </text>
                {lane.arrows.map((arrow, aIdx) => (
                  <line
                    key={aIdx}
                    x1={arrow.x1}
                    y1={arrow.y}
                    x2={arrow.x2}
                    y2={arrow.y}
                    strokeWidth="1.35"
                    className="ws-enhanced-flow-connector"
                    markerEnd={`url(#${markerBase}-${lane.tone})`}
                  />
                ))}
                {lane.steps.map((step, sIdx) => {
                  const centerX = step.x + step.w / 2;
                  const firstLineY =
                    step.lines.length > 1
                      ? step.y + step.h / 2 - 4
                      : step.y + step.h / 2 + 4;
                  return (
                    <g key={sIdx}>
                      <rect
                        x={step.x}
                        y={step.y}
                        width={step.w}
                        height={step.h}
                        rx="6"
                        strokeWidth={step.emphasize ? "1.35" : "1"}
                        className={
                          step.emphasize
                            ? "ws-enhanced-flow-box ws-enhanced-flow-box-emphasis"
                            : "ws-enhanced-flow-box"
                        }
                      />
                      <text
                        x={centerX}
                        y={firstLineY}
                        textAnchor="middle"
                        fontSize="11.5"
                        fontWeight={step.emphasize ? "600" : "500"}
                        className={
                          step.emphasize
                            ? "ws-enhanced-flow-step-text ws-enhanced-flow-step-emphasis"
                            : "ws-enhanced-flow-step-text"
                        }
                      >
                        {step.lines.map((line, li) => (
                          <tspan key={li} x={centerX} dy={li === 0 ? 0 : 14}>
                            {line}
                          </tspan>
                        ))}
                      </text>
                    </g>
                  );
                })}
                {lane.exits.map((exit, eIdx) => (
                  <g key={eIdx}>
                    <path
                      d={exit.curvePath}
                      fill="none"
                      strokeWidth="1.25"
                      className="ws-enhanced-flow-exit-curve"
                      markerEnd={`url(#${markerBase}-neutral)`}
                    />
                    <text
                      x={lane.exitTextX}
                      y={exit.labelY}
                      fontSize="11.5"
                      className="ws-enhanced-flow-exit-label"
                    >
                      {exit.labelLines.map((line, li) => (
                        <tspan
                          key={li}
                          x={lane.exitTextX}
                          dy={li === 0 ? 0 : 14}
                        >
                          {line}
                        </tspan>
                      ))}
                    </text>
                    {exit.detailLines.length > 0 ? (
                      <text
                        x={lane.exitTextX}
                        y={exit.detailY}
                        fontSize="10.5"
                        className="ws-enhanced-flow-exit-detail"
                      >
                        {exit.detailLines.map((line, li) => (
                          <tspan
                            key={li}
                            x={lane.exitTextX}
                            dy={li === 0 ? 0 : 13}
                          >
                            {line}
                          </tspan>
                        ))}
                      </text>
                    ) : null}
                  </g>
                ))}
              </g>
            ))}
          </svg>
          <div className="ws-enhanced-flow-compact flex-col gap-4">
            {mod.lanes.map((lane, lIdx) => {
              const tone: VisualTone = lane.tone ?? "neutral";
              return (
                <div
                  key={lIdx}
                  data-ws-vis-tone={tone}
                  className="flex min-w-0 flex-col gap-1.5"
                >
                  <div className="ws-enhanced-vis-text ws-t-label font-semibold">
                    <Rich text={lane.label} />
                  </div>
                  <ol className="m-0 flex list-none flex-col gap-1 p-0">
                    {lane.steps.map((step, sIdx) => (
                      <li key={sIdx} className="flex flex-col gap-1">
                        {sIdx > 0 ? (
                          <span
                            aria-hidden="true"
                            className="ws-enhanced-vis-text pl-2.5 text-[11px] leading-none"
                          >
                            ↓
                          </span>
                        ) : null}
                        <span className="ws-enhanced-vis-pill ws-t-detail block rounded-md border px-2.5 py-1.5">
                          <Rich text={step} />
                        </span>
                      </li>
                    ))}
                  </ol>
                  {lane.exits?.length ? (
                    <ul className="m-0 mt-1 flex list-none flex-col gap-1 border-l border-border pl-3">
                      {lane.exits.map((exit, eIdx) => (
                        <li key={eIdx} className="ws-t-detail text-foreground">
                          <span>
                            <Rich text={exit.label} />
                          </span>
                          {exit.detail ? (
                            <span className="ws-t-label block text-muted-foreground">
                              <Rich text={exit.detail} />
                            </span>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

function BarsModule({
  mod,
  path,
}: {
  mod: Extract<EnhancedResponseModule, { type: "bars" }>;
  path: string;
}) {
  return (
    <div
      {...{ [PATH]: path }}
      data-doc-bars=""
      data-enhanced-gutter={mod.title ? "" : undefined}
      className={`ws-enhanced-bars min-w-0${mod.title ? " ws-enhanced-gutter-section" : ""}`}
    >
      {mod.title ? (
        <h4 className="ws-enhanced-gutter-title ws-t-h2 m-0 text-(--ws-accent-muted,var(--muted-foreground)) [text-wrap:balance]">
          <Rich text={mod.title} />
        </h4>
      ) : null}
      <div className="flex min-w-0 max-w-(--ws-measure-prose) flex-col gap-4">
        {mod.intro ? (
          <RichParagraphs
            path={`${path}.intro`}
            text={mod.intro}
            className="ws-t-body m-0 text-muted-foreground [text-wrap:pretty]"
          />
        ) : null}
        {mod.items.map((item, i) => {
          const total = item.segments.reduce((sum, s) => sum + s.count, 0);
          const itemLabelPlain = plainText(item.label);
          const itemSummaryPlain = item.summary ? plainText(item.summary) : "";
          const isDiscrete =
            total <= 6 &&
            item.segments.every(
              (s) =>
                Number.isInteger(s.count) &&
                s.count >= 1 &&
                plainText(s.label).length <= 14,
            );
          const ariaLabel = `${itemLabelPlain}${itemSummaryPlain ? ` (${itemSummaryPlain})` : ""}: ${item.segments
            .map((s) => {
              const pct = total > 0 ? Math.round((s.count / total) * 100) : 0;
              return `${plainText(s.label)} ${s.count} (${pct}%)`;
            })
            .join(", ")}`;
          return (
            <div
              key={i}
              {...{ [PATH]: `${path}.items[${i}]` }}
              data-doc-bar-item=""
              data-bar-mode={isDiscrete ? "slots" : "strip"}
              className="min-w-0"
            >
              <div className="mb-1.5 flex items-baseline justify-between gap-2">
                <span className="ws-t-body font-medium text-foreground [text-wrap:pretty]">
                  <Rich text={item.label} />
                </span>
                {item.summary ? (
                  <span className="ws-t-label shrink-0 tabular-nums text-muted-foreground">
                    <Rich text={item.summary} />
                  </span>
                ) : null}
              </div>
              {isDiscrete ? (
                <div
                  role="img"
                  aria-label={ariaLabel}
                  className="grid gap-1"
                  style={{
                    gridTemplateColumns: `repeat(${total}, minmax(0, 1fr))`,
                  }}
                >
                  {item.segments.flatMap((seg, sIdx) => {
                    const tone: VisualTone = seg.tone ?? "neutral";
                    return Array.from({ length: seg.count }, (_, cIdx) => (
                      <div
                        key={`${sIdx}-${cIdx}`}
                        data-doc-bar-cell=""
                        data-ws-vis-tone={tone}
                        className="ws-enhanced-vis-pill ws-t-label flex h-7 min-w-0 items-center justify-center truncate rounded-md border px-1.5 font-medium"
                      >
                        <span className="truncate">
                          <Rich text={seg.label} />
                        </span>
                      </div>
                    ));
                  })}
                </div>
              ) : (
                <>
                  <div
                    role="img"
                    aria-label={ariaLabel}
                    className="flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full bg-surface-recessed"
                  >
                    {item.segments.map((seg, sIdx) => {
                      const tone: VisualTone = seg.tone ?? "neutral";
                      return (
                        <div
                          key={sIdx}
                          data-doc-bar-segment=""
                          data-ws-vis-tone={tone}
                          className="ws-enhanced-bar-fill h-full min-w-1 first:rounded-l-full last:rounded-r-full"
                          style={{ flexGrow: seg.count, flexBasis: 0 }}
                        />
                      );
                    })}
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
                    {item.segments.map((seg, sIdx) => {
                      const tone: VisualTone = seg.tone ?? "neutral";
                      const pct =
                        total > 0 ? Math.round((seg.count / total) * 100) : 0;
                      const segPlain = plainText(seg.label);
                      return (
                        <span
                          key={sIdx}
                          data-ws-vis-tone={tone}
                          className="ws-t-label inline-flex items-center gap-1.5 text-muted-foreground"
                        >
                          <span
                            aria-hidden="true"
                            className="ws-enhanced-bar-fill inline-block size-2 shrink-0 rounded-xs"
                          />
                          <span className="text-foreground">
                            <Rich text={seg.label} />
                          </span>
                          {!segPlain.includes("%") ? (
                            <span className="tabular-nums">{pct}%</span>
                          ) : null}
                        </span>
                      );
                    })}
                  </div>
                </>
              )}
              {item.caption ? (
                <div className="mt-1.5">
                  <RichParagraphs
                    path={`${path}.items[${i}].caption`}
                    text={item.caption}
                    className="ws-t-label m-0 text-muted-foreground [text-wrap:pretty]"
                  />
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export const SYNTAX_TOKEN_CLASS: Record<SyntaxTokenKind, string | undefined> = {
  plain: undefined,
  kw: "text-(--ws-syn-kw)",
  fn: "text-(--ws-syn-fn)",
  str: "text-(--ws-syn-str)",
  num: "text-(--ws-syn-num)",
  type: "text-(--ws-syn-type)",
  attr: "text-(--ws-syn-attr)",
  tag: "text-(--ws-syn-tag)",
  comment: "text-(--ws-syn-comment) italic",
};

const EXCERPT_ANNOTATION_STYLE: Record<
  ExcerptAnnotationTone,
  { lineBg: string; bandBg: string; marker: string; glyph: string }
> = {
  bug: {
    lineBg: "bg-(--ws-failed-surface)",
    bandBg: "bg-(--ws-failed-surface) text-foreground/90",
    marker: "text-(--ws-failed-text)",
    glyph: "●",
  },
  warning: {
    lineBg: "bg-(--ws-needs-input-surface)",
    bandBg: "bg-(--ws-needs-input-surface) text-foreground/90",
    marker: "text-(--ws-needs-input-text)",
    glyph: "!",
  },
  info: {
    lineBg: "bg-(--ws-info-surface)",
    bandBg: "bg-(--ws-info-surface) text-foreground/90",
    marker: "text-(--ws-info-text)",
    glyph: "·",
  },
  win: {
    lineBg: "bg-(--ws-complete-surface)",
    bandBg: "bg-(--ws-complete-surface) text-foreground/90",
    marker: "text-(--ws-complete-text)",
    glyph: "✓",
  },
};

function HighlightedCodeLine({
  text,
  family,
}: {
  text: string;
  family: HighlightFamily;
}) {
  const tokens = tokenizeCodeLine(text, family);
  if (tokens.length === 0) return <> </>;
  return (
    <>
      {tokens.map((token, i) => {
        const cls = SYNTAX_TOKEN_CLASS[token.kind];
        return cls ? (
          <span key={i} data-syn={token.kind} className={cls}>
            {token.text}
          </span>
        ) : (
          <span key={i}>{token.text}</span>
        );
      })}
    </>
  );
}

function annotationCovering(
  annotations: readonly ExcerptAnnotation[] | undefined,
  lineNumber: number,
): ExcerptAnnotation | undefined {
  return annotations?.find(
    (ann) => lineNumber >= ann.line && lineNumber <= (ann.endLine ?? ann.line),
  );
}

function annotationsEndingAt(
  annotations: readonly ExcerptAnnotation[] | undefined,
  lineNumber: number,
): readonly ExcerptAnnotation[] {
  if (!annotations) return [];
  return annotations.filter((ann) => (ann.endLine ?? ann.line) === lineNumber);
}

function ExcerptAnnotationBand({
  annotation,
  indentClass,
}: {
  annotation: ExcerptAnnotation;
  indentClass: string;
}) {
  const style = EXCERPT_ANNOTATION_STYLE[annotation.tone ?? "info"];
  return (
    <div
      data-doc-annotation={annotation.tone ?? "info"}
      data-doc-annotation-line={String(annotation.line)}
      className={`ws-t-detail my-0.5 flex items-baseline gap-2 border-y border-border/60 py-1.5 pr-3 ${indentClass} font-sans whitespace-normal ${style.bandBg}`}
    >
      <span
        aria-hidden="true"
        className={`shrink-0 font-semibold ${style.marker}`}
      >
        {style.glyph}
      </span>
      <span className="min-w-0 [text-wrap:pretty]">
        <Rich text={annotation.text} />
      </span>
    </div>
  );
}

/** Number of lines shown in a long open code excerpt before fading out. */
export const CODE_EXCERPT_PEEK_LINES = 9;
/** Minimum line count before an open code excerpt folds behind a peek toggle. */
export const CODE_EXCERPT_FOLD_MIN_LINES = 14;

function ExcerptModule({
  mod,
  path,
  embedded = false,
}: {
  mod: Extract<EnhancedResponseModule, { type: "excerpt" }>;
  path: string;
  embedded?: boolean;
}) {
  const interactions = useContext(DocumentInteractionsContext);
  const format = mod.format ?? "code";
  const copyText = excerptCopyText(mod);
  const copy = interactions?.copyCode ? interactions.copyCode(copyText) : null;
  const sourceFile = mod.source && "file" in mod.source ? mod.source : null;
  const sourceUrl = mod.source && "url" in mod.source ? mod.source : null;
  const family = resolveHighlightFamily(mod.language, sourceFile?.file);
  const baseLine = mod.startLine ?? sourceFile?.line ?? 1;
  const collapsed = mod.collapsed === true;
  const detailsRef = useRef<HTMLDetailsElement | null>(null);
  const summaryRef = useRef<HTMLElement | null>(null);
  const rawCode = mod.code ?? "";
  const codeLines =
    format === "code" ? rawCode.replace(/\r\n/g, "\n").split("\n") : null;
  const totalCodeLines = codeLines?.length ?? 0;
  const canPeek =
    format === "code" &&
    !collapsed &&
    totalCodeLines >= CODE_EXCERPT_FOLD_MIN_LINES;
  const [expanded, setExpanded] = useState(false);
  const isPeeking = canPeek && !expanded;

  const diffRows =
    format === "diff"
      ? buildExcerptDiffRows({
          code: mod.code,
          before: mod.before,
          after: mod.after,
          startLine: baseLine,
        })
      : null;
  const diffStats = diffRows
    ? diffRows.reduce(
        (acc, row) => {
          if (row.kind === "add") acc.additions += 1;
          else if (row.kind === "remove") acc.deletions += 1;
          return acc;
        },
        { additions: 0, deletions: 0 },
      )
    : null;

  const headerContent = (
    <>
      <span className="ws-t-label min-w-0 flex-1 truncate text-(--ws-enhanced-ws,var(--muted-foreground))">
        <Rich text={mod.label} />
      </span>
      {format === "code" && (canPeek || (collapsed && totalCodeLines > 1)) ? (
        <span className="ws-t-label shrink-0 tabular-nums text-muted-foreground">
          {totalCodeLines.toLocaleString("en-US")} lines
        </span>
      ) : null}
      {collapsed && diffStats ? (
        <Diffstat
          additions={diffStats.additions}
          deletions={diffStats.deletions}
          className="flex gap-1 font-[family-name:inherit] font-medium"
        />
      ) : null}
      {sourceFile ? (
        <span
          role="presentation"
          className="ws-t-label min-w-0 max-w-[50%] truncate"
          onClick={collapsed ? (event) => event.stopPropagation() : undefined}
        >
          <InlineFileLink
            file={sourceFile.file}
            label={
              sourceFile.label ??
              fileDisplayLabel(
                sourceFile.file,
                sourceFile.line,
                sourceFile.endLine,
              )
            }
            line={sourceFile.line}
            endLine={sourceFile.endLine}
          />
        </span>
      ) : sourceUrl ? (
        <span
          role="presentation"
          className="ws-t-label min-w-0 max-w-[50%] truncate"
          onClick={collapsed ? (event) => event.stopPropagation() : undefined}
        >
          <InlineUrlLink url={sourceUrl.url} label={sourceUrl.label} />
        </span>
      ) : null}
      {copy ? (
        collapsed ? (
          <span
            role="presentation"
            className="hidden group-open/excerpt:inline-flex"
            onClick={(event) => event.stopPropagation()}
          >
            {copy}
          </span>
        ) : (
          copy
        )
      ) : null}
    </>
  );

  const wrap = (body: ReactNode, attrs: Record<string, string>): ReactNode => {
    if (embedded) {
      return (
        <div
          {...{ [PATH]: path, ...attrs }}
          data-doc-excerpt=""
          data-doc-excerpt-format={format}
          className="ws-finding-sheet-excerpt min-w-0 overflow-hidden"
        >
          <div className="flex min-w-0 items-center gap-2 border-b border-border/60 px-3 py-1.5">
            {headerContent}
          </div>
          {body}
        </div>
      );
    }
    if (collapsed) {
      return (
        <AnimatedDetails
          ref={detailsRef}
          {...{ [PATH]: path, ...attrs }}
          data-doc-excerpt=""
          data-doc-excerpt-format={format}
          data-doc-excerpt-collapsed=""
          data-enhanced-boxed=""
          onKeyDown={(event) => {
            if (event.key === "Escape" && detailsRef.current?.open) {
              event.stopPropagation();
              detailsRef.current.open = false;
              summaryRef.current?.focus();
            }
          }}
          className="group/excerpt min-w-0 overflow-hidden rounded-md border border-border/70 bg-surface-recessed"
        >
          <summary
            ref={summaryRef}
            className="ws-enhanced-disclosure group/excerpt-summary flex min-w-0 list-none items-center gap-2 rounded-md px-3 py-1.5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring group-open/excerpt:rounded-b-none group-open/excerpt:border-b group-open/excerpt:border-border/60 group-open/excerpt:bg-muted/30 [&::-webkit-details-marker]:hidden"
          >
            <DisclosureChevron className="group-hover/excerpt-summary:text-foreground group-open/excerpt:rotate-90 group-open/excerpt:text-foreground" />
            {headerContent}
          </summary>
          {body}
        </AnimatedDetails>
      );
    }
    return (
      <div
        {...{ [PATH]: path, ...attrs }}
        data-doc-excerpt=""
        data-doc-excerpt-format={format}
        data-enhanced-boxed=""
        className="min-w-0 overflow-hidden rounded-md border border-border/70 bg-surface-recessed"
      >
        <div className="flex min-w-0 items-center gap-2 border-b border-border/60 px-3 py-1.5">
          {headerContent}
        </div>
        {body}
      </div>
    );
  };

  if (format === "quote") {
    return wrap(
      <blockquote
        data-doc-excerpt-quote=""
        className="ws-t-body m-0 flex flex-col gap-3 px-3.5 py-3 text-foreground"
      >
        {(mod.paragraphs ?? []).map((paragraph, i) => (
          <p
            key={i}
            {...{ [PATH]: `${path}.paragraphs[${i}]` }}
            className="m-0 max-w-[58ch] whitespace-pre-wrap [text-wrap:pretty]"
          >
            <Rich text={paragraph} preserveNewlines />
          </p>
        ))}
      </blockquote>,
      {},
    );
  }

  if (format === "diff") {
    const rows = diffRows ?? [];
    const renderedAnnotations = new Set<ExcerptAnnotation>();
    return wrap(
      <div
        role="region"
        aria-label="Code diff"
        data-doc-scroll=""
        data-doc-diff=""
        tabIndex={0}
        className="ws-t-code-dense overflow-x-auto py-1.5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        {rows.map((row, i) => {
          const targetLine = row.newLine ?? row.oldLine;
          const rowBg =
            row.kind === "remove"
              ? "bg-(--ws-failed-surface)"
              : row.kind === "add"
                ? "bg-(--ws-complete-surface)"
                : "";
          const sign =
            row.kind === "remove" ? "-" : row.kind === "add" ? "+" : " ";
          const signClass =
            row.kind === "remove"
              ? "text-(--ws-failed-text)"
              : row.kind === "add"
                ? "text-(--ws-complete-text)"
                : "text-muted-foreground";
          const notes =
            targetLine !== undefined && row.kind !== "remove"
              ? annotationsEndingAt(mod.annotations, targetLine).filter(
                  (ann) => !renderedAnnotations.has(ann),
                )
              : [];
          notes.forEach((ann) => renderedAnnotations.add(ann));
          return (
            <div key={i}>
              <div
                data-diff-line={row.kind}
                className={`flex whitespace-pre pr-3 ${rowBg}`}
              >
                <span
                  aria-hidden="true"
                  className="ws-t-micro w-11 shrink-0 select-none pr-2 text-right leading-(--ws-t-code-dense-lh) text-muted-foreground"
                >
                  {targetLine ?? ""}
                </span>
                <span
                  aria-hidden="true"
                  className={`w-4 shrink-0 select-none text-center ${signClass}`}
                >
                  {sign}
                </span>
                <span className="min-w-0 flex-1 text-foreground">
                  <HighlightedCodeLine text={row.text} family={family} />
                </span>
              </div>
              {notes.map((ann, j) => (
                <ExcerptAnnotationBand
                  key={j}
                  annotation={ann}
                  indentClass="pl-15"
                />
              ))}
            </div>
          );
        })}
        {mod.annotations
          ?.filter((ann) => !renderedAnnotations.has(ann))
          .map((ann, j) => (
            <ExcerptAnnotationBand
              key={`extra-${j}`}
              annotation={ann}
              indentClass="pl-15"
            />
          ))}
      </div>,
      { "data-doc-code": "" },
    );
  }

  const showGutter =
    mod.startLine !== undefined || (mod.annotations?.length ?? 0) > 0;
  const shouldRenderLines = showGutter || family !== "plain";
  const lines = codeLines ?? rawCode.replace(/\r\n/g, "\n").split("\n");
  const visibleLines = isPeeking
    ? lines.slice(0, CODE_EXCERPT_PEEK_LINES)
    : lines;
  const peekEndLine = baseLine + visibleLines.length - 1;
  const visibleAnnotations = isPeeking
    ? mod.annotations?.filter((ann) => ann.line <= peekEndLine)
    : mod.annotations;

  const codeContent = shouldRenderLines ? (
    <div
      role="region"
      aria-label="Code excerpt"
      data-doc-scroll=""
      tabIndex={0}
      className="ws-t-code overflow-x-auto py-1.5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
    >
      {(() => {
        const rendered = new Set<ExcerptAnnotation>();
        return (
          <>
            {visibleLines.map((line, i) => {
              const lineNum = baseLine + i;
              const covering = annotationCovering(visibleAnnotations, lineNum);
              const ending = annotationsEndingAt(visibleAnnotations, lineNum);
              ending.forEach((ann) => rendered.add(ann));
              const lineBg = covering
                ? EXCERPT_ANNOTATION_STYLE[covering.tone ?? "info"].lineBg
                : "";
              return (
                <div key={i}>
                  <div
                    className={`flex whitespace-pre pr-3 ${showGutter ? "" : "pl-3"} ${lineBg}`}
                  >
                    {showGutter ? (
                      <span
                        aria-hidden="true"
                        className="ws-t-micro w-10 shrink-0 select-none pr-3 text-right leading-(--ws-t-code-lh) text-muted-foreground"
                      >
                        {lineNum}
                      </span>
                    ) : null}
                    <span className="min-w-0 flex-1 text-foreground">
                      <HighlightedCodeLine text={line} family={family} />
                    </span>
                  </div>
                  {ending.map((ann, j) => (
                    <ExcerptAnnotationBand
                      key={j}
                      annotation={ann}
                      indentClass={showGutter ? "pl-10" : "pl-3"}
                    />
                  ))}
                </div>
              );
            })}
            {!isPeeking
              ? visibleAnnotations
                  ?.filter((ann) => !rendered.has(ann))
                  .map((ann, j) => (
                    <ExcerptAnnotationBand
                      key={`extra-${j}`}
                      annotation={ann}
                      indentClass={showGutter ? "pl-10" : "pl-3"}
                    />
                  ))
              : null}
          </>
        );
      })()}
    </div>
  ) : (
    <pre
      role="region"
      aria-label="Code excerpt"
      data-doc-scroll=""
      tabIndex={0}
      className="ws-t-code m-0 overflow-x-auto px-3 py-2.5 text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
    >
      <code>{isPeeking ? visibleLines.join("\n") : rawCode}</code>
    </pre>
  );

  return wrap(
    <>
      <AnimatedHeight watchKey={expanded}>
        {isPeeking ? (
          <div data-doc-excerpt-fade="" className="ws-excerpt-peek-mask">
            {codeContent}
          </div>
        ) : (
          codeContent
        )}
      </AnimatedHeight>
      {canPeek ? (
        <button
          type="button"
          aria-expanded={expanded}
          data-doc-excerpt-toggle=""
          onClick={() => setExpanded((open) => !open)}
          className="group/disclosure ws-enhanced-disclosure ws-t-label flex w-full cursor-pointer items-center gap-1.5 border-t border-border/60 bg-transparent px-3 py-1.5 text-left text-muted-foreground transition-colors hover:bg-muted/30 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <DisclosureChevron open={expanded} />
          <span>
            {expanded
              ? "Show fewer lines"
              : `Show all ${totalCodeLines.toLocaleString("en-US")} lines`}
          </span>
        </button>
      ) : null}
    </>,
    {
      "data-doc-code": "",
      ...(isPeeking ? { "data-doc-excerpt-peek": "" } : {}),
    },
  );
}

function CaveatModule({
  mod,
  path,
}: {
  mod: Extract<EnhancedResponseModule, { type: "caveat" }>;
  path: string;
}) {
  if (mod.tone === "warning") {
    return (
      <MarkRow
        {...{ [PATH]: path }}
        data-doc-caveat="warning"
        data-enhanced-boxed=""
        mark={
          <Glyph
            path={WARNING}
            className={`${MARK_CLASS} text-(--ws-needs-input-text)`}
          />
        }
        className="rounded-lg border border-(--ws-needs-input-border) bg-(--ws-needs-input-surface) px-3.5 py-2.5" /* slop-ok: 1 Tom approved this bordered notice treatment matching note/callout */
      >
        <div className="ws-t-detail min-w-0">
          {mod.title ? (
            <p className="m-0 font-semibold text-foreground">
              <Rich text={mod.title} />
            </p>
          ) : null}
          <RichParagraphs
            text={mod.text}
            className="m-0 max-w-[58ch] [text-wrap:pretty]"
          />
        </div>
      </MarkRow>
    );
  }
  const titleTerminated = mod.title
    ? /[.!?:]$/.test(plainText(mod.title).trimEnd())
    : false;
  const infoParagraphs = splitRichTextParagraphsWithIndices(mod.text);
  const firstParagraph = infoParagraphs[0]?.text ?? mod.text;
  const restParagraphs = infoParagraphs.slice(1);
  return (
    <div
      {...{ [PATH]: path }}
      data-doc-caveat="info"
      className="ws-t-detail min-w-0 space-y-2 text-muted-foreground"
    >
      <p className="m-0 max-w-[58ch] [text-wrap:pretty]">
        {mod.title ? (
          <>
            <span className="font-medium text-foreground">
              <Rich text={mod.title} />
              {titleTerminated ? "" : "."}
            </span>{" "}
          </>
        ) : null}
        <Rich text={firstParagraph} />
      </p>
      {restParagraphs.map((paragraph, idx) => (
        <p key={idx} className="m-0 max-w-[58ch] [text-wrap:pretty]">
          <Rich text={paragraph.text} />
        </p>
      ))}
    </div>
  );
}

/**
 * BB's positioned content pane to the right of the sidebar. Portaling the
 * media preview here with `absolute inset-0` centers it inside the content
 * pane instead of the full window, keeps it clear of the sidebar, and layers
 * it above `StickyGoalHeader` (which also portals here at `z-50`).
 */
const CONTENT_PANE = '[data-sidebar="inset"]';

function ImagesModule({
  mod,
  path,
}: {
  mod: Extract<EnhancedResponseModule, { type: "images" }>;
  path: string;
}) {
  const interactions = useContext(DocumentInteractionsContext);
  const rootRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLButtonElement | null>(null);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [contentPane, setContentPane] = useState<HTMLElement | null>(null);
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set());

  const resolved = mod.items.map((item) => ({
    ...item,
    src: failed.has(item.file)
      ? null
      : (interactions?.imageSrc?.(item.file) ?? null),
  }));
  const viewable = resolved.filter(
    (entry): entry is typeof entry & { src: string } => entry.src !== null,
  );
  const active = activeIndex !== null ? (viewable[activeIndex] ?? null) : null;

  if (activeIndex !== null && viewable.length === 0) {
    setActiveIndex(null);
  }

  const closeLightbox = () => {
    setActiveIndex(null);
    const trigger = returnFocusRef.current;
    returnFocusRef.current = null;
    if (trigger?.isConnected) {
      trigger.focus();
    }
  };

  const gridClass =
    mod.items.length === 1
      ? "grid-cols-1 max-w-[420px]"
      : mod.items.length === 2
        ? "grid-cols-2 @max-[24rem]/doc:grid-cols-1"
        : "grid-cols-3 @max-[24rem]/doc:grid-cols-2";

  return (
    <div
      ref={rootRef}
      {...{ [PATH]: path }}
      data-doc-images=""
      data-enhanced-gutter={mod.title ? "" : undefined}
      data-gutter-align={mod.title ? "start" : undefined}
      className={`min-w-0${mod.title ? " ws-enhanced-gutter-section" : ""}`}
    >
      {mod.title ? (
        <p className="ws-enhanced-gutter-title ws-t-h2 m-0 text-(--ws-accent-muted,var(--muted-foreground)) [text-wrap:balance]">
          <Rich text={mod.title} />
        </p>
      ) : null}
      <div className={`grid min-w-0 gap-2.5 ${gridClass}`}>
        {resolved.map((item, i) => {
          const where = `${path}.items[${i}]`;
          if (!item.src) {
            return (
              <div
                key={item.file}
                {...{ [PATH]: where }}
                data-doc-image-fallback=""
                className="flex min-w-0 items-center rounded-md border border-border bg-surface-recessed px-2.5 py-2"
              >
                {interactions?.file ? (
                  interactions.file({
                    file: item.file,
                    label: item.caption,
                    chip: true,
                  })
                ) : (
                  <span data-doc-file={item.file} className={CHIP_CLASS}>
                    <FileChipLabel label={item.caption} />
                  </span>
                )}
              </div>
            );
          }
          const viewIdx = viewable.findIndex((v) => v.file === item.file);
          return (
            <figure
              key={item.file}
              {...{ [PATH]: where }}
              className="m-0 min-w-0"
            >
              <button
                type="button"
                onClick={(event) => {
                  returnFocusRef.current = event.currentTarget;
                  setContentPane(
                    rootRef.current?.closest<HTMLElement>(CONTENT_PANE) ?? null,
                  );
                  setActiveIndex(viewIdx >= 0 ? viewIdx : 0);
                }}
                className="block w-full cursor-pointer overflow-hidden rounded-md border border-border bg-surface-recessed p-0 text-left transition-colors hover:border-foreground/35 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                <img
                  src={item.src}
                  alt={item.alt ?? item.caption}
                  loading="lazy"
                  onError={() =>
                    setFailed((prev) => {
                      const next = new Set(prev);
                      next.add(item.file);
                      return next;
                    })
                  }
                  className="block aspect-[16/10] w-full object-cover object-top"
                />
              </button>
              <figcaption className="ws-t-label mt-1 truncate font-normal text-muted-foreground">
                <Literal text={item.caption} />
              </figcaption>
            </figure>
          );
        })}
      </div>

      {active && activeIndex !== null ? (
        <ImageLightbox
          items={viewable}
          activeIndex={activeIndex}
          onIndexChange={setActiveIndex}
          onClose={closeLightbox}
          contentPane={contentPane}
          renderFileAction={
            interactions?.file
              ? (file) =>
                  interactions.file!({
                    file,
                    label: "Open file",
                    chip: false,
                  })
              : undefined
          }
        />
      ) : null}
    </div>
  );
}

function SlackInlineNodes({ nodes }: { nodes: readonly SlackInline[] }) {
  return (
    <>
      {nodes.map((node, i) => {
        switch (node.type) {
          case "text":
            return (
              <span key={i}>
                <Literal text={node.text} />
              </span>
            );
          case "code":
            return (
              <InlineCodeOrToken
                key={i}
                code={node.code}
                className="ws-slack-code ws-t-code"
              />
            );
          case "link":
            return <InlineUrlLink key={i} url={node.url} label={node.label} />;
          case "mention":
            return (
              <span
                key={i}
                data-slack-mention={node.self ? "self" : "other"}
                className={
                  node.self
                    ? "ws-slack-mention ws-slack-mention-self"
                    : "ws-slack-mention"
                } /* slop-ok: 3 Reproduces Slack's native @mention highlight */
              >
                @{node.handle}
              </span>
            );
          case "channel":
            return (
              <span
                key={i}
                data-slack-channel=""
                className="ws-slack-mention" /* slop-ok: 3 Reproduces Slack's native #channel highlight */
              >
                #{node.name}
              </span>
            );
          case "bold":
            return (
              <strong key={i} className="font-semibold">
                <SlackInlineNodes nodes={node.children} />
              </strong>
            );
          case "italic":
            return (
              <em key={i}>
                <SlackInlineNodes nodes={node.children} />
              </em>
            );
          case "strike":
            return (
              <del key={i} className="opacity-75">
                <SlackInlineNodes nodes={node.children} />
              </del>
            );
          case "emoji":
            return node.unicode ? (
              <span key={i} role="img" aria-label={node.shortcode}>
                {node.unicode}
              </span>
            ) : (
              <span
                key={i}
                data-slack-emoji={node.shortcode}
                className="ws-t-detail text-muted-foreground"
              >
                :{node.shortcode}:
              </span>
            );
        }
      })}
    </>
  );
}

function SlackLines({ lines }: { lines: readonly SlackInline[][] }) {
  return (
    <>
      {lines.map((line, i) => (
        <span key={i}>
          {i > 0 ? <br /> : null}
          <SlackInlineNodes nodes={line} />
        </span>
      ))}
    </>
  );
}

function SlackMessageBody({
  text,
  selfHandles,
}: {
  text: string;
  selfHandles?: readonly string[];
}) {
  const blocks = parseSlackMrkdwn(text, selfHandles);
  return (
    <div
      data-slack-body=""
      className="ws-t-body flex min-w-0 flex-col gap-1.5 text-foreground [text-wrap:pretty]"
    >
      {blocks.map((block, i) => {
        if (block.type === "code_block") {
          return (
            <pre
              key={i}
              role="region"
              aria-label="Code block"
              data-doc-scroll=""
              tabIndex={0}
              className="ws-t-code m-0 overflow-x-auto rounded-sm border border-border/60 bg-background/60 px-2.5 py-2 text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              <code>{block.code}</code>
            </pre>
          );
        }
        if (block.type === "quote") {
          return (
            <blockquote key={i} className="ws-slack-quote">
              <SlackLines lines={block.lines} />
            </blockquote>
          );
        }
        return (
          <p key={i} className="m-0">
            <SlackLines lines={block.lines} />
          </p>
        );
      })}
    </div>
  );
}

function SlackMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 122.8 122.8"
      aria-hidden="true"
      data-slack-mark=""
      className={className}
    >
      <path
        fill="var(--ws-slack-brand-red)"
        d="M25.8 77.6c0 7.1-5.8 12.9-12.9 12.9S0 84.7 0 77.6s5.8-12.9 12.9-12.9h12.9v12.9zm6.5 0c0-7.1 5.8-12.9 12.9-12.9s12.9 5.8 12.9 12.9v32.3c0 7.1-5.8 12.9-12.9 12.9s-12.9-5.8-12.9-12.9V77.6z"
      />
      <path
        fill="var(--ws-slack-brand-blue)"
        d="M45.2 25.8c-7.1 0-12.9-5.8-12.9-12.9S38.1 0 45.2 0s12.9 5.8 12.9 12.9v12.9H45.2zm0 6.5c7.1 0 12.9 5.8 12.9 12.9s-5.8 12.9-12.9 12.9H12.9C5.8 58.1 0 52.3 0 45.2s5.8-12.9 12.9-12.9h32.3z"
      />
      <path
        fill="var(--ws-slack-brand-green)"
        d="M97 45.2c0-7.1 5.8-12.9 12.9-12.9s12.9 5.8 12.9 12.9-5.8 12.9-12.9 12.9H97V45.2zm-6.5 0c0 7.1-5.8 12.9-12.9 12.9s-12.9-5.8-12.9-12.9V12.9C64.7 5.8 70.5 0 77.6 0s12.9 5.8 12.9 12.9v32.3z"
      />
      <path
        fill="var(--ws-slack-brand-yellow)"
        d="M77.6 97c7.1 0 12.9 5.8 12.9 12.9s-5.8 12.9-12.9 12.9-12.9-5.8-12.9-12.9V97h12.9zm0-6.5c-7.1 0-12.9-5.8-12.9-12.9s5.8-12.9 12.9-12.9h32.3c7.1 0 12.9 5.8 12.9 12.9s-5.8 12.9-12.9 12.9H77.6z"
      />
    </svg>
  );
}

function sameSlackCalendarDay(
  a: string | undefined,
  b: string | undefined,
): boolean {
  if (!a || !b) return true;
  const dayA = /^([A-Za-z]{3}\s+\d{1,2})\b/.exec(a.trim())?.[1];
  const dayB = /^([A-Za-z]{3}\s+\d{1,2})\b/.exec(b.trim())?.[1];
  if (!dayA || !dayB) return true;
  return dayA === dayB;
}

function SlackModule({
  mod,
  path,
}: {
  mod: Extract<EnhancedResponseModule, { type: "slack" }>;
  path: string;
}) {
  const isDm = mod.channelKind === "dm" || mod.channelKind === "group_dm";
  const isPrivate = mod.channelKind === "private_channel";
  const rawChannel = mod.channel?.trim();
  const bareChannel = rawChannel?.replace(/^#/, "");
  const channelWithHash = bareChannel ? `#${bareChannel}` : undefined;

  let headerLabel = "Slack";
  let showLock = false;
  if (isDm) {
    headerLabel =
      rawChannel ??
      (mod.channelKind === "group_dm"
        ? "Group direct message"
        : "Direct message");
  } else if (channelWithHash) {
    showLock = isPrivate;
    headerLabel = mod.isThread
      ? `Thread in ${channelWithHash}`
      : isPrivate
        ? bareChannel!
        : channelWithHash;
  }

  const firstReplyIdx = mod.messages.findIndex((msg) => msg.reply === true);
  const replyCount =
    firstReplyIdx > 0 ? mod.messages.length - firstReplyIdx : 0;

  return (
    <section
      {...{ [PATH]: path }}
      data-doc-slack=""
      data-enhanced-boxed=""
      aria-label={headerLabel}
      className="ws-slack-card min-w-0 overflow-hidden rounded-lg"
    >
      <div className="ws-slack-header flex min-w-0 items-center justify-between gap-2 px-3.5 py-2">
        <span className="ws-t-control flex min-w-0 items-center gap-2 font-semibold">
          <SlackMark className="size-3.5 shrink-0" />
          {showLock ? (
            <Glyph path={SLACK_LOCK} className="size-3 shrink-0 opacity-75" />
          ) : null}
          <span className="truncate">{headerLabel}</span>
        </span>
        {mod.url ? (
          <span className="ws-slack-header-link ws-t-label shrink-0">
            <InlineUrlLink url={mod.url} label="Open in Slack" />
          </span>
        ) : null}
      </div>
      <ol className="m-0 flex list-none flex-col py-2">
        {mod.messages.map((msg, i) => {
          const prev = i > 0 ? mod.messages[i - 1] : null;
          const startsReplies = firstReplyIdx > 0 && i === firstReplyIdx;
          const grouped = Boolean(
            prev &&
            !startsReplies &&
            prev.author === msg.author &&
            Boolean(prev.bot) === Boolean(msg.bot) &&
            sameSlackCalendarDay(prev.timestamp, msg.timestamp),
          );
          const tone = slackAuthorTone(msg.author);
          const initials = slackAuthorInitials(msg.author);
          const where = `${path}.messages[${i}]`;
          return (
            <Fragment key={i}>
              {startsReplies ? (
                <li
                  data-slack-thread-divider=""
                  className="my-1.5 flex items-center gap-2.5 px-3.5"
                >
                  <span className="ws-t-label shrink-0 font-medium text-muted-foreground">
                    {replyCount === 1 ? "1 reply" : `${replyCount} replies`}
                  </span>
                  <span
                    aria-hidden="true"
                    className="ws-slack-thread-rule h-px flex-1"
                  />
                </li>
              ) : null}
              <li
                {...{ [PATH]: where }}
                data-slack-message=""
                data-slack-reply={msg.reply ? "" : undefined}
                data-slack-grouped={grouped ? "" : undefined}
                className={`ws-slack-row group/slack-msg flex min-w-0 items-start gap-2.5 px-3.5 ${
                  grouped
                    ? "py-0.5"
                    : i > 0 && !startsReplies
                      ? "mt-1.5 py-1"
                      : "py-1"
                }`}
              >
                {grouped ? (
                  <span
                    aria-hidden={!msg.timestamp}
                    className="ws-t-micro flex w-9 shrink-0 select-none justify-end pt-1 text-muted-foreground opacity-0 transition-opacity group-hover/slack-msg:opacity-100"
                  >
                    {msg.timestamp ? slackCompactTime(msg.timestamp) : null}
                  </span>
                ) : (
                  <span
                    aria-hidden="true"
                    data-avatar-tone={String(tone)}
                    className="ws-slack-avatar ws-t-detail mt-0.5 flex size-9 shrink-0 select-none items-center justify-center rounded-md font-semibold" /* slop-ok: 3 Reproduces Slack's rounded-square user avatar */
                  >
                    {initials}
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  {!grouped ? (
                    <div className="mb-0.5 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                      <span
                        data-slack-author=""
                        className="ws-t-body font-semibold text-foreground"
                      >
                        {msg.author}
                      </span>
                      {msg.bot ? (
                        <span
                          data-slack-app-badge=""
                          className="ws-t-micro rounded-sm border border-border/70 bg-surface-recessed px-1 font-sans font-medium uppercase tracking-wide text-muted-foreground" /* slop-ok: 3 Reproduces Slack's native APP badge */
                        >
                          APP
                        </span>
                      ) : null}
                      {msg.timestamp ? (
                        <span
                          data-slack-timestamp=""
                          className="ws-slack-ts ws-t-label font-normal text-muted-foreground"
                        >
                          {msg.url ? (
                            <InlineUrlLink
                              url={msg.url}
                              label={msg.timestamp}
                            />
                          ) : (
                            msg.timestamp
                          )}
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                  <SlackMessageBody
                    text={msg.text}
                    selfHandles={mod.selfHandles}
                  />
                </div>
              </li>
            </Fragment>
          );
        })}
      </ol>
    </section>
  );
}

const GITHUB_MARK_PATH =
  "M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z";

const PR_STATE_PATH: Readonly<
  Record<EnhancedResponsePullRequestState, string>
> = {
  open: "M1.5 3.25a2.25 2.25 0 1 1 3 2.122v5.256a2.251 2.251 0 1 1-1.5 0V5.372A2.25 2.25 0 0 1 1.5 3.25Zm5.677-.177L9.573.677A.25.25 0 0 1 10 .854V2.5h1A2.5 2.5 0 0 1 13.5 5v5.628a2.251 2.251 0 1 1-1.5 0V5a1 1 0 0 0-1-1h-1v1.646a.25.25 0 0 1-.427.177L7.177 3.427a.25.25 0 0 1 0-.354ZM3.75 2.5a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm0 9.5a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm8.25.75a.75.75 0 1 0 1.5 0 .75.75 0 0 0-1.5 0Z",
  draft:
    "M3.25 1A2.25 2.25 0 0 1 4 5.372v5.256a2.251 2.251 0 1 1-1.5 0V5.372A2.25 2.25 0 0 1 3.25 1Zm9.5 14a2.25 2.25 0 1 1 0-4.5 2.25 2.25 0 0 1 0 4.5ZM2.5 3.25a.75.75 0 1 0 1.5 0 .75.75 0 0 0-1.5 0ZM3.25 12a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm9.5 0a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5ZM14 7.5a1.25 1.25 0 1 1-2.5 0 1.25 1.25 0 0 1 2.5 0Zm0-4.25a1.25 1.25 0 1 1-2.5 0 1.25 1.25 0 0 1 2.5 0Z",
  merged:
    "M5.45 5.154A4.25 4.25 0 0 0 9.25 7.5h1.378a2.251 2.251 0 1 1 0 1.5H9.25A5.734 5.734 0 0 1 5 7.123v3.505a2.25 2.25 0 1 1-1.5 0V5.372a2.25 2.25 0 1 1 1.95-.218ZM4.25 13.5a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5Zm8.5-4.5a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5ZM5 3.25a.75.75 0 1 0 0 .005V3.25Z",
  closed:
    "M3.25 1A2.25 2.25 0 0 1 4 5.372v5.256a2.251 2.251 0 1 1-1.5 0V5.372A2.25 2.25 0 0 1 3.25 1Zm9.5 5.5a.75.75 0 0 1 .75.75v3.378a2.251 2.251 0 1 1-1.5 0V7.25a.75.75 0 0 1 .75-.75Zm-2.03-5.273a.75.75 0 0 1 1.06 0l.97.97.97-.97a.748.748 0 0 1 1.265.332.75.75 0 0 1-.205.729l-.97.97.97.97a.751.751 0 0 1-.018 1.042.751.751 0 0 1-1.042.018l-.97-.97-.97.97a.749.749 0 0 1-1.275-.326.749.749 0 0 1 .215-.734l.97-.97-.97-.97a.75.75 0 0 1 0-1.06ZM2.5 3.25a.75.75 0 1 0 1.5 0 .75.75 0 0 0-1.5 0ZM3.25 12a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm9.5 0a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Z",
};

const PR_STATE_LABEL: Readonly<
  Record<EnhancedResponsePullRequestState, string>
> = {
  open: "Open",
  draft: "Draft",
  merged: "Merged",
  closed: "Closed",
};

const PR_BODY_PREVIEW_CHARS = 360;
const PR_BODY_PREVIEW_BLOCKS = 3;
const PR_BODY_PREVIEW_LIST_ITEMS = 4;

function GitHubMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="currentColor"
      aria-hidden="true"
      data-ghpr-mark=""
      className={className}
    >
      <path d={GITHUB_MARK_PATH} />
    </svg>
  );
}

function GitHubInlineNodes({ nodes }: { nodes: readonly GitHubInline[] }) {
  return (
    <>
      {nodes.map((node, i) => {
        switch (node.type) {
          case "text":
            return (
              <Fragment key={i}>
                <Literal text={node.text} />
              </Fragment>
            );
          case "code":
            return (
              <InlineCodeOrToken
                key={i}
                code={node.code}
                className="ws-ghpr-code ws-t-code"
              />
            );
          case "link":
            return <InlineUrlLink key={i} url={node.url} label={node.label} />;
          case "mention":
            return (
              <span key={i} className="ws-ghpr-mention">
                @{node.handle}
              </span>
            );
          case "bold":
            return (
              <strong key={i} className="font-semibold text-foreground">
                <GitHubInlineNodes nodes={node.children} />
              </strong>
            );
          case "italic":
            return (
              <em key={i} className="italic">
                <GitHubInlineNodes nodes={node.children} />
              </em>
            );
          case "strike":
            return (
              <del key={i} className="line-through opacity-75">
                <GitHubInlineNodes nodes={node.children} />
              </del>
            );
        }
      })}
    </>
  );
}

function GitHubBlockList({ blocks }: { blocks: readonly GitHubBlock[] }) {
  return (
    <div
      data-ghpr-body=""
      className="ws-t-body flex min-w-0 flex-col gap-2 text-foreground/90"
    >
      {blocks.map((block, i) => {
        switch (block.type) {
          case "heading":
            return (
              <div key={i} className="ws-t-body font-semibold text-foreground">
                <GitHubInlineNodes nodes={block.children} />
              </div>
            );
          case "paragraph":
            return (
              <p key={i} className="m-0 break-words">
                {block.lines.map((line, j) => (
                  <Fragment key={j}>
                    {j > 0 ? <br /> : null}
                    <GitHubInlineNodes nodes={line} />
                  </Fragment>
                ))}
              </p>
            );
          case "list": {
            const ListTag = block.ordered ? "ol" : "ul";
            const hasTasks = block.items.some(
              (item) => item.checked !== undefined,
            );
            return (
              <ListTag
                key={i}
                className={`m-0 flex flex-col gap-1 ${
                  hasTasks
                    ? "list-none pl-0"
                    : block.ordered
                      ? "list-decimal pl-5"
                      : "list-disc pl-5"
                }`}
              >
                {block.items.map((item, j) => (
                  <li
                    key={j}
                    className={
                      item.checked !== undefined
                        ? "flex items-start gap-2 break-words"
                        : "break-words"
                    }
                  >
                    {item.checked !== undefined ? (
                      <span
                        aria-label={item.checked ? "Completed" : "Incomplete"}
                        className={`ws-t-micro mt-0.5 inline-flex size-3.5 shrink-0 items-center justify-center rounded-sm border leading-none ${
                          item.checked
                            ? "ws-ghpr-check-done border-current"
                            : "border-border text-transparent"
                        }`}
                      >
                        {item.checked ? "✓" : ""}
                      </span>
                    ) : null}
                    <span className="min-w-0">
                      <GitHubInlineNodes nodes={item.children} />
                    </span>
                  </li>
                ))}
              </ListTag>
            );
          }
          case "quote":
            return (
              <blockquote key={i} className="ws-ghpr-quote">
                {block.lines.map((line, j) => (
                  <Fragment key={j}>
                    {j > 0 ? <br /> : null}
                    <GitHubInlineNodes nodes={line} />
                  </Fragment>
                ))}
              </blockquote>
            );
          case "code_block":
            return (
              <pre
                key={i}
                className="ws-t-code m-0 overflow-x-auto rounded-md border border-border/70 bg-surface-recessed px-2.5 py-2 text-foreground/90"
              >
                <code>{block.code}</code>
              </pre>
            );
          case "rule":
            return (
              <hr key={i} className="my-1 border-0 border-t border-border/70" />
            );
        }
      })}
    </div>
  );
}

function previewGitHubBlocks(blocks: readonly GitHubBlock[]): {
  blocks: GitHubBlock[];
  truncated: boolean;
} {
  const out: GitHubBlock[] = [];
  let truncated = false;
  for (const block of blocks) {
    if (out.length >= PR_BODY_PREVIEW_BLOCKS) {
      truncated = true;
      break;
    }
    if (
      block.type === "list" &&
      block.items.length > PR_BODY_PREVIEW_LIST_ITEMS
    ) {
      out.push({
        ...block,
        items: block.items.slice(0, PR_BODY_PREVIEW_LIST_ITEMS),
      });
      truncated = true;
      break;
    }
    out.push(block);
  }
  if (out.length < blocks.length) truncated = true;
  // Never leave an orphan heading at the bottom of a collapsed preview.
  if (truncated) {
    while (out.length > 1 && out.at(-1)!.type === "heading") {
      out.pop();
    }
  }
  return { blocks: out, truncated };
}

function PullRequestModule({
  mod,
  path,
}: {
  mod: Extract<EnhancedResponseModule, { type: "pull_request" }>;
  path: string;
}) {
  const defaultCollapsed = mod.collapsed === true;
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const [closing, setClosing] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const contentId = useId();
  const cardRef = useRef<HTMLElement | null>(null);
  const headerRef = useRef<HTMLDivElement | null>(null);
  const collapsedSummaryRef = useRef<HTMLSpanElement | null>(null);
  const summaryAnimRef = useRef<Animation | null>(null);
  const inlineSummaryRevealedRef = useRef(false);
  const closedHeaderHeightRef = useRef<number | null>(null);
  const prevClosingRef = useRef(false);

  const [prevPrKey, setPrevPrKey] = useState({
    url: mod.url,
    defaultCollapsed,
  });
  if (
    prevPrKey.url !== mod.url ||
    prevPrKey.defaultCollapsed !== defaultCollapsed
  ) {
    setPrevPrKey({ url: mod.url, defaultCollapsed });
    setCollapsed(defaultCollapsed);
    setClosing(false);
    setExpanded(false);
  }

  const cancelSummaryAnim = useCallback(() => {
    const anim = summaryAnimRef.current;
    if (anim) {
      summaryAnimRef.current = null;
      anim.cancel();
    }
    cardRef.current?.removeAttribute("data-ghpr-inline-reveal");
    inlineSummaryRevealedRef.current = false;
  }, []);

  useLayoutEffect(() => cancelSummaryAnim, [cancelSummaryAnim]);

  useLayoutEffect(() => {
    const wasClosing = prevClosingRef.current;
    prevClosingRef.current = closing;
    if (!closing) {
      cardRef.current?.removeAttribute("data-ghpr-inline-reveal");
      if (!collapsed) {
        const anim = summaryAnimRef.current;
        if (anim) {
          summaryAnimRef.current = null;
          anim.cancel();
        }
        inlineSummaryRevealedRef.current = false;
      } else if (wasClosing) {
        if (inlineSummaryRevealedRef.current) {
          inlineSummaryRevealedRef.current = false;
        } else {
          summaryAnimRef.current?.cancel();
          summaryAnimRef.current = fadeInDisclosurePreview(
            collapsedSummaryRef.current,
          );
        }
      }
    }
  }, [closing, collapsed]);

  const getCloseHeight = useCallback(() => {
    const card = cardRef.current;
    const header = headerRef.current;
    if (!card || !header) return 0;
    const openHeaderHeight = header.getBoundingClientRect().height;
    card.setAttribute("data-ghpr-measure-closed", "");
    const closedHeaderHeight = header.getBoundingClientRect().height;
    card.removeAttribute("data-ghpr-measure-closed");
    return Math.max(0, closedHeaderHeight - openHeaderHeight);
  }, []);

  const handleCloseStart = useCallback(
    ({
      duration,
      targetHeight,
      calm,
    }: {
      duration: number;
      targetHeight: number;
      calm: boolean;
    }) => {
      cancelSummaryAnim();
      // Reveal the collapsed summary in place (on both single-line and wrapped
      // two-line headers; AnimatedCollapse overlaps wrapped header growth with
      // a matching negative top margin) and fade it in across the collapse
      // tail. Wrapped headers wait until 65% of duration (just as the body's
      // 70% opacity fade clears) so two lines of text never share pixels.
      if (!calm) {
        cardRef.current?.setAttribute("data-ghpr-inline-reveal", "");
        inlineSummaryRevealedRef.current = true;
        const delayRatio = targetHeight >= 1 ? 0.65 : 0.45;
        summaryAnimRef.current = fadeInDisclosurePreview(
          collapsedSummaryRef.current,
          { delay: Math.round(duration * delayRatio) },
        );
      }
    },
    [cancelSummaryAnim],
  );

  const getOpenFromHeight = useCallback(() => {
    const prevHeaderHeight = closedHeaderHeightRef.current;
    closedHeaderHeightRef.current = null;
    const header = headerRef.current;
    if (prevHeaderHeight === null || !header) return 0;
    return Math.max(
      0,
      prevHeaderHeight - header.getBoundingClientRect().height,
    );
  }, []);

  const handleCloseComplete = useCallback(() => {
    setClosing(false);
  }, []);

  const toggleCollapsed = () => {
    if (collapsed) {
      closedHeaderHeightRef.current =
        headerRef.current?.getBoundingClientRect().height ?? null;
      setClosing(false);
      setCollapsed(false);
    } else {
      closedHeaderHeightRef.current = null;
      setClosing(canAnimateDisclosures());
      setCollapsed(true);
    }
  };

  const parsedBody = mod.body ? parseGitHubMarkdown(mod.body) : [];
  const preview = previewGitHubBlocks(parsedBody);
  const longSingleBlock =
    !preview.truncated && (mod.body?.length ?? 0) > PR_BODY_PREVIEW_CHARS;
  const collapsible =
    Boolean(mod.body) && (preview.truncated || longSingleBlock);
  const truncated = collapsible && !expanded;
  const shownBlocks =
    preview.truncated && !expanded ? preview.blocks : parsedBody;

  const hasDiffstat =
    mod.additions !== undefined ||
    mod.deletions !== undefined ||
    mod.changedFiles !== undefined;
  const hasMetaRow = Boolean(
    mod.state ||
    mod.author ||
    (mod.headBranch && mod.baseBranch) ||
    mod.createdAt,
  );
  const mergeVerb =
    mod.state === "merged"
      ? "merged"
      : mod.state === "closed"
        ? "proposed"
        : "wants to merge";

  return (
    <section
      ref={cardRef}
      {...{ [PATH]: path }}
      data-doc-pull-request=""
      data-doc-pull-request-collapsed={collapsed ? "" : undefined}
      data-ghpr-closing={closing ? "" : undefined}
      data-enhanced-boxed=""
      aria-label={`${mod.repository}#${mod.number}: ${mod.title}`}
      className="ws-ghpr-card min-w-0 overflow-hidden rounded-lg"
    >
      <div
        ref={headerRef}
        className="ws-ghpr-header flex min-w-0 items-start justify-between gap-2"
      >
        <button
          type="button"
          data-ghpr-collapse-toggle=""
          aria-expanded={!collapsed}
          aria-controls={collapsed ? undefined : contentId}
          onClick={toggleCollapsed}
          className="ws-ghpr-header-toggle flex min-w-0 flex-1 cursor-pointer items-start gap-2 border-0 bg-transparent py-2 pl-3.5 pr-2 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <span
            data-ghpr-chevron=""
            className="inline-flex h-(--ws-t-control-lh) shrink-0 items-center text-muted-foreground transition-colors duration-150"
          >
            <DisclosureChevron open={!collapsed} className="text-current" />
          </span>
          <span className="ws-t-control flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
            <span className="flex min-w-0 max-w-full shrink-0 items-center gap-2">
              <GitHubMark className="size-3.5 shrink-0" />
              <span className="truncate font-semibold">{mod.repository}</span>
              <span className="shrink-0 font-normal tabular-nums text-muted-foreground">
                #{mod.number}
              </span>
            </span>
            {collapsed ? (
              <span
                ref={collapsedSummaryRef}
                data-ghpr-collapsed-summary=""
                className="ws-ghpr-collapsed-summary min-w-0 flex-1 basis-48 items-center gap-2"
              >
                {mod.state ? (
                  <span
                    data-ghpr-state=""
                    data-pr-state={mod.state}
                    className="ws-ghpr-state ws-t-micro inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 font-medium leading-none" /* slop-ok: 3 Reproduces GitHub's native pull request state pill */
                  >
                    <svg
                      viewBox="0 0 16 16"
                      fill="currentColor"
                      aria-hidden="true"
                      className="size-2.5 shrink-0"
                    >
                      <path d={PR_STATE_PATH[mod.state]} />
                    </svg>
                    {PR_STATE_LABEL[mod.state]}
                  </span>
                ) : null}
                <span
                  data-ghpr-collapsed-title=""
                  className="min-w-0 flex-1 truncate font-normal text-foreground"
                >
                  {mod.title}
                </span>
              </span>
            ) : null}
          </span>
        </button>
        <span className="ws-ghpr-header-link ws-t-label shrink-0 py-2 pr-3.5">
          <PlainExternalUrlLink url={mod.url} label="Open on GitHub" />
        </span>
      </div>

      <AnimatedCollapse
        open={!collapsed}
        className="ws-ghpr-collapse"
        getCloseHeight={getCloseHeight}
        overlapCloseTarget
        getOpenFromHeight={getOpenFromHeight}
        onCloseStart={handleCloseStart}
        onCloseComplete={handleCloseComplete}
      >
        <div id={contentId} data-ghpr-content="">
          <div className="px-3.5 py-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <div
                data-ghpr-title=""
                className="ws-t-h2 min-w-0 flex-1 font-semibold text-foreground"
              >
                {mod.title}
              </div>
              {hasDiffstat ? (
                <div
                  data-ghpr-diffstat=""
                  className="ws-t-label flex shrink-0 items-baseline gap-2 tabular-nums"
                >
                  {mod.additions === 0 && mod.deletions === undefined ? (
                    <span className="ws-ghpr-diff-add font-medium">+0</span>
                  ) : mod.deletions === 0 && mod.additions === undefined ? (
                    <span className="ws-ghpr-diff-del font-medium">−0</span>
                  ) : (
                    <Diffstat
                      additions={mod.additions ?? 0}
                      deletions={mod.deletions ?? 0}
                      showZero={
                        mod.additions !== undefined &&
                        mod.deletions !== undefined
                      }
                      className="items-baseline gap-2 font-[family-name:inherit] text-[length:inherit] font-medium"
                    />
                  )}
                  {mod.changedFiles !== undefined ? (
                    <span className="text-muted-foreground">
                      {mod.changedFiles.toLocaleString("en-US")}{" "}
                      {mod.changedFiles === 1 ? "file" : "files"}
                    </span>
                  ) : null}
                </div>
              ) : null}
            </div>

            {hasMetaRow ? (
              <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1.5">
                {mod.state ? (
                  <span
                    data-ghpr-state=""
                    data-pr-state={mod.state}
                    className="ws-ghpr-state ws-t-label inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 font-medium" /* slop-ok: 3 Reproduces GitHub's native pull request state pill */
                  >
                    <svg
                      viewBox="0 0 16 16"
                      fill="currentColor"
                      aria-hidden="true"
                      className="size-3 shrink-0"
                    >
                      <path d={PR_STATE_PATH[mod.state]} />
                    </svg>
                    {PR_STATE_LABEL[mod.state]}
                  </span>
                ) : null}
                {mod.author ||
                (mod.headBranch && mod.baseBranch) ||
                mod.createdAt ? (
                  <div
                    data-ghpr-meta=""
                    className="ws-t-detail flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1 text-muted-foreground"
                  >
                    {mod.author && mod.headBranch && mod.baseBranch ? (
                      <>
                        <strong className="font-semibold text-foreground">
                          {mod.author}
                        </strong>
                        <span>{mergeVerb}</span>
                        <code
                          className="ws-ghpr-branch ws-t-code" /* slop-ok: 3 Reproduces GitHub's native branch ref chip */
                        >
                          {mod.headBranch}
                        </code>
                        <span>into</span>
                        <code
                          className="ws-ghpr-branch ws-t-code" /* slop-ok: 3 Reproduces GitHub's native branch ref chip */
                        >
                          {mod.baseBranch}
                        </code>
                      </>
                    ) : mod.headBranch && mod.baseBranch ? (
                      <>
                        <code
                          className="ws-ghpr-branch ws-t-code" /* slop-ok: 3 Reproduces GitHub's native branch ref chip */
                        >
                          {mod.headBranch}
                        </code>
                        <span>into</span>
                        <code
                          className="ws-ghpr-branch ws-t-code" /* slop-ok: 3 Reproduces GitHub's native branch ref chip */
                        >
                          {mod.baseBranch}
                        </code>
                      </>
                    ) : mod.author ? (
                      <>
                        <span>Opened by</span>
                        <strong className="font-semibold text-foreground">
                          {mod.author}
                        </strong>
                      </>
                    ) : null}
                    {mod.createdAt ? <span>on {mod.createdAt}</span> : null}
                  </div>
                ) : null}
              </div>
            ) : null}

            {mod.labels?.length ? (
              <div
                data-ghpr-labels=""
                className="mt-2 flex flex-wrap items-center gap-1.5"
              >
                {mod.labels.map((label, i) => (
                  <span
                    key={i}
                    className="ws-ghpr-label ws-t-micro rounded-full px-2 py-0.5 font-sans font-medium" /* slop-ok: 3 Reproduces GitHub's native PR label */
                  >
                    {label}
                  </span>
                ))}
              </div>
            ) : null}
          </div>

          {shownBlocks.length > 0 ? (
            <div className="ws-ghpr-body-wrap px-3.5 py-2.5">
              <AnimatedHeight watchKey={expanded}>
                <div className="relative">
                  <div
                    className={
                      longSingleBlock && !expanded ? "line-clamp-4" : undefined
                    }
                  >
                    <GitHubBlockList blocks={shownBlocks} />
                  </div>
                  {collapsible ? (
                    <div
                      aria-hidden="true"
                      data-ghpr-fade={truncated ? "" : undefined}
                      className={`ws-ghpr-fade pointer-events-none absolute inset-x-0 bottom-0 ${
                        truncated ? "opacity-100" : "opacity-0"
                      }`}
                    />
                  ) : null}
                </div>
              </AnimatedHeight>
              {collapsible ? (
                <button
                  type="button"
                  data-ghpr-toggle=""
                  aria-expanded={expanded}
                  onClick={() => setExpanded((prev) => !prev)}
                  className="ws-ghpr-toggle ws-t-label mt-2 cursor-pointer border-0 bg-transparent p-0 font-medium transition-colors duration-150"
                >
                  {expanded ? "Show less" : "Show full description"}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      </AnimatedCollapse>
    </section>
  );
}

function EnhancedResponseModules({
  modules,
  leadingRule = null,
}: {
  modules: readonly EnhancedResponseModule[];
  leadingRule?: LeadingBodyRule;
}) {
  return (
    <>
      {modules.map((mod, i) => {
        const at = `modules[${i}]`;
        const leadingHeadRule = i === 0 && leadingRule === "head";
        switch (mod.type) {
          case "prose":
            return <ProseModule key={i} mod={mod} path={at} />;
          case "rows":
            return (
              <Rows
                key={i}
                block={mod}
                path={at}
                leadingHeadRule={leadingHeadRule}
              />
            );
          case "list":
            return <ListModule key={i} mod={mod} path={at} />;
          case "findings":
            return (
              <FindingsModule
                key={i}
                mod={mod}
                path={at}
                leadingHeadRule={leadingHeadRule}
              />
            );
          case "checks":
            return <EnhancedResponseChecksModule key={i} mod={mod} path={at} />;
          case "comparison":
            return <ComparisonModule key={i} mod={mod} path={at} />;
          case "excerpt":
            return <ExcerptModule key={i} mod={mod} path={at} />;
          case "caveat":
            return <CaveatModule key={i} mod={mod} path={at} />;
          case "review":
            return <ReviewModule key={i} mod={mod} path={at} />;
          case "discussion":
            return <DiscussionModule key={i} mod={mod} path={at} />;
          case "decisions":
            return <DecisionsModule key={i} mod={mod} path={at} />;
          case "flow":
            return <FlowModule key={i} mod={mod} path={at} />;
          case "bars":
            return <BarsModule key={i} mod={mod} path={at} />;
          case "links":
            return <LinksBlock key={i} block={mod} path={at} />;
          case "images":
            return <ImagesModule key={i} mod={mod} path={at} />;
          case "slack":
            return <SlackModule key={i} mod={mod} path={at} />;
          case "pull_request":
            return <PullRequestModule key={i} mod={mod} path={at} />;
        }
      })}
    </>
  );
}

function EnhancedResponseArtifactLinks({
  artifacts,
}: {
  artifacts: readonly LinkItem[];
}) {
  const interactions = useContext(DocumentInteractionsContext);
  return (
    <div
      data-doc-artifacts=""
      className="flex flex-wrap items-center gap-x-4 gap-y-1.5"
    >
      {artifacts.map((item, i) => {
        const isUrl = "url" in item;
        if (isUrl) {
          const pr = parseExactPullRequestReferenceUrl(item.url);
          if (pr) {
            return (
              <PullRequestRefChip
                key={i}
                pr={pr}
                label={
                  isPullRequestRefLabel(item.label, pr) ? undefined : item.label
                }
                chip
              />
            );
          }
          const commit = parseGitHubCommitUrl(item.url);
          if (commit) {
            return (
              <CommitHash
                key={i}
                sha={commit.sha}
                url={commit.url}
                repository={commit.repository}
                label={
                  isCommitRefLabel(item.label, commit) ? undefined : item.label
                }
              />
            );
          }
        }
        const icon = (
          <Glyph
            path={isUrl ? LINK : FILE}
            className="size-3.5 shrink-0 text-(--ws-enhanced-ws,var(--muted-foreground))"
          />
        );
        const linkNode = isUrl ? (
          interactions?.url ? (
            interactions.url({ url: item.url, label: item.label, chip: false })
          ) : (
            <span data-doc-url={item.url}>{item.label}</span>
          )
        ) : interactions?.file ? (
          interactions.file({
            file: item.file,
            label: item.label,
            line: item.line,
            endLine: item.endLine,
            chip: false,
          })
        ) : (
          <span data-doc-file={item.file}>{item.label}</span>
        );
        return (
          <span
            key={i}
            className="ws-t-control inline-flex min-w-0 max-w-full items-center gap-1.5 text-foreground [&_a]:text-foreground [&_a]:underline [&_a]:decoration-border [&_a]:underline-offset-[3px] [&_a:hover]:decoration-current [&_button]:text-foreground [&_button]:underline [&_button]:decoration-border [&_button]:underline-offset-[3px] [&_button:hover]:decoration-current"
          >
            {icon}
            <span className="truncate">{linkNode}</span>
          </span>
        );
      })}
    </div>
  );
}

const TWENTY_EIGHT_DAYS_MS = 28 * 24 * 60 * 60_000;

function isValidTimestamp(value: number | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/**
 * Formats an enhanced response's generation timestamp as relative age for
 * recent responses and a compact calendar date once four weeks old.
 */
export function formatDocumentAge(at: number, now: number): string {
  if (now - at < TWENTY_EIGHT_DAYS_MS) return relativeAgeLabel(at, now);
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
    new Date(at),
  );
}

/** Exact local date and time shown in the hover tooltip for a response timestamp. */
export function formatDocumentExactTime(at: number): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(at));
}

function DocumentTimestamp({ createdAt }: { createdAt: number }) {
  const relative = useClock((now) => formatDocumentAge(createdAt, now));
  const exact = useMemo(() => formatDocumentExactTime(createdAt), [createdAt]);
  return (
    <TimeHint
      at={createdAt}
      text={relative}
      label={exact}
      side="top"
      data-doc-timestamp=""
      aria-label={`Generated ${relative}, ${exact}`}
      className="shrink-0 cursor-default whitespace-nowrap text-[11px] leading-4 font-normal text-muted-foreground transition-colors hover:text-foreground"
    />
  );
}

function EnhancedResponseView({
  document,
  workstream,
  showVerdict = false,
  createdAt,
}: {
  document: EnhancedResponseDocument;
  workstream: DocumentWorkstream | null;
  showVerdict?: boolean;
  createdAt?: number;
}) {
  const accented = Boolean(workstream?.color);
  const style = (
    workstream?.color ? workstreamColorStyle(workstream.color) : {}
  ) as CSSProperties;
  const interactions = useContext(DocumentInteractionsContext);
  const label = document.verdict?.label?.trim() || null;
  const headline = document.verdict?.headline ?? null;
  const showArtifacts = Boolean(showVerdict && document.artifacts?.length);
  const trailingCommits = interactions?.commitDisclosure?.("trailing") ?? null;
  const hasBody = document.modules.length > 0 || showArtifacts;
  const bodyLeadingRule = hasBody ? leadingBodyRule(document.modules) : null;
  const hasTimestamp = isValidTimestamp(createdAt);
  const hasTopRule = Boolean(label || hasTimestamp);
  return (
    <section
      data-ws-document=""
      data-ws-enhanced-response=""
      data-ws-accented={accented ? "" : undefined}
      style={style}
      className="ws-t-body @container/doc min-w-0 text-foreground [overflow-wrap:anywhere]"
    >
      <header
        data-doc-enhanced-header=""
        data-has-body={hasBody ? "" : undefined}
        data-body-opens-with-rule={bodyLeadingRule ?? undefined}
        data-has-eyebrow={hasTopRule ? "" : undefined}
        className={`ws-enhanced-header ${hasTopRule ? "pt-0" : "pt-3.5"} ${hasBody ? "pb-4" : "pb-0.5"}`}
      >
        {hasTopRule ? (
          <div className="ws-enhanced-top-row mb-2 flex min-w-0 items-center justify-between gap-2.5">
            {label ? (
              <span
                data-doc-verdict-label=""
                className="ws-t-eyebrow min-w-0 max-w-full shrink truncate text-(--ws-accent-eyebrow,var(--muted-foreground))" /* slop-ok: 1 Tom approved the inline uppercase enhanced response eyebrow */
              >
                {label}
              </span>
            ) : null}
            <span
              aria-hidden="true"
              className="ws-enhanced-top-rule min-w-0 flex-1"
            />
            {hasTimestamp ? (
              <div
                className={`flex shrink-0 items-center gap-2${!label ? " ml-auto" : ""}`}
              >
                <DocumentTimestamp createdAt={createdAt} />
              </div>
            ) : null}
          </div>
        ) : null}
        {headline ? (
          <h3
            data-doc-headline=""
            className="ws-t-h1 m-0 text-(--ws-enhanced-ws,var(--foreground)) [text-wrap:balance]"
          >
            <Rich text={headline} />
          </h3>
        ) : null}
        {document.lead ? (
          <RichParagraphs
            path="lead"
            dataAttr={{ "data-doc-lead": "" }}
            text={document.lead}
            className={`ws-t-lead m-0 max-w-[58ch] text-foreground [text-wrap:pretty]${headline ? " mt-2" : hasTopRule ? " mt-1.5" : ""}`}
          />
        ) : null}
        {document.leadPoints?.length ? (
          <ul
            data-doc-lead-points=""
            className="ws-t-detail m-0 mt-2.5 flex max-w-[58ch] list-disc flex-col gap-1 pl-4 text-foreground marker:text-(--ws-enhanced-ws,var(--muted-foreground)) [text-wrap:pretty]"
          >
            {document.leadPoints.map((point, i) => (
              <li key={i} {...{ [PATH]: `leadPoints[${i}]` }}>
                <Rich text={point} />
              </li>
            ))}
          </ul>
        ) : null}
      </header>
      {hasBody ? (
        <Stack
          gap="module"
          data-doc-enhanced-body=""
          className="ws-enhanced-body pt-4"
        >
          <EnhancedResponseModules
            modules={document.modules}
            leadingRule={bodyLeadingRule}
          />
          {trailingCommits}
          {showArtifacts && document.artifacts ? (
            <EnhancedResponseArtifactLinks artifacts={document.artifacts} />
          ) : null}
        </Stack>
      ) : trailingCommits ? (
        <div className="ws-enhanced-spine pt-2 empty:hidden">
          {trailingCommits}
        </div>
      ) : null}
    </section>
  );
}

function CopyButton({ copy }: { copy: DocumentCopy }) {
  return (
    <button
      type="button"
      onClick={copy.onClick}
      className="ws-t-control inline-flex min-h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 whitespace-nowrap text-muted-foreground transition-colors duration-150 hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
    >
      {copy.icon}
      {copy.label}
    </button>
  );
}

function ReadAloudButton({ readAloud }: { readAloud: DocumentReadAloud }) {
  return (
    <button
      type="button"
      data-ws-read-aloud=""
      aria-pressed={readAloud.active}
      onClick={readAloud.onClick}
      className={`ws-t-control inline-flex min-h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 whitespace-nowrap transition-colors hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring ${
        readAloud.active ? "text-foreground" : "text-muted-foreground"
      }`}
    >
      <ReadAloudIcon active={readAloud.active} className="size-3 shrink-0" />
      {readAloud.active ? "Stop reading" : "Read aloud"}
    </button>
  );
}

/** A plan's divided section, such as Risks or Notes. */
function PlanSection({
  title,
  path,
  children,
}: {
  title: string;
  path: string;
  children: ReactNode;
}) {
  return (
    <section
      {...{ [PATH]: path }}
      className="border-t border-border/60 pt-4 pb-4"
    >
      <h4 className="ws-t-h2 m-0 mb-2 text-(--ws-enhanced-ws,var(--foreground)) [text-wrap:balance]">
        {title}
      </h4>
      {children}
    </section>
  );
}

function PlanReplyText({ text }: { text: string }) {
  const spans = parseInlineCode(text);
  if (spans.length === 1 && typeof spans[0] === "string")
    return <>{spans[0]}</>;
  return (
    <>
      {spans.map((span, i) =>
        typeof span === "string" ? (
          <span key={i}>{span}</span>
        ) : (
          <code
            key={i}
            className="ws-t-code-dense rounded-sm bg-surface-recessed px-1 py-px [overflow-wrap:anywhere]"
          >
            {span.code}
          </code>
        ),
      )}
    </>
  );
}

/**
 * A plan awaiting approval, drawn directly on BB's thread canvas with the Turn
 * Enhanced response masthead and typography scale: the Plan eyebrow, workstream-accented
 * title, summary, numbered steps, risks, notes, and Approve at the prose
 * reading measure, then the suggested replies across the full width. Once
 * approved, Approve becomes an inline Approved status and the replies
 * disappear; once a suggested reply is sent or the plan is superseded, Approve
 * and the replies disappear so BB's own user message below the plan is the
 * only copy of the reply.
 */
function PlanView({
  plan,
  workstream,
  copy,
  readAloud,
  original,
  controls,
  createdAt,
}: {
  plan: Plan;
  workstream: DocumentWorkstream | null;
  copy: DocumentCopy;
  readAloud?: DocumentReadAloud;
  original?: DocumentAction;
  controls?: PlanControls;
  createdAt?: number;
}) {
  const accented = Boolean(workstream?.color);
  const style = (
    workstream?.color ? workstreamColorStyle(workstream.color) : {}
  ) as CSSProperties;
  const outcome = controls?.outcome ?? null;
  const sending = controls?.sending ?? null;
  const approved = outcome?.kind === "approved" || sending?.kind === "approve";
  const replied = outcome?.kind === "replied" || sending?.kind === "reply";
  const open = outcome === null;
  const busy = sending !== null;
  const replies = plan.replies ?? [];
  const hasTimestamp = isValidTimestamp(createdAt);
  return (
    <section
      data-ws-document=""
      data-ws-plan=""
      data-ws-accented={accented ? "" : undefined}
      style={style}
      className="ws-t-body @container/plan min-w-0 text-foreground [overflow-wrap:anywhere]"
    >
      <header
        data-doc-plan-header=""
        data-has-body=""
        data-has-eyebrow=""
        className="ws-enhanced-header pt-0 pb-4"
      >
        <div className="ws-enhanced-top-row mb-2 flex min-w-0 items-center justify-between gap-2.5">
          <span
            data-doc-plan-label=""
            className="ws-t-eyebrow min-w-0 max-w-full shrink truncate text-(--ws-accent-eyebrow,var(--muted-foreground))" /* slop-ok: 1 Matches the enhanced response inline uppercase eyebrow */
          >
            Plan
          </span>
          <span
            aria-hidden="true"
            className="ws-enhanced-top-rule min-w-0 flex-1"
          />
          <div className="flex shrink-0 items-center gap-2">
            {hasTimestamp ? <DocumentTimestamp createdAt={createdAt} /> : null}
            <div className="flex shrink-0 items-center gap-0.5">
              {original ? <HeaderAction action={original} /> : null}
              {readAloud ? <ReadAloudButton readAloud={readAloud} /> : null}
              <CopyButton copy={copy} />
            </div>
          </div>
        </div>
        <h3
          {...{ [PATH]: "plan.title" }}
          className="ws-t-h1 m-0 text-(--ws-enhanced-ws,var(--foreground)) [text-wrap:balance]"
        >
          <Rich text={plan.title} />
        </h3>
        {plan.summary ? (
          <div className="mt-2">
            <RichParagraphs
              path="plan.summary"
              text={plan.summary}
              className="ws-t-lead m-0 max-w-[58ch] text-foreground [text-wrap:pretty]"
            />
          </div>
        ) : null}
      </header>
      <div className="pt-4">
        <ol role="list" className="m-0 list-none p-0 pb-4">
          {plan.steps.map((step, i) => (
            <li
              key={i}
              {...{ [PATH]: `plan.steps[${i}]` }}
              className="relative flex items-start gap-3 pb-5 last:pb-0"
            >
              {i < plan.steps.length - 1 ? (
                <span
                  aria-hidden
                  className="absolute top-6 bottom-0 left-[11.5px] w-px bg-(--ws-accent-hairline,var(--border))"
                />
              ) : null}
              <span
                aria-hidden
                className="ws-t-label flex size-6 shrink-0 items-center justify-center rounded-full border border-(--ws-accent-hairline,var(--border)) bg-(--ws-accent-surface,transparent) tabular-nums text-(--ws-enhanced-ws,var(--muted-foreground))" /* slop-ok: 1 Tom approved the numbered step rail in the plan design */
              >
                {i + 1}
              </span>
              <div className="min-w-0 max-w-[58ch] flex-1 pt-0.5">
                <p className="ws-t-h3 m-0 text-foreground [text-wrap:pretty]">
                  <Rich text={step.title} />
                </p>
                {step.detail || step.blocks?.length ? (
                  <div className="mt-1.5 flex flex-col gap-2">
                    {step.detail ? (
                      <RichParagraphs
                        path={`plan.steps[${i}].detail`}
                        text={step.detail}
                        className="ws-t-detail m-0 text-muted-foreground [text-wrap:pretty]"
                      />
                    ) : null}
                    {step.blocks?.map((entry, bIdx) => {
                      const blockPath = `plan.steps[${i}].blocks[${bIdx}]`;
                      if (entry.type === "paragraph") {
                        return (
                          <RichParagraphs
                            key={bIdx}
                            path={blockPath}
                            text={entry.text}
                            className="ws-t-detail m-0 text-muted-foreground [text-wrap:pretty]"
                          />
                        );
                      }
                      const List = entry.ordered ? "ol" : "ul";
                      return (
                        <List
                          key={bIdx}
                          {...{ [PATH]: blockPath }}
                          className={`ws-t-detail m-0 space-y-1.5 pl-4 text-muted-foreground marker:text-muted-foreground/70 ${
                            entry.ordered
                              ? "list-decimal marker:tabular-nums"
                              : "list-disc"
                          }`}
                        >
                          {entry.items.map((item, j) => {
                            const parts = listItemParts(item);
                            const primary = entry.ordered
                              ? stripLeadingNumber(parts.text)
                              : parts.text;
                            return (
                              <li
                                key={j}
                                {...{ [PATH]: `${blockPath}.items[${j}]` }}
                                className="[text-wrap:pretty]"
                              >
                                {parts.detail ? (
                                  <>
                                    <span className="font-medium text-foreground">
                                      <Rich text={primary} />
                                    </span>
                                    <div className="mt-0.5 text-muted-foreground">
                                      <RichParagraphs
                                        text={parts.detail}
                                        className="m-0 [text-wrap:pretty]"
                                      />
                                    </div>
                                  </>
                                ) : (
                                  <Rich text={primary} />
                                )}
                              </li>
                            );
                          })}
                        </List>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            </li>
          ))}
        </ol>
        {plan.risks ? (
          <PlanSection title="Risks" path="plan.risks">
            <ul className="m-0 max-w-[58ch] list-disc space-y-1.5 pl-4 text-foreground marker:text-(--ws-enhanced-ws,var(--muted-foreground))">
              {plan.risks.map((risk, i) => (
                <li key={i} className="ws-t-body [text-wrap:pretty]">
                  <Rich text={risk} />
                </li>
              ))}
            </ul>
          </PlanSection>
        ) : null}
        {plan.notes ? (
          <PlanSection title="Notes" path="plan.notes">
            <div className="flex max-w-[58ch] flex-col gap-2">
              {plan.notes.map((note, i) => (
                <p
                  key={i}
                  className="ws-t-body m-0 text-foreground [text-wrap:pretty]"
                >
                  {note.label ? (
                    <>
                      <strong className="font-semibold text-foreground">
                        <Rich text={note.label} />:
                      </strong>{" "}
                    </>
                  ) : null}
                  <Rich text={note.text} />
                </p>
              ))}
            </div>
          </PlanSection>
        ) : null}
        {approved ? (
          <p
            role="status"
            data-plan-approved=""
            className="ws-doc-fade-in ws-t-detail m-0 flex items-center gap-1.5 border-t border-border/60 pt-4 text-muted-foreground"
          >
            <Glyph
              path={CHECK}
              className="h-3.5 w-3.5 shrink-0 text-(--ws-complete-text)"
            />
            Approved
          </p>
        ) : replied || outcome?.kind === "superseded" ? null : (
          <div className="border-t border-border/60 pt-4">
            <Button
              type="button"
              size="sm"
              data-plan-approve=""
              disabled={controls ? !open || busy : undefined}
              onClick={controls?.onApprove}
              className="ws-t-control h-8 px-3 font-semibold"
            >
              Approve
            </Button>
          </div>
        )}
        {controls?.error ? (
          <p role="alert" className="ws-t-detail m-0 mt-2 text-destructive">
            {controls.error}
          </p>
        ) : null}
      </div>
      {open && !approved && !replied && replies.length ? (
        <div
          role="group"
          aria-label="Suggested replies"
          {...{ [PATH]: "plan.replies" }}
          className="mt-4 grid grid-cols-2 gap-1.5 @min-[44rem]/plan:grid-cols-4"
        >
          {replies.map((reply, i) => (
            <button
              key={i}
              type="button"
              data-plan-reply=""
              disabled={controls ? busy : undefined}
              onClick={() => controls?.onReply(reply)}
              {...{ [PATH]: `plan.replies[${i}]` }}
              className="ws-t-control flex min-h-[34px] min-w-0 cursor-pointer items-center justify-between gap-1.5 rounded-lg border border-dashed border-input py-1.5 pr-2 pl-2.5 text-left font-normal text-foreground transition-[background-color,border-color,color] duration-150 hover:border-solid hover:border-border hover:bg-surface-recessed focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default disabled:hover:border-dashed disabled:hover:border-input disabled:hover:bg-transparent" /* slop-ok: 1 Tom approved dashed reply drafts in the plan design */
            >
              <span className="min-w-0">
                <PlanReplyText text={reply} />
              </span>
              <DisclosureChevron className="size-3 -rotate-90" />
            </button>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function DocumentTrailingCommits() {
  const interactions = useContext(DocumentInteractionsContext);
  return <>{interactions?.commitDisclosure?.("trailing") ?? null}</>;
}

export function DocumentView({
  document,
  workstream,
  copy,
  readAloud,
  original,
  showVerdict,
  plan,
  createdAt,
}: {
  document: EnhancedDocument;
  workstream: DocumentWorkstream | null;
  copy: DocumentCopy;
  readAloud?: DocumentReadAloud;
  original?: DocumentAction;
  /** Shows `verdict` on a `EnhancedResponseDocument` when its RecapCard is no longer docked. */
  showVerdict?: boolean;
  plan?: PlanControls;
  /** Epoch ms when the response was generated, shown as live relative time. */
  createdAt?: number;
}) {
  const interactions = useContext(DocumentInteractionsContext);
  const documentPrs = useMemo(
    () => extractDocumentPullRequests(document),
    [document],
  );
  const augmentedInteractions = useMemo<DocumentInteractions | null>(() => {
    if (documentPrs.length === 0) return null;
    const existingScoped = interactions?.prLookup?.scoped;
    if (existingScoped?.length) {
      const existingUrls = new Set(
        existingScoped.map((pr) => pr.url.toLowerCase()),
      );
      if (documentPrs.every((pr) => existingUrls.has(pr.url.toLowerCase()))) {
        return null;
      }
    }
    const mergedScoped = mergePullRequestReferences(
      existingScoped,
      documentPrs,
    );
    return {
      ...interactions,
      prLookup: {
        ...interactions?.prLookup,
        scoped: mergedScoped,
      },
    };
  }, [interactions, documentPrs]);

  let content: ReactNode;
  if (isEnhancedResponseDocument(document)) {
    content = (
      <EnhancedResponseView
        document={document}
        workstream={workstream}
        showVerdict={showVerdict}
        createdAt={createdAt}
      />
    );
  } else if (isPlanDocument(document)) {
    content = (
      <PlanView
        plan={document.plan}
        workstream={workstream}
        copy={copy}
        readAloud={readAloud}
        original={original}
        controls={plan}
        createdAt={createdAt}
      />
    );
  } else {
    const style = (
      workstream?.color ? workstreamColorStyle(workstream.color) : {}
    ) as CSSProperties;
    const hasTimestamp = isValidTimestamp(createdAt);
    content = (
      <section
        data-ws-document=""
        style={style}
        className="min-w-0 text-[13px] leading-[21px] text-foreground"
      >
        <header className="flex min-w-0 items-center gap-3 pb-2">
          <span className="ws-workstream-name min-w-0 flex-1 truncate text-[12px] font-medium leading-[18px]">
            {workstream?.name}
          </span>
          {hasTimestamp ? <DocumentTimestamp createdAt={createdAt} /> : null}
          <div className="flex shrink-0 items-center gap-1">
            {original ? <HeaderAction action={original} /> : null}
            {readAloud ? <ReadAloudButton readAloud={readAloud} /> : null}
            <CopyButton copy={copy} />
          </div>
        </header>
        <div
          data-doc-body=""
          className="@container/doc flex min-w-0 flex-col gap-3 rounded-lg bg-surface-raised px-4 py-3.5 [overflow-wrap:break-word]" /* slop-ok: 1 Tom approved the filled, borderless document surface */
        >
          <Blocks blocks={document.blocks} path="blocks" depth={0} />
          <DocumentTrailingCommits />
        </div>
      </section>
    );
  }

  const effectiveInteractions = augmentedInteractions ?? interactions;
  return (
    <DocumentInteractionsContext.Provider value={effectiveInteractions}>
      {content}
    </DocumentInteractionsContext.Provider>
  );
}
