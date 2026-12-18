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
import { DisclosureChevron } from "../Disclosure.tsx";
import { KeyChip } from "../primitives/index.ts";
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
import { ArrivalMark, StatusMark } from "./StatusMark.tsx";
import { usePrefsSelector } from "../prefs.ts";
import { requestArchive } from "../archive/actions.ts";
import { toggleThreadPin } from "../thread/pinAction.ts";
import { HoverAction, RowActions, RowPressButton } from "./HoverActions.tsx";
import { SnoozeAction, type SnoozeActionSpec } from "./SnoozeAction.tsx";
import { MAX_INDENT, rowGeometry } from "./rowGeometry.ts";
import type { TrackedPullRequest } from "../../domain/pullRequests.ts";
import {
  hasLeftSidebar,
  primaryPullRequest,
  safeExternalUrl,
  threadPullRequestBadge,
} from "../pullRequests/model.ts";
import {
  linkedPullRequests,
  usePullRequestSelector,
} from "../pullRequests/store.ts";
import { RowPullRequestBadge } from "./RowPullRequestBadge.tsx";
import { SidebarThreadPopover } from "./SidebarThreadPopover.tsx";
import { FULL_SLOT_PX, childIndent } from "./statusSlot.ts";
import { SIDEBAR_GEOMETRY } from "./tokens.ts";
import {
  LOCATION_TRAITS,
  STANDALONE_TRAITS,
  type RowLocation,
} from "./rows.ts";

/**
 * The hover button after Archive: snooze with the default choice, or wake a
 * snoozed thread. The button draws its own name from the shared clock (see
 * `SnoozeAction`); the row only says how large it is.
 */
export type RowSnoozeAction = SnoozeActionSpec;

/** Workstream identity shown inline beside an overlay row's title (two-tone `Owner › Area`). */
export type RowWorkstream = {
  readonly name: string;
  readonly color: WorkstreamColor;
  readonly prefixColor?: WorkstreamColor;
};

