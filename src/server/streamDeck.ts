/**
 * Up Next and Stream Deck + triage for the Stream Deck plugin in `stream-deck/`:
 * the routes it reads and acts through (see `domain/streamDeck.ts` for the wire
 * format), and the live feed that pushes a new snapshot whenever state changes.
 *
 * The snapshot ranks threads with the sidebar's own rules (`selectUpNext`),
 * from the same inputs the app's shared projection reads, so the keys list
 * what the sidebar lists once Show more is open, less the thread open in BB:
 * a key showing the thread already in front of the user would go nowhere.
 * The open thread is sent separately as `viewing`, alongside workstreams,
 * snoozed threads, user snooze presets, and Auto-advance state so Stream Deck +
 * dials and keys can filter, focus, and triage without leaving the deck. Each
 * app reports the thread it has open as it navigates and regains focus, and the
 * app that reported last is the one in front of the user. The feed does no work
 * until a Stream Deck connects and stops when the last one leaves.
 */
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import {
  STREAM_DECK_CHANNEL,
  STREAM_DECK_MARKS,
  STREAM_DECK_PROTOCOL,
  STREAM_DECK_ROUTES,
  type StreamDeckCommand,
  type StreamDeckMark,
  type StreamDeckSnapshot,
  type StreamDeckSnoozedThread,
  type StreamDeckSnoozePreset,
  type StreamDeckThread,
  type StreamDeckViewingThread,
  type StreamDeckWorkstream,
  type StreamDeckWorkstreamSummary,
} from "../domain/streamDeck.ts";
import type { StoredAnalysis } from "../domain/analysis.ts";
import type { ManualOrder } from "../domain/order.ts";
import type { WorkstreamTree } from "../domain/groups.ts";
import type { Prefs } from "../domain/prefs.ts";
import { slotMarkFor } from "../domain/presentation.ts";
import {
  projectWorkstreams,
  withPendingQuestions,
  type Row,
  type Section,
} from "../domain/project.ts";
import {
  endedReviewThreadIds,
  type TrackedPullRequest,
} from "../domain/pullRequests.ts";
import type { Recap } from "../domain/recap.ts";
import {
  DEFAULT_SNOOZE_PREFS,
  isSnoozed,
  shortWake,
  snoozeChoices,
  type SnoozePrefs,
  type ThreadSnooze,
} from "../domain/snooze.ts";
import { needsYou, upNextKind, workView } from "../domain/status.ts";
import {
  agedKind,
  waitsOnUser,
  selectUpNext,
  UP_NEXT_FRESH_WINDOWS,
} from "../domain/upNext.ts";
import { computeUpNextPriority } from "../domain/upNextPriority.ts";
import {
  deriveProtectionTier,
  type PendingQuestionKind,
  type StoredUpNextSignals,
} from "../domain/upNextSignals.ts";
import { upNextFocus } from "../domain/upNextNavigation.ts";
import { isRunningStatus } from "../domain/wake.ts";
import {
  colorForWorkstream,
  workstreamColorHex,
  type WorkstreamColor,
} from "../domain/workstreamColor.ts";
import type { InventoryThread } from "./inventory.ts";
import { UserError } from "./service.ts";

/** Everything a snapshot derives from, read together. */
export type StreamDeckInputs = {
  readonly threads: readonly InventoryThread[];
  readonly sections: readonly Section[];
  readonly analysis: Readonly<Record<string, StoredAnalysis>>;
  readonly lastViewedAt?: Readonly<Record<string, number>>;
  readonly upNextSignals?: Readonly<Record<string, StoredUpNextSignals>>;
  readonly recaps: Readonly<Record<string, Recap>>;
  /** Thread ids with an open durable question or PR approval card. */
  readonly pendingQuestions?: readonly string[];
  /** Card kind for each thread with an open durable card. */
  readonly pendingQuestionKinds?: Readonly<Record<string, PendingQuestionKind>>;
  readonly order: ManualOrder;
  readonly snoozes: Readonly<Record<string, ThreadSnooze>>;
  readonly snoozePrefs?: SnoozePrefs;
  readonly upNext: Prefs["upNext"];
  /** Section id → workstream id, as the workstream tree binds them. */
  readonly groups: Readonly<Record<string, string>>;
  /** The workstreams, groups, and layout, so focus covers a group's workstreams as in the sidebar. */
  readonly workstreams?: Pick<WorkstreamTree, "workstreams" | "layout">;
  /** Workstream id → its workstream color. */
  readonly colors: Readonly<Record<string, WorkstreamColor>>;
  /** Tracked pull requests, so ended review-only threads stay out of Up Next. */
  readonly pullRequests?: readonly TrackedPullRequest[];
  /** The thread open in the BB app the user used last, left out of Up Next. */
  readonly viewing?: string | null;
  readonly now: number;
};

