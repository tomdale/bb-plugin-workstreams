import { useState } from "react";
import {
  RECAP_LAYOUT_OPTIONS,
  type RecapLayout,
  type RecapPrefs,
} from "../../domain/recapPrefs.ts";
import {
  FieldGroup,
  FieldList,
  FieldRow,
  InlineError,
  RadioCardGroup,
  RadioCardOption,
  SegmentedControl,
  Switch,
} from "../primitives/index.ts";
import { useRecapPrefs } from "./prefs.ts";
import { RecapPreview } from "./RecapPreview.tsx";
import { usePresentationPrefs } from "../postTurn/prefs.ts";
import { ModelField } from "../settings/ModelField.tsx";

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
      <FieldRow
        label="Enhanced responses"
        description={
          prefs.enabled
            ? "Choose who prepares the final response in top-level threads."
            : "Experimental. Off: responses appear as the agent wrote them."
        }
        control={
          <Switch
            label="Enhanced responses"
            checked={prefs.enabled}
            onChange={(enabled) => change({ enabled })}
          />
        }
      />
      {prefs.enabled && (
        <>
          <FieldRow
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
        <InlineError size="sm">{localError}</InlineError>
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
      <FieldRow
        label="End turns with a recap"
        description={
          prefs.required
            ? "Agents report each turn as complete, ready for review, waiting, or blocked, or ask through a question card. Applies to each thread's next session."
            : "Off: agents don't get the recap tool, and threads show no recap card."
        }
        control={
          <Switch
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
          <RadioCardGroup
            aria-labelledby="ws-recap-layout"
            name="ws-recap-layout"
            value={prefs.layout}
            onChange={(layout) => change({ layout })}
            className="flex flex-wrap gap-3"
          >
            {RECAP_LAYOUT_OPTIONS.map((option) => (
              <RadioCardOption
                key={option.value}
                value={option.value}
                hint={option.description}
                className="min-w-28 gap-2 px-4 py-3 text-sm"
              >
                <LayoutGlyph layout={option.value} />
                <span className="font-medium">{option.label}</span>
              </RadioCardOption>
            ))}
          </RadioCardGroup>
          {showPreview && <RecapPreview layout={prefs.layout} />}
        </div>
      ) : null}
      {!onError && localError ? (
        <InlineError size="sm">{localError}</InlineError>
      ) : null}
    </div>
  );
}

export function RecapSettings() {
  const { prefs: presentationPrefs } = usePresentationPrefs();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="space-y-4">
      {error ? <InlineError size="sm">{error}</InlineError> : null}
      <FieldGroup title="Recap card">
        <FieldList>
          <RecapCardSettings onError={setError} />
        </FieldList>
      </FieldGroup>
      {presentationPrefs ? (
        <FieldGroup title="Enhanced responses">
          <FieldList>
            <EnhancedResponsesRow onError={setError} />
          </FieldList>
        </FieldGroup>
      ) : null}
    </div>
  );
}
