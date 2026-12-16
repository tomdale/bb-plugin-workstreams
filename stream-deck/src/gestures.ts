/**
 * Stream Deck + rotary dial gesture helpers: distinguishes short push, long
 * push, and push-and-rotate without ever firing two gestures for one press,
 * and manages transient confirmation banners on the touch strip.
 */

/** Hold duration before a dial press becomes a long press. */
export const LONG_PRESS_MS = 500;

/** Default duration for a temporary touch-strip confirmation banner. */
export const FLASH_MS = 1_800;

type PressState = {
  timer: ReturnType<typeof setTimeout> | null;
  rotatedWhilePressed: boolean;
  longFired: boolean;
};

/**
 * Tracks dial press/release/rotate sequences per action instance.
 *
 * - Push + turn (`dialRotate` with `pressed: true`): cancels the long-press
 *   timer and suppresses `onShortPress` on release.
 * - Hold >= `longPressMs` without turning: invokes `onLongPress` immediately
 *   so the touch strip gives instant feedback, and suppresses `onShortPress`
 *   on release.
 * - Quick push & release: invokes `onShortPress` on `dialUp`.
 */
export class DialPressTracker {
  private readonly active = new Map<string, PressState>();

  constructor(private readonly longPressMs = LONG_PRESS_MS) {}

  down(id: string, onLongPress: () => void): void {
    this.clear(id);
    const state: PressState = {
      timer: null,
      rotatedWhilePressed: false,
      longFired: false,
    };
    state.timer = setTimeout(() => {
      state.timer = null;
      if (state.rotatedWhilePressed) return;
      state.longFired = true;
      onLongPress();
    }, this.longPressMs);
    this.active.set(id, state);
  }

  /**
   * Call from `onDialRotate`. Returns true when the dial was pressed while
   * rotating, signalling a push-and-rotate gesture and suppressing both short
   * and long press callbacks for this press.
   */
  rotate(id: string, pressed: boolean): boolean {
    if (!pressed) return false;
    const state = this.active.get(id);
    if (state) {
      state.rotatedWhilePressed = true;
      if (state.timer) {
        clearTimeout(state.timer);
        state.timer = null;
      }
    }
    return true;
  }

  up(id: string, onShortPress: () => void): void {
    const state = this.active.get(id);
    this.clear(id);
    if (!state || state.rotatedWhilePressed || state.longFired) return;
    onShortPress();
  }

  clear(id: string): void {
    const state = this.active.get(id);
    if (state?.timer) clearTimeout(state.timer);
    this.active.delete(id);
  }

  clearAll(): void {
    for (const id of [...this.active.keys()]) this.clear(id);
  }
}

export type StripFlashTone = "ok" | "warn" | "info";

export type StripFlash = {
  readonly text: string;
  readonly tone: StripFlashTone;
};

type FlashEntry = {
  flash: StripFlash;
  timer: ReturnType<typeof setTimeout>;
};

/** Temporary status banners rendered across the bottom of a touch-strip tile. */
export class FlashManager {
  private readonly flashes = new Map<string, FlashEntry>();

  get(id: string): StripFlash | null {
    return this.flashes.get(id)?.flash ?? null;
  }

  show(
    id: string,
    text: string,
    tone: StripFlashTone,
    onChange: () => void,
    durationMs = FLASH_MS,
  ): void {
    this.clear(id);
    const timer = setTimeout(() => {
      this.flashes.delete(id);
      onChange();
    }, durationMs);
    this.flashes.set(id, { flash: { text, tone }, timer });
    onChange();
  }

  clear(id: string): void {
    const entry = this.flashes.get(id);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.flashes.delete(id);
  }

  clearAll(): void {
    for (const id of [...this.flashes.keys()]) this.clear(id);
  }
}
