/**
 * Live, inert preview of the Workstreams sidebar inside
 * Settings → Workstreams → Sidebar.
 *
 * Draws pure BB sidebar UI — zero embedded settings switches, steppers, or
 * navigation links. Section headings, workstream folders, and Show more / Show
 * less controls fold locally inside the preview, and editing a section on the
 * left calmly unfolds and scrolls that section into view inside the preview
 * container.
 */
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { cn } from "@/lib/utils";
import { needYouLabel, type SlotMark } from "../../domain/presentation.ts";
import { paginateWindow } from "../../domain/upNext.ts";
import type { Prefs } from "../../domain/prefs.ts";
import {
  workstreamColorStyle,
  type WorkstreamColor,
} from "../../domain/workstreamColor.ts";
import { CountPill, PaginationControls } from "../primitives/index.ts";
import { FoldChevron, SpringCollapse } from "../sidebar/Fold.tsx";
import { headerCounts } from "../sidebar/presentation.ts";
import { rowGeometry } from "../sidebar/rowGeometry.ts";
import { LOCATION_TRAITS, type RowLocation } from "../sidebar/rows.ts";
import { StatusMark } from "../sidebar/StatusMark.tsx";
import { FULL_SLOT_PX, categoryHeadingInset } from "../sidebar/statusSlot.ts";
import { SIDEBAR_GEOMETRY } from "../sidebar/tokens.ts";
import { WorkstreamName } from "../WorkstreamName.tsx";

export type PreviewSectionId = "up-next" | "recent" | "archived" | "snoozed";

export type PreviewSectionEdit = {
  readonly section: PreviewSectionId;
  readonly seq: number;
};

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
  readonly categories?: readonly {
    readonly name: string;
    readonly threads: readonly PreviewThread[];
  }[];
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
    categories: [
      { name: "Indexing", threads: SEARCH_THREADS.slice(0, 2) },
      { name: "Results", threads: SEARCH_THREADS.slice(2) },
    ],
    needsYou: 2,
  },
];

/**
 * Pool of 10 threads matching `UP_NEXT_SHOWN.max`, so stepping Up Next from
 * 1 through 10 changes the visible row count and Show more footer cleanly.
 */
