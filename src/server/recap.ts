/*
 * Agent recaps: the recap tool, its per-thread store, and waiting checks that
 * wake a thread when a reported async task or pull request settles.
 *
 * A recap belongs to the turn that reported it. Any fresh input clears it, so
 * a stored recap always describes the thread's latest turn.
 *
 * A waiting check starts a turn in the user's thread, which spends on that
 * thread's model. It asks the spend guard first and leaves a usage row after.
 * While a cap pauses calls nothing is sent and nothing is reserved: the
 * waiting check stays as it was, and `sendDeferred` sends what was held back
 * once calls resume.
 */
import { randomUUID } from "node:crypto";
import type {
  BbPluginApi,
  MessageDispatchHookContext,
} from "@get-bb/plugin-sdk";
import { z } from "zod";
import {
  RECAP_INSTRUCTIONS,
  RECAP_TOOL,
  RECAP_TOOL_DESCRIPTION,
  recapInputSchema,
  withHeadline,
  recapToolSchema,
  recapMarkdown,
  recapSchema,
  toRecap,
  type Recap,
} from "../domain/recap.ts";
import type { RecapPrefs } from "../domain/recapPrefs.ts";
import type { UsageSource, UsageStatus } from "../domain/usage.ts";
import { MAX_WATCHDOG_EXTENSIONS } from "../domain/waitingWatchdog.ts";
import type { Database } from "./db.ts";
import { UserError } from "./service.ts";
import { SpendCapError } from "./spendGuard.ts";
import { ToolLoopGuard } from "./toolLoopGuard.ts";
import { isPrivateWorkstreamsInput } from "./internalDispatch.ts";
import { threadTurnUsage, type UsageGate } from "./usage.ts";
import type { WaitingWatchdogService } from "./waitingWatchdog.ts";

type Row = {
  thread_id: string;
  epoch: number;
  accepted_turn: string | null;
  recap: string | null;
  dismissed: number;
  enrolled: number;
  input_key: string | null;
  waiting_nudged: number;
  waiting_cancelled: number;
  waiting_next_at: number | null;
  waiting_checks: number;
};

const COMPACT_COMMAND = /^\/compact(?:\s|$)/i;

const PR_WAKE_GRACE_MS = 5 * 60_000;

/**
 * The stored recap as clients read it: a Waiting recap whose status check was
 * cancelled carries `cancelled`, so its thread's status falls back to
 * analysis (see `workView`).
 */
const RECAP_COLUMN = `CASE WHEN waiting_cancelled = 1 AND json_extract(recap, '$.state') = 'waiting'
  THEN json_set(recap, '$.cancelled', json('true')) ELSE recap END AS recap`;

export class AgentRecaps {
  private readonly controller = new AbortController();
  private readonly pending = new Map<string, Promise<void>>();
  private readonly repeat = new Set<string>();
  private readonly loopGuard: ToolLoopGuard;
  private readonly waitingOnPr = new Set<string>();
  private readonly waitingTimers = new Map<
    string,
    ReturnType<typeof setTimeout>
  >();
  private readonly waitingInFlight = new Set<string>();
  private readonly waitingChecks = new Set<Promise<void>>();
  /** Threads whose waiting check a spend cap held back. */
  private readonly heldWaiting = new Set<string>();
  /**
   * Whether each thread's turns are guarded against tool loops: recaps are
   * required and the thread is enrolled. The guard asks on every event batch
   * of an active thread; `configure`, `onArchived`, `forget` and
   * `prefsChanged` keep the answers current.
   */
  private readonly guarded = new Map<string, boolean>();

