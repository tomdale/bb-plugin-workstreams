import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import {
  experimental_ProviderModelPicker as ProviderModelPicker,
  type ExperimentalProviderModelPickerValue,
} from "@get-bb/plugin-sdk/app";
import { Button } from "../../../components/ui/button.tsx";
import { gatewayModel, type ModelChoice } from "../../domain/prefs.ts";
import { SettingRow, SettingSwitch } from "./ui.tsx";

const pickerValue = (
  choice: ModelChoice,
): ExperimentalProviderModelPickerValue =>
  choice.kind === "gateway"
    ? {
        providerId: "pi",
        model: `vercel-ai-gateway/${choice.model}`,
        reasoningLevel: (choice.reasoningLevel ??
          "none") as ExperimentalProviderModelPickerValue["reasoningLevel"],
        ...(choice.serviceTier
          ? {
              serviceTier:
                choice.serviceTier as ExperimentalProviderModelPickerValue["serviceTier"],
            }
          : {}),
      }
    : {
        providerId: choice.providerId,
        model: choice.model,
        reasoningLevel:
          choice.reasoningLevel as ExperimentalProviderModelPickerValue["reasoningLevel"],
        ...(choice.serviceTier
          ? {
              serviceTier:
                choice.serviceTier as ExperimentalProviderModelPickerValue["serviceTier"],
            }
          : {}),
      };

const selectionKey = (value: ExperimentalProviderModelPickerValue) =>
  [
    value.providerId,
    value.model,
    value.reasoningLevel,
    value.serviceTier ?? "",
  ].join("\0");

const SELECTION_WINDOW_MS = 500;
const PROVIDER_SWITCH_WINDOW_MS = 15_000;
const INTERACTIVE_OPTION_SELECTOR =
  'button, [role="option"], [role="menuitem"], [role="radio"], [role="switch"]';

type InteractionGate =
  | { kind: "none" }
  | { kind: "selection"; timer: ReturnType<typeof setTimeout> }
  | { kind: "provider-switch"; timer: ReturnType<typeof setTimeout> };

