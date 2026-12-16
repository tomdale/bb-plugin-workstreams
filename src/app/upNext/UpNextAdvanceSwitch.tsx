/**
 * Compact iOS-style switch for the Up Next card header (sidebar and phone
 * Home) that toggles Advance after sending (`upNext.advanceOnSend`), persisted
 * across reloads. Visibility is controlled by `upNext.showAdvanceToggle` in
 * Settings → Workstreams → Up Next.
 */
import { cn } from "@/lib/utils";
import { Hint } from "../Hint.tsx";
import { Switch } from "../primitives/index.ts";
import { usePrefsRealtime, usePrefsSelector, useSavePrefs } from "../prefs.ts";

export function UpNextAdvanceSwitch({ className }: { className?: string }) {
  usePrefsRealtime();
  const save = useSavePrefs();
  const visible = usePrefsSelector(
    (prefs) => prefs?.upNext.showAdvanceToggle ?? false,
  );
  const active = usePrefsSelector(
    (prefs) => prefs?.upNext.advanceOnSend ?? false,
  );

  if (!visible) return null;

  const hint = active
    ? "Advances to Up Next after sending. Click to turn off."
    : "Advance to Up Next after sending is off. Click to turn on.";

  return (
    <Hint label={hint}>
      <Switch
        size="xs"
        tone="needs-input"
        visibleLabel="Auto"
        label="Advance to Up Next after sending"
        checked={active}
        onChange={(next) => {
          void save({ upNext: { advanceOnSend: next } }).catch(() => {});
        }}
        data-ws-upnext-advance-switch=""
        onMouseDown={(event) => {
          // Keep focus in the composer or an open approval card when toggling
          // from the sidebar.
          event.preventDefault();
        }}
        className={cn("mr-1", className)}
      />
    </Hint>
  );
}