  constructor(
    private readonly deps: {
      bb: BbPluginApi;
      db: Database;
      prefs: () => RecapPrefs;
      /** Asked before a waiting check is sent, and told after. */
      usage: UsageGate;
      /** Optional server-side watchdog for awaited agents and tracked PRs. */
      watchdog?: WaitingWatchdogService;
      onWaitingCancelled?: (threadId: string) => void;
      /** A recap was accepted for this thread and turn. */
      onRecap?: (threadId: string, turnId: string) => void;
      /** A thread's recap record changed. */
      onChange: (threadId: string) => void;
    },
  ) {
    this.loopGuard = new ToolLoopGuard({
      bb: deps.bb,
      enabled: (threadId, fresh) => {
        const cached = this.guarded.get(threadId);
        if (cached !== undefined && !fresh) return cached;
        const row = this.deps.db
          .prepare("SELECT enrolled FROM ws_agent_recap WHERE thread_id = ?")
          .get(threadId) as Pick<Row, "enrolled"> | undefined;
        const guarded = deps.prefs().required && row?.enrolled === 1;
        this.guarded.set(threadId, guarded);
        return guarded;
      },
    });
  }

  /** The tool's registration and the instructions that go with it. */
  register(): void {
    for (const [threadId, recap] of Object.entries(this.all()))
      this.scheduleWaiting(threadId, recap);
    this.deps.bb.events.on(
      "experimental_thread.events",
      ({ thread, sequence }) => {
        if (thread.status === "active")
          return this.loopGuard.observe(thread.id, sequence);
      },
    );
    this.deps.bb.agents.registerTool({
      name: RECAP_TOOL,
      description: RECAP_TOOL_DESCRIPTION,
      // Tool instructions have their own budget; sharing `configure`'s with
      // the question instructions would cut these short.
      instructions: RECAP_INSTRUCTIONS,
      // A visible row keeps each recap in the thread's timeline. BB renders
      // plugin tool rows itself, so the title is fixed and the recap is the
      // row's output.
      presentation: {
        label: { pending: "Writing recap", completed: "Recap" },
        tint: { light: "#0284c7", dark: "#38bdf8" },
      },
      parameters: recapToolSchema,
      execute: async (input, ctx) => {
        const validated = recapInputSchema.parse(withHeadline(input));
        const epoch = this.row(ctx.threadId).epoch;
        const turnId = await this.latestTurn(ctx.threadId, ctx.signal);
        const recap = toRecap(validated, {
          id: randomUUID(),
          turnId,
          at: Date.now(),
        });
        if (!this.accept(ctx.threadId, epoch, turnId, recap))
          throw new Error(
            "The conversation changed; report the recap for the current turn.",
          );
        this.deps.onRecap?.(ctx.threadId, turnId);
        this.scheduleWaiting(ctx.threadId, recap);
        this.deps.onChange(ctx.threadId);
        return recapMarkdown(recap);
      },
    });
  }

  /**
   * Called from `configure` at every session start and turn submit: whether
   * the session gets the recap tool. Enrollment follows the latest answer.
   */
  configure(threadId: string, enabled: boolean) {
    const prefs = this.deps.prefs();
    const on = enabled && prefs.required;
    this.row(threadId);
    this.deps.db
      .prepare("UPDATE ws_agent_recap SET enrolled = ? WHERE thread_id = ?")
      .run(Number(on), threadId);
    this.guarded.set(threadId, on);
    return {
      tools: on ? [RECAP_TOOL] : [],
    };
  }

  /** The recap preferences were saved; enrollment answers may have changed. */
  prefsChanged() {
    this.guarded.clear();
  }

