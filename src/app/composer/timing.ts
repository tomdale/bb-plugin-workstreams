/**
 * When a draft is routed while the user types. Conservative pauses keep the
 * unified start model from firing and aborting mid-sentence while still
 * settling a paused draft before send. Any keystroke also cancels the routing
 * call in flight.
 */
const SHORT_DRAFT_CHARS = 20;
export const SHORT_PAUSE_MS = 1_800;
export const DEBOUNCE_MS = 1_500;

/** How long after the last change to route `text`. */
export function routeDelay(text: string): number {
  return text.trim().length < SHORT_DRAFT_CHARS ? SHORT_PAUSE_MS : DEBOUNCE_MS;
}
