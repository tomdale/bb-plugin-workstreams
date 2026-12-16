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
import type { StreamDeckSnoozedThread } from "../../../src/domain/streamDeck.ts";
import type { UpNextConnection } from "../connection.ts";
import type { DeckCoordinator } from "../coordinator.ts";
import { DialPressTracker, FlashManager } from "../gestures.ts";
import { dataUrl, dialNotice, snoozedStrip } from "../render.ts";

type NoSettings = Record<string, never>;

const RETURN_MS = 20_000;

export function snoozedIndex(
  threads: readonly StreamDeckSnoozedThread[],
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
};

/**
 * Snoozed threads on a Stream Deck + dial: shows wake time, workstream, title,
 * and snooze reason. Rotate to browse snoozed threads (targeting Thread Triage
 * on the same deck); push+rotate to jump to soonest or latest; short push or
 * touch-hold to unsnooze; long push to unsnooze and open in BB; tap the strip
 * to peek in BB without waking.
 */
@action({ UUID: "com.tomdale.bb-workstreams.snoozed" })
export class SnoozedDial extends SingletonAction<NoSettings> {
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
    this.dials.set(ev.action.id, {
      action: ev.action,
      deviceId: ev.action.device.id,
      selected: null,
      index: 0,
      image: "",
      returnTimer: null,
    });
    this.unsubscribe ??= this.connection.subscribe(() => this.drawAll());
    this.draw(ev.action.id);
  }

  override onWillDisappear(ev: WillDisappearEvent<NoSettings>): void {
    const dial = this.dials.get(ev.action.id);
    if (dial?.returnTimer) clearTimeout(dial.returnTimer);
    if (dial) this.coordinator.clearSelection(dial.deviceId, "snoozed");
    this.presses.clear(ev.action.id);
    this.flashes.clear(ev.action.id);
    this.dials.delete(ev.action.id);
    if (this.dials.size > 0) return;
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  override onDialRotate(ev: DialRotateEvent<NoSettings>): void {
    const dial = this.dials.get(ev.action.id);
    const threads = this.threads();
    if (!dial || threads.length === 0) return;

    let index: number;
    if (this.presses.rotate(ev.action.id, ev.payload.pressed)) {
      index = ev.payload.ticks > 0 ? threads.length - 1 : 0;
    } else {
      const at = snoozedIndex(threads, dial.selected, dial.index);
      index = Math.min(threads.length - 1, Math.max(0, at + ev.payload.ticks));
    }

    const thread = threads[index]!;
    dial.selected = thread.id;
    dial.index = index;
    this.coordinator.setSelection(dial.deviceId, {
      id: thread.id,
      source: "snoozed",
      position: index + 1,
      total: threads.length,
    });
    if (dial.returnTimer) clearTimeout(dial.returnTimer);
    dial.returnTimer = setTimeout(() => {
      dial.returnTimer = null;
      dial.selected = null;
      this.coordinator.clearSelection(dial.deviceId, "snoozed");
      this.draw(ev.action.id);
    }, RETURN_MS);
    this.draw(ev.action.id);
  }

  override onDialDown(ev: DialDownEvent<NoSettings>): void {
    this.presses.down(ev.action.id, () => {
      void this.wake(ev.action.id, true);
    });
  }

  override onDialUp(ev: DialUpEvent<NoSettings>): void {
    this.presses.up(ev.action.id, () => {
      void this.wake(ev.action.id, false);
    });
  }

  override async onTouchTap(ev: TouchTapEvent<NoSettings>): Promise<void> {
    if (ev.payload.hold) {
      await this.wake(ev.action.id, false);
      return;
    }
    await this.open(ev.action.id);
  }

  private threads(): readonly StreamDeckSnoozedThread[] {
    const state = this.connection.current;
    return state.status === "ready" ? state.snapshot.snoozed : [];
  }

  private clearBrowse(dial: Dial): void {
    if (dial.returnTimer) clearTimeout(dial.returnTimer);
    dial.returnTimer = null;
    dial.selected = null;
    this.coordinator.clearSelection(dial.deviceId, "snoozed");
  }

  private async open(id: string): Promise<void> {
    const dial = this.dials.get(id);
    const threads = this.threads();
    const thread =
      dial && threads[snoozedIndex(threads, dial.selected, dial.index)];
    if (!dial || !thread) return;
    if (await this.connection.open(thread.id)) {
      this.flashes.show(id, "Opened", "ok", () => this.draw(id), 1_200);
    } else await dial.action.showAlert();
  }

  private async wake(id: string, andOpen: boolean): Promise<void> {
    const dial = this.dials.get(id);
    const threads = this.threads();
    const thread =
      dial && threads[snoozedIndex(threads, dial.selected, dial.index)];
    if (!dial || !thread) return;
    if (!(await this.connection.unsnooze(thread.id))) {
      await dial.action.showAlert();
      return;
    }
    this.clearBrowse(dial);
    if (andOpen) {
      await this.connection.open(thread.id);
      this.flashes.show(id, "Woke & Opened", "ok", () => this.draw(id));
    } else {
      this.flashes.show(id, "Woke thread", "ok", () => this.draw(id));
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
      const threads = state.snapshot.snoozed;
      dial.index = snoozedIndex(threads, dial.selected, dial.index);
      image = snoozedStrip(threads, dial.index, this.flashes.get(id));
    } else {
      image = dialNotice(state.status);
    }
    if (image === dial.image) return;
    dial.image = image;
    void dial.action.setFeedback({ canvas: dataUrl(image) });
  }
}
