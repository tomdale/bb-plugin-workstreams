/**
 * Arrival context for threads entering the user's attention from outside their
 * active working set: threads created outside the UI composer that the user has
 * never viewed, threads that automatically woke from a snooze, and stale threads
 * that received new activity after sitting unviewed.
 *
 * Pure and zero-I/O so the server, sidebar, composer crown, and transition
 * toasts share one model and one set of copy rules.
 */
import { z } from "zod";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** Visible dwell time before leaving a thread clears its arrival crown. */
export const ARRIVAL_DWELL_MS = 5_000;

/**
 * Minimum unviewed gap before new activity on an older thread surfaces a
 * stale-resurfaced arrival crown.
 */
export const STALE_RESURFACE_MS = DAY_MS;

/** Minimum thread age before an unseen crown also notes a much newer update. */
export const OLD_START_MIN_AGE_MS = 6 * HOUR_MS;

/** Minimum gap between creation and update to mention the later update. */
export const OLD_START_GAP_MS = 2 * HOUR_MS;

export const unseenOriginSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("background") }),
  z.object({
    kind: z.literal("automation"),
    name: z.string().nullable().optional(),
  }),
  z.object({
    kind: z.literal("thread"),
    threadId: z.string(),
    title: z.string().nullable().optional(),
  }),
  z.object({
    kind: z.literal("fork"),
    threadId: z.string(),
    title: z.string().nullable().optional(),
  }),
  z.object({ kind: z.literal("workflow") }),
  z.object({ kind: z.literal("subagent") }),
]);

export type UnseenOrigin = z.infer<typeof unseenOriginSchema>;

export const threadArrivalSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("unseen"),
    at: z.number(),
    updatedAt: z.number().optional(),
    origin: unseenOriginSchema,
  }),
  z.object({
    kind: z.literal("unsnoozed"),
    at: z.number(),
    snoozedAt: z.number(),
    reason: z.string().nullable().optional(),
    trigger: z.enum(["timer", "event"]),
  }),
  z.object({
    kind: z.literal("stale-active"),
    at: z.number(),
    lastViewedAt: z.number(),
    summary: z.string().nullable().optional(),
    actorThreadId: z.string().nullable().optional(),
    actorTitle: z.string().nullable().optional(),
  }),
]);

export type ThreadArrival = z.infer<typeof threadArrivalSchema>;

export type ArrivalSegment =
  | { readonly kind: "text"; readonly text: string }
  | {
      readonly kind: "thread";
      readonly threadId: string;
      readonly label: string;
    };

export type FormatArrivalOptions = {
  readonly now: number;
  readonly threadTitle?: string | null;
  readonly isRunning?: boolean;
  readonly resolveThreadTitle?: (threadId: string) => string | null | undefined;
};

const ARRIVAL_PRIORITY: Readonly<Record<ThreadArrival["kind"], number>> = {
  unseen: 3,
  unsnoozed: 2,
  "stale-active": 1,
};

/**
 * Higher-priority arrivals (`unseen` > `unsnoozed` > `stale-active`) are never
 * downgraded by lower-priority ones before the user has seen the thread.
 */
export function shouldReplaceArrival(
  existing: ThreadArrival | undefined,
  incoming: ThreadArrival,
): boolean {
  if (!existing) return true;
  return ARRIVAL_PRIORITY[incoming.kind] >= ARRIVAL_PRIORITY[existing.kind];
}

export type UnseenOriginInput = {
  readonly originPluginId?: string | null;
  readonly originKind?: string | null;
  readonly parentThreadId?: string | null;
  readonly sourceThreadId?: string | null;
  readonly senderThreadId?: string | null;
  readonly automationName?: string | null;
  readonly resolveThreadTitle?: (threadId: string) => string | null | undefined;
};

/**
 * Classifies how an externally created thread was started using only verifiable
 * BB metadata, falling back to `"background"` when the exact trigger is unknown.
 */
export function deriveUnseenOrigin(input: UnseenOriginInput): UnseenOrigin {
  const titleOf = (id: string) =>
    input.resolveThreadTitle?.(id)?.trim() || null;

  if (input.originKind === "fork" && input.sourceThreadId) {
    return {
      kind: "fork",
      threadId: input.sourceThreadId,
      title: titleOf(input.sourceThreadId),
    };
  }
  if (input.originPluginId === "automations") {
    const name = input.automationName?.trim() || null;
    return name ? { kind: "automation", name } : { kind: "automation" };
  }
  if (input.originPluginId === "workflows") {
    return { kind: "workflow" };
  }
  if (input.originPluginId === "subagents") {
    return { kind: "subagent" };
  }
  const spawnerId = input.parentThreadId || input.senderThreadId || null;
  if (spawnerId) {
    return {
      kind: "thread",
      threadId: spawnerId,
      title: titleOf(spawnerId),
    };
  }
  if (input.sourceThreadId) {
    return {
      kind: "fork",
      threadId: input.sourceThreadId,
      title: titleOf(input.sourceThreadId),
    };
  }
  return { kind: "background" };
}

