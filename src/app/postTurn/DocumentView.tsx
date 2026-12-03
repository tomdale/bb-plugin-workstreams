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
  createContext,
  useContext,
  type CSSProperties,
  type ReactNode,
} from "react";
import { Button } from "../../../components/ui/button.tsx";
import { isCommitHash, splitCommitHashes } from "../../domain/commitHash.ts";
import {
  checksSummary,
  fileDisplayLabel,
  foldedTotals,
  isBriefDocument,
  isPlanDocument,
  listItemParts,
  plainText,
  scopeQualifier,
  totalsText,
  type Block,
  type BriefDocument,
  type BriefModule,
  type EnhancedDocument,
  type FindingSeverity,
  type LinkItem,
  type Plan,
  type RichText,
} from "../../domain/postTurn/document.ts";
import { RECAP_STATE_LABEL } from "../../domain/recap.ts";
import {
  exactThreadMention,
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
  LABEL_CLASS,
  LINK,
  MARK_CLASS,
} from "../recap/marks.tsx";
import { STATUS_ROW_CLASS, StatusMark, StatusWord } from "../reply/Panel.tsx";
import { CHECK_STATUS, reportsFailure } from "../reply/status.ts";
import { SECONDARY_CLASS } from "../reply/type.ts";

/** Attribute naming each block's field path, so diagnostics point at it. */
const PATH = "data-doc-path";

const CHEVRON = "M6 4 10 8 6 12";
const CHEVRON_UP = "M4 10 8 6 12 10";
const COPY =
  "M5.5 5.5v-2a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-2 M3.5 5.5h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-6a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1Z";
const INFO =
  "M8 2.75a5.25 5.25 0 1 0 0 10.5 5.25 5.25 0 1 0 0-10.5Z M8 7.25v3.5 M8 5.25v.01";
const USER =
  "M8 7.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z M3.25 13.5a4.75 4.75 0 0 1 9.5 0";

export { INLINE_LINK_CLASS };

/**
 * Draws a thread mention. Kept as a standalone context for callers that supply
 * only thread chips; `DocumentInteractionsContext` carries the full set.
 */
export const ThreadMention = createContext<
  ((threadId: string) => ReactNode) | null
>(null);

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

/**
 * Interactive renderers supplied by the live BB host (`PostTurnDocuments`).
 * In the static preview host, none are supplied and `DocumentView` draws the
 * same visual shapes as static elements so screenshots reflect the live view.
 */
export type DocumentInteractions = {
  thread?: (threadId: string) => ReactNode;
  sha?: (sha: string) => ReactNode;
  file?: (props: DocumentFileLinkProps) => ReactNode;
  url?: (props: DocumentUrlLinkProps) => ReactNode;
  copyCode?: (code: string) => ReactNode;
};

export const DocumentInteractionsContext =
  createContext<DocumentInteractions | null>(null);

function StaticSha({ sha }: { sha: string }) {
  return (
    <span
      data-doc-sha={sha}
      className={`font-mono text-[0.923em] ${INLINE_LINK_CLASS}`}
    >
      {sha.slice(0, 7)}
    </span>
  );
}

