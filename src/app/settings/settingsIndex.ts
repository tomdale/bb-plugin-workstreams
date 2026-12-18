/**
 * Declarative index of every Workstreams setting for live cross-section
 * search, the Modified filter, and section jump links.
 */
import { DEFAULT_COLORS, COLOR_TOKENS } from "../../domain/colors.ts";
import { parsePrefs, type Prefs } from "../../domain/prefs.ts";
import {
  DEFAULT_PRESENTATION_MODEL,
  type PresentationPrefs,
} from "../../domain/postTurn/prefs.ts";
import { parseRecapPrefs, type RecapPrefs } from "../../domain/recapPrefs.ts";
import { DEFAULT_SNOOZE_PREFS, type SnoozePrefs } from "../../domain/snooze.ts";
import { DEFAULT_SPINNER, type SpinnerStyle } from "../../domain/spinner.ts";
import { WAKE_EVENTS } from "../../domain/wake.ts";

export const SETTINGS_SECTIONS = [
  { id: "sidebar", label: "Sidebar" },
  { id: "up-next", label: "Up Next" },
  { id: "threads", label: "Threads" },
  { id: "recaps", label: "Recaps" },
  { id: "github", label: "GitHub" },
  { id: "snooze", label: "Snooze" },
  { id: "style", label: "Style" },
  { id: "usage", label: "Usage" },
  { id: "advanced", label: "Advanced" },
] as const;

export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]["id"];

export type DisclosureKey = "headingMotion" | "wakeEvents" | "statusColors";

export type SettingsSnapshot = {
  prefs: Prefs | null;
  recap: RecapPrefs | null;
  presentation: PresentationPrefs | null;
  spinner: SpinnerStyle;
  snooze: SnoozePrefs | null;
};

type SettingIndexEntryShape = {
  readonly id: string;
  readonly section: SettingsSectionId;
  readonly group: string;
  readonly label: string;
  readonly keywords: string;
  readonly disclosure?: DisclosureKey;
  readonly isModified: (snapshot: SettingsSnapshot) => boolean;
};

const DEFAULT_PREFS = parsePrefs({});
const DEFAULT_RECAP = parseRecapPrefs({});

const sameJson = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