const TITLE_MAX = 120;
const SHOWN_MARKS: ReadonlySet<string> = new Set<string>(STREAM_DECK_MARKS);
const OTHER_WORKSTREAM_COLOR = "#8a9099";

const clipTitle = (title: string): string =>
  title.length <= TITLE_MAX ? title : `${title.slice(0, TITLE_MAX - 1)}…`;

export function streamDeckSnapshot(
  inputs: StreamDeckInputs,
): StreamDeckSnapshot {
  const { sections, analysis, recaps, order, snoozes, now } = inputs;
  const threads = withPendingQuestions(
    inputs.threads,
    inputs.pendingQuestions,
  ).map((thread) => ({
    ...thread,
    lastViewedAt: inputs.lastViewedAt?.[thread.id],
  }));
  const workOf = (thread: InventoryThread) =>
    workView(thread, analysis[thread.id], recaps[thread.id]);
  const snoozedUntil = (thread: InventoryThread) => {
    const snooze = snoozes[thread.id];
    return isSnoozed(snooze, now) ? snooze!.until : undefined;
  };
  const projection = projectWorkstreams(threads, sections, {
    now,
    needsYou: (thread) => needsYou(thread, workOf(thread)),
    order,
    snoozedUntil,
  });
  const kindOf = (thread: InventoryThread) =>
    upNextKind(thread, workOf(thread));
  const protectWaiting = inputs.upNext.protectWaiting;
  const protectionOf = protectWaiting
    ? (thread: InventoryThread) =>
        deriveProtectionTier(inputs.upNextSignals?.[thread.id], thread, now)
    : undefined;
  const priorityDetailOf = (thread: InventoryThread) =>
    computeUpNextPriority({
      thread,
      kind: agedKind(thread, kindOf(thread), now),
      signals: inputs.upNextSignals?.[thread.id],
      recap: recaps[thread.id],
      pendingKind: inputs.pendingQuestionKinds?.[thread.id],
      protectWaiting,
      now,
    });
  const priorityOf = (thread: InventoryThread) => priorityDetailOf(thread).raw;
  const deferredPendingOf = (thread: InventoryThread) =>
    priorityDetailOf(thread).deferredReviewCard;
  const reviewCardThreads = inputs.pendingQuestionKinds
    ? Object.entries(inputs.pendingQuestionKinds)
        .filter(([, kind]) => kind === "pull-request-review")
        .map(([id]) => id)
    : [];
  const endedReviews = new Set(
    endedReviewThreadIds(inputs.pullRequests ?? [], reviewCardThreads),
  );
  const selection = selectUpNext(projection, {
    kindOf,
    protectionOf,
    priorityOf,
    deferredPendingOf,
    now,
    focused: upNextFocus(
      projection,
      order.focused,
      inputs.workstreams && { ...inputs.workstreams, bindings: inputs.groups },
    ),
    shown: inputs.upNext.shown,
    unreadFirst: inputs.upNext.unreadFirst,
    fill: inputs.upNext.fill,
    freshWithinMs: UP_NEXT_FRESH_WINDOWS[inputs.upNext.freshWindow],
    exclude: (thread) =>
      thread.id === inputs.viewing || endedReviews.has(thread.id),
  });
  const names = new Map(sections.map((section) => [section.id, section.name]));
  const workstreamOf = (
    workstreamId: string | null,
  ): StreamDeckWorkstream | null => {
    if (workstreamId === null) return null;
    const name = names.get(workstreamId);
    if (name === undefined) return null;
    return {
      id: workstreamId,
      name,
      color: workstreamColorHex(
        colorForWorkstream(workstreamId, {
          groups: inputs.groups,
          colors: inputs.colors,
        }),
      ),
    };
  };
  const toThread = ({
    thread,
    workstreamId,
  }: Pick<
    Row<InventoryThread>,
    "thread" | "workstreamId"
  >): StreamDeckThread => {
    // The server has no live row indicator; BB's thread status still carries
    // a failed turn, and Up Next never lists a thread that is working.
    const mark = slotMarkFor({ ...thread, indicator: "none" }, workOf(thread));
    return {
      id: thread.id,
      title: clipTitle(thread.title),
      workstream: workstreamOf(workstreamId),
      mark:
        mark && SHOWN_MARKS.has(mark.kind)
          ? (mark.kind as StreamDeckMark)
          : null,
      unread: thread.isUnread,
      onYou: waitsOnUser(agedKind(thread, kindOf(thread), now)),
    };
  };
  const rows = selection.rows.map(toThread);
  const more = selection.more.map(toThread);

  const visibleIds = new Set(threads.map((thread) => thread.id));
  const isTopLevel = (thread: InventoryThread) =>
    !thread.parentThreadId || !visibleIds.has(thread.parentThreadId);

  const viewingThread = inputs.viewing
    ? (threads.find((thread) => thread.id === inputs.viewing) ?? null)
    : null;
  const viewing: StreamDeckViewingThread | null = viewingThread
    ? {
        ...toThread({
          thread: viewingThread,
          workstreamId: viewingThread.sectionId ?? null,
        }),
        snoozed: isSnoozed(snoozes[viewingThread.id], now),
        running: isRunningStatus(viewingThread.status),
      }
    : null;

  const snoozed: StreamDeckSnoozedThread[] = threads
    .filter(
      (thread) => isTopLevel(thread) && isSnoozed(snoozes[thread.id], now),
    )
    .map((thread) => ({ thread, snooze: snoozes[thread.id]! }))
    .sort((a, b) => {
      const aUntil = a.snooze.until ?? Number.POSITIVE_INFINITY;
      const bUntil = b.snooze.until ?? Number.POSITIVE_INFINITY;
      if (aUntil !== bUntil) return aUntil - bUntil;
      return b.thread.latestAttentionAt - a.thread.latestAttentionAt;
    })
    .map(({ thread, snooze }) => ({
      id: thread.id,
      title: clipTitle(thread.title),
      workstream: workstreamOf(thread.sectionId ?? null),
      wake: shortWake(snooze.until, now),
      reason: snooze.reason ?? null,
    }));

  const prefs = inputs.snoozePrefs ?? DEFAULT_SNOOZE_PREFS;
  const snoozePresets: StreamDeckSnoozePreset[] = snoozeChoices(
    prefs.presets,
    now,
  ).map((choice) => ({
    id: choice.id,
    label: choice.label,
    hint: choice.hint,
    activity: choice.rule.kind === "activity",
    events: choice.events,
  }));
  const defaultSnoozePresetId =
    snoozePresets.find((preset) => preset.id === prefs.default)?.id ??
    snoozePresets[0]?.id ??
    null;

  // Summarize workstreams in sidebar order for the Workstream filter/focus dial.
  const allUpNext = [...rows, ...more];
  const countsByWorkstream = new Map<
    string,
    { count: number; unread: number; onYou: boolean }
  >();
  for (const thread of allUpNext) {
    const key = thread.workstream?.id ?? "other";
    const entry = countsByWorkstream.get(key) ?? {
      count: 0,
      unread: 0,
      onYou: false,
    };
    entry.count++;
    if (thread.unread || thread.onYou) entry.unread++;
    if (thread.onYou) entry.onYou = true;
    countsByWorkstream.set(key, entry);
  }
  const focusedSet = new Set(order.focused);
  const seenWorkstreams = new Set<string>();
  const workstreams: StreamDeckWorkstreamSummary[] = [];
  for (const group of projection.groups) {
    if (group.id === null) continue;
    const stats = countsByWorkstream.get(group.id);
    const focused = focusedSet.has(group.id);
    if (!stats && !focused) continue;
    const info = workstreamOf(group.id);
    if (!info) continue;
    seenWorkstreams.add(group.id);
    workstreams.push({
      id: info.id,
      name: info.name,
      color: info.color,
      focused,
      count: stats?.count ?? 0,
      unread: stats?.unread ?? 0,
      onYou: stats?.onYou ?? false,
    });
  }
  // Include any focused section whose threads are currently all snoozed/empty.
  for (const sectionId of order.focused) {
    if (seenWorkstreams.has(sectionId)) continue;
    const info = workstreamOf(sectionId);
    if (!info) continue;
    seenWorkstreams.add(sectionId);
    const stats = countsByWorkstream.get(sectionId);
    workstreams.push({
      id: info.id,
      name: info.name,
      color: info.color,
      focused: true,
      count: stats?.count ?? 0,
      unread: stats?.unread ?? 0,
      onYou: stats?.onYou ?? false,
    });
  }
  const otherStats = countsByWorkstream.get("other");
  if (otherStats) {
    workstreams.push({
      id: "other",
      name: "Other",
      color: OTHER_WORKSTREAM_COLOR,
      focused: false,
      count: otherStats.count,
      unread: otherStats.unread,
      onYou: otherStats.onYou,
    });
  }

  return {
    protocol: STREAM_DECK_PROTOCOL,
    rows,
    more,
    viewing,
    snoozed,
    snoozePresets,
    defaultSnoozePresetId,
    workstreams,
    autoAdvance: Boolean(
      inputs.upNext.showAdvanceToggle && inputs.upNext.advanceOnSend,
    ),
  };
}

