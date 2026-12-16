/**
 * Unified Workstreams settings view: one continuous scroll of 9 feature
 * sections with a sticky top search bar, Modified filter, and scroll-spied
 * section jump strip. Phone Home settings live on BB's Settings → Mobile page
 * (`MobileSettings`) and remain discoverable via search here.
 */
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
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import {
  ARCHIVED_LIMIT,
  RECENT_LIMIT,
  SNOOZED_LIMIT,
  UP_NEXT_SHOWN,
} from "../../domain/prefs.ts";
import { DEFAULT_WAKE_EVENTS } from "../../domain/wake.ts";
import { DisclosureChevron } from "../Disclosure.tsx";
import { usePresentationPrefs } from "../postTurn/prefs.ts";
import { useRecapPrefs } from "../recap/prefs.ts";
import {
  EnhancedResponsesRow,
  RecapCardSettings,
  RecapSettings,
} from "../recap/RecapSettings.tsx";
import { SelectField } from "../SelectField.tsx";
import {
  PullRequestWakeEvents,
  SnoozeSettings,
  WakeEventsCard,
} from "../snooze/SnoozeSettings.tsx";
import { useSpinner } from "../spinner.ts";
import { useServerState } from "../useWorkstreams.ts";
import { pausedText, warningText } from "../usage/text.ts";
import { StatusColorRows } from "./ColorSettings.tsx";
import {
  ActionButtonsMatrix,
  AdvancedSettings,
  COUNT_VISIBILITY_OPTIONS,
  FRESH_WINDOW_OPTIONS,
  GitHubSettings,
  SettingsSaveError,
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
  ChoiceDropdown,
  CompactSettingRow,
  SectionRows,
  SegmentedControl,
  SettingRow,
  SettingSwitch,
  SettingsPicker,
  Stepper,
} from "./ui.tsx";
import {
  SpendStatusBanner,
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
  const { server, saveSnoozePrefs } = useServerState();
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
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const stickyRef = useRef<HTMLDivElement>(null);
  const stripRef = useRef<HTMLElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const sectionRefs = useRef<Partial<Record<SettingsSectionId, HTMLElement>>>(
    {},
  );
  const scrollLockUntil = useRef(0);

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

  const syncStripArrows = useCallback(() => {
    const strip = stripRef.current;
    if (!strip) return;
    setCanScrollLeft(strip.scrollLeft > 4);
    setCanScrollRight(
      strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 4,
    );
  }, []);

  useEffect(() => {
    syncStripArrows();
    window.addEventListener("resize", syncStripArrows);
    return () => window.removeEventListener("resize", syncStripArrows);
  }, [syncStripArrows]);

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

  const handleQueryChange = (next: string) => {
    setQuery(next);
    if (next.trim()) scrollToSettingsTop();
  };

  const handleToggleModified = () => {
    setModifiedOnly((was) => {
      if (!was) scrollToSettingsTop();
      return !was;
    });
  };

  const scrollToSection = useCallback((sectionId: SettingsSectionId) => {
    setActiveSection(sectionId);
    scrollLockUntil.current = Date.now() + 750;
    const target = sectionRefs.current[sectionId];
    if (!target) return;
    const scroller = findScrollAncestor(rootRef.current);
    const stickyHeight = stickyRef.current?.getBoundingClientRect().height ?? 0;
    if (scroller) {
      const vpRect = scroller.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      const nextTop =
        scroller.scrollTop + (targetRect.top - vpRect.top) - stickyHeight - 16;
      scroller.scrollTo?.({
        top: Math.max(0, nextTop),
        behavior: "smooth",
      });
    }
  }, []);

  // Scroll-spy attached to BB's scroll container (recomputing positions on
  // each scroll event so expanding disclosures never breaks offsets).
  useEffect(() => {
    if (filtering) return;
    const scroller = findScrollAncestor(rootRef.current);
    if (!scroller) return;
    const onScroll = () => {
      if (Date.now() < scrollLockUntil.current) return;
      const atBottom =
        scroller.scrollTop + scroller.clientHeight >=
        scroller.scrollHeight - 32;
      if (atBottom) {
        setActiveSection(SETTINGS_SECTIONS[SETTINGS_SECTIONS.length - 1]!.id);
        return;
      }
      const vpTop = scroller.getBoundingClientRect().top;
      const stickyH = stickyRef.current?.getBoundingClientRect().height ?? 0;
      const threshold = vpTop + stickyH + 48;
      let current: SettingsSectionId = SETTINGS_SECTIONS[0].id;
      for (const section of SETTINGS_SECTIONS) {
        const node = sectionRefs.current[section.id];
        if (node && node.getBoundingClientRect().top <= threshold) {
          current = section.id;
        }
      }
      setActiveSection(current);
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => scroller.removeEventListener("scroll", onScroll);
  }, [filtering]);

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

  const clearFilters = () => {
    setQuery("");
    setModifiedOnly(false);
  };

  return (
    <div ref={rootRef} className="min-w-0">
      {/* Sticky top bar: direct child of the uncontained root so CSS
          container-type on the body never blocks position: sticky. */}
      <div
        ref={stickyRef}
        className="sticky top-0 z-20 -mx-1 border-b border-border/70 bg-background px-1 pt-1 pb-2.5"
      >
        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <svg
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
            >
              <circle cx="7" cy="7" r="4.5" />
              <path d="m10.5 10.5 3 3" />
            </svg>
            <input
              ref={searchRef}
              type="text"
              role="searchbox"
              autoComplete="off"
              aria-label="Search Workstreams settings"
              placeholder="Search settings…"
              value={query}
              onChange={(event) => handleQueryChange(event.currentTarget.value)}
              className="h-8 w-full rounded-md border border-border bg-background pr-8 pl-8 text-sm text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-1 focus-visible:ring-ring"
            />
            {query ? (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  setQuery("");
                  searchRef.current?.focus();
                }}
                className="absolute top-1/2 right-1.5 flex size-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                <Icon name="X" aria-hidden className="size-3.5" />
              </button>
            ) : (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 rounded border border-border px-1.5 py-0.5 text-[11px] leading-none text-muted-foreground"
              >
                /
              </span>
            )}
          </div>
          <button
            type="button"
            aria-pressed={modifiedOnly}
            onClick={handleToggleModified}
            className={cn(
              "inline-flex h-8 shrink-0 cursor-pointer items-center rounded-md border px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
              modifiedOnly
                ? "border-foreground bg-accent text-foreground"
                : "border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
          >
            Modified
          </button>
        </div>

        <div className="relative mt-2.5 flex min-w-0 items-center">
          {canScrollLeft ? (
            <button
              type="button"
              aria-label="Scroll sections left"
              onClick={() =>
                stripRef.current?.scrollBy?.({
                  left: -160,
                  behavior: "smooth",
                })
              }
              className="absolute left-0 z-10 flex h-6 w-6 cursor-pointer items-center justify-center rounded-md border border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <Icon name="ChevronLeft" aria-hidden className="size-3.5" />
            </button>
          ) : null}
          <nav
            ref={stripRef}
            aria-label="Jump to section"
            onScroll={syncStripArrows}
            className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {SETTINGS_SECTIONS.map((section) => {
              const count = matchCounts.get(section.id) ?? 0;
              const disabled = filtering && count === 0;
              const current = !filtering && activeSection === section.id;
              return (
                <button
                  key={section.id}
                  type="button"
                  disabled={disabled}
                  aria-current={current ? "true" : undefined}
                  onClick={() => scrollToSection(section.id)}
                  className={cn(
                    "inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-xs whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default disabled:text-muted-foreground/60",
                    current
                      ? "bg-accent font-medium text-foreground"
                      : filtering && count > 0
                        ? "font-medium text-foreground hover:bg-accent"
                        : "text-muted-foreground hover:bg-accent hover:text-foreground",
                  )}
                >
                  <span>{section.label}</span>
                  {section.id === "usage" && usageAlert ? (
                    <span
                      aria-label="Usage threshold reached"
                      className="size-1.5 shrink-0 rounded-full bg-(--warning)"
                    />
                  ) : null}
                  {filtering && count > 0 ? (
                    <span className="text-[11px] tabular-nums text-muted-foreground">
                      {count}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>
          {canScrollRight ? (
            <button
              type="button"
              aria-label="Scroll sections right"
              onClick={() =>
                stripRef.current?.scrollBy?.({
                  left: 160,
                  behavior: "smooth",
                })
              }
              className="absolute right-0 z-10 flex h-6 w-6 cursor-pointer items-center justify-center rounded-md border border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <Icon name="ChevronRight" aria-hidden className="size-3.5" />
            </button>
          ) : null}
        </div>
      </div>

      {/* Scrollable body below the sticky bar carries @container/settings so
          narrow panes wrap controls cleanly without breaking sticky. */}
      <div className="@container/settings space-y-5 pt-4">
        <SpendStatusBanner
          state={spendState.state}
          onResume={() => void spendState.resume()}
          resuming={spendState.resuming}
          onAdjustLimits={
            filtering ? undefined : () => scrollToSection("usage")
          }
        />

        {filtering ? (
          <FilteredSettingsView
            matches={matches}
            query={query}
            onClear={clearFilters}
            onJumpToSection={(sectionId, disclosure) => {
              clearFilters();
              if (disclosure) setDisclosure(disclosure, true);
              requestAnimationFrame(() => scrollToSection(sectionId));
            }}
            prefs={prefs}
            update={update}
            error={error}
            server={server}
            saveSnoozePrefs={saveSnoozePrefs}
            spendState={spendState}
            registerSectionRef={(id, node) => {
              if (node) sectionRefs.current[id] = node;
            }}
          />
        ) : (
          <div className="space-y-8">
            <MajorSection
              id="sidebar"
              title="Sidebar"
              first
              hideHeading
              setRef={(node) => {
                sectionRefs.current.sidebar = node ?? undefined;
              }}
            >
              <SidebarSettings heading="Sidebar" />
            </MajorSection>

            <MajorSection
              id="up-next"
              title="Up Next"
              setRef={(node) => {
                sectionRefs.current["up-next"] = node ?? undefined;
              }}
            >
              <UpNextSettings />
            </MajorSection>

            <MajorSection
              id="threads"
              title="Threads"
              setRef={(node) => {
                sectionRefs.current.threads = node ?? undefined;
              }}
            >
              <ThreadsSettings
                headingMotionOpen={openDisclosures.headingMotion}
                onHeadingMotionOpenChange={(open) =>
                  setDisclosure("headingMotion", open)
                }
              />
            </MajorSection>

            <MajorSection
              id="recaps"
              title="Recaps"
              setRef={(node) => {
                sectionRefs.current.recaps = node ?? undefined;
              }}
            >
              <RecapSettings />
            </MajorSection>

            <MajorSection
              id="github"
              title="GitHub"
              setRef={(node) => {
                sectionRefs.current.github = node ?? undefined;
              }}
            >
              <GitHubSettings />
            </MajorSection>

            <MajorSection
              id="snooze"
              title="Snooze"
              setRef={(node) => {
                sectionRefs.current.snooze = node ?? undefined;
              }}
            >
              <SnoozeSettings
                wakeOpen={openDisclosures.wakeEvents}
                onWakeOpenChange={(open) => setDisclosure("wakeEvents", open)}
              />
            </MajorSection>

            <MajorSection
              id="style"
              title="Style"
              setRef={(node) => {
                sectionRefs.current.style = node ?? undefined;
              }}
            >
              <StyleSettings
                colorsOpen={openDisclosures.statusColors}
                onColorsOpenChange={(open) =>
                  setDisclosure("statusColors", open)
                }
              />
            </MajorSection>

            <MajorSection
              id="usage"
              title="Usage"
              setRef={(node) => {
                sectionRefs.current.usage = node ?? undefined;
              }}
            >
              <UsageSettings spendState={spendState} showStatus={false} />
            </MajorSection>

            <MajorSection
              id="advanced"
              title="Advanced"
              setRef={(node) => {
                sectionRefs.current.advanced = node ?? undefined;
              }}
            >
              <AdvancedSettings />
            </MajorSection>
          </div>
        )}
      </div>
    </div>
  );
}

function MajorSection({
  id,
  title,
  first = false,
  hideHeading = false,
  setRef,
  children,
}: {
  id: SettingsSectionId;
  title: string;
  first?: boolean;
  hideHeading?: boolean;
  setRef: (node: HTMLElement | null) => void;
  children: ReactNode;
}) {
  return (
    <section
      ref={setRef}
      data-ws-settings-section={id}
      aria-label={title}
      className={cn("space-y-4", !first && "border-t border-border/60 pt-6")}
    >
      {hideHeading ? null : (
        <h3 className="text-[15px] font-semibold tracking-tight text-foreground">
          {title}
        </h3>
      )}
      {children}
    </section>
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
  server,
  saveSnoozePrefs,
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
  server: ReturnType<typeof useServerState>["server"];
  saveSnoozePrefs: ReturnType<typeof useServerState>["saveSnoozePrefs"];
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

  const renderItem = (entry: SettingIndexEntry): ReactNode => {
    if (entry.id === "recaps.card") return <RecapCardSettings />;
    if (entry.id === "recaps.enhanced") return <EnhancedResponsesRow />;
    if (entry.id === "github.prWakeEvents") return <PullRequestWakeEvents />;
    if (entry.id === "snooze.presets") return <SnoozeSettings />;
    if (entry.id === "snooze.events") {
      if (!server.loaded)
        return (
          <p className="text-xs text-muted-foreground">Loading wake events…</p>
        );
      return (
        <WakeEventsCard
          events={server.snoozePrefs.events}
          filterQuery={query}
          onChange={(event, on) =>
            void saveSnoozePrefs({ events: { [event]: on } })
          }
          onResetAll={() =>
            void saveSnoozePrefs({ events: { ...DEFAULT_WAKE_EVENTS } })
          }
        />
      );
    }
    if (entry.id === "style.spinner") return <SpinnerSettings />;
    if (!prefs)
      return <p className="text-xs text-muted-foreground">Loading settings…</p>;

    switch (entry.id) {
      case "sidebar.showUpNext":
        return (
          <CompactSettingRow
            label="Up Next"
            accessory={
              <Stepper
                size="sm"
                label="Up Next threads shown"
                unit={["thread", "threads"]}
                value={prefs.upNext.shown}
                min={UP_NEXT_SHOWN.min}
                max={UP_NEXT_SHOWN.max}
                disabled={!prefs.sidebar.showUpNext}
                onChange={(shown) => update({ upNext: { shown } })}
              />
            }
            control={
              <SettingSwitch
                size="sm"
                label="Up Next"
                checked={prefs.sidebar.showUpNext}
                onChange={(showUpNext) => update({ sidebar: { showUpNext } })}
              />
            }
          />
        );
      case "sidebar.showRecent":
        return (
          <CompactSettingRow
            label="Recents"
            accessory={
              <Stepper
                size="sm"
                label="recent threads shown"
                unit={["thread", "threads"]}
                value={prefs.sidebar.recentLimit}
                min={RECENT_LIMIT.min}
                max={RECENT_LIMIT.max}
                disabled={!prefs.sidebar.showRecent}
                onChange={(recentLimit) => update({ sidebar: { recentLimit } })}
              />
            }
            control={
              <SettingSwitch
                size="sm"
                label="Recents"
                checked={prefs.sidebar.showRecent}
                onChange={(showRecent) => update({ sidebar: { showRecent } })}
              />
            }
          />
        );
      case "sidebar.showSnoozed":
        return (
          <CompactSettingRow
            label="Snoozed"
            accessory={
              <Stepper
                size="sm"
                label="snoozed threads shown"
                unit={["thread", "threads"]}
                value={prefs.sidebar.snoozedLimit}
                min={SNOOZED_LIMIT.min}
                max={SNOOZED_LIMIT.max}
                disabled={!prefs.sidebar.showSnoozed}
                onChange={(snoozedLimit) =>
                  update({ sidebar: { snoozedLimit } })
                }
              />
            }
            control={
              <SettingSwitch
                size="sm"
                label="Snoozed"
                checked={prefs.sidebar.showSnoozed}
                onChange={(showSnoozed) => update({ sidebar: { showSnoozed } })}
              />
            }
          />
        );
      case "sidebar.showArchived":
        return (
          <CompactSettingRow
            label="Archived"
            accessory={
              <Stepper
                size="sm"
                label="archived threads shown"
                unit={["thread", "threads"]}
                value={prefs.sidebar.archivedLimit}
                min={ARCHIVED_LIMIT.min}
                max={ARCHIVED_LIMIT.max}
                disabled={!prefs.sidebar.showArchived}
                onChange={(archivedLimit) =>
                  update({ sidebar: { archivedLimit } })
                }
              />
            }
            control={
              <SettingSwitch
                size="sm"
                label="Archived"
                checked={prefs.sidebar.showArchived}
                onChange={(showArchived) =>
                  update({ sidebar: { showArchived } })
                }
              />
            }
          />
        );
      case "sidebar.rows":
        return (
          <CompactSettingRow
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
          <CompactSettingRow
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
          <CompactSettingRow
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
          <CompactSettingRow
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
      case "sidebar.phoneHome":
        return (
          <SettingRow
            label="Up Next and workstreams on phones"
            description="Replaces BB's Recent list on a phone's Home screen with Up Next over your threads by workstream."
            control={
              <SettingSwitch
                size="sm"
                label="Up Next and workstreams on phones"
                checked={prefs.sidebar.phoneHome}
                onChange={(phoneHome) => update({ sidebar: { phoneHome } })}
              />
            }
          />
        );
      case "upNext.shown":
        return (
          <SettingRow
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
        return (
          <SettingRow
            label="Show read threads"
            description={
              prefs.upNext.fill
                ? "Threads you have already read fill remaining rows."
                : "Skips read threads that don't need your answer or review."
            }
            control={
              <SettingSwitch
                size="sm"
                label="Show read threads"
                checked={prefs.upNext.fill}
                onChange={(fill) => update({ upNext: { fill } })}
              />
            }
          />
        );
      case "upNext.showAdvanceToggle":
        return (
          <SettingRow
            label="Show Auto toggle"
            description="Shows or hides the Auto switch in the Up Next header."
            control={
              <SettingSwitch
                size="sm"
                label="Show Auto toggle"
                checked={prefs.upNext.showAdvanceToggle}
                onChange={(showAdvanceToggle) =>
                  update({ upNext: { showAdvanceToggle } })
                }
              />
            }
          />
        );
      case "upNext.unreadFirst":
        return (
          <SettingRow
            label="Prioritize unread threads"
            description={
              prefs.upNext.unreadFirst
                ? "Unread threads come before read ones."
                : "Every thread ranks by what it needs from you."
            }
            control={
              <SettingSwitch
                size="sm"
                label="Prioritize unread threads"
                checked={prefs.upNext.unreadFirst}
                onChange={(unreadFirst) => update({ upNext: { unreadFirst } })}
              />
            }
          />
        );
      case "upNext.freshWindow":
        return (
          <SettingRow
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
        return (
          <SettingRow
            label="Keep waiting handoffs in Up Next"
            description="Keeps unposted reviews, staged handoffs, and stalled unblocks in Up Next even after a glance."
            control={
              <SettingSwitch
                size="sm"
                label="Keep waiting handoffs in Up Next"
                checked={prefs.upNext.protectWaiting}
                onChange={(protectWaiting) =>
                  update({ upNext: { protectWaiting } })
                }
              />
            }
          />
        );
      case "threads.organizeAsYouWrite":
        return (
          <SettingRow
            label="Name and organize as you write"
            description="Preview a new thread's workstream in the composer after you pause typing."
            control={
              <SettingSwitch
                size="sm"
                label="Name and organize as you write"
                checked={prefs.newWork.organizeAsYouWrite}
                onChange={(organizeAsYouWrite) =>
                  update({ newWork: { organizeAsYouWrite } })
                }
              />
            }
          />
        );
      case "threads.defaultProjectId":
        return (
          <SettingRow
            label="Default project"
            description="Fallback project when starting a thread from a workstream's ＋ button."
            stackNarrow
            control={
              <SettingsPicker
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
        return (
          <SettingRow
            label="Keep titles current"
            description="Title new threads promptly and update titles to follow their current focus."
            control={
              <SettingSwitch
                size="sm"
                label="Keep titles current"
                checked={prefs.threads.autoTitle}
                onChange={(autoTitle) => update({ threads: { autoTitle } })}
              />
            }
          />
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
      case "threads.actions":
        return <ActionButtonsMatrix prefs={prefs} update={update} />;
      case "threads.headingScroll":
        return (
          <SettingRow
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
          <SettingRow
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
            <SettingRow
              label="Title transition"
              description={
                TITLE_TRANSITIONS.find(
                  (option) => option.value === prefs.threads.headingTransition,
                )?.description
              }
              stackNarrow
              control={
                <ChoiceDropdown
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
              <SettingRow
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
        return (
          <SettingRow
            label="Show workstream and similar threads in context card"
            description="Adds the thread's workstream and Similar threads to BB's thread context card."
            control={
              <SettingSwitch
                size="sm"
                label="Show workstream and similar threads in context card"
                checked={prefs.threads.showContextCard}
                onChange={(showContextCard) =>
                  update({ threads: { showContextCard } })
                }
              />
            }
          />
        );
      case "github.watchByDefault":
        return (
          <SettingRow
            label="Watch opened and reviewed pull requests"
            description={
              prefs.pullRequests.watchByDefault
                ? "Tells agents to watch open pull requests they create, contribute to, or review. New sessions pick up changes."
                : "Off: agents watch pull requests only when you ask. New sessions pick up changes."
            }
            control={
              <SettingSwitch
                size="sm"
                label="Watch opened and reviewed pull requests"
                checked={prefs.pullRequests.watchByDefault}
                onChange={(watchByDefault) =>
                  update({ pullRequests: { watchByDefault } })
                }
              />
            }
          />
        );
      case "github.showPullRequests":
        return (
          <SettingRow
            label="Show pull request badges in sidebar"
            description="Displays each thread's most urgent tracked pull request status and number on sidebar rows."
            control={
              <SettingSwitch
                size="sm"
                label="Show pull request badges in sidebar"
                checked={prefs.sidebar.showPullRequests}
                onChange={(showPullRequests) =>
                  update({ sidebar: { showPullRequests } })
                }
              />
            }
          />
        );
      case "style.vivid":
        return (
          <SettingRow
            label="Use vivid colors"
            description="Enhances Workstreams status accents within BB's active theme."
            control={
              <SettingSwitch
                size="sm"
                label="Use vivid colors"
                checked={prefs.colors.vivid}
                onChange={(vivid) => update({ colors: { vivid } })}
              />
            }
          />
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
        return (
          <SettingRow
            label="Flag unusual usage"
            description="Flags spikes, repeated loops, and unmetered bursts on the Usage page."
            control={
              <SettingSwitch
                size="sm"
                label="Flag unusual usage"
                checked={prefs.usage.detectors}
                onChange={(detectors) => update({ usage: { detectors } })}
              />
            }
          />
        );
      case "advanced.whereModelsRun":
        return (
          <div className="space-y-4">
            {machines && machines.length > 1 ? (
              <SettingRow
                label="Analysis machine"
                description="Machine whose Pi key is used for AI Gateway calls."
                stackNarrow
                control={
                  <SettingsPicker
                    label="Analysis machine"
                    value={prefs.advanced.hostId}
                    options={machineOptions}
                    onChange={(hostId) => update({ advanced: { hostId } })}
                    className="w-56"
                  />
                }
              />
            ) : null}
            <SettingRow
              label="Worker project"
              description="Where Workstreams' own background threads run when a model call runs as a BB thread."
              stackNarrow
              control={
                <SettingsPicker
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
        return (
          <SettingRow
            label="Todos"
            description={
              prefs.todos.enabled
                ? "Experimental. Shows the Todos tab and Up Next quick-add, ranks todos in Up Next, and enables the WorkstreamsTodo tool and CLI. New sessions pick up changes."
                : "Experimental. Off: hides todo UI, leaves todos out of Up Next, and disables the WorkstreamsTodo tool and CLI."
            }
            control={
              <SettingSwitch
                size="sm"
                label="Todos"
                checked={prefs.todos.enabled}
                onChange={(enabled) => update({ todos: { enabled } })}
              />
            }
          />
        );
      case "advanced.debugRecord":
        return (
          <SettingRow
            label="Record model traces"
            description="Saves each model call's prompt, reasoning, and response, redacting common secrets, for 7 days."
            control={
              <SettingSwitch
                size="sm"
                label="Record model traces"
                checked={prefs.advanced.debugRecord}
                onChange={(debugRecord) =>
                  update({ advanced: { debugRecord } })
                }
              />
            }
          />
        );
      case "advanced.debugUi":
        return (
          <SettingRow
            label="Debug UI"
            description="Shows inspection buttons, trace filters, and debug tabs across Workstreams."
            control={
              <SettingSwitch
                size="sm"
                label="Debug UI"
                checked={prefs.advanced.debugUi}
                onChange={(debugUi) => update({ advanced: { debugUi } })}
              />
            }
          />
        );
      default:
        return null;
    }
  };

  const seenSections = new Set<SettingsSectionId>();

  return (
    <div className="space-y-4">
      <SettingsSaveError error={error} />
      <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
        <span>
          {matches.length === 1
            ? "1 matching setting"
            : `${matches.length} matching settings`}
        </span>
        <Button type="button" variant="ghost" size="sm" onClick={onClear}>
          Clear filters
        </Button>
      </div>

      {matches.length === 0 ? (
        <div className="flex flex-col items-center gap-3 py-10 text-center text-sm text-muted-foreground">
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
              aria-label={`${sectionTitle}: ${bucket.group}`}
              className="space-y-1.5"
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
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
                <SectionRows compact={compactCard}>
                  {bucket.items.map((item) => (
                    <div key={item.id}>{renderItem(item)}</div>
                  ))}
                </SectionRows>
              )}
            </section>
          );
        })
      )}
    </div>
  );
}
