import { useEffect, useState, type ReactNode } from "react";
import { experimental_useSidebarThreads, useRpc } from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import type { RpcContract } from "../../server/contract.ts";
import {
  ARCHIVED_LIMIT,
  RECENT_LIMIT,
  SNOOZED_LIMIT,
  UP_NEXT_SHOWN,
  type Prefs,
  type PrefsPatch,
} from "../../domain/prefs.ts";
import type { UpNextFreshWindow } from "../../domain/upNext.ts";
import { workstreamPath } from "../../domain/workstream-path.ts";
import { takesThreads, type Workstream } from "../../domain/workstreams.ts";
import { usePrefs } from "../prefs.ts";
import { SelectField } from "../SelectField.tsx";
import { SnoozeIcon } from "../snooze/icons.tsx";
import { PullRequestWakeEvents } from "../snooze/SnoozeSettings.tsx";
import { ColorSettings } from "./ColorSettings.tsx";
import { ModelField } from "./ModelField.tsx";
import {
  SidebarPreview,
  type PreviewSectionEdit,
  type PreviewSectionId,
} from "./SidebarPreview.tsx";
import { SpinnerSettings } from "./SpinnerSettings.tsx";
import {
  ChoiceDropdown,
  CompactSettingRow,
  SectionRows,
  SegmentedControl,
  SettingRow,
  SettingSwitch,
  SettingsDisclosure,
  SettingsGroup,
  SettingsPicker,
  Stepper,
} from "./ui.tsx";

export function useFeaturePrefs() {
  const { prefs, save } = usePrefs();
  const [error, setError] = useState<string | null>(null);
  const update = (patch: PrefsPatch) => {
    setError(null);
    void save(patch).catch((cause) => {
      setError(
        cause instanceof Error ? cause.message : "Couldn't save setting.",
      );
    });
  };
  return { prefs, update, error };
}

export function useConnectedMachines() {
  const rpc = useRpc<RpcContract>();
  const [machines, setMachines] = useState<
    { id: string; name: string }[] | null
  >(null);
  useEffect(() => {
    let active = true;
    void rpc
      .call("machines", null)
      .then(({ machines: connected }) => {
        if (active) setMachines(connected);
      })
      .catch(() => {
        if (active) setMachines([]);
      });
    return () => {
      active = false;
    };
  }, [rpc]);
  return machines;
}

export const FRESH_WINDOW_OPTIONS: readonly {
  value: UpNextFreshWindow;
  label: string;
}[] = [
  { value: "off", label: "Don't prioritize" },
  { value: "1h", label: "Last hour" },
  { value: "6h", label: "Last 6 hours" },
  { value: "12h", label: "Last 12 hours" },
  { value: "1d", label: "Last day" },
  { value: "3d", label: "Last 3 days" },
  { value: "7d", label: "Last week" },
];

/** How the large title hands off to the minimized one, and what each looks like. */
export const TITLE_TRANSITIONS = [
  {
    value: "fade",
    label: "Fade",
    description:
      "The large heading gently moves back as the minimized title rises into place.",
  },
  {
    value: "scroll",
    label: "Scroll",
    description: "Both copies slide past each other as you scroll.",
  },
  {
    value: "morph",
    label: "Morph",
    description: "One title travels to the title bar, shrinking as it goes.",
  },
  {
    value: "stagger",
    label: "Stagger",
    description: "Each line slides away, then the next slides in behind it.",
  },
  {
    value: "flip",
    label: "Flip",
    description: "Each line turns edge-on and the minimized lines turn in.",
  },
  {
    value: "rack",
    label: "Rack focus",
    description:
      "The large title blurs out as the minimized title sharpens in.",
  },
  {
    value: "cascade",
    label: "Cascade",
    description:
      "Letters rise away one after another and the new title follows.",
  },
] as const;

/**
 * What the debug UI shows, one row per surface. Each switch is a `debug*`
 * preference beside `debugUi`; only this list decides which of them exists,
 * so a surface that is retired leaves the settings here.
 */