const UP_NEXT_THREADS: readonly PreviewThread[] = [
  BILLING_THREADS[0]!,
  SEARCH_THREADS[0]!,
  SEARCH_THREADS[1]!,
  SEARCH_THREADS[2]!,
  {
    id: "up-next-webhook-schema",
    title: "Approve webhook schema",
    workstream: BILLING_WS,
    mark: NEEDS_INPUT_MARK,
    isUnread: true,
    age: "19m",
    subtitle: "Confirm v2 invoice.paid payload fields",
  },
  {
    id: "up-next-oauth-callback",
    title: "Review OAuth callback host",
    workstream: ACCOUNT_WS,
    mark: BLOCKED_MARK,
    age: "42m",
    subtitle: "Needs redirect URI allowlist update",
  },
  {
    id: "up-next-docs-migration",
    title: "Sign off migration guide",
    workstream: DOCS_WS,
    mark: COMPLETE_MARK,
    isUnread: true,
    age: "1h",
    subtitle: "Draft ready for final review",
  },
  {
    id: "up-next-seat-overage",
    title: "Check seat overage cap",
    workstream: BILLING_WS,
    mark: COMPLETE_MARK,
    age: "2h",
    subtitle: "Proration tests green on staging",
  },
  {
    id: "up-next-german-stopwords",
    title: "German stopword list",
    workstream: SEARCH_WS,
    mark: COMPLETE_MARK,
    age: "4h",
    subtitle: "Updated compound-noun stopword list",
  },
  {
    id: "up-next-mfa-recovery",
    title: "MFA recovery codes copy",
    workstream: ACCOUNT_WS,
    mark: COMPLETE_MARK,
    age: "6h",
    subtitle: "Tightened printable backup code phrasing",
  },
];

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
  {
    id: "rotate-webhook-signing",
    title: "Rotate webhook signing key",
    workstream: BILLING_WS,
    mark: null,
    age: "3w",
  },
  {
    id: "deprecate-xml-feeds",
    title: "Remove XML invoice export",
    workstream: BILLING_WS,
    mark: null,
    age: "4w",
  },
  {
    id: "sso-cert-renewal",
    title: "Renew SAML signing certificate",
    workstream: ACCOUNT_WS,
    mark: null,
    age: "1mo",
  },
  {
    id: "reindex-help-articles",
    title: "Reindex help center articles",
    workstream: DOCS_WS,
    mark: null,
    age: "1mo",
  },
  {
    id: "drop-legacy-throttle",
    title: "Drop legacy Redis throttle",
    workstream: SEARCH_WS,
    mark: null,
    age: "1mo",
  },
  {
    id: "audit-role-grants",
    title: "Audit workspace role grants",
    workstream: ACCOUNT_WS,
    mark: null,
    age: "2mo",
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
  {
    id: "eu-vat-rate-update",
    title: "Apply updated EU VAT rates",
    workstream: BILLING_WS,
    mark: COMPLETE_MARK,
    age: "3d",
    wakeTime: "Thu 10am",
    subtitle: "Scheduled ahead of next billing cycle",
  },
  {
    id: "search-shard-rebalance",
    title: "Rebalance search shards",
    workstream: SEARCH_WS,
    mark: COMPLETE_MARK,
    age: "4d",
    wakeTime: "Fri 2pm",
    subtitle: "Run during low-traffic maintenance window",
  },
  {
    id: "sdk-release-notes",
    title: "Publish SDK release notes",
    workstream: DOCS_WS,
    mark: COMPLETE_MARK,
    age: "5d",
    wakeTime: "Next week",
    subtitle: "Wait for final package publish confirmation",
  },
  {
    id: "annual-renewal-check",
    title: "Confirm enterprise renewal terms",
    workstream: BILLING_WS,
    mark: COMPLETE_MARK,
    age: "6d",
    wakeTime: "Next week",
    subtitle: "Waiting on signed order form",
  },
  {
    id: "scim-group-cleanup",
    title: "Clean up stale SCIM groups",
    workstream: ACCOUNT_WS,
    mark: COMPLETE_MARK,
    age: "1w",
    wakeTime: "In 2w",
    subtitle: "Re-check after directory sync completes",
  },
];

function PreviewSectionHeading({
  title,
  open,
  count,
  onToggleFold,
}: {
  title: string;
  open: boolean;
  count?: number;
  onToggleFold: () => void;
}) {
  const { sectionHeading } = SIDEBAR_GEOMETRY;
  return (
    <div
      className="flex min-h-6 items-center gap-2 pr-1"
      style={{
        marginTop: 4,
        marginBottom: open ? 4 : 2,
        paddingLeft: sectionHeading.leftInset,
      }}
    >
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

  const { paddingLeft, heightClass, leadingClass } = rowGeometry({
    depth: 0,
    slotWidth,
    inGroup: traits.inGroup,
    boxed: traits.boxed,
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
        item.isUnread ? "font-medium" : "font-normal",
        bright
          ? "text-foreground"
          : "text-muted-foreground group-hover/row:text-foreground",
      )}
    >
      {item.title}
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
        <span className="relative flex min-w-0 flex-1 items-center">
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
        </span>
      </span>
    </div>
  );
}

/**
 * Pure preview of the Workstreams sidebar. Shows only real sidebar bands,
 * rows, folding headers, and Show more / Show less controls.
 */
