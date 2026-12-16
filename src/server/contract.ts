import { workstreamMigrationInput } from "../domain/workstreamMigration.ts";
import { categoryGenerationSchema } from "../domain/categories.ts";
import {
  similarThreadItemSchema,
  similarThreadsDebugSchema,
} from "../domain/similarThreads.ts";
import {
  threadSearchResponseSchema,
  threadSearchScopeSchema,
} from "../domain/threadSearch.ts";
import type { LayoutNode } from "../domain/layout.ts";
import type {
  ChangeDelta,
  SuggestionChange,
} from "../domain/suggestion-change.ts";
import { defineRpcContract } from "@get-bb/plugin-sdk";
import {
  pendingInteractionHistorySchema,
  pendingInteractionPayloadSchema,
  pendingInteractionResponseSchema,
} from "./questions/pending-contracts.ts";
import {
  prReviewCodeSchema,
  prReviewEnvelopeDraftSchema,
  prReviewFindingDecisionSchema,
  prReviewSessionSchema,
} from "./prReview/contracts.ts";
import {
  reviewTriageItemDecisionSchema,
  reviewTriageSessionSchema,
} from "./reviewTriage/contracts.ts";
import { z } from "zod";
import { WORK_STATES } from "../domain/analysis.ts";
import {
  GITHUB_CONTEXT_MAX_URLS,
  previewPullRequestSchema,
} from "../domain/githubContext.ts";
import { prefsPatchSchema, prefsSchema } from "../domain/prefs.ts";
import {
  feedbackClientContextSchema,
  feedbackScreenshotSchema,
} from "../domain/debug-feedback.ts";
import { recapPrefsSchema } from "../domain/recapPrefs.ts";
import { presentationPrefsSchema } from "../domain/postTurn/prefs.ts";
import {
  documentWorkstreamSchema,
  planOutcomeSchema,
  presentationIssueSchema,
} from "../domain/postTurn/message.ts";
import { fullNextActionSchema, recapSchema } from "../domain/recap.ts";
import {
  MAX_SNOOZE_REASON,
  snoozePrefsPatchSchema,
  snoozePrefsSchema,
} from "../domain/snooze.ts";
import {
  HEX_COLOR,
  SPINNER_COLORS,
  SPINNER_SHAPES,
} from "../domain/spinner.ts";
import {
  TRACE_KINDS,
  linkSchema,
  traceSchema,
  traceSummarySchema,
} from "../domain/trace.ts";
import {
  USAGE_RANGES,
  spendStateSchema,
  usageIndicatorSchema,
  usageReportSchema,
} from "../domain/usage.ts";
import { entrySchema } from "./journal.ts";
import {
  PULL_REQUEST_LINK_ROLES,
  trackedPullRequestSchema,
} from "../domain/pullRequests.ts";
import { pullRequestDebugSnapshotSchema } from "../domain/pullRequestDebug.ts";
import { prWatchSchema } from "../domain/prWatch.ts";
import { COMMIT_SHA_PATTERN, commitMetadataSchema } from "../domain/commit.ts";
import { changeStampSchema, stateSliceSchema } from "../domain/changes.ts";
import { storedUpNextSignalsSchema } from "../domain/upNextSignals.ts";
import {
  TODO_NOTES_MAX,
  TODO_PRIORITIES,
  TODO_STATUSES,
  TODO_TITLE_MAX,
  TODO_URL_MAX,
  todoSchema,
} from "../domain/todos.ts";

const analysisSchema = z.object({
  recap: z.string(),
  state: z.enum(WORK_STATES),
  ask: z.string().nullable(),
  // The title last settled by analysis, separate from the outcome below it.
  title: z.string().nullable().default(null),
  goal: z.string().nullable().default(null),
  digest: z.string().nullable().default(null),
  workstreamError: z.string().optional(),
  revision: z.number(),
  at: z.number(),
  model: z.string(),
  reported: z.boolean().optional(),
  requestsKey: z.string().nullable().optional(),
  next: z.array(fullNextActionSchema).optional(),
  nextDismissed: z.boolean().optional(),
  traceId: z.string().nullable().default(null),
});

const assignmentProvenanceSchema = z.enum(["manual", "inherited", "automatic"]);
const assignmentStatusSchema = z.enum(["assigned", "none"]);

const workstreamAssignmentSchema = z.object({
  threadId: z.string(),
  workstreamId: z.string().nullable(),
  status: assignmentStatusSchema,
  provenance: assignmentProvenanceSchema.nullable(),
  label: z.string().nullable(),
  ancestorIds: z.array(z.string()),
  evidence: z.string().nullable(),
  inheritedFrom: z.string().nullable(),
});

const organizerStateGroupMemberSchema = z.object({
  id: z.string(),
  title: z.string(),
  completed: z.boolean(),
  workstreamId: z.string().nullable(),
  workstreamLabel: z.string().nullable(),
  provenance: assignmentProvenanceSchema.nullable(),
  reason: z.string(),
});

const organizerStateGroupSchema = z.object({
  key: z.string(),
  sectionId: z.string().nullable(),
  name: z.string(),
  description: z.string(),
  activeCount: z.number(),
  completedCount: z.number(),
  totalCount: z.number(),
  threads: z.array(organizerStateGroupMemberSchema),
});

const organizerStateNoWorkstreamSchema = z.object({
  id: z.string(),
  title: z.string(),
  completed: z.boolean(),
  evidence: z.string().nullable(),
  reason: z.string(),
});

const organizerStateCountsSchema = z.object({
  activeThreads: z.number(),
  completedThreads: z.number(),
  totalThreads: z.number(),
  noWorkstreamThreads: z.number(),
  activeWorkstreams: z.number(),
});

const organizerStateSchema = z.object({
  status: z.enum(["idle", "failed"]),
  error: z.string().nullable(),
  lastUpdatedAt: z.number().nullable(),
  groups: z.array(organizerStateGroupSchema),
  noWorkstream: z.array(organizerStateNoWorkstreamSchema),
  counts: organizerStateCountsSchema,
});