  /**
   * The `message.dispatch` decision for a waiting check this class sent, or
   * null for any other input, which clears the thread's recap.
   */
  async onDispatch(ctx: MessageDispatchHookContext) {
    const mayHaveMarker =
      ctx.queuedMessages.length > 0 || isPrivateWorkstreamsInput(ctx);
    const queuedWait = mayHaveMarker
      ? /^\[Workstreams waiting ([a-f0-9-]+)\]/.exec(ctx.input.text)
      : null;
    const submission = ctx.experimental_submission;
    const waitingId =
      submission?.pluginId === this.deps.bb.pluginId
        ? z.object({ waitingRecapId: z.string() }).safeParse(submission.data)
        : null;
    const recapId =
      queuedWait?.[1] ??
      (waitingId?.success ? waitingId.data.waitingRecapId : null);
    if (recapId) {
      const turnId = await this.latestTurn(
        ctx.thread.id,
        this.controller.signal,
      ).catch(() => null);
      const stored = this.get(ctx.thread.id);
      const recap = stored?.recap;
      if (
        recap?.id !== recapId ||
        recap.state !== "waiting" ||
        recap.turnId !== turnId ||
        this.row(ctx.thread.id).waiting_nudged !== 1 ||
        stored?.waitingCancelled ||
        ctx.thread.status !== "idle" ||
        ctx.thread.archivedAt !== null ||
        ctx.thread.visibility !== "visible" ||
        ctx.thread.queuedMessageCount > ctx.queuedMessages.length
      )
        return {
          action: "reject",
          message: "Waiting check cancelled because the conversation changed.",
        } as const;
      this.reset(ctx.thread.id, null);
      this.deps.onChange(ctx.thread.id);
      return { action: "proceed" } as const;
    }
    // Bare `/compact` compacts context without running an agent turn; keep the
    // prior recap intact instead of wiping it.
    if (
      ctx.queuedMessages.length === 0 &&
      COMPACT_COMMAND.test(ctx.input.text.trim())
    )
      return null;
    this.reset(
      ctx.thread.id,
      ctx.queuedMessages.length
        ? ctx.queuedMessages.map((row) => row.id).join(",")
        : null,
    );
    this.deps.onChange(ctx.thread.id);
    return null;
  }

  /**
   * Notifies listeners when a durable Workstreams interactive form opens so
   * recap card surfaces stay synchronized.
   */
  onQuestionOpened(threadId: string, _turnId?: string | null) {
    if (!this.row(threadId).enrolled) return;
    this.deps.onChange(threadId);
  }

  /** Coalesces idle events per thread; a repeat during a check runs again. */
  onIdle(threadId: string): Promise<void> {
    this.loopGuard.forget(threadId);
    return this.reconcileOnIdle(threadId);
  }

  /**
   * Re-checks non-agent waiting recaps whenever tracked pull requests update,
   * so CI failure, completion, or merge wakes the parent immediately without
   * waiting for the next timer tick.
   */
  onPullRequestsChanged(): void {
    const watchdog = this.deps.watchdog;
    if (!watchdog || this.controller.signal.aborted) return;
    const rows = this.deps.db
      .prepare(
        `SELECT thread_id, recap FROM ws_agent_recap
         WHERE recap IS NOT NULL AND waiting_nudged = 0 AND waiting_cancelled = 0
           AND json_extract(recap, '$.state') = 'waiting'`,
      )
      .all() as Pick<Row, "thread_id" | "recap">[];
    for (const row of rows) {
      const recap = parse(row.recap);
      if (!recap || recap.state !== "waiting" || recap.waitingAgents?.length)
        continue;
      if (
        this.waitingInFlight.has(row.thread_id) ||
        this.waitsForPr(row.thread_id, recap)
      )
        continue;
      const run = (async () => {
        const pr = await watchdog.checkPullRequests({
          threadId: row.thread_id,
          recap,
          refresh: false,
          signal: this.controller.signal,
        });
        if (!pr.matched || pr.action !== "wake") return;
        this.cancelWaitingTimer(row.thread_id);
        await this.checkWaiting(row.thread_id, recap, {
          trigger: "pr-changed",
          reason: pr.reason,
        });
      })()
        .catch((error: unknown) => {
          if (!this.controller.signal.aborted)
            this.deps.bb.log.warn(
              `Pull-request waiting check failed for ${row.thread_id}: ${String(error)}`,
            );
        })
        .finally(() => this.waitingChecks.delete(run));
      this.waitingChecks.add(run);
    }
  }

  /**
   * Calls resumed after a spend cap: reschedules the waiting checks the cap
   * held back, each still subject to every check it had to pass.
   */
  sendDeferred(): void {
    if (this.controller.signal.aborted) return;
    const waiting = [...this.heldWaiting];
    this.heldWaiting.clear();
    for (const threadId of waiting) {
      const recap = this.get(threadId)?.recap;
      if (recap) this.scheduleWaiting(threadId, recap);
    }
  }