export const DEBUG_SURFACES: readonly {
  key: keyof Omit<
    Prefs["advanced"],
    | "hostId"
    | "workerProjectId"
    | "debugRecord"
    | "debugUi"
    | "debugProjectId"
    | "debugWorkstreamId"
  >;
  label: string;
}[] = [
  { key: "debugInspect", label: "Inspect trace buttons" },
  { key: "debugDiscuss", label: "Debug thread buttons" },
  { key: "debugFeedback", label: "Feedback composer" },
  { key: "debugActivity", label: "Model traces in Activity" },
  { key: "debugComposer", label: "Composer routing diagnostics" },
  { key: "debugThreadInfo", label: "Thread Info and context card" },
];

export const COUNT_VISIBILITY_OPTIONS = [
  { value: "always", label: "Always" },
  { value: "collapsed", label: "When collapsed" },
  { value: "never", label: "Never" },
] as const;

const THREAD_UNIT = ["thread", "threads"] as const;

export function SidebarSettings({ heading }: { heading?: string } = {}) {
  const { prefs, update, error } = useFeaturePrefs();
  const [editedSection, setEditedSection] = useState<PreviewSectionEdit | null>(
    null,
  );
  if (!prefs) return <Loading />;

  const markEdited = (section: PreviewSectionId) =>
    setEditedSection((current) => ({
      section,
      seq: (current?.seq ?? 0) + 1,
    }));

  const updateSidebar = (
    patch: Partial<Prefs["sidebar"]>,
    section?: PreviewSectionId,
  ) => {
    update({ sidebar: patch });
    if (section) markEdited(section);
  };

  const sectionRow = ({
    id,
    label,
    checked,
    onToggle,
    count,
    min,
    max,
    stepperLabel,
    onCountChange,
  }: {
    id: PreviewSectionId;
    label: string;
    checked: boolean;
    onToggle: (next: boolean) => void;
    count: number;
    min: number;
    max: number;
    stepperLabel: string;
    onCountChange: (next: number) => void;
  }) => (
    <div className="flex min-h-8 items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        <p
          className={
            checked
              ? "w-24 shrink-0 truncate text-sm text-foreground transition-colors duration-150"
              : "w-24 shrink-0 truncate text-sm text-muted-foreground transition-colors duration-150"
          }
        >
          {label}
        </p>
        <SettingSwitch
          size="sm"
          label={label}
          checked={checked}
          onChange={(next) => {
            onToggle(next);
            if (next) markEdited(id);
          }}
        />
      </div>
      <div
        data-section-stepper-slot={id}
        data-visible={checked ? "true" : "false"}
        aria-hidden={!checked || undefined}
        inert={!checked}
        className="ws-section-stepper-slot flex shrink-0 items-center"
      >
        <Stepper
          size="sm"
          label={stepperLabel}
          unit={THREAD_UNIT}
          value={count}
          min={min}
          max={max}
          onChange={(next) => {
            onCountChange(next);
            markEdited(id);
          }}
        />
      </div>
    </div>
  );

  const detailRow = <V extends string>(
    label: string,
    value: V,
    options: readonly { value: V; label: string }[],
    onChange: (value: V) => void,
  ) => (
    <div className="flex min-h-8 items-center justify-between gap-3 @max-[24rem]/settings:flex-col @max-[24rem]/settings:items-start @max-[24rem]/settings:gap-1.5">
      <p className="min-w-0 text-sm text-foreground">{label}</p>
      <div className="shrink-0 @max-[24rem]/settings:w-full">
        <SegmentedControl
          compact
          label={label}
          value={value}
          options={options}
          onChange={onChange}
        />
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      <SettingsSaveError error={error} />
      <div className="flex flex-col gap-10 @min-[44rem]/settings:flex-row @min-[44rem]/settings:items-start @min-[44rem]/settings:justify-between">
        <div className="min-w-0 flex-1 @min-[44rem]/settings:max-w-sm">
          {heading ? (
            <h3 className="mb-4 text-[15px] font-semibold leading-6 tracking-tight text-foreground">
              {heading}
            </h3>
          ) : null}
          <div className="space-y-7">
            <section aria-label="Sections">
              <div className="mb-2 flex items-baseline justify-between gap-3">
                <h4 className="text-xs font-medium text-muted-foreground">
                  Sections
                </h4>
                <span className="text-xs text-muted-foreground">
                  Before Show more
                </span>
              </div>
              <div className="space-y-1.5">
                {sectionRow({
                  id: "up-next",
                  label: "Up Next",
                  checked: prefs.sidebar.showUpNext,
                  onToggle: (showUpNext) => updateSidebar({ showUpNext }),
                  count: prefs.upNext.shown,
                  min: UP_NEXT_SHOWN.min,
                  max: UP_NEXT_SHOWN.max,
                  stepperLabel: "Up Next threads shown",
                  onCountChange: (shown) => update({ upNext: { shown } }),
                })}
                {sectionRow({
                  id: "recent",
                  label: "Recents",
                  checked: prefs.sidebar.showRecent,
                  onToggle: (showRecent) => updateSidebar({ showRecent }),
                  count: prefs.sidebar.recentLimit,
                  min: RECENT_LIMIT.min,
                  max: RECENT_LIMIT.max,
                  stepperLabel: "recent threads shown",
                  onCountChange: (recentLimit) =>
                    updateSidebar({ recentLimit }),
                })}
                <div className="flex min-h-8 items-center justify-between gap-3">
                  <p className="min-w-0 flex-1 truncate text-sm text-foreground">
                    Workstreams
                  </p>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    Always shown
                  </span>
                </div>
                {sectionRow({
                  id: "archived",
                  label: "Archived",
                  checked: prefs.sidebar.showArchived,
                  onToggle: (showArchived) => updateSidebar({ showArchived }),
                  count: prefs.sidebar.archivedLimit,
                  min: ARCHIVED_LIMIT.min,
                  max: ARCHIVED_LIMIT.max,
                  stepperLabel: "archived threads shown",
                  onCountChange: (archivedLimit) =>
                    updateSidebar({ archivedLimit }),
                })}
                {sectionRow({
                  id: "snoozed",
                  label: "Snoozed",
                  checked: prefs.sidebar.showSnoozed,
                  onToggle: (showSnoozed) => updateSidebar({ showSnoozed }),
                  count: prefs.sidebar.snoozedLimit,
                  min: SNOOZED_LIMIT.min,
                  max: SNOOZED_LIMIT.max,
                  stepperLabel: "snoozed threads shown",
                  onCountChange: (snoozedLimit) =>
                    updateSidebar({ snoozedLimit }),
                })}
              </div>
            </section>

            <section aria-label="Row details">
              <h4 className="mb-2 text-xs font-medium text-muted-foreground">
                Row details
              </h4>
              <div className="space-y-2">
                {detailRow(
                  "Rows",
                  prefs.sidebar.rows,
                  [
                    { value: "compact", label: "Compact" },
                    { value: "full", label: "Full" },
                  ],
                  (rows) => updateSidebar({ rows }),
                )}
                {detailRow(
                  "Timestamp",
                  prefs.sidebar.timestamps,
                  [
                    { value: "show", label: "Always" },
                    { value: "hover", label: "On hover" },
                    { value: "hide", label: "Never" },
                  ],
                  (timestamps) => updateSidebar({ timestamps }),
                )}
                {detailRow(
                  "Thread count",
                  prefs.sidebar.threadCount,
                  COUNT_VISIBILITY_OPTIONS,
                  (threadCount) => updateSidebar({ threadCount }),
                )}
                {detailRow(
                  "Threads that need you",
                  prefs.sidebar.needsYouCount,
                  COUNT_VISIBILITY_OPTIONS,
                  (needsYouCount) => updateSidebar({ needsYouCount }),
                )}
              </div>
            </section>

            <section aria-label="Home screen">
              <h4 className="mb-2 text-xs font-medium text-muted-foreground">
                Home screen
              </h4>
              <SettingRow
                label="Up Next and workstreams on phones"
                description="Replaces BB's Recent list on a phone's Home screen with Up Next over your threads by workstream."
                control={
                  <SettingSwitch
                    size="sm"
                    label="Up Next and workstreams on phones"
                    checked={prefs.sidebar.phoneHome}
                    onChange={(phoneHome) => updateSidebar({ phoneHome })}
                  />
                }
              />
            </section>
          </div>
        </div>

        <div className="w-full max-w-72 shrink-0 @max-[24rem]/settings:max-w-none @min-[44rem]/settings:sticky @min-[44rem]/settings:top-4 @min-[44rem]/settings:w-72">
          <h4
            className={
              heading
                ? "mb-1.5 pt-1 text-xs leading-4 font-medium text-muted-foreground"
                : "mb-1.5 text-xs leading-4 font-medium text-muted-foreground"
            }
          >
            Preview
          </h4>
          <SidebarPreview
            sidebar={prefs.sidebar}
            upNextShown={prefs.upNext.shown}
            editedSection={editedSection}
          />
        </div>
      </div>
    </div>
  );
}