function plural(n: number, unit: string): string {
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}

/** Human-readable elapsed phrase, e.g. "just now", "14 minutes ago", "2 days ago". */
export function formatRelativeAgo(timestamp: number, now: number): string {
  const elapsed = Math.max(0, now - timestamp);
  if (elapsed < MINUTE_MS) return "just now";
  if (elapsed < HOUR_MS) {
    return `${plural(Math.floor(elapsed / MINUTE_MS), "minute")} ago`;
  }
  if (elapsed < DAY_MS) {
    return `${plural(Math.floor(elapsed / HOUR_MS), "hour")} ago`;
  }
  return `${plural(Math.floor(elapsed / DAY_MS), "day")} ago`;
}

/** Hyphenated duration adjective for snooze copy, e.g. "2-day", "4-hour", "30-minute". */
function formatSnoozeSpan(durationMs: number): string | null {
  const elapsed = Math.max(0, durationMs);
  if (elapsed < MINUTE_MS) return null;
  if (elapsed < HOUR_MS) {
    return `${Math.floor(elapsed / MINUTE_MS)}-minute`;
  }
  if (elapsed < DAY_MS) {
    return `${Math.floor(elapsed / HOUR_MS)}-hour`;
  }
  return `${Math.floor(elapsed / DAY_MS)}-day`;
}

/** Compact age token for sidebar cues, e.g. "18h", "5d". */
function formatCompactSpan(durationMs: number): string {
  const elapsed = Math.max(0, durationMs);
  if (elapsed < DAY_MS) {
    return `${Math.max(1, Math.floor(elapsed / HOUR_MS))}h`;
  }
  return `${Math.floor(elapsed / DAY_MS)}d`;
}