type Socket = { send(data: string): void };

/** How long changes settle before the feed reads Up Next again. */
const SETTLE_MS = 300;
/** The least time between two reads, however busy BB is. */
const MIN_INTERVAL_MS = 1_000;
/** Reads again this often anyway, for changes that only time makes. */
const REFRESH_MS = 60_000;

/**
 * Pushes Up Next to connected Stream Decks: a read after changes settle, sent
 * only when the snapshot differs from the last one sent. Reads never overlap;
 * a change during a read schedules one more.
 */
export class StreamDeckFeed {
  private readonly sockets = new Set<Socket>();
  private last: string | null = null;
  private lastReadAt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private refresh: ReturnType<typeof setInterval> | null = null;
  private stopWatching: (() => void) | null = null;
  private reading = false;
  private again = false;
  private disposed = false;

  constructor(
    private readonly deps: {
      read: () => Promise<StreamDeckSnapshot>;
      /** Starts listening for BB's own thread changes; returns the stop. */
      watch: (changed: () => void) => (() => void) | null;
      log: (message: string) => void;
      now?: () => number;
    },
  ) {}

  add(socket: Socket): void {
    if (this.disposed) return;
    const first = this.sockets.size === 0;
    this.sockets.add(socket);
    if (first) {
      this.stopWatching = this.deps.watch(this.changed);
      this.refresh = setInterval(this.changed, REFRESH_MS);
    }
    if (this.last !== null) socket.send(this.last);
    else this.schedule(0);
  }

