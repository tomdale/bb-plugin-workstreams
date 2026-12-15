/**
 * Interactive sidebar preview inside Settings → Workstreams → Sidebar.
 *
 * Integrates section visibility switches (Up Next, Recents + count stepper,
 * Archived, Snoozed) directly into the sidebar's own section headers while
 * keeping thread rows inert (no navigation or thread mutations). Hovering or
 * focusing a Row details control beside the preview spotlights the matching
 * rows, timestamps, or header counts inside the sidebar.
 */
import { useState, type CSSProperties, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import {
  dotMark,
  needYouLabel,
  type SlotMark,
} from "../../domain/presentation.ts";
import { RECENT_LIMIT, type Prefs } from "../../domain/prefs.ts";
import {
  workstreamColorStyle,
  type WorkstreamColor,
} from "../../domain/workstreamColor.ts";
import { CountPill } from "../primitives/CountPill.tsx";
import { FoldChevron } from "../sidebar/Fold.tsx";
import { headerCounts } from "../sidebar/presentation.ts";
import { rowGeometry } from "../sidebar/rowGeometry.ts";
import { LOCATION_TRAITS, type RowLocation } from "../sidebar/rows.ts";
import { StatusMark } from "../sidebar/StatusMark.tsx";
import { FULL_SLOT_PX } from "../sidebar/statusSlot.ts";
import { SIDEBAR_GEOMETRY } from "../sidebar/tokens.ts";
import { WorkstreamName } from "../WorkstreamName.tsx";
import { SettingSwitch, Stepper } from "./ui.tsx";

export type SidebarSpotlight =
  "rows" | "timestamps" | "threadCount" | "needsYouCount" | null;

type PreviewWorkstreamIdentity = {
  readonly id: string;
  readonly name: string;
  readonly color: WorkstreamColor;
};

type PreviewThread = {
  readonly id: string;
  readonly title: string;
  readonly workstream: PreviewWorkstreamIdentity;
  readonly mark: SlotMark | null;
  readonly isUnread?: boolean;
  readonly age: string;
  readonly wakeTime?: string;
  readonly subtitle?: string;
};

type PreviewWorkstreamGroup = PreviewWorkstreamIdentity & {
  readonly threads: readonly PreviewThread[];
  readonly needsYou: number;
};

const BILLING_WS: PreviewWorkstreamIdentity = {
  id: "billing",
  name: "Billing",
  color: { hue: 215, level: 0 },
};

const SEARCH_WS: PreviewWorkstreamIdentity = {
  id: "search",
  name: "Search",
  color: { hue: 155, level: 0 },
};

const ACCOUNT_WS: PreviewWorkstreamIdentity = {
  id: "account",
  name: "Account",
  color: { hue: 35, level: 0 },
};

const DOCS_WS: PreviewWorkstreamIdentity = {
  id: "docs",
  name: "Docs",
  color: { hue: 285, level: 0 },
};

const NEEDS_INPUT_MARK: SlotMark = {
  kind: "needs-input",
  label: "Needs input",
};
const WORKING_MARK: SlotMark = { kind: "working", label: "Working" };
const BLOCKED_MARK: SlotMark = { kind: "blocked", label: "Blocked" };
const COMPLETE_MARK: SlotMark = { kind: "complete", label: "Complete" };

const BILLING_THREADS: readonly PreviewThread[] = [
  {
    id: "webhook-backoff",
    title: "Fix retry backoff",
    workstream: BILLING_WS,
    mark: NEEDS_INPUT_MARK,
    isUnread: true,
    age: "2m",
    subtitle: "Cap retry backoff at 15m?",
  },
  {
    id: "invoice-pdf-worker",
    title: "Invoice PDF worker",
    workstream: BILLING_WS,
    mark: WORKING_MARK,
    age: "14m",
    subtitle: "Moving Chromium jobs to the worker pool",
  },
];

const SEARCH_THREADS: readonly PreviewThread[] = [
  {
    id: "typo-threshold",
    title: "Tune typo tolerance",
    workstream: SEARCH_WS,
    mark: NEEDS_INPUT_MARK,
    isUnread: true,
    age: "6m",
    subtitle: "Pick edit distance 1 or 2 for short queries",
  },
  {
    id: "synonym-backfill",
    title: "Backfill synonym index",
    workstream: SEARCH_WS,
    mark: BLOCKED_MARK,
    age: "28m",
    subtitle: "Waiting on staging snapshot permissions",
  },
  {
    id: "keyboard-result-nav",
    title: "Keyboard result nav",
    workstream: SEARCH_WS,
    mark: COMPLETE_MARK,
    isUnread: true,
    age: "3h",
    subtitle: "Arrow keys and Enter move across hits",
  },
  {
    id: "bench-trigram-latency",
    title: "Bench trigram latency",
    workstream: SEARCH_WS,
    mark: COMPLETE_MARK,
    age: "1d",
    subtitle: "Verified query plans on the staging index",
  },
];

const WORKSTREAMS: readonly PreviewWorkstreamGroup[] = [
  {
    ...BILLING_WS,
    threads: BILLING_THREADS,
    needsYou: 1,
  },
  {
    ...SEARCH_WS,
    threads: SEARCH_THREADS,
    needsYou: 2,
  },
];

const UP_NEXT_THREADS: readonly PreviewThread[] = [BILLING_THREADS[0]!];

/**
 * Pool of 20 recent threads matching `RECENT_LIMIT.max`, ordered by recency,
 * so stepping the Recents count from 1 through 20 changes the visible row
 * count at every step.
 */
const RECENT_THREADS: readonly PreviewThread[] = [
  BILLING_THREADS[0]!,
  SEARCH_THREADS[0]!,
  BILLING_THREADS[1]!,
  SEARCH_THREADS[1]!,
  {
    id: "prorate-seat-changes",
    title: "Seat proration tests",
    workstream: BILLING_WS,
    mark: COMPLETE_MARK,
    age: "1h",
    subtitle: "Added downgrade credit calculation tests",
  },
  SEARCH_THREADS[2]!,
  {
    id: "password-reset-copy",
    title: "Password reset copy",
    workstream: ACCOUNT_WS,
    mark: COMPLETE_MARK,
    age: "5h",
    subtitle: "Shortened the verification email notice",
  },
  SEARCH_THREADS[3]!,
  {
    id: "session-cookie-flags",
    title: "Audit session cookie flags",
    workstream: ACCOUNT_WS,
    mark: COMPLETE_MARK,
    age: "1d",
    subtitle: "Confirmed SameSite=Lax and HttpOnly on auth routes",
  },
  {
    id: "changelog-images",
    title: "Compress release changelog images",
    workstream: DOCS_WS,
    mark: COMPLETE_MARK,
    age: "2d",
    subtitle: "Converted release guide screenshots to WebP",
  },
  {
    id: "csv-usage-export",
    title: "Add CSV export for usage logs",
    workstream: BILLING_WS,
    mark: COMPLETE_MARK,
    age: "2d",
    subtitle: "Streams monthly rows without buffering in memory",
  },
  {
    id: "webhook-signing-header",
    title: "Validate webhook signing header",
    workstream: BILLING_WS,
    mark: COMPLETE_MARK,
    age: "3d",
    subtitle: "Rejects replayed timestamps older than five minutes",
  },
  {
    id: "highlight-query-terms",
    title: "Highlight matched query terms",
    workstream: SEARCH_WS,
    mark: COMPLETE_MARK,
    age: "3d",
    subtitle: "Wraps token spans without raw HTML injection",
  },
  {
    id: "rate-limit-docs",
    title: "Update API rate limit docs",
    workstream: DOCS_WS,
    mark: COMPLETE_MARK,
    age: "4d",
    subtitle: "Documented burst windows and Retry-After headers",
  },
  {
    id: "cold-start-imports",
    title: "Trim cold start imports",
    workstream: ACCOUNT_WS,
    mark: COMPLETE_MARK,
    age: "4d",
    subtitle: "Lazy-loaded OAuth metadata parser on first login",
  },
  {
    id: "saved-filter-empty-state",
    title: "Add empty state to saved filters",
    workstream: SEARCH_WS,
    mark: COMPLETE_MARK,
    age: "5d",
    subtitle: "Shows a clear prompt when no filters are saved",
  },
  {
    id: "smtp-timeout-retries",
    title: "Retry transient SMTP timeouts",
    workstream: ACCOUNT_WS,
    mark: COMPLETE_MARK,
    age: "5d",
    subtitle: "Added jittered retries for temporary relay errors",
  },
  {
    id: "tax-id-validation",
    title: "Split tax ID validation helpers",
    workstream: BILLING_WS,
    mark: COMPLETE_MARK,
    age: "6d",
    subtitle: "Separated EU VAT format checks from US EIN rules",
  },
  {
    id: "seed-script-docs",
    title: "Document database seed script",
    workstream: DOCS_WS,
    mark: COMPLETE_MARK,
    age: "6d",
    subtitle: "Added steps for resetting the development database",
  },
  {
    id: "cache-date-formatters",
    title: "Cache locale date formatters",
    workstream: DOCS_WS,
    mark: COMPLETE_MARK,
    age: "1w",
    subtitle: "Reuses Intl.DateTimeFormat instances per locale",
  },
];

const ARCHIVED_THREADS: readonly PreviewThread[] = [
  {
    id: "q3-billing-migration",
    title: "Ship Q3 billing migration",
    workstream: BILLING_WS,
    mark: null,
    age: "2w",
  },
  {
    id: "retire-v1-search",
    title: "Retire legacy v1 search endpoint",
    workstream: SEARCH_WS,
    mark: null,
    age: "3w",
  },
];

const SNOOZED_THREADS: readonly PreviewThread[] = [
  {
    id: "domain-transfer-followup",
    title: "Follow up on domain transfer",
    workstream: ACCOUNT_WS,
    mark: COMPLETE_MARK,
    age: "1d",
    wakeTime: "Tomorrow",
    subtitle: "Check registrar approval after DNS propagation",
  },
  {
    id: "backup-drill-review",
    title: "Review quarterly backup drill",
    workstream: DOCS_WS,
    mark: COMPLETE_MARK,
    age: "2d",
    wakeTime: "Mon 9am",
    subtitle: "Verify restore timing on the staging replica",
  },
];

function PreviewSectionHeading({
  title,
  open,
  enabled = true,
  count,
  onToggleFold,
  controls,
}: {
  title: string;
  open: boolean;
  /** When false, the section is toggled off in settings and renders as a dimmed header slot. */
  enabled?: boolean;
  count?: number;
  onToggleFold: () => void;
  /** Integrated section controls (stepper and/or visibility switch) at the trailing edge. */
  controls?: ReactNode;
}) {
  const { sectionHeading } = SIDEBAR_GEOMETRY;
  return (
    <div
      className="flex min-h-6 items-center gap-2 pr-1"
      style={{
        marginTop: 4,
        marginBottom: enabled && open ? 4 : 2,
        paddingLeft: sectionHeading.leftInset,
      }}
    >
      {enabled ? (
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggleFold}
          className="ws-text-section flex min-w-0 flex-1 cursor-pointer items-center gap-1 rounded-sm text-left text-muted-foreground hover:text-foreground focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <span className="truncate">{title}</span>
          <FoldChevron open={open} />
          {!open && count !== undefined ? (
            <span className="ml-auto pr-1 font-normal tabular-nums text-muted-foreground/80">
              {count}
            </span>
          ) : null}
        </button>
      ) : (
        <span className="ws-text-section min-w-0 flex-1 truncate text-muted-foreground/45">
          {title}
        </span>
      )}
      {controls ? (
        <div className="flex shrink-0 items-center gap-2">{controls}</div>
      ) : null}
    </div>
  );
}

