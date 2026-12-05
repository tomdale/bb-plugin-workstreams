/**
 * Composer action toggle that temporarily pauses or resumes Advance after
 * sending for the current BB session. Appears in thread composers only while
 * `upNext.advanceOnSend` is enabled in Settings → Workstreams → Up Next.
 */
import { useComposer } from "@get-bb/plugin-sdk/app";
import { Button } from "../../../components/ui/button.tsx";
import { COARSE_POINTER_PROMPT_ACTION_BUTTON_CLASS } from "../../../components/ui/coarse-pointer-sizing.ts";
import { Icon } from "../../../components/ui/icon.tsx";
import { cn } from "@/lib/utils";
import { Hint } from "../Hint.tsx";
import { usePrefsRealtime, usePrefsSelector } from "../prefs.ts";
import { useAdvanceOnSendPaused } from "../upNext/AdvanceOnSend.tsx";
import { setAdvanceOnSendPaused } from "../upNext/advanceOnSend.ts";

export function AdvanceOnSendToggle() {
  usePrefsRealtime();
  const composer = useComposer();
  const enabled = usePrefsSelector(
    (prefs) => prefs?.upNext.advanceOnSend ?? false,
  );
  const paused = useAdvanceOnSendPaused();

  if (!enabled || composer.scope.kind !== "thread") return null;

  const active = !paused;
  const hint = active
    ? "Advances to Up Next after sending. Click to pause."
    : "Advance after sending is paused. Click to resume.";

  return (
    <Hint label={hint}>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        role="checkbox"
        aria-checked={active}
        aria-label="Advance to Up Next after sending"
        data-ws-advance-on-send-toggle=""
        data-state={active ? "checked" : "unchecked"}
        className={cn(
          COARSE_POINTER_PROMPT_ACTION_BUTTON_CLASS,
          "gap-1.5 rounded-md text-xs font-medium [&_[data-icon-root]]:size-3",
          active
            ? "text-muted-foreground hover:text-foreground"
            : "text-muted-foreground/70 hover:text-foreground",
        )}
        onMouseDown={(event) => {
          // Keep focus in the composer or an open interaction card on pointer
          // clicks so pressing Enter right after toggling still submits.
          event.preventDefault();
        }}
        onClick={() => setAdvanceOnSendPaused(active)}
      >
        <span
          aria-hidden="true"
          className={cn(
            "inline-flex size-3.5 shrink-0 items-center justify-center rounded-sm border transition-colors",
            active
              ? "border-foreground/80 bg-foreground text-background"
              : "border-muted-foreground/50 bg-transparent",
          )}
        >
          {active ? <Icon name="Check" className="size-3" /> : null}
        </span>
        <span>Up Next</span>
      </Button>
    </Hint>
  );
}
