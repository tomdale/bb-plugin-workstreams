/**
 * Live preview of BB's sidebar row hover actions alongside a thread pane's
 * title bar, scrolling heading, timeline, and composer inside the Threads
 * settings tab.
 */
import type { CSSProperties } from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import type { Prefs } from "../../domain/prefs.ts";
import { workstreamColorStyle } from "../../domain/workstreamColor.ts";
import { SegmentedControl, StatusDot } from "../primitives/index.ts";
import { FoldChevron } from "../sidebar/Fold.tsx";
import { SnoozeIcon } from "../snooze/icons.tsx";
import { WORKSTREAM_ICON } from "../workstream-icon.ts";

export type ThreadPreviewScrollState = "top" | "scrolled";

const BILLING_COLOR = { hue: 215, level: 0 } as const;

const THREAD_WORKSTREAM = "Billing";
const THREAD_TITLE = "Fix retry backoff";
const THREAD_GOAL =
  "Cap retry backoff at 15m and add a timeout regression test";

const SIBLING_THREADS = [
  { id: "refunds", title: "Refund status sync", age: "14m" },
  { id: "invoices", title: "Invoice PDF worker", age: "1h" },
] as const;

export function ThreadHeaderPreview({
  threads,
  scrollState,
  onScrollStateChange,
}: {
  threads: Prefs["threads"];
  scrollState: ThreadPreviewScrollState;
  onScrollStateChange: (next: ThreadPreviewScrollState) => void;
}) {
  const scrolled = scrollState === "scrolled";
  const minimized = scrolled && threads.headingScroll === "minimize";
  const floating = scrolled && threads.headingScroll === "float";
  const centered = minimized && threads.headingAlign === "center";

  const hasTitleActions =
    threads.showPinButton ||
    threads.showSnoozeButton ||
    threads.showArchiveButton;
  const hasRowActions =
    threads.showRowPinButton ||
    threads.showRowSnoozeButton ||
    threads.showRowArchiveButton;

  const billingStyle = workstreamColorStyle(BILLING_COLOR) as CSSProperties;

  const minimizedHeading = minimized ? (
    <div
      data-thread-preview-heading="minimized"
      data-thread-preview-align={threads.headingAlign}
      className="min-w-0 max-w-full text-left"
    >
      <div
        className="ws-workstream-name flex items-center gap-1 text-[11px] font-medium leading-tight"
        style={billingStyle}
      >
        <Icon
          name={WORKSTREAM_ICON}
          className="size-3 shrink-0"
          aria-hidden="true"
        />
        <span className="truncate">{THREAD_WORKSTREAM}</span>
      </div>
      <p className="truncate text-[13px] font-medium leading-tight text-foreground">
        {THREAD_TITLE}
      </p>
    </div>
  ) : null;

  const titleActions = (
    <div
      data-thread-preview-title-actions=""
      className="flex shrink-0 items-center gap-0.5 text-muted-foreground"
    >
      {threads.showPinButton ? (
        <span
          data-title-action="pin"
          role="img"
          aria-label="Pin in title bar"
          className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground"
        >
          <Icon name="Pin" className="size-4" aria-hidden="true" />
        </span>
      ) : null}
      {threads.showSnoozeButton ? (
        <span
          data-title-action="snooze"
          role="img"
          aria-label="Snooze in title bar"
          className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground"
        >
          <SnoozeIcon className="size-4" />
        </span>
      ) : null}
      {threads.showArchiveButton ? (
        <span
          data-title-action="archive"
          role="img"
          aria-label="Archive in title bar"
          className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground"
        >
          <Icon name="Archive" className="size-4" aria-hidden="true" />
        </span>
      ) : null}
    </div>
  );

  const expandedHeading = (
    <div
      data-thread-preview-heading={floating ? "floating" : "expanded"}
      className={cn(floating && "border-b border-border/60 pb-2.5")}
    >
      <div
        className="ws-workstream-name flex items-center gap-1 text-xs font-medium leading-tight"
        style={billingStyle}
      >
        <Icon
          name={WORKSTREAM_ICON}
          className="size-3.5 shrink-0"
          aria-hidden="true"
        />
        <span className="truncate">{THREAD_WORKSTREAM}</span>
      </div>
      <p className="mt-0.5 truncate text-base font-medium leading-snug tracking-tight text-foreground">
        {THREAD_TITLE}
      </p>
      <p className="mt-0.5 truncate text-xs leading-relaxed text-muted-foreground">
        {THREAD_GOAL}
      </p>
    </div>
  );

  const userBubble = (
    <div className="flex justify-end">
      <div className="max-w-[85%] rounded-xl bg-muted/70 px-3 py-1.5 text-xs leading-relaxed text-foreground">
        Retries keep hammering the endpoint after a 500. Cap them at 15 minutes.
      </div>
    </div>
  );

  const assistantReply = (
    <p className="max-w-[92%] text-xs leading-relaxed text-muted-foreground">
      Capped the backoff at 900 seconds in retryDelay and updated the timeout
      test to cover repeated failures.
    </p>
  );

  return (
    <section aria-label="Thread preview" className="space-y-2.5 pt-1">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-semibold text-foreground">Preview</h4>
        <SegmentedControl
          compact
          label="Preview scroll position"
          value={scrollState}
          options={[
            { value: "top", label: "At top" },
            { value: "scrolled", label: "Scrolled" },
          ]}
          onChange={onScrollStateChange}
        />
      </div>

      <div
        data-thread-preview=""
        data-scroll-state={scrollState}
        data-heading-scroll={threads.headingScroll}
        data-heading-align={threads.headingAlign}
        className="flex flex-col overflow-hidden rounded-xl border border-border bg-background shadow-sm select-none @min-[44rem]/settings:flex-row"
      >
        <div
          data-thread-preview-row=""
          className="flex flex-col border-b border-border/70 bg-sidebar text-sidebar-foreground @min-[44rem]/settings:w-52 @min-[44rem]/settings:shrink-0 @min-[44rem]/settings:border-r @min-[44rem]/settings:border-b-0"
        >
          <div
            data-thread-preview-chrome=""
            aria-hidden="true"
            className="flex h-11 shrink-0 items-center justify-between border-b border-border/60 px-3"
          >
            {/* slop-ok: 1 user asked for macOS traffic lights and window chrome */}
            <div className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-full bg-(--ws-window-close) ring-1 ring-inset ring-foreground/15" />
              <span className="size-2.5 rounded-full bg-(--ws-window-minimize) ring-1 ring-inset ring-foreground/15" />
              <span className="size-2.5 rounded-full bg-(--ws-window-zoom) ring-1 ring-inset ring-foreground/15" />
            </div>
            <Icon name="Plus" className="size-3.5 text-muted-foreground/70" />
          </div>

          <div className="p-2.5">
            <div
              className="ws-workstream-name flex items-center gap-1 px-1.5 py-1 text-xs font-semibold"
              style={billingStyle}
            >
              <FoldChevron open />
              <span className="truncate">{THREAD_WORKSTREAM}</span>
            </div>

            <div className="mt-0.5 space-y-0.5">
              <div className="flex items-center justify-between gap-1.5 rounded-md bg-accent/70 px-1.5 py-1">
                <div className="flex min-w-0 items-center gap-1.5">
                  <StatusDot tone="bg-(--ws-needs-input)" />
                  <span className="truncate text-xs font-medium text-sidebar-foreground">
                    {THREAD_TITLE}
                  </span>
                </div>
                {hasRowActions ? (
                  <div
                    data-thread-preview-row-actions=""
                    className="flex shrink-0 items-center gap-0.5 text-muted-foreground"
                  >
                    {threads.showRowPinButton ? (
                      <span
                        data-row-action="pin"
                        role="img"
                        aria-label="Pin on row hover"
                        className="inline-flex size-5 items-center justify-center rounded text-muted-foreground"
                      >
                        <Icon
                          name="Pin"
                          className="size-3"
                          aria-hidden="true"
                        />
                      </span>
                    ) : null}
                    {threads.showRowSnoozeButton ? (
                      <span
                        data-row-action="snooze"
                        role="img"
                        aria-label="Snooze on row hover"
                        className="inline-flex size-5 items-center justify-center rounded text-muted-foreground"
                      >
                        <SnoozeIcon className="size-3" />
                      </span>
                    ) : null}
                    {threads.showRowArchiveButton ? (
                      <span
                        data-row-action="archive"
                        role="img"
                        aria-label="Archive on row hover"
                        className="inline-flex size-5 items-center justify-center rounded text-muted-foreground"
                      >
                        <Icon
                          name="Archive"
                          className="size-3"
                          aria-hidden="true"
                        />
                      </span>
                    ) : null}
                  </div>
                ) : (
                  <span
                    data-thread-preview-row-age=""
                    className="shrink-0 text-[11px] tabular-nums text-muted-foreground"
                  >
                    2m
                  </span>
                )}
              </div>

              {SIBLING_THREADS.map((item) => (
                <div
                  key={item.id}
                  className="hidden items-center justify-between gap-2 px-1.5 py-1 @min-[44rem]/settings:flex"
                >
                  <span className="truncate pl-3 text-xs text-muted-foreground">
                    {item.title}
                  </span>
                  <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                    {item.age}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="flex min-w-0 flex-1 flex-col">
          <div
            data-thread-preview-bar=""
            className="flex h-11 items-center gap-2 border-b border-border/60 px-3"
          >
            {centered ? (
              <>
                <div
                  aria-hidden="true"
                  className="hidden flex-1 @min-[24rem]/settings:block"
                />
                <div className="min-w-0 max-w-full shrink">
                  {minimizedHeading}
                </div>
                <div className="flex flex-1 justify-end">
                  {hasTitleActions ? titleActions : null}
                </div>
              </>
            ) : (
              <>
                <div className="min-w-0 flex-1">{minimizedHeading}</div>
                {hasTitleActions ? titleActions : null}
              </>
            )}
          </div>

          <div className="flex min-h-48 flex-1 flex-col justify-between gap-3 px-4 py-3">
            {minimized ? (
              <div className="space-y-3">
                {userBubble}
                {assistantReply}
              </div>
            ) : (
              <div className="space-y-2.5">
                {expandedHeading}
                {floating ? assistantReply : userBubble}
              </div>
            )}

            <div className="flex items-center justify-between rounded-lg border border-border/80 bg-muted/20 px-3 py-1.5">
              {/* slop-ok: 2 BB's thread composer input inside the embedded thread preview */}
              <span className="text-xs text-muted-foreground">Reply…</span>
              <span
                aria-hidden="true"
                className="inline-flex size-5 items-center justify-center rounded-full bg-foreground/15 text-muted-foreground"
              >
                <Icon name="ArrowUp" className="size-3" />
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
