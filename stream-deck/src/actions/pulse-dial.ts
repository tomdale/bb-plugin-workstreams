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
import type { UpNextConnection } from "../connection.ts";
import {
  FILTER_LABELS,
  filteredSnapshotThreads,
  type DeckCoordinator,
} from "../coordinator.ts";
import { DialPressTracker, FlashManager } from "../gestures.ts";
import { dataUrl, dialNotice, pulseStrip, upNextThreads } from "../render.ts";

type NoSettings = Record<string, never>;

type Dial = {
  action: DialAction<NoSettings>;
  deviceId: string;
  image: string;
  unsubCoordinator: () => void;
};

/**
 * Queue Pulse on a Stream Deck + dial: shows live Blocked, Needs input,
 * Running, and Snoozed counts plus a proportional urgency bar. Turning
 * switches the shared Up Next filter across the deck; short push or tapping
 * the strip opens Next Up Next; long push opens the #1 most urgent thread;
 * touch-hold resets the strip back to All.
 */
@action({ UUID: "com.tomdale.bb-workstreams.pulse" })
export class QueuePulseDial extends SingletonAction<NoSettings> {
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
      image: "",
      unsubCoordinator,
    });
    this.unsubscribe ??= this.connection.subscribe(() => this.drawAll());
    this.draw(ev.action.id);
  }

  override onWillDisappear(ev: WillDisappearEvent<NoSettings>): void {
    const dial = this.dials.get(ev.action.id);
    dial?.unsubCoordinator();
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
      this.coordinator.resetHome(dial.deviceId);
      this.flashes.show(ev.action.id, "Filter: All", "info", () =>
        this.draw(ev.action.id),
      );
      return;
    }
    const next = this.coordinator.cycleFilter(dial.deviceId, ev.payload.ticks);
    this.flashes.show(
      ev.action.id,
      `Filter: ${FILTER_LABELS[next]}`,
      "info",
      () => this.draw(ev.action.id),
      1_200,
    );
  }

  override onDialDown(ev: DialDownEvent<NoSettings>): void {
    this.presses.down(ev.action.id, () => {
      void this.openTopUrgent(ev.action.id);
    });
  }

  override onDialUp(ev: DialUpEvent<NoSettings>): void {
    this.presses.up(ev.action.id, () => {
      void this.openNext(ev.action.id);
    });
  }

  override async onTouchTap(ev: TouchTapEvent<NoSettings>): Promise<void> {
    const dial = this.dials.get(ev.action.id);
    if (!dial) return;
    if (ev.payload.hold) {
      this.coordinator.resetHome(dial.deviceId);
      this.flashes.show(ev.action.id, "Reset to All", "info", () =>
        this.draw(ev.action.id),
      );
      return;
    }
    const [, y] = ev.payload.tapPos;
    if (y >= 66) {
      const next = this.coordinator.cycleFilter(dial.deviceId, 1);
      this.flashes.show(
        ev.action.id,
        `Filter: ${FILTER_LABELS[next]}`,
        "info",
        () => this.draw(ev.action.id),
        1_200,
      );
      return;
    }
    await this.openNext(ev.action.id);
  }

  private async openNext(id: string): Promise<void> {
    const dial = this.dials.get(id);
    if (!dial) return;
    if (await this.connection.next()) {
      this.flashes.show(id, "Opened next", "ok", () => this.draw(id));
    } else {
      await dial.action.showAlert();
    }
  }

  private async openTopUrgent(id: string): Promise<void> {
    const dial = this.dials.get(id);
    const state = this.connection.current;
    if (!dial || state.status !== "ready") return;
    const top = upNextThreads(state.snapshot)[0];
    if (!top) {
      this.flashes.show(id, "Nothing up next", "info", () => this.draw(id));
      return;
    }
    if (await this.connection.open(top.id)) {
      this.coordinator.clearSelection(dial.deviceId);
      this.flashes.show(id, "Opened top urgent", "ok", () => this.draw(id));
    } else {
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
      const filter = this.coordinator.state(dial.deviceId).filter;
      const filteredCount = filteredSnapshotThreads(
        state.snapshot,
        filter,
      ).length;
      image = pulseStrip(
        state.snapshot,
        filter,
        filteredCount,
        this.flashes.get(id),
      );
    } else {
      image = dialNotice(state.status);
    }
    if (image === dial.image) return;
    dial.image = image;
    void dial.action.setFeedback({ canvas: dataUrl(image) });
  }
}