export type OrganizerState = z.infer<typeof organizerStateSchema>;
export type OrganizerStateGroup = z.infer<typeof organizerStateGroupSchema>;
export type OrganizerStateNoWorkstream = z.infer<
  typeof organizerStateNoWorkstreamSchema
>;
export type OrganizerStateCounts = z.infer<typeof organizerStateCountsSchema>;

const draftAncestorSchema = z.object({
  name: z.string().min(1),
  description: z.string().default(""),
});

const draftWorkstreamProposalSchema = z.object({
  name: z.string().min(1),
  description: z.string().default(""),
  parentId: z.string().nullable().optional(),
  ancestors: z.array(draftAncestorSchema).nullable().optional(),
});

export const repairPreviewSchema = z.object({
  id: z.string(),
  at: z.number(),
  definitionKey: z.string(),
  excludedManual: z.number().default(0),
  rows: z.array(
    z.object({
      threadId: z.string(),
      title: z.string(),
      from: z.string().nullable(),
      to: z.string().nullable(),
      error: z.string().nullable(),
      evidence: z.string().optional(),
      projectHint: z.string().nullable().optional(),
      assignmentKey: z.string().optional(),
      basis: z.string().optional(),
      traceId: z.string().nullable().optional(),
      answer: z
        .object({
          workstreamId: z.string().nullable(),
          proposed: draftWorkstreamProposalSchema.nullable(),
          scopeShift: z.boolean(),
        })
        .optional(),
    }),
  ),
});
export type RepairPreview = z.infer<typeof repairPreviewSchema>;

/**
 * The workstream the New thread composer shows for a draft. `automatic` is the
 * unified start-model preview's answer (reused on send when `settled` is true).
 * `inherited` is the workstream whose ＋ opened the composer.
 */
const draftWorkstreamSchema = z.object({
  workstreamId: z.string().min(1).nullable().optional(),
  proposal: draftWorkstreamProposalSchema.nullable().optional(),
  provenance: z.enum(["manual", "automatic", "inherited"]).optional(),
  sectionId: z.string().min(1).nullable().optional(),
  settled: z.boolean().optional(),
  title: z.string().nullable().optional(),
  traceId: z.string().nullable().optional(),
  trackPullRequests: z.array(z.string().min(1)).optional(),
});

const workstreamSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  parentId: z.string().nullable(),
  aliases: z.array(z.string()),
  origin: z.enum(["user", "discovered"]).optional(),
  projectId: z.string().min(1).nullable().optional(),
  projectSource: z.enum(["manual", "disabled"]).nullable().optional(),
  projectRevision: z.number().int().nonnegative().optional(),
});

const layoutNodeSchema: z.ZodType<LayoutNode> = z.lazy(() =>
  z.object({
    workstreamId: z.string(),
    prefix: z.array(z.string()),
    name: z.string(),
    lists: z.boolean(),
    total: z.number(),
    children: z.array(layoutNodeSchema),
  }),
);

const treeStateSchema = z.object({
  workstreams: z.array(workstreamSchema),
  groups: z.record(z.string(), z.string()),
  assignments: z.record(z.string(), workstreamAssignmentSchema),
  revision: z.number(),
  layout: z.array(layoutNodeSchema).optional(),
  categories: z.record(z.string(), categoryGenerationSchema).optional(),
  colors: z
    .record(
      z.string(),
      z.object({
        hue: z.number().int().min(0).max(359),
        level: z.union([z.literal(-1), z.literal(0), z.literal(1)]),
      }),
    )
    .optional(),
  unanimousProjects: z.record(z.string(), z.string()).optional(),
});

const workstreamPlaceSchema = z.array(
  z.object({ name: z.string(), created: z.boolean() }),
);

const suggestionChangeSchema: z.ZodType<SuggestionChange> = z.object({
  op: z.enum([
    "move-thread",
    "split",
    "repair",
    "merge",
    "move-workstream",
    "rename",
    "group",
  ]),
  moves: z.array(
    z.object({
      from: workstreamPlaceSchema.nullable(),
      to: workstreamPlaceSchema,
      threads: z.array(z.object({ id: z.string(), title: z.string() })),
      carried: z.number(),
    }),
  ),
});

const suggestionDeltaSchema: z.ZodType<ChangeDelta> = z.object({
  workstreams: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      parentId: z.string().nullable(),
    }),
  ),
  removed: z.array(z.string()),
  assignments: z.array(
    z.object({ threadId: z.string(), workstreamId: z.string().nullable() }),
  ),
  held: z.array(
    z.object({
      threadId: z.string(),
      workstreamId: z.string(),
      title: z.string(),
    }),
  ),
  archived: z.number(),
  touched: z.array(z.string()),
});

const suggestionsStateSchema = z.object({
  suggestions: z.array(
    z.object({
      id: z.string(),
      kind: z.literal("edit"),
      summary: z.string(),
      reason: z.string(),
      status: z.enum(["pending", "accepted", "declined", "stale"]),
      at: z.number(),
      decidedAt: z.number().nullable(),
      problem: z.string().nullable(),
      change: suggestionChangeSchema.nullable(),
      /** Accepting it as data, which the client draws the sidebar after from. */
      delta: suggestionDeltaSchema.nullable().default(null),
      headline: z.string(),
      /**
       * The model call that proposed it, while that trace is still stored;
       * the debug UI's thread about the suggestion reads it.
       */
      traceId: z.string().nullable().default(null),
      arrivals: z.array(z.object({ id: z.string(), title: z.string() })),
    }),
  ),
  running: z.boolean(),
  lastRunAt: z.number().nullable(),
  error: z.string().nullable(),
});
export type SuggestionsStateWire = z.infer<typeof suggestionsStateSchema>;

const idList = z.array(z.string().min(1)).max(5000);
const spinnerColorSchema = z.union([
  z.enum(SPINNER_COLORS),
  z.string().regex(HEX_COLOR) as z.ZodType<`#${string}`>,
]);
const spinnerSchema = z.object({
  shape: z.enum(SPINNER_SHAPES),
  primary: spinnerColorSchema,
  secondary: z.union([spinnerColorSchema, z.enum(["auto", "none"])]),
});

