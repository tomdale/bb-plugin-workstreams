import { useMemo, type CSSProperties, type MouseEvent } from "react";
import {
  ThreadTitle,
  experimental_ThreadRowMetadata as ThreadRowMetadata,
  experimental_useSidebarThreadSplit,
  experimental_useThreadRequests,
  useBbNavigate,
  useSdk,
  useSidebarThreadDraft,
  useSidebarThreadRowStatus,
  useSidebarThreadShortcut,
  type PluginSidebarThread,
} from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { dotMark } from "../../domain/presentation.ts";
import { presentRow } from "./presentation.ts";
import { useClock } from "../clock.ts";
import { relativeAge } from "../../domain/presentation.ts";
import type { WorkView } from "../useWorkstreams.ts";
import { MentionText } from "./MentionText.tsx";
import { StatusMark } from "./StatusMark.tsx";
import { usePrefsSelector } from "../prefs.ts";
import { toggleThreadPin } from "../thread/pinAction.ts";
import { HoverAction, RowActions, RowPressButton } from "./HoverActions.tsx";
import { SnoozeAction, type SnoozeActionSpec } from "./SnoozeAction.tsx";
import { MAX_INDENT, rowGeometry } from "./rowGeometry.ts";
import {
  hasLeftSidebar,
  threadPullRequestBadge,
  type ThreadPullRequestBadge,
} from "../pullRequests/model.ts";
import {
  linkedPullRequests,
  usePullRequestSelector,
} from "../pullRequests/store.ts";
import { PULL_REQUEST_ICON } from "../workstream-icon.ts";
import { FULL_SLOT_PX, childIndent } from "./statusSlot.ts";
import { SIDEBAR_GEOMETRY } from "./tokens.ts";
import {
  LOCATION_TRAITS,
  STANDALONE_TRAITS,
  type RowLocation,
} from "./rows.ts";

export { MAX_INDENT } from "./rowGeometry.ts";

/**
 * The hover button after Archive: snooze with the default choice, or wake a
 * snoozed thread. The button draws its own name from the shared clock (see
 * `SnoozeAction`); the row only says how large it is.
 */
export type RowSnoozeAction = SnoozeActionSpec;

