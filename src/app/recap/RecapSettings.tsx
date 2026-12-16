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
import {
  SectionRows,
  SegmentedControl,
  SettingRow,
  SettingSwitch,
  SettingsGroup,
  VISUAL_RADIO_CARD_CLASS,
} from "../settings/ui.tsx";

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

export function EnhancedResponsesRow({
  onError,
}: {
  onError?: (message: string | null) => void;
}) {
  const { prefs, save } = usePresentationPrefs();
  const [localError, setLocalError] = useState<string | null>(null);
  if (!prefs) return null;
  const reportError = (message: string | null) => {
    setLocalError(message);
    onError?.(message);
  };
  const change = (patch: Parameters<typeof save>[0]) => {
    reportError(null);
    save(patch).catch((cause) =>
      reportError(
        cause instanceof Error ? cause.message : "Couldn't save the change.",
      ),
    );
  };
  return (
    <div className="space-y-2">
      <SettingRow
        label="Enhanced responses"
        description={
          prefs.enabled
            ? "Choose who prepares the final response in top-level threads."
            : "Experimental. Off: responses appear as the agent wrote them."
        }
        control={
          <SettingSwitch
            label="Enhanced responses"
            checked={prefs.enabled}
            onChange={(enabled) => change({ enabled })}
          />
        }
      />
      {prefs.enabled && (
        <>
          <SettingRow
            label="Response author"
            description={
              prefs.mode === "thread"
                ? "The thread agent uses a writing skill and guidance from the recap tool. BB shows its Markdown as it arrives, without a second model."
                : "A separate model rebuilds the final response as a document below it after the turn ends."
            }
            control={
              <SegmentedControl
                label="Response author"
                value={prefs.mode ?? "presenter"}
                options={[
                  { value: "thread", label: "Thread agent" },
                  { value: "presenter", label: "Presenter" },
                ]}
                onChange={(mode) => change({ mode })}
              />
            }
          />
          {prefs.mode !== "thread" && (
            <ModelField
              label="Presenter model"
              description="Uses the model’s default reasoning level."
              gatewayOnly="Choose a Pi AI Gateway model; this one can't compose documents."
              choice={prefs.model}
              onChange={(model) => change({ model })}
            />
          )}
        </>
      )}
      {!onError && localError ? (
        <p role="alert" className="text-sm text-destructive">
          {localError}
        </p>
      ) : null}
    </div>
  );
}

export function RecapCardSettings({
  onError,
  showPreview = true,
}: {
  showPreview?: boolean;
  onError?: (message: string | null) => void;
}) {
  const { prefs, save } = useRecapPrefs();
  const [localError, setLocalError] = useState<string | null>(null);
  if (!prefs)
    return (
      <p className="text-xs text-muted-foreground">Loading recap settings…</p>
    );
  const reportError = (message: string | null) => {
    setLocalError(message);
    onError?.(message);
  };
  const change = (patch: Partial<RecapPrefs>) => {
    reportError(null);
    save(patch).catch((cause) =>
      reportError(
        cause instanceof Error ? cause.message : "Couldn't save the change.",
      ),
    );
  };
  return (
    <div className="space-y-5">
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
      {prefs.required ? (
        <div className="space-y-3 border-t border-border/60 pt-4">
          <p
            id="ws-recap-layout"
            className="text-sm font-medium text-foreground"
          >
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
                      VISUAL_RADIO_CARD_CLASS.base,
                      "min-w-28 gap-2 px-4 py-3 text-sm",
                      selected
                        ? VISUAL_RADIO_CARD_CLASS.checked
                        : VISUAL_RADIO_CARD_CLASS.unchecked,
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
          {showPreview && <RecapPreview layout={prefs.layout} />}
        </div>
      ) : null}
      {!onError && localError ? (
        <p role="alert" className="text-sm text-destructive">
          {localError}
        </p>
      ) : null}
    </div>
  );
}

export function RecapSettings() {
  const { prefs: presentationPrefs } = usePresentationPrefs();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="space-y-4">
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <SettingsGroup title="Recap card">
        <SectionRows>
          <RecapCardSettings onError={setError} />
        </SectionRows>
      </SettingsGroup>
      {presentationPrefs ? (
        <SettingsGroup title="Enhanced responses">
          <SectionRows>
            <EnhancedResponsesRow onError={setError} />
          </SectionRows>
        </SettingsGroup>
      ) : null}
    </div>
  );
}
