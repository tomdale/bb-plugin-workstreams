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
import {
  dataUrl,
  dialNotice,
  workstreamArea,
  workstreamStrip,
} from "../render.ts";

type NoSettings = Record<string, never>;

type Dial = {
  action: DialAction<NoSettings>;
  deviceId: string;
  image: string;
  unsubCoordinator: () => void;
};

/**
 * Workstream filter and Focus on a Stream Deck + dial: rotate through
 * `All workstreams` and each active workstream to filter Up Next on the same
 * deck; push to toggle Focus in BB's sidebar (or clear Focus / open Next on
 * All); push+rotate to cycle All / On You / Unread; tap or long-push to open
 * the top thread in that workstream; touch-hold to reset back to All.
 */
@action({ UUID: "com.tomdale.bb-workstreams.workstream" })
export class WorkstreamDial extends SingletonAction<NoSettings> {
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
    const state = this.connection.current;
    if (!dial || state.status !== "ready") return;

    if (this.presses.rotate(ev.action.id, ev.payload.pressed)) {
      const next = this.coordinator.cycleFilter(
        dial.deviceId,
        ev.payload.ticks,
      );
      this.flashes.show(
        ev.action.id,
        `Filter: ${FILTER_LABELS[next]}`,
        "info",
        () => this.draw(ev.action.id),
        1_200,
      );
      return;
    }

    const ids: (string | null)[] = [
      null,
      ...state.snapshot.workstreams.map((ws) => ws.id),
    ];
    const currentId = this.coordinator.state(dial.deviceId).workstreamId;
    const currentIndex = Math.max(0, ids.indexOf(currentId));
    const nextIndex = Math.min(
      ids.length - 1,
      Math.max(0, currentIndex + ev.payload.ticks),
    );
    const nextId = ids[nextIndex] ?? null;
    this.coordinator.clearSelection(dial.deviceId, "up-next");
    this.coordinator.setWorkstream(dial.deviceId, nextId);
    this.draw(ev.action.id);
  }

  override onDialDown(ev: DialDownEvent<NoSettings>): void {
    this.presses.down(ev.action.id, () => {
      void this.openTop(ev.action.id);
    });
  }

  override onDialUp(ev: DialUpEvent<NoSettings>): void {
    this.presses.up(ev.action.id, () => {
      void this.toggleFocusOrNext(ev.action.id);
    });
  }

  override async onTouchTap(ev: TouchTapEvent<NoSettings>): Promise<void> {
    const dial = this.dials.get(ev.action.id);
    if (!dial) return;
    if (ev.payload.hold) {
      this.coordinator.resetHome(dial.deviceId);
      this.flashes.show(ev.action.id, "All workstreams", "info", () =>
        this.draw(ev.action.id),
      );
      return;
    }
    const [, y] = ev.payload.tapPos;
    if (y < 30) {
      await this.toggleFocusOrNext(ev.action.id);
      return;
    }
    await this.openTop(ev.action.id);
  }

  private async toggleFocusOrNext(id: string): Promise<void> {
    const dial = this.dials.get(id);
    const state = this.connection.current;
    if (!dial || state.status !== "ready") return;
    const workstreamId = this.coordinator.state(dial.deviceId).workstreamId;
    const active =
      workstreamId !== null
        ? (state.snapshot.workstreams.find((ws) => ws.id === workstreamId) ??
          null)
        : null;

    if (!active) {
      const hasFocused = state.snapshot.workstreams.some((ws) => ws.focused);
      if (hasFocused) {
        const result = await this.connection.toggleFocus(null);
        if (result.ok) {
          this.flashes.show(id, "Cleared focus", "ok", () => this.draw(id));
        } else await dial.action.showAlert();
        return;
      }
      if (await this.connection.next()) {
        this.flashes.show(id, "Opened next", "ok", () => this.draw(id));
      } else await dial.action.showAlert();
      return;
    }

    if (active.id === "other") {
      await this.openTop(id);
      return;
    }

    const result = await this.connection.toggleFocus(active.id);
    if (result.ok) {
      const label = workstreamArea(active.name);
      this.flashes.show(
        id,
        result.isFocused ? `Focused · ${label}` : `Unfocused`,
        "ok",
        () => this.draw(id),
      );
    } else {
      await dial.action.showAlert();
    }
  }

  private async openTop(id: string): Promise<void> {
    const dial = this.dials.get(id);
    const state = this.connection.current;
    if (!dial || state.status !== "ready") return;
    const { filter, workstreamId } = this.coordinator.state(dial.deviceId);
    if (workstreamId === null && filter === "all") {
      if (await this.connection.next()) {
        this.flashes.show(id, "Opened next", "ok", () => this.draw(id));
      } else await dial.action.showAlert();
      return;
    }
    const threads = filteredSnapshotThreads(
      state.snapshot,
      filter,
      workstreamId,
    );
    const top = threads[0];
    if (!top) {
      this.flashes.show(id, "No threads here", "info", () => this.draw(id));
      return;
    }
    if (await this.connection.open(top.id)) {
      this.coordinator.clearSelection(dial.deviceId, "up-next");
      this.flashes.show(id, "Opened top thread", "ok", () => this.draw(id));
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
      const { filter, workstreamId } = this.coordinator.state(dial.deviceId);
      const activeId =
        workstreamId !== null &&
        state.snapshot.workstreams.some((ws) => ws.id === workstreamId)
          ? workstreamId
          : null;
      image = workstreamStrip(
        state.snapshot,
        activeId,
        filter,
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
