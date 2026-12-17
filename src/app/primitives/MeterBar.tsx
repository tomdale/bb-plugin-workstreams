import { cn } from "@/lib/utils";

export type MeterBarTone = "default" | "warning" | "danger";

const FILL_CLASS: Record<MeterBarTone, string> = {
  default: "bg-foreground/55",
  warning: "bg-(--warning)",
  danger: "bg-destructive",
};

/**
 * Accessible horizontal meter (`role="meter"`) displaying current progress
 * toward a maximum capacity, with an optional threshold marker tick (e.g., a
 * spend warning threshold on the way to a pause cap).
 */
export function MeterBar({
  label,
  value,
  max,
  valueText,
  tone = "default",
  threshold,
  className,
}: {
  label: string;
  value: number;
  max: number;
  valueText?: string;
  tone?: MeterBarTone;
  /** Optional intermediate marker drawn when strictly between `0` and `max`. */
  threshold?: number | null;
  className?: string;
}) {
  const clampedValue = max > 0 ? Math.min(Math.max(0, value), max) : 0;
  const share = max > 0 ? Math.min(1, Math.max(0, value) / max) : 1;
  const showThreshold =
    threshold !== undefined &&
    threshold !== null &&
    max > 0 &&
    threshold > 0 &&
    threshold < max;

  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={clampedValue}
      aria-valuetext={valueText}
      className={cn(
        "relative h-1.5 overflow-hidden rounded-full bg-border",
        className,
      )}
    >
      <div
        className={cn("h-full", FILL_CLASS[tone])}
        style={{ width: `${share * 100}%` }}
      />
      {showThreshold ? (
        <div
          aria-hidden="true"
          className="absolute inset-y-0 w-0.5 bg-background"
          style={{ left: `${(threshold / max) * 100}%` }}
        />
      ) : null}
    </div>
  );
}
