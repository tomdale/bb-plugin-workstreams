import type { Dispatch, ReactNode, RefObject, SetStateAction } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  createContext,
  Fragment,
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { cn } from "@/lib/utils";
import {
  FloatingRestorePill,
  IconButton,
  InlineError,
  KeyChip,
} from "../primitives/index.ts";
import { menuSurfaceClass } from "../primitives/menu.ts";
import { StatusDot } from "../primitives/StatusDot.tsx";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { useIsCompactViewport } from "@/components/ui/hooks/use-compact-viewport";
import {
  Markdown,
  UrlLink,
  experimental_FileLink as FileLink,
  experimental_useAppPanel,
  useComposer,
  useRpc,
  useBbNavigate,
  type PluginSidebarThread,
} from "@get-bb/plugin-sdk/app";
import type { RpcContract } from "../../server/contract.ts";
import { recapHostFileLink } from "../../domain/recapFileLinks.ts";
import { usePendingQuestion } from "../question/pending.ts";
import { usePrReviewSession } from "../prReview/store.ts";
import { shareJson } from "../structuralSharing.ts";
import { useThreadChanged } from "../useChanged.ts";
import { useSharedServerStateSelector } from "../serverState.ts";
import { isCurrent, type WorkState } from "../../domain/analysis.ts";
import {
  analysisArchiveId,
  fileTarget,
  itemParts,
  recapDisplayLabel,
  recapSegments,
  type Recap,
  type RecapFiles,
  type RecapItem,
  type RecapLink,
  type NextAction,
  type WaitingAgent,
} from "../../domain/recap.ts";
import type { RecapLayout } from "../../domain/recapPrefs.ts";
import { useRecapPrefs } from "../recap/prefs.ts";
import { useArchiveOffer } from "../archive/useArchiveOffer.ts";
import {
  animateCardIn,
  animateCardOut,
  followResizes,
  growSlot,
  holdSpace,
  observeSlotHeight,
} from "./recapMotion.ts";
import { WaitingPullRequestWatches } from "./WaitingPullRequestWatches.tsx";
import { useContinuing } from "./useContinuing.ts";
import { useCrownBackground } from "./useCrownBackground.ts";
import { ThreadChip } from "../thread/ThreadChip.tsx";
import { MentionText } from "../sidebar/MentionText.tsx";
import {
  useSidebarThread,
  useSidebarThreadsById,
} from "../useStableSidebarThreads.ts";
import type { HeldSpace } from "./recapMotion.ts";
import { Hint } from "../Hint.tsx";
import {
  CHECK,
  CHIP_CLASS,
  FILE,
  Glyph,
  LABEL_CLASS,
  LABEL_GUTTER_CLASS,
  LINK,
  MARK_CLASS,
  MARK_ROW_CLASS,
  PHONE_SECONDARY,
} from "../recap/marks.tsx";
import { CommitScopeProvider, Sha, type CommitOpener } from "../recap/Sha.tsx";
import {
  THREAD_COMMIT_TAB,
  openCommitTab,
  useRegisterThreadComposer,
  useRegisterThreadPanel,
} from "../commit/panel.ts";
import { usePortalScopeProps } from "@/lib/portal-scope";
import {
  useArrivingEnhancedResponse,
  useTurnHasLiveEnhancedResponse,
} from "../postTurn/activeEnhancedResponses.ts";
import {
  notifyThreadSubmitted,
  observeComposerSendModifier,
  registerThreadComposerDraft,
} from "../upNext/advanceOnSend.ts";
import { isMacPlatform } from "../debug/feedbackStore.ts";
import { usePrefsRealtime, usePrefsSelector } from "../prefs.ts";

const CARD_CLASS =
  "@container/recap relative mx-auto mb-3 w-full min-w-0 max-w-4xl rounded-lg border text-foreground";

/**
 * Each state's color token (src/app/theme/tokens.css) colors the card's
 * border, background, state line, row labels, and row rules; everything else
 * stays neutral.
 */
export const ACCENT: Record<
  Recap["state"],
  { card: string; text: string; rules: string; footer: string }
> = {
  waiting: {
    card: "border-(--ws-waiting-border) bg-(--ws-waiting-surface)",
    text: "text-(--ws-waiting-text)",
    rules: "[&>section+section]:border-(--ws-waiting-rule)",
    footer: "border-(--ws-waiting-rule) bg-(--ws-waiting-footer)",
  },
  complete: {
    card: "border-(--ws-complete-border) bg-(--ws-complete-surface)",
    text: "text-(--ws-complete-text)",
    rules: "[&>section+section]:border-(--ws-complete-rule)",
    footer: "border-(--ws-complete-rule) bg-(--ws-complete-footer)",
  },
  blocked: {
    card: "border-(--ws-blocked-border) bg-(--ws-blocked-surface)",
    text: "text-(--ws-blocked-text)",
    rules: "[&>section+section]:border-(--ws-blocked-rule)",
    footer: "border-(--ws-blocked-rule) bg-(--ws-blocked-footer)",
  },
};

function cardClass(state: Recap["state"], layout: RecapLayout) {
  return cn(
    CARD_CLASS,
    layout === "minimal" ? "px-3 py-2" : "px-4 py-3",
    ACCENT[state].card,
  );
}

// The card's type follows BB's own scale. BB sets its text in the `--text-*`
// tokens and, on a phone (a viewport under 768px with a coarse pointer), moves
// a size up: `text-sm max-md:pointer-coarse:text-base`. The fluid sizes below
// suit a narrow desktop pane, but on a phone they would shrink the card's text
// under the timeline's body text, so there the primary text is `text-base`
// (the timeline's size) and the secondary text `text-xs`.
const PHONE_PRIMARY = "max-md:pointer-coarse:text-base";

// What happened is the card's primary text.
const BODY_CLASS = `text-[clamp(0.625rem,calc(0.4375rem+0.9375cqi),0.8125rem)] leading-[1.5] ${PHONE_PRIMARY} [text-wrap:pretty]`;
const GOAL_CLASS = `text-[clamp(0.8125rem,calc(0.5rem+1.75cqi),1.0625rem)] leading-[1.4] ${PHONE_PRIMARY} [text-wrap:wrap]`;
// The compact layout steps every size down so the card stays short.
const COMPACT_BODY_CLASS = `text-[clamp(0.625rem,calc(0.375rem+0.875cqi),0.75rem)] leading-[1.45] ${PHONE_PRIMARY} [text-wrap:pretty]`;
const COMPACT_GOAL_CLASS = `text-[clamp(0.6875rem,calc(0.375rem+1.375cqi),0.875rem)] leading-[1.35] ${PHONE_PRIMARY} [text-wrap:wrap]`;

/** True inside a compact card; selects the smaller type scale. */
const CompactContext = createContext(false);
type MarkdownDocument = NonNullable<
  React.ComponentProps<typeof Markdown>["experimental_document"]
>;
const MarkdownDocumentContext = createContext<MarkdownDocument | undefined>(
  undefined,
);
const useBodyClass = () =>
  useContext(CompactContext) ? COMPACT_BODY_CLASS : BODY_CLASS;

const MARKDOWN_CLASS =
  "text-inherit [&_*]:!text-inherit [&_*]:!text-[length:inherit] [&_*]:!leading-[inherit] [&_p]:!m-0 [&_code]:!rounded [&_code]:!px-1 [&_code]:!py-px [&_code]:!text-[0.923em]";

/**
 * One recap line through BB's markdown, so inline code, emphasis, and links
 * survive. Commit hashes and `@thread:<id>` mentions render here between
 * inline Markdown runs so they match enhanced responses' commit links and thread
 * chips. The overrides keep BB's paragraph and code styles inside the recap's
 * type scale.
 */
export const RecapText = memo(function RecapText({
  text,
  className = "",
  typeClass,
}: {
  text: string;
  className?: string;
  typeClass?: string;
}) {
  const scale = useBodyClass();
  typeClass ??= scale;
  const segments = useMemo(() => recapSegments(text), [text]);
  const experimental_document = useContext(MarkdownDocumentContext);
  if (segments.length === 1 && segments[0]!.kind === "markdown")
    return (
      <Markdown
        content={segments[0]!.text}
        experimental_document={experimental_document}
        className={`min-w-0 ${typeClass} ${MARKDOWN_CLASS} ${className}`}
      />
    );
  return (
    <div className={`min-w-0 ${typeClass} ${className}`}>
      {segments.map((segment, index) => {
        if (segment.kind === "sha")
          return (
            <Sha
              key={index}
              sha={segment.sha}
              url={segment.url}
              repository={segment.repository}
              label={segment.label}
            />
          );
        if (segment.kind === "thread")
          return (
            <ThreadChip
              key={index}
              threadId={segment.threadId}
              hash={segment.hash}
              fallback={segment.threadId}
              inline
            />
          );
        // Markdown trims its source, so edge spaces are kept outside it.
        const body = segment.text.trim();
        return (
          <Fragment key={index}>
            {/^\s/.test(segment.text) ? " " : null}
            {body ? (
              <Markdown
                content={body}
                experimental_document={experimental_document}
                className={`!inline !text-[length:inherit] !leading-[inherit] [&_p]:!inline ${MARKDOWN_CLASS}`}
              />
            ) : null}
            {/\s$/.test(segment.text) && body ? " " : null}
          </Fragment>
        );
      })}
    </div>
  );
});

// Labels sit in a gutter beside their row, and above it on narrow cards.
const ROW_CLASS = `${LABEL_GUTTER_CLASS} py-2 @max-[24rem]/recap:grid-cols-1`;
// "To unblock" outgrows the standard gutter, so a blocked card widens it for
// every row, keeping the rows' text aligned.
// Written out in full so Tailwind finds the class.
const WIDE_ROW_CLASS =
  "grid grid-cols-[4.25rem_minmax(0,1fr)] gap-x-3 gap-y-0.5 py-2 @max-[24rem]/recap:grid-cols-1";