/**
 * Which threads Up Next lists, how many rows it shows before Show more, and
 * what comes first. The same order draws the sidebar, the phone Home screen,
 * the queue, and the next Up Next command (see `selectUpNext`).
 *
 * Independent of whether Up Next is shown in the sidebar, so hiding the
 * sidebar band never disables or dims these settings.
 */
export function UpNextSettings() {
  const { prefs, update, error } = useFeaturePrefs();
  if (!prefs) return <Loading />;
  const fillDescription = prefs.upNext.fill
    ? "Threads you have already read fill the rows left after the ones that need your answer or review."
    : "Skips threads you have read that don't need your answer or review.";
  const unreadDescription = prefs.upNext.unreadFirst
    ? "Unread threads come before read ones."
    : "Every thread ranks by what it needs from you, so a read question can come before an unread review.";
  const window = FRESH_WINDOW_OPTIONS.find(
    (option) => option.value === prefs.upNext.freshWindow,
  );
  const withinWindow = prefs.upNext.unreadFirst
    ? "unread threads come first, then the ones that need your answer or review."
    : "threads rank by what they need from you.";
  const freshDescription =
    window && window.value !== "off"
      ? `Threads whose turn ended in the ${window.label.toLowerCase()} come before older ones. Inside that group, ${withinWindow}`
      : "Threads keep their place, however recently their turn ended.";
  const advanceToggleDescription = prefs.upNext.showAdvanceToggle
    ? "Shows the Auto switch in the Up Next header to toggle advancing to the next Up Next thread after you start a thread, send a message, or submit a card."
    : "Hides the Auto switch in the Up Next header and keeps the current thread open after you start a thread, send a message, or submit a card.";
  const protectWaitingDescription = prefs.upNext.protectWaiting
    ? "Keeps unposted reviews, staged handoffs, and stalled unblocks in Up Next even after a glance, and promotes them once they have waited 15–30 minutes."
    : "Ranks every thread only by read state, status, and latest turn end.";
  return (
    <div className="space-y-4">
      <SettingsSaveError error={error} />
      <SettingsGroup title="Rows & controls">
        <SectionRows>
          <SettingRow
            label="Threads shown"
            description="How many rows Up Next shows before Show more, across the sidebar, phone Home, and Queue."
            control={
              <Stepper
                size="sm"
                label="threads shown"
                unit={THREAD_UNIT}
                value={prefs.upNext.shown}
                min={UP_NEXT_SHOWN.min}
                max={UP_NEXT_SHOWN.max}
                onChange={(shown) => update({ upNext: { shown } })}
              />
            }
          />
          <SettingRow
            label="Show read threads"
            description={fillDescription}
            control={
              <SettingSwitch
                size="sm"
                label="Show read threads"
                checked={prefs.upNext.fill}
                onChange={(next) => update({ upNext: { fill: next } })}
              />
            }
          />
          <SettingRow
            label="Show Auto toggle"
            description={advanceToggleDescription}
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
        </SectionRows>
      </SettingsGroup>
      <SettingsGroup title="Ranking">
        <SectionRows>
          <SettingRow
            label="Prioritize unread threads"
            description={unreadDescription}
            control={
              <SettingSwitch
                size="sm"
                label="Prioritize unread threads"
                checked={prefs.upNext.unreadFirst}
                onChange={(unreadFirst) => update({ upNext: { unreadFirst } })}
              />
            }
          />
          <SettingRow
            label="Prioritize recent threads"
            description={freshDescription}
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
          <SettingRow
            label="Keep waiting handoffs in Up Next"
            description={protectWaitingDescription}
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
        </SectionRows>
      </SettingsGroup>
    </div>
  );
}

