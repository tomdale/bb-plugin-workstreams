import {
  action,
  SingletonAction,
  type DialAction,
  type DialDownEvent,
  type DialRotateEvent,
  type DialUpEvent,
  type TouchTapEvent,
  type WillAppearEvent,
  type WillDisappearEvent,
} from "@elgato/streamdeck";
import type { StreamDeckThread } from "../../../src/domain/streamDeck.ts";
import type { UpNextConnection } from "../connection.ts";
import {
  FILTER_LABELS,
  filteredSnapshotThreads,
  type DeckCoordinator,
} from "../coordinator.ts";
import { DialPressTracker, FlashManager } from "../gestures.ts";
import { dataUrl, dialNotice, dialStrip } from "../render.ts";

/** These actions have no settings of their own. */
type NoSettings = Record<string, never>;

/** How long a turned dial stays put before it returns to the top. */
export const DIAL_RETURN_MS = 20_000;

/**
 * Where a dial points: the thread it was turned to, while that thread is
 * still in Up Next, else the same place in the list. Null `selected` is
 * the top.
 */
export function dialIndex(
  threads: readonly StreamDeckThread[],
  selected: string | null,
  previous: number,
): number {
  if (threads.length === 0) return 0;
  if (selected === null) return 0;
  const found = threads.findIndex((thread) => thread.id === selected);
  return found >= 0 ? found : Math.min(previous, threads.length - 1);
}

type Dial = {
  action: DialAction<NoSettings>;
  deviceId: string;
  selected: string | null;
  index: number;
  image: string;
  returnTimer: ReturnType<typeof setTimeout> | null;
  unsubCoordinator: () => void;
};

/**
 * Up Next on a Stream Deck + dial: the touch strip shows one thread with its
 * workstream accent and urgency dots. Rotate to scrub through Up Next (which
 * also targets the Thread Triage dial on the same deck); push+rotate or tap
 * the top-right badge to filter All / On You / Unread; short push or tap to
 * open in BB; long push or touch-hold to quick-snooze with your default preset.
 */
@action({ UUID: "com.tomdale.bb-workstreams.dial" })
export class UpNextDial extends SingletonAction<NoSettings> {
  private readonly dials = new Map<string, Dial>();
  private readonly presses = new DialPressTracker();
  private readonly flashes = new FlashManager();
  private unsubscribe: (() => void) | null = null;

  constructor(
    private readonly connection: UpNextConnection,
    private readonly coordinator: DeckCoordinator,
  ) {
    super();
  }

  override onWillAppear(ev: WillAppearEvent<NoSettings>): void {
    if (!ev.action.isDial()) return;
    const deviceId = ev.action.device.id;
    const unsubCoordinator = this.coordinator.subscribe(deviceId, () =>
      this.draw(ev.action.id),
    );
    this.dials.set(ev.action.id, {
      action: ev.action,
      deviceId,
      selected: null,
      index: 0,
      image: "",
      returnTimer: null,
      unsubCoordinator,
    });
    this.unsubscribe ??= this.connection.subscribe(() => this.drawAll());
    this.draw(ev.action.id);
  }