/** Whole seconds until a waiting recap's status check; 0 once due or cancelled. */
export function useWaitingCountdown(recap: Recap, cancelled: boolean) {
  const [now, setNow] = useState(Date.now);
  const countdownKey = `${recap.id}:${recap.at}:${recap.timeout ?? ""}:${recap.state}:${cancelled}`;
  const [prevKey, setPrevKey] = useState(countdownKey);
  if (prevKey !== countdownKey) {
    setPrevKey(countdownKey);
    if (recap.state === "waiting" && !cancelled) setNow(Date.now());
  }
  useEffect(() => {
    if (recap.state !== "waiting" || cancelled) return;
    const due = recap.at + (recap.timeout ?? 0) * 1000;
    if (due <= Date.now()) return;
    const timer = setInterval(() => {
      const current = Date.now();
      setNow(current);
      // Keep the final zero-second render, but leave no timer running at due.
      if (current >= due) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [recap.id, recap.at, recap.timeout, recap.state, cancelled]);
  return Math.max(
    0,
    Math.ceil((recap.at + (recap.timeout ?? 0) * 1000 - now) / 1000),
  );
}

type AgentTone = "running" | "input" | "error" | "done" | "unknown";

/** How the card shows one awaited agent. */
export type AgentView = {
  /** The agent thread's title; null until its thread has been read. */
  title: string | null;
  /** Where the agent's thread opens; null when it cannot be opened. */
  href: string | null;
  tone: AgentTone;
  label: string;
};

/** Stand-in agents by thread id; null when cards read live threads. */
const PreviewAgents = createContext<Readonly<Record<string, AgentView>> | null>(
  null,
);

type AgentThread = Pick<
  PluginSidebarThread,
  "hasPendingInteraction" | "isArchived"
> & {
  status: string;
  runtimeStatus: string;
};

const STARTING_STATUSES = new Set([
  "pending",
  "starting",
  "provisioning",
  "waiting-for-host",
]);

/**
 * What an awaited agent's thread is doing. An idle agent has finished its
 * turn; the waiting thread learns the outcome at its next status check.
 */
function agentStatus(thread: AgentThread | undefined): {
  label: string;
  tone: AgentTone;
} {
  if (!thread) return { label: "Unavailable", tone: "unknown" };
  if (thread.hasPendingInteraction) {
    return { label: "Needs input", tone: "input" };
  }
  if (thread.status === "error" || thread.runtimeStatus === "error") {
    return { label: "Failed", tone: "error" };
  }
  if (
    STARTING_STATUSES.has(thread.runtimeStatus) ||
    STARTING_STATUSES.has(thread.status)
  ) {
    return { label: "Starting", tone: "running" };
  }
  if (thread.status === "active") return { label: "Working", tone: "running" };
  if (thread.status === "stopping") {
    return { label: "Stopping", tone: "running" };
  }
  return { label: thread.isArchived ? "Archived" : "Finished", tone: "done" };
}

function threadHref(projectId: string, threadId: string) {
  return projectId && projectId !== "proj_personal"
    ? `/projects/${encodeURIComponent(projectId)}/threads/${encodeURIComponent(threadId)}`
    : `/threads/${encodeURIComponent(threadId)}`;
}

/** An agent thread as the server reads it. */
type FetchedAgent = AgentThread & {
  threadId: string;
  projectId: string;
  title: string;
};

/** How often the card rereads agent threads the sidebar does not carry. */
const AGENT_POLL_MS = 4_000;

/**
 * Live views of the awaited agents. Visible agent threads come from the
 * sidebar's thread list. Agent threads are usually hidden, which keeps them
 * out of that list, so the card reads those from the server while it shows.
 */
function useAgentViews(
  agents: readonly WaitingAgent[],
): ReadonlyMap<string, AgentView> {
  const previews = useContext(PreviewAgents);
  const rpc = useRpc<RpcContract>();
  const listed = useSidebarThreadsById(agents.map((a) => a.threadId));
  const unlisted = previews
    ? []
    : agents.map((a) => a.threadId).filter((id) => !listed.has(id));
  const unlistedKey = unlisted.join(" ");
  const [fetched, setFetched] = useState<ReadonlyMap<
    string,
    FetchedAgent
  > | null>(null);
  useEffect(() => {
    if (!unlistedKey) return;
    const threadIds = unlistedKey.split(" ");
    let live = true;
    const read = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      rpc
        .call("recap_agents", { threadIds })
        .then(({ agents: read }) => {
          if (live) {
            setFetched(new Map(read.map((agent) => [agent.threadId, agent])));
          }
        })
        .catch(() => {});
    };
    read();
    const timer = setInterval(read, AGENT_POLL_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [rpc, unlistedKey]);
  const views = new Map<string, AgentView>();
  for (const { threadId } of agents) {
    const preview = previews?.[threadId];
    if (preview) {
      views.set(threadId, preview);
      continue;
    }
    const sidebar = listed.get(threadId);
    if (sidebar) {
      views.set(threadId, {
        title: sidebar.displayTitle,
        href: sidebar.href,
        ...agentStatus(sidebar),
      });
      continue;
    }
    const thread = fetched?.get(threadId);
    views.set(
      threadId,
      thread
        ? {
            title: thread.title,
            href: threadHref(thread.projectId, threadId),
            ...agentStatus(thread),
          }
        : fetched
          ? {
              title: null,
              href: null,
              label: "Unavailable",
              tone: "unknown",
            }
          : {
              title: null,
              href: null,
              label: "",
              tone: "unknown",
            },
    );
  }
  return views;
}

const AGENT_DOT: Record<AgentTone, string> = {
  running: "bg-(--ws-waiting)",
  input: "bg-(--ws-needs-input)",
  error: "bg-(--ws-failed)",
  done: "bg-(--ws-complete)",
  unknown: "bg-muted-foreground/50",
};

const AGENT_LABEL: Record<AgentTone, string> = {
  running: "text-(--ws-waiting-text)",
  input: "text-(--ws-needs-input-text)",
  error: "text-(--ws-failed-text)",
  done: "text-(--ws-complete-text)",
  unknown: "text-muted-foreground",
};

/**
 * The agents a waiting thread is waiting on, one row each: a status dot, the
 * agent's thread as a mention pill, and its task. A running agent shows only
 * its dot; any other status is named.
 */
function WaitingAgents({ agents }: { agents: readonly WaitingAgent[] }) {
  const compact = useContext(CompactContext);
  const views = useAgentViews(agents);
  const body = compact ? COMPACT_BODY_CLASS : BODY_CLASS;
  return (
    <ul
      aria-label="Awaited agents"
      className={cn("m-0 list-none p-0", compact ? "mt-1" : "mt-1.5")}
    >
      {agents.map((agent) => {
        const view = views.get(agent.threadId)!;
        return (
          <li
            key={agent.threadId}
            data-agent-status={view.tone}
            className={cn(
              "flex min-w-0 items-center gap-2",
              compact ? "py-0.5" : "py-1",
            )}
          >
            <StatusDot size="sm" tone={AGENT_DOT[view.tone]} />
            <span className="flex min-w-0 max-w-[45%] shrink-0">
              <ThreadChip
                threadId={agent.threadId}
                fallback={view.title ?? "Agent thread"}
                href={view.href ?? undefined}
              />
            </span>
            <div className="min-w-0 flex-1 text-muted-foreground [&_p]:truncate">
              <RecapText text={agent.task} typeClass={cn(body, "truncate")} />
            </div>
            {view.label ? (
              <span
                role="status"
                aria-label="Agent status"
                className={cn(
                  "shrink-0 text-[11px] font-medium",
                  PHONE_SECONDARY,
                  view.tone === "running" ? "sr-only" : AGENT_LABEL[view.tone],
                )}
              >
                {view.label}
              </span>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The footer of a waiting card: when the thread next checks on its work. Its
 * top rule drains toward the check. Dismissing the card or sending a message
 * cancels the check.
 */
export function WaitingFooter({
  threadId,
  ...props
}: {
  threadId?: string | null;
  recap: Recap;
  compact: boolean;
  cancelled: boolean;
}) {
  const countdown = <WaitingCountdown {...props} />;
  return threadId ? (
    <WaitingPullRequestWatches
      key={threadId}
      threadId={threadId}
      compact={props.compact}
    >
      {countdown}
    </WaitingPullRequestWatches>
  ) : (
    countdown
  );
}

function WaitingCountdown({
  recap,
  compact,
  cancelled,
}: {
  recap: Recap;
  compact: boolean;
  cancelled: boolean;
}) {
  const remaining = useWaitingCountdown(recap, cancelled);
  const total = recap.timeout ?? 0;
  const clock = `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, "0")}`;
  const counting = !cancelled && remaining > 0;
  return (
    <div
      className={cn(
        compact ? "-mx-3 -mb-2" : "-mx-4 -mb-3",
        "relative mt-2 flex min-h-8 items-center gap-1 overflow-hidden rounded-b-[calc(var(--radius-lg,0.5rem)-1px)] py-1 pl-4 pr-2 text-[11px] text-muted-foreground",
        PHONE_SECONDARY,
        compact && "pl-3",
        ACCENT.waiting.footer,
      )}
    >
      {/* The footer's top rule, drawn inside the footer so the draining bar
          on it stays clipped within the card's side borders. */}
      <span
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-(--ws-waiting-rule)"
      />
      <span>
        {cancelled ? (
          "Check cancelled"
        ) : counting ? (
          <>
            Next check in{" "}
            <span
              role="timer"
              aria-label="Status check countdown"
              className="font-medium tabular-nums text-foreground"
            >
              {clock}
            </span>
          </>
        ) : (
          "Checking now"
        )}
      </span>
      {counting && total > 0 ? (
        // The card border's own color, so where the bar meets the side
        // border it reads as one continuous frame.
        <span
          aria-hidden
          data-testid="status-check-progress"
          className="pointer-events-none absolute left-0 top-0 h-px bg-(--ws-waiting-border) transition-[width] duration-1000 ease-linear motion-reduce:transition-none"
          style={{ width: `${Math.min(100, (remaining / total) * 100)}%` }}
        />
      ) : null}
    </div>
  );
}
/** Where the turn's result stands, above the goal. */
function StateLine({
  recap,
  clearance,
  age,
}: {
  recap: Recap;
  clearance: string;
  age?: string;
}) {
  const state = recap.state;
  return (
    <p
      className={cn(
        "flex items-center gap-1.5 text-[11px] font-medium leading-[1.6]",
        PHONE_SECONDARY,
        clearance,
        ACCENT[state].text,
      )}
    >
      {recapDisplayLabel(recap)}
      {age ? (
        <span className="ml-1 font-normal text-muted-foreground">{age}</span>
      ) : null}
    </p>
  );
}

function Row({
  label,
  wide,
  accent,
  children,
}: {
  /** Omitted when the row stands alone and needs no heading. */
  label?: string;
  /** A gutter wide enough for a long label such as "To unblock". */
  wide?: boolean;
  /** The label's accent text color. */
  accent: string;
  children: ReactNode;
}) {
  const compact = useContext(CompactContext);
  return (
    <section
      className={cn(
        label ? (wide ? WIDE_ROW_CLASS : ROW_CLASS) : "py-2",
        compact && "py-1 first:pt-1.5",
      )}
    >
      {label ? (
        <h3 className={cn(LABEL_CLASS, "whitespace-nowrap", accent)}>
          {label}
        </h3>
      ) : null}
      <div className="min-w-0">{children}</div>
    </section>
  );
}

/** Completed results, each marked with a check in the state's accent color. */
function Results({ done, accent }: { done: RecapItem[]; accent: string }) {
  const body = useBodyClass();
  return (
    <ul className="m-0 list-none space-y-0.5 p-0">
      {done.map((item, index) => (
        <li
          key={index}
          data-progress="done"
          className={`${MARK_ROW_CLASS} ${body} text-foreground`}
        >
          <Glyph path={CHECK} className={cn(MARK_CLASS, accent)} />
          <span className="sr-only">Done: </span>
          <ItemText item={item} />
        </li>
      ))}
    </ul>
  );
}

function ItemText({ item }: { item: RecapItem }) {
  if (typeof item === "string") return <RecapText text={item} />;
  const { text, detail } = itemParts(item);
  return (
    <div className="min-w-0">
      <RecapText text={text} />
      {detail ? (
        <RecapText text={detail} className="mt-0.5 text-muted-foreground" />
      ) : null}
    </div>
  );
}

/** Review steps: one reads as plain text, more as a list. */
function Steps({ items }: { items: RecapItem[] }) {
  const body = useBodyClass();
  if (items.length === 1)
    return (
      <div className={`${body} text-foreground`}>
        <ItemText item={items[0]!} />
      </div>
    );
  return (
    <ol className="m-0 list-none space-y-0.5 p-0">
      {items.map((item, index) => (
        <li key={index} className={`${MARK_ROW_CLASS} ${body} text-foreground`}>
          <span
            aria-hidden="true"
            className="text-[0.85em] font-medium tabular-nums text-foreground/60"
          >
            {index + 1}.
          </span>
          <ItemText item={item} />
        </li>
      ))}
    </ol>
  );
}

function Links({
  links,
  files,
}: {
  links: RecapLink[];
  files: RecapFiles | null;
}) {
  return (
    <ul
      aria-label="Links"
      className="m-0 mt-2 flex list-none flex-wrap gap-1.5 p-0"
    >
      {links.map((link, index) => {
        const web = link.location.startsWith("https://");
        const target = web ? null : fileTarget(link.location, files);
        const label = (
          <>
            <Glyph
              path={web ? LINK : FILE}
              className="h-3 w-3 shrink-0 opacity-70"
            />
            <span className="truncate">{link.title}</span>
          </>
        );
        return (
          <li key={index} className="min-w-0 max-w-full">
            {web ? (
              <UrlLink href={link.location} className={CHIP_CLASS}>
                {label}
              </UrlLink>
            ) : target ? (
              <FileLink
                target={target}
                title={link.location}
                className={CHIP_CLASS}
              >
                {label}
              </FileLink>
            ) : (
              <Hint label={link.location}>
                <span className={CHIP_CLASS}>{label}</span>
              </Hint>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The state line and headline, then the rows for the recap's state: awaited
 * agents while waiting, Done and Review for review, Tried and To unblock
 * when blocked, results alone when complete. Compact keeps the essential row
 * unlabeled: review steps for review, unblock steps when blocked, results
 * when complete.
 */
export const RecapSummary = memo(function RecapSummary({
  recap,
  layout,
  files,
  threadId,
  clearance,
  age,
}: {
  recap: Recap;
  layout: RecapLayout;
  files: RecapFiles | null;
  threadId: string | null;
  /** Room the top line leaves for the corner buttons. */
  clearance: string;
  /** How long ago the recap arrived ("14m ago"), after the state. */
  age?: string;
}) {
  const navigate = useBbNavigate();
  const compact = layout === "minimal";
  const body = compact ? COMPACT_BODY_CLASS : BODY_CLASS;
  const review = recap.state === "complete" && recap.review.length > 0;
  const unblock = recap.state === "blocked" ? (recap.unblock ?? []) : [];
  const blocked = unblock.length > 0;
  const working = recap.state === "waiting";
  // A short answer's complete recap has no results: the card is its title.
  const results = recap.latest.length > 0;
  const hasLinks = recap.state === "complete" && recap.links.length > 0;
  const accent = ACCENT[recap.state];
  const links = hasLinks ? <Links links={recap.links} files={files} /> : null;
  let rows: ReactNode;
  if (compact) {
    rows = working ? null : review ? (
      <Row accent={accent.text}>
        <Steps items={recap.review} />
        {links}
      </Row>
    ) : blocked ? (
      <Row accent={accent.text}>
        <Steps items={unblock} />
      </Row>
    ) : results || hasLinks ? (
      <Row accent={accent.text}>
        {results ? <Results done={recap.latest} accent={accent.text} /> : null}
        {links}
      </Row>
    ) : null;
  } else if (!working && !review && !blocked && !results && !hasLinks) {
    rows = null;
  } else {
    rows = (
      <>
        {working || !results ? null : (
          <Row
            label={review ? "Done" : blocked ? "Tried" : undefined}
            wide={blocked}
            accent={accent.text}
          >
            <Results done={recap.latest} accent={accent.text} />
            {!review ? links : null}
          </Row>
        )}
        {!working && !results && !review && hasLinks ? (
          <Row accent={accent.text}>{links}</Row>
        ) : null}
        {blocked ? (
          <Row label="To unblock" wide accent={accent.text}>
            <Steps items={unblock} />
          </Row>
        ) : null}
        {review ? (
          <Row label="Review" accent={accent.text}>
            <Steps items={recap.review} />
            {links}
          </Row>
        ) : null}
      </>
    );
  }
  const rootPath = files?.root;
  const environmentId = files?.environmentId;
  const markdownDocument = useMemo<MarkdownDocument | undefined>(
    () =>
      threadId && rootPath && environmentId
        ? {
            threadId,
            rootPath,
            target: {
              kind: "workspace",
              environmentId,
              // Markdown resolves relative links from the document's directory.
              path: "__recap__.md",
            },
          }
        : undefined,
    [threadId, rootPath, environmentId],
  );
  return (
    <div
      className="contents"
      onClickCapture={(event) => {
        if (
          event.defaultPrevented ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.altKey ||
          event.shiftKey
        )
          return;
        const anchor =
          event.target instanceof Element
            ? event.target.closest("a[href]")
            : null;
        if (!anchor || !event.currentTarget.contains(anchor)) return;
        const link = recapHostFileLink(anchor.getAttribute("href") ?? "");
        const target = link ? fileTarget(link.path, files) : null;
        // Markdown's document context handles workspace files, but its host
        // fallback depends on a timeline context that composer cards lack.
        if (
          link &&
          target?.kind === "host" &&
          navigate.experimental_openFilePreview({
            target,
            location: link.location,
          })
        ) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
    >
      <MarkdownDocumentContext.Provider value={markdownDocument}>
        <CompactContext.Provider value={compact}>
          {/* The top line clears the corner buttons. */}
          <StateLine recap={recap} clearance={clearance} age={age} />
          <div
            role="heading"
            aria-level={2}
            className={cn(
              "font-medium tracking-[-0.006em] text-foreground",
              clearance,
            )}
          >
            <RecapText
              text={recap.headline}
              className="w-full max-w-none"
              typeClass={compact ? COMPACT_GOAL_CLASS : GOAL_CLASS}
            />
          </div>
          {working && recap.waitingAgents?.length ? (
            <WaitingAgents agents={recap.waitingAgents} />
          ) : null}
          {rows ? (
            <div
              className={cn(
                compact ? "mt-0.5" : "mt-1.5",
                "[&>section+section]:border-t",
                accent.rules,
                body,
              )}
            >
              {rows}
            </div>
          ) : null}
        </CompactContext.Provider>
      </MarkdownDocumentContext.Provider>
    </div>
  );
});

type RecapResponse = {
  recap: Recap | null;
  dismissed: boolean;
  waitingCancelled: boolean;
  hasEnhancedResponse?: boolean;
  files: RecapFiles | null;
};
const EMPTY: RecapResponse = {
  recap: null,
  dismissed: false,
  waitingCancelled: false,
  hasEnhancedResponse: false,
  files: null,
};

// Tracks optimistic dismiss/restore decisions by recap id so switching away
// and back before the shared server snapshot refreshes never flashes a
// just-dismissed recap with live actions.
const optimisticDismissed = new Map<string, boolean>();

function rememberOptimisticDismiss(recapId: string, dismissed: boolean): void {
  if (optimisticDismissed.size >= 64) optimisticDismissed.clear();
  optimisticDismissed.set(recapId, dismissed);
}

/**
 * The thread's recap as the shared snapshot holds it, in the shape `recap_get`
 * answers with, or null when the snapshot has none (not loaded yet, no recap,
 * or an archived or hidden thread). The snapshot marks a cancelled Waiting
 * recap on the recap itself; `recap_get` reports that beside the recap. The
 * workspace location comes only from `recap_get`.
 */
function useSnapshotRecap(threadId: string | null): RecapResponse | null {
  // Two narrow selections: the recap keeps its identity across snapshots that
  // leave it unchanged, so only this thread's recap renders the card.
  const stored = useSharedServerStateSelector((server) =>
    threadId ? (server.recaps[threadId] ?? null) : null,
  );
  const dismissed = useSharedServerStateSelector(
    (server) =>
      !!threadId &&
      !!server.recaps[threadId] &&
      (server.dismissedRecaps ?? []).includes(server.recaps[threadId].id),
  );
  const hasEnhancedResponse = useSharedServerStateSelector(
    (server) =>
      !!threadId &&
      !!server.recaps[threadId] &&
      (server.enhancedResponseRecaps ?? []).includes(
        server.recaps[threadId].id,
      ),
  );
  return useMemo(() => {
    if (!stored) return null;
    const { cancelled, ...recap } = stored;
    const optimistic = optimisticDismissed.get(stored.id);
    const effectiveDismissed = optimistic ?? dismissed;
    return {
      ...EMPTY,
      recap,
      dismissed: effectiveDismissed,
      waitingCancelled:
        cancelled === true ||
        (effectiveDismissed && stored.state === "waiting"),
      hasEnhancedResponse,
    };
  }, [stored, dismissed, hasEnhancedResponse]);
}

function useRecap(threadId: string | null) {
  const rpc = useRpc<RpcContract>();
  // The card draws from the snapshot until `recap_get` answers, so a thread
  // opens with its recap in place instead of gaining it a round trip later.
  // From then on the answers are the card's state, with its own optimistic
  // dismiss and restore, and the snapshot is not consulted again.
  const snapshot = useSnapshotRecap(threadId);
  const [answered, setState] = useState<RecapResponse | null>(null);
  const state = threadId ? (answered ?? snapshot ?? EMPTY) : EMPTY;
  const shownState = useRef(state);
  useLayoutEffect(() => {
    shownState.current = state;
  });
  const version = useRef(0);
  const load = useCallback(() => {
    const current = ++version.current;
    if (!threadId) return;
    void rpc
      .call("recap_get", { threadId })
      .then((next) => {
        if (next.recap) {
          const pending = optimisticDismissed.get(next.recap.id);
          if (pending !== undefined && pending === next.dismissed) {
            optimisticDismissed.delete(next.recap.id);
          }
        }
        // Unchanged records keep their identity, so the card's memoized
        // parts skip the re-read.
        if (current === version.current)
          setState((previous) =>
            shareJson(previous ?? shownState.current, next),
          );
      })
      .catch(() => {});
  }, [rpc, threadId]);
  useEffect(load, [load]);
  useThreadChanged(threadId, load);
  const dismiss = useCallback(
    async (recapId: string) => {
      if (!threadId) return;
      rememberOptimisticDismiss(recapId, true);
      // Hide at once; retain the recap so the card can be restored.
      setState((answered) => {
        const current = answered ?? shownState.current;
        return current.recap?.id === recapId
          ? {
              ...current,
              dismissed: true,
              waitingCancelled:
                current.waitingCancelled || current.recap.state === "waiting",
            }
          : answered;
      });
      await rpc.call("recap_dismiss", { threadId, recapId }).catch(() => {});
      load();
    },
    [rpc, threadId, load],
  );
  const restore = useCallback(
    async (recapId: string) => {
      if (!threadId) return;
      rememberOptimisticDismiss(recapId, false);
      setState((answered) => {
        const current = answered ?? shownState.current;
        return current.recap?.id === recapId
          ? { ...current, dismissed: false }
          : answered;
      });
      await rpc.call("recap_restore", { threadId, recapId }).catch(() => {});
      load();
    },
    [rpc, threadId, load],
  );
  const sendNext = useCallback(
    async (
      recapId: string,
      action: string,
      options?: NextActionSendOptions,
    ) => {
      if (!threadId) return;
      await rpc
        .call("recap_send", { threadId, recapId, action })
        .then(() => notifyThreadSubmitted(threadId, options))
        .catch(() => {});
    },
    [rpc, threadId],
  );
  return { ...state, dismiss, restore, sendNext };
}

type NextActionSendOptions = {
  readonly invertAdvance?: boolean;
};

type AdvanceMode = "on" | "off" | null;

type CardProps = {
  recap: Recap;
  layout: RecapLayout;
  files: RecapFiles | null;
  threadId: string | null;
  crown?: boolean;
  showArchive: boolean;
  archiveBusy: boolean;
  archiveError: string | null;
  waitingCancelled: boolean;
};

/** The exact user message behind a suggested button. */
function nextActionMessage(action: NextAction): string {
  return typeof action === "string" ? action : action.message;
}

/** The full label shown on a recap action button or menu item. */
function nextActionTitle(action: NextAction): string {
  return typeof action === "string" ? action : action.title;
}

/** Footer buttons (suggested actions and Archive) share one size and style. */
const FOOTER_BUTTON = `h-7 max-w-none shrink-0 whitespace-nowrap border-border bg-transparent px-2.5 text-[11.5px] font-medium text-foreground hover:bg-transparent hover:text-foreground ${PHONE_SECONDARY} max-md:pointer-coarse:h-9`;

/** Crown buttons sit inside the slim fused composer crown. */
const CROWN_BUTTON = `h-[26px] max-w-none shrink-0 whitespace-nowrap rounded-md border-border bg-transparent px-2.5 text-[12px] font-medium text-foreground hover:bg-state-hover hover:text-foreground ${PHONE_SECONDARY} max-md:pointer-coarse:h-9`;

const NEXT_ACTION_ACCENT: Record<WorkState, string> = {
  waiting: "text-(--ws-waiting-text)",
  complete: "text-(--ws-complete-text)",
  blocked: "text-(--ws-blocked-text)",
  "needs-input": "text-(--ws-needs-input-text)",
};

function NextActionItem({
  action,
  onSend,
  onCompose,
  advanceMode = null,
  disabled,
  crown = false,
}: {
  action: NextAction;
  onSend?: (message: string, options?: NextActionSendOptions) => Promise<void>;
  onCompose?: (message: string) => void;
  advanceMode?: AdvanceMode;
  disabled: boolean;
  crown?: boolean;
}) {
  const message = nextActionMessage(action);
  const title = nextActionTitle(action);
  // A terse label is explained by its description, or failing that by the
  // message it sends, unless the label already is the message.
  const description =
    (typeof action === "string" ? null : action.description) ??
    (title !== message ? message : null);
  const button = (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className={crown ? CROWN_BUTTON : FOOTER_BUTTON}
      disabled={disabled || (!onSend && !onCompose)}
      onClick={(event) => {
        if (event.shiftKey) onCompose?.(message);
        else if (onSend) void onSend(message, { invertAdvance: event.altKey });
      }}
    >
      <span>
        <MentionText text={title} />
      </span>
    </Button>
  );
  const showAdvanceHint = advanceMode !== null && Boolean(onSend);
  if (!description && !onCompose && !showAdvanceHint) return button;
  return (
    <Hint
      arrow
      label={
        <ActionHint
          description={description}
          canCompose={Boolean(onCompose)}
          advanceMode={showAdvanceHint ? advanceMode : null}
        />
      }
    >
      {button}
    </Hint>
  );
}

/**
 * What an action's button does, for its terse label: the intent behind it,
 * then what a plain click, Shift-click, and Option-click each do with it.
 */
function ActionHint({
  description,
  canCompose,
  advanceMode,
}: {
  description: string | null | undefined;
  canCompose: boolean;
  advanceMode: AdvanceMode;
}) {
  return (
    <>
      {description ? (
        <span className="block text-xs leading-[1.35]">
          <MentionText text={description} />
        </span>
      ) : null}
      {canCompose ? (
        <span
          className={cn(
            "flex items-center gap-1.5 text-muted-foreground",
            description && "mt-1",
          )}
        >
          <span>Click to send</span>
          <span aria-hidden>·</span>
          <span className="flex items-center gap-1">
            <ShiftKey />
            <span>click to edit</span>
          </span>
        </span>
      ) : null}
      {advanceMode !== null ? (
        <span
          className={cn(
            "flex items-center gap-1 text-muted-foreground",
            canCompose ? "mt-0.5" : description && "mt-1",
          )}
        >
          <OptionKey />
          <span>
            {advanceMode === "on"
              ? "click to send and stay"
              : "click to send and advance"}
          </span>
        </span>
      ) : null}
    </>
  );
}

/** The `⇧` a hint shows for the key that turns a pick into an edit. */
function ShiftKey() {
  return (
    <KeyChip
      inline
      aria-label="Shift"
      className="inline-flex h-4 min-w-4 items-center justify-center rounded-[3px] px-0.5 text-[10px] leading-none"
    >
      ⇧
    </KeyChip>
  );
}

/** The `⌥` / `Alt` key chip shown for inverting Auto-advance on one action. */
function OptionKey() {
  const mac = isMacPlatform();
  return (
    <KeyChip
      inline
      aria-label={mac ? "Option" : "Alt"}
      className={cn(
        "inline-flex h-4 min-w-4 items-center justify-center rounded-[3px] text-[10px] leading-none",
        mac ? "px-0.5" : "px-1",
      )}
    >
      {mac ? "⌥" : "Alt"}
    </KeyChip>
  );
}

/**
 * Whether Shift or Option (Alt) is held while `active`. A menu row sends on a
 * plain pick, edits in the composer on a Shift pick, and inverts Auto-advance
 * on an Option pick, but Radix's `onSelect` carries no modifiers — so the menu
 * tracks both keys and also keeps a ref for synchronous pointer clicks.
 */
function useActionModifiers(active: boolean) {
  const [modifiers, setModifiers] = useState({ shift: false, alt: false });
  const keyRef = useRef({ shift: false, alt: false });
  const pointerRef = useRef({ shift: false, alt: false });
  if (!active && (modifiers.shift || modifiers.alt)) {
    setModifiers({ shift: false, alt: false });
  }
  useEffect(() => {
    if (!active) {
      keyRef.current = { shift: false, alt: false };
      pointerRef.current = { shift: false, alt: false };
      return;
    }
    const updateKeys = (shift: boolean, alt: boolean) => {
      keyRef.current = { shift, alt };
      setModifiers((current) =>
        current.shift === shift && current.alt === alt
          ? current
          : { shift, alt },
      );
    };
    // Watched on the window, which the menu's trapped focus only helps:
    // modifiers pressed before the menu opens, or while a row has focus,
    // both count.
    const onKeyDown = (event: KeyboardEvent) => {
      updateKeys(
        event.shiftKey || event.key === "Shift",
        event.altKey || event.key === "Alt",
      );
    };
    const onKeyUp = (event: KeyboardEvent) => {
      updateKeys(
        event.shiftKey && event.key !== "Shift",
        event.altKey && event.key !== "Alt",
      );
    };
    const onPointer = (event: PointerEvent | MouseEvent) => {
      if (!event.shiftKey && !event.altKey) return;
      pointerRef.current = { shift: event.shiftKey, alt: event.altKey };
      queueMicrotask(() => {
        pointerRef.current = { shift: false, alt: false };
      });
    };
    const onBlur = () => {
      pointerRef.current = { shift: false, alt: false };
      updateKeys(false, false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("click", onPointer, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("click", onPointer, true);
      window.removeEventListener("blur", onBlur);
      keyRef.current = { shift: false, alt: false };
      pointerRef.current = { shift: false, alt: false };
    };
  }, [active]);
  const readCurrent = useCallback(
    () => ({
      shift: keyRef.current.shift || pointerRef.current.shift,
      alt: keyRef.current.alt || pointerRef.current.alt,
    }),
    [],
  );
  return { ...modifiers, readCurrent };
}

/** Actions stay as individual buttons only when all fit on one line. */
const NextActions = memo(function NextActions({
  actions,
  onSend,
  onCompose,
  advanceMode = null,
  state,
  crown = false,
}: {
  actions: readonly NextAction[];
  onSend?: (message: string, options?: NextActionSendOptions) => Promise<void>;
  onCompose?: (message: string) => void;
  advanceMode?: AdvanceMode;
  state: WorkState;
  crown?: boolean;
}) {
  const [pending, setPending] = useState(false);
  const [menu, setMenu] = useState(false);
  const modifiers = useActionModifiers(menu);
  const portalScope = usePortalScopeProps();
  const rootRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const root = rootRef.current;
    const measureList = root?.querySelector<HTMLElement>(
      "[data-next-actions-measure]",
    );
    if (!root || !measureList) return;
    const measure = () => {
      if (root.clientWidth > 0)
        setMenu(measureList.scrollWidth > root.clientWidth + 1);
    };
    window.addEventListener("resize", measure);
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(measure);
    observer?.observe(root);
    observer?.observe(measureList);
    requestAnimationFrame(measure);
    return () => {
      window.removeEventListener("resize", measure);
      observer?.disconnect();
    };
  }, [actions.length]);

  const send = useCallback(
    async (message: string, options?: NextActionSendOptions) => {
      if (!onSend || pending) return;
      setPending(true);
      try {
        await onSend(message, options);
      } finally {
        setPending(false);
      }
    },
    [onSend, pending],
  );
  return (
    <div
      ref={rootRef}
      className={cn(
        "relative flex items-center gap-2",
        crown && menu ? "min-w-fit flex-1" : "min-w-0 flex-1 basis-0",
      )}
    >
      <ul
        data-next-actions-measure
        aria-hidden="true"
        inert
        className="pointer-events-none absolute left-0 top-0 m-0 flex w-max list-none items-center gap-1.5 p-0 opacity-0"
      >
        {actions.map((action, index) => (
          <li key={index} className="shrink-0">
            <NextActionItem action={action} disabled crown={crown} />
          </li>
        ))}
      </ul>
      {menu ? (
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className={
                crown
                  ? CROWN_BUTTON
                  : `h-7 border-border bg-transparent px-2.5 text-[11.5px] font-medium text-foreground hover:bg-transparent hover:text-foreground ${PHONE_SECONDARY} max-md:pointer-coarse:h-9`
              }
              disabled={pending || !onSend}
              aria-label="Next actions"
            >
              Next actions{" "}
              <Icon
                name="ChevronDown"
                aria-hidden
                className={cn("size-3", NEXT_ACTION_ACCENT[state])}
              />
            </Button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              {...portalScope}
              align="start"
              sideOffset={4}
              className={menuSurfaceClass("52")}
            >
              {actions.map((action, index) => (
                <DropdownMenu.Item
                  key={index}
                  disabled={pending || !onSend}
                  onSelect={() => {
                    const message = nextActionMessage(action);
                    const current = modifiers.readCurrent();
                    if (current.shift) onCompose?.(message);
                    else void send(message, { invertAdvance: current.alt });
                  }}
                  className="flex cursor-pointer flex-col gap-0.5 rounded-md px-2 py-1.5 text-sm outline-none data-[highlighted]:bg-accent data-[disabled]:opacity-50"
                >
                  <span>{nextActionTitle(action)}</span>
                  {typeof action === "string" ? null : (
                    <span className="text-xs text-muted-foreground">
                      {action.description ?? action.message}
                    </span>
                  )}
                </DropdownMenu.Item>
              ))}
              {modifiers.shift ? (
                <>
                  <DropdownMenu.Separator className="my-1 h-px bg-border" />
                  <DropdownMenu.Label className="flex items-center gap-1.5 px-2 py-1 text-[11px] text-muted-foreground">
                    <ShiftKey />
                    <span>Edit in composer</span>
                  </DropdownMenu.Label>
                </>
              ) : modifiers.alt && advanceMode !== null ? (
                <>
                  <DropdownMenu.Separator className="my-1 h-px bg-border" />
                  <DropdownMenu.Label className="flex items-center gap-1.5 px-2 py-1 text-[11px] text-muted-foreground">
                    <OptionKey />
                    <span>
                      {advanceMode === "on"
                        ? "Send and stay"
                        : "Send and advance"}
                    </span>
                  </DropdownMenu.Label>
                </>
              ) : null}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      ) : (
        <ul
          data-next-actions-list
          aria-label="Next actions"
          className="m-0 flex min-w-0 flex-1 flex-nowrap items-center gap-1.5 overflow-hidden p-0"
        >
          {actions.map((action, index) => (
            <li key={index} className="shrink-0">
              <NextActionItem
                action={action}
                onSend={send}
                onCompose={onCompose}
                advanceMode={advanceMode}
                disabled={pending}
                crown={crown}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
});

export const CardBody = memo(function CardBody({
  recap,
  layout,
  files,
  threadId,
  showArchive,
  archiveBusy,
  archiveError,
  waitingCancelled,
  advanceMode = null,
  onArchive,
  onDismiss,
  onSend,
  onCompose,
}: CardProps & {
  advanceMode?: AdvanceMode;
  onArchive?: () => void;
  onDismiss?: () => void;
  onSend?: (action: string, options?: NextActionSendOptions) => Promise<void>;
  onCompose?: (message: string) => void;
}) {
  const compact = layout === "minimal";
  const compactArchive = compact && showArchive;
  return (
    <>
      {/* The recap text scrolls when it outgrows a share of the screen, so a
          long recap cannot push the thread out of view. The footer, corner
          buttons and every action stay outside the scroller. */}
      <div className="thread-scrollbar max-h-[min(40dvh,22rem)] overflow-y-auto overscroll-contain @max-[20rem]/recap:pointer-fine:[&_*]:!text-[0.625rem] @max-[20rem]/recap:pointer-fine:[&_*]:!font-normal @max-[20rem]/recap:pointer-fine:[&_*]:!leading-[1.5] @max-[20rem]/recap:pointer-fine:[&_*]:!tracking-normal">
        <RecapSummary
          recap={recap}
          layout={layout}
          files={files}
          threadId={threadId}
          clearance={
            compactArchive
              ? "pr-14 max-md:pointer-coarse:pr-[5.25rem]"
              : "pr-7 max-md:pointer-coarse:pr-12"
          }
        />
      </div>
      {compactArchive ? (
        // Compact cards keep Archive beside dismiss, icon only, so it adds
        // no footer height.
        <IconButton
          variant="corner"
          size="xs"
          coarseTouch
          label="Archive"
          className="absolute top-2.5 right-9 max-md:pointer-coarse:top-1 max-md:pointer-coarse:right-10"
          disabled={archiveBusy}
          onClick={onArchive}
        >
          <Icon
            name="Archive"
            aria-hidden
            className="size-3.5 max-md:pointer-coarse:size-4"
          />
        </IconButton>
      ) : null}
      {/* The footer strip runs edge to edge under the rows, so the card
          without next actions, Archive, or an error stays short. Next
          actions sit left; Archive and an error keep the right. */}
      {recap.state === "waiting" ? (
        <WaitingFooter
          threadId={onDismiss ? threadId : null}
          recap={recap}
          compact={compact}
          cancelled={waitingCancelled}
        />
      ) : recap.next.length > 0 || (showArchive && !compact) || archiveError ? (
        <div
          className={cn(
            compact ? "-mx-3 -mb-2" : "-mx-4 -mb-3",
            "mt-1.5 flex items-center gap-3 rounded-b-[calc(var(--radius-lg,0.5rem)-1px)] border-t px-3 py-2",
            ACCENT[recap.state].footer,
          )}
        >
          {recap.next.length > 0 ? (
            <NextActions
              actions={recap.next}
              onSend={onSend}
              onCompose={onCompose}
              advanceMode={advanceMode}
              state={recap.state}
            />
          ) : null}
          {archiveError ? (
            <InlineError
              className={cn(
                "min-w-0 text-[11px]",
                PHONE_SECONDARY,
                recap.next.length > 0 ? "ml-auto" : "mr-auto",
              )}
            >
              {archiveError}
            </InlineError>
          ) : null}
          {showArchive && !compact ? (
            // Outline, so it offers the next step without outweighing the
            // recap.
            <Button
              variant="outline"
              size="sm"
              className={cn(FOOTER_BUTTON, "ml-auto gap-1.5")}
              disabled={archiveBusy}
              onClick={onArchive}
            >
              <Icon name="Archive" aria-hidden className="size-3.5" />
              Archive
            </Button>
          ) : null}
        </div>
      ) : null}
      <IconButton
        variant="corner"
        size="xs"
        coarseTouch
        label="Dismiss recap"
        className="absolute top-2.5 right-2.5 max-md:pointer-coarse:top-1 max-md:pointer-coarse:right-1"
        onClick={onDismiss}
      >
        <Icon
          name="X"
          aria-hidden
          className="size-3.5 max-md:pointer-coarse:size-4"
        />
      </IconButton>
    </>
  );
});

const FLOATING_LINK_CLASS =
  "ws-floating-link inline-flex min-w-0 max-w-[16rem] items-center gap-1.5 rounded-md border border-border/80 px-2.5 py-1 text-[12px] font-medium leading-4 text-foreground/90 no-underline transition-colors hover:border-foreground/25 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

function FloatingLinkItem({
  link,
  files,
}: {
  link: RecapLink;
  files: RecapFiles | null;
}) {
  const web = link.location.startsWith("https://");
  const target = web ? null : fileTarget(link.location, files);
  const label = (
    <>
      <Glyph
        path={web ? LINK : FILE}
        className="size-[13px] shrink-0 text-muted-foreground"
      />
      <span className="truncate">{link.title}</span>
    </>
  );
  if (web) {
    return (
      <UrlLink href={link.location} className={FLOATING_LINK_CLASS}>
        {label}
      </UrlLink>
    );
  }
  if (target) {
    return (
      <FileLink
        target={target}
        title={link.location}
        className={FLOATING_LINK_CLASS}
      >
        {label}
      </FileLink>
    );
  }
  return (
    <Hint label={link.location}>
      <span className={FLOATING_LINK_CLASS}>{label}</span>
    </Hint>
  );
}

/**
 * Relevant files, PRs, and URLs float cleanly above the composer crown so many
 * resources stay visible without squeezing or collapsing Next actions below.
 */
function FloatingLinks({
  links,
  files,
  onDismiss,
}: {
  links: RecapLink[];
  files: RecapFiles | null;
  onDismiss?: () => void;
}) {
  if (links.length === 0) return null;
  return (
    <div
      data-ws-floating-links=""
      className="relative z-[1] flex flex-wrap items-center gap-1.5 px-0.5 pb-2"
    >
      {links.map((link, index) => (
        <FloatingLinkItem key={index} link={link} files={files} />
      ))}
      {onDismiss ? (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Hide recap"
          className="ml-auto inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <Icon name="X" aria-hidden className="size-3.5" />
        </button>
      ) : null}
    </div>
  );
}

/**
 * Slim integrated action dock fused onto BB's composer when the active turn
 * has an enhanced response in the timeline: Next action buttons, Archive, and dismiss.
 * The state word lives in the enhanced response's inline header and relevant links float
 * directly above this bar.
 */
const CrownBody = memo(function CrownBody({
  next,
  state,
  showArchive,
  archiveBusy,
  archiveError,
  advanceMode = null,
  dismissLabel = "Dismiss recap",
  onArchive,
  onDismiss,
  onSend,
  onCompose,
}: {
  next: readonly NextAction[];
  state: WorkState;
  showArchive: boolean;
  archiveBusy: boolean;
  archiveError: string | null;
  advanceMode?: AdvanceMode;
  dismissLabel?: string;
  onArchive?: () => void;
  onDismiss?: () => void;
  onSend?: (action: string, options?: NextActionSendOptions) => Promise<void>;
  onCompose?: (message: string) => void;
}) {
  return (
    <div className="flex min-w-0 items-center gap-1.5 py-1.5 pl-2.5 pr-2 @max-[32rem]/crown:flex-wrap @max-[32rem]/crown:gap-y-1.5">
      {next.length > 0 ? (
        <NextActions
          actions={next}
          onSend={onSend}
          onCompose={onCompose}
          advanceMode={advanceMode}
          state={state}
          crown
        />
      ) : null}
      <div className="ml-auto flex shrink-0 items-center gap-1">
        {archiveError ? (
          <InlineError
            className={cn(
              "m-0 max-w-[14rem] truncate text-[11px]",
              PHONE_SECONDARY,
            )}
          >
            {archiveError}
          </InlineError>
        ) : null}
        {showArchive ? (
          <IconButton
            variant="ghost"
            size="xs"
            coarseTouch
            label="Archive"
            className={PHONE_SECONDARY}
            disabled={archiveBusy}
            onClick={onArchive}
          >
            <Icon
              name="Archive"
              aria-hidden
              className="size-3.5 max-md:pointer-coarse:size-4"
            />
          </IconButton>
        ) : null}
        <IconButton
          variant="ghost"
          size="xs"
          coarseTouch
          label={dismissLabel}
          onClick={onDismiss}
        >
          <Icon
            name="X"
            aria-hidden
            className="size-3 max-md:pointer-coarse:size-3.5"
          />
        </IconButton>
      </div>
    </div>
  );
});

/**
 * A recap card as it appears above the composer, for showing outside a thread.
 * When no action callbacks are supplied (e.g. Settings miniature previews), the
 * card stays inert. Passing callbacks enables full hover/click interactivity
 * (for example in the debug Gallery).
 */
export function RecapCardPreview({
  recap,
  layout,
  showArchive = false,
  className,
  agents = null,
  paused = false,
  onSend,
  onCompose,
  onDismiss,
  onArchive,
}: {
  recap: Recap;
  layout: RecapLayout;
  showArchive?: boolean;
  className?: string;
  /** Stand-ins for the recap's awaited agent threads. */
  agents?: Readonly<Record<string, AgentView>> | null;
  /** Hidden carousel slides do not run their waiting countdown. */
  paused?: boolean;
  onSend?: (action: string) => void | Promise<void>;
  onCompose?: (action: string) => void;
  onDismiss?: () => void;
  onArchive?: () => void;
}) {
  const interactive = Boolean(onSend || onCompose || onDismiss || onArchive);
  return (
    <PreviewAgents.Provider value={agents}>
      <div
        inert={!interactive ? true : undefined}
        className={cn(cardClass(recap.state, layout), className)}
      >
        <CardBody
          recap={recap}
          layout={layout}
          files={null}
          threadId={null}
          crown={false}
          showArchive={showArchive}
          archiveBusy={false}
          archiveError={null}
          waitingCancelled={paused}
          onSend={
            onSend
              ? async (action) => {
                  await onSend(action);
                }
              : undefined
          }
          onCompose={onCompose}
          onDismiss={onDismiss}
          onArchive={onArchive}
        />
      </div>
    </PreviewAgents.Provider>
  );
}

type FallbackCrownProps = {
  kind: "fallback";
  threadId: string;
  revision: number;
  state: WorkState;
  next: readonly NextAction[];
  crown: true;
  showArchive: boolean;
  archiveBusy: boolean;
  archiveError: string | null;
};

type Frame = ({ kind: "recap" } & CardProps) | FallbackCrownProps;

/**
 * The slot a hidden card leaves behind. `ghost` is the card as last shown,
 * dissolving inside the slot.
 */
type Hold = {
  /** Unique per exit, so a new exit never resumes an earlier one's effect. */
  id: number;
  height: number;
  ghost: Frame | null;
};

let holdCount = 0;

/**
 * The recap goes first in the composer stack. Its slot gives space back from
 * its top edge, so anything stacked above it would jump each time new
 * content fills the slot; first, it only ever borders the thread.
 */
const FIRST = { order: -1 } as const;
/** The fused composer crown sits last in the banner stack, flush against the composer. */
const CROWN_ORDER = { order: 10 } as const;

/**
 * True while the thread timeline has scrollable content below the current
 * viewport bottom, so the upward fade above the composer crown appears only
 * when scrolled content sits beneath it and vanishes when flush to the bottom.
 */
function useScrollBelow(
  slotRef: RefObject<HTMLDivElement | null>,
  active: boolean,
): boolean {
  const [below, setBelow] = useState(false);
  if (!active && below) setBelow(false);
  useEffect(() => {
    if (!active) return;
    const slot = slotRef.current;
    const footer = slot?.closest("[data-scroll-footer]");
    const content = footer?.parentElement;
    const scroller = content?.parentElement;
    if (!scroller || !(scroller instanceof HTMLElement)) return;
    const update = () => {
      const next =
        scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight > 2;
      setBelow((prev) => (prev === next ? prev : next));
    };
    update();
    scroller.addEventListener("scroll", update, { passive: true });
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(scroller);
    if (content?.firstElementChild instanceof HTMLElement)
      observer?.observe(content.firstElementChild);
    return () => {
      scroller.removeEventListener("scroll", update);
      observer?.disconnect();
    };
  }, [slotRef, active]);
  return below;
}

/** Appearances this soon after mount are the thread loading, not news. */
const ENTRANCE_AFTER_MS = 1_000;

/**
 * Runs one hold: dissolves the ghost and keeps the slot's space until new
 * timeline content has used it (see recapMotion.ts), so nothing above the
 * card moves. Clears the hold once the slot is gone.
 */
function useHold(
  hold: Hold | null,
  slotRef: RefObject<HTMLDivElement | null>,
  ghostRef: RefObject<HTMLDivElement | null>,
  setHold: Dispatch<SetStateAction<Hold | null>>,
) {
  const id = hold?.id ?? null;

  // A layout effect, so the dissolve starts on the frame the card hides.
  useLayoutEffect(() => {
    const slot = slotRef.current;
    if (id === null || !slot) return;
    let live = true;
    let dissolving = true;
    let slotReady = false;
    let space: HeldSpace | null = null;
    const clear = () =>
      setHold((current) => (current?.id === id ? null : current));
    // Outside BB's thread scroller there's no pinned thread to protect, so
    // the slot goes as soon as the ghost has.
    const clearIfUnheld = () => {
      if (live && slotReady && !dissolving && !space) clear();
    };
    const out = ghostRef.current ? animateCardOut(ghostRef.current) : null;
    slotReady = true;
    space = holdSpace(slot, clear, () => dissolving);
    clearIfUnheld();
    void (out?.finished ?? Promise.resolve()).then(() => {
      if (!live) return;
      dissolving = false;
      setHold((current) =>
        current?.id === id && current.ghost
          ? { ...current, ghost: null }
          : current,
      );
      // Releases deferred while the card dissolved can happen now.
      space?.settle();
      clearIfUnheld();
    });
    return () => {
      live = false;
      out?.cancel();
      space?.dispose();
    };
    // One id is one exit; later updates to the same hold must not restart it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
}

/**
 * The agent's recap of the thread's latest turn, above the composer, with
 * dismiss in its top-right corner and, under the rows, a footer bar with the
 * recap's suggested next actions at the left (click to send or ⇧-click to
 * add the text to the draft, with the modifier hint shown on hover or focus)
 * and, when the thread can be archived, Archive at
 * the right.
 * It stays up while the user drafts,
 * so they can refer to it in their message, and hides once a message is sent
 * or the thread runs, while a question card is open, and inside the inline
 * message editor.
 *
 * Hiding never moves the thread: the card dissolves inside its slot, and the
 * slot shrinks only as new content grows into it.
 */
export function RecapCard() {
  const rpc = useRpc<RpcContract>();
  const composer = useComposer();
  const { scope, isEmpty, attachmentCount, isRunning, isSubmitting } = composer;
  const composerRef = useRef(composer);
  useLayoutEffect(() => {
    composerRef.current = composer;
  });
  const composeNext = useCallback((message: string) => {
    composerRef.current.insert(message, { at: "end" });
    composerRef.current.focus();
  }, []);
  const threadId = scope.kind === "thread" ? scope.threadId : null;
  const panel = experimental_useAppPanel();
  useRegisterThreadPanel(threadId);
  const durableQuestion = usePendingQuestion(threadId);
  const sidebarThread = useSidebarThread(threadId);
  const nativeInteraction = sidebarThread?.hasPendingInteraction === true;
  // A pull request review card streaming findings holds the recap's place
  // even after its turn ends, until the review is submitted or dismissed.
  const prReview = usePrReviewSession(threadId);
  const hasPendingInteraction =
    Boolean(durableQuestion) ||
    nativeInteraction ||
    (prReview !== null && !prReview.hidden);
  // Archive is not offered for a thread the user is writing into, but the
  // recap stays readable until the message goes out. Only user drafting or
  // submitting declines the recap; `sending` defers Archive while a turn is
  // running without permanently declining the recap that turn just produced.
  const continuing = !isEmpty || attachmentCount > 0 || isSubmitting;
  const sending = useContinuing({ isSubmitting, isRunning });
  const {
    recap,
    dismissed,
    files,
    waitingCancelled,
    hasEnhancedResponse,
    dismiss,
    restore,
    sendNext,
  } = useRecap(threadId);
  const analysis = useSharedServerStateSelector((server) =>
    threadId ? (server.analysis[threadId] ?? null) : null,
  );
  const [dismissedFallback, setDismissedFallback] = useState<
    Record<string, number>
  >({});
  const { prefs } = useRecapPrefs();
  usePrefsRealtime();
  const advanceMode = usePrefsSelector<AdvanceMode>((p) =>
    p?.upNext.showAdvanceToggle
      ? p.upNext.advanceOnSend
        ? "on"
        : "off"
      : null,
  );
  // A phone has no room for the full card, whatever the preference says.
  const isPhone = useIsCompactViewport();
  const layout: RecapLayout = isPhone ? "minimal" : (prefs?.layout ?? "full");
  const visibleRecap = dismissed ? null : recap;
  // Fallback actions from turn-end analysis apply only when no real recap
  // exists (even dismissed), recaps are enabled, and the analysis is current
  // and unreported.
  const fallbackAnalysis =
    !recap &&
    prefs?.required !== false &&
    analysis !== null &&
    !analysis.reported &&
    !analysis.nextDismissed &&
    sidebarThread !== undefined &&
    !sidebarThread.isArchived &&
    !sidebarThread.isHidden &&
    isCurrent(analysis, sidebarThread) &&
    dismissedFallback[threadId ?? ""] !== analysis.revision
      ? analysis
      : null;
  const hasLiveEnhancedResponse = useTurnHasLiveEnhancedResponse(
    threadId,
    visibleRecap?.turnId ?? null,
    Boolean(hasEnhancedResponse),
  );
  const markerRef = useRef<HTMLDivElement>(null);
  const [scrollRoot, setScrollRoot] = useState<HTMLElement | null>(null);
  const setMarker = useCallback((el: HTMLDivElement | null) => {
    markerRef.current = el;
    const next = el?.closest<HTMLElement>(".thread-scrollbar") ?? null;
    setScrollRoot((prev) => (prev === next ? prev : next));
  }, []);
  const arriving = useArrivingEnhancedResponse(
    threadId,
    visibleRecap?.turnId ?? null,
    scrollRoot,
  );
  const [prevArriving, setPrevArriving] = useState(arriving);
  const wasArriving = prevArriving;
  if (prevArriving !== arriving) {
    setPrevArriving(arriving);
  }
  const isCrown = Boolean(
    visibleRecap &&
    visibleRecap.state !== "waiting" &&
    hasLiveEnhancedResponse &&
    !arriving,
  );
  const fallbackArchiveRevision =
    fallbackAnalysis && fallbackAnalysis.state === "complete"
      ? fallbackAnalysis.revision
      : null;
  const archiveTarget = useMemo(
    () =>
      visibleRecap ??
      (fallbackArchiveRevision !== null
        ? { id: analysisArchiveId(fallbackArchiveRevision) }
        : null),
    [visibleRecap, fallbackArchiveRevision],
  );
  const archive = useArchiveOffer(threadId, archiveTarget, continuing, sending);
  const archiveAction = useRef(archive.archive);
  useLayoutEffect(() => {
    archiveAction.current = archive.archive;
  });
  const onArchive = useCallback(() => {
    void archiveAction.current();
  }, []);
  const visibleRecapId = visibleRecap?.id ?? null;
  const fallbackRevision = fallbackAnalysis?.revision ?? null;
  const onDismiss = useCallback(() => {
    if (visibleRecapId) {
      void dismiss(visibleRecapId);
      return;
    }
    if (threadId && fallbackRevision !== null) {
      setDismissedFallback((prev) => ({
        ...prev,
        [threadId]: fallbackRevision,
      }));
      void rpc
        .call("analysis_dismiss_next", { threadId, revision: fallbackRevision })
        .catch(() => {});
    }
  }, [dismiss, visibleRecapId, threadId, fallbackRevision, rpc]);
  const onSend = useCallback(
    (action: string, options?: NextActionSendOptions) => {
      if (visibleRecapId) return sendNext(visibleRecapId, action, options);
      if (threadId && fallbackRevision !== null) {
        return rpc
          .call("analysis_send_next", {
            threadId,
            revision: fallbackRevision,
            action,
          })
          .then(() => notifyThreadSubmitted(threadId, options))
          .catch(() => {});
      }
      return Promise.resolve();
    },
    [sendNext, visibleRecapId, threadId, fallbackRevision, rpc],
  );
  const slotRef = useRef<HTMLDivElement>(null);
  const ghostRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const shownHeight = useRef<ReturnType<typeof observeSlotHeight> | null>(null);
  const lastFrame = useRef<Frame | null>(null);
  const [inlineEditor, setInlineEditor] = useState(false);
  const [shown, setShown] = useState(false);
  const [hold, setHold] = useState<Hold | null>(null);
  // How a card that appears after mount comes in: its slot grows from the
  // height it starts at (nothing, or what a hold had left) so the thread
  // makes room gradually, while the card fades in.
  const [entrance, setEntrance] = useState<{ from: number } | null>(null);
  const [mountedAt] = useState(() => performance.now());

  // BB exposes no inline-editor flag on the composer view; its frame marker is
  // the only signal. A composer keeps the frame it mounted in, so one look at
  // mount settles it.
  useLayoutEffect(() => {
    setInlineEditor(
      Boolean(markerRef.current?.closest("[data-inline-message-editor-frame]")),
    );
  }, []);

  useRegisterThreadComposer(threadId, composer, !inlineEditor);

  useEffect(() => {
    if (!threadId || inlineEditor) return;
    return registerThreadComposerDraft(threadId, () => {
      if (markerRef.current?.closest("[data-inline-message-editor-frame]"))
        return false;
      const current = composerRef.current;
      return !current.isEmpty || current.attachmentCount > 0;
    });
  }, [threadId, inlineEditor]);

  useEffect(() => {
    if (!threadId || inlineEditor) return;
    const primary = markerRef.current?.closest<HTMLElement>(
      '[data-app-composer-role="primary"]',
    );
    const stopSendModifier =
      primary && !primary.closest('[role="dialog"]')
        ? observeComposerSendModifier(primary, threadId)
        : null;
    const stopSubmitted = composer.onSubmitted(() => {
      if (markerRef.current?.closest("[data-inline-message-editor-frame]"))
        return;
      notifyThreadSubmitted(threadId);
    });
    return () => {
      stopSendModifier?.();
      stopSubmitted();
    };
  }, [composer, threadId, inlineEditor]);

  const liveRecap = useSharedServerStateSelector((server) => {
    const current = threadId && server.recaps[threadId];
    return (
      !!current && current.live === true && current.id === visibleRecap?.id
    );
  });
  // The live question card owns the turn's ending until it is resolved.
  const available =
    threadId !== null &&
    (!sending || (liveRecap && !isSubmitting)) &&
    !inlineEditor &&
    !hasPendingInteraction;
  // Because the state word lives inside the enhanced response's inline header, skip
  // rendering an empty crown when there are no links, next actions, or Archive.
  const crownHasContent = Boolean(
    visibleRecap &&
    (visibleRecap.links.length > 0 ||
      visibleRecap.next.length > 0 ||
      archive.visible ||
      archive.error),
  );
  const fallbackNext = fallbackAnalysis?.next ?? [];
  const fallbackShowArchive =
    fallbackAnalysis?.state === "complete" && archive.visible;
  const fallbackHasContent = Boolean(
    fallbackAnalysis &&
    (fallbackNext.length > 0 || fallbackShowArchive || archive.error),
  );
  const frame: Frame | null =
    available && visibleRecap && (!isCrown || crownHasContent)
      ? {
          kind: "recap",
          recap: visibleRecap,
          threadId,
          layout,
          files,
          crown: isCrown,
          showArchive: archive.visible,
          archiveBusy: archive.busy,
          archiveError: archive.error,
          waitingCancelled,
        }
      : available && fallbackAnalysis && fallbackHasContent
        ? {
            kind: "fallback",
            threadId,
            revision: fallbackAnalysis.revision,
            state: fallbackAnalysis.state,
            next: fallbackNext,
            crown: true,
            showArchive: fallbackShowArchive,
            archiveBusy: archive.busy,
            archiveError: archive.error,
          }
        : null;
  const crownStuck = useScrollBelow(slotRef, Boolean(frame?.crown));

  useCrownBackground(cardRef, Boolean(frame?.crown));

  // Hide and return transitions are derived during render, so the card's DOM
  // is never removed in a commit that doesn't also add its held slot; any
  // layout in between would clamp the thread's scroll position.
  if (frame) {
    if (!shown) {
      setShown(true);
      // A card that loads with the thread just appears; later ones grow in.
      if (
        !hold &&
        !arriving &&
        performance.now() - mountedAt > ENTRANCE_AFTER_MS
      )
        setEntrance({ from: 0 });
    }
    if (hold) {
      setHold(null);
      // The hold's slot is still in the DOM until this render commits, and it
      // may have given back some of its space by now.
      setEntrance({
        // eslint-disable-next-line react/refs
        from: slotRef.current?.getBoundingClientRect().height ?? 0,
      });
    }
  } else if (shown) {
    setShown(false);
    // Read the last committed frame and live slot height before unmount so the held slot prevents scroll clamping.
    // eslint-disable-next-line react/refs
    const priorFrame = lastFrame.current;
    if (
      !inlineEditor &&
      priorFrame &&
      !(wasArriving && isCrown && !crownHasContent)
    ) {
      // eslint-disable-next-line react/refs
      const height = shownHeight.current?.height() ?? 0;
      if (height > 0)
        setHold({
          id: ++holdCount,
          height,
          ghost: priorFrame,
        });
    }
  }

  useHold(hold, slotRef, ghostRef, setHold);

  useLayoutEffect(() => {
    if (frame) lastFrame.current = frame;
  });
  useLayoutEffect(() => {
    const slot = slotRef.current;
    if (!shown || !slot) return;
    const measurement = observeSlotHeight(slot);
    shownHeight.current = measurement;
    return () => {
      measurement.dispose();
      shownHeight.current = null;
    };
  }, [shown]);

  useLayoutEffect(() => {
    const card = cardRef.current;
    const body = bodyRef.current;
    if (!shown || !card || !body || arriving) return;
    return followResizes(card, body);
  }, [shown, arriving, isCrown]);

  if (entrance && arriving) {
    setEntrance(null);
  }

  useLayoutEffect(() => {
    const card = cardRef.current;
    const slot = slotRef.current;
    if (!entrance || arriving || !card || !slot) return;
    const grow = growSlot(slot, entrance.from);
    const enter = animateCardIn(card);
    void Promise.all([enter.finished, grow.finished]).then(() =>
      setEntrance(null),
    );
    return () => {
      enter.cancel();
      grow.cancel();
    };
  }, [entrance, arriving]);

  const environmentId = files?.environmentId ?? null;
  const openCommit = useMemo<CommitOpener | null>(
    () =>
      environmentId
        ? (sha) => openCommitTab(panel, THREAD_COMMIT_TAB, sha, environmentId)
        : null,
    [panel, environmentId],
  );
  return (
    <CommitScopeProvider environmentId={environmentId} openCommit={openCommit}>
      <div ref={setMarker} className="contents">
        {frame ? (
          // flow-root keeps the card's bottom margin inside the measured slot.
          <div
            key="shown"
            data-ws-enhanced-recap={
              frame.kind === "recap" && frame.recap.state !== "waiting"
                ? frame.recap.turnId
                : undefined
            }
            data-ws-recap-thread={frame.threadId}
            data-ws-fallback-crown={
              frame.kind === "fallback" ? String(frame.revision) : undefined
            }
            ref={slotRef}
            className="flow-root"
            style={frame.crown ? CROWN_ORDER : FIRST}
          >
            {frame.kind === "fallback" ? (
              <div
                ref={cardRef}
                data-ws-composer-crown={crownStuck ? "true" : "false"}
                className="ws-crown-stack relative w-full min-w-0"
                role="region"
                aria-label="Suggested next actions"
              >
                <div ref={bodyRef}>
                  <div className="@container/crown ws-composer-crown ws-recap-crown relative w-full min-w-0 rounded-t-xl border border-b-0 border-border text-foreground shadow-lift">
                    <CrownBody
                      next={frame.next}
                      state={frame.state}
                      showArchive={frame.showArchive}
                      archiveBusy={frame.archiveBusy}
                      archiveError={frame.archiveError}
                      advanceMode={advanceMode}
                      dismissLabel="Dismiss suggested actions"
                      onArchive={onArchive}
                      onDismiss={onDismiss}
                      onSend={onSend}
                      onCompose={composeNext}
                    />
                  </div>
                </div>
              </div>
            ) : frame.crown ? (
              <div
                ref={cardRef}
                data-ws-composer-crown={crownStuck ? "true" : "false"}
                className="ws-crown-stack relative w-full min-w-0"
                role="region"
                aria-label="Latest recap"
              >
                <div ref={bodyRef}>
                  {(() => {
                    const hasCrownActions =
                      frame.recap.next.length > 0 ||
                      Boolean(frame.showArchive) ||
                      Boolean(frame.archiveError);
                    return (
                      <>
                        {frame.recap.links.length > 0 ? (
                          <FloatingLinks
                            links={frame.recap.links}
                            files={frame.files}
                            onDismiss={!hasCrownActions ? onDismiss : undefined}
                          />
                        ) : null}
                        {hasCrownActions ? (
                          <div className="@container/crown ws-composer-crown ws-recap-crown relative w-full min-w-0 rounded-t-xl border border-b-0 border-border text-foreground shadow-lift">
                            <CrownBody
                              next={frame.recap.next}
                              state={frame.recap.state}
                              showArchive={frame.showArchive}
                              archiveBusy={frame.archiveBusy}
                              archiveError={frame.archiveError}
                              advanceMode={advanceMode}
                              onArchive={onArchive}
                              onDismiss={onDismiss}
                              onSend={onSend}
                              onCompose={composeNext}
                            />
                          </div>
                        ) : null}
                      </>
                    );
                  })()}
                </div>
              </div>
            ) : (
              <div
                ref={cardRef}
                className={cardClass(frame.recap.state, frame.layout)}
                role="region"
                aria-label="Latest recap"
              >
                {/* The card's only in-flow child, so its height drives resizes. */}
                <div ref={bodyRef}>
                  <CardBody
                    {...frame}
                    recap={sending ? { ...frame.recap, next: [] } : frame.recap}
                    advanceMode={advanceMode}
                    onArchive={onArchive}
                    onDismiss={onDismiss}
                    onSend={onSend}
                    onCompose={composeNext}
                  />
                </div>
              </div>
            )}
          </div>
        ) : hold ? (
          <div
            key={`hold-${hold.id}`}
            ref={slotRef}
            aria-hidden="true"
            className="relative flow-root"
            // Clip only the top edge: content filling the slot from above
            // covers the dissolving card, while its blur and drift stay whole.
            style={{
              ...(hold.ghost?.crown ? CROWN_ORDER : FIRST),
              height: hold.height,
              clipPath: "inset(0 -3rem -3rem -3rem)",
            }}
          >
            {hold.ghost ? (
              <div
                ref={ghostRef}
                inert
                className="pointer-events-none absolute inset-x-0 bottom-0"
              >
                {hold.ghost.kind === "fallback" ? (
                  <div className="ws-crown-stack relative w-full min-w-0">
                    <div className="@container/crown relative w-full min-w-0 rounded-t-xl border border-b-0 border-border bg-background text-foreground">
                      <CrownBody
                        next={hold.ghost.next}
                        state={hold.ghost.state}
                        showArchive={hold.ghost.showArchive}
                        archiveBusy={hold.ghost.archiveBusy}
                        archiveError={hold.ghost.archiveError}
                        dismissLabel="Dismiss suggested actions"
                      />
                    </div>
                  </div>
                ) : hold.ghost.crown ? (
                  <div className="ws-crown-stack relative w-full min-w-0">
                    {hold.ghost.recap.links.length > 0 ? (
                      <FloatingLinks
                        links={hold.ghost.recap.links}
                        files={hold.ghost.files}
                      />
                    ) : null}
                    {hold.ghost.recap.next.length > 0 ||
                    hold.ghost.showArchive ||
                    hold.ghost.archiveError ? (
                      <div className="@container/crown relative w-full min-w-0 rounded-t-xl border border-b-0 border-border bg-background text-foreground">
                        <CrownBody
                          next={hold.ghost.recap.next}
                          state={hold.ghost.recap.state}
                          showArchive={hold.ghost.showArchive}
                          archiveBusy={hold.ghost.archiveBusy}
                          archiveError={hold.ghost.archiveError}
                        />
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <div
                    className={cardClass(
                      hold.ghost.recap.state,
                      hold.ghost.layout,
                    )}
                  >
                    <CardBody {...hold.ghost} />
                  </div>
                )}
              </div>
            ) : null}
          </div>
        ) : null}
        {!frame && available && dismissed && recap ? (
          <FloatingRestorePill
            label="Show recap"
            anchorStyle={FIRST}
            toneClassName={ACCENT[recap.state].text}
            onClick={() => void restore(recap.id)}
          />
        ) : null}
      </div>
    </CommitScopeProvider>
  );
}