export function Row({
  thread,
  depth,
  active,
  context,
  placement,
  work,
  slotWidth,
  subtitle,
  snoozeAction,
  disclosure,
  onNavigate,
}: {
  thread: PluginSidebarThread;
  depth: number;
  active: boolean;
  /**
   * Shown after the title in overlay bands and inline groups: the row's
   * workstream name, or when a snoozed row wakes.
   */
  context?: string;
  /**
   * Where the row is listed (see `LOCATION_TRAITS`); absent for a row on its
   * own. Up Next rows, for one, all need Tom, so the title reads at full
   * strength.
   */
  placement?: RowLocation;
  work?: WorkView;
  /**
   * False when no row in this list has a status mark: the slot collapses,
   * animated, so titles sit flush left.
   */
  /**
   * The width its list reserves for the status slot, shared by every row of
   * the list (see `slotWidthOf`); 0 folds the slot away.
   */
  slotWidth?: number;
  /** A second line under the title, such as what the thread asks of Tom. */
  subtitle?: string | null;
  snoozeAction?: RowSnoozeAction;
  /** Present when the row has child threads: the expand/collapse toggle. */
  disclosure?: { expanded: boolean; toggle: () => void };
  onNavigate: () => void;
}) {
  const traits = placement ? LOCATION_TRAITS[placement] : STANDALONE_TRAITS;
  const timestamps = usePrefsSelector(
    (prefs) => prefs?.sidebar.timestamps ?? "show",
  );
  const showRowPin = usePrefsSelector(
    (prefs) => prefs?.threads.showRowPinButton ?? true,
  );
  const showRowSnooze = usePrefsSelector(
    (prefs) => prefs?.threads.showRowSnoozeButton ?? true,
  );
  const showRowArchive = usePrefsSelector(
    (prefs) => prefs?.threads.showRowArchiveButton ?? true,
  );
  const age = useClock((now) =>
    timestamps === "hide" ? "" : relativeAge(thread.latestAttentionAt, now),
  );
  const { slotMark, recap, pinned, accessibleName, timestamp } = presentRow(
    thread,
    work,
    { showPin: traits.showPin, timestamps, age },
  );
  // Unread is never the slot mark: the dots carry it in their fill, other
  // marked rows carry it inline beside the title, markless rows by title
  // weight alone.
  const inlineDot =
    thread.isUnread && slotMark !== null && !dotMark(slotMark.kind);
  // Sidebar → Pull requests hides tracked pull requests here too, and BB's
  // row metadata keeps its own pull request badge.
  const showPullRequests = usePrefsSelector(
    (prefs) => prefs?.sidebar.showPullRequests ?? true,
  );
  const linked = usePullRequestSelector(
    (state) => linkedPullRequests(state, showPullRequests ? thread.id : null),
    `${showPullRequests}\n${thread.id}`,
  );
  // A merged or closed one leaves the badge with the sidebar's lists, an hour
  // after it ended; the shared clock re-checks on the minute.
  const left = useClock((now) =>
    linked
      .filter((pr) => hasLeftSidebar(pr, now))
      .map((pr) => pr.id)
      .join("\n"),
  );
  const pullRequest = useMemo(() => {
    const gone = new Set(left ? left.split("\n") : []);
    return threadPullRequestBadge(linked.filter((pr) => !gone.has(pr.id)));
  }, [linked, left]);
  const navigate = useBbNavigate();
  const sdk = useSdk();
  const threadRequests = experimental_useThreadRequests();
  const openThread = (event: MouseEvent) => {
    event.preventDefault();
    navigate.toThread(thread.id, { split: event.metaKey || event.ctrlKey });
    onNavigate();
  };
  const { splitProps } = experimental_useSidebarThreadSplit(thread.id);
  const { hasUnsubmittedDraft } = useSidebarThreadDraft(thread.id);
  const rowStatus = useSidebarThreadRowStatus(thread.id);
  const shortcut = useSidebarThreadShortcut(thread.id);
  const explicitSlot = slotWidth !== undefined;
  const {
    paddingLeft: numericPaddingLeft,
    heightClass,
    leadingClass,
    compactActions,
  } = rowGeometry({
    depth,
    slotWidth,
    inGroup: traits.inGroup,
    hasSubtitle: Boolean(subtitle),
  });
  const paddingLeft: number | string =
    !explicitSlot && traits.inGroup && depth > 0
      ? `calc(${SIDEBAR_GEOMETRY.row.rootInset}px + ${Math.min(depth, MAX_INDENT)} * var(--ws-group-slot-indent, ${childIndent(FULL_SLOT_PX)}px))`
      : numericPaddingLeft;

  // The title reads at full strength; other rows mute it until hovered.
  const bright = thread.isUnread || active || traits.attention;

  return (
    <div
      className={cn(
        "ws-row group/row relative flex gap-1.5 rounded-md pr-2 text-[13px]",
        // Two-line rows give the title a 20px line and center the marks,
        // details, and hover buttons on it (`ws-row-aside`).
        subtitle
          ? "items-start py-1.5 [&_.ws-row-aside]:h-5 [&>.ws-status-slot]:mt-[3px]"
          : heightClass,
        active && "ws-row-active",
      )}
      style={{ paddingLeft }}
      data-row-location={placement}
      data-multiline={subtitle ? "" : undefined}
    >
      {/* Must stay an anchor: BB's thread shortcuts find rows by these
            data attributes, and modifier-click opens a split. */}
      <a
        {...splitProps}
        href={thread.href}
        data-sidebar-thread-shortcut-target=""
        data-sidebar-thread-id={thread.id}
        aria-current={active ? "page" : undefined}
        aria-keyshortcuts={shortcut?.ariaKeyshortcuts}
        aria-label={accessibleName}
        aria-describedby={recap ? `ws-recap-${thread.id}` : undefined}
        onClick={openThread}
        className="absolute inset-0 rounded-md"
      />
      {recap ? (
        <span id={`ws-recap-${thread.id}`} hidden>
          <MentionText text={recap} />
        </span>
      ) : null}
      {pinned ? (
        <span
          className={cn(
            "pointer-events-none relative inline-flex size-3.5 shrink-0 items-center justify-center text-muted-foreground",
            subtitle && "mt-[3px]",
          )}
          role="img"
          aria-label="Pinned"
        >
          <Icon name="Pin" className="size-3" />
        </span>
      ) : null}
      <span
        className={cn(
          "ws-status-slot",
          disclosure && slotMark && "ws-has-disclosure",
        )}
        data-collapsed={explicitSlot && slotWidth === 0 ? true : undefined}
        style={
          explicitSlot
            ? ({
                "--ws-slot-width": `${slotWidth}px`,
                "--ws-slot-margin": slotWidth === 0 ? "2px" : "0px",
                "--ws-slot-opacity": slotWidth === 0 ? "0" : "1",
              } as CSSProperties)
            : undefined
        }
      >
        {slotMark ? (
          <StatusMark mark={slotMark} isUnread={thread.isUnread} />
        ) : null}
        {disclosure ? (
          // Sits in the status slot: always shown when the slot is otherwise
          // empty, and swapped in for the status mark on hover. The 12px
          // chevron's ink is far narrower than its box, so the slot needs
          // no more width than a dot; the button spreads 3px past each side
          // to stay a 14px target.
          <RowPressButton
            aria-label={
              disclosure.expanded ? "Hide child threads" : "Show child threads"
            }
            aria-expanded={disclosure.expanded}
            onClick={disclosure.toggle}
            className="ws-disclosure absolute inset-y-0 -inset-x-[3px] flex cursor-pointer items-center justify-center rounded text-muted-foreground hover:text-foreground"
          >
            <Icon
              name={disclosure.expanded ? "ChevronDown" : "ChevronRight"}
              className="size-3"
            />
          </RowPressButton>
        ) : null}
      </span>
      <span className="pointer-events-none relative flex min-w-0 flex-1 flex-col">
        {/* The title line holds the title, context, age, metadata, hover
            buttons, and shortcut so a two-line row's subtitle spans the full
            width beneath without shifting when hover actions reveal. */}
        <span
          className={cn(
            "flex min-w-0 items-center gap-1.5",
            // The smaller context and age sit lower on the shared baseline
            // and would make the line 1px taller wherever they show, so a
            // two-line row fixes its title line's height.
            subtitle && "h-5",
          )}
        >
          <span
            className={cn(
              "flex min-w-0 flex-1 items-baseline gap-1.5",
              leadingClass,
              subtitle && "h-5",
              thread.isUnread && "font-medium",
              bright
                ? "text-foreground"
                : "text-muted-foreground group-hover/row:text-foreground",
            )}
          >
            <span
              className={cn(
                "ws-text-thread min-w-0 truncate",
                inlineDot && "flex items-center gap-1.5",
              )}
            >
              {inlineDot ? (
                <span
                  className="ws-unread-inline"
                  role="img"
                  aria-label="Unread"
                />
              ) : null}
              <span className={inlineDot ? "min-w-0 truncate" : undefined}>
                <ThreadTitle threadId={thread.id} />
              </span>
            </span>
            {context ? (
              <span className="block max-w-24 shrink-0 truncate text-[11px] font-normal leading-none tabular-nums text-muted-foreground/70">
                {context}
              </span>
            ) : null}
            {timestamp ? (
              <span
                data-timestamp={timestamp.mode}
                className="flex shrink-0 text-[11px] font-normal leading-none tabular-nums text-muted-foreground/70"
              >
                {timestamp.text}
              </span>
            ) : null}
          </span>
          {/* Shown until the hover buttons take their place, as in BB's row. */}
          <span
            className={cn(
              "ws-row-aside ws-row-details pointer-events-none relative flex max-w-[40%] shrink-0 items-center gap-1.5 text-[11px] tabular-nums text-muted-foreground/70 empty:hidden",
              ((traits.canPin && showRowPin) ||
                (snoozeAction && showRowSnooze) ||
                (traits.showArchive && showRowArchive)) &&
                "group-hover/row:hidden",
            )}
            onClick={(event) => {
              if (
                !event.defaultPrevented &&
                event.target instanceof Element &&
                !event.target.closest('a, button, input, [role="button"]')
              )
                openThread(event);
            }}
          >
            {rowStatus ? (
              <span
                aria-label={rowStatus.label}
                role="img"
                className="shrink-0"
              >
                <Icon name={rowStatus.icon} className="size-3" />
              </span>
            ) : hasUnsubmittedDraft ? (
              <span aria-label="Unsent draft" role="img" className="shrink-0">
                ✎
              </span>
            ) : null}
            {/* A thread with a tracked pull request shows it here, in place of
                BB's row metadata, whose own pull request badge would repeat it. */}
            {pullRequest ? (
              <PullRequestBadge badge={pullRequest} />
            ) : (
              <ThreadRowMetadata thread={thread} />
            )}
          </span>
          {/* Pin, snooze (its menu opens on hover), then archive at the trailing
              end, matching the thread title bar. */}
          {(traits.canPin && showRowPin) ||
          (snoozeAction && showRowSnooze) ||
          (traits.showArchive && showRowArchive) ? (
            <RowActions className="ws-row-aside pointer-events-auto">
              {traits.canPin && showRowPin ? (
                <HoverAction
                  compact={compactActions}
                  label={thread.isPinned ? "Unpin" : "Pin"}
                  pressed={thread.isPinned}
                  className={thread.isPinned ? "text-foreground" : undefined}
                  onClick={() => toggleThreadPin(sdk, thread)}
                >
                  <Icon name="Pin" className="size-3.5" />
                </HoverAction>
              ) : null}
              {snoozeAction && showRowSnooze ? (
                <SnoozeAction {...snoozeAction} compact={compactActions} />
              ) : null}
              {traits.showArchive && showRowArchive ? (
                <HoverAction
                  compact={compactActions}
                  label="Archive"
                  onClick={() =>
                    void threadRequests.requestArchive([thread.id])
                  }
                >
                  <Icon name="Archive" className="size-3.5" />
                </HoverAction>
              ) : null}
            </RowActions>
          ) : null}
          {shortcut ? (
            // BB's jump key while its modifier is held, last so the keys line
            // up down the list.
            <span className="ws-row-aside pointer-events-none relative flex shrink-0 items-center text-[11px] tabular-nums text-muted-foreground/70">
              <span className="rounded border border-border px-1 text-[10px]">
                {shortcut.label}
              </span>
            </span>
          ) : null}
        </span>
        {subtitle ? (
          // A read row's title is already muted, so its second line steps
          // down further to stay visibly below the title.
          <span
            className={cn(
              "truncate text-[12px] font-normal leading-4",
              bright ? "text-muted-foreground/80" : "text-muted-foreground/60",
            )}
          >
            <MentionText text={subtitle} />
          </span>
        ) : null}
      </span>
    </div>
  );
}

/** The thread's most urgent linked pull request: its glyph, number, and how many more. */
function PullRequestBadge({ badge }: { badge: ThreadPullRequestBadge }) {
  return (
    <span
      role="img"
      aria-label={badge.label}
      data-tone={badge.tone}
      className="ws-row-pr ws-pr-toned"
    >
      <span className="ws-row-pr-icon" aria-hidden>
        <Icon name={PULL_REQUEST_ICON[badge.shape]} className="size-3" />
      </span>
      <span aria-hidden>#{badge.number}</span>
      {badge.more > 0 ? <span aria-hidden>+{badge.more}</span> : null}
    </span>
  );
}