export function SidebarPreview({
  sidebar,
  upNextShown,
  editedSection = null,
}: {
  sidebar: Prefs["sidebar"];
  upNextShown: number;
  editedSection?: PreviewSectionEdit | null;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [hasMoreBelow, setHasMoreBelow] = useState(true);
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

  const [upNextExpanded, setUpNextExpanded] = useState(false);
  const [recentPages, setRecentPages] = useState(1);
  const [archivedPages, setArchivedPages] = useState(1);
  const [snoozedPages, setSnoozedPages] = useState(1);

  const syncScrollFade = () => {
    const node = scrollRef.current;
    if (!node) return;
    setHasMoreBelow(node.scrollTop + node.clientHeight < node.scrollHeight - 2);
  };

  useEffect(() => {
    const frame = requestAnimationFrame(syncScrollFade);
    return () => cancelAnimationFrame(frame);
  }, [
    sidebar.showUpNext,
    sidebar.showRecent,
    sidebar.showArchived,
    sidebar.showSnoozed,
    sidebar.rows,
    sidebar.recentLimit,
    sidebar.archivedLimit,
    sidebar.snoozedLimit,
    upNextShown,
    upNextExpanded,
    recentOpen,
    workstreamsOpen,
    archivedOpen,
    snoozedOpen,
    openWorkstreams,
    recentPages,
    archivedPages,
    snoozedPages,
  ]);

  const [lastUpNextShown, setLastUpNextShown] = useState(upNextShown);
  if (lastUpNextShown !== upNextShown) {
    setLastUpNextShown(upNextShown);
    if (upNextExpanded) setUpNextExpanded(false);
  }
  const [lastRecentLimit, setLastRecentLimit] = useState(sidebar.recentLimit);
  if (lastRecentLimit !== sidebar.recentLimit) {
    setLastRecentLimit(sidebar.recentLimit);
    if (recentPages !== 1) setRecentPages(1);
  }
  const [lastArchivedLimit, setLastArchivedLimit] = useState(
    sidebar.archivedLimit,
  );
  if (lastArchivedLimit !== sidebar.archivedLimit) {
    setLastArchivedLimit(sidebar.archivedLimit);
    if (archivedPages !== 1) setArchivedPages(1);
  }
  const [lastSnoozedLimit, setLastSnoozedLimit] = useState(
    sidebar.snoozedLimit,
  );
  if (lastSnoozedLimit !== sidebar.snoozedLimit) {
    setLastSnoozedLimit(sidebar.snoozedLimit);
    if (snoozedPages !== 1) setSnoozedPages(1);
  }

  const [lastEditedSeq, setLastEditedSeq] = useState<number | null>(null);
  if (editedSection && editedSection.seq !== lastEditedSeq) {
    setLastEditedSeq(editedSection.seq);
    if (editedSection.section === "recent" && sidebar.showRecent && !recentOpen)
      setRecentOpen(true);
    if (
      editedSection.section === "archived" &&
      sidebar.showArchived &&
      !archivedOpen
    )
      setArchivedOpen(true);
    if (
      editedSection.section === "snoozed" &&
      sidebar.showSnoozed &&
      !snoozedOpen
    )
      setSnoozedOpen(true);
  }

  // Calmly scroll an edited section into view inside the preview scroller only
  // when the user actually edits that section.
  useEffect(() => {
    if (!editedSection) return;
    const { section } = editedSection;

    const frame = requestAnimationFrame(() => {
      const scroller = scrollRef.current;
      if (!scroller || typeof scroller.scrollTo !== "function") return;
      const target = scroller.querySelector<HTMLElement>(
        `[data-preview-section="${section}"]`,
      );
      if (!target) return;
      const scrollerRect = scroller.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      const topOffset = targetRect.top - scrollerRect.top + scroller.scrollTop;
      const bottomOffset =
        targetRect.bottom - scrollerRect.top + scroller.scrollTop;
      if (
        topOffset < scroller.scrollTop ||
        bottomOffset > scroller.scrollTop + scroller.clientHeight
      ) {
        const reduced =
          typeof window !== "undefined" &&
          typeof window.matchMedia === "function" &&
          window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        scroller.scrollTo({
          top: Math.max(0, topOffset - 8),
          behavior: reduced ? "auto" : "smooth",
        });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [editedSection]);

  const upNextVisible = upNextExpanded
    ? UP_NEXT_THREADS
    : UP_NEXT_THREADS.slice(0, upNextShown);
  const upNextRemaining = UP_NEXT_THREADS.length - upNextVisible.length;
  const recentWindow = paginateWindow(
    RECENT_THREADS,
    sidebar.recentLimit,
    recentPages,
  );
  const archivedWindow = paginateWindow(
    ARCHIVED_THREADS,
    sidebar.archivedLimit,
    archivedPages,
  );
  const snoozedWindow = paginateWindow(
    SNOOZED_THREADS,
    sidebar.snoozedLimit,
    snoozedPages,
  );

  const toggleWorkstream = (id: string) => {
    setOpenWorkstreams((current) => ({ ...current, [id]: !current[id] }));
  };

  // Pick one visible non-snoozed row to illustrate hover timestamps while the
  // pointer is outside the preview in `Timestamp: On hover` mode.
  const hoverTargetKey: string | null =
    sidebar.timestamps !== "hover"
      ? null
      : workstreamsOpen && openWorkstreams.billing
        ? `group:${BILLING_THREADS[0]!.id}`
        : sidebar.showUpNext && upNextVisible.length > 0
          ? `up-next:${upNextVisible[0]!.id}`
          : sidebar.showRecent && recentOpen && recentWindow.rows.length > 0
            ? `recent:${recentWindow.rows[0]!.id}`
            : workstreamsOpen && openWorkstreams.search
              ? `group:${SEARCH_THREADS[0]!.id}`
              : sidebar.showArchived && archivedOpen
                ? `archived:${archivedWindow.rows[0]!.id}`
                : null;

  return (
    <div className="ws-sidebar-preview-shell relative overflow-hidden rounded-lg border border-border bg-sidebar">
      <div
        ref={scrollRef}
        onScroll={syncScrollFade}
        data-sidebar-preview=""
        data-timestamps={sidebar.timestamps}
        data-thread-count={sidebar.threadCount}
        data-needs-you-count={sidebar.needsYouCount}
        data-hide-category-hairlines={
          sidebar.showCategoryHairlines ? undefined : ""
        }
        className="ws-sidebar-preview max-h-112 overflow-y-auto overscroll-contain px-2 pt-2 pb-3 text-sidebar-foreground select-none"
        style={
          {
            "--ws-group-slot-width": `${FULL_SLOT_PX}px`,
            "--ws-group-slot-margin": "0px",
            "--ws-group-slot-opacity": "1",
            "--ws-group-slot-title-inset": `${categoryHeadingInset(FULL_SLOT_PX)}px`,
          } as CSSProperties
        }
      >
        {sidebar.showUpNext ? (
          <div
            data-preview-section="up-next"
            className="ws-needs mb-2.5 flex flex-col px-1 pt-1.5 pb-1" // slop-ok: 2 the Up Next band, an established product surface
          >
            <div className="flex items-center justify-between gap-2 py-0.5 pr-1 pl-1.5">
              <span className="ws-band-heading ws-needs-heading text-[12px] font-semibold">
                Up Next
              </span>
            </div>
            <ul className="mt-0.5">
              {upNextVisible.map((item) => (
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
            <PaginationControls
              className="mt-0.5"
              nextCount={upNextRemaining}
              expanded={upNextExpanded}
              onMore={() => setUpNextExpanded(true)}
              onLess={() => setUpNextExpanded(false)}
              toneClass="ws-needs-input-text"
              paddingLeft={SIDEBAR_GEOMETRY.sectionHeading.leftInset + 8}
            />
          </div>
        ) : null}

        {sidebar.showRecent ? (
          <div data-preview-section="recent" className="mb-2.5">
            <PreviewSectionHeading
              title="Recents"
              open={recentOpen}
              count={recentWindow.rows.length}
              onToggleFold={() => setRecentOpen((open) => !open)}
            />
            <SpringCollapse open={recentOpen}>
              <div>
                <ul>
                  {recentWindow.rows.map((item) => (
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
                <PaginationControls
                  className="mt-0.5"
                  nextCount={recentWindow.nextCount}
                  expanded={recentWindow.expanded}
                  onMore={() => setRecentPages((pages) => pages + 1)}
                  onLess={() => setRecentPages(1)}
                  paddingLeft={SIDEBAR_GEOMETRY.sectionHeading.leftInset}
                />
              </div>
            </SpringCollapse>
          </div>
        ) : null}

        <div data-preview-section="workstreams">
          <PreviewSectionHeading
            title="Workstreams"
            open={workstreamsOpen}
            onToggleFold={() => setWorkstreamsOpen((open) => !open)}
          />
          <SpringCollapse open={workstreamsOpen}>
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
                    <SpringCollapse open={open}>
                      <ul>
                        {group.categories
                          ? group.categories.map((category, categoryIndex) => (
                              <li key={category.name} className="list-none">
                                <div
                                  className="ws-category-heading"
                                  style={{
                                    marginTop:
                                      categoryIndex === 0
                                        ? SIDEBAR_GEOMETRY.category.firstTopGap
                                        : SIDEBAR_GEOMETRY.category.betweenGap,
                                    marginBottom:
                                      SIDEBAR_GEOMETRY.category.afterGap,
                                    height: SIDEBAR_GEOMETRY.category.height,
                                    paddingLeft: `var(--ws-group-slot-title-inset, ${categoryHeadingInset(FULL_SLOT_PX)}px)`,
                                  }}
                                >
                                  <span className="ws-text-category ws-category-label m-0 min-w-0 truncate">
                                    {category.name}
                                  </span>
                                </div>
                                <ul>
                                  {category.threads.map((item) => (
                                    <li key={item.id} className="list-none">
                                      <PreviewRow
                                        item={item}
                                        placement="group"
                                        rows={sidebar.rows}
                                        timestamps={sidebar.timestamps}
                                        slotWidth={FULL_SLOT_PX}
                                        previewHover={
                                          hoverTargetKey === `group:${item.id}`
                                        }
                                      />
                                    </li>
                                  ))}
                                </ul>
                              </li>
                            ))
                          : group.threads.map((item) => (
                              <li key={item.id} className="list-none">
                                <PreviewRow
                                  item={item}
                                  placement="group"
                                  rows={sidebar.rows}
                                  timestamps={sidebar.timestamps}
                                  slotWidth={FULL_SLOT_PX}
                                  previewHover={
                                    hoverTargetKey === `group:${item.id}`
                                  }
                                />
                              </li>
                            ))}
                      </ul>
                    </SpringCollapse>
                  </div>
                );
              })}
            </div>
          </SpringCollapse>
        </div>

        {sidebar.showArchived ? (
          <div data-preview-section="archived" className="mt-2.5">
            <PreviewSectionHeading
              title="Archived"
              open={archivedOpen}
              count={ARCHIVED_THREADS.length}
              onToggleFold={() => setArchivedOpen((open) => !open)}
            />
            <SpringCollapse open={archivedOpen}>
              <div>
                <ul>
                  {archivedWindow.rows.map((item) => (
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
                <PaginationControls
                  className="mt-0.5"
                  nextCount={archivedWindow.nextCount}
                  expanded={archivedWindow.expanded}
                  onMore={() => setArchivedPages((pages) => pages + 1)}
                  onLess={() => setArchivedPages(1)}
                  paddingLeft={SIDEBAR_GEOMETRY.sectionHeading.leftInset}
                />
              </div>
            </SpringCollapse>
          </div>
        ) : null}

        {sidebar.showSnoozed ? (
          <div data-preview-section="snoozed" className="mt-1">
            <PreviewSectionHeading
              title="Snoozed"
              open={snoozedOpen}
              count={SNOOZED_THREADS.length}
              onToggleFold={() => setSnoozedOpen((open) => !open)}
            />
            <SpringCollapse open={snoozedOpen}>
              <div>
                <ul>
                  {snoozedWindow.rows.map((item) => (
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
                <PaginationControls
                  className="mt-0.5"
                  nextCount={snoozedWindow.nextCount}
                  expanded={snoozedWindow.expanded}
                  onMore={() => setSnoozedPages((pages) => pages + 1)}
                  onLess={() => setSnoozedPages(1)}
                  paddingLeft={SIDEBAR_GEOMETRY.sectionHeading.leftInset}
                />
              </div>
            </SpringCollapse>
          </div>
        ) : null}
      </div>
      <div
        aria-hidden="true"
        className={cn(
          "ws-sidebar-preview-fade pointer-events-none absolute inset-x-0 bottom-0 h-8 transition-opacity duration-150",
          hasMoreBelow ? "opacity-100" : "opacity-0",
        )}
      />
    </div>
  );
}