/** The threads one snooze or wake call takes, up to a sidebar row's worth. */
const snoozeIds = z.array(z.string().min(1)).min(1).max(500);

const snoozeSchema = z.object({
  until: z.number().nullable(),
  events: z.boolean().optional(),
  reason: z.string().optional(),
  attentionAt: z.number(),
  at: z.number(),
  pr: z.string().nullable().optional(),
});

const orderSchema = z.object({
  workstreams: z.array(z.string()),
  threads: z.record(z.string(), z.array(z.string())),
  focused: z.array(z.string()),
});

/** What a new thread from a composer draft would start with. */
const previewSchema = z.object({
  id: z.string(),
  confidence: z.enum(["high", "medium", "low"]),
  reason: z.string(),
  /** The workstream's label, for display. */
  subject: z.string().nullable(),
  workstreamId: z.string().nullable().optional(),
  proposal: draftWorkstreamProposalSchema.nullable().optional(),
  /** The title the new thread would start with. */
  title: z.string().nullable().optional(),
  /** Pull requests detected in the draft and fetched via `gh`. */
  pullRequests: z
    .array(previewPullRequestSchema)
    .max(GITHUB_CONTEXT_MAX_URLS)
    .optional(),
  trackPullRequests: z.array(z.string().min(1)).optional(),
  traceId: z.string().nullable(),
  explanation: z
    .object({ notes: z.array(z.string()), durationMs: z.number() })
    .optional(),
});
export const prWatchSummarySchema = prWatchSchema
  .omit({ baseline: true })
  .extend({
    waitingForSpendCap: z.boolean().optional(),
    /** Why the watched pull request's latest read failed; null when it succeeded. */
    readError: z.string().nullable().optional(),
    /** Whether the watch stands in for the thread's Waiting recap status check. */
    pausesStatusCheck: z.boolean().optional(),
  });
export type PrWatchSummary = z.infer<typeof prWatchSummarySchema>;

/** The fields of the client snapshot, each slice's own (domain/changes.ts). */
const stateFields = {
  analysis: z.record(z.string(), analysisSchema),
  /** System 1 drop-sensitivity signals per thread, keyed to latestAttentionAt. */
  lastViewedAt: z.record(z.string(), z.number()),
  upNextSignals: z.record(z.string(), storedUpNextSignalsSchema),
  /** Agent recaps for each thread's latest turn, dismissed ones included. */
  recaps: z.record(z.string(), recapSchema),
  pullRequestWatches: z.array(prWatchSummarySchema).optional(),
  /** Ids of the recaps above whose docked card is dismissed. */
  dismissedRecaps: z.array(z.string()),
  /** Ids of the recaps above whose turn has a stored enhanced response. */
  enhancedResponseRecaps: z.array(z.string()),
  /** Thread ids with an open durable question or PR approval card. */
  pendingQuestions: z.array(z.string()),
  /** Card kind for each thread with an open durable card. */
  pendingQuestionKinds: z.record(
    z.string(),
    z.enum([
      "question",
      "pull-request-approval",
      "pull-request-review",
      "review-triage",
    ]),
  ),
  /** Concise prompt text for each thread with an open durable card. */
  pendingQuestionPrompts: z.record(z.string(), z.string()),
  /** The sidebar's drag-and-drop order. */
  order: orderSchema,
  /** Snoozed threads, by id (see domain/snooze.ts). */
  snoozes: z.record(z.string(), snoozeSchema),
  /** The snooze presets every menu lists, and which one a click uses. */
  snoozePrefs: snoozePrefsSchema,
  /** Organizing suggestions waiting for your decision. */
  pendingSuggestions: z.number(),
  tree: treeStateSchema,
  /** Workstreams todos feeding into Up Next (open + recent history). */
  todos: z.array(todoSchema),
};

/**
 * The client snapshot. It covers visible, non-archived threads: recaps and
 * workstreams of other threads are read on demand through `recap_get`.
 */
const stateSchema = z.object({
  ...stateFields,
  lastViewedAt: stateFields.lastViewedAt.default({}),
  upNextSignals: stateFields.upNextSignals.default({}),
  recaps: stateFields.recaps.default({}),
  dismissedRecaps: stateFields.dismissedRecaps.default([]),
  enhancedResponseRecaps: stateFields.enhancedResponseRecaps.default([]),
  pendingQuestions: stateFields.pendingQuestions.default([]),
  pendingQuestionKinds: stateFields.pendingQuestionKinds.default({}),
  pendingQuestionPrompts: stateFields.pendingQuestionPrompts.default({}),
  snoozes: stateFields.snoozes.default({}),
  pendingSuggestions: stateFields.pendingSuggestions.default(0),
  tree: stateFields.tree.default({
    workstreams: [],
    groups: {},
    assignments: {},
    revision: 1,
  }),
  /** The slice revisions this read reflects. */
  changes: changeStampSchema,
});