export function WorkingIndicatorSettings() {
  return (
    <SectionRows>
      <div className="min-w-0">
        <p className="text-xs leading-relaxed text-muted-foreground">
          How a working thread is marked in the sidebar.
        </p>
        <div className="mt-3">
          <SpinnerSettings />
        </div>
      </div>
    </SectionRows>
  );
}

export function StyleSettings({
  colorsOpen,
  onColorsOpenChange,
}: {
  colorsOpen?: boolean;
  onColorsOpenChange?: (open: boolean) => void;
} = {}) {
  return (
    <div className="space-y-4">
      <SettingsGroup title="Working indicator">
        <WorkingIndicatorSettings />
      </SettingsGroup>
      <SettingsGroup title="Colors">
        <ColorSettings
          tokensOpen={colorsOpen}
          onTokensOpenChange={onColorsOpenChange}
        />
      </SettingsGroup>
    </div>
  );
}

export function ActionButtonsMatrix({
  prefs,
  update,
}: {
  prefs: Prefs;
  update: (patch: PrefsPatch) => void;
}) {
  const actionRow = (
    label: string,
    icon: ReactNode,
    titleBar: { checked: boolean; onChange: (checked: boolean) => void },
    rowHover: { checked: boolean; onChange: (checked: boolean) => void },
  ) => (
    <div className="grid min-h-8 grid-cols-[minmax(0,1fr)_5rem_5rem] items-center gap-3">
      <div className="flex min-w-0 items-center gap-2 text-sm text-foreground">
        {icon}
        <span className="truncate">{label}</span>
      </div>
      <div className="flex justify-center">
        <SettingSwitch
          size="sm"
          label={`${label} in title bar`}
          checked={titleBar.checked}
          onChange={titleBar.onChange}
        />
      </div>
      <div className="flex justify-center">
        <SettingSwitch
          size="sm"
          label={`${label} on row hover`}
          checked={rowHover.checked}
          onChange={rowHover.onChange}
        />
      </div>
    </div>
  );
  return (
    <>
      <div className="grid grid-cols-[minmax(0,1fr)_5rem_5rem] items-center gap-3 pb-1 text-[11px] font-medium text-muted-foreground">
        <span />
        <span className="text-center">Title bar</span>
        <span className="text-center">Row hover</span>
      </div>
      {actionRow(
        "Pin",
        <Icon
          name="Pin"
          className="size-3.5 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />,
        {
          checked: prefs.threads.showPinButton,
          onChange: (showPinButton) => update({ threads: { showPinButton } }),
        },
        {
          checked: prefs.threads.showRowPinButton,
          onChange: (showRowPinButton) =>
            update({ threads: { showRowPinButton } }),
        },
      )}
      {actionRow(
        "Snooze",
        <SnoozeIcon className="size-3.5 shrink-0 text-muted-foreground" />,
        {
          checked: prefs.threads.showSnoozeButton,
          onChange: (showSnoozeButton) =>
            update({ threads: { showSnoozeButton } }),
        },
        {
          checked: prefs.threads.showRowSnoozeButton,
          onChange: (showRowSnoozeButton) =>
            update({ threads: { showRowSnoozeButton } }),
        },
      )}
      {actionRow(
        "Archive",
        <Icon
          name="Archive"
          className="size-3.5 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />,
        {
          checked: prefs.threads.showArchiveButton,
          onChange: (showArchiveButton) =>
            update({ threads: { showArchiveButton } }),
        },
        {
          checked: prefs.threads.showRowArchiveButton,
          onChange: (showRowArchiveButton) =>
            update({ threads: { showRowArchiveButton } }),
        },
      )}
    </>
  );
}