function PreviewRow({
  item,
  placement,
  rows,
  timestamps,
  slotWidth,
  previewHover = false,
}: {
  item: PreviewThread;
  placement: RowLocation;
  rows: Prefs["sidebar"]["rows"];
  timestamps: Prefs["sidebar"]["timestamps"];
  slotWidth: number;
  /** Highlights this row when the pointer is outside the preview in `hover` mode. */
  previewHover?: boolean;
}) {
  const traits = LOCATION_TRAITS[placement];
  const isUpNext = placement === "up-next";
  const isSnoozed = placement === "snoozed";
  const isOverlay = placement === "up-next" || placement === "recent";
  const affectedByDensity = traits.subtitle === "full";
  const showSubtitle =
    traits.subtitle === "always" ||
    (traits.subtitle === "full" && rows === "full");
  const subtitle = showSubtitle ? (item.subtitle ?? null) : null;
  const isMultiline = Boolean(showSubtitle);
  const bright = Boolean(item.isUnread || traits.attention);
  const inlineDot = Boolean(
    item.isUnread && item.mark && !dotMark(item.mark.kind),
  );

  const { paddingLeft, heightClass, leadingClass } = rowGeometry({
    depth: 0,
    slotWidth,
    inGroup: traits.inGroup,
    hasSubtitle: Boolean(subtitle),
    multiline: isMultiline,
  });

  const slotVars: CSSProperties = {
    "--ws-slot-width": `${slotWidth}px`,
    "--ws-slot-margin": slotWidth === 0 ? "2px" : "0px",
    "--ws-slot-opacity": slotWidth === 0 ? "0" : "1",
  } as CSSProperties;

  const hoverTimestamp = !isSnoozed && timestamps === "hover";
  const showTimestamp = !isSnoozed && timestamps === "show";
  const rowStyle: CSSProperties = {
    paddingLeft,
    ...slotVars,
    ...(hoverTimestamp
      ? ({
          "--ws-overlay-mask": "46px",
          "--ws-overlay-mask-mid": "32px",
          "--ws-overlay-mask-edge": "20px",
        } as CSSProperties)
      : undefined),
  };

  const statusSlotEl = (
    <span
      className="ws-status-slot"
      data-collapsed={slotWidth === 0 ? true : undefined}
      style={slotVars}
    >
      {item.mark ? (
        <StatusMark mark={item.mark} isUnread={item.isUnread} />
      ) : null}
    </span>
  );

  const titleEl = (
    <span
      className={cn(
        "ws-text-thread min-w-0 truncate",
        leadingClass,
        item.isUnread ? "font-semibold" : "font-normal",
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
        {item.title}
      </span>
    </span>
  );

  const workstreamEl = isOverlay ? (
    <span
      className="ws-row-workstream ml-auto flex shrink-0 items-center justify-end"
      style={workstreamColorStyle(item.workstream.color) as CSSProperties}
    >
      <WorkstreamName
        name={item.workstream.name}
        accent
        showSeparator
        className="min-w-0 text-[11px] font-medium leading-tight"
      />
    </span>
  ) : null;

  const trailingTimeContent =
    isSnoozed && item.wakeTime
      ? { text: item.wakeTime, mode: undefined, leading: "leading-[14px]" }
      : showTimestamp
        ? { text: item.age, mode: "show" as const, leading: "leading-none" }
        : null;

  if (isMultiline) {
    return (
      <div
        className="ws-row group/row relative flex cursor-default flex-col gap-y-0.5 gap-x-1.5 rounded-md py-1.5 pr-2 text-[13px]"
        style={rowStyle}
        data-row-location={placement}
        data-density-row={affectedByDensity ? "" : undefined}
        data-multiline=""
        data-preview-hover={previewHover ? "" : undefined}
      >
        <div className="ws-row-title-line relative flex h-[19px] min-w-0 items-center gap-1.5">
          {statusSlotEl}
          <div className="relative flex min-w-0 flex-1 items-center">
            <span
              className={cn(
                "flex min-w-0 flex-1 items-center gap-2",
                hoverTimestamp && "ws-row-title-hover-mask",
              )}
            >
              {titleEl}
              {workstreamEl}
            </span>
            {hoverTimestamp ? (
              <span
                data-timestamp="hover"
                className="ws-row-floating-time pointer-events-none text-[11px] font-normal leading-none tabular-nums text-muted-foreground/70"
              >
                {item.age}
              </span>
            ) : null}
          </div>
          {trailingTimeContent ? (
            <span
              data-timestamp={trailingTimeContent.mode}
              className={cn(
                "ml-auto shrink-0 text-[11px] font-normal tabular-nums text-muted-foreground/70",
                trailingTimeContent.leading,
              )}
            >
              {trailingTimeContent.text}
            </span>
          ) : null}
        </div>
        <div className="ws-row-sub-row ws-row-indent relative flex min-w-0 items-end gap-2">
          <span
            className={cn(
              "ws-row-sub min-h-4 min-w-0 flex-1 text-[12px] font-normal leading-4",
              isUpNext ? "ws-upnext-clamp" : "truncate",
              bright ? "text-muted-foreground/85" : "text-muted-foreground/65",
            )}
          >
            {subtitle}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "ws-row group/row relative flex cursor-default gap-1.5 rounded-md pr-2 text-[13px]",
        heightClass,
      )}
      style={rowStyle}
      data-row-location={placement}
      data-density-row={affectedByDensity ? "" : undefined}
      data-preview-hover={previewHover ? "" : undefined}
    >
      {statusSlotEl}
      <span className="relative flex min-w-0 flex-1 items-center gap-1.5">
        <div className="relative flex min-w-0 flex-1 items-center">
          <span
            className={cn(
              "flex min-w-0 flex-1 items-center gap-2",
              hoverTimestamp && "ws-row-title-hover-mask",
            )}
          >
            {titleEl}
            {workstreamEl}
            {trailingTimeContent ? (
              <span
                data-timestamp={trailingTimeContent.mode}
                className={cn(
                  "ws-row-compact-time shrink-0 text-[11px] font-normal tabular-nums text-muted-foreground/70",
                  !workstreamEl && "ml-auto",
                  trailingTimeContent.leading,
                )}
              >
                {trailingTimeContent.text}
              </span>
            ) : null}
          </span>
          {hoverTimestamp ? (
            <span className="ws-row-compact-overlay pointer-events-none">
              <span
                data-timestamp="hover"
                className="text-[11px] font-normal leading-none tabular-nums text-muted-foreground/70"
              >
                {item.age}
              </span>
            </span>
          ) : null}
        </div>
      </span>
    </div>
  );
}

/**
 * Interactive preview of the Workstreams sidebar. Each optional section
 * (`Up Next`, `Recents`, `Archived`, `Snoozed`) carries its live settings
 * switch right in its header so turning a section off collapses it into a
 * quiet ghosted slot in place. Thread rows stay inert, while section and
 * workstream headers fold locally.
 */
export function SidebarPreview({
  sidebar,
  onChange,
  spotlight = null,
}: {
  sidebar: Prefs["sidebar"];
  onChange: (patch: Partial<Prefs["sidebar"]>) => void;
  spotlight?: SidebarSpotlight;
}) {
  const [recentOpen, setRecentOpen] = useState(true);
  const [workstreamsOpen, setWorkstreamsOpen] = useState(true);
  const [openWorkstreams, setOpenWorkstreams] = useState<
    Record<string, boolean>
  >({
    billing: true,
    search: false,
  });
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [snoozedOpen, setSnoozedOpen] = useState(false);

  const visibleRecent = RECENT_THREADS.slice(0, sidebar.recentLimit);
  const toggleWorkstream = (id: string) => {
    setOpenWorkstreams((current) => ({ ...current, [id]: !current[id] }));
  };

  // Pick one visible non-snoozed row to show the hover state while the pointer
  // is outside the preview in `Timestamp: On hover` mode.
  const hoverTargetKey: string | null =
    sidebar.timestamps !== "hover"
      ? null
      : workstreamsOpen && openWorkstreams.billing
        ? `group:${BILLING_THREADS[0]!.id}`
        : sidebar.showUpNext
          ? `up-next:${UP_NEXT_THREADS[0]!.id}`
          : sidebar.showRecent && recentOpen && visibleRecent.length > 0
            ? `recent:${visibleRecent[0]!.id}`
            : workstreamsOpen && openWorkstreams.search
              ? `group:${SEARCH_THREADS[0]!.id}`
              : sidebar.showArchived && archivedOpen
                ? `archived:${ARCHIVED_THREADS[0]!.id}`
                : null;

  return (
    <div
      data-sidebar-preview=""
      data-spotlight={spotlight ?? undefined}
      data-timestamps={sidebar.timestamps}
      data-thread-count={sidebar.threadCount}
      data-needs-you-count={sidebar.needsYouCount}
      className="ws-sidebar-preview max-h-176 overflow-y-auto overscroll-contain rounded-lg border border-border bg-sidebar px-2 pt-2 pb-2.5 text-sidebar-foreground select-none"
      style={
        {
          "--ws-group-slot-width": `${FULL_SLOT_PX}px`,
          "--ws-group-slot-margin": "0px",
          "--ws-group-slot-opacity": "1",
        } as CSSProperties
      }
    >
      {/* Up Next: amber band when on, quiet header row when off. */}
      <div
        data-preview-section="up-next"
        data-enabled={sidebar.showUpNext ? "true" : "false"}
        className={cn(
          sidebar.showUpNext
            ? "ws-needs flex flex-col px-1 pt-1.5 pb-1" // slop-ok: 2 the Up Next band, an established product surface
            : "flex min-h-6 items-center justify-between gap-2 py-1 pr-1 pl-2.5",
        )}
      >
        {sidebar.showUpNext ? (
          <>
            <div className="flex items-center justify-between gap-2 py-0.5 pr-1 pl-1.5">
              <span className="ws-band-heading ws-needs-heading text-[12px] font-semibold">
                Up Next
              </span>
              <SettingSwitch
                size="sm"
                label="Up Next"
                checked={sidebar.showUpNext}
                onChange={(showUpNext) => onChange({ showUpNext })}
              />
            </div>
            <ul className="mt-0.5">
              {UP_NEXT_THREADS.map((item) => (
                <li key={item.id} className="list-none">
                  <PreviewRow
                    item={item}
                    placement="up-next"
                    rows={sidebar.rows}
                    timestamps={sidebar.timestamps}
                    slotWidth={FULL_SLOT_PX}
                    previewHover={hoverTargetKey === `up-next:${item.id}`}
                  />
                </li>
              ))}
            </ul>
          </>
        ) : (
          <>
            <span className="text-[12px] font-medium text-muted-foreground/55">
              Up Next
            </span>
            <SettingSwitch
              size="sm"
              label="Up Next"
              checked={sidebar.showUpNext}
              onChange={(showUpNext) => onChange({ showUpNext })}
            />
          </>
        )}
      </div>

      {/* Recents: integrated stepper + switch right in the section header. */}
      <div
        data-preview-section="recent"
        data-enabled={sidebar.showRecent ? "true" : "false"}
        className="mt-2.5"
      >
        <PreviewSectionHeading
          title="Recents"
          open={recentOpen}
          enabled={sidebar.showRecent}
          count={visibleRecent.length}
          onToggleFold={() => setRecentOpen((open) => !open)}
          controls={
            <>
              {sidebar.showRecent ? (
                <Stepper
                  size="xs"
                  label="recent threads shown"
                  value={sidebar.recentLimit}
                  min={RECENT_LIMIT.min}
                  max={RECENT_LIMIT.max}
                  onChange={(recentLimit) => onChange({ recentLimit })}
                />
              ) : null}
              <SettingSwitch
                size="sm"
                label="Recents"
                checked={sidebar.showRecent}
                onChange={(showRecent) => onChange({ showRecent })}
              />
            </>
          }
        />
        {sidebar.showRecent && recentOpen ? (
          <ul>
            {visibleRecent.map((item) => (
              <li key={item.id} className="list-none">
                <PreviewRow
                  item={item}
                  placement="recent"
                  rows={sidebar.rows}
                  timestamps={sidebar.timestamps}
                  slotWidth={FULL_SLOT_PX}
                  previewHover={hoverTargetKey === `recent:${item.id}`}
                />
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      {/* Workstreams: always shown; one expanded + one collapsed to demonstrate counts. */}
      <div data-preview-section="workstreams" className="mt-2.5">
        <PreviewSectionHeading
          title="Workstreams"
          open={workstreamsOpen}
          onToggleFold={() => setWorkstreamsOpen((open) => !open)}
        />
        {workstreamsOpen ? (
          <div className="flex flex-col">
            {WORKSTREAMS.map((group, index) => {
              const open = Boolean(openWorkstreams[group.id]);
              const collapsed = !open;
              const previous = index > 0 ? WORKSTREAMS[index - 1]! : null;
              const previousOpen = previous
                ? Boolean(openWorkstreams[previous.id])
                : false;
              const counts = headerCounts(
                { total: group.threads.length, needsYou: group.needsYou },
                collapsed,
                sidebar,
              );
              return (
                <div
                  key={group.id}
                  data-preview-workstream={group.id}
                  data-collapsed={collapsed ? "" : undefined}
                  style={
                    {
                      marginTop:
                        index > 0 && previousOpen
                          ? SIDEBAR_GEOMETRY.gaps.item
                          : 0,
                      ...workstreamColorStyle(group.color),
                    } as CSSProperties
                  }
                >
                  <button
                    type="button"
                    data-preview-ws-header=""
                    aria-expanded={open}
                    aria-label={`${open ? "Collapse" : "Expand"} ${group.name}`}
                    onClick={() => toggleWorkstream(group.id)}
                    className="ws-row group/row relative flex w-full cursor-pointer items-center gap-1.5 rounded-md pr-2 text-left focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    style={{
                      height: SIDEBAR_GEOMETRY.workstreamHeader.height,
                      paddingLeft: SIDEBAR_GEOMETRY.workstreamHeader.indent,
                    }}
                  >
                    <span className="relative flex min-w-0 flex-1 items-center gap-1">
                      <WorkstreamName
                        name={group.name}
                        accent
                        className="ws-text-workstream"
                      />
                      <span
                        aria-hidden="true"
                        className="inline-flex size-4 shrink-0 items-center justify-center text-muted-foreground group-hover/row:text-foreground"
                      >
                        <FoldChevron open={open} />
                      </span>
                    </span>
                    <span className="relative flex shrink-0 items-center gap-1 empty:hidden">
                      {counts.needsYou ? (
                        <CountPill // slop-ok: 2 the product's need-you count pill, an established header pattern
                          data-preview-needs-you=""
                          aria-label={needYouLabel(group.needsYou)}
                        >
                          {group.needsYou}
                        </CountPill>
                      ) : null}
                      {counts.total ? (
                        <span
                          data-preview-total=""
                          className="text-[11px] tabular-nums text-muted-foreground"
                        >
                          {group.threads.length}
                        </span>
                      ) : null}
                    </span>
                  </button>
                  {open ? (
                    <ul>
                      {group.threads.map((item) => (
                        <li key={item.id} className="list-none">
                          <PreviewRow
                            item={item}
                            placement="group"
                            rows={sidebar.rows}
                            timestamps={sidebar.timestamps}
                            slotWidth={FULL_SLOT_PX}
                            previewHover={hoverTargetKey === `group:${item.id}`}
                          />
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}
      </div>

      {/* Archived: toggleable in place, locally expandable when on. */}
      <div
        data-preview-section="archived"
        data-enabled={sidebar.showArchived ? "true" : "false"}
        className="mt-2.5"
      >
        <PreviewSectionHeading
          title="Archived"
          open={archivedOpen}
          enabled={sidebar.showArchived}
          count={ARCHIVED_THREADS.length}
          onToggleFold={() => setArchivedOpen((open) => !open)}
          controls={
            <SettingSwitch
              size="sm"
              label="Archived"
              checked={sidebar.showArchived}
              onChange={(showArchived) => onChange({ showArchived })}
            />
          }
        />
        {sidebar.showArchived && archivedOpen ? (
          <ul>
            {ARCHIVED_THREADS.map((item) => (
              <li key={item.id} className="list-none">
                <PreviewRow
                  item={item}
                  placement="archived"
                  rows={sidebar.rows}
                  timestamps={sidebar.timestamps}
                  slotWidth={0}
                  previewHover={hoverTargetKey === `archived:${item.id}`}
                />
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      {/* Snoozed: toggleable in place, locally expandable when on. */}
      <div
        data-preview-section="snoozed"
        data-enabled={sidebar.showSnoozed ? "true" : "false"}
        className="mt-1"
      >
        <PreviewSectionHeading
          title="Snoozed"
          open={snoozedOpen}
          enabled={sidebar.showSnoozed}
          count={SNOOZED_THREADS.length}
          onToggleFold={() => setSnoozedOpen((open) => !open)}
          controls={
            <SettingSwitch
              size="sm"
              label="Snoozed"
              checked={sidebar.showSnoozed}
              onChange={(showSnoozed) => onChange({ showSnoozed })}
            />
          }
        />
        {sidebar.showSnoozed && snoozedOpen ? (
          <ul>
            {SNOOZED_THREADS.map((item) => (
              <li key={item.id} className="list-none">
                <PreviewRow
                  item={item}
                  placement="snoozed"
                  rows={sidebar.rows}
                  timestamps={sidebar.timestamps}
                  slotWidth={FULL_SLOT_PX}
                />
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}
