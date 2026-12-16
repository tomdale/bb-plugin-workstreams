import type { ReactNode } from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import type { Prefs } from "../../domain/prefs.ts";
import type { RecapPrefs } from "../../domain/recapPrefs.ts";
import { RecapCardPreview } from "../composer/RecapCard.tsx";
import { Hint } from "../Hint.tsx";
import { SnoozeIcon } from "../snooze/icons.tsx";
import { SidebarRowPreview } from "./SidebarPreview.tsx";
import { SETTINGS_INDEX } from "./settingsIndex.ts";

const targets = {
  sections: ["sidebar", "Sections"],
  rows: ["sidebar", "Row details"],
  upNext: ["up-next", "Rows & controls"],
  heading: ["threads", "Heading"],
  actions: ["threads", "Action buttons"],
  recap: ["recaps", "Recap card"],
} as const;

export type PreviewTarget = keyof typeof targets;

export function previewSettings(target: PreviewTarget, prefs: Prefs | null) {
  const [section, group] = targets[target];
  return SETTINGS_INDEX.filter(
    (entry) =>
      entry.section === section &&
      entry.group === group &&
      (target !== "heading" ||
        prefs?.threads.headingScroll !== "float" ||
        entry.id === "threads.headingScroll"),
  );
}

export function SettingsPreview({
  prefs,
  recap,
  selected,
  onSelect,
}: {
  prefs: Prefs;
  recap: RecapPrefs;
  selected: PreviewTarget;
  onSelect: (target: PreviewTarget) => void;
}) {
  const { sidebar, threads } = prefs;
  const floating = threads.headingScroll === "float";
  const region = (
    target: PreviewTarget,
    label: string,
    children: ReactNode,
    className?: string,
  ) => (
    <div className={cn("relative min-w-0 rounded-md", className)}>
      <div aria-hidden="true" inert>
        {children}
      </div>
      <Hint label={`Edit ${label}`}>
        <button
          type="button"
          aria-label={`Edit ${label}`}
          aria-pressed={selected === target}
          onClick={() => onSelect(target)}
          className={cn(
            "absolute inset-0 z-10 cursor-pointer rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
            selected === target
              ? "ring-2 ring-foreground"
              : "hover:bg-foreground/5 hover:ring-1 hover:ring-muted-foreground",
          )}
        />
      </Hint>
    </div>
  );
  const edit = (
    <Icon name="Edit" className="size-3.5 shrink-0 text-muted-foreground" />
  );
  return (
    <div
      role="group"
      aria-label="Interactive preview"
      className="flex flex-col overflow-hidden rounded-lg border border-border @min-[44rem]/settings:flex-row"
    >
      <div className="ws-sidebar-preview flex flex-col gap-2 border-b border-border bg-sidebar p-3 @min-[44rem]/settings:w-72 @min-[44rem]/settings:shrink-0 @min-[44rem]/settings:border-r @min-[44rem]/settings:border-b-0">
        {region(
          "sections",
          "sidebar sections",
          <>
            <div className="flex items-center justify-between px-2 py-1 text-sm font-semibold">
              Sidebar{edit}
            </div>{" "}
            <div className="flex flex-wrap gap-x-3 gap-y-1 px-2 py-1 text-xs text-muted-foreground">
              {sidebar.showRecent && <span>Recents</span>}
              {sidebar.showArchived && <span>Archived</span>}
              {sidebar.showSnoozed && <span>Snoozed</span>}
            </div>
          </>,
        )}
        {sidebar.showUpNext &&
          region(
            "upNext",
            "Up Next",
            <>
              <div className="ws-needs-heading flex items-center justify-between px-2 pt-1 text-xs font-semibold">
                Up Next
                <span className="font-normal tabular-nums">
                  Limit: {prefs.upNext.shown}
                </span>
              </div>
              <SidebarRowPreview sidebar={sidebar} upNext />
            </>,
            "ws-needs p-1",
          )}
        {region(
          "rows",
          "row details",
          <SidebarRowPreview sidebar={sidebar} />,
          "py-1",
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-3 p-3">
        <div className="flex items-center gap-2 border-b border-border pb-2">
          {region(
            "heading",
            "thread heading",
            <div
              className={cn(
                "w-fit max-w-full px-2 py-1",
                !floating && threads.headingAlign === "center" && "mx-auto",
              )}
            >
              <div className="text-xs text-muted-foreground">Billing</div>
              <div
                className={cn(
                  "font-semibold",
                  floating ? "text-base" : "text-sm",
                )}
              >
                Fix retry backoff
              </div>
            </div>,
            "flex-1",
          )}
          {region(
            "actions",
            "action buttons",
            <div className="flex min-h-9 items-center gap-3 px-2 text-muted-foreground">
              {threads.showPinButton && <Icon name="Pin" className="size-4" />}
              {threads.showSnoozeButton && <SnoozeIcon className="size-4" />}
              {threads.showArchiveButton && (
                <Icon name="Archive" className="size-4" />
              )}
              {!threads.showPinButton &&
                !threads.showSnoozeButton &&
                !threads.showArchiveButton && (
                  <span className="text-xs">Action buttons</span>
                )}
            </div>,
          )}
        </div>
        {region(
          "recap",
          "recap card",
          <>
            <div className="mb-2 flex items-center justify-between text-xs font-medium text-muted-foreground">
              Recap card{edit}
            </div>
            {recap.required ? (
              <RecapCardPreview
                layout={recap.layout}
                showArchive
                recap={{
                  id: "preview-retries",
                  turnId: "preview",
                  at: 0,
                  state: "complete",
                  headline: "Capped retry backoff at 15 minutes",
                  latest: ["Added a test for repeated timeouts"],
                  review: [],
                  links: [],
                  next: [
                    { title: "Run tests", message: "Run the full test suite" },
                  ],
                }}
              />
            ) : (
              <p className="text-sm text-muted-foreground">Recaps are off</p>
            )}
          </>,
          "p-2",
        )}
      </div>
    </div>
  );
}