  /** Reconciles waiting state on idle, one run at a time per thread. */
  private reconcileOnIdle(threadId: string): Promise<void> {
    const running = this.pending.get(threadId);
    if (running) {
      this.repeat.add(threadId);
      return running;
    }
    const work = (async () => {
      do {
        this.repeat.delete(threadId);
        await this.reconcileWaitingOnIdle(threadId);
      } while (this.repeat.has(threadId) && !this.controller.signal.aborted);
    })()
      .catch((error: unknown) => {
        if (!this.controller.signal.aborted)
          this.deps.bb.log.warn(
            `Waiting reconcile failed for ${threadId}: ${String(error)}`,
          );
      })
      .finally(() => {
        this.pending.delete(threadId);
        this.repeat.delete(threadId);
      });
    this.pending.set(threadId, work);
    return work;
  }

  onArchived(threadId: string) {
    this.cancelWaitingTimer(threadId);
    this.loopGuard.forget(threadId);
    this.deps.db
      .prepare("UPDATE ws_agent_recap SET enrolled = 0 WHERE thread_id = ?")
      .run(threadId);
    this.guarded.set(threadId, false);
  }

  forget(threadId: string) {
    this.cancelWaitingTimer(threadId);
    this.loopGuard.forget(threadId);
    this.guarded.delete(threadId);
    this.heldWaiting.delete(threadId);
    this.deps.db
      .prepare("DELETE FROM ws_agent_recap WHERE thread_id = ?")
      .run(threadId);
  }

  /** The thread's recap for its latest turn, dismissed or not. */
  get(
    threadId: string,
  ): { recap: Recap; dismissed: boolean; waitingCancelled: boolean } | null {
    const row = this.deps.db
      .prepare(
        "SELECT recap, dismissed, waiting_cancelled FROM ws_agent_recap WHERE thread_id = ?",
      )
      .get(threadId) as
      Pick<Row, "recap" | "dismissed" | "waiting_cancelled"> | undefined;
    const recap = parse(row?.recap ?? null);
    return recap
      ? {
          recap,
          dismissed: row!.dismissed === 1,
          waitingCancelled: row!.waiting_cancelled === 1,
        }
      : null;
  }

  /** Every stored recap, archived threads' included. */
  all(): Record<string, Recap> {
    return this.read(
      `SELECT thread_id, ${RECAP_COLUMN} FROM ws_agent_recap WHERE recap IS NOT NULL`,
    );
  }

  forThreads(
    threadIds: readonly string[],
    view: "current" | "reported" = "current",
  ): Record<string, Recap> {
    return this.read(
      `SELECT thread_id, ${view === "reported" ? "recap" : RECAP_COLUMN} FROM ws_agent_recap
       WHERE thread_id IN (SELECT value FROM json_each(?)) AND recap IS NOT NULL`,
      JSON.stringify(threadIds),
    );
  }

  /**
   * The stored recaps of visible, non-archived threads (`ws_seen_thread`),
   * for client snapshots. Clients read any other thread's recap on demand.
   */
  visible(): Record<string, Recap> {
    return this.read(
      `SELECT r.thread_id, ${RECAP_COLUMN} FROM ws_seen_thread t
       CROSS JOIN ws_agent_recap r ON t.thread_id = r.thread_id
       WHERE r.recap IS NOT NULL`,
    );
  }

  /** Ids of the `visible()` recaps whose card is dismissed. */
  visibleDismissedIds(): string[] {
    return (
      this.deps.db
        .prepare(
          `SELECT json_extract(r.recap, '$.id') AS id FROM ws_seen_thread t
           CROSS JOIN ws_agent_recap r ON t.thread_id = r.thread_id
           WHERE r.dismissed = 1 AND r.recap IS NOT NULL`,
        )
        .all() as { id: string | null }[]
    )
      .map((row) => row.id)
      .filter((id): id is string => typeof id === "string");
  }

  private read(sql: string, ...params: string[]): Record<string, Recap> {
    const rows = this.deps.db.prepare(sql).all(...params) as Pick<
      Row,
      "thread_id" | "recap"
    >[];
    const out: Record<string, Recap> = {};
    for (const row of rows) {
      const recap = parse(row.recap);
      if (recap) out[row.thread_id] = recap;
    }
    return out;
  }