export const SETTINGS_INDEX = [
  // Sidebar
  {
    id: "sidebar.showUpNext",
    section: "sidebar",
    group: "Sections",
    label: "Up Next",
    keywords: "sidebar section queue top card",
    isModified: ({ prefs }) =>
      Boolean(
        prefs && prefs.sidebar.showUpNext !== DEFAULT_PREFS.sidebar.showUpNext,
      ),
  },
  {
    id: "sidebar.showRecent",
    section: "sidebar",
    group: "Sections",
    label: "Recents",
    keywords: "sidebar section recent limit count threads shown",
    isModified: ({ prefs }) =>
      Boolean(
        prefs &&
        (prefs.sidebar.showRecent !== DEFAULT_PREFS.sidebar.showRecent ||
          prefs.sidebar.recentLimit !== DEFAULT_PREFS.sidebar.recentLimit),
      ),
  },
  {
    id: "sidebar.showSnoozed",
    section: "sidebar",
    group: "Sections",
    label: "Snoozed",
    keywords: "sidebar section fold snooze limit count threads shown",
    isModified: ({ prefs }) =>
      Boolean(
        prefs &&
        (prefs.sidebar.showSnoozed !== DEFAULT_PREFS.sidebar.showSnoozed ||
          prefs.sidebar.snoozedLimit !== DEFAULT_PREFS.sidebar.snoozedLimit),
      ),
  },
  {
    id: "sidebar.showArchived",
    section: "sidebar",
    group: "Sections",
    label: "Archived",
    keywords: "sidebar section fold archive limit count threads shown",
    isModified: ({ prefs }) =>
      Boolean(
        prefs &&
        (prefs.sidebar.showArchived !== DEFAULT_PREFS.sidebar.showArchived ||
          prefs.sidebar.archivedLimit !== DEFAULT_PREFS.sidebar.archivedLimit),
      ),
  },
  {
    id: "sidebar.rows",
    section: "sidebar",
    group: "Row details",
    label: "Rows",
    keywords: "compact full density multi-line sidebar description",
    isModified: ({ prefs }) =>
      Boolean(prefs && prefs.sidebar.rows !== DEFAULT_PREFS.sidebar.rows),
  },
  {
    id: "sidebar.timestamps",
    section: "sidebar",
    group: "Row details",
    label: "Timestamp",
    keywords: "age time hover show hide sidebar",
    isModified: ({ prefs }) =>
      Boolean(
        prefs && prefs.sidebar.timestamps !== DEFAULT_PREFS.sidebar.timestamps,
      ),
  },
  {
    id: "sidebar.threadCount",
    section: "sidebar",
    group: "Row details",
    label: "Thread count",
    keywords: "workstream header count collapsed number",
    isModified: ({ prefs }) =>
      Boolean(
        prefs &&
        prefs.sidebar.threadCount !== DEFAULT_PREFS.sidebar.threadCount,
      ),
  },
  {
    id: "sidebar.needsYouCount",
    section: "sidebar",
    group: "Row details",
    label: "Threads that need you",
    keywords: "attention count blocked needs input pill header",
    isModified: ({ prefs }) =>
      Boolean(
        prefs &&
        prefs.sidebar.needsYouCount !== DEFAULT_PREFS.sidebar.needsYouCount,
      ),
  },
  {
    id: "sidebar.showCategoryHairlines",
    section: "sidebar",
    group: "Row details",
    label: "Category hairlines",
    keywords: "category heading divider rule line hairline sidebar",
    isModified: ({ prefs }) =>
      Boolean(
        prefs &&
        prefs.sidebar.showCategoryHairlines !==
          DEFAULT_PREFS.sidebar.showCategoryHairlines,
      ),
  },
  {
    id: "sidebar.phoneHome",
    section: "sidebar",
    group: "Home screen",
    label: "Up Next and workstreams on phones",
    keywords: "mobile phone home screen recent list ios android",
    isModified: ({ prefs }) =>
      Boolean(
        prefs && prefs.sidebar.phoneHome !== DEFAULT_PREFS.sidebar.phoneHome,
      ),
  },

  // Up Next
  {
    id: "upNext.shown",
    section: "up-next",
    group: "Rows & controls",
    label: "Threads shown",
    keywords: "up next rows count limit show more",
    isModified: ({ prefs }) =>
      Boolean(prefs && prefs.upNext.shown !== DEFAULT_PREFS.upNext.shown),
  },
  {
    id: "upNext.fill",
    section: "up-next",
    group: "Rows & controls",
    label: "Show read threads",
    keywords: "up next fill already read rows",
    isModified: ({ prefs }) =>
      Boolean(prefs && prefs.upNext.fill !== DEFAULT_PREFS.upNext.fill),
  },
  {
    id: "upNext.showAdvanceToggle",
    section: "up-next",
    group: "Rows & controls",
    label: "Show Auto toggle",
    keywords: "up next auto advance on send header switch",
    isModified: ({ prefs }) =>
      Boolean(
        prefs &&
        prefs.upNext.showAdvanceToggle !==
          DEFAULT_PREFS.upNext.showAdvanceToggle,
      ),
  },
  {
    id: "upNext.unreadFirst",
    section: "up-next",
    group: "Ranking",
    label: "Prioritize unread threads",
    keywords: "up next ranking order unread read urgency",
    isModified: ({ prefs }) =>
      Boolean(
        prefs && prefs.upNext.unreadFirst !== DEFAULT_PREFS.upNext.unreadFirst,
      ),
  },
  {
    id: "upNext.freshWindow",
    section: "up-next",
    group: "Ranking",
    label: "Prioritize recent threads",
    keywords: "up next fresh window hour day week recency ranking",
    isModified: ({ prefs }) =>
      Boolean(
        prefs && prefs.upNext.freshWindow !== DEFAULT_PREFS.upNext.freshWindow,
      ),
  },
  {
    id: "upNext.protectWaiting",
    section: "up-next",
    group: "Ranking",
    label: "Keep waiting handoffs in Up Next",
    keywords: "up next protect waiting review handoff unblock system one",
    isModified: ({ prefs }) =>
      Boolean(
        prefs &&
        prefs.upNext.protectWaiting !== DEFAULT_PREFS.upNext.protectWaiting,
      ),
  },

  // Threads (with co-located models)
  {
    id: "threads.organizeAsYouWrite",
    section: "threads",
    group: "New threads",
    label: "Name and organize as you write",
    keywords: "composer preview draft typing pause workstream",
    isModified: ({ prefs }) =>
      Boolean(
        prefs &&
        prefs.newWork.organizeAsYouWrite !==
          DEFAULT_PREFS.newWork.organizeAsYouWrite,
      ),
  },
  {
    id: "threads.defaultProjectId",
    section: "threads",
    group: "New threads",
    label: "Default project",
    keywords: "new thread plus button project fallback",
    isModified: ({ prefs }) =>
      Boolean(
        prefs &&
        prefs.newWork.defaultProjectId !==
          DEFAULT_PREFS.newWork.defaultProjectId,
      ),
  },
  {
    id: "threads.autoTitle",
    section: "threads",
    group: "Titles & organizing",
    label: "Keep titles current",
    keywords: "auto title rename focus turn end",
    isModified: ({ prefs }) =>
      Boolean(
        prefs && prefs.threads.autoTitle !== DEFAULT_PREFS.threads.autoTitle,
      ),
  },
  {
    id: "models.threadModel",
    section: "threads",
    group: "Titles & organizing",
    label: "Thread model",
    keywords:
      "model ai gateway llm title goal status workstream start turn end move into a group category fit",
    isModified: ({ prefs }) =>
      Boolean(
        prefs && !sameJson(prefs.analysis.model, DEFAULT_PREFS.analysis.model),
      ),
  },
  {
    id: "models.organizeModel",
    section: "threads",
    group: "Titles & organizing",
    label: "Organize model",
    keywords:
      "model ai gateway organize suggestions split merge rename categories cluster six threads",
    isModified: ({ prefs }) =>
      Boolean(
        prefs &&
        (prefs.organize.suggestions !== DEFAULT_PREFS.organize.suggestions ||
          !sameJson(prefs.organize.model, DEFAULT_PREFS.organize.model)),
      ),
  },
  {
    id: "arrivals.enabled",
    section: "threads",
    group: "Arrival notices",
    label: "Arrival notices",
    keywords:
      "arrival crown composer up next cue cues notice notification enter outside active work master",
    isModified: ({ prefs }) =>
      Boolean(
        prefs && prefs.arrivals.enabled !== DEFAULT_PREFS.arrivals.enabled,
      ),
  },
  {
    id: "arrivals.unseen",
    section: "threads",
    group: "Arrival notices",
    label: "Unseen background threads",
    keywords:
      "arrival crown unseen background automation workflow subagent started outside composer not viewed",
    isModified: ({ prefs }) =>
      Boolean(prefs && prefs.arrivals.unseen !== DEFAULT_PREFS.arrivals.unseen),
  },
  {
    id: "arrivals.unsnoozed",
    section: "threads",
    group: "Arrival notices",
    label: "Unsnoozed threads",
    keywords: "arrival crown unsnoozed snooze wake woke timer event",
    isModified: ({ prefs }) =>
      Boolean(
        prefs && prefs.arrivals.unsnoozed !== DEFAULT_PREFS.arrivals.unsnoozed,
      ),
  },
  {
    id: "arrivals.staleActive",
    section: "threads",
    group: "Arrival notices",
    label: "Stale threads with new activity",
    keywords: "arrival crown stale resurfaced unviewed new activity old",
    isModified: ({ prefs }) =>
      Boolean(
        prefs &&
        prefs.arrivals.staleActive !== DEFAULT_PREFS.arrivals.staleActive,
      ),
  },
  {
    id: "arrivals.staleHours",
    section: "threads",
    group: "Arrival notices",
    label: "Stale after (hours)",
    keywords: "arrival crown stale hours unviewed threshold days duration",
    isModified: ({ prefs }) =>
      Boolean(
        prefs &&
        prefs.arrivals.staleHours !== DEFAULT_PREFS.arrivals.staleHours,
      ),
  },
  {
    id: "threads.actions",
    section: "threads",
    group: "Action buttons",
    label: "Pin, Snooze, and Archive buttons",
    keywords: "title bar row hover pin snooze archive toolbar actions",
    isModified: ({ prefs }) =>
      Boolean(
        prefs &&
        (prefs.threads.showPinButton !== DEFAULT_PREFS.threads.showPinButton ||
          prefs.threads.showRowPinButton !==
            DEFAULT_PREFS.threads.showRowPinButton ||
          prefs.threads.showSnoozeButton !==
            DEFAULT_PREFS.threads.showSnoozeButton ||
          prefs.threads.showRowSnoozeButton !==
            DEFAULT_PREFS.threads.showRowSnoozeButton ||
          prefs.threads.showArchiveButton !==
            DEFAULT_PREFS.threads.showArchiveButton ||
          prefs.threads.showRowArchiveButton !==
            DEFAULT_PREFS.threads.showRowArchiveButton),
      ),
  },
  {
    id: "threads.headingScroll",
    section: "threads",
    group: "Heading",
    label: "Title on scroll",
    keywords: "sticky heading minimize float header scroll",
    isModified: ({ prefs }) =>
      Boolean(
        prefs &&
        prefs.threads.headingScroll !== DEFAULT_PREFS.threads.headingScroll,
      ),
  },
  {
    id: "threads.headingAlign",
    section: "threads",
    group: "Heading",
    label: "Title alignment",
    keywords: "heading left centered title bar",
    isModified: ({ prefs }) =>
      Boolean(
        prefs &&
        prefs.threads.headingAlign !== DEFAULT_PREFS.threads.headingAlign,
      ),
  },
  {
    id: "threads.headingTransition",
    section: "threads",
    group: "Heading",
    label: "Title transition",
    keywords:
      "fade scroll morph stagger flip rack focus cascade animation motion direct latch",
    disclosure: "headingMotion",
    isModified: ({ prefs }) =>
      Boolean(
        prefs &&
        (prefs.threads.headingTransition !==
          DEFAULT_PREFS.threads.headingTransition ||
          prefs.threads.headingHandoff !==
            DEFAULT_PREFS.threads.headingHandoff),
      ),
  },
  {
    id: "threads.showContextCard",
    section: "threads",
    group: "Context card",
    label: "Show workstream and similar threads in context card",
    keywords: "context card related threads sidebar panel",
    isModified: ({ prefs }) =>
      Boolean(
        prefs &&
        prefs.threads.showContextCard !== DEFAULT_PREFS.threads.showContextCard,
      ),
  },

  // Recaps
  {
    id: "recaps.card",
    section: "recaps",
    group: "Recap card",
    label: "End turns with a recap",
    keywords: "recap card layout full compact minimal preview summary tool",
    isModified: ({ recap }) =>
      Boolean(
        recap &&
        (recap.required !== DEFAULT_RECAP.required ||
          recap.layout !== DEFAULT_RECAP.layout),
      ),
  },
  {
    id: "recaps.enhanced",
    section: "recaps",
    group: "Enhanced responses",
    label: "Enhanced responses",
    keywords:
      "experimental document presentation model recap response thread agent presenter",
    isModified: ({ presentation }) =>
      Boolean(
        presentation &&
        (presentation.enabled ||
          presentation.mode === "thread" ||
          !sameJson(presentation.model, DEFAULT_PRESENTATION_MODEL)),
      ),
  },

  // GitHub
  {
    id: "github.watchByDefault",
    section: "github",
    group: "Tracking & display",
    label: "Watch opened and reviewed pull requests",
    keywords: "github pr pull request WatchPullRequest monitor review",
    isModified: ({ prefs }) =>
      Boolean(
        prefs &&
        prefs.pullRequests.watchByDefault !==
          DEFAULT_PREFS.pullRequests.watchByDefault,
      ),
  },
  {
    id: "github.showPullRequests",
    section: "github",
    group: "Tracking & display",
    label: "Show pull request badges in sidebar",
    keywords: "github pr pull request badge sidebar status checks",
    isModified: ({ prefs }) =>
      Boolean(
        prefs &&
        prefs.sidebar.showPullRequests !==
          DEFAULT_PREFS.sidebar.showPullRequests,
      ),
  },
  {
    id: "github.prWakeEvents",
    section: "github",
    group: "Wake snoozed threads on pull request updates",
    label: "Pull request wake events",
    keywords:
      "github pr pull request snooze wake changes requested checks failed ready to merge",
    isModified: ({ snooze }) =>
      Boolean(
        snooze &&
        WAKE_EVENTS.some(
          (event) =>
            event.group === "pr" &&
            snooze.events[event.id] !== DEFAULT_SNOOZE_PREFS.events[event.id],
        ),
      ),
  },

  // Snooze
  {
    id: "snooze.presets",
    section: "snooze",
    group: "Presets",
    label: "Snooze presets",
    keywords: "snooze menu duration tomorrow morning default reorder",
    isModified: ({ snooze }) =>
      Boolean(
        snooze &&
        (snooze.default !== DEFAULT_SNOOZE_PREFS.default ||
          !sameJson(snooze.presets, DEFAULT_SNOOZE_PREFS.presets)),
      ),
  },
  {
    id: "snooze.events",
    section: "snooze",
    group: "Wake events",
    label: "Wake events",
    keywords:
      "snooze wake thread child pull request pr github blocked failed complete needs input checks changes requested ready to merge",
    disclosure: "wakeEvents",
    isModified: ({ snooze }) =>
      Boolean(snooze && !sameJson(snooze.events, DEFAULT_SNOOZE_PREFS.events)),
  },

  // Style
  {
    id: "style.spinner",
    section: "style",
    group: "Working indicator",
    label: "Working indicator",
    keywords:
      "spinner animation spokes sunburst arc orbit ring braille dots track color",
    isModified: ({ spinner }) => !sameJson(spinner, DEFAULT_SPINNER),
  },
  {
    id: "style.vivid",
    section: "style",
    group: "Colors",
    label: "Use vivid colors",
    keywords: "theme vivid bright status palette color",
    isModified: ({ prefs }) =>
      Boolean(prefs && prefs.colors.vivid !== DEFAULT_PREFS.colors.vivid),
  },
  {
    id: "style.colors",
    section: "style",
    group: "Colors",
    label: "Status colors",
    keywords:
      "complete blocked needs input waiting failed automatic swatch hex custom color",
    disclosure: "statusColors",
    isModified: ({ prefs }) =>
      Boolean(
        prefs &&
        COLOR_TOKENS.some(
          (token) => !sameJson(prefs.colors[token], DEFAULT_COLORS[token]),
        ),
      ),
  },

  // Usage
  {
    id: "usage.limits",
    section: "usage",
    group: "Spend limits",
    label: "Spend and request thresholds",
    keywords:
      "usage budget cap limit warn pause dollars cost hour day month requests",
    isModified: ({ prefs }) =>
      Boolean(
        prefs &&
        (prefs.usage.hourSpendWarn !== DEFAULT_PREFS.usage.hourSpendWarn ||
          prefs.usage.hourSpendCap !== DEFAULT_PREFS.usage.hourSpendCap ||
          prefs.usage.daySpendWarn !== DEFAULT_PREFS.usage.daySpendWarn ||
          prefs.usage.daySpendCap !== DEFAULT_PREFS.usage.daySpendCap ||
          prefs.usage.monthSpendWarn !== DEFAULT_PREFS.usage.monthSpendWarn ||
          prefs.usage.monthSpendCap !== DEFAULT_PREFS.usage.monthSpendCap ||
          prefs.usage.hourCallsWarn !== DEFAULT_PREFS.usage.hourCallsWarn ||
          prefs.usage.hourCallsCap !== DEFAULT_PREFS.usage.hourCallsCap),
      ),
  },
  {
    id: "usage.detectors",
    section: "usage",
    group: "Spend limits",
    label: "Flag unusual usage",
    keywords: "usage anomaly spike loop detector warning",
    isModified: ({ prefs }) =>
      Boolean(prefs && prefs.usage.detectors !== DEFAULT_PREFS.usage.detectors),
  },

  // Advanced
  {
    id: "advanced.whereModelsRun",
    section: "advanced",
    group: "Where models run",
    label: "Analysis machine and worker project",
    keywords:
      "model host machine pi key worker project background thread gateway execution",
    isModified: ({ prefs }) =>
      Boolean(
        prefs &&
        (prefs.advanced.hostId !== DEFAULT_PREFS.advanced.hostId ||
          prefs.advanced.workerProjectId !==
            DEFAULT_PREFS.advanced.workerProjectId),
      ),
  },
  {
    id: "advanced.todos",
    section: "advanced",
    group: "Experimental",
    label: "Todos",
    keywords:
      "experimental todo todos tasks up next quick add WorkstreamsTodo cli",
    isModified: ({ prefs }) =>
      Boolean(prefs && prefs.todos.enabled !== DEFAULT_PREFS.todos.enabled),
  },
  {
    id: "advanced.debugRecord",
    section: "advanced",
    group: "Diagnostics",
    label: "Record model traces",
    keywords: "trace prompt reasoning response redact log",
    isModified: ({ prefs }) =>
      Boolean(
        prefs &&
        prefs.advanced.debugRecord !== DEFAULT_PREFS.advanced.debugRecord,
      ),
  },
  {
    id: "advanced.debugUi",
    section: "advanced",
    group: "Diagnostics",
    label: "Debug UI",
    keywords:
      "debug inspect beaker feedback composer traces activity thread info project workstream",
    isModified: ({ prefs }) =>
      Boolean(
        prefs &&
        (prefs.advanced.debugUi !== DEFAULT_PREFS.advanced.debugUi ||
          prefs.advanced.debugInspect !== DEFAULT_PREFS.advanced.debugInspect ||
          prefs.advanced.debugDiscuss !== DEFAULT_PREFS.advanced.debugDiscuss ||
          prefs.advanced.debugFeedback !==
            DEFAULT_PREFS.advanced.debugFeedback ||
          prefs.advanced.debugActivity !==
            DEFAULT_PREFS.advanced.debugActivity ||
          prefs.advanced.debugComposer !==
            DEFAULT_PREFS.advanced.debugComposer ||
          prefs.advanced.debugThreadInfo !==
            DEFAULT_PREFS.advanced.debugThreadInfo ||
          prefs.advanced.debugProjectId !==
            DEFAULT_PREFS.advanced.debugProjectId ||
          prefs.advanced.debugWorkstreamId !==
            DEFAULT_PREFS.advanced.debugWorkstreamId),
      ),
  },
] as const satisfies readonly SettingIndexEntryShape[];

