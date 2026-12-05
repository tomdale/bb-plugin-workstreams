/**
 * Compact iOS-style switch for the Up Next card header (sidebar and phone
 * Home) that toggles Advance after sending (`upNext.advanceOnSend`), persisted
 * across reloads. Visibility is controlled by `upNext.showAdvanceToggle` in
 * Settings → Workstreams → Up Next.
 */
import { cn } from "@/lib/utils";
import { Hint } from "../Hint.tsx";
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
      <button
        type="button"
        role="switch"
        aria-checked={active}
        aria-label="Advance to Up Next after sending"
        data-ws-upnext-advance-switch=""
        data-state={active ? "checked" : "unchecked"}
        className={cn(
          "mr-1 inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-0.5 text-[11px] font-medium leading-none transition-colors hover:bg-sidebar-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          active ? "ws-needs-input-text" : "text-muted-foreground",
          className,
        )}
        onMouseDown={(event) => {
          // Keep focus in the composer or an open approval card when toggling
          // from the sidebar.
          event.preventDefault();
        }}
        onClick={() => {
          void save({ upNext: { advanceOnSend: !active } }).catch(() => {});
        }}
      >
        <span>Auto</span>
        <span
          aria-hidden="true"
          className={cn(
            "relative inline-flex h-[14px] w-[24px] shrink-0 items-center rounded-full transition-colors duration-150 motion-reduce:transition-none",
            active
              ? "bg-[var(--ws-needs-input-band)]"
              : "bg-muted-foreground/35",
          )}
        >
          <span
            className={cn(
              "pointer-events-none size-[10px] rounded-full bg-background shadow-xs transition-transform duration-150 ease-out motion-reduce:transition-none",
              active ? "translate-x-[12px]" : "translate-x-[2px]",
            )}
          />
        </span>
      </button>
    </Hint>
  );
}