  /**
   * Hides the card on every client; the sidebar keeps the recap's state.
   * Dismissing a waiting card also cancels its status check, durably, so a
   * restored card stays cancelled, and the thread's status falls back to
   * analysis.
   */
  dismiss(threadId: string, recapId: string) {
    if (this.get(threadId)?.recap.state === "waiting") {
      if (this.get(threadId)?.recap.id !== recapId)
        throw new Error("This recap is no longer current.");
      this.cancelWaiting(threadId, recapId);
    }
    this.setDismissed(threadId, recapId, true);
  }

  /** Restores the current recap card on every client. */
  restore(threadId: string, recapId: string) {
    this.setDismissed(threadId, recapId, false);
  }

  /**
   * Sends one of the current recap's suggested next actions as the user's
   * message, queued behind any running turn. Queued behind, because the card
   * is only shown while the thread is idle; the message dispatches as fresh
   * input, which clears the recap like any user message.
   */
  async sendNext(threadId: string, recapId: string, action: string) {
    const stored = this.get(threadId);
    if (stored?.recap.id !== recapId)
      throw new UserError("This recap is no longer current.");
    if (
      !stored.recap.next.some((suggestion) =>
        typeof suggestion === "string"
          ? suggestion === action
          : suggestion.message === action,
      )
    )
      throw new UserError("This action is no longer offered.");
    await this.deps.bb.sdk.threads.send({
      threadId,
      mode: "queue-if-active",
      input: [{ type: "text", text: action, mentions: [] }],
    });
  }

  private setDismissed(threadId: string, recapId: string, dismissed: boolean) {
    if (this.get(threadId)?.recap.id !== recapId)
      throw new Error("This recap is no longer current.");
    this.deps.db
      .prepare("UPDATE ws_agent_recap SET dismissed = ? WHERE thread_id = ?")
      .run(dismissed ? 1 : 0, threadId);
    this.deps.onChange(threadId);
  }

  async dispose() {
    this.controller.abort();
    for (const threadId of this.waitingTimers.keys())
      this.cancelWaitingTimer(threadId);
    await Promise.allSettled([
      ...this.waitingChecks,
      ...this.pending.values(),
      this.loopGuard.dispose(),
    ]);
  }

  private row(threadId: string): Row {
    this.deps.db
      .prepare("INSERT OR IGNORE INTO ws_agent_recap (thread_id) VALUES (?)")
      .run(threadId);
    return this.deps.db
      .prepare("SELECT * FROM ws_agent_recap WHERE thread_id = ?")
      .get(threadId) as Row;
  }

  private async latestTurn(threadId: string, signal: AbortSignal) {
    const [start] = await this.deps.bb.sdk.threads.events.list({
      threadId,
      types: ["turn/started"],
      order: "desc",
      limit: "1",
      signal,
    });
    if (!start || start.scope.kind !== "turn")
      throw new Error("No current agent turn.");
    return start.scope.turnId;
  }

  /** Records the turn's recap, unless fresh input arrived since `epoch`. */
  private accept(
    threadId: string,
    epoch: number,
    turnId: string,
    recap: Recap,
  ): boolean {
    return (
      this.deps.db
        .prepare(
          `UPDATE ws_agent_recap SET accepted_turn = ?, recap = ?,
             waiting_nudged = 0, waiting_cancelled = 0,
             waiting_next_at = NULL, waiting_checks = 0, dismissed = 0
           WHERE thread_id = ? AND epoch = ?`,
        )
        .run(turnId, JSON.stringify(recap), threadId, epoch).changes === 1
    );
  }