function ensureSentenceEnding(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return "";
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function isDistinctName(
  candidate: string | null | undefined,
  threadTitle: string | null | undefined,
): candidate is string {
  const name = candidate?.trim();
  if (!name) return false;
  const title = threadTitle?.trim();
  if (!title) return true;
  return name.toLowerCase() !== title.toLowerCase();
}

function resolveLinkedTitle(
  threadId: string,
  storedTitle: string | null | undefined,
  resolve?: (id: string) => string | null | undefined,
): string | null {
  return resolve?.(threadId)?.trim() || storedTitle?.trim() || null;
}

/**
 * Formats an arrival crown as structured text + optional thread-link segments.
 * Deliberately omits any preamble ("You haven't seen this thread yet") so the
 * crown stays one scannable line above RecapCard and the composer.
 */
export function formatArrivalParts(
  arrival: ThreadArrival,
  options: FormatArrivalOptions,
): readonly ArrivalSegment[] {
  const { now, threadTitle, isRunning = false, resolveThreadTitle } = options;

  if (arrival.kind === "unseen") {
    const startedAgo = formatRelativeAgo(arrival.at, now);
    const segments: ArrivalSegment[] = [];

    switch (arrival.origin.kind) {
      case "background":
        segments.push({
          kind: "text",
          text: `Started in the background ${startedAgo}`,
        });
        break;
      case "automation":
        if (isDistinctName(arrival.origin.name, threadTitle)) {
          segments.push({
            kind: "text",
            text: `Started by the ${arrival.origin.name.trim()} automation ${startedAgo}`,
          });
        } else {
          segments.push({
            kind: "text",
            text: `Started by a scheduled automation ${startedAgo}`,
          });
        }
        break;
      case "thread": {
        const label = resolveLinkedTitle(
          arrival.origin.threadId,
          arrival.origin.title,
          resolveThreadTitle,
        );
        if (label) {
          segments.push({ kind: "text", text: `Started from ` });
          segments.push({
            kind: "thread",
            threadId: arrival.origin.threadId,
            label,
          });
          segments.push({ kind: "text", text: ` ${startedAgo}` });
        } else {
          segments.push({
            kind: "text",
            text: `Started from another thread ${startedAgo}`,
          });
        }
        break;
      }
      case "fork": {
        const label = resolveLinkedTitle(
          arrival.origin.threadId,
          arrival.origin.title,
          resolveThreadTitle,
        );
        if (label) {
          segments.push({ kind: "text", text: `Split off from ` });
          segments.push({
            kind: "thread",
            threadId: arrival.origin.threadId,
            label,
          });
          segments.push({ kind: "text", text: ` ${startedAgo}` });
        } else {
          segments.push({
            kind: "text",
            text: `Split off from another thread ${startedAgo}`,
          });
        }
        break;
      }
      case "workflow":
        segments.push({
          kind: "text",
          text: `Started by a workflow ${startedAgo}`,
        });
        break;
      case "subagent":
        segments.push({
          kind: "text",
          text: `Detached from a background agent ${startedAgo}`,
        });
        break;
    }

    if (isRunning) {
      segments.push({ kind: "text", text: " and still running." });
    } else if (
      arrival.updatedAt !== undefined &&
      now - arrival.at >= OLD_START_MIN_AGE_MS &&
      arrival.updatedAt - arrival.at >= OLD_START_GAP_MS
    ) {
      segments.push({
        kind: "text",
        text: `, updated ${formatRelativeAgo(arrival.updatedAt, now)}.`,
      });
    } else {
      segments.push({ kind: "text", text: "." });
    }

    return segments;
  }

  if (arrival.kind === "unsnoozed") {
    const reason = arrival.reason?.trim() || null;
    const snoozedSpan = formatSnoozeSpan(arrival.at - arrival.snoozedAt);

    if (arrival.trigger === "event") {
      if (reason) {
        return [
          {
            kind: "text",
            text: ensureSentenceEnding(
              `Woke early from snooze on new activity: ${reason}`,
            ),
          },
        ];
      }
      const prefix = snoozedSpan
        ? `Woke early from a ${snoozedSpan} snooze on new activity.`
        : "Woke early from snooze on new activity.";
      return [{ kind: "text", text: prefix }];
    }

    if (reason) {
      return [
        {
          kind: "text",
          text: ensureSentenceEnding(
            `Snoozed ${formatRelativeAgo(arrival.snoozedAt, now)}: ${reason}`,
          ),
        },
      ];
    }

    const wokeElapsed = Math.max(0, now - arrival.at);
    const wokeClause =
      wokeElapsed >= 5 * MINUTE_MS
        ? ` ${formatRelativeAgo(arrival.at, now)}`
        : "";
    const text = snoozedSpan
      ? `Woke from a ${snoozedSpan} snooze${wokeClause}.`
      : `Woke from snooze${wokeClause}.`;
    return [{ kind: "text", text }];
  }

  // stale-active
  const lastViewedAgo = formatRelativeAgo(arrival.lastViewedAt, now);
  const updatedAgo = formatRelativeAgo(arrival.at, now);
  const summary = arrival.summary?.trim() || null;

  if (summary) {
    return [
      {
        kind: "text",
        text: ensureSentenceEnding(
          `Last viewed ${lastViewedAgo}. Woke ${updatedAgo}: ${summary}`,
        ),
      },
    ];
  }

  if (arrival.actorThreadId) {
    const label = resolveLinkedTitle(
      arrival.actorThreadId,
      arrival.actorTitle,
      resolveThreadTitle,
    );
    if (label) {
      return [
        { kind: "text", text: `Last viewed ${lastViewedAgo}. Updated by ` },
        { kind: "thread", threadId: arrival.actorThreadId, label },
        { kind: "text", text: ` ${updatedAgo}.` },
      ];
    }
  } else if (arrival.actorTitle?.trim()) {
    return [
      {
        kind: "text",
        text: `Last viewed ${lastViewedAgo}. Updated by ${arrival.actorTitle.trim()} ${updatedAgo}.`,
      },
    ];
  }

  return [
    {
      kind: "text",
      text: `Last viewed ${lastViewedAgo}. New activity ${updatedAgo}.`,
    },
  ];
}

/** Plain-text rendering of an arrival crown (used by toasts and ARIA labels). */
export function formatArrivalText(
  arrival: ThreadArrival,
  options: FormatArrivalOptions,
): string {
  return formatArrivalParts(arrival, options)
    .map((segment) => (segment.kind === "text" ? segment.text : segment.label))
    .join("");
}

/** Concise 2–3 word cue for Up Next sidebar rows. */
export function formatArrivalSidebarCue(
  arrival: ThreadArrival,
  options: FormatArrivalOptions,
): string {
  const { now, threadTitle, resolveThreadTitle } = options;
  if (arrival.kind === "unseen") {
    switch (arrival.origin.kind) {
      case "background":
        return "Started in background";
      case "automation":
        return isDistinctName(arrival.origin.name, threadTitle)
          ? arrival.origin.name.trim()
          : "Scheduled automation";
      case "thread": {
        const label = resolveLinkedTitle(
          arrival.origin.threadId,
          arrival.origin.title,
          resolveThreadTitle,
        );
        return label ? `From ${label}` : "Spawned thread";
      }
      case "fork": {
        const label = resolveLinkedTitle(
          arrival.origin.threadId,
          arrival.origin.title,
          resolveThreadTitle,
        );
        return label ? `Split from ${label}` : "Split thread";
      }
      case "workflow":
        return "Started by workflow";
      case "subagent":
        return "Detached agent";
    }
  }
  if (arrival.kind === "unsnoozed") {
    return "Unsnoozed";
  }
  return `Active after ${formatCompactSpan(now - arrival.lastViewedAt)}`;
}