export type SettingId = (typeof SETTINGS_INDEX)[number]["id"];
export type SettingIndexEntry = Omit<SettingIndexEntryShape, "id"> & {
  readonly id: SettingId;
};

function matchesToken(haystack: string, token: string): boolean {
  const words = haystack.split(/[^a-z0-9]+/).filter(Boolean);
  // Short 1–2 char queries ("pr", "ai") match whole keywords so "pr" finds
  // pull-request settings instead of unrelated words like "preview".
  if (token.length <= 2) return words.some((word) => word === token);
  return (
    words.some((word) => word.startsWith(token)) || haystack.includes(token)
  );
}

/** Filters the settings index by search query and optional Modified toggle. */
export function filterSettingsIndex(
  snapshot: SettingsSnapshot,
  query: string,
  modifiedOnly: boolean,
): SettingIndexEntry[] {
  const trimmed = query.trim().toLowerCase();
  const tokens = trimmed ? trimmed.split(/\s+/) : [];
  return SETTINGS_INDEX.filter((entry) => {
    if (modifiedOnly && !entry.isModified(snapshot)) return false;
    if (!tokens.length) return true;
    const haystack =
      `${entry.label} ${entry.group} ${entry.section} ${entry.keywords}`.toLowerCase();
    return tokens.every((token) => matchesToken(haystack, token));
  });
}
