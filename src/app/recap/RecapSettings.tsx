import { useState } from "react";
import { cn } from "@/lib/utils";
import {
  RECAP_LAYOUT_OPTIONS,
  type RecapLayout,
  type RecapPrefs,
} from "../../domain/recapPrefs.ts";
import { Hint } from "../Hint.tsx";
import { useRecapPrefs } from "./prefs.ts";
import { RecapPreview } from "./RecapPreview.tsx";
import { usePresentationPrefs } from "../postTurn/prefs.ts";
import { ModelField } from "../settings/ModelField.tsx";
import { SectionRows, SettingRow, SettingSwitch } from "../settings/ui.tsx";

function LayoutGlyph({ layout }: { layout: RecapLayout }) {
  const line = "h-[3px] rounded-full bg-current";
  return (
    <div
      aria-hidden="true"
      className="flex h-10 w-16 flex-col justify-center gap-[3px] rounded-md border border-current/40 px-2"
    >
      {layout === "full" ? (
        <div className={`${line} mb-[2px] h-[4px] w-3/5 opacity-90`} />
      ) : null}
      <div className={`${line} w-full opacity-40`} />
      <div className={`${line} w-4/5 opacity-40`} />
    </div>
  );
}

/**
 * The Enhanced responses experiment: its switch beside the model that
 * composes each document. Hidden until its stored value has loaded.
 */
function EnhancedResponsesRow({
  onError,
}: {
  onError: (message: string | null) => void;
}) {
  const { prefs, save } = usePresentationPrefs();
  if (!prefs) return null;
  const change = (patch: Parameters<typeof save>[0]) => {
    onError(null);
    save(patch).catch((cause) =>
      onError(
        cause instanceof Error ? cause.message : "Couldn't save the change.",
      ),
    );
  };
  return (
    <ModelField
      label="Enhanced responses"
      description={
        prefs.enabled
          ? "Experimental. After each turn in a top-level thread, this model rebuilds the final response as a document below it. The model reasons at its default level. Applies to each thread's next session."
          : "Experimental. Off: responses appear as the agent wrote them."
      }
      gatewayOnly="Choose a Pi AI Gateway model; this one can't compose documents."
      choice={prefs.model}
      onChange={(model) => change({ model })}
      enabled={{
        checked: prefs.enabled,
        onChange: (enabled) => change({ enabled }),
      }}
    />
  );
}

export function RecapSettings() {
  const { prefs, save } = useRecapPrefs();
  const [error, setError] = useState<string | null>(null);
  if (!prefs)
    return (
      <p className="text-xs text-muted-foreground">Loading recap settings…</p>
    );
  const change = (patch: Partial<RecapPrefs>) => {
    setError(null);
    save(patch).catch((cause) =>
      setError(
        cause instanceof Error ? cause.message : "Couldn't save the change.",
      ),
    );
  };
  return (
    <SectionRows>
      <SettingRow
        label="End turns with a recap"
        description={
          prefs.required
            ? "Agents report each turn as complete, ready for review, waiting, or blocked, or ask through a question card. Applies to each thread's next session."
            : "Off: agents don't get the recap tool, and threads show no recap card."
        }
        control={
          <SettingSwitch
            label="End turns with a recap"
            checked={prefs.required}
            onChange={(required) => change({ required })}
          />
        }
      />
      <EnhancedResponsesRow onError={setError} />
      <div className="space-y-3">
        <p id="ws-recap-layout" className="text-sm font-medium text-foreground">
          Layout
        </p>
        <div
          role="radiogroup"
          aria-labelledby="ws-recap-layout"
          className="flex flex-wrap gap-3"
        >
          {RECAP_LAYOUT_OPTIONS.map((option) => {
            const selected = option.value === prefs.layout;
            return (
              // `relative` holds the hidden radio inside the label; see
              // `SegmentedControl`.
              <Hint key={option.value} label={option.description}>
                <label
                  className={cn(
                    "relative flex min-w-28 cursor-pointer flex-col items-center gap-2 rounded-lg border px-4 py-3 text-sm transition-colors has-[:focus-visible]:ring-1 has-[:focus-visible]:ring-ring",
                    selected
                      ? "border-primary/50 bg-accent text-foreground"
                      : "border-border text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                  )}
                >
                  <LayoutGlyph layout={option.value} />
                  <input
                    type="radio"
                    name="ws-recap-layout"
                    value={option.value}
                    checked={selected}
                    onChange={() => change({ layout: option.value })}
                    className="sr-only"
                  />
                  <span className="font-medium">{option.label}</span>
                </label>
              </Hint>
            );
          })}
        </div>
        <RecapPreview layout={prefs.layout} />
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </SectionRows>
  );
}