  override onWillDisappear(ev: WillDisappearEvent<NoSettings>): void {
    const dial = this.dials.get(ev.action.id);
    if (dial?.returnTimer) clearTimeout(dial.returnTimer);
    dial?.unsubCoordinator();
    if (dial) this.coordinator.clearSelection(dial.deviceId, "up-next");
    this.presses.clear(ev.action.id);
    this.flashes.clear(ev.action.id);
    this.dials.delete(ev.action.id);
    if (this.dials.size > 0) return;
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  override onDialRotate(ev: DialRotateEvent<NoSettings>): void {
    const dial = this.dials.get(ev.action.id);
    if (!dial) return;
    if (this.presses.rotate(ev.action.id, ev.payload.pressed)) {
      this.cycleFilter(ev.action.id, ev.payload.ticks);
      return;
    }
    this.step(ev.action.id, ev.payload.ticks);
  }

  override onDialDown(ev: DialDownEvent<NoSettings>): void {
    this.presses.down(ev.action.id, () => {
      void this.quickSnooze(ev.action.id);
    });
  }

  override onDialUp(ev: DialUpEvent<NoSettings>): void {
    this.presses.up(ev.action.id, () => {
      void this.open(ev.action.id);
    });
  }

  override async onTouchTap(ev: TouchTapEvent<NoSettings>): Promise<void> {
    const dial = this.dials.get(ev.action.id);
    if (!dial) return;
    if (ev.payload.hold) {
      await this.quickSnooze(ev.action.id);
      return;
    }
    const threads = this.threads(dial.deviceId);
    const { filter, workstreamId } = this.coordinator.state(dial.deviceId);
    if (threads.length === 0 && (filter !== "all" || workstreamId !== null)) {
      this.coordinator.resetHome(dial.deviceId);
      this.flashes.show(ev.action.id, "Filter: All", "info", () =>
        this.draw(ev.action.id),
      );
      return;
    }
    const [x, y] = ev.payload.tapPos;
    if (x >= 134 && y <= 30) {
      this.cycleFilter(ev.action.id, 1);
      return;
    }
    if (threads.length > 1 && y > 30 && x < 28) {
      this.step(ev.action.id, -1);
      return;
    }
    if (threads.length > 1 && y > 30 && x > 172) {
      this.step(ev.action.id, 1);
      return;
    }
    await this.open(ev.action.id);
  }

  private cycleFilter(id: string, delta: number): void {
    const dial = this.dials.get(id);
    if (!dial) return;
    this.clearBrowse(dial);
    const next = this.coordinator.cycleFilter(dial.deviceId, delta);
    this.flashes.show(
      id,
      `Filter: ${FILTER_LABELS[next]}`,
      "info",
      () => this.draw(id),
      1_200,
    );
  }

  private step(id: string, ticks: number): void {
    const dial = this.dials.get(id);
    if (!dial) return;
    const threads = this.threads(dial.deviceId);
    if (threads.length === 0) return;
    const at = dialIndex(threads, dial.selected, dial.index);
    const index = Math.min(threads.length - 1, Math.max(0, at + ticks));
    const thread = threads[index]!;
    dial.selected = thread.id;
    dial.index = index;
    this.coordinator.setSelection(dial.deviceId, {
      id: thread.id,
      source: "up-next",
      position: index + 1,
      total: threads.length,
    });
    if (dial.returnTimer) clearTimeout(dial.returnTimer);
    dial.returnTimer = setTimeout(() => {
      dial.returnTimer = null;
      dial.selected = null;
      this.coordinator.clearSelection(dial.deviceId, "up-next");
      this.draw(id);
    }, DIAL_RETURN_MS);
    this.draw(id);
  }

  private clearBrowse(dial: Dial): void {
    if (dial.returnTimer) clearTimeout(dial.returnTimer);
    dial.returnTimer = null;
    dial.selected = null;
    this.coordinator.clearSelection(dial.deviceId, "up-next");
  }

  private threads(deviceId: string): readonly StreamDeckThread[] {
    const state = this.connection.current;
    if (state.status !== "ready") return [];
    const { filter, workstreamId } = this.coordinator.state(deviceId);
    return filteredSnapshotThreads(state.snapshot, filter, workstreamId);
  }

  private async open(id: string): Promise<void> {
    const dial = this.dials.get(id);
    if (!dial) return;
    const threads = this.threads(dial.deviceId);
    const thread = threads[dialIndex(threads, dial.selected, dial.index)];
    if (!thread) return;
    if (await this.connection.open(thread.id)) {
      // Opening it is the end of browsing: the next look starts at the top.
      this.clearBrowse(dial);
      this.flashes.show(id, "Opened", "ok", () => this.draw(id), 1_200);
    } else await dial.action.showAlert();
  }

  private async quickSnooze(id: string): Promise<void> {
    const dial = this.dials.get(id);
    if (!dial) return;
    const threads = this.threads(dial.deviceId);
    const thread = threads[dialIndex(threads, dial.selected, dial.index)];
    if (!thread) return;
    const outcome = await this.connection.snooze(thread.id);
    if (outcome.ok) {
      this.clearBrowse(dial);
      this.coordinator.recordMutation(dial.deviceId, {
        kind: "snooze",
        threadId: thread.id,
        title: thread.title,
        label: outcome.label,
      });
      this.flashes.show(id, `Snoozed · ${outcome.label}`, "ok", () =>
        this.draw(id),
      );
    } else {
      this.flashes.show(id, outcome.error ?? "Snooze failed", "warn", () =>
        this.draw(id),
      );
      await dial.action.showAlert();
    }
  }

  private drawAll(): void {
    for (const id of this.dials.keys()) this.draw(id);
  }

  private draw(id: string): void {
    const dial = this.dials.get(id);
    if (!dial) return;
    const state = this.connection.current;
    let image: string;
    if (state.status === "ready") {
      const { filter, workstreamId } = this.coordinator.state(dial.deviceId);
      const workstreamFiltered =
        workstreamId !== null &&
        state.snapshot.workstreams.some((ws) => ws.id === workstreamId);
      const threads = filteredSnapshotThreads(
        state.snapshot,
        filter,
        workstreamId,
      );
      dial.index = dialIndex(threads, dial.selected, dial.index);
      image = dialStrip(threads, dial.index, {
        filter,
        workstreamFiltered,
        browsing: dial.selected !== null,
        flash: this.flashes.get(id),
      });
    } else image = dialNotice(state.status);
    if (image === dial.image) return;
    dial.image = image;
    void dial.action.setFeedback({ canvas: dataUrl(image) });
  }
}
