/**
 * The projection every surface of one plugin client shares. The sidebar,
 * phone Home, the page, the move to the next thread after archiving, and
 * the next-Up-Next command all draw the same threads and server state (one shared store
 * each), so they derive one projection from them: the first reader after a
 * change computes it, and every other reader gets the same object. Up Next
 * therefore ranks from the same projection, at the same clock reading,
 * wherever it is drawn.
 *
 * The clock is part of the derivation. A projection holds until its
 * deadline, the next moment the passage of time alone would change it (a
 * snooze ending, a workstream going dormant, a review going stale). Any read
 * at or past the deadline derives again, so a render after a late timer, or
 * an action that reads without subscribing, still sees the current state.
 * One timer per store renders the subscribers at the deadline, and runs only
 * while someone subscribes.
 */
import type { PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import {
  nextDormancyDeadline,
  projectWorkstreams,
  withPendingQuestions,
  type Projection,
  type Section,
} from "../domain/project.ts";
import type { Recap } from "../domain/recap.ts";
import { needsYou, upNextKind, workView } from "../domain/status.ts";
import {
  agedKind,
  nextUpNextDeadline,
  UP_NEXT_FRESH_WINDOWS,
  waitsOnUser,
  type UpNextOptions,
} from "../domain/upNext.ts";
import { computeUpNextPriority } from "../domain/upNextPriority.ts";
import {
  deriveProtectionTier,
  type PendingQuestionKind,
  type StoredUpNextSignals,
} from "../domain/upNextSignals.ts";
import type { ManualOrder } from "../domain/order.ts";
import { UP_NEXT_SHOWN, type Prefs } from "../domain/prefs.ts";
import { isSnoozed, type ThreadSnooze } from "../domain/snooze.ts";
import { nextTodoDeadline, type Todo } from "../domain/todos.ts";
import type { UpNextThreadPriority } from "../domain/upNextTodos.ts";
import type { StoredAnalysis } from "../server/analyzer.ts";

/** What the projection derives from, each a shared store's current value. */
export type ProjectionInputs = {
  readonly threads: readonly PluginSidebarThread[];
  readonly sections: readonly Section[];
  readonly analysis: Readonly<Record<string, StoredAnalysis>>;
  readonly lastViewedAt?: Readonly<Record<string, number>>;
  readonly upNextSignals?: Readonly<Record<string, StoredUpNextSignals>>;
  readonly protectWaiting?: boolean;
  readonly recaps: Readonly<Record<string, Recap>>;
  readonly pendingQuestions?: readonly string[];
  readonly pendingQuestionKinds?: Readonly<Record<string, PendingQuestionKind>>;
  readonly order: ManualOrder;
  readonly snoozes: Readonly<Record<string, ThreadSnooze>>;
  readonly todos: readonly Todo[];
};

/**
 * Computes a thread's mixed Up Next priority so Sidebar and Phone Home rank
 * threads beside todos identically.
 */
export function buildUpNextThreadPriority(
  kindOf: (thread: PluginSidebarThread) => ReturnType<typeof upNextKind>,
  server: {
    readonly upNextSignals?: Readonly<Record<string, StoredUpNextSignals>>;
    readonly recaps: Readonly<Record<string, Recap>>;
    readonly pendingQuestionKinds?: Readonly<
      Record<string, PendingQuestionKind>
    >;
  },
  protectWaiting: boolean,
  now: number,
): (thread: PluginSidebarThread) => UpNextThreadPriority {
  return (thread) => {
    const kind = agedKind(thread, kindOf(thread), now);
    const p = computeUpNextPriority({
      thread,
      kind,
      signals: server.upNextSignals?.[thread.id],
      recap: server.recaps[thread.id],
      pendingKind: server.pendingQuestionKinds?.[thread.id],
      protectWaiting,
      now,
    });
    return {
      raw: p.raw,
      escalated: p.escalated,
      urgentPending: thread.hasPendingInteraction && !p.deferredReviewCard,
      onYou: waitsOnUser(kind) || p.protection !== "normal",
    };
  };
}

export type SharedProjection = {
  readonly projection: Projection<PluginSidebarThread>;
  /** The clock reading the projection was derived at. */
  readonly now: number;
  /** When time alone next changes the projection; undefined for never. */
  readonly deadline: number | undefined;
};

type UpNextPrefs = Prefs["upNext"] | undefined;

const sameStringList = (
  a: readonly string[] | undefined,
  b: readonly string[] | undefined,
): boolean => {
  if (a === b) return true;
  const al = a?.length ?? 0;
  const bl = b?.length ?? 0;
  if (al !== bl) return false;
  for (let i = 0; i < al; i++) if (a![i] !== b![i]) return false;
  return true;
};

const sameInputs = (a: ProjectionInputs, b: ProjectionInputs) =>
  a.lastViewedAt === b.lastViewedAt &&
  a.threads === b.threads &&
  a.sections === b.sections &&
  a.analysis === b.analysis &&
  a.upNextSignals === b.upNextSignals &&
  a.protectWaiting === b.protectWaiting &&
  a.recaps === b.recaps &&
  a.pendingQuestions === b.pendingQuestions &&
  a.order === b.order &&
  a.snoozes === b.snoozes &&
  a.todos === b.todos;

function derive(
  inputs: ProjectionInputs,
  now: number,
  previous: Projection<PluginSidebarThread> | undefined,
): SharedProjection {
  const {
    sections,
    analysis,
    upNextSignals,
    protectWaiting = true,
    recaps,
    pendingQuestions,
    order,
    snoozes,
    todos = [],
  } = inputs;
  const threads = withPendingQuestions(inputs.threads, pendingQuestions).map(
    (thread) => {
      const lastViewedAt = inputs.lastViewedAt?.[thread.id];
      return lastViewedAt === undefined ? thread : { ...thread, lastViewedAt };
    },
  );
  const workOf = (thread: PluginSidebarThread) =>
    workView(thread, analysis[thread.id], recaps[thread.id]);
  const snoozedUntil = (thread: PluginSidebarThread) => {
    const snooze = snoozes[thread.id];
    return isSnoozed(snooze, now) ? snooze!.until : undefined;
  };
  const needsYouOf = (thread: PluginSidebarThread) =>
    needsYou(thread, workOf(thread));
  const protectionOf = protectWaiting
    ? (thread: PluginSidebarThread) =>
        deriveProtectionTier(upNextSignals?.[thread.id], thread, now)
    : undefined;
  const projection = projectWorkstreams(threads, sections, {
    now,
    needsYou: needsYouOf,
    order,
    snoozedUntil,
    previous,
  });
  const deadline = Math.min(
    ...Object.values(snoozes)
      .map((snooze) => snooze.until)
      .filter((until): until is number => until !== null && until > now),
    nextDormancyDeadline(threads, sections, {
      now,
      needsYou: needsYouOf,
      order,
      snoozedUntil,
    }) ?? Number.POSITIVE_INFINITY,
    nextUpNextDeadline(threads, {
      hasTodos: todos.length > 0,
      kindOf: (thread) => upNextKind(thread, workOf(thread)),
      protectionOf,
      now,
      snoozedUntil,
    }) ?? Number.POSITIVE_INFINITY,
    nextTodoDeadline(todos, now) ?? Number.POSITIVE_INFINITY,
  );
  return {
    projection,
    now,
    deadline: Number.isFinite(deadline) ? deadline : undefined,
  };
}

export class ProjectionStore {
  private inputs: ProjectionInputs | null = null;
  private value: SharedProjection | null = null;
  /** Advances each time the timer reaches a deadline. */
  private tick = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private timerAt: number | undefined;
  private listeners = new Set<() => void>();
  private upNext: {
    analysis: ProjectionInputs["analysis"];
    upNextSignals: ProjectionInputs["upNextSignals"];
    recaps: ProjectionInputs["recaps"];
    pendingQuestionKinds: ProjectionInputs["pendingQuestionKinds"];
    endedReviewThreads?: readonly string[];
    now: number;
    prefs: UpNextPrefs;
    value: UpNextOptions<PluginSidebarThread>;
  } | null = null;

  /**
   * The projection of `inputs` at the current clock reading. Readers with the
   * same inputs, by identity, share one result until its deadline.
   */
  read(inputs: ProjectionInputs): SharedProjection {
    const value = this.value;
    if (
      value !== null &&
      this.inputs !== null &&
      sameInputs(this.inputs, inputs) &&
      (value.deadline === undefined || Date.now() < value.deadline)
    )
      return value;
    this.value = derive(inputs, Date.now(), value?.projection);
    this.inputs = inputs;
    this.arm();
    return this.value;
  }

  /**
   * What Up Next ranks threads by (see `selectUpNext`), less the focused
   * workstreams, which each surface resolves for itself.
   */
  upNextOptions(
    {
      analysis,
      upNextSignals,
      recaps,
      pendingQuestionKinds,
      endedReviewThreads,
    }: Pick<
      ProjectionInputs,
      "analysis" | "upNextSignals" | "recaps" | "pendingQuestionKinds"
    > & { readonly endedReviewThreads?: readonly string[] },
    now: number,
    prefs: UpNextPrefs,
  ): UpNextOptions<PluginSidebarThread> {
    const cached = this.upNext;
    if (
      cached !== null &&
      cached.analysis === analysis &&
      cached.upNextSignals === upNextSignals &&
      cached.recaps === recaps &&
      cached.pendingQuestionKinds === pendingQuestionKinds &&
      sameStringList(cached.endedReviewThreads, endedReviewThreads) &&
      cached.now === now &&
      cached.prefs === prefs
    )
      return cached.value;
    const protectWaiting = prefs?.protectWaiting ?? true;
    const kindOf = (thread: PluginSidebarThread) =>
      upNextKind(
        thread,
        workView(thread, analysis[thread.id], recaps[thread.id]),
      );
    const priorityDetailOf = (thread: PluginSidebarThread) =>
      computeUpNextPriority({
        thread,
        kind: agedKind(thread, kindOf(thread), now),
        signals: upNextSignals?.[thread.id],
        recap: recaps[thread.id],
        pendingKind: pendingQuestionKinds?.[thread.id],
        protectWaiting,
        now,
      });
    const endedReviews =
      endedReviewThreads && endedReviewThreads.length > 0
        ? new Set(endedReviewThreads)
        : null;
    const value: UpNextOptions<PluginSidebarThread> = {
      kindOf,
      ...(protectWaiting
        ? {
            protectionOf: (thread: PluginSidebarThread) =>
              deriveProtectionTier(upNextSignals?.[thread.id], thread, now),
          }
        : {}),
      priorityOf: (thread: PluginSidebarThread) => priorityDetailOf(thread).raw,
      deferredPendingOf: (thread: PluginSidebarThread) =>
        priorityDetailOf(thread).deferredReviewCard,
      ...(endedReviews
        ? {
            exclude: (thread: PluginSidebarThread) =>
              endedReviews.has(thread.id),
          }
        : {}),
      now,
      shown: prefs?.shown ?? UP_NEXT_SHOWN.fallback,
      unreadFirst: prefs?.unreadFirst ?? true,
      fill: prefs?.fill ?? true,
      freshWithinMs: UP_NEXT_FRESH_WINDOWS[prefs?.freshWindow ?? "off"],
    };
    this.upNext = {
      analysis,
      upNextSignals,
      recaps,
      pendingQuestionKinds,
      endedReviewThreads,
      now,
      prefs,
      value,
    };
    return value;
  }

  /** The clock, as the deadlines move it; subscribers render when it does. */
  clock = (): number => this.tick;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    this.arm();
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) this.disarm();
    };
  };

  private advance = (): void => {
    this.timer = null;
    this.timerAt = undefined;
    this.tick++;
    for (const listener of [...this.listeners]) listener();
  };

  private arm(): void {
    const deadline = this.value?.deadline;
    if (this.listeners.size === 0 || deadline === undefined)
      return this.disarm();
    if (this.timerAt === deadline) return;
    this.disarm();
    this.timerAt = deadline;
    this.timer = setTimeout(this.advance, Math.max(0, deadline - Date.now()));
  }

  private disarm(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.timerAt = undefined;
  }
}

const stores = new WeakMap<object, ProjectionStore>();

/** The projection store for one plugin client, keyed like its other stores. */
export function projectionStoreFor(sdk: object): ProjectionStore {
  let store = stores.get(sdk);
  if (!store) {
    store = new ProjectionStore();
    stores.set(sdk, store);
  }
  return store;
}
