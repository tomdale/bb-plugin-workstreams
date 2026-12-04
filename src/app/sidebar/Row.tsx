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
import { dotMark, relativeAge } from "../../domain/presentation.ts";
import {
  workstreamColorStyle,
  type WorkstreamColor,
} from "../../domain/workstreamColor.ts";
import { presentRow } from "./presentation.ts";
import { useClock } from "../clock.ts";
import type { WorkView } from "../useWorkstreams.ts";
import { WorkstreamName } from "../WorkstreamName.tsx";
import { MentionText } from "./MentionText.tsx";
import { StatusMark } from "./StatusMark.tsx";
import { usePrefsSelector } from "../prefs.ts";
import { requestArchive } from "../archive/actions.ts";
import { toggleThreadPin } from "../thread/pinAction.ts";
import { HoverAction, RowActions, RowPressButton } from "./HoverActions.tsx";
import { SnoozeAction, type SnoozeActionSpec } from "./SnoozeAction.tsx";
import { MAX_INDENT, rowGeometry } from "./rowGeometry.ts";
import {
  hasLeftSidebar,
  primaryPullRequest,
  pullRequestSubPath,
  threadPullRequestBadge,
} from "../pullRequests/model.ts";
import {
  linkedPullRequests,
  usePullRequestSelector,
} from "../pullRequests/store.ts";
import { RowPullRequestBadge } from "./RowPullRequestBadge.tsx";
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

/** Workstream eyebrow identity for overlay rows (two-tone `Owner › Area`). */
export type RowWorkstream = {
  readonly name: string;
  readonly color: WorkstreamColor;
  readonly prefixColor?: WorkstreamColor;
};