  /** Fresh input: a new epoch and no recap. */
  private reset(threadId: string, inputKey: string | null) {
    const row = this.row(threadId);
    // A queued group dispatches more than once; only its first attempt is new.
    if (inputKey !== null && row.input_key === inputKey) return;
    this.cancelWaitingTimer(threadId);
    this.loopGuard.forget(threadId);
    this.deps.db
      .prepare(
        `UPDATE ws_agent_recap SET epoch = epoch + 1,
           accepted_turn = NULL, recap = NULL, dismissed = 0, waiting_nudged = 0, waiting_cancelled = 0,
           waiting_next_at = NULL, waiting_checks = 0, input_key = ?
         WHERE thread_id = ?`,
      )
      .run(inputKey, threadId);
  }

  /**
   * Whether the spend guard lets a turn start in the thread now. A refusal
   * holds the thread in `held` for `sendDeferred`.
   */
  private admitted(
    threadId: string,
    source: UsageSource,
    held: Set<string>,
  ): boolean {
    try {
      this.deps.usage.admit(source);
      return true;
    } catch {
      held.add(threadId);
      return false;
    }
  }

  /**
   * Sends a message that starts a turn in the thread and counts it. A send
   * that fails is counted too, since a turn may have started before it did.
   */
  private async startTurn(
    threadId: string,
    source: "waiting-check",
    send: () => Promise<unknown>,
  ): Promise<void> {
    const started = Date.now();
    let status: UsageStatus = "failed";
    try {
      await send();
      status = "ok";
    } finally {
      this.deps.usage.record(
        threadTurnUsage({
          at: started,
          source,
          threadId,
          status,
          durationMs: Date.now() - started,
        }),
      );
    }
  }

  private cancelWaitingTimer(threadId: string) {
    this.waitingOnPr.delete(threadId);
    const timer = this.waitingTimers.get(threadId);
    if (timer) clearTimeout(timer);
    this.waitingTimers.delete(threadId);
  }

  cancelCurrentWaiting(threadId: string): void {
    const recap = this.get(threadId)?.recap;
    if (recap?.state === "waiting") this.cancelWaiting(threadId, recap.id);
  }

  private cancelWaiting(threadId: string, recapId: string): void {
    const changed = this.deps.db
      .prepare(
        `UPDATE ws_agent_recap SET waiting_cancelled = 1
         WHERE thread_id = ? AND json_extract(recap, '$.id') = ?`,
      )
      .run(threadId, recapId).changes;
    if (changed > 0) {
      this.cancelWaitingTimer(threadId);
      this.deps.onWaitingCancelled?.(threadId);
      this.deps.onChange(threadId);
    }
  }

  /**
   * Returns true when `turnId` has a recorded `turn/completed` whose status is
   * not `"completed"` (for example `"interrupted"` after a manual stop).
   */
  private async turnEndedUnsuccessfully(
    threadId: string,
    turnId: string,
    signal: AbortSignal,
  ): Promise<boolean> {
    const [completed] = await this.deps.bb.sdk.threads.events
      .list({
        threadId,
        types: ["turn/completed"],
        order: "desc",
        limit: "1",
        signal,
      })
      .catch(() => []);
    return Boolean(
      completed &&
      completed.type === "turn/completed" &&
      completed.scope.kind === "turn" &&
      completed.scope.turnId === turnId &&
      completed.data.status !== "completed",
    );
  }

  private async reconcileWaitingOnIdle(threadId: string): Promise<void> {
    const stored = this.get(threadId);
    if (!stored || stored.recap.state !== "waiting") return;
    if (stored.waitingCancelled) {
      this.cancelWaitingTimer(threadId);
      return;
    }
    if (
      await this.turnEndedUnsuccessfully(
        threadId,
        stored.recap.turnId,
        this.controller.signal,
      )
    ) {
      this.cancelWaiting(threadId, stored.recap.id);
      return;
    }
    this.scheduleWaiting(threadId, stored.recap);
  }

  onPrWatchesChanged(): void {
    for (const threadId of [...this.waitingOnPr]) {
      const recap = this.get(threadId)?.recap;
      if (recap && !this.waitsForPr(threadId, recap))
        this.scheduleWaiting(threadId, recap);
    }
  }

