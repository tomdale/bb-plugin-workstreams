/**
 * Bounds on one composition of an enhanced document. Composition sends one
 * structured-output completion and at most one validation-error retry.
 */
export const PRESENTATION_LIMITS = {
  /** Model calls: one composition plus at most one retry on validation issues. */
  modelCalls: 2,
  /** The whole composition, including any retry. */
  deadlineMs: 120_000,
  /** Output tokens per model call (covers reasoning tokens plus document JSON). */
  maxTokens: 16_000,
  /**
   * Safety ceiling on raw response length eligible for composition. Generous
   * enough to cover long code sketches and detailed analyses (fenced code
   * blocks are hydrated by reference rather than re-emitted by the model).
   */
  responseChars: 64_000,
  /** User prompt excerpt supplied as turn context. */
  userPromptChars: 1_500,
  /** Thread goal supplied as turn context. */
  goalChars: 600,
  /** Thread digest supplied as turn context. */
  digestChars: 600,
  /** Prior substantive user requests supplied for orientation. */
  recentRequests: 6,
  recentRequestChars: 400,
  /** Prior brief headers from earlier turns in the same thread. */
  priorEnhancedResponses: 3,
  priorEnhancedResponseHeadlineChars: 160,
  priorEnhancedResponseLeadChars: 240,
  /** Tracked pull requests linked to the thread. */
  pullRequests: 6,
  pullRequestTitleChars: 160,
  pullRequestSummaryChars: 500,
  pullRequestFiles: 20,
  pullRequestFileChars: 200,
  titleChars: 300,
} as const;

/** How the server waits on the host: the deadline plus a small transport buffer. */
export const PRESENTATION_HOST_TIMEOUT_MS =
  PRESENTATION_LIMITS.deadlineMs + 5_000;
