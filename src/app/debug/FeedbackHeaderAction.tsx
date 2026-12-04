/**
 * Icon-only Debug feedback button in the thread header, visible only while
 * Workstreams' Debug UI and Feedback composer switches are enabled. Opens the
 * feedback composer for the current thread.
 */
import type { PluginThreadHeaderActionProps } from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import { Hint } from "../Hint.tsx";
import { useDebugMode } from "./debug.ts";
import { feedbackShortcutLabel, openDebugFeedback } from "./feedbackStore.ts";

export function FeedbackHeaderAction({
  threadId,
}: PluginThreadHeaderActionProps) {
  const debug = useDebugMode("feedback");
  if (!debug) return null;

  const shortcut = feedbackShortcutLabel();
  const label = `Workstreams feedback (${shortcut})`;

  return (
    <Hint label={label} side="bottom">
      <button
        type="button"
        className={buttonClass}
        aria-label="Workstreams feedback"
        data-workstreams-feedback-button=""
        onClick={() => openDebugFeedback(threadId)}
      >
        <Icon name="Bug" className="size-4" aria-hidden />
      </button>
    </Hint>
  );
}

/** Shared geometry with the Pin, Snooze, and Archive header buttons. */
const buttonClass =
  "inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";