  remove(socket: Socket): void {
    if (!this.sockets.delete(socket) || this.sockets.size > 0) return;
    this.stop();
  }

  /** Something Up Next reads from changed. */
  changed = (): void => {
    if (this.sockets.size > 0) this.schedule(SETTLE_MS);
  };

  dispose(): void {
    this.disposed = true;
    this.sockets.clear();
    this.stop();
  }

  private stop(): void {
    this.stopWatching?.();
    this.stopWatching = null;
    if (this.refresh) clearInterval(this.refresh);
    this.refresh = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.last = null;
  }

  private schedule(delay: number): void {
    if (this.timer) return;
    const now = this.deps.now?.() ?? Date.now();
    const wait = Math.max(delay, this.lastReadAt + MIN_INTERVAL_MS - now);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.read();
    }, wait);
  }

  private async read(): Promise<void> {
    if (this.reading) {
      this.again = true;
      return;
    }
    this.reading = true;
    this.lastReadAt = this.deps.now?.() ?? Date.now();
    try {
      const json = JSON.stringify(await this.deps.read());
      if (this.sockets.size > 0 && json !== this.last) {
        this.last = json;
        for (const socket of this.sockets) socket.send(json);
      }
    } catch (error) {
      this.deps.log(`Reading Up Next for Stream Deck failed: ${String(error)}`);
    } finally {
      this.reading = false;
      if (this.again && this.sockets.size > 0) {
        this.again = false;
        this.schedule(SETTLE_MS);
      }
    }
  }
}

const threadIdBody = z
  .object({ threadId: z.string().min(1).max(200) })
  .strict();
const snoozeBody = z
  .object({
    threadId: z.string().min(1).max(200),
    presetId: z.string().min(1).max(64).optional(),
    events: z.boolean().optional(),
  })
  .strict();