  private waitsForPr(threadId: string, recap: Recap): boolean {
    // A claimed wake can still be in transit when the same snapshot reaches
    // the older PR watchdog. Neither path should wake this recap a second time.
    const now = Date.now();
    const row = this.deps.db
      .prepare(
        `SELECT status, triggered_at FROM ws_pr_watch WHERE thread_id = ? AND
      (status = 'active' OR (status = 'triggered' AND triggered_at >= ? AND triggered_at > ?))
      ORDER BY status, triggered_at DESC LIMIT 1`,
      )
      .get(threadId, recap.at, now - PR_WAKE_GRACE_MS) as
      { status: string; triggered_at: number } | undefined;
    if (!row) return false;
    this.cancelWaitingTimer(threadId);
    this.waitingOnPr.add(threadId);
    if (row.status === "triggered") {
      // A server restart between the claim and dispatch has no later watch
      // event to release the recap. Recheck locally at the end of the grace.
      const timer = setTimeout(
        () => this.scheduleWaiting(threadId, recap),
        row.triggered_at + PR_WAKE_GRACE_MS - now,
      );
      timer.unref();
      this.waitingTimers.set(threadId, timer);
    }
    return true;
  }

  private scheduleWaiting(threadId: string, recap: Recap) {
    this.cancelWaitingTimer(threadId);
    if (recap.state !== "waiting" || !recap.timeout) return;
    const row = this.deps.db
      .prepare(
        "SELECT waiting_nudged, waiting_cancelled, waiting_next_at FROM ws_agent_recap WHERE thread_id = ?",
      )
      .get(threadId) as
      | Pick<Row, "waiting_nudged" | "waiting_cancelled" | "waiting_next_at">
      | undefined;
    if (
      !row ||
      row.waiting_nudged === 1 ||
      row.waiting_cancelled === 1 ||
      this.waitsForPr(threadId, recap)
    )
      return;
    const targetAt = row.waiting_next_at ?? recap.at + recap.timeout * 1000;
    const timer = setTimeout(
      () => {
        this.waitingTimers.delete(threadId);
        const check = this.checkWaiting(threadId, recap, { trigger: "timer" })
          .catch((error: unknown) => {
            if (!this.controller.signal.aborted)
              this.deps.bb.log.warn(
                `Waiting check failed for ${threadId}: ${String(error)}`,
              );
          })
          .finally(() => this.waitingChecks.delete(check));
        this.waitingChecks.add(check);
      },
      Math.max(0, targetAt - Date.now()),
    );
    timer.unref();
    this.waitingTimers.set(threadId, timer);
  }

  private deferWaiting(
    threadId: string,
    recap: Recap,
    delaySeconds: number,
    reason: string,
  ): void {
    const nextAt = Date.now() + Math.max(1, delaySeconds) * 1000;
    const updated = this.deps.db
      .prepare(
        `UPDATE ws_agent_recap SET waiting_checks = waiting_checks + 1, waiting_next_at = ?
         WHERE thread_id = ? AND waiting_nudged = 0 AND waiting_cancelled = 0
           AND json_extract(recap, '$.id') = ?`,
      )
      .run(nextAt, threadId, recap.id).changes;
    if (!updated) return;
    this.deps.bb.log.info(
      `Waiting watchdog deferred ${threadId} for ${delaySeconds}s: ${reason}`,
    );
    this.scheduleWaiting(threadId, recap);
  }

