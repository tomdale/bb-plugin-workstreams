import {
  action,
  SingletonAction,
  type KeyAction,
  type KeyDownEvent,
  type WillAppearEvent,
  type WillDisappearEvent,
} from "@elgato/streamdeck";
import type { UpNextConnection, UpNextState } from "../connection.ts";
import { autoAdvanceKey, dataUrl, noticeKey } from "../render.ts";

type NoSettings = Record<string, never>;

export function autoAdvanceKeyImage(state: UpNextState): string {
  if (state.status === "ready")
    return autoAdvanceKey(state.snapshot.autoAdvance);
  return state.status === "connecting"
    ? autoAdvanceKey(null)
    : noticeKey(state.status);
}

/**
 * Toggles Workstreams' Auto-advance after sending (`upNext.advanceOnSend`).
 * Shows an amber ON / muted OFF switch matching the sidebar's Auto switch.
 */
@action({ UUID: "com.tomdale.bb-workstreams.auto-advance" })
export class AutoAdvanceKey extends SingletonAction<NoSettings> {
  private readonly keys = new Map<
    string,
    { action: KeyAction<NoSettings>; image: string }
  >();
  private unsubscribe: (() => void) | null = null;

  constructor(private readonly connection: UpNextConnection) {
    super();
  }

  override onWillAppear(ev: WillAppearEvent<NoSettings>): void {
    if (!ev.action.isKey()) return;
    this.keys.set(ev.action.id, { action: ev.action, image: "" });
    this.unsubscribe ??= this.connection.subscribe(() => this.drawAll());
    this.drawAll();
  }

  override onWillDisappear(ev: WillDisappearEvent<NoSettings>): void {
    this.keys.delete(ev.action.id);
    if (this.keys.size > 0) return;
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  override async onKeyDown(ev: KeyDownEvent<NoSettings>): Promise<void> {
    const result = await this.connection.setAutoAdvance();
    if (!result.ok) {
      await ev.action.showAlert();
      return;
    }
    const image = autoAdvanceKey(result.enabled);
    for (const key of this.keys.values()) {
      if (image === key.image) continue;
      key.image = image;
      void key.action.setImage(dataUrl(image));
    }
  }

  private drawAll(): void {
    const image = autoAdvanceKeyImage(this.connection.current);
    for (const key of this.keys.values()) {
      if (image === key.image) continue;
      key.image = image;
      void key.action.setImage(dataUrl(image));
    }
  }
}