export function Row({
  thread,
  depth,
  active,
  context,
  workstream,
  placement,
  work,
  slotWidth,
  subtitle,
  multiline,
  snoozeAction,
  disclosure,
  onNavigate,
}: {
  thread: PluginSidebarThread;
  depth: number;
  active: boolean;
  /**
   * Shown after the title in compact overlay bands and inline subgroups, or as
   * the wake time for a snoozed row.
   */
  context?: string;
  /**
   * Fully qualified workstream identity for an overlay row's Line 1 eyebrow
   * (omitted for unfiled threads and workstream group rows).
   */
  workstream?: RowWorkstream;
  /**
   * Where the row is listed (see `LOCATION_TRAITS`); absent for a row on its
   * own. Up Next rows, for one, all need Tom, so the title reads at full
   * strength.
   */
  placement?: RowLocation;
  work?: WorkView;
  /**
   * The width its list reserves for the status slot, shared by every row of
   * the list (see `slotWidthOf`); 0 folds the slot away.
   */
  slotWidth?: number;
  /** Description line under the title, such as what the thread asks of Tom. */
  subtitle?: string | null;
  /**
   * Render the multi-line Micro-Dense layout even when `subtitle` is absent,
   * so Full rows keep a uniform height per zone without collapsing when detail
   * clears.
   */
  multiline?: boolean;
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
  // Sidebar → Pull requests hides tracked pull request badges here, and BB's
  // row metadata keeps its own pull request badge.
  const showPullRequests = usePrefsSelector(
    (prefs) => prefs?.sidebar.showPullRequests ?? true,
  );
  const linked = usePullRequestSelector(
    (state) => linkedPullRequests(state, showPullRequests ? thread.id : null),
    `${showPullRequests}\n${thread.id}`,
  );
  // A merged or closed pull request leaves the thread row badge an hour after
  // it ended; the shared clock re-checks on the minute.
  const left = useClock((now) =>
    linked
      .filter((pr) => hasLeftSidebar(pr, now))
      .map((pr) => pr.id)
      .join("\n"),
  );
  const pullRequest = useMemo(() => {
    const gone = new Set(left ? left.split("\n") : []);
    const visible = linked.filter((pr) => !gone.has(pr.id));
    const badge = threadPullRequestBadge(visible);
    const primary = primaryPullRequest(visible);
    if (!badge || !primary) return null;
    return {
      badge,
      primary,
      others: visible.filter((pr) => pr.id !== primary.id),
    };
  }, [linked, left]);
  const navigate = useBbNavigate();
  const sdk = useSdk();
  const threadRequests = experimental_useThreadRequests();
  const openThread = (event: MouseEvent) => {
    event.preventDefault();
    navigate.toThread(thread.id, { split: event.metaKey || event.ctrlKey });
    onNavigate();
  };
  const openPullRequest = (id: string) => {
    navigate.toPluginPanel("home", { subPath: pullRequestSubPath(id) });
    onNavigate();
  };
  const { splitProps } = experimental_useSidebarThreadSplit(thread.id);
  const { hasUnsubmittedDraft } = useSidebarThreadDraft(thread.id);
  const rowStatus = useSidebarThreadRowStatus(thread.id);
  const shortcut = useSidebarThreadShortcut(thread.id);
  const explicitSlot = slotWidth !== undefined;
  const isMultiline = Boolean(multiline || subtitle);
  const hasEyebrow = isMultiline && Boolean(workstream);
  const isUpNext = placement === "up-next";
  const isSnoozed = placement === "snoozed";

  const showPinAction = traits.canPin && showRowPin;
  const showSnoozeAction = Boolean(snoozeAction && showRowSnooze);
  const showArchiveAction = traits.showArchive && showRowArchive;
  const actionCount =
    (showPinAction ? 1 : 0) +
    (showSnoozeAction ? 1 : 0) +
    (showArchiveAction ? 1 : 0);
  const hasActions = actionCount > 0;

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
    multiline: isMultiline,
  });
  const paddingLeft: number | string =
    !explicitSlot && traits.inGroup && depth > 0
      ? `calc(${SIDEBAR_GEOMETRY.row.rootInset}px + ${Math.min(depth, MAX_INDENT)} * var(--ws-group-slot-indent, ${childIndent(FULL_SLOT_PX)}px))`
      : numericPaddingLeft;

  // The title reads at full strength; other rows mute it until hovered.
  const bright = thread.isUnread || active || traits.attention;

  const slotVars: CSSProperties | undefined = explicitSlot
    ? ({
        "--ws-slot-width": `${slotWidth}px`,
        "--ws-slot-margin": slotWidth === 0 ? "2px" : "0px",
        "--ws-slot-opacity": slotWidth === 0 ? "0" : "1",
      } as CSSProperties)
    : undefined;

  const rowStyle: CSSProperties = {
    paddingLeft,
    ...slotVars,
    ...(pinned ? ({ "--ws-pin-indent": "20px" } as CSSProperties) : undefined),
    ...(isMultiline && hasActions
      ? ({
          "--ws-actions-mask": `${actionCount * 20 + 14}px`,
          "--ws-actions-mask-edge": `${actionCount * 20 + 2}px`,
        } as CSSProperties)
      : undefined),
  };

  const statusSlotEl = (
    <span
      className={cn(
        "ws-status-slot",
        disclosure && slotMark && "ws-has-disclosure",
      )}
      data-collapsed={explicitSlot && slotWidth === 0 ? true : undefined}
      style={slotVars}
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
  );

  const pinBadgeEl = pinned ? (
    <span
      className="pointer-events-none relative inline-flex size-3.5 shrink-0 items-center justify-center text-muted-foreground"
      role="img"
      aria-label="Pinned"
    >
      <Icon name="Pin" className="size-3" />
    </span>
  ) : null;

  const hoverActionsEl = hasActions ? (
    <RowActions
      className={cn(
        "ws-row-aside pointer-events-auto",
        isMultiline && "ws-row-floating-actions",
      )}
    >
      {showPinAction ? (
        <HoverAction
          compact={compactActions}
          label={thread.isPinned ? "Unpin" : "Pin"}
          pressed={thread.isPinned}
          className={thread.isPinned ? "text-foreground" : undefined}
          onClick={() => toggleThreadPin(sdk, thread)}
        >
          <Icon name="Pin" className="size-3" />
        </HoverAction>
      ) : null}
      {showSnoozeAction && snoozeAction ? (
        <SnoozeAction {...snoozeAction} compact={compactActions} />
      ) : null}
      {showArchiveAction ? (
        <HoverAction
          compact={compactActions}
          label="Archive"
          onClick={() => void requestArchive(threadRequests, [thread.id])}
        >
          <Icon name="Archive" className="size-3" />
        </HoverAction>
      ) : null}
    </RowActions>
  ) : null;

  const detailsEl = (
    <span
      className={cn(
        "ws-row-aside ws-row-details pointer-events-none relative flex max-w-[45%] shrink-0 items-center gap-1.5 text-[11px] leading-[14px] tabular-nums text-muted-foreground/70 empty:hidden",
        !isMultiline && hasActions && "group-hover/row:hidden",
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
        <span aria-label={rowStatus.label} role="img" className="shrink-0">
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
        <RowPullRequestBadge
          primary={pullRequest.primary}
          badge={pullRequest.badge}
          others={pullRequest.others}
          onOpen={openPullRequest}
        />
      ) : (
        <ThreadRowMetadata thread={thread} />
      )}
    </span>
  );

  const shortcutEl = shortcut ? (
    <span className="ws-row-aside pointer-events-none relative flex shrink-0 items-center text-[11px] tabular-nums text-muted-foreground/70">
      <span className="rounded border border-border px-1 text-[10px]">
        {shortcut.label}
      </span>
    </span>
  ) : null;

  const titleEl = (
    <span
      className={cn(
        "ws-text-thread min-w-0 truncate",
        leadingClass,
        thread.isUnread ? "font-semibold" : "font-normal",
        bright
          ? "text-foreground"
          : "text-muted-foreground group-hover/row:text-foreground",
        inlineDot && "flex items-center gap-1.5",
      )}
    >
      {inlineDot ? (
        <span className="ws-unread-inline" role="img" aria-label="Unread" />
      ) : null}
      <span className={inlineDot ? "min-w-0 truncate" : undefined}>
        <ThreadTitle threadId={thread.id} />
      </span>
    </span>
  );

  // Right-aligned age (or snoozed wake time) for multi-line rows.
  const trailingTimeEl =
    isSnoozed && context ? (
      <span
        className={cn(
          "ml-auto shrink-0 text-[11px] font-normal leading-[14px] tabular-nums text-muted-foreground/70",
          hasActions && "ws-hide-on-row-hover",
        )}
      >
        {context}
      </span>
    ) : timestamp ? (
      <span
        data-timestamp={timestamp.mode}
        className={cn(
          "ml-auto shrink-0 text-[11px] font-normal leading-none tabular-nums text-muted-foreground/70",
          timestamp.mode === "show" && hasActions && "ws-hide-on-row-hover",
        )}
        style={
          timestamp.mode === "hover" && hasActions
            ? { marginRight: `${actionCount * 20 + 2}px` }
            : undefined
        }
      >
        {timestamp.text}
      </span>
    ) : null;

  if (isMultiline) {
    // Micro-Dense multi-line row:
    // - Overlay row with workstream: Line 1 eyebrow (Owner › Area + age/actions),
    //   Line 2 status mark + 12px title + clickable PR badge, Line 3 description.
    // - Workstream group or unfiled row: Line 1 status mark + 12px title +
    //   age/floating actions (mask-image fade on title tail), Line 2 description
    //   + clickable PR badge on the right.
    const showDescriptionRow =
      Boolean(subtitle) || Boolean(multiline) || !hasEyebrow;

    return (
      <div
        className={cn(
          "ws-row group/row relative flex flex-col gap-y-[1px] gap-x-1.5 rounded-md py-1.5 pr-2 text-[13px]",
          active && "ws-row-active",
        )}
        style={rowStyle}
        data-row-location={placement}
        data-multiline=""
        data-eyebrow={hasEyebrow ? "" : undefined}
        data-has-actions={hasActions ? "" : undefined}
      >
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

        {hasEyebrow && workstream ? (
          <div className="ws-row-eyebrow ws-row-indent pointer-events-none relative flex h-[15px] min-w-0 items-center gap-1.5 text-[11px] leading-[14px]">
            <span
              className="ws-hover-mask flex min-w-0 flex-1 items-center"
              style={workstreamColorStyle(workstream.color) as CSSProperties}
            >
              <WorkstreamName
                name={workstream.name}
                prefixColor={workstream.prefixColor}
                accent
                showSeparator
                className="min-w-0 flex-1 text-[11px] font-medium leading-[14px]"
              />
            </span>
            {trailingTimeEl}
            {hoverActionsEl}
          </div>
        ) : null}

        <div className="ws-row-title-line pointer-events-none relative flex h-[19px] min-w-0 items-center gap-1.5">
          {pinBadgeEl}
          {statusSlotEl}
          <span
            className={cn(
              "flex min-w-0 flex-1 items-center gap-1.5",
              !hasEyebrow && "ws-hover-mask",
            )}
          >
            {titleEl}
            {!hasEyebrow && !isSnoozed && context ? (
              <span className="block max-w-24 shrink-0 truncate text-[11px] font-normal leading-none tabular-nums text-muted-foreground/70">
                {context}
              </span>
            ) : null}
          </span>
          {hasEyebrow ? (
            <>
              {detailsEl}
              {shortcutEl}
            </>
          ) : (
            <>
              {trailingTimeEl}
              {hoverActionsEl}
              {shortcutEl}
            </>
          )}
        </div>

        {showDescriptionRow ? (
          hasEyebrow ? (
            <div
              className={cn(
                "ws-row-sub ws-row-indent pointer-events-none relative min-h-4 text-[12px] font-normal leading-4",
                isUpNext ? "ws-upnext-clamp" : "truncate",
                bright
                  ? "text-muted-foreground/85"
                  : "text-muted-foreground/65",
              )}
            >
              {subtitle ? <MentionText text={subtitle} /> : null}
            </div>
          ) : (
            <div
              className={cn(
                "ws-row-sub-row ws-row-indent pointer-events-none relative flex min-w-0 gap-1.5",
                isUpNext ? "items-start" : "items-center",
              )}
            >
              <span
                className={cn(
                  "ws-row-sub min-h-4 min-w-0 flex-1 text-[12px] font-normal leading-4",
                  isUpNext ? "ws-upnext-clamp" : "truncate",
                  bright
                    ? "text-muted-foreground/85"
                    : "text-muted-foreground/65",
                )}
              >
                {subtitle ? <MentionText text={subtitle} /> : null}
              </span>
              {detailsEl}
            </div>
          )
        ) : null}
      </div>
    );
  }

  // Compact 1-line row: uniform 24px height for root and nested children.
  return (
    <div
      className={cn(
        "ws-row group/row relative flex gap-1.5 rounded-md pr-2 text-[13px]",
        heightClass,
        active && "ws-row-active",
      )}
      style={rowStyle}
      data-row-location={placement}
      data-has-actions={hasActions ? "" : undefined}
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
      {pinBadgeEl}
      {statusSlotEl}
      <span className="pointer-events-none relative flex min-w-0 flex-1 items-center gap-1.5">
        <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
          {titleEl}
          {workstream ? (
            <span
              className="flex max-w-28 shrink-0 items-center"
              style={workstreamColorStyle(workstream.color) as CSSProperties}
            >
              <WorkstreamName
                name={workstream.name}
                prefixColor={workstream.prefixColor}
                accent
                showSeparator
                className="min-w-0 text-[11px] font-medium leading-none"
              />
            </span>
          ) : null}
          {context && (isSnoozed || !workstream) ? (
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
        {detailsEl}
        {hoverActionsEl}
        {shortcutEl}
      </span>
    </div>
  );
}