const autoAdvanceBody = z
  .object({
    enabled: z.boolean().optional(),
  })
  .strict();
const focusBody = z
  .object({
    workstreamId: z.string().min(1).max(200).nullable(),
  })
  .strict();

export type StreamDeckActions = {
  /** Snoozes `threadId` using `presetId` (or the default preset when omitted). */
  snooze(input: {
    threadId: string;
    presetId?: string;
    events?: boolean;
  }): Promise<{ label: string; until: number | null; events: boolean }>;
  /** Wakes a snoozed thread immediately. */
  unsnooze(threadId: string): Promise<{ woke: boolean }>;
  /** Toggles or sets Auto-advance after sending. */
  setAutoAdvance(enabled?: boolean): Promise<{ enabled: boolean }>;
  /** Toggles Focus on a workstream section, or clears Focus when null. */
  toggleFocus(
    workstreamId: string | null,
  ): Promise<{ focused: readonly string[]; isFocused: boolean }>;
};

export type StreamDeck = {
  /** Something Up Next reads from changed. */
  changed(): void;
  /** One app has `threadId` open, or no thread; the latest report wins. */
  view(threadId: string | null): void;
};

/**
 * Registers the Stream Deck routes. They take Workstreams' plugin token, so
 * only something that can run `bb plugin token workstreams` reaches them.
 */
