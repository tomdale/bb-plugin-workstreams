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
import type { DeckCoordinator } from "../coordinator.ts";
import { DialPressTracker, FlashManager } from "../gestures.ts";
import {
  dataUrl,
  dialNotice,
  triageStrip,
  type TriageChoiceKind,
} from "../render.ts";
import {
  buildTriageChoices,
  resolveTriageTarget,
  type TriageChoice,
  type TriageTarget,
} from "../triage.ts";

type NoSettings = Record<string, never>;

/** How long a first press on Archive stays armed before cancelling. */
export const ARCHIVE_CONFIRM_MS = 3_000;

type Dial = {
  action: DialAction<NoSettings>;
  deviceId: string;
  targetId: string | null;
  choiceId: string | null;
  preferViewing: boolean;
  eventsOverrides: Record<string, boolean>;
  armedArchive: boolean;
  armTimer: ReturnType<typeof setTimeout> | null;
  lastTriggerKind: TriageChoiceKind | null;
  image: string;
  unsubCoordinator: () => void;
};

/**
 * Thread Triage on a Stream Deck + dial: targets the thread you're scrubbing
 * on Up Next / Snoozed or the thread open in BB. Rotate through your
 * Workstreams snooze presets (+ Unsnooze when snoozed) and Archive;
 * push+rotate to toggle wake-on-events; short push to snooze (or 2-step
 * archive); long push for Snooze & Next (or direct archive); touch-hold to
 * undo the most recent snooze or archive.
 */