export function ModelField({
  label,
  description,
  choice,
  onChange,
  disabled = false,
  enabled,
  gatewayOnly,
}: {
  label: string;
  description: string;
  choice: ModelChoice;
  onChange(choice: ModelChoice): void;
  disabled?: boolean;
  /** A task that can be turned off: its switch sits beside the picker. */
  enabled?: { checked: boolean; onChange(checked: boolean): void };
  /**
   * What to say when the pick can't run as a direct AI Gateway call, for a
   * task that has no worker-thread path.
   */
  gatewayOnly?: string;
}) {
  const selected = pickerValue(choice);
  const selectedKey = selectionKey(selected);
  const containerRef = useRef<HTMLDivElement>(null);
  const interactionRef = useRef<InteractionGate>({ kind: "none" });
  const [unlisted, setUnlisted] = useState<{
    forKey: string;
    fallback: ExperimentalProviderModelPickerValue;
  } | null>(null);
  const [draft, setDraft] = useState<{
    forKey: string;
    value: ExperimentalProviderModelPickerValue;
  } | null>(null);

  const activeUnlisted =
    unlisted && unlisted.forKey === selectedKey ? unlisted.fallback : null;
  const activeDraft =
    draft && draft.forKey === selectedKey ? draft.value : null;
  const controlDisabled = disabled || enabled?.checked === false;

  const disarm = useCallback(() => {
    const current = interactionRef.current;
    if (current.kind !== "none") clearTimeout(current.timer);
    interactionRef.current = { kind: "none" };
  }, []);

  const arm = useCallback(
    (kind: "selection" | "provider-switch") => {
      disarm();
      const timeout =
        kind === "provider-switch"
          ? PROVIDER_SWITCH_WINDOW_MS
          : SELECTION_WINDOW_MS;
      interactionRef.current = {
        kind,
        timer: setTimeout(() => {
          interactionRef.current = { kind: "none" };
        }, timeout),
      };
    },
    [disarm],
  );

  useEffect(() => {
    disarm();
    return disarm;
  }, [selectedKey, disarm]);

  // BB's ProviderModelPicker normalizes unrecognized values in a mount/catalog
  // effect and fires onChange without user input. Gate onChange behind an
  // explicit selection gesture inside the picker (excluding opening the trigger
  // or typing in search) so opening Settings never overwrites stored models.
  const handleClickCapture = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const insideTriggerArea = containerRef.current?.contains(target) ?? false;
    if (insideTriggerArea) {
      if (
        target.closest("[aria-haspopup]") ||
        target.closest("input, textarea, select")
      ) {
        return;
      }
      if (target.closest("button")) arm("selection");
      return;
    }
    if (target.closest("input, textarea")) return;
    if (
      target.closest('[role="group"][aria-label="Providers"]') &&
      target.closest("button")
    ) {
      arm("provider-switch");
      return;
    }
    if (target.closest(INTERACTIVE_OPTION_SELECTOR)) arm("selection");
  };

  const handleKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const insideTriggerArea = containerRef.current?.contains(target) ?? false;
    if (event.key === "Escape") {
      disarm();
      return;
    }
    if (insideTriggerArea) {
      if (
        (event.key === "ArrowLeft" || event.key === "ArrowRight") &&
        !target.closest("input, textarea, select")
      ) {
        arm("selection");
      }
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      arm("selection");
      return;
    }
    if (
      (event.key === "ArrowLeft" || event.key === "ArrowRight") &&
      !target.closest("input, textarea")
    ) {
      arm("selection");
    }
  };

  const acceptPickerChange = () => {
    const gate = interactionRef.current;
    if (gate.kind === "none") return false;
    if (gate.kind === "provider-switch") {
      const trigger = containerRef.current?.querySelector("[aria-haspopup]");
      if (trigger?.getAttribute("aria-expanded") === "false") {
        disarm();
        return false;
      }
    }
    disarm();
    return true;
  };

  const handlePickerChange = (next: ExperimentalProviderModelPickerValue) => {
    if (!acceptPickerChange()) {
      if (
        activeDraft === null &&
        (next.providerId !== selected.providerId ||
          next.model !== selected.model)
      ) {
        setUnlisted({ forKey: selectedKey, fallback: next });
      }
      return;
    }
    if (activeDraft !== null) {
      setDraft({ forKey: selectedKey, value: next });
      return;
    }
    onChange({ kind: "provider", ...next });
  };

  const displayedChoice: ModelChoice =
    activeDraft !== null ? { kind: "provider", ...activeDraft } : choice;
  const directModel = gatewayModel(displayedChoice);
  const storedDirectModel = gatewayModel(choice);
  const storedLabel =
    storedDirectModel ??
    (choice.kind === "provider"
      ? `${choice.providerId}/${choice.model}`
      : choice.model);
  const storedReasoning =
    choice.reasoningLevel && choice.reasoningLevel !== "none"
      ? choice.reasoningLevel
      : null;

  const notes: string[] = [description];
  if (activeUnlisted !== null && activeDraft === null) {
    notes.push(
      storedDirectModel !== null
        ? "Not in Pi's model list; still runs directly via AI Gateway."
        : `Not in ${selected.providerId}'s current model list.`,
    );
  }
  if (directModel === null) {
    notes.push(
      gatewayOnly ??
        "This model runs in a hidden worker thread and takes several seconds longer per call.",
    );
  }

  return (
    <SettingRow
      label={label}
      description={notes.join(" ")}
      stackNarrow
      control={
        <div className="flex min-w-0 max-w-full items-center gap-3">
          {enabled ? (
            <SettingSwitch
              size="sm"
              label={label}
              checked={enabled.checked}
              onChange={enabled.onChange}
            />
          ) : null}
          {activeUnlisted !== null && activeDraft === null ? (
            <div className="flex min-w-0 max-w-full items-center gap-2">
              <div
                data-testid="ws-unlisted-model"
                className="flex h-8 min-w-0 max-w-[18rem] items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-sm text-foreground shadow-sm"
              >
                <span className="min-w-0 truncate">{storedLabel}</span>
                {storedReasoning ? (
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {storedReasoning}
                  </span>
                ) : null}
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={controlDisabled}
                onClick={() =>
                  setDraft({ forKey: selectedKey, value: activeUnlisted })
                }
              >
                Change
              </Button>
            </div>
          ) : (
            <div className="flex min-w-0 max-w-full items-center gap-2">
              <div
                ref={containerRef}
                onClickCapture={handleClickCapture}
                onKeyDownCapture={handleKeyDownCapture}
                className="min-w-0 max-w-full rounded-md border border-border bg-background px-2 py-1 shadow-sm"
              >
                <ProviderModelPicker
                  value={activeDraft ?? selected}
                  onChange={handlePickerChange}
                  align="end"
                  disabled={controlDisabled}
                  className="max-w-[22rem] @max-[24rem]/settings:max-w-full [&_button]:max-w-full"
                  allowProviderChange
                />
              </div>
              {activeDraft !== null ? (
                <>
                  <Button
                    type="button"
                    size="sm"
                    disabled={controlDisabled}
                    onClick={() => {
                      const next = activeDraft;
                      setDraft(null);
                      setUnlisted(null);
                      onChange({ kind: "provider", ...next });
                    }}
                  >
                    Save
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={controlDisabled}
                    onClick={() => setDraft(null)}
                  >
                    Cancel
                  </Button>
                </>
              ) : null}
            </div>
          )}
        </div>
      }
    />
  );
}