function CommitHash({ sha }: { sha: string }) {
  const interactions = useContext(DocumentInteractionsContext);
  if (interactions?.sha) return <>{interactions.sha(sha)}</>;
  return <StaticSha sha={sha} />;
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

function InlineUrlLink({ url, label }: { url: string; label: string }) {
  const interactions = useContext(DocumentInteractionsContext);
  if (interactions?.url)
    return <>{interactions.url({ url, label, chip: false })}</>;
  return (
    <span data-doc-url={url} className={INLINE_LINK_CLASS}>
      {label}
    </span>
  );
}

const BARE_URL = /https?:\/\/[^\s<>()]+/g;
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

function ThreadChip({ threadId }: { threadId: string }) {
  const interactions = useContext(DocumentInteractionsContext);
  const mention = interactions?.thread ?? useContext(ThreadMention);
  if (!mention) {
    return (
      <span
        data-doc-thread={threadId}
        className="-my-[0.5em] inline-flex max-w-[16rem] items-baseline gap-0.5 rounded-full border border-border bg-surface-raised/50 py-0.5 pl-1 pr-1.5 align-middle text-[11px] font-normal leading-4 text-foreground" /* slop-ok: 2 Matches BB's native thread mention chip */
      >
        <Glyph
          path={USER}
          className="size-3 shrink-0 self-center text-muted-foreground"
        />
        <span className="min-w-0 truncate">{threadId}</span>
      </span>
    );
  }
  return (
    <span className="-my-[0.5em] inline-block max-w-[16rem] align-middle leading-none [&>a]:text-[0.85em]">
      {mention(threadId)}
    </span>
  );
}

/**
 * A literal string, with `@thread:<id>` mentions, bare HTTP(S) URLs, and
 * lowercase commit hashes rendered through the active interaction context
 * (or their static preview form).
 */
function Literal({ text }: { text: string }) {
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
  const renderUrlsAndHashes = (chunk: string, keyPrefix: string) => {
    const parts = splitBareUrls(chunk);
    if (parts.length === 1 && typeof parts[0] === "string")
      return renderHashes(chunk, keyPrefix);
    return parts.map((part, j) =>
      typeof part === "string" ? (
        <span key={`${keyPrefix}-u${j}`}>
          {renderHashes(part, `${keyPrefix}-u${j}`)}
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
    return <>{renderUrlsAndHashes(text, "t")}</>;
  return (
    <>
      {mentions.map((part, i) =>
        typeof part === "string" ? (
          <span key={i}>{renderUrlsAndHashes(part, `m${i}`)}</span>
        ) : (
          <ThreadChip key={i} threadId={part.threadId} />
        ),
      )}
    </>
  );
}

function Rich({ text }: { text: RichText }) {
  if (typeof text === "string") return <Literal text={text} />;
  return (
    <>
      {text.map((span, i) => {
        if (typeof span === "string")
          return (
            <span key={i}>
              <Literal text={span} />
            </span>
          );
        if ("code" in span) {
          const threadId = exactThreadMention(span.code);
          if (threadId) return <ThreadChip key={i} threadId={threadId} />;
          if (isCommitHash(span.code))
            return <CommitHash key={i} sha={span.code.trim()} />;
          return (
            <code
              key={i}
              className="rounded-sm bg-surface-recessed px-1 py-px font-mono text-[12px]"
            >
              {span.code}
            </code>
          );
        }
        if ("url" in span)
          return <InlineUrlLink key={i} url={span.url} label={span.label} />;
        return (
          <InlineFileLink
            key={i}
            file={span.file}
            label={
              span.label ?? fileDisplayLabel(span.file, span.line, span.endLine)
            }
            line={span.line}
            endLine={span.endLine}
          />
        );
      })}
    </>
  );
}

function Rows({
  block,
  path,
}: {
  block: Extract<Block, { type: "rows" }>;
  path: string;
}) {
  return (
    <div {...{ [PATH]: path }} data-doc-rows="" className="min-w-0">
      {block.title ? (
        <p className="m-0 mb-2 text-[12px] font-semibold leading-[18px] text-foreground">
          <Rich text={block.title} />
        </p>
      ) : null}
      <dl className="m-0 grid grid-cols-[minmax(4.5rem,max-content)_minmax(0,1fr)] gap-x-4 divide-y divide-border @max-[24rem]/doc:grid-cols-1">
        {block.items.map((item, i) => (
          <div
            key={i}
            {...{ [PATH]: `${path}.items[${i}]` }}
            className="col-span-full grid grid-cols-subgrid gap-y-0.5 py-2 first:pt-0 last:pb-0 @max-[24rem]/doc:grid-cols-1"
          >
            <dt
              className={`${LABEL_CLASS} whitespace-nowrap text-muted-foreground`}
            >
              <Rich text={item.label} />
            </dt>
            <dd className="m-0 min-w-0">
              <div className="[text-wrap:pretty]">
                <Rich text={item.text} />
              </div>
              {item.detail ? (
                <div
                  className={`mt-0.5 text-muted-foreground [text-wrap:pretty] ${SECONDARY_CLASS}`}
                >
                  <Rich text={item.detail} />
                </div>
              ) : null}
            </dd>
          </div>
        ))}
      </dl>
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
    <div {...{ [PATH]: path }} data-doc-links="" className="min-w-0">
      {block.title ? (
        <p className="m-0 mb-2 text-[12px] font-semibold leading-[18px] text-foreground">
          <Rich text={block.title} />
        </p>
      ) : null}
      <ul
        aria-label={block.title ? plainText(block.title) : "Links"}
        className="m-0 flex list-none flex-wrap gap-1.5 p-0"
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
  const folded = foldedTotals(block.items);
  return (
    <details
      {...{ [PATH]: path }}
      data-doc-checks=""
      open={failing || undefined}
      className={`group/checks min-w-0 rounded-lg border ${
        failing ? "border-(--ws-failed-border)" : "border-border"
      }`}
    >
      <summary className="flex cursor-pointer list-none items-baseline gap-2 px-3.5 py-2.5 [&::-webkit-details-marker]:hidden">
        <Glyph
          path={CHEVRON}
          className={`${MARK_CLASS} shrink-0 self-start text-muted-foreground transition-transform group-open/checks:rotate-90`}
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
            <li
              key={i}
              {...{ [PATH]: `${path}.items[${i}]` }}
              className={`${STATUS_ROW_CLASS} px-3.5 py-2`}
            >
              <StatusMark status={status} />
              <div className="min-w-0">
                <div
                  className={reportsFailure(item.result) ? "font-medium" : ""}
                >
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
                    <Rich text={item.detail} />
                  </div>
                ) : null}
              </div>
              <StatusWord status={status} />
            </li>
          );
        })}
      </ul>
    </details>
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
        <table className="w-full border-collapse text-left">
          <thead>
            <tr>
              {block.columns.map((column, i) => (
                <th
                  key={i}
                  scope="col"
                  className="border-b border-border py-2 pr-4 align-bottom font-medium whitespace-nowrap text-muted-foreground last:pr-0"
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
                    className={`border-b border-border py-2 pr-4 align-top tabular-nums last:pr-0 ${
                      typeof value === "number" ? "whitespace-nowrap" : ""
                    }`}
                  >
                    {typeof value === "number" ? (
                      value.toLocaleString("en-US")
                    ) : (
                      <Rich text={value} />
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {block.caption ? (
        <p className={`m-0 mt-2 text-muted-foreground ${SECONDARY_CLASS}`}>
          <Rich text={block.caption} />
        </p>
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
              <p key={i} {...data} className="m-0 [text-wrap:pretty]">
                <Rich text={block.text} />
              </p>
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
                          <Rich text={parts.detail} />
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
              <div
                key={i}
                {...data}
                data-doc-note=""
                className="grid grid-cols-[14px_minmax(0,1fr)] gap-x-2.5 rounded-lg border border-(--ws-review-border) bg-(--ws-review-surface) px-3.5 py-2.5" /* slop-ok: 1 Tom approved this bordered note in the C07 design */
              >
                <Glyph
                  path={INFO}
                  className={`${MARK_CLASS} text-(--ws-review-text)`}
                />
                <p className="m-0 [text-wrap:pretty]">
                  <Rich text={block.text} />
                </p>
              </div>
            );
          case "callout":
            return (
              <div
                key={i}
                {...data}
                data-doc-callout=""
                className="rounded-lg border border-(--ws-review-border) bg-(--ws-review-surface) px-4 py-3" /* slop-ok: 1 Tom approved this bordered callout in the C11 design */
              >
                {block.label ? (
                  <p
                    className={`m-0 font-medium text-(--ws-review-text) ${SECONDARY_CLASS}`}
                  >
                    <Rich text={block.label} />
                  </p>
                ) : null}
                <p className="m-0 text-[15px] font-semibold leading-[22px] text-foreground [text-wrap:pretty]">
                  <Rich text={block.title} />
                </p>
                {block.text ? (
                  <p className="m-0 mt-1 text-muted-foreground [text-wrap:pretty]">
                    <Rich text={block.text} />
                  </p>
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

const SEVERITY_DOT: Record<FindingSeverity, string> = {
  high: "bg-(--ws-failed-text)",
  medium: "bg-(--ws-needs-input-text)",
  low: "bg-muted-foreground/60",
  info: "bg-muted-foreground/40",
};

const SEVERITY_LABEL: Record<FindingSeverity, string> = {
  high: "High",
  medium: "Medium",
  low: "Low",
  info: "Info",
};

const VERDICT_STATE_TEXT: Record<
  NonNullable<NonNullable<BriefDocument["verdict"]>["state"]>,
  string
> = {
  complete: "text-(--ws-complete-text)",
  review: "text-(--ws-review-text)",
  waiting: "text-(--ws-waiting-text)",
  blocked: "text-(--ws-needs-input-text)",
};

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
      className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[12px] leading-[18px] text-muted-foreground hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
    >
      {action.label}
    </button>
  );
}

function FindingsModule({
  mod,
  path,
}: {
  mod: Extract<BriefModule, { type: "findings" }>;
  path: string;
}) {
  return (
    <div {...{ [PATH]: path }} data-doc-findings="" className="min-w-0">
      <p className="m-0 mb-2 text-[12px] font-semibold leading-[18px] text-foreground">
        <Rich text={mod.title} />
      </p>
      <ul className="m-0 list-none divide-y divide-border/60 p-0">
        {mod.items.map((item, i) => (
          <li
            key={i}
            {...{ [PATH]: `${path}.items[${i}]` }}
            className="grid grid-cols-[12px_minmax(0,1fr)] gap-x-2.5 py-2 first:pt-0 last:pb-0"
          >
            <span
              aria-label={SEVERITY_LABEL[item.severity]}
              className={`mt-[7px] size-1.5 justify-self-center rounded-full ${SEVERITY_DOT[item.severity]}`}
            />
            <div className="min-w-0">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <span className="font-medium text-foreground [text-wrap:pretty]">
                  <Rich text={item.summary} />
                </span>
                {item.location ? (
                  <span className={`shrink-0 ${SECONDARY_CLASS}`}>
                    {"url" in item.location ? (
                      <InlineUrlLink
                        url={item.location.url}
                        label={item.location.label}
                      />
                    ) : (
                      <InlineFileLink
                        file={item.location.file}
                        label={
                          item.location.label ??
                          fileDisplayLabel(
                            item.location.file,
                            item.location.line,
                            item.location.endLine,
                          )
                        }
                        line={item.location.line}
                        endLine={item.location.endLine}
                      />
                    )}
                  </span>
                ) : null}
              </div>
              {item.detail ? (
                <div
                  className={`mt-0.5 text-muted-foreground [text-wrap:pretty] ${SECONDARY_CLASS}`}
                >
                  <Rich text={item.detail} />
                </div>
              ) : null}
              {item.action ? (
                <div
                  className={`mt-1 text-foreground/90 [text-wrap:pretty] ${SECONDARY_CLASS}`}
                >
                  <span className="font-medium text-muted-foreground">
                    Fix:{" "}
                  </span>
                  <Rich text={item.action} />
                </div>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ComparisonModule({
  mod,
  path,
}: {
  mod: Extract<BriefModule, { type: "comparison" }>;
  path: string;
}) {
  const label = plainText(mod.title);
  return (
    <figure
      {...{ [PATH]: path }}
      data-doc-comparison=""
      className="m-0 min-w-0"
    >
      <figcaption className="mb-2 text-[12px] font-semibold leading-[18px] text-foreground">
        <Rich text={mod.title} />
      </figcaption>
      <div
        role="region"
        aria-label={label}
        tabIndex={0}
        data-doc-scroll=""
        className="min-w-0 overflow-x-auto rounded-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        <table className="w-full border-collapse text-left">
          <thead>
            <tr>
              {mod.columns.map((column, i) => (
                <th
                  key={i}
                  scope="col"
                  className="border-b border-border py-1.5 pr-4 align-bottom text-[11px] font-medium whitespace-nowrap text-muted-foreground last:pr-0"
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
                  row.recommended ? "bg-(--ws-review-surface)" : undefined
                }
              >
                {row.cells.map((value, j) => (
                  <td
                    key={j}
                    className={`border-b border-border/60 py-2 pr-4 align-top tabular-nums last:pr-0 ${
                      j === 0 && row.recommended
                        ? "pl-2 font-medium text-(--ws-review-text)"
                        : j === 0
                          ? "font-medium"
                          : ""
                    } ${typeof value === "number" ? "whitespace-nowrap" : ""}`}
                  >
                    {typeof value === "number" ? (
                      value.toLocaleString("en-US")
                    ) : (
                      <Rich text={value} />
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {mod.note ? (
        <p className={`m-0 mt-2 text-muted-foreground ${SECONDARY_CLASS}`}>
          <Rich text={mod.note} />
        </p>
      ) : null}
    </figure>
  );
}

function ExcerptModule({
  mod,
  path,
}: {
  mod: Extract<BriefModule, { type: "excerpt" }>;
  path: string;
}) {
  const interactions = useContext(DocumentInteractionsContext);
  const copy = interactions?.copyCode ? interactions.copyCode(mod.code) : null;
  return (
    <div
      {...{ [PATH]: path }}
      data-doc-code=""
      data-doc-excerpt=""
      className="min-w-0 overflow-hidden rounded-md bg-surface-recessed"
    >
      <div className="flex min-w-0 items-center gap-2 border-b border-border/60 px-3 py-1.5">
        <span className="min-w-0 flex-1 truncate text-[11px] font-medium text-muted-foreground">
          <Rich text={mod.label} />
        </span>
        {mod.source ? (
          <span className="shrink-0 text-[11px]">
            <InlineFileLink
              file={mod.source.file}
              label={
                mod.source.label ??
                fileDisplayLabel(
                  mod.source.file,
                  mod.source.line,
                  mod.source.endLine,
                )
              }
              line={mod.source.line}
              endLine={mod.source.endLine}
            />
          </span>
        ) : null}
        {copy}
      </div>
      <pre
        data-doc-scroll=""
        tabIndex={0}
        className="m-0 overflow-x-auto px-3 py-2.5 font-mono text-[12px] leading-[18px] text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        <code>{mod.code}</code>
      </pre>
    </div>
  );
}

function CaveatModule({
  mod,
  path,
}: {
  mod: Extract<BriefModule, { type: "caveat" }>;
  path: string;
}) {
  const warning = mod.tone === "warning";
  return (
    <div
      {...{ [PATH]: path }}
      data-doc-caveat={mod.tone}
      className={`grid grid-cols-[14px_minmax(0,1fr)] gap-x-2.5 rounded-lg border px-3.5 py-2.5 ${
        warning
          ? "border-(--ws-needs-input-border) bg-(--ws-needs-input-surface)"
          : "border-(--ws-review-border) bg-(--ws-review-surface)"
      }`} /* slop-ok: 1 Tom approved this bordered notice treatment matching note/callout */
    >
      <Glyph
        path={warning ? WARNING : INFO}
        className={`${MARK_CLASS} ${
          warning ? "text-(--ws-needs-input-text)" : "text-(--ws-review-text)"
        }`}
      />
      <div className="min-w-0">
        {mod.title ? (
          <p className="m-0 text-[12px] font-semibold leading-[18px] text-foreground">
            <Rich text={mod.title} />
          </p>
        ) : null}
        <p className="m-0 [text-wrap:pretty]">
          <Rich text={mod.text} />
        </p>
      </div>
    </div>
  );
}

function BriefModules({ modules }: { modules: readonly BriefModule[] }) {
  return (
    <>
      {modules.map((mod, i) => {
        const at = `modules[${i}]`;
        const divider = i > 0 ? "border-t border-border/60 pt-3" : "";
        let content: ReactNode;
        switch (mod.type) {
          case "rows":
            content = <Rows block={mod} path={at} />;
            break;
          case "findings":
            content = <FindingsModule mod={mod} path={at} />;
            break;
          case "checks":
            content = <Checks block={mod} path={at} />;
            break;
          case "comparison":
            content = <ComparisonModule mod={mod} path={at} />;
            break;
          case "excerpt":
            content = <ExcerptModule mod={mod} path={at} />;
            break;
          case "caveat":
            content = <CaveatModule mod={mod} path={at} />;
            break;
          case "links":
            content = <LinksBlock block={mod} path={at} />;
            break;
        }
        return divider ? (
          <div key={i} className={divider}>
            {content}
          </div>
        ) : (
          <div key={i}>{content}</div>
        );
      })}
    </>
  );
}

function BriefView({
  document,
  workstream,
  copy,
  original,
  showVerdict = false,
}: {
  document: BriefDocument;
  workstream: DocumentWorkstream | null;
  copy: DocumentCopy;
  original?: DocumentAction;
  showVerdict?: boolean;
}) {
  const style = (
    workstream?.color ? workstreamColorStyle(workstream.color) : {}
  ) as CSSProperties;
  const verdict = showVerdict ? document.verdict : undefined;
  return (
    <section
      data-ws-document=""
      data-ws-brief=""
      style={style}
      className="min-w-0 text-[13px] leading-[21px] text-foreground"
    >
      <header className="flex min-w-0 items-center gap-2 pb-1.5">
        {verdict ? (
          <div
            data-doc-verdict=""
            className="flex min-w-0 flex-1 items-baseline gap-2"
          >
            {verdict.state ? (
              <span
                className={`shrink-0 text-[11px] font-medium leading-[16px] ${VERDICT_STATE_TEXT[verdict.state]}`}
              >
                {RECAP_STATE_LABEL[verdict.state]}
              </span>
            ) : null}
            <span className="min-w-0 truncate text-[12px] font-semibold leading-[18px] text-foreground">
              {verdict.headline}
            </span>
          </div>
        ) : (
          <span className="ws-workstream-name min-w-0 flex-1 truncate text-[12px] font-medium leading-[18px]">
            {workstream?.name}
          </span>
        )}
        <div className="flex shrink-0 items-center gap-1">
          {original ? <HeaderAction action={original} /> : null}
          <CopyButton copy={copy} />
        </div>
      </header>
      <div
        data-doc-body=""
        className="@container/doc flex min-w-0 flex-col gap-3 rounded-lg bg-surface-raised px-4 py-3.5 [overflow-wrap:break-word]" /* slop-ok: 1 Tom approved the filled, borderless document surface */
      >
        {document.lead ? (
          <p
            {...{ [PATH]: "lead" }}
            data-doc-lead=""
            className="m-0 [text-wrap:pretty]"
          >
            <Rich text={document.lead} />
          </p>
        ) : null}
        <BriefModules modules={document.modules} />
      </div>
    </section>
  );
}

function CopyButton({ copy }: { copy: DocumentCopy }) {
  return (
    <button
      type="button"
      onClick={copy.onClick}
      className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-0.5 text-[12px] leading-[18px] text-muted-foreground hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
    >
      {copy.icon}
      {copy.label}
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
      className="border-t border-border pt-3.5 pb-4"
    >
      <h4 className="m-0 mb-2 text-[13px] font-semibold leading-4">{title}</h4>
      {children}
    </section>
  );
}

/**
 * A plan awaiting approval, drawn without the document surface: the Plan
 * label, its title and summary, numbered steps, risks, notes, and Approve, all
 * at a reading measure, then the suggested replies across the full width.
 * Once the plan is answered, Approve gives way to a sent line or is disabled,
 * and the replies to the one that was sent or to nothing.
 */
function PlanView({
  plan,
  copy,
  original,
  controls,
}: {
  plan: Plan;
  copy: DocumentCopy;
  original?: DocumentAction;
  controls?: PlanControls;
}) {
  const outcome = controls?.outcome ?? null;
  const sending = controls?.sending ?? null;
  const approved = outcome?.kind === "approved" || sending?.kind === "approve";
  const sent =
    outcome?.kind === "replied"
      ? outcome.message
      : sending?.kind === "reply"
        ? sending.message
        : null;
  const open = outcome === null;
  const busy = sending !== null;
  const replies = plan.replies ?? [];
  return (
    <section
      data-ws-document=""
      data-ws-plan=""
      className="@container/plan min-w-0 text-[13px] leading-[21px] text-foreground [overflow-wrap:break-word]"
    >
      <div className="max-w-[420px]">
        <header className="flex min-w-0 items-center gap-3">
          <span className="min-w-0 flex-1 text-[13px] font-semibold leading-4">
            Plan
          </span>
          <div className="flex shrink-0 items-center gap-1">
            {original ? <HeaderAction action={original} /> : null}
            <CopyButton copy={copy} />
          </div>
        </header>
        <h3
          {...{ [PATH]: "plan.title" }}
          className="m-0 mt-2 mb-1.5 text-[23px] font-semibold leading-[27px] tracking-[-0.01em] [text-wrap:balance]"
        >
          <Rich text={plan.title} />
        </h3>
        {plan.summary ? (
          <p
            {...{ [PATH]: "plan.summary" }}
            className="m-0 mb-5 text-[15px] leading-[22px] [text-wrap:pretty]"
          >
            <Rich text={plan.summary} />
          </p>
        ) : null}
        <ol role="list" className="m-0 list-none p-0 pb-[18px]">
          {plan.steps.map((step, i) => (
            <li
              key={i}
              {...{ [PATH]: `plan.steps[${i}]` }}
              className="relative grid grid-cols-[24px_minmax(0,1fr)] gap-2.5 pb-4 last:pb-0"
            >
              {i < plan.steps.length - 1 ? (
                <span
                  aria-hidden
                  className="absolute top-6 bottom-0 left-[11.5px] w-px bg-border"
                />
              ) : null}
              <span
                aria-hidden
                className="flex size-6 items-center justify-center rounded-full border border-border text-[12px] leading-4 tabular-nums text-muted-foreground" /* slop-ok: 1 Tom approved the numbered step rail in the plan design */
              >
                {i + 1}
              </span>
              <div className="min-w-0 pt-0.5">
                <p className="m-0 font-semibold [text-wrap:pretty]">
                  <Rich text={step.title} />
                </p>
                {step.detail ? (
                  <p className="m-0 mt-[3px] text-[12px] leading-4 text-muted-foreground [text-wrap:pretty]">
                    <Rich text={step.detail} />
                  </p>
                ) : null}
              </div>
            </li>
          ))}
        </ol>
        {plan.risks ? (
          <PlanSection title="Risks" path="plan.risks">
            <ul className="m-0 list-disc space-y-1.5 pl-5">
              {plan.risks.map((risk, i) => (
                <li key={i} className="[text-wrap:pretty]">
                  <Rich text={risk} />
                </li>
              ))}
            </ul>
          </PlanSection>
        ) : null}
        {plan.notes ? (
          <PlanSection title="Notes" path="plan.notes">
            <div className="flex flex-col gap-2">
              {plan.notes.map((note, i) => (
                <p key={i} className="m-0 [text-wrap:pretty]">
                  {note.label ? (
                    <>
                      <strong className="font-semibold">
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
            className="m-0 flex items-center gap-1.5 border-t border-border pt-4 text-[12px] leading-4 text-muted-foreground"
          >
            <Glyph
              path={CHECK}
              className="h-3.5 w-3.5 shrink-0 text-(--ws-complete-text)"
            />
            Approved
          </p>
        ) : outcome?.kind === "superseded" ? null : (
          <div className="border-t border-border pt-4">
            <Button
              type="button"
              size="sm"
              data-plan-approve=""
              disabled={controls ? !open || busy : undefined}
              onClick={controls?.onApprove}
              className="h-8 px-3 text-[13px] font-semibold"
            >
              Approve
            </Button>
          </div>
        )}
        {controls?.error ? (
          <p
            role="alert"
            className="m-0 mt-2 text-[12px] leading-4 text-destructive"
          >
            {controls.error}
          </p>
        ) : null}
      </div>
      {sent !== null ? (
        <div className="mt-4 flex justify-end">
          <p
            role="status"
            aria-label={`Sent: ${sent}`}
            data-plan-sent=""
            className="m-0 max-w-[85%] rounded-xl border border-border bg-surface-recessed px-3 py-[9px] [text-wrap:pretty]" /* slop-ok: 1 Tom approved the sent reply bubble in the plan design */
          >
            {sent}
          </p>
        </div>
      ) : open && !approved && replies.length ? (
        <div
          role="group"
          aria-label="Suggested replies"
          {...{ [PATH]: "plan.replies" }}
          className="mt-4 grid grid-cols-2 gap-1.5 @min-[40rem]/plan:grid-cols-4"
        >
          {replies.map((reply, i) => (
            <button
              key={i}
              type="button"
              data-plan-reply=""
              disabled={controls ? busy : undefined}
              onClick={() => controls?.onReply(reply)}
              {...{ [PATH]: `plan.replies[${i}]` }}
              className="flex min-h-[34px] min-w-0 cursor-pointer items-center justify-between gap-1 rounded-lg border border-dashed border-input py-[5px] pr-2 pl-2.5 text-left text-[12px] leading-4 text-foreground hover:border-solid hover:border-border hover:bg-surface-recessed focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default disabled:hover:border-dashed disabled:hover:border-input disabled:hover:bg-transparent" /* slop-ok: 1 Tom approved dashed reply drafts in the plan design */
            >
              <span className="min-w-0">{reply}</span>
              <Glyph
                path={CHEVRON_UP}
                className="h-3 w-3 shrink-0 text-muted-foreground"
              />
            </button>
          ))}
        </div>
      ) : null}
    </section>
  );
}

export function DocumentView({
  document,
  workstream,
  copy,
  original,
  showVerdict,
  plan,
}: {
  document: EnhancedDocument;
  workstream: DocumentWorkstream | null;
  copy: DocumentCopy;
  original?: DocumentAction;
  /** Shows `verdict` on a `BriefDocument` when its RecapCard is no longer docked. */
  showVerdict?: boolean;
  plan?: PlanControls;
}) {
  if (isBriefDocument(document))
    return (
      <BriefView
        document={document}
        workstream={workstream}
        copy={copy}
        original={original}
        showVerdict={showVerdict}
      />
    );
  if (isPlanDocument(document))
    return (
      <PlanView
        plan={document.plan}
        copy={copy}
        original={original}
        controls={plan}
      />
    );
  const style = (
    workstream?.color ? workstreamColorStyle(workstream.color) : {}
  ) as CSSProperties;
  return (
    <section
      data-ws-document=""
      style={style}
      className="min-w-0 text-[13px] leading-[21px] text-foreground"
    >
      <header className="flex min-w-0 items-center gap-3 pb-2">
        <span className="ws-workstream-name min-w-0 flex-1 truncate text-[12px] font-medium leading-[18px]">
          {workstream?.name}
        </span>
        <div className="flex shrink-0 items-center gap-1">
          {original ? <HeaderAction action={original} /> : null}
          <CopyButton copy={copy} />
        </div>
      </header>
      <div
        data-doc-body=""
        className="@container/doc flex min-w-0 flex-col gap-3 rounded-lg bg-surface-raised px-4 py-3.5 [overflow-wrap:break-word]" /* slop-ok: 1 Tom approved the filled, borderless document surface */
      >
        <Blocks blocks={document.blocks} path="blocks" depth={0} />
      </div>
    </section>
  );
}