export function registerStreamDeck(
  bb: BbPluginApi,
  read: () => Promise<Omit<StreamDeckInputs, "viewing">>,
  actions?: StreamDeckActions,
): StreamDeck {
  let viewing: string | null = null;
  const snapshot = async () =>
    streamDeckSnapshot({ ...(await read()), viewing });
  const feed = new StreamDeckFeed({
    read: snapshot,
    watch: (changed) => {
      try {
        return bb.sdk.subscribe({ event: "thread:changed", callback: changed });
      } catch (error) {
        bb.log.warn(
          `Stream Deck can't follow thread changes: ${String(error)}`,
        );
        return null;
      }
    },
    log: (message) => bb.log.warn(message),
  });
  bb.onDispose(() => feed.dispose());

  bb.http.route(
    "GET",
    STREAM_DECK_ROUTES.upNext,
    async (context) => context.json(await snapshot()),
    { auth: "token" },
  );
  bb.http.route(
    "POST",
    STREAM_DECK_ROUTES.open,
    async (context) => {
      const body = threadIdBody.safeParse(
        await context.req.json().catch(() => null),
      );
      if (!body.success)
        return context.json({ ok: false, error: "Send { threadId }." }, 400);
      const { threadId } = body.data;
      const thread = await bb.sdk.threads.get({ threadId }).catch(() => null);
      if (
        !thread ||
        thread.archivedAt !== null ||
        thread.visibility === "hidden"
      )
        return context.json({ ok: false, error: "No such open thread." }, 404);
      const { delivered } = await bb.sdk.threads.open({ threadId, file: null });
      return context.json({ ok: true, delivered });
    },
    { auth: "token" },
  );
  bb.http.route(
    "POST",
    STREAM_DECK_ROUTES.next,
    async (context) => {
      bb.realtime.publish(STREAM_DECK_CHANNEL, {
        command: "next-up-thread",
      } satisfies StreamDeckCommand);
      return context.json({ ok: true });
    },
    { auth: "token" },
  );
  bb.http.route(
    "POST",
    STREAM_DECK_ROUTES.snooze,
    async (context) => {
      if (!actions)
        return context.json(
          { ok: false, error: "Snooze is unavailable." },
          501,
        );
      const body = snoozeBody.safeParse(
        await context.req.json().catch(() => null),
      );
      if (!body.success)
        return context.json(
          { ok: false, error: "Send { threadId, presetId?, events? }." },
          400,
        );
      const { threadId, presetId, events } = body.data;
      const thread = await bb.sdk.threads.get({ threadId }).catch(() => null);
      if (
        !thread ||
        thread.archivedAt !== null ||
        thread.visibility === "hidden"
      )
        return context.json({ ok: false, error: "No such open thread." }, 404);
      try {
        const result = await actions.snooze({ threadId, presetId, events });
        feed.changed();
        return context.json({ ok: true, ...result });
      } catch (error) {
        if (error instanceof UserError)
          return context.json({ ok: false, error: error.message }, 400);
        throw error;
      }
    },
    { auth: "token" },
  );
  bb.http.route(
    "POST",
    STREAM_DECK_ROUTES.unsnooze,
    async (context) => {
      if (!actions)
        return context.json(
          { ok: false, error: "Unsnooze is unavailable." },
          501,
        );
      const body = threadIdBody.safeParse(
        await context.req.json().catch(() => null),
      );
      if (!body.success)
        return context.json({ ok: false, error: "Send { threadId }." }, 400);
      const { woke } = await actions.unsnooze(body.data.threadId);
      feed.changed();
      return context.json({ ok: true, woke });
    },
    { auth: "token" },
  );
  bb.http.route(
    "POST",
    STREAM_DECK_ROUTES.archive,
    async (context) => {
      const body = threadIdBody.safeParse(
        await context.req.json().catch(() => null),
      );
      if (!body.success)
        return context.json({ ok: false, error: "Send { threadId }." }, 400);
      const { threadId } = body.data;
      const thread = await bb.sdk.threads.get({ threadId }).catch(() => null);
      if (
        !thread ||
        thread.archivedAt !== null ||
        thread.visibility === "hidden"
      )
        return context.json({ ok: false, error: "No such open thread." }, 404);
      if (
        isRunningStatus(thread.status) ||
        (thread.runtime && thread.runtime.displayStatus !== "idle")
      )
        return context.json(
          { ok: false, error: "Thread is currently active." },
          409,
        );
      await bb.sdk.threads.archive({ threadId });
      feed.changed();
      return context.json({ ok: true });
    },
    { auth: "token" },
  );
  bb.http.route(
    "POST",
    STREAM_DECK_ROUTES.unarchive,
    async (context) => {
      const body = threadIdBody.safeParse(
        await context.req.json().catch(() => null),
      );
      if (!body.success)
        return context.json({ ok: false, error: "Send { threadId }." }, 400);
      const { threadId } = body.data;
      const thread = await bb.sdk.threads.get({ threadId }).catch(() => null);
      if (!thread || thread.archivedAt === null)
        return context.json(
          { ok: false, error: "No such archived thread." },
          404,
        );
      await bb.sdk.threads.unarchive({ threadId });
      feed.changed();
      return context.json({ ok: true });
    },
    { auth: "token" },
  );
  bb.http.route(
    "POST",
    STREAM_DECK_ROUTES.autoAdvance,
    async (context) => {
      if (!actions)
        return context.json(
          { ok: false, error: "Auto-advance is unavailable." },
          501,
        );
      const raw = await context.req.json().catch(() => ({}));
      const body = autoAdvanceBody.safeParse(raw ?? {});
      if (!body.success)
        return context.json({ ok: false, error: "Send { enabled? }." }, 400);
      const result = await actions.setAutoAdvance(body.data.enabled);
      feed.changed();
      return context.json({ ok: true, ...result });
    },
    { auth: "token" },
  );
  bb.http.route(
    "POST",
    STREAM_DECK_ROUTES.focus,
    async (context) => {
      if (!actions)
        return context.json(
          { ok: false, error: "Workstream focus is unavailable." },
          501,
        );
      const body = focusBody.safeParse(
        await context.req.json().catch(() => null),
      );
      if (!body.success)
        return context.json(
          { ok: false, error: "Send { workstreamId }." },
          400,
        );
      const result = await actions.toggleFocus(body.data.workstreamId);
      feed.changed();
      return context.json({ ok: true, ...result });
    },
    { auth: "token" },
  );
  // A BB too old for plugin WebSockets still serves the routes above.
  if (typeof bb.http.experimental_websocket === "function")
    bb.http.experimental_websocket(
      STREAM_DECK_ROUTES.live,
      () => {
        // Each connection gets its own handlers, so this is its socket
        // whatever object the host passes to later callbacks.
        let joined: Socket | null = null;
        const leave = () => {
          if (joined) feed.remove(joined);
          joined = null;
        };
        return {
          onOpen: (socket) => {
            joined = socket;
            feed.add(socket);
          },
          onClose: leave,
          onError: leave,
        };
      },
      { auth: "token" },
    );
  return {
    changed: feed.changed,
    view: (threadId) => {
      if (threadId === viewing) return;
      viewing = threadId;
      feed.changed();
    },
  };
}