@action({ UUID: "com.tomdale.bb-workstreams.triage" })
export class ThreadTriageDial extends SingletonAction<NoSettings> {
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
      targetId: null,
      choiceId: null,
      preferViewing: false,
      eventsOverrides: {},
      armedArchive: false,
      armTimer: null,
      lastTriggerKind: null,
      image: "",
      unsubCoordinator,
    });
    this.unsubscribe ??= this.connection.subscribe(() => this.drawAll());
    this.draw(ev.action.id);
  }

  override onWillDisappear(ev: WillDisappearEvent<NoSettings>): void {
    const dial = this.dials.get(ev.action.id);
    if (dial?.armTimer) clearTimeout(dial.armTimer);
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
    const resolved = this.resolve(dial);
    if (!resolved) return;

    if (this.presses.rotate(ev.action.id, ev.payload.pressed)) {
      this.toggleEvents(ev.action.id, dial, resolved.choice);
      return;
    }

    this.disarmArchive(dial);
    const nextIndex = Math.min(
      resolved.choices.length - 1,
      Math.max(0, resolved.choiceIndex + ev.payload.ticks),
    );
    dial.choiceId = resolved.choices[nextIndex]!.id;
    this.draw(ev.action.id);
  }

  override onDialDown(ev: DialDownEvent<NoSettings>): void {
    this.presses.down(ev.action.id, () => {
      void this.execute(ev.action.id, true);
    });
  }

  override onDialUp(ev: DialUpEvent<NoSettings>): void {
    this.presses.up(ev.action.id, () => {
      void this.execute(ev.action.id, false);
    });
  }

  override async onTouchTap(ev: TouchTapEvent<NoSettings>): Promise<void> {
    const dial = this.dials.get(ev.action.id);
    if (!dial) return;
    if (ev.payload.hold) {
      await this.undo(ev.action.id, dial);
      return;
    }
    const resolved = this.resolve(dial);
    if (!resolved) return;
    const [x, y] = ev.payload.tapPos;

    // Top row: toggle Open vs Browsed target when both exist, else open target in BB.
    if (y < 30) {
      const state = this.connection.current;
      const selection = this.coordinator.state(dial.deviceId).selection;
      if (state.status === "ready" && state.snapshot.viewing && selection) {
        dial.preferViewing = !dial.preferViewing;
        this.disarmArchive(dial);
        this.flashes.show(
          ev.action.id,
          dial.preferViewing ? "Target: Open thread" : "Target: Dial selection",
          "info",
          () => this.draw(ev.action.id),
          1_200,
        );
        return;
      }
      if (await this.connection.open(resolved.target.id)) {
        this.flashes.show(
          ev.action.id,
          "Opened in BB",
          "ok",
          () => this.draw(ev.action.id),
          1_200,
        );
      } else await dial.action.showAlert();
      return;
    }

    // Tap the +Events / Time only pill on a timed snooze preset to toggle wake-on-events.
    if (
      resolved.choice.kind === "snooze" &&
      !resolved.choice.preset.activity &&
      x >= 112 &&
      y >= 54 &&
      y <= 82
    ) {
      this.toggleEvents(ev.action.id, dial, resolved.choice);
      return;
    }

    await this.execute(ev.action.id, false);
  }

  private toggleEvents(id: string, dial: Dial, choice: TriageChoice): void {
    if (choice.kind !== "snooze" || choice.preset.activity) {
      this.flashes.show(id, "Applies to timed presets", "info", () =>
        this.draw(id),
      );
      return;
    }
    const next = !choice.events;
    dial.eventsOverrides[choice.preset.id] = next;
    this.flashes.show(
      id,
      next ? "Wake on update: ON" : "Wake on update: OFF",
      "info",
      () => this.draw(id),
      1_400,
    );
  }

  private disarmArchive(dial: Dial): void {
    dial.armedArchive = false;
    if (dial.armTimer) {
      clearTimeout(dial.armTimer);
      dial.armTimer = null;
    }
  }

  private armArchive(id: string, dial: Dial): void {
    this.disarmArchive(dial);
    dial.armedArchive = true;
    dial.armTimer = setTimeout(() => {
      dial.armTimer = null;
      dial.armedArchive = false;
      this.draw(id);
    }, ARCHIVE_CONFIRM_MS);
    this.draw(id);
  }

  private async execute(id: string, longPress: boolean): Promise<void> {
    const dial = this.dials.get(id);
    if (!dial) return;
    const resolved = this.resolve(dial);
    if (!resolved) return;
    const { target, choice } = resolved;

    if (choice.kind === "snooze") {
      this.disarmArchive(dial);
      const outcome = await this.connection.snooze(target.id, {
        presetId: choice.preset.id,
        events: choice.events,
      });
      if (!outcome.ok) {
        this.flashes.show(id, outcome.error ?? "Snooze failed", "warn", () =>
          this.draw(id),
        );
        await dial.action.showAlert();
        return;
      }
      this.coordinator.recordMutation(dial.deviceId, {
        kind: "snooze",
        threadId: target.id,
        title: target.title,
        label: outcome.label,
      });
      if (target.source !== "viewing") {
        this.coordinator.clearSelection(dial.deviceId, target.source);
      }
      if (longPress) {
        const opened = await this.connection.next();
        this.flashes.show(
          id,
          opened ? `Snoozed & Next` : `Snoozed · ${outcome.label}`,
          "ok",
          () => this.draw(id),
        );
      } else {
        this.flashes.show(id, `Snoozed · ${outcome.label}`, "ok", () =>
          this.draw(id),
        );
      }
      return;
    }

    if (choice.kind === "unsnooze") {
      this.disarmArchive(dial);
      const woke = await this.connection.unsnooze(target.id);
      if (!woke) {
        await dial.action.showAlert();
        return;
      }
      if (target.source === "snoozed") {
        this.coordinator.clearSelection(dial.deviceId, "snoozed");
      }
      if (longPress) {
        await this.connection.open(target.id);
        this.flashes.show(id, "Woke & Opened", "ok", () => this.draw(id));
      } else {
        this.flashes.show(id, "Woke thread", "ok", () => this.draw(id));
      }
      return;
    }

    // Archive choice.
    if (target.running) {
      this.disarmArchive(dial);
      this.flashes.show(id, "Agent still active", "warn", () => this.draw(id));
      await dial.action.showAlert();
      return;
    }
    if (!longPress && !dial.armedArchive) {
      this.armArchive(id, dial);
      return;
    }
    this.disarmArchive(dial);
    const outcome = await this.connection.archive(target.id);
    if (!outcome.ok) {
      this.flashes.show(id, outcome.error ?? "Archive failed", "warn", () =>
        this.draw(id),
      );
      await dial.action.showAlert();
      return;
    }
    this.coordinator.recordMutation(dial.deviceId, {
      kind: "archive",
      threadId: target.id,
      title: target.title,
    });
    if (target.source !== "viewing") {
      this.coordinator.clearSelection(dial.deviceId, target.source);
    }
    this.flashes.show(id, "Archived · Hold to undo", "ok", () => this.draw(id));
  }

  private async undo(id: string, dial: Dial): Promise<void> {
    this.disarmArchive(dial);
    const pending = this.coordinator.pendingUndo(dial.deviceId);
    if (!pending) {
      this.flashes.show(id, "Nothing to undo", "info", () => this.draw(id));
      return;
    }
    const ok =
      pending.kind === "snooze"
        ? await this.connection.unsnooze(pending.threadId)
        : await this.connection.unarchive(pending.threadId);
    if (!ok) {
      this.flashes.show(id, "Undo failed", "warn", () => this.draw(id));
      await dial.action.showAlert();
      return;
    }
    this.coordinator.clearUndo(dial.deviceId);
    this.flashes.show(
      id,
      pending.kind === "snooze" ? "Undid snooze" : "Restored thread",
      "ok",
      () => this.draw(id),
    );
  }

  private resolve(dial: Dial): {
    readonly target: TriageTarget;
    readonly choices: readonly TriageChoice[];
    readonly choiceIndex: number;
    readonly choice: TriageChoice;
  } | null {
    const state = this.connection.current;
    if (state.status !== "ready") return null;
    const selection = this.coordinator.state(dial.deviceId).selection;
    if (!selection && dial.preferViewing) dial.preferViewing = false;
    const target = resolveTriageTarget(
      state.snapshot,
      selection,
      dial.preferViewing,
    );
    if (!target) return null;

    if (dial.targetId !== target.id) {
      dial.targetId = target.id;
      this.disarmArchive(dial);
      dial.choiceId = target.snoozed
        ? "unsnooze"
        : state.snapshot.defaultSnoozePresetId;
    }

    const choices = buildTriageChoices(
      state.snapshot,
      target,
      dial.eventsOverrides,
    );
    const found = dial.choiceId
      ? choices.findIndex((item) => item.id === dial.choiceId)
      : -1;
    const defaultIndex = target.snoozed
      ? 0
      : Math.max(
          0,
          choices.findIndex(
            (item) => item.id === state.snapshot.defaultSnoozePresetId,
          ),
        );
    const choiceIndex = found >= 0 ? found : defaultIndex;
    const choice = choices[choiceIndex]!;
    dial.choiceId = choice.id;
    return { target, choices, choiceIndex, choice };
  }

  private syncTriggerDescription(
    dial: Dial,
    kind: TriageChoiceKind | null,
  ): void {
    if (kind === dial.lastTriggerKind) return;
    dial.lastTriggerKind = kind;
    const pushLabel =
      kind === "archive"
        ? "Confirm archive / Hold: archive"
        : kind === "unsnooze"
          ? "Unsnooze / Hold: wake & open"
          : "Snooze / Hold: snooze & next";
    void dial.action.setTriggerDescription({
      rotate: "Choose preset or Archive",
      push: pushLabel,
      touch: "Run action / Hold: undo",
      longTouch: "Undo last snooze or archive",
    });
  }

  private drawAll(): void {
    for (const id of this.dials.keys()) this.draw(id);
  }

  private draw(id: string): void {
    const dial = this.dials.get(id);
    if (!dial) return;
    const state = this.connection.current;
    let image: string;
    if (state.status !== "ready") {
      image = dialNotice(state.status);
    } else {
      const resolved = this.resolve(dial);
      const hasUndo = this.coordinator.pendingUndo(dial.deviceId) !== null;
      if (!resolved) {
        this.syncTriggerDescription(dial, null);
        image = triageStrip({
          target: null,
          choice: null,
          hasUndo,
          flash: this.flashes.get(id),
        });
      } else {
        const { target, choices, choiceIndex, choice } = resolved;
        this.syncTriggerDescription(dial, choice.kind);
        image = triageStrip({
          target: {
            badge: target.badge,
            title: target.title,
            color: target.color,
            running: target.running,
          },
          choice: {
            kind: choice.kind,
            label: choice.label,
            detail:
              choice.kind === "archive" && dial.armedArchive
                ? "Push again to archive"
                : choice.detail,
            index: choiceIndex,
            count: choices.length,
            armedArchive: choice.kind === "archive" && dial.armedArchive,
            eventsToggle:
              choice.kind === "snooze" && !choice.preset.activity
                ? choice.events
                : undefined,
          },
          hasUndo,
          flash: this.flashes.get(id),
        });
      }
    }
    if (image === dial.image) return;
    dial.image = image;
    void dial.action.setFeedback({ canvas: dataUrl(image) });
  }
}