export const rpcContract = defineRpcContract({
  repairPreview: {
    input: z.object({ threadIds: z.array(z.string()).min(1).max(100) }),
    output: repairPreviewSchema,
  },
  repairApply: {
    input: z.object({ planId: z.string() }),
    output: z.object({ changed: z.number(), skipped: z.number() }),
  },
  question_at: {
    input: z.object({
      threadId: z.string().min(1),
      interactionId: z.string().min(1),
    }),
    output: pendingInteractionHistorySchema.nullable(),
  },
  /** Hydrates a delivered card receipt by its durable `ws_question` row ID. */
  question_record: {
    input: z.object({
      id: z.string().min(1),
    }),
    output: pendingInteractionHistorySchema.nullable(),
  },
  question_pending: {
    input: z.object({ threadId: z.string().min(1) }),
    output: z
      .object({
        id: z.string(),
        turnId: z.string().nullable(),
        recoverable: z.boolean(),
        /** The card is dismissed; the question is still open. */
        hidden: z.boolean(),
        payload: pendingInteractionPayloadSchema,
      })
      .nullable(),
  },
  /**
   * Dismisses a question's card, or shows it again, leaving the question
   * open. Dismissing a live question also ends the agent's wait, which BB
   * would otherwise hold against sending from the composer.
   */
  question_hide: {
    input: z.object({
      threadId: z.string().min(1),
      id: z.string().min(1),
      hidden: z.boolean(),
    }),
    output: z.object({ ok: z.literal(true) }),
  },
  question_answer: {
    input: z.object({
      threadId: z.string().min(1),
      id: z.string().min(1),
      value: pendingInteractionResponseSchema,
    }),
    output: z.object({ ok: z.literal(true) }),
  },
  question_recover: {
    input: z.object({
      threadId: z.string().min(1),
      id: z.string().min(1),
      value: pendingInteractionResponseSchema.nullable(),
      dismiss: z.boolean(),
    }),
    output: z.object({ ok: z.literal(true) }),
  },
  /** Active streaming or awaiting-review PR review session for a thread. */
  pr_review_active: {
    input: z.object({ threadId: z.string().min(1) }),
    output: prReviewSessionSchema.nullable(),
  },
  /** Loads a PR review session by ID. */
  pr_review_session: {
    input: z.object({
      threadId: z.string().min(1),
      session: z.string().min(1),
    }),
    output: prReviewSessionSchema.nullable(),
  },
  /**
   * Hydrates diff hunk, bounded old/new file contents, GitHub-commentable line
   * numbers, existing review threads, and moved-head anchor status for one
   * finding (or an alternate file referenced by a trace step).
   */
  pr_review_code: {
    input: z.object({
      threadId: z.string().min(1),
      session: z.string().min(1),
      findingId: z.string().min(1),
      path: z.string().min(1).max(500).optional(),
    }),
    output: prReviewCodeSchema,
  },
  /**
   * Persists a user's per-finding decision/edit/note, review envelope edit, or
   * hidden state immediately during streaming or live review so nothing is lost
   * across finding arrivals, handoff, or reloads.
   */
  pr_review_save_draft: {
    input: z.object({
      threadId: z.string().min(1),
      session: z.string().min(1),
      decision: prReviewFindingDecisionSchema.optional(),
      envelope: prReviewEnvelopeDraftSchema.optional(),
      hidden: z.boolean().optional(),
    }),
    output: z.object({
      ok: z.literal(true),
      session: prReviewSessionSchema,
    }),
  },
  /** Active awaiting-review triage session for a thread. */
  review_triage_active: {
    input: z.object({ threadId: z.string().min(1) }),
    output: reviewTriageSessionSchema.nullable(),
  },
  /** Loads a review triage session by ID. */
  review_triage_session: {
    input: z.object({
      threadId: z.string().min(1),
      session: z.string().min(1),
    }),
    output: reviewTriageSessionSchema.nullable(),
  },
  /**
   * Hydrates diff hunk and bounded old/new file contents for one triage item
   * from the PR commits or live workspace checkout.
   */
  review_triage_code: {
    input: z.object({
      threadId: z.string().min(1),
      session: z.string().min(1),
      itemId: z.string().min(1),
      path: z.string().min(1).max(500).optional(),
    }),
    output: prReviewCodeSchema,
  },
  /** Persists a user's per-item triage decision, reply edit, or hidden flag. */
  review_triage_save_draft: {
    input: z.object({
      threadId: z.string().min(1),
      session: z.string().min(1),
      decision: reviewTriageItemDecisionSchema.optional(),
      hidden: z.boolean().optional(),
    }),
    output: z.object({
      ok: z.literal(true),
      session: reviewTriageSessionSchema,
    }),
  },
  /**
   * The New thread composer's preview of a draft: the start call's title
   * and workstream for the new thread, or the workstream the draft mentions.
   * Changes nothing.
   */
  preview: {
    input: z.object({
      prompt: z.string().min(1).max(20_000),
      pickedProjectId: z.string().nullable().optional(),
      /**
       * The composer draft this preview is for. A newer `preview` or a
       * `previewCancel` for the same draft aborts this one's model call.
       */
      draftKey: z.string().min(1).max(500).nullable().optional(),
    }),
    output: previewSchema,
  },
  /**
   * Aborts the in-flight `preview` for a draft, because its text changed.
   * Returns whether one was running.
   */
  previewCancel: {
    input: z.object({ draftKey: z.string().min(1).max(500) }),
    output: z.object({ canceled: z.boolean() }),
  },
  /**
   * The workstream the New thread composer shows for a draft, reported as the
   * draft changes so the dispatch hook can move the thread a plain Enter
   * creates (`ComposedDrafts`). Empty text forgets the draft.
   */
  draftIdentity: {
    input: z.object({
      draftKey: z.string().min(1).max(500),
      text: z.string().max(20_000),
      identity: draftWorkstreamSchema.nullable(),
    }),
    output: z.object({ filed: z.boolean() }),
  },
  /**
   * The recap card's contents: the agent's recap for the thread's latest
   * turn and its dismissal state.
   */
  recap_get: {
    input: z.object({ threadId: z.string().min(1) }),
    output: z.object({
      recap: recapSchema.nullable(),
      dismissed: z.boolean(),
      waitingCancelled: z.boolean(),
      /** True when an enhanced response is stored for this recap's turn and briefs are enabled. */
      hasEnhancedResponse: z.boolean().optional(),
      /** The thread's workstream, for threads outside the `state` snapshot. */
      assignment: workstreamAssignmentSchema,
      /** Where the thread's files live, to resolve the recap's file links. */
      files: z
        .object({
          environmentId: z.string(),
          root: z.string().nullable(),
          hostId: z.string().nullable(),
        })
        .nullable(),
    }),
  },
  /**
   * Hides the current recap card on every client. Dismissing a waiting card
   * also cancels its status check.
   */
  recap_dismiss: {
    input: z.object({ threadId: z.string().min(1), recapId: z.string() }),
    output: z.object({ ok: z.literal(true) }),
  },
  /**
   * Live state of the agent threads a waiting recap names. Agent threads are
   * usually hidden, so the sidebar's thread list does not carry them.
   * Unreadable threads are left out.
   */
  recap_agents: {
    input: z.object({
      threadIds: z.array(z.string().min(1)).max(20),
    }),
    output: z.object({
      agents: z.array(
        z.object({
          threadId: z.string(),
          projectId: z.string(),
          title: z.string(),
          status: z.string(),
          runtimeStatus: z.string(),
          hasPendingInteraction: z.boolean(),
          isArchived: z.boolean(),
        }),
      ),
    }),
  },

  /** Restores the current recap card on every client. */
  recap_restore: {
    input: z.object({ threadId: z.string().min(1), recapId: z.string() }),
    output: z.object({ ok: z.literal(true) }),
  },
  /**
   * Sends one of the current recap's suggested next actions as the user's
   * message. `action` must be one the recap still offers.
   */
  recap_send: {
    input: z.object({
      threadId: z.string().min(1),
      recapId: z.string(),
      action: z.string().min(1),
    }),
    output: z.object({ ok: z.literal(true) }),
  },
  /**
   * Sends one of the current turn-end analysis's fallback suggested next
   * actions as the user's message. `action` must still be offered for that
   * revision.
   */
  analysis_send_next: {
    input: z.object({
      threadId: z.string().min(1),
      revision: z.number(),
      action: z.string().min(1),
    }),
    output: z.object({ ok: z.literal(true) }),
  },
  /** Hides the fallback composer crown for this analysis revision on every client. */
  analysis_dismiss_next: {
    input: z.object({
      threadId: z.string().min(1),
      revision: z.number(),
    }),
    output: z.object({ ok: z.literal(true) }),
  },
  /** Workstreams' feature-grouped preferences (domain/prefs.ts). */
  prefs: {
    input: z.null(),
    output: z.object({ prefs: prefsSchema }),
  },
  /** Saves a patch and broadcasts the result as the `prefs` realtime event. */
  setPrefs: {
    input: z.object({ patch: prefsPatchSchema }),
    output: z.object({ prefs: prefsSchema }),
  },
  /** Connected machines, for the analysis-machine picker. */
  machines: {
    input: z.null(),
    output: z.object({
      machines: z.array(z.object({ id: z.string(), name: z.string() })),
    }),
  },
  recapPrefs: {
    input: z.null(),
    output: z.object({ prefs: recapPrefsSchema }),
  },
  setRecapPrefs: {
    input: z.object({ patch: recapPrefsSchema.partial() }),
    output: z.object({ prefs: recapPrefsSchema }),
  },
  presentationPrefs: {
    input: z.null(),
    output: z.object({ prefs: presentationPrefsSchema }),
  },
  setPresentationPrefs: {
    input: z.object({ patch: presentationPrefsSchema.partial() }),
    output: z.object({ prefs: presentationPrefsSchema }),
  },
  /**
   * A thread's enhanced response documents, each keyed by the assistant
   * message it follows. Empty while the experiment is off. Documents are
   * validated by the server before they are returned; the app renders them
   * as data.
   */
  presentations: {
    input: z.object({ threadId: z.string().min(1).max(200) }),
    output: z.object({
      enabled: z.boolean(),
      /** False for child or hidden threads where enhanced responses do not run. */
      eligible: z.boolean().optional(),
      items: z.array(
        z.object({
          messageId: z.string(),
          workstream: documentWorkstreamSchema.nullable(),
          document: z.unknown(),
          /** A plan document's outcome; null while it is open, or for any other document. */
          outcome: planOutcomeSchema.nullable(),
          /** Earlier same-turn assistant message IDs absorbed into this brief. */
          absorbedMessageIds: z.array(z.string()).optional(),
          /** Epoch ms when the response finished (or when the document was stored). */
          createdAt: z.number().optional(),
        }),
      ),
      /** Turn IDs currently queued or actively composing an enhanced response. */
      pendingTurns: z.array(z.string()).optional(),
      /** True while the server is checking a just-finished turn for composition. */
      checking: z.boolean().optional(),
      /** Recorded brief failures, skips, or `none` outcomes keyed by assistant message id. */
      issues: z.array(presentationIssueSchema).optional(),
    }),
  },
  /**
   * Composes an enhanced response on demand for a finished turn that has none yet
   * (used by the debug UI to retry failed or skipped briefs).
   */
  presentation_generate: {
    input: z.object({
      threadId: z.string().min(1).max(200),
      turnId: z.string().min(1).max(200).optional(),
    }),
    output: z.object({
      outcome: z.discriminatedUnion("kind", [
        z.object({ kind: z.literal("stored"), messageId: z.string() }),
        z.object({ kind: z.literal("skipped"), reason: z.string() }),
      ]),
    }),
  },
  /**
   * Answers an open plan document for the thread's latest turn: Approve, or
   * one of the replies the plan suggests, sent as the user's message.
   */
  presentation_answer: {
    input: z.object({
      threadId: z.string().min(1).max(200),
      messageId: z.string().min(1),
      answer: z.discriminatedUnion("kind", [
        z.object({ kind: z.literal("approve") }),
        z.object({ kind: z.literal("reply"), message: z.string().min(1) }),
      ]),
    }),
    output: z.object({ outcome: planOutcomeSchema }),
  },
  /**
   * Top-level threads similar to `threadId` by centered summary-embedding
   * similarity, shared linked pull requests, or bidirectional `@thread:`
   * references. Returns `[]` for child threads.
   */
  similarThreads: {
    input: z.object({ threadId: z.string().min(1).max(200) }),
    output: z.object({ items: z.array(similarThreadItemSchema) }),
  },
  /** Read-only diagnostic snapshot of Similar threads matching and embedding state. */
  similarThreadsDebug: {
    input: z.object({ threadId: z.string().min(1).max(200) }),
    output: similarThreadsDebugSchema,
  },
  /**
   * Hybrid keyword + semantic search over active and archived threads for the
   * Workstreams search dialog. Degrades cleanly to keyword-only matches on
   * spend-cap pauses or empty embedding indexes.
   */
  searchThreads: {
    input: z.object({
      query: z.string().min(1).max(500),
      scope: threadSearchScopeSchema.optional(),
      workstreamId: z.string().min(1).max(200).nullable().optional(),
      limit: z.number().int().min(1).max(50).optional(),
    }),
    output: threadSearchResponseSchema,
  },
  workstreamMigrationPreview: {
    input: workstreamMigrationInput.nullable(),
    output: z.object({
      id: z.string(),
      fingerprint: z.string(),
      workstreams: z.array(workstreamSchema),
      removed: z.array(
        z.object({
          id: z.string(),
          path: z.string(),
          targetId: z.string(),
          projectId: z.string().nullable(),
          projectSource: z
            .enum(["manual", "learned", "disabled"])
            .nullable()
            .optional(),
        }),
      ),
      changes: z.array(
        z.object({
          threadId: z.string(),
          from: z.string(),
          to: z.string(),
          workstreamId: z.string(),
          source: z.string(),
        }),
      ),
      resets: z.array(
        z.object({
          threadId: z.string(),
          from: z.string(),
          source: z.string(),
        }),
      ),
      blockers: z.array(
        z.object({
          threadId: z.string().nullable(),
          workstreamId: z.string(),
          reason: z.string(),
        }),
      ),
    }),
  },
  workstreamMigrationApply: {
    input: z.object({ planId: z.string().min(1) }),
    output: z.object({
      backupId: z.string(),
      changed: z.number(),
      reset: z.number(),
    }),
  },
  workstreamMigrationBackup: {
    input: z.object({ backupId: z.string().min(1) }),
    output: z.unknown(),
  },
  tree: {
    input: z.null(),
    output: treeStateSchema,
  },
  workstreamCreate: {
    input: z.object({
      name: z.string().min(1).max(200),
      description: z.string().max(1000).default(""),
      parentId: z.string().min(1).nullable().optional(),
      aliases: z.array(z.string().max(80)).default([]),
    }),
    output: z.object({ workstream: workstreamSchema }),
  },
  workstreamRename: {
    input: z.object({
      workstreamId: z.string().min(1),
      name: z.string().min(1).max(200),
    }),
    output: z.object({ workstream: workstreamSchema }),
  },
  workstreamMove: {
    input: z.object({
      workstreamId: z.string().min(1),
      parentId: z.string().min(1).nullable(),
    }),
    output: z.object({ workstream: workstreamSchema }),
  },
  workstreamUpdate: {
    input: z.object({
      workstreamId: z.string().min(1),
      description: z.string().max(1000).optional(),
      aliases: z.array(z.string().max(80)).optional(),
      projectId: z.string().min(1).nullable().optional(),
      projectAutomatic: z.boolean().optional(),
    }),
    output: z.object({ workstream: workstreamSchema }),
  },
  workstreamMerge: {
    input: z.object({
      sourceWorkstreamId: z.string().min(1),
      targetWorkstreamId: z.string().min(1),
    }),
    output: z.object({ target: workstreamSchema }),
  },
  /** Chooses an existing workstream within the user's destination group and sets it manually. */
  threadMoveToGroup: {
    input: z.object({
      threadId: z.string().min(1),
      workstreamId: z.string().min(1),
    }),
    output: z.object({ assignment: workstreamAssignmentSchema }),
  },
  /** Sets a thread's workstream yourself; null means it has no workstream. */
  threadMove: {
    input: z.object({
      threadId: z.string().min(1),
      workstreamId: z.string().min(1).nullable(),
    }),
    output: z.object({ assignment: workstreamAssignmentSchema }),
  },
  /**
   * Hands a thread's workstream back to Workstreams ("Automatic") and settles it
   * now with the turn-end call.
   */
  threadAutomatic: {
    input: z.object({ threadId: z.string().min(1) }),
    output: z.object({ assignment: workstreamAssignmentSchema }),
  },
  /** The whole client snapshot, for a first load or a reconnect. */
  state: {
    input: z.null(),
    output: stateSchema,
  },
  /**
   * Only the named slices of `state`, for a client whose other slices are
   * current (see domain/changes.ts). Fields of other slices are absent.
   */
  stateSlices: {
    input: z.object({ slices: z.array(stateSliceSchema).min(1) }),
    output: z
      .object(stateFields)
      .partial()
      .extend({ changes: changeStampSchema }),
  },
  /**
   * Snoozes threads until a time, until a wake event (`until: null`), or
   * (`events`) until whichever comes first, with one change notification. Snoozing again replaces the
   * earlier snooze. A thread that is archived or gone is skipped; the call
   * fails only when none of them can be snoozed. Returns the snoozes stored.
   */
  snooze: {
    input: z.object({
      threadIds: snoozeIds,
      until: z.number().int().positive().nullable(),
      /** A timed snooze also ends at the first enabled wake event. */
      events: z.boolean().optional(),
      /** Optional note explaining why the thread was snoozed. */
      reason: z.string().max(MAX_SNOOZE_REASON).optional(),
    }),
    output: z.object({ snoozes: z.record(z.string(), snoozeSchema) }),
  },
  /** Saves the Snooze settings section's changes and tells every client. */
  setSnoozePrefs: {
    input: z.object({ patch: snoozePrefsPatchSchema }),
    output: z.object({ prefs: snoozePrefsSchema }),
  },
  /** Wakes snoozed threads now; returns the ones that were snoozed. */
  unsnooze: {
    input: z.object({ threadIds: snoozeIds }),
    output: z.object({ woke: z.array(z.string()) }),
  },
  /** Dismisses Up Next handoff protection for a thread's current turn revision. */
  dismissUpNextProtection: {
    input: z.object({
      threadId: z.string().min(1),
      revision: z.number(),
    }),
    output: z.object({ ok: z.boolean() }),
  },
  /**
   * Stores the sidebar's arrangement: every workstream top to bottom, the
   * focused workstreams (a set), or one group's threads (a section
   * id or "other") top to bottom.
   */
  reorder: {
    input: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("workstreams"), ids: idList }),
      z.object({ kind: z.literal("focused"), ids: idList }),
      z.object({
        kind: z.literal("threads"),
        groupId: z.string().min(1),
        ids: idList,
      }),
    ]),
    output: z.object({ order: orderSchema }),
  },
  /** The working indicator's style, chosen in the plugin's settings section. */
  spinner: {
    input: z.null(),
    output: z.object({ spinner: spinnerSchema }),
  },
  /** Stores the working indicator's style and pushes it to every client. */
  setSpinner: {
    input: z.object({ spinner: spinnerSchema }),
    output: z.object({ spinner: spinnerSchema }),
  },
  /** The recap whose Archive button may show: the thread has no outstanding work. */
  archiveStatus: {
    input: z.object({ threadId: z.string().min(1) }),
    output: z.object({ recapId: z.string().nullable() }),
  },
  /** Archives the thread from its recap, rechecking outstanding work first. */
  archive: {
    input: z.object({ threadId: z.string().min(1), recapId: z.string() }),
    output: z.object({ ok: z.literal(true) }),
  },
  /**
   * The Workstreams page queue's actions on a thread. `threadSend` sends the
   * user's message (queued behind a turn underway); `threadArchive` archives
   * the thread with its child threads, and `threadUnarchive` brings it back, for
   * Undo.
   */
  threadSend: {
    input: z.object({
      threadId: z.string().min(1),
      text: z.string().trim().min(1).max(20_000),
    }),
    output: z.object({ ok: z.literal(true) }),
  },
  threadArchive: {
    input: z.object({ threadId: z.string().min(1) }),
    output: z.object({ ok: z.literal(true) }),
  },
  threadUnarchive: {
    input: z.object({ threadId: z.string().min(1) }),
    output: z.object({ ok: z.literal(true) }),
  },
  /**
   * The thread this app has open, or null away from threads. Stream Deck keys
   * leave out the thread open in the app that reported last.
   */
  streamDeckViewing: {
    input: z
      .object({ threadId: z.string().min(1).max(200).nullable() })
      .strict(),
    output: z.object({ ok: z.literal(true) }),
  },
  /**
   * Where each thread's files live, to resolve file links in its recap on
   * the Workstreams page queue; threads without an environment, or unreadable, are left out.
   */
  recapFiles: {
    input: z.object({ threadIds: z.array(z.string().min(1)).max(200) }),
    output: z.object({
      files: z.record(
        z.string(),
        z.object({
          environmentId: z.string(),
          root: z.string().nullable(),
          hostId: z.string().nullable(),
        }),
      ),
    }),
  },
  organizeStatus: {
    input: z
      .object({
        action: z.enum(["get", "rebuild"]).optional(),
      })
      .nullable()
      .default(null),
    output: z.object({ state: organizerStateSchema }),
  },
  suggestions: {
    input: z.null().default(null),
    output: z.object({ state: suggestionsStateSchema }),
  },
  /** Asks for splits and a tidy pass now. */
  suggestionsRun: {
    input: z.null().default(null),
    output: z.object({ state: suggestionsStateSchema }),
  },
  suggestionsDecide: {
    input: z.object({
      ids: z.array(z.string().min(1)).min(1).max(100),
      decision: z.enum(["accept", "decline"]),
    }),
    output: z.object({
      applied: z.array(z.string()),
      failed: z.array(z.object({ id: z.string(), reason: z.string() })),
      /** Each accepted suggestion's Activity entry, for Undo. */
      entries: z.record(z.string(), z.string()),
      state: suggestionsStateSchema,
    }),
  },
  /**
   * Undoes a decision just made: an accepted suggestion's Activity entry is
   * undone (`entryId`, from `suggestionsDecide`), and the suggestion waits
   * for review again.
   */
  suggestionsReopen: {
    input: z.object({ id: z.string().min(1), entryId: z.string().optional() }),
    output: z.object({ state: suggestionsStateSchema }),
  },
  /**
   * Acquires, renews, or releases a review-pane pause lease. While any lease is
   * active, automatic suggestion passes pause so pending suggestions do not
   * shift under the user's cursor; leases expire automatically if a pane drops.
   */
  suggestionsReviewing: {
    input: z.object({ id: z.string().min(1), active: z.boolean() }),
    output: z.object({}),
  },
  /** Analysis calls and journal events for one thread, newest first. */
  threadActivity: {
    input: z.object({ threadId: z.string().min(1) }),
    output: z.object({
      entries: z.array(entrySchema),
      traces: z.array(traceSummarySchema),
    }),
  },
  journal: {
    input: z
      .object({
        limit: z.number().int().min(1).max(500).optional(),
        before: z.number().optional(),
        external: z.boolean().optional(),
      })
      .nullable(),
    output: z.object({
      entries: z.array(
        // Debug traces of the model calls behind each entry.
        entrySchema.extend({ traceIds: z.array(z.string()) }),
      ),
    }),
  },
  undo: {
    input: z.object({ entryId: z.string().min(1) }),
    output: z.object({ entry: entrySchema }),
  },
  refresh: { input: z.null(), output: z.object({ changed: z.boolean() }) },
  /**
   * Debug traces, newest first: the given ids, the calls linked
   * to one thread, entry, proposal, workstream, or organizing run, or the
   * latest of every kind.
   */
  traces: {
    input: z.object({
      ids: z.array(z.string()).max(500).optional(),
      link: linkSchema.optional(),
      kind: z.enum(TRACE_KINDS).optional(),
      limit: z.number().int().min(1).max(500).optional(),
      /** Page cursor: the last trace of the previous page. */
      before: z.object({ at: z.number(), id: z.string() }).optional(),
    }),
    output: z.object({ traces: z.array(traceSummarySchema) }),
  },
  /** One trace in full: prompt, reasoning, response, parsed result, links. */
  trace: {
    input: z.object({ id: z.string().min(1) }),
    output: z.object({ trace: traceSchema.nullable() }),
  },
  /** Sends a trace's prompt to its model again; changes nothing else. */
  traceReplay: {
    input: z.object({ id: z.string().min(1) }),
    output: z.object({ trace: traceSchema }),
  },
  traceClear: {
    input: z.null(),
    output: z.object({ removed: z.number() }),
  },
  /**
   * Starts a visible thread about one AI-generated result. The debug UI
   * composes the brief (the suggestion, its facts, the recorded calls) and
   * this spawns the thread in Workstreams' project and answers with its id.
   */
  debugThread: {
    input: z.object({
      /** The thread's title. */
      title: z.string().min(1).max(200),
      /** The opening message. */
      message: z.string().min(1).max(400_000),
    }),
    output: z.object({ threadId: z.string() }),
  },
  /**
   * Resolves where a Workstreams debug feedback thread will start (project and
   * workstream) so the composer can display the destination and upload
   * screenshots directly to the target project.
   */
  debugFeedbackTarget: {
    input: z.null(),
    output: z.object({
      projectId: z.string().nullable(),
      projectName: z.string().nullable(),
      workstreamId: z.string().nullable(),
      workstreamName: z.string().nullable(),
      error: z.string().nullable(),
    }),
  },
  /**
   * Starts a debug feedback thread about the given thread in a new worktree of
   * Workstreams' project (assigned to the Workstreams workstream), carrying the
   * user's message, attached screenshots, and diagnostic context gathered from
   * Workstreams and BB.
   */
  debugFeedback: {
    input: z
      .object({
        threadId: z.string().min(1),
        message: z.string().max(50_000),
        screenshots: z.array(feedbackScreenshotSchema).max(10).optional(),
        clientContext: feedbackClientContextSchema.nullable().optional(),
      })
      .refine(
        (value) =>
          value.message.trim().length > 0 ||
          (value.screenshots?.length ?? 0) > 0,
        "Provide a message or at least one screenshot.",
      ),
    output: z.object({
      threadId: z.string(),
      projectId: z.string(),
      workstreamId: z.string().nullable(),
    }),
  },
  /**
   * Aggregate provider usage for the Usage page: totals, buckets, groupings,
   * the current windows, the limits' state, and the detectors' flags.
   */
  usage: {
    input: z.object({ range: z.enum(USAGE_RANGES) }),
    output: usageReportSchema,
  },
  /** The light read behind the Page menu's mark: the limits' level and flag count. */
  usageStatus: {
    input: z.null(),
    output: usageIndicatorSchema,
  },
  /**
   * Lets model calls through past the caps reached now, until each cap's
   * window resets. Warnings stay.
   */
  usageResume: {
    input: z.null(),
    output: z.object({ state: spendStateSchema }),
  },
  /**
   * Every tracked pull request with the threads that link it, ended ones
   * included, ordered ready, failing, running, waiting, draft, then merged
   * and closed. The server publishes `pull-requests-changed` when the answer
   * changes.
   */
  pullRequests: {
    input: z.object({}),
    output: z.object({ items: z.array(trackedPullRequestSchema) }),
  },
  /**
   * Read-only diagnostic snapshot of every GitHub and pull request integration
   * lifecycle for the debug UI.
   */
  pullRequestDebug: {
    input: z.null(),
    output: pullRequestDebugSnapshotSchema,
  },
  /** Reads one tracked pull request immediately from its captured machine for the debug UI. */
  pullRequestDebugRefresh: {
    input: z.object({ id: z.string().min(1) }),
    output: z.object({ item: trackedPullRequestSchema.nullable() }),
  },
  pullRequestWatchCancel: {
    input: z.object({ id: z.string().min(1) }),
    output: z.object({ cancelled: z.boolean() }),
  },
  pullRequestWatchCheckNow: {
    input: z.object({ id: z.string().min(1) }),
    output: z.object({ watch: prWatchSummarySchema.nullable() }),
  },
  /**
   * Links a pull request to a thread and reads it through the thread's
   * machine, as `bb workstreams pr track` does.
   */
  pullRequestTrack: {
    input: z.object({
      url: z.string().min(1).max(2048),
      threadId: z.string().min(1),
      role: z.enum(PULL_REQUEST_LINK_ROLES).nullable().optional(),
    }),
    output: z.object({
      outcome: z.enum(["tracked", "linked", "updated", "unchanged"]),
      item: trackedPullRequestSchema,
      readError: z.string().nullable(),
    }),
  },
  /**
   * Reads commit metadata (subject, body, author, date, parents, diffstat,
   * changed files, and GitHub URL) from an environment's local git checkout,
   * falling back to GitHub via the host's `gh` CLI when a commit URL is given.
   */
  commitMetadata: {
    input: z.object({
      environmentId: z.string().min(1).nullable().optional(),
      sha: z.string().regex(COMMIT_SHA_PATTERN),
      url: z.string().url().max(2048).optional(),
    }),
    output: z.object({ commit: commitMetadataSchema.nullable() }),
  },
  todo_create: {
    input: z.object({
      title: z.string().min(1).max(TODO_TITLE_MAX),
      notes: z.string().max(TODO_NOTES_MAX).nullable().optional(),
      url: z.string().max(TODO_URL_MAX).nullable().optional(),
      priority: z.enum(TODO_PRIORITIES).optional(),
      workstreamId: z.string().min(1).nullable().optional(),
      threadId: z.string().min(1).nullable().optional(),
      dueAt: z.number().int().nullable().optional(),
    }),
    output: z.object({ todo: todoSchema }),
  },
  todo_update: {
    input: z.object({
      id: z.string().min(1),
      title: z.string().min(1).max(TODO_TITLE_MAX).optional(),
      notes: z.string().max(TODO_NOTES_MAX).nullable().optional(),
      url: z.string().max(TODO_URL_MAX).nullable().optional(),
      priority: z.enum(TODO_PRIORITIES).optional(),
      status: z.enum(TODO_STATUSES).optional(),
      workstreamId: z.string().min(1).nullable().optional(),
      threadId: z.string().min(1).nullable().optional(),
      dueAt: z.number().int().nullable().optional(),
      snoozedUntil: z.number().int().nullable().optional(),
    }),
    output: z.object({ todo: todoSchema }),
  },
  todo_complete: {
    input: z.object({ id: z.string().min(1) }),
    output: z.object({ todo: todoSchema }),
  },
  todo_reopen: {
    input: z.object({ id: z.string().min(1) }),
    output: z.object({ todo: todoSchema }),
  },
  todo_snooze: {
    input: z.object({
      id: z.string().min(1),
      until: z.number().int().positive().nullable(),
    }),
    output: z.object({ todo: todoSchema }),
  },
  todo_delete: {
    input: z.object({ id: z.string().min(1) }),
    output: z.object({ deleted: z.boolean() }),
  },
});

export type RpcContract = typeof rpcContract;
