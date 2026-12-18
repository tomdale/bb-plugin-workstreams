import { memo } from "react";
import {
  LIMIT_KEYS,
  LIMIT_METRIC,
  LIMIT_WINDOW,
  type LimitState,
  type UsageReport,
} from "../../domain/usage.ts";
import { AutoGrid } from "../layout/index.ts";
import { MeterBar } from "../primitives/index.ts";
import {
  LIMIT_LABEL,
  formatAmount,
  limitText,
  requests,
  usedText,
} from "./text.ts";

/**
 * How far a limit's window has come toward its pause threshold, or toward
 * its warning when it has no cap. A tick marks the warning on the way to a
 * cap.
 */
function LimitBar({ limit }: { limit: LimitState }) {
  const full = limit.cap ?? limit.warn ?? 0;
  const amount = (value: number) => formatAmount(limit.metric, value);
  return (
    <MeterBar
      label={LIMIT_LABEL[limit.key]}
      value={limit.used}
      max={full}
      valueText={`${amount(limit.used)} of ${amount(full)}`}
      tone={
        limit.level === "capped"
          ? "danger"
          : limit.level === "warning"
            ? "warning"
            : "default"
      }
      threshold={limit.cap !== null ? limit.warn : null}
      className="mt-1.5"
    />
  );
}

/**
 * The current windows against their limits: what each has used, a bar toward
 * its threshold, and where it stands. A window with no limit set shows what
 * it has used. Spend limits count reported cost only, so each spend window
 * names the requests it leaves out, and one whose requests all reported no
 * cost reads "No cost reported".
 */
export const Limits = memo(function Limits({
  state,
  windows,
}: Pick<UsageReport, "state" | "windows">) {
  return (
    <AutoGrid
      as="ul"
      minWidth="wide"
      gap="group"
      className="m-0 list-none gap-x-10 gap-y-4 p-0"
    >
      {LIMIT_KEYS.map((key) => {
        const limit = state.limits.find((entry) => entry.key === key);
        const totals = windows[LIMIT_WINDOW[key]];
        const metric = LIMIT_METRIC[key];
        const used =
          limit?.used ?? (metric === "spend" ? totals.cost : totals.calls);
        const unmetered = metric === "spend" ? totals.unmetered : 0;
        return (
          <li key={key} className="min-w-0 text-[13px]">
            <div className="flex items-baseline justify-between gap-3">
              <span>{LIMIT_LABEL[key]}</span>
              <span className="tabular-nums">
                {usedText(metric, used, totals)}
              </span>
            </div>
            {limit ? <LimitBar limit={limit} /> : null}
            <p className="mt-1 text-xs text-muted-foreground">
              {limit ? limitText(limit) : "No limit set"}
            </p>
            {unmetered > 0 ? (
              <p className="text-xs text-muted-foreground">
                {requests(unmetered)} reported no cost
              </p>
            ) : null}
          </li>
        );
      })}
    </AutoGrid>
  );
});
