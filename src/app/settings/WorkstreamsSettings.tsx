import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { experimental_useSidebarThreads } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  ARCHIVED_LIMIT,
  ARRIVAL_STALE_HOURS,
  RECENT_LIMIT,
  SNOOZED_LIMIT,
  UP_NEXT_SHOWN,
} from "../../domain/prefs.ts";
import { DisclosureChevron } from "../Disclosure.tsx";
import { usePresentationPrefs } from "../postTurn/prefs.ts";
import { useRecapPrefs } from "../recap/prefs.ts";
import {
  EnhancedResponsesRow,
  RecapCardSettings,
  RecapSettings,
} from "../recap/RecapSettings.tsx";
import {
  ComboboxPicker,
  FieldList,
  FieldRow,
  InlineError,
  LoadingState,
  SearchInput,
  SegmentedControl,
  Stepper,
  Switch,
} from "../primitives/index.ts";
import { SelectField } from "../SelectField.tsx";
import {
  PullRequestWakeEvents,
  SnoozeSettings,
  WakeEventsSettings,
} from "../snooze/SnoozeSettings.tsx";
import { useSpinner } from "../spinner.ts";
import { useSharedServerState } from "../serverState.ts";
import { SpendStatusBanner } from "../usage/SpendStatusBanner.tsx";
import { pausedText, warningText } from "../usage/text.ts";
import { StatusColorRows } from "./ColorSettings.tsx";
import {
  ActionButtonsMatrix,
  AdvancedSettings,
  COUNT_VISIBILITY_OPTIONS,
  FRESH_WINDOW_OPTIONS,
  GitHubSettings,
  SidebarSettings,
  StyleSettings,
  TITLE_TRANSITIONS,
  ThreadsSettings,
  UpNextSettings,
  useConnectedMachines,
  useFeaturePrefs,
} from "./FeatureSettings.tsx";
import { ModelField } from "./ModelField.tsx";
import {
  SETTINGS_SECTIONS,
  filterSettingsIndex,
  type DisclosureKey,
  type SettingIndexEntry,
  type SettingsSectionId,
} from "./settingsIndex.ts";
import { SpinnerSettings } from "./SpinnerSettings.tsx";
import {
  UsageLimitsTable,
  UsageSettings,
  useSpendState,
} from "./UsageSettings.tsx";

const SECTION_LABEL: Record<SettingsSectionId, string> = Object.fromEntries(
  SETTINGS_SECTIONS.map((section) => [section.id, section.label]),
) as Record<SettingsSectionId, string>;

/**
 * Finds BB's settings scroll container (`[data-page-scroll-viewport]` or the
 * nearest ancestor with vertical scrolling) without touching `window` or
 * `scrollIntoView`, which would shift BB's `overflow-hidden` layout shell.
 */
function findScrollAncestor(element: HTMLElement | null): HTMLElement | null {
  for (
    let node = element?.parentElement ?? null;
    node;
    node = node.parentElement
  ) {
    if (node.hasAttribute("data-page-scroll-viewport")) return node;
    const { overflowY } = getComputedStyle(node);
    if (overflowY === "auto" || overflowY === "scroll") return node;
  }
  return null;
}