  private async checkWaiting(
    threadId: string,
    recap: Recap,
    options: { trigger: "timer" | "pr-changed"; reason?: string } = {
      trigger: "timer",
    },
  ) {
    if (this.waitingInFlight.has(threadId) || this.waitsForPr(threadId, recap))
      return;
    this.waitingInFlight.add(threadId);
    try {
      const signal = this.controller.signal;
      const sdk = this.deps.bb.sdk;
      if ((await this.latestTurn(threadId, signal)) !== recap.turnId) return;
      if (await this.turnEndedUnsuccessfully(threadId, recap.turnId, signal)) {
        this.cancelWaiting(threadId, recap.id);
        return;
      }
      const thread = await sdk.threads.get({ threadId, signal });
      if (
        signal.aborted ||
        thread.status !== "idle" ||
        thread.archivedAt !== null ||
        thread.visibility !== "visible" ||
        thread.queuedMessageCount > 0 ||
        this.get(threadId)?.recap.id !== recap.id ||
        this.get(threadId)?.waitingCancelled
      )
        return;

      if (this.waitsForPr(threadId, recap)) return;
      let wakeReason: string | null = options.reason ?? null;
      const watchdog = this.deps.watchdog;
      if (watchdog && options.trigger === "timer") {
        const row = this.row(threadId);
        if (row.waiting_nudged === 1 || row.waiting_cancelled === 1) return;
        if (recap.waitingAgents?.length) {
          if (row.waiting_checks >= MAX_WATCHDOG_EXTENSIONS) {
            wakeReason = `Awaited agents were checked ${row.waiting_checks} times; waking parent to confirm progress.`;
          } else {
            let outcome: Awaited<
              ReturnType<WaitingWatchdogService["checkAgents"]>
            >;
            try {
              outcome = await watchdog.checkAgents({
                threadId,
                recap,
                checkNumber: row.waiting_checks + 1,
                signal,
              });
            } catch (error) {
              if (error instanceof SpendCapError) {
                this.heldWaiting.add(threadId);
                return;
              }
              throw error;
            }
            if (signal.aborted) return;
            if (outcome.action === "defer") {
              this.deferWaiting(
                threadId,
                recap,
                outcome.delaySeconds,
                outcome.reason,
              );
              return;
            }
            wakeReason = outcome.reason;
          }
        } else {
          const prOutcome = await watchdog.checkPullRequests({
            threadId,
            recap,
            refresh: true,
            signal,
          });
          if (signal.aborted) return;
          if (prOutcome.matched) {
            if (
              prOutcome.action === "defer" &&
              row.waiting_checks < MAX_WATCHDOG_EXTENSIONS
            ) {
              this.deferWaiting(
                threadId,
                recap,
                prOutcome.delaySeconds,
                prOutcome.reason,
              );
              return;
            }
            wakeReason =
              prOutcome.action === "wake"
                ? prOutcome.reason
                : `CI checks remained pending across ${row.waiting_checks} watchdog checks (${prOutcome.reason}).`;
          }
        }
      }

      // Re-check currentness after async watchdog work before reserving.
      if (
        signal.aborted ||
        this.get(threadId)?.recap.id !== recap.id ||
        this.get(threadId)?.waitingCancelled
      )
        return;
      if (this.waitsForPr(threadId, recap)) return;
      // Asked before the reservation, so a paused check can still be sent later.
      if (!this.admitted(threadId, "waiting-check", this.heldWaiting)) return;
      // Reserve once durably before sending; a reload cannot duplicate the prompt.
      const reserved = this.deps.db
        .prepare(
          `UPDATE ws_agent_recap SET waiting_nudged = 1
        WHERE thread_id = ? AND waiting_nudged = 0 AND waiting_cancelled = 0
          AND json_extract(recap, '$.id') = ?`,
        )
        .run(threadId, recap.id).changes;
      if (!reserved) return;
      const promptText = wakeReason
        ? `[Workstreams waiting ${recap.id}]\nThe waiting watchdog woke this thread: ${wakeReason}\nInspect the task, take recovery action or continue authorized work if ready, and report a recap. If it is still running normally, report waiting with a realistic timeout.`
        : `[Workstreams waiting ${recap.id}]\nThe waiting timeout expired. Check the status of the async task you reported, continue authorized work if ready, and report a recap. If it is still running, report waiting with a realistic timeout.`;
      await this.startTurn(threadId, "waiting-check", () =>
        sdk.threads.send({
          threadId,
          mode: "start",
          pluginSubmission: {
            pluginId: this.deps.bb.pluginId,
            data: { waitingRecapId: recap.id },
          },
          input: [
            {
              type: "text",
              visibility: "agent-only",
              mentions: [],
              text: promptText,
            },
          ],
        }),
      );
    } finally {
      this.waitingInFlight.delete(threadId);
    }
  }
}

function parse(raw: string | null): Recap | null {
  if (!raw) return null;
  try {
    const parsed = recapSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