export type RowPreviewOptions = {
  readonly title?: string;
  readonly pullRequests?: readonly TrackedPullRequest[];
  readonly hasDraft?: boolean;
  readonly onOpen?: () => void;
  readonly onPin?: () => void;
  readonly onArchive?: () => void;
  readonly onOpenPullRequest?: (url: string) => void;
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
  arrivalCue,
  multiline,
  snoozeAction,
  disclosure,
  onNavigate,
  preview,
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
   * Fully qualified workstream identity shown inline to the right of an
   * overlay row's title (omitted for unfiled threads and workstream group rows).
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
  /** Concise arrival cue when the thread has an active arrival crown. */
  arrivalCue?: string | null;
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
  /** Sample overrides for rendering live sidebar rows in the Gallery without mutating real threads. */
  preview?: RowPreviewOptions;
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
  // Sidebar → Pull requests hides tracked pull request badges here, and BB's
  // row metadata keeps its own pull request badge.
  const showPullRequests = usePrefsSelector(
    (prefs) => prefs?.sidebar.showPullRequests ?? true,
  );
  const liveLinked = usePullRequestSelector(
    (state) =>
      linkedPullRequests(
        state,
        !preview && showPullRequests ? thread.id : null,
      ),
    `${!preview && showPullRequests}\n${thread.id}`,
  );
  const linked = preview?.pullRequests ?? liveLinked;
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
    if (preview?.onOpen) {
      preview.onOpen();
      return;
    }
    navigate.toThread(thread.id, { split: event.metaKey || event.ctrlKey });
    onNavigate();
  };
  const openPullRequest = (url: string) => {
    if (preview?.onOpenPullRequest) {
      preview.onOpenPullRequest(url);
      return;
    }
    const safe = safeExternalUrl(url);
    if (safe) navigate.openUrl(safe);
  };
  const { splitProps } = experimental_useSidebarThreadSplit(thread.id);
  const { hasUnsubmittedDraft: liveHasDraft } = useSidebarThreadDraft(
    thread.id,
  );
  const hasUnsubmittedDraft = preview?.hasDraft ?? liveHasDraft;
  const rowStatus = useSidebarThreadRowStatus(thread.id);
  const shortcut = useSidebarThreadShortcut(thread.id);
  const explicitSlot = slotWidth !== undefined;
  const isMultiline = Boolean(multiline || subtitle);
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
    boxed: traits.boxed,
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

  const hoverTimestamp = !(isSnoozed && context) && timestamp?.mode === "hover";
  const hasCompactOverlay = !isMultiline && (hoverTimestamp || hasActions);
  const compactOverlayWidth = hasActions
    ? actionCount * 20 + (hoverTimestamp ? 26 : 0)
    : 0;

  const rowStyle: CSSProperties = {
    paddingLeft,
    ...slotVars,
    ...(isMultiline && hasActions
      ? ({
          "--ws-actions-mask": `${actionCount * 20 + 14}px`,
          "--ws-actions-mask-edge": `${actionCount * 20 + 2}px`,
        } as CSSProperties)
      : undefined),
    ...(!isMultiline && hasActions
      ? ({
          "--ws-overlay-mask": `${compactOverlayWidth + 30}px`,
          "--ws-overlay-mask-mid": `${compactOverlayWidth + 14}px`,
          "--ws-overlay-mask-edge": `${compactOverlayWidth + 2}px`,
        } as CSSProperties)
      : undefined),
  };

  const showArrivalMark =
    Boolean(arrivalCue) && (!slotMark || dotMark(slotMark.kind));
  const statusSlotEl = (
    <span
      className={cn(
        "ws-status-slot",
        disclosure && (slotMark || showArrivalMark) && "ws-has-disclosure",
      )}
      data-collapsed={explicitSlot && slotWidth === 0 ? true : undefined}
      style={slotVars}
    >
      {showArrivalMark && arrivalCue ? (
        <ArrivalMark label={arrivalCue} />
      ) : slotMark ? (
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
          className="ws-disclosure pointer-events-auto absolute inset-y-0 -inset-x-[3px] flex cursor-pointer items-center justify-center rounded text-muted-foreground hover:text-foreground"
        >
          <DisclosureChevron
            open={disclosure.expanded}
            className="size-3 text-current"
          />
        </RowPressButton>
      ) : null}
    </span>
  );

  const pinBadgeEl = pinned ? (
    <span
      className="pointer-events-none relative inline-flex size-3.5 shrink-0 items-center justify-center text-muted-foreground/70"
      role="img"
      aria-label="Pinned"
    >
      <Icon name="Pin" className="size-3" />
    </span>
  ) : null;

  const hoverActionsEl = hasActions ? (
    <RowActions
      className={cn("ws-row-aside", isMultiline && "ws-row-floating-actions")}
    >
      {showPinAction ? (
        <HoverAction
          compact={compactActions}
          label={thread.isPinned ? "Unpin" : "Pin"}
          pressed={thread.isPinned}
          className={thread.isPinned ? "text-foreground" : undefined}
          onClick={() =>
            preview?.onPin ? preview.onPin() : toggleThreadPin(sdk, thread)
          }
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
          onClick={() =>
            preview?.onArchive
              ? preview.onArchive()
              : void requestArchive(threadRequests, [thread.id])
          }
        >
          <Icon name="Archive" className="size-3" />
        </HoverAction>
      ) : null}
    </RowActions>
  ) : null;

  const detailsEl = (
    // Pointer hit-target overlay forwarding clicks to the row's primary <a> link.
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
    <span
      className={cn(
        "ws-row-aside ws-row-details pointer-events-none relative flex max-w-[45%] shrink-0 items-center gap-1.5 text-[11px] leading-[14px] tabular-nums text-muted-foreground/70 empty:hidden",
        isMultiline && "h-4",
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
      ) : preview ? null : (
        <ThreadRowMetadata thread={thread} />
      )}
    </span>
  );

  const shortcutEl = shortcut ? (
    <span className="ws-row-aside pointer-events-none relative flex shrink-0 items-center text-[11px] tabular-nums text-muted-foreground/70">
      <KeyChip
        inline
        className="rounded font-[family-name:inherit] text-[10px]"
      >
        {shortcut.label}
      </KeyChip>
    </span>
  ) : null;

  const titleEl = (
    <span
      className={cn(
        "ws-text-thread min-w-0 truncate",
        leadingClass,
        thread.isUnread ? "font-medium" : "font-normal",
        bright
          ? "text-foreground"
          : "text-muted-foreground group-hover/row:text-foreground",
      )}
    >
      {preview?.title ?? <ThreadTitle threadId={thread.id} />}
    </span>
  );

  // Short workstream labels (like "pi", "CLI", "Workstreams") stay intact even
  // beside long titles; longer labels shrink smoothly without collapsing.
  const workstreamFitClass =
    workstream && workstream.name.length <= 12 ? "shrink-0" : "min-w-14";

  const inlineContext = !workstream && !isSnoozed && context ? context : null;
  // Right-aligned age (or snoozed wake time). Hover-only timestamps overlay
  // the row's right edge with a fade mask instead of shifting the title or
  // workstream label on hover.
  const trailingTimeContent =
    isSnoozed && context
      ? { text: context, mode: undefined, leading: "leading-[14px]" }
      : timestamp && !hoverTimestamp
        ? {
            text: timestamp.text,
            mode: timestamp.mode,
            leading: "leading-none",
          }
        : null;
  const trailingTimeEl = trailingTimeContent ? (
    <span
      data-timestamp={trailingTimeContent.mode}
      className={cn(
        "ml-auto shrink-0 text-[11px] font-normal tabular-nums text-muted-foreground/70",
        trailingTimeContent.leading,
      )}
    >
      {trailingTimeContent.text}
    </span>
  ) : null;

  const describedBy = (popoverId: string | undefined) =>
    [recap ? `ws-recap-${thread.id}` : null, popoverId]
      .filter(Boolean)
      .join(" ") || undefined;

  return (
    <SidebarThreadPopover
      thread={thread}
      placement={placement}
      depth={depth}
      work={work}
      workstreamName={workstream?.name}
      hasDraft={hasUnsubmittedDraft}
    >
      {(popover) =>
        isMultiline ? (
          // Multi-line row:
          // - Line 1: status mark + title + inline workstream (on overlay rows) +
          //   right-aligned age and jump shortcut.
          // - Line 2: description (1 line truncated, or up to 2 lines in Up Next) +
          //   bottom-right floating hover actions beside the clickable PR badge.
          <div
            className={cn(
              "ws-row group/row relative flex flex-col gap-y-[1px] gap-x-1.5 rounded-md py-1.5 pr-2 text-[13px]",
              active && "ws-row-active",
            )}
            style={rowStyle}
            data-row-location={placement}
            data-multiline=""
            data-has-actions={hasActions ? "" : undefined}
            onPointerEnter={popover.onPointerEnter}
            onPointerMove={popover.onPointerMove}
            onPointerLeave={popover.onPointerLeave}
            onPointerDown={popover.onPointerDown}
            onContextMenu={popover.onContextMenu}
            onWheel={popover.onWheel}
          >
            <a
              {...splitProps}
              href={thread.href}
              data-sidebar-thread-shortcut-target=""
              data-sidebar-thread-id={thread.id}
              aria-current={active ? "page" : undefined}
              aria-keyshortcuts={shortcut?.ariaKeyshortcuts}
              aria-label={accessibleName}
              aria-describedby={describedBy(popover.popoverId)}
              onClick={openThread}
              className="absolute inset-0 rounded-md"
            />
            {recap ? (
              <span id={`ws-recap-${thread.id}`} hidden>
                <MentionText text={recap} />
              </span>
            ) : null}

            <div className="ws-row-title-line pointer-events-none relative flex h-[19px] min-w-0 items-center gap-1.5">
              {statusSlotEl}
              <div className="relative flex min-w-0 flex-1 items-center">
                <span
                  className={cn(
                    "flex min-w-0 flex-1 items-center gap-2",
                    hoverTimestamp && "ws-row-title-hover-mask",
                  )}
                >
                  {titleEl}
                  {workstream ? (
                    <span
                      className={cn(
                        "ws-row-workstream ml-auto flex items-center justify-end",
                        workstreamFitClass,
                      )}
                      style={
                        workstreamColorStyle(workstream.color) as CSSProperties
                      }
                    >
                      <WorkstreamName
                        name={workstream.name}
                        prefixColor={workstream.prefixColor}
                        accent
                        showSeparator
                        className="min-w-0 text-[11px] font-medium leading-tight"
                      />
                    </span>
                  ) : null}
                  {!workstream && !isSnoozed && context ? (
                    <span className="ml-auto block max-w-24 shrink-0 truncate text-[11px] font-normal leading-none tabular-nums text-muted-foreground/70">
                      {context}
                    </span>
                  ) : null}
                  {pinBadgeEl ? (
                    <span
                      className={cn(
                        "flex shrink-0 items-center",
                        !workstream && !(!isSnoozed && context) && "ml-auto",
                      )}
                    >
                      {pinBadgeEl}
                    </span>
                  ) : null}
                </span>
                {hoverTimestamp && timestamp ? (
                  <span
                    data-timestamp="hover"
                    className="ws-row-floating-time pointer-events-none text-[11px] font-normal leading-none tabular-nums text-muted-foreground/70"
                  >
                    {timestamp.text}
                  </span>
                ) : null}
              </div>
              {trailingTimeEl}
              {shortcutEl}
            </div>

            <div className="ws-row-sub-row ws-row-indent pointer-events-none relative flex min-w-0 items-end gap-2">
              <div className="relative flex min-w-0 flex-1 items-end">
                <span
                  className={cn(
                    "ws-row-sub ws-hover-mask min-h-4 min-w-0 flex-1 text-[12px] leading-4",
                    isUpNext ? "ws-upnext-clamp" : "truncate",
                    arrivalCue && isUpNext
                      ? "font-medium text-[color:var(--ws-arrival-text)]"
                      : cn(
                          "font-normal",
                          bright
                            ? "text-muted-foreground/85"
                            : "text-muted-foreground/65",
                        ),
                  )}
                >
                  {subtitle ? <MentionText text={subtitle} /> : null}
                </span>
                {hoverActionsEl}
              </div>
              {detailsEl}
            </div>
          </div>
        ) : (
          // Compact 1-line row: uniform 24px height for root and nested children.
          <div
            className={cn(
              "ws-row group/row relative flex gap-1.5 rounded-md pr-2 text-[13px]",
              heightClass,
              active && "ws-row-active",
            )}
            style={rowStyle}
            data-row-location={placement}
            data-has-actions={hasActions ? "" : undefined}
            onPointerEnter={popover.onPointerEnter}
            onPointerMove={popover.onPointerMove}
            onPointerLeave={popover.onPointerLeave}
            onPointerDown={popover.onPointerDown}
            onContextMenu={popover.onContextMenu}
            onWheel={popover.onWheel}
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
              aria-describedby={describedBy(popover.popoverId)}
              onClick={openThread}
              className="absolute inset-0 rounded-md"
            />
            {recap ? (
              <span id={`ws-recap-${thread.id}`} hidden>
                <MentionText text={recap} />
              </span>
            ) : null}
            {statusSlotEl}
            <span className="pointer-events-none relative flex min-w-0 flex-1 items-center gap-1.5">
              <span className="relative flex min-w-0 flex-1 items-center">
                <span
                  className={cn(
                    "flex min-w-0 flex-1 items-center gap-2",
                    hasCompactOverlay && "ws-row-title-hover-mask",
                  )}
                >
                  {titleEl}
                  {workstream ? (
                    <span
                      className={cn(
                        "ws-row-workstream ml-auto flex items-center justify-end",
                        workstreamFitClass,
                      )}
                      style={
                        workstreamColorStyle(workstream.color) as CSSProperties
                      }
                    >
                      <WorkstreamName
                        name={workstream.name}
                        prefixColor={workstream.prefixColor}
                        accent
                        showSeparator
                        className="min-w-0 text-[11px] font-medium leading-tight"
                      />
                    </span>
                  ) : null}
                  {inlineContext ? (
                    <span className="ml-auto block max-w-24 shrink-0 truncate text-[11px] font-normal leading-none tabular-nums text-muted-foreground/70">
                      {inlineContext}
                    </span>
                  ) : null}
                  {pinBadgeEl ? (
                    <span
                      className={cn(
                        "flex shrink-0 items-center",
                        !workstream && !inlineContext && "ml-auto",
                      )}
                    >
                      {pinBadgeEl}
                    </span>
                  ) : null}
                  {trailingTimeContent ? (
                    <span
                      data-timestamp={trailingTimeContent.mode}
                      className={cn(
                        "ws-row-compact-time shrink-0 text-[11px] font-normal tabular-nums text-muted-foreground/70",
                        !workstream &&
                          !inlineContext &&
                          !pinBadgeEl &&
                          "ml-auto",
                        trailingTimeContent.leading,
                      )}
                    >
                      {trailingTimeContent.text}
                    </span>
                  ) : null}
                </span>
                {hasCompactOverlay ? (
                  <span className="ws-row-compact-overlay pointer-events-none">
                    {hoverTimestamp && timestamp ? (
                      <span
                        data-timestamp="hover"
                        className="text-[11px] font-normal leading-none tabular-nums text-muted-foreground/70"
                      >
                        {timestamp.text}
                      </span>
                    ) : null}
                    {hoverActionsEl}
                  </span>
                ) : null}
              </span>
              {detailsEl}
              {shortcutEl}
            </span>
          </div>
        )
      }
    </SidebarThreadPopover>
  );
}