export function WorkstreamsSettings() {
  const { prefs, update, error } = useFeaturePrefs();
  const { prefs: recapPrefs } = useRecapPrefs();
  const { prefs: presentationPrefs } = usePresentationPrefs();
  const spinner = useSpinner();
  const { server } = useSharedServerState();
  const spendState = useSpendState();

  const [query, setQuery] = useState("");
  const [modifiedOnly, setModifiedOnly] = useState(false);
  const [activeSection, setActiveSection] =
    useState<SettingsSectionId>("sidebar");
  const [openDisclosures, setOpenDisclosures] = useState<
    Record<DisclosureKey, boolean>
  >({
    headingMotion: false,
    wakeEvents: false,
    statusColors: false,
  });
  const rootRef = useRef<HTMLDivElement>(null);
  const stickyRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const sectionRefs = useRef<Partial<Record<SettingsSectionId, HTMLElement>>>(
    {},
  );
  const panelRef = useRef<HTMLElement>(null);

  const filtering = Boolean(query.trim() || modifiedOnly);
  const snapshot = useMemo(
    () => ({
      prefs,
      recap: recapPrefs,
      presentation: presentationPrefs,
      spinner,
      snooze: server.loaded ? server.snoozePrefs : null,
    }),
    [prefs, recapPrefs, presentationPrefs, spinner, server],
  );
  const matches = useMemo(
    () => (filtering ? filterSettingsIndex(snapshot, query, modifiedOnly) : []),
    [filtering, snapshot, query, modifiedOnly],
  );
  const matchCounts = useMemo(() => {
    const counts = new Map<SettingsSectionId, number>();
    for (const entry of matches) {
      counts.set(entry.section, (counts.get(entry.section) ?? 0) + 1);
    }
    return counts;
  }, [matches]);

  const usageAlert = Boolean(
    spendState.state &&
    (pausedText(spendState.state) || warningText(spendState.state)),
  );

  const scrollToSettingsTop = useCallback(() => {
    const scroller = findScrollAncestor(rootRef.current);
    const root = rootRef.current;
    if (!scroller || !root) return;
    const vpRect = scroller.getBoundingClientRect();
    const rootRect = root.getBoundingClientRect();
    // Only scroll up when the settings root has scrolled past the viewport top
    // so typing a query from halfway down the page reveals the first result.
    if (rootRect.top < vpRect.top) {
      scroller.scrollTo?.({
        top: Math.max(0, scroller.scrollTop + (rootRect.top - vpRect.top)),
        behavior: "auto",
      });
    }
  }, []);

  const showSection = (id: SettingsSectionId) => {
    setActiveSection(id);
    setQuery("");
    setModifiedOnly(false);
    scrollToSettingsTop();
  };

  const navigate = (id: SettingsSectionId) => {
    if (!filtering) {
      showSection(id);
      return;
    }
    const target = sectionRefs.current[id];
    const scroller = findScrollAncestor(rootRef.current);
    if (!target || !scroller) return;
    scroller.scrollTo?.({
      top:
        scroller.scrollTop +
        target.getBoundingClientRect().top -
        scroller.getBoundingClientRect().top -
        (stickyRef.current?.offsetHeight ?? 0) -
        16,
    });
    target.focus({ preventScroll: true });
  };

  const destinations = SETTINGS_SECTIONS.filter(
    ({ id }) => !filtering || matchCounts.has(id),
  );

  // `/` focuses search when not typing in an input; `Escape` clears search.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === "/" &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey
      ) {
        const active = document.activeElement;
        if (
          active instanceof HTMLInputElement ||
          active instanceof HTMLTextAreaElement ||
          (active instanceof HTMLElement && active.isContentEditable)
        ) {
          return;
        }
        event.preventDefault();
        searchRef.current?.focus();
      } else if (
        event.key === "Escape" &&
        document.activeElement === searchRef.current &&
        query
      ) {
        event.preventDefault();
        setQuery("");
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [query]);

  const setDisclosure = (key: DisclosureKey, open: boolean) => {
    setOpenDisclosures((prev) => ({ ...prev, [key]: open }));
  };

  const sections = {
    sidebar: <SidebarSettings />,
    "up-next": <UpNextSettings />,
    threads: (
      <ThreadsSettings
        headingMotionOpen={openDisclosures.headingMotion}
        onHeadingMotionOpenChange={(open) =>
          setDisclosure("headingMotion", open)
        }
      />
    ),
    recaps: <RecapSettings />,
    github: <GitHubSettings />,
    snooze: (
      <SnoozeSettings
        wakeOpen={openDisclosures.wakeEvents}
        onWakeOpenChange={(open) => setDisclosure("wakeEvents", open)}
      />
    ),
    style: (
      <StyleSettings
        colorsOpen={openDisclosures.statusColors}
        onColorsOpenChange={(open) => setDisclosure("statusColors", open)}
      />
    ),
    usage: <UsageSettings spendState={spendState} showStatus={false} />,
    advanced: <AdvancedSettings />,
  } satisfies Record<SettingsSectionId, ReactNode>;

  return (
    <div ref={rootRef} className="min-w-0">
      <div
        ref={stickyRef}
        className="@container/nav sticky top-0 z-20 border-b border-border bg-background pt-1"
      >
        <div className="flex items-center gap-2">
          <SearchInput
            ref={searchRef}
            className="flex-1"
            label="Search Workstreams settings"
            placeholder="Search settings…"
            value={query}
            onChange={(next) => {
              setQuery(next);
              scrollToSettingsTop();
            }}
            onClear={() => setQuery("")}
            shortcutHint="/"
          />
          <button
            type="button"
            aria-pressed={modifiedOnly}
            onClick={() => {
              setModifiedOnly(!modifiedOnly);
              scrollToSettingsTop();
            }}
            className={cn(
              "inline-flex h-8 shrink-0 cursor-pointer items-center rounded-md border px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
              modifiedOnly
                ? "border-foreground bg-foreground text-background"
                : "border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
          >
            Modified
          </button>
        </div>

        <nav aria-label="Settings sections" className="mt-2">
          <div className="hidden flex-wrap items-center justify-between gap-1 @min-[44rem]/nav:flex">
            {destinations.map(({ id, label }) => {
              const current = !filtering && activeSection === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-current={current ? "page" : undefined}
                  onClick={() => navigate(id)}
                  className={cn(
                    "flex h-10 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap border-b-2 px-1.5 text-[0.8125rem] font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
                    current
                      ? "border-foreground text-foreground"
                      : "border-transparent text-muted-foreground hover:border-border hover:text-foreground",
                  )}
                >
                  {label}
                  {id === "usage" && usageAlert ? (
                    <span
                      role="img"
                      aria-label="Usage threshold reached"
                      className="size-1.5 rounded-full bg-(--warning)"
                    />
                  ) : null}
                  {filtering ? (
                    <span className="text-xs tabular-nums">
                      {matchCounts.get(id)}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
          {destinations.length > 0 && (
            <div className="pb-3 @min-[44rem]/nav:hidden">
              <SelectField<SettingsSectionId | "">
                label="Settings section"
                value={filtering ? "" : activeSection}
                placeholder="Jump to section"
                className="h-9 w-full"
                options={destinations.map(({ id, label }) => ({
                  value: id,
                  label: filtering
                    ? label + " (" + matchCounts.get(id) + ")"
                    : label,
                }))}
                onChange={(id) => {
                  if (id) navigate(id);
                }}
              />
            </div>
          )}
        </nav>
      </div>
      <div className="@container/settings space-y-5 pt-5">
        <SpendStatusBanner
          state={spendState.state}
          onResume={() => void spendState.resume()}
          resuming={spendState.resuming}
          onAdjustLimits={
            filtering || activeSection !== "usage"
              ? () => showSection("usage")
              : undefined
          }
        />
        {spendState.error ? (
          <InlineError size="sm">{spendState.error}</InlineError>
        ) : null}
        {filtering ? (
          <FilteredSettingsView
            matches={matches}
            query={query}
            onClear={() => {
              showSection(activeSection);
              searchRef.current?.focus({ preventScroll: true });
            }}
            onJumpToSection={(sectionId, disclosure) => {
              if (disclosure) setDisclosure(disclosure, true);
              showSection(sectionId);
              requestAnimationFrame(() =>
                panelRef.current?.focus({ preventScroll: true }),
              );
            }}
            prefs={prefs}
            update={update}
            error={error}
            spendState={spendState}
            registerSectionRef={(id, node) => {
              if (node) sectionRefs.current[id] = node;
            }}
          />
        ) : (
          <section
            ref={panelRef}
            tabIndex={-1}
            data-ws-settings-section={activeSection}
            aria-label={SECTION_LABEL[activeSection]}
            className="outline-none"
          >
            {sections[activeSection]}
          </section>
        )}
      </div>
    </div>
  );
}

function FilteredSettingsView({
  matches,
  query,
  onClear,
  onJumpToSection,
  prefs,
  update,
  error,
  spendState,
  registerSectionRef,
}: {
  matches: readonly SettingIndexEntry[];
  query: string;
  onClear: () => void;
  onJumpToSection: (
    sectionId: SettingsSectionId,
    disclosure?: DisclosureKey,
  ) => void;
  prefs: ReturnType<typeof useFeaturePrefs>["prefs"];
  update: ReturnType<typeof useFeaturePrefs>["update"];
  error: string | null;
  spendState: ReturnType<typeof useSpendState>;
  registerSectionRef: (id: SettingsSectionId, node: HTMLElement | null) => void;
}) {
  const { status: projectStatus, projects } = experimental_useSidebarThreads();
  const machines = useConnectedMachines();

  const grouped = useMemo(() => {
    const buckets = new Map<
      string,
      {
        section: SettingsSectionId;
        group: string;
        items: SettingIndexEntry[];
      }
    >();
    for (const item of matches) {
      const key = `${item.section}::${item.group}`;
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = {
          section: item.section,
          group: item.group,
          items: [],
        };
        buckets.set(key, bucket);
      }
      bucket.items.push(item);
    }
    return [...buckets.values()];
  }, [matches]);

  const projectOptions = [
    { value: "", label: "No project" },
    ...projects
      .filter((project) => !project.isPersonal)
      .map((project) => ({ value: project.id, label: project.name })),
  ];
  const workerProjectOptions = [
    { value: "", label: "First project" },
    ...projects
      .filter((project) => !project.isPersonal)
      .map((project) => ({ value: project.id, label: project.name })),
  ];
  const machineOptions = [
    { value: "", label: "Only connected machine" },
    ...(machines?.map((machine) => ({
      value: machine.id,
      label: machine.name,
    })) ?? []),
  ];

  const sectionRow = (
    label: string,
    stepperLabel: string,
    checked: boolean,
    onToggle: (next: boolean) => void,
    count: number,
    limit: { min: number; max: number },
    onCountChange: (next: number) => void,
  ) => (
    <FieldRow
      density="compact"
      label={label}
      accessory={
        <Stepper
          size="sm"
          label={stepperLabel}
          unit={["thread", "threads"]}
          value={count}
          min={limit.min}
          max={limit.max}
          disabled={!checked}
          onChange={onCountChange}
        />
      }
      control={
        <Switch size="sm" label={label} checked={checked} onChange={onToggle} />
      }
    />
  );

  const switchRow = (
    label: string,
    description: ReactNode,
    checked: boolean,
    onChange: (next: boolean) => void,
    disabled = false,
  ) => (
    <FieldRow
      label={label}
      description={description}
      control={
        <Switch
          size="sm"
          label={label}
          checked={checked}
          onChange={onChange}
          disabled={disabled}
        />
      }
    />
  );

  const renderItem = (entry: SettingIndexEntry): ReactNode => {
    if (entry.id === "recaps.card") return <RecapCardSettings />;
    if (entry.id === "recaps.enhanced") return <EnhancedResponsesRow />;
    if (entry.id === "github.prWakeEvents") return <PullRequestWakeEvents />;
    if (entry.id === "snooze.presets")
      return <SnoozeSettings includeWakeEvents={false} />;
    if (entry.id === "snooze.events") {
      return <WakeEventsSettings filterQuery={query} />;
    }
    if (entry.id === "style.spinner") return <SpinnerSettings />;
    if (!prefs) return <LoadingState label="Loading settings…" />;

    const settingId = entry.id;
    switch (settingId) {
      case "sidebar.showUpNext":
        return sectionRow(
          "Up Next",
          "Up Next threads shown",
          prefs.sidebar.showUpNext,
          (showUpNext) => update({ sidebar: { showUpNext } }),
          prefs.upNext.shown,
          UP_NEXT_SHOWN,
          (shown) => update({ upNext: { shown } }),
        );
      case "sidebar.showRecent":
        return sectionRow(
          "Recents",
          "recent threads shown",
          prefs.sidebar.showRecent,
          (next) => update({ sidebar: { showRecent: next } }),
          prefs.sidebar.recentLimit,
          RECENT_LIMIT,
          (next) => update({ sidebar: { recentLimit: next } }),
        );
      case "sidebar.showSnoozed":
        return sectionRow(
          "Snoozed",
          "snoozed threads shown",
          prefs.sidebar.showSnoozed,
          (next) => update({ sidebar: { showSnoozed: next } }),
          prefs.sidebar.snoozedLimit,
          SNOOZED_LIMIT,
          (next) => update({ sidebar: { snoozedLimit: next } }),
        );
      case "sidebar.showArchived":
        return sectionRow(
          "Archived",
          "archived threads shown",
          prefs.sidebar.showArchived,
          (next) => update({ sidebar: { showArchived: next } }),
          prefs.sidebar.archivedLimit,
          ARCHIVED_LIMIT,
          (next) => update({ sidebar: { archivedLimit: next } }),
        );
      case "sidebar.rows":
        return (
          <FieldRow
            density="compact"
            label="Rows"
            stackNarrow
            control={
              <SegmentedControl
                label="Rows"
                value={prefs.sidebar.rows}
                options={[
                  { value: "compact", label: "Compact" },
                  { value: "full", label: "Full" },
                ]}
                onChange={(rows) => update({ sidebar: { rows } })}
              />
            }
          />
        );
      case "sidebar.timestamps":
        return (
          <FieldRow
            density="compact"
            label="Timestamp"
            stackNarrow
            control={
              <SegmentedControl
                label="Timestamp"
                value={prefs.sidebar.timestamps}
                options={[
                  { value: "show", label: "Always" },
                  { value: "hover", label: "On hover" },
                  { value: "hide", label: "Never" },
                ]}
                onChange={(timestamps) => update({ sidebar: { timestamps } })}
              />
            }
          />
        );
      case "sidebar.threadCount":
        return (
          <FieldRow
            density="compact"
            label="Thread count"
            stackNarrow
            control={
              <SegmentedControl
                label="Thread count"
                value={prefs.sidebar.threadCount}
                options={COUNT_VISIBILITY_OPTIONS}
                onChange={(threadCount) => update({ sidebar: { threadCount } })}
              />
            }
          />
        );
      case "sidebar.needsYouCount":
        return (
          <FieldRow
            density="compact"
            label="Threads that need you"
            stackNarrow
            control={
              <SegmentedControl
                label="Threads that need you"
                value={prefs.sidebar.needsYouCount}
                options={COUNT_VISIBILITY_OPTIONS}
                onChange={(needsYouCount) =>
                  update({ sidebar: { needsYouCount } })
                }
              />
            }
          />
        );
      case "sidebar.showCategoryHairlines":
        return switchRow(
          "Category hairlines",
          "Draws a subtle divider rule above each category inside a workstream.",
          prefs.sidebar.showCategoryHairlines,
          (showCategoryHairlines) =>
            update({ sidebar: { showCategoryHairlines } }),
        );
      case "sidebar.phoneHome":
        return switchRow(
          "Up Next and workstreams on phones",
          "Replaces BB's Recent list on a phone's Home screen with Up Next over your threads by workstream.",
          prefs.sidebar.phoneHome,
          (phoneHome) => update({ sidebar: { phoneHome } }),
        );
      case "upNext.shown":
        return (
          <FieldRow
            label="Threads shown"
            description="How many rows Up Next shows before Show more."
            control={
              <Stepper
                size="sm"
                label="threads shown"
                unit={["thread", "threads"]}
                value={prefs.upNext.shown}
                min={UP_NEXT_SHOWN.min}
                max={UP_NEXT_SHOWN.max}
                onChange={(shown) => update({ upNext: { shown } })}
              />
            }
          />
        );
      case "upNext.fill":
        return switchRow(
          "Show read threads",

          prefs.upNext.fill
            ? "Threads you have already read fill remaining rows."
            : "Skips read threads that don't need your answer or review.",
          prefs.upNext.fill,
          (fill) => update({ upNext: { fill } }),
        );
      case "upNext.showAdvanceToggle":
        return switchRow(
          "Show Auto toggle",
          "Shows or hides the Auto switch in the Up Next header.",
          prefs.upNext.showAdvanceToggle,
          (showAdvanceToggle) => update({ upNext: { showAdvanceToggle } }),
        );
      case "upNext.unreadFirst":
        return switchRow(
          "Prioritize unread threads",

          prefs.upNext.unreadFirst
            ? "Unread threads come before read ones."
            : "Every thread ranks by what it needs from you.",
          prefs.upNext.unreadFirst,
          (unreadFirst) => update({ upNext: { unreadFirst } }),
        );
      case "upNext.freshWindow":
        return (
          <FieldRow
            label="Prioritize recent threads"
            description="Rank threads whose turn ended within this window before older ones."
            stackNarrow
            control={
              <SelectField
                label="Prioritize recent threads"
                value={prefs.upNext.freshWindow}
                options={FRESH_WINDOW_OPTIONS}
                onChange={(freshWindow) => update({ upNext: { freshWindow } })}
                className="h-8 w-44"
              />
            }
          />
        );
      case "upNext.protectWaiting":
        return switchRow(
          "Keep waiting handoffs in Up Next",
          "Keeps unposted reviews, staged handoffs, and stalled unblocks in Up Next even after a glance.",
          prefs.upNext.protectWaiting,
          (protectWaiting) => update({ upNext: { protectWaiting } }),
        );
      case "threads.organizeAsYouWrite":
        return switchRow(
          "Name and organize as you write",
          "Preview a new thread's workstream in the composer after you pause typing.",
          prefs.newWork.organizeAsYouWrite,
          (organizeAsYouWrite) => update({ newWork: { organizeAsYouWrite } }),
        );
      case "threads.defaultProjectId":
        return (
          <FieldRow
            label="Default project"
            description="Fallback project when starting a thread from a workstream's ＋ button."
            stackNarrow
            control={
              <ComboboxPicker
                label="Default project"
                value={prefs.newWork.defaultProjectId}
                options={projectOptions}
                disabled={projectStatus !== "ready"}
                onChange={(defaultProjectId) =>
                  update({ newWork: { defaultProjectId } })
                }
                className="w-56"
              />
            }
          />
        );
      case "threads.autoTitle":
        return switchRow(
          "Keep titles current",
          "Title new threads promptly and update titles to follow their current focus.",
          prefs.threads.autoTitle,
          (autoTitle) => update({ threads: { autoTitle } }),
        );
      case "models.threadModel":
        return (
          <ModelField
            label="Thread model"
            description="Titles new threads, chooses workstreams, updates goals and fallback status after turns, checks category fit, and judges waiting subagents."
            choice={prefs.analysis.model}
            onChange={(model) => update({ analysis: { model } })}
          />
        );
      case "models.organizeModel":
        return (
          <ModelField
            label="Organize model"
            description="Suggests changes to your workstreams and groups (including splits), and arranges busy workstreams into categories."
            choice={prefs.organize.model}
            onChange={(model) => update({ organize: { model } })}
            enabled={{
              checked: prefs.organize.suggestions,
              onChange: (suggestions) => update({ organize: { suggestions } }),
            }}
          />
        );
      case "arrivals.enabled":
        return switchRow(
          "Arrival notices",
          "Show a composer crown and Up Next cue when a thread enters outside your active work",
          prefs.arrivals.enabled,
          (enabled) => update({ arrivals: { enabled } }),
        );
      case "arrivals.unseen":
        return switchRow(
          "Unseen background threads",
          "Threads started outside the composer that you haven't viewed",
          prefs.arrivals.unseen,
          (unseen) => update({ arrivals: { unseen } }),
          !prefs.arrivals.enabled,
        );
      case "arrivals.unsnoozed":
        return switchRow(
          "Unsnoozed threads",
          "Snoozed threads that wake on their own",
          prefs.arrivals.unsnoozed,
          (unsnoozed) => update({ arrivals: { unsnoozed } }),
          !prefs.arrivals.enabled,
        );
      case "arrivals.staleActive":
        return switchRow(
          "Stale threads with new activity",
          "Threads you haven't viewed for a while that get new activity",
          prefs.arrivals.staleActive,
          (staleActive) => update({ arrivals: { staleActive } }),
          !prefs.arrivals.enabled,
        );
      case "arrivals.staleHours":
        return (
          <FieldRow
            label="Stale after (hours)"
            description="How long a thread sits unviewed before new activity counts as stale"
            control={
              <Stepper
                size="sm"
                label="Stale after (hours)"
                value={prefs.arrivals.staleHours}
                min={ARRIVAL_STALE_HOURS.min}
                max={ARRIVAL_STALE_HOURS.max}
                disabled={
                  !prefs.arrivals.enabled || !prefs.arrivals.staleActive
                }
                onChange={(staleHours) => update({ arrivals: { staleHours } })}
              />
            }
          />
        );
      case "threads.actions":
        return <ActionButtonsMatrix prefs={prefs} update={update} />;
      case "threads.headingScroll":
        return (
          <FieldRow
            label="Title on scroll"
            description="Minimize the heading into the title bar as you scroll, or float it over the thread."
            stackNarrow
            control={
              <SegmentedControl
                label="Title on scroll"
                value={prefs.threads.headingScroll}
                options={[
                  { value: "minimize", label: "Minimize" },
                  { value: "float", label: "Float" },
                ]}
                onChange={(headingScroll) =>
                  update({ threads: { headingScroll } })
                }
              />
            }
          />
        );
      case "threads.headingAlign":
        return (
          <FieldRow
            label="Title alignment"
            description="Place the minimized title's slot at the left or middle of the title bar."
            stackNarrow
            control={
              <SegmentedControl
                label="Title alignment"
                value={prefs.threads.headingAlign}
                options={[
                  { value: "left", label: "Left" },
                  { value: "center", label: "Centered" },
                ]}
                onChange={(headingAlign) =>
                  update({ threads: { headingAlign } })
                }
              />
            }
          />
        );
      case "threads.headingTransition":
        return (
          <div className="space-y-4">
            <FieldRow
              label="Title transition"
              description={
                TITLE_TRANSITIONS.find(
                  (option) => option.value === prefs.threads.headingTransition,
                )?.description
              }
              stackNarrow
              control={
                <ComboboxPicker
                  searchable={false}
                  label="Title transition"
                  value={prefs.threads.headingTransition}
                  options={TITLE_TRANSITIONS}
                  onChange={(headingTransition) =>
                    update({ threads: { headingTransition } })
                  }
                />
              }
            />
            {prefs.threads.headingTransition !== "fade" ? (
              <FieldRow
                label="Scroll style"
                description={
                  prefs.threads.headingHandoff === "direct"
                    ? "The title changes as far as you scroll."
                    : "A short scroll starts the change and it finishes on its own."
                }
                stackNarrow
                control={
                  <SegmentedControl
                    label="Scroll style"
                    value={prefs.threads.headingHandoff}
                    options={[
                      { value: "direct", label: "Direct" },
                      { value: "latch", label: "Latch" },
                    ]}
                    onChange={(headingHandoff) =>
                      update({ threads: { headingHandoff } })
                    }
                  />
                }
              />
            ) : null}
          </div>
        );
      case "threads.showContextCard":
        return switchRow(
          "Show workstream and similar threads in context card",
          "Adds the thread's workstream and Similar threads to BB's thread context card.",
          prefs.threads.showContextCard,
          (showContextCard) => update({ threads: { showContextCard } }),
        );
      case "github.watchByDefault":
        return switchRow(
          "Watch opened and reviewed pull requests",

          prefs.pullRequests.watchByDefault
            ? "Tells agents to watch open pull requests they create, contribute to, or review. New sessions pick up changes."
            : "Off: agents watch pull requests only when you ask. New sessions pick up changes.",
          prefs.pullRequests.watchByDefault,
          (watchByDefault) => update({ pullRequests: { watchByDefault } }),
        );
      case "github.showPullRequests":
        return switchRow(
          "Show pull request badges in sidebar",
          "Displays each thread's most urgent tracked pull request status and number on sidebar rows.",
          prefs.sidebar.showPullRequests,
          (showPullRequests) => update({ sidebar: { showPullRequests } }),
        );
      case "style.vivid":
        return switchRow(
          "Use vivid colors",
          "Enhances Workstreams status accents within BB's active theme.",
          prefs.colors.vivid,
          (vivid) => update({ colors: { vivid } }),
        );
      case "style.colors":
        return (
          <StatusColorRows
            colors={prefs.colors}
            onUpdate={(colors) => update({ colors })}
          />
        );
      case "usage.limits":
        return (
          <UsageLimitsTable
            usage={prefs.usage}
            onSave={(usage) => {
              update({ usage });
              void spendState.load();
            }}
          />
        );
      case "usage.detectors":
        return switchRow(
          "Flag unusual usage",
          "Flags spikes, repeated loops, and unmetered bursts on the Usage page.",
          prefs.usage.detectors,
          (detectors) => update({ usage: { detectors } }),
        );
      case "advanced.whereModelsRun":
        return (
          <div className="space-y-4">
            {machines && machines.length > 1 ? (
              <FieldRow
                label="Analysis machine"
                description="Machine whose Pi key is used for AI Gateway calls."
                stackNarrow
                control={
                  <ComboboxPicker
                    label="Analysis machine"
                    value={prefs.advanced.hostId}
                    options={machineOptions}
                    onChange={(hostId) => update({ advanced: { hostId } })}
                    className="w-56"
                  />
                }
              />
            ) : null}
            <FieldRow
              label="Worker project"
              description="Where Workstreams' own background threads run when a model call runs as a BB thread."
              stackNarrow
              control={
                <ComboboxPicker
                  label="Worker project"
                  value={prefs.advanced.workerProjectId}
                  options={workerProjectOptions}
                  disabled={projectStatus !== "ready"}
                  onChange={(workerProjectId) =>
                    update({ advanced: { workerProjectId } })
                  }
                  className="w-56"
                />
              }
            />
          </div>
        );
      case "advanced.todos":
        return switchRow(
          "Todos",

          prefs.todos.enabled
            ? "Experimental. Shows the Todos tab and Up Next quick-add, ranks todos in Up Next, and enables the WorkstreamsTodo tool and CLI. New sessions pick up changes."
            : "Experimental. Off: hides todo UI, leaves todos out of Up Next, and disables the WorkstreamsTodo tool and CLI.",
          prefs.todos.enabled,
          (enabled) => update({ todos: { enabled } }),
        );
      case "advanced.debugRecord":
        return switchRow(
          "Record model traces",
          "Saves each model call's prompt, reasoning, and response, redacting common secrets, for 7 days.",
          prefs.advanced.debugRecord,
          (debugRecord) => update({ advanced: { debugRecord } }),
        );
      case "advanced.debugUi":
        return switchRow(
          "Debug UI",
          "Shows inspection buttons, trace filters, and debug tabs across Workstreams.",
          prefs.advanced.debugUi,
          (debugUi) => update({ advanced: { debugUi } }),
        );
      default: {
        // Exhaustiveness guard: every SettingId in SETTINGS_INDEX must render
        // a filtered row so search and Modified never produce an empty block.
        const exhaustive: never = settingId;
        return exhaustive;
      }
    }
  };

  const seenSections = new Set<SettingsSectionId>();

  return (
    <div className="space-y-4">
      {error ? <InlineError size="sm">{error}</InlineError> : null}
      <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
        <span role="status">
          {matches.length === 1
            ? "1 matching setting"
            : `${matches.length} matching settings`}
        </span>
        <Button type="button" variant="ghost" size="sm" onClick={onClear}>
          Clear filters
        </Button>
      </div>

      {matches.length === 0 ? (
        <div className="flex flex-col items-center gap-3 py-10 text-center text-sm [overflow-wrap:anywhere] text-muted-foreground">
          <p>
            {query.trim()
              ? `No settings match "${query.trim()}".`
              : "All settings are at their defaults."}
          </p>
          <Button type="button" variant="outline" size="sm" onClick={onClear}>
            Show all settings
          </Button>
        </div>
      ) : (
        grouped.map((bucket) => {
          const sectionTitle = SECTION_LABEL[bucket.section];
          const firstForSection = !seenSections.has(bucket.section);
          seenSections.add(bucket.section);
          const firstDisclosure = bucket.items.find(
            (item) => item.disclosure,
          )?.disclosure;
          const rendersOwnCard =
            bucket.items.length === 1 &&
            (bucket.items[0]!.id === "snooze.presets" ||
              bucket.items[0]!.id === "snooze.events" ||
              bucket.items[0]!.id === "github.prWakeEvents");
          const compactCard =
            bucket.group === "Sections" ||
            bucket.group === "Row details" ||
            bucket.group === "Action buttons";

          return (
            <section
              key={`${bucket.section}::${bucket.group}`}
              ref={
                firstForSection
                  ? (node) => registerSectionRef(bucket.section, node)
                  : undefined
              }
              tabIndex={-1}
              aria-label={`${sectionTitle}: ${bucket.group}`}
              className="space-y-1.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-border pb-1">
                <div className="flex items-center gap-1 text-sm font-semibold text-foreground">
                  <span>{sectionTitle}</span>
                  <DisclosureChevron className="size-3" />
                  <span>{bucket.group}</span>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    onJumpToSection(bucket.section, firstDisclosure)
                  }
                >
                  Show in {sectionTitle}
                </Button>
              </div>
              {rendersOwnCard ? (
                renderItem(bucket.items[0]!)
              ) : (
                <FieldList compact={compactCard}>
                  {bucket.items.map((item) => (
                    <div key={item.id}>{renderItem(item)}</div>
                  ))}
                </FieldList>
              )}
            </section>
          );
        })
      )}
    </div>
  );
}