export function ThreadsSettings({
  headingMotionOpen,
  defaultHeadingMotionOpen = false,
  onHeadingMotionOpenChange,
}: {
  headingMotionOpen?: boolean;
  defaultHeadingMotionOpen?: boolean;
  onHeadingMotionOpenChange?: (open: boolean) => void;
} = {}) {
  const { prefs, update, error } = useFeaturePrefs();
  const { status: projectStatus, projects } = experimental_useSidebarThreads();
  if (!prefs) return <Loading />;

  const minimizing = prefs.threads.headingScroll === "minimize";
  const transitionOption = TITLE_TRANSITIONS.find(
    (option) => option.value === prefs.threads.headingTransition,
  );
  const motionSummary =
    prefs.threads.headingTransition === "fade"
      ? "Fade"
      : `${transitionOption?.label ?? "Fade"}, ${
          prefs.threads.headingHandoff === "direct" ? "Direct" : "Latch"
        }`;

  const defaultProjectOptions = [
    { value: "", label: "No project" },
    ...projects
      .filter((project) => !project.isPersonal)
      .map((project) => ({ value: project.id, label: project.name })),
    ...(prefs.newWork.defaultProjectId &&
    !projects.some((project) => project.id === prefs.newWork.defaultProjectId)
      ? [
          {
            value: prefs.newWork.defaultProjectId,
            label: "Unavailable project",
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-4">
      <SettingsSaveError error={error} />
      <SettingsGroup title="New threads">
        <SectionRows>
          <SettingRow
            label="Name and organize as you write"
            description="Preview a new thread's workstream in the composer after you pause typing, using the thread model. Sending the previewed draft reuses that result without a second call."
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
          <SettingRow
            label="Default project"
            description="Project used when starting a thread from a workstream's ＋ button if no project is set on the workstream and its open threads don't share one."
            stackNarrow
            control={
              <SettingsPicker
                label="Default project"
                value={prefs.newWork.defaultProjectId}
                options={defaultProjectOptions}
                placeholder={
                  projectStatus === "loading"
                    ? "Loading projects…"
                    : "Choose a project"
                }
                onChange={(defaultProjectId) =>
                  update({ newWork: { defaultProjectId } })
                }
                disabled={projectStatus !== "ready"}
                className="w-56"
              />
            }
          />
        </SectionRows>
      </SettingsGroup>

      <SettingsGroup title="Titles & organizing">
        <SectionRows>
          <SettingRow
            label="Keep titles current"
            description="Title new threads promptly and update titles to follow their current substantive focus. Titles you edit outside Workstreams stay fixed until you clear them."
            control={
              <SettingSwitch
                size="sm"
                label="Keep titles current"
                checked={prefs.threads.autoTitle}
                onChange={(autoTitle) => update({ threads: { autoTitle } })}
              />
            }
          />
          <ModelField
            label="Thread model"
            description="Fast per-thread model: titles new threads, chooses workstreams (including composer previews and group moves), settles turn-end goals and fallback status, checks category fit, and judges waiting subagents."
            choice={prefs.analysis.model}
            onChange={(model) => update({ analysis: { model } })}
          />
          <div className="space-y-4 border-t border-border/60 pt-4">
            <ModelField
              label="Organize model"
              description="Suggests changes to your workstreams and groups (including splits) for you to accept or decline, and arranges busy workstreams into categories. Categories update on their own even when suggestions are off."
              choice={prefs.organize.model}
              onChange={(model) => update({ organize: { model } })}
              enabled={{
                checked: prefs.organize.suggestions,
                onChange: (suggestions) =>
                  update({ organize: { suggestions } }),
              }}
            />
          </div>
        </SectionRows>
      </SettingsGroup>

      <SettingsGroup title="Action buttons">
        <SectionRows compact>
          <ActionButtonsMatrix prefs={prefs} update={update} />
        </SectionRows>
      </SettingsGroup>

      <SettingsGroup title="Heading">
        <SectionRows>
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
          {minimizing ? (
            <SettingRow
              label="Title alignment"
              description="Place the minimized title's slot at the left or middle of the title bar. The workstream name and title stay left aligned."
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
          ) : null}
          {minimizing ? (
            <SettingsDisclosure
              title="Transition and motion"
              summary={motionSummary}
              open={headingMotionOpen}
              defaultOpen={defaultHeadingMotionOpen}
              onOpenChange={onHeadingMotionOpenChange}
            >
              <SettingRow
                label="Title transition"
                description={transitionOption?.description}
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
            </SettingsDisclosure>
          ) : null}
        </SectionRows>
      </SettingsGroup>

      <SettingsGroup title="Context card">
        <SectionRows>
          <SettingRow
            label="Show workstream and similar threads in context card"
            description="Adds the thread's assigned workstream and a foldable Similar threads list to BB's thread context card."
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
        </SectionRows>
      </SettingsGroup>
    </div>
  );
}

/**
 * GitHub & pull-request settings unified in one section: agent default
 * watching, sidebar row badges, and PR snooze wake events (synced with Snooze).
 */
export function GitHubSettings() {
  const { prefs, update, error } = useFeaturePrefs();
  if (!prefs) return <Loading />;
  return (
    <div className="space-y-4">
      <SettingsSaveError error={error} />
      <SettingsGroup title="Tracking & display">
        <SectionRows>
          <SettingRow
            label="Watch opened and reviewed pull requests"
            description={
              prefs.pullRequests.watchByDefault
                ? "Tells agents to watch open pull requests they create, contribute to, or submit a review on with WatchPullRequest, leaving unrelated pull requests they only read or cite unwatched unless you ask. New sessions pick up changes."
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
        </SectionRows>
      </SettingsGroup>
      <SettingsGroup title="Wake snoozed threads on pull request updates">
        <PullRequestWakeEvents />
      </SettingsGroup>
    </div>
  );
}

export function AdvancedSettings() {
  const { prefs, update, error } = useFeaturePrefs();
  const { status: projectStatus, projects } = experimental_useSidebarThreads();
  const machines = useConnectedMachines();
  const rpc = useRpc<RpcContract>();
  const [workstreams, setWorkstreams] = useState<readonly Workstream[] | null>(
    null,
  );
  useEffect(() => {
    let active = true;
    void rpc
      .call("tree", null)
      .then((result) => {
        if (active) setWorkstreams(result.workstreams);
      })
      .catch(() => {
        if (active) setWorkstreams([]);
      });
    return () => {
      active = false;
    };
  }, [rpc]);
  if (!prefs) return <Loading />;

  const machineOptions = [
    { value: "", label: "Only connected machine" },
    ...(machines?.map((machine) => ({
      value: machine.id,
      label: machine.name,
    })) ?? []),
  ];
  const workerProjectOptions = [
    { value: "", label: "First project" },
    ...projects
      .filter((project) => !project.isPersonal)
      .map((project) => ({ value: project.id, label: project.name })),
  ];
  const debugProjectOptions = [
    { value: "", label: "Automatic" },
    ...projects
      .filter((project) => !project.isPersonal)
      .map((project) => ({ value: project.id, label: project.name })),
  ];
  const leafWorkstreams = (workstreams ?? []).filter((ws) =>
    takesThreads(ws.id, workstreams ?? []),
  );
  const debugWorkstreamOptions = [
    { value: "", label: "Automatic" },
    ...leafWorkstreams
      .map((ws) => ({
        value: ws.id,
        label: workstreamPath(ws.id, workstreams ?? []),
      }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  ];

  return (
    <div className="space-y-4">
      <SettingsSaveError error={error} />
      <SettingsGroup title="Where models run">
        <SectionRows>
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
                  placeholder="Use any connected machine"
                  onChange={(hostId) => update({ advanced: { hostId } })}
                  className="w-56"
                />
              }
            />
          ) : null}
          <SettingRow
            label="Worker project"
            description="Where Workstreams' own background threads run when a model call runs as a BB thread. First project uses the first project BB lists."
            stackNarrow
            control={
              <SettingsPicker
                label="Worker project"
                value={prefs.advanced.workerProjectId}
                options={workerProjectOptions}
                placeholder={
                  projectStatus === "loading"
                    ? "Loading projects…"
                    : "Choose a project"
                }
                onChange={(workerProjectId) =>
                  update({ advanced: { workerProjectId } })
                }
                disabled={projectStatus !== "ready"}
                className="w-56"
              />
            }
          />
        </SectionRows>
      </SettingsGroup>

      <SettingsGroup title="Experimental">
        <SectionRows>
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
        </SectionRows>
      </SettingsGroup>

      <SettingsGroup title="Diagnostics">
        {/* slop-ok: 2 every Workstreams settings section draws this card, and BB
            frames its own settings the same way */}
        <SectionRows>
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
          {prefs.advanced.debugUi ? (
            <div className="space-y-4 border-t border-border/60 pt-3">
              <div className="space-y-1">
                <p className="mb-1 text-xs font-medium text-muted-foreground">
                  Debug surfaces
                </p>
                {DEBUG_SURFACES.map((surface) => (
                  <CompactSettingRow
                    key={surface.key}
                    label={surface.label}
                    control={
                      <SettingSwitch
                        size="sm"
                        label={surface.label}
                        checked={prefs.advanced[surface.key]}
                        onChange={(checked) =>
                          update({
                            advanced: { [surface.key]: checked },
                          })
                        }
                      />
                    }
                  />
                ))}
              </div>
              <SettingRow
                label="Debug threads project"
                description="Where a debug or feedback thread starts, so its agent can read Workstreams' code. Automatic picks bb-plugin-workstreams when present, else the worker project."
                stackNarrow
                control={
                  <SettingsPicker
                    label="Debug threads project"
                    value={prefs.advanced.debugProjectId}
                    options={debugProjectOptions}
                    placeholder={
                      projectStatus === "loading"
                        ? "Loading projects…"
                        : "Choose a project"
                    }
                    onChange={(debugProjectId) =>
                      update({ advanced: { debugProjectId } })
                    }
                    disabled={projectStatus !== "ready"}
                    className="w-56"
                  />
                }
              />
              <SettingRow
                label="Debug threads workstream"
                description="Which workstream a feedback thread is placed in. Automatic picks the workstream linked to the debug project."
                stackNarrow
                control={
                  <SettingsPicker
                    label="Debug threads workstream"
                    value={prefs.advanced.debugWorkstreamId}
                    options={debugWorkstreamOptions}
                    placeholder={
                      workstreams === null
                        ? "Loading workstreams…"
                        : "Choose a workstream"
                    }
                    onChange={(debugWorkstreamId) =>
                      update({ advanced: { debugWorkstreamId } })
                    }
                    disabled={workstreams === null}
                    className="w-56"
                  />
                }
              />
            </div>
          ) : null}
        </SectionRows>
      </SettingsGroup>
    </div>
  );
}

export function SettingsSaveError({ error }: { error: string | null }) {
  return error ? (
    <p role="alert" className="text-sm text-destructive">
      {error}
    </p>
  ) : null;
}

function Loading() {
  return <p className="text-xs text-muted-foreground">Loading settings…</p>;
}
