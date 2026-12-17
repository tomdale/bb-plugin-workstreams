import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import type { TodoPriority } from "../../domain/todos.ts";
import type { Workstream } from "../../domain/workstreams.ts";
import { Hint } from "../primitives/index.ts";

export const TODO_PRIORITY_OPTIONS = [
  { value: "normal", label: "Normal" },
  { value: "critical", label: "Critical" },
  { value: "low", label: "Low" },
] as const satisfies readonly { value: TodoPriority; label: string }[];

export type TodoDuePreset = "none" | "today" | "tomorrow" | "week";

export const TODO_DUE_PRESET_OPTIONS: readonly {
  value: TodoDuePreset;
  label: string;
}[] = [
  { value: "none", label: "No due date" },
  { value: "today", label: "Due today" },
  { value: "tomorrow", label: "Due tomorrow" },
  { value: "week", label: "Due in 1 week" },
];

/** Builds sorted leaf-workstream options for todo creation/edit pickers. */
export function workstreamTodoOptions(
  workstreams: readonly Workstream[],
): readonly { value: string; label: string }[] {
  return [
    { value: "", label: "No workstream" },
    ...workstreams
      .filter((w) => !workstreams.some((child) => child.parentId === w.id))
      .map((w) => ({ value: w.id, label: w.name }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  ];
}

export type TodoCheckTone = "default" | "dueSoon" | "critical" | "done";

export function todoCheckTone({
  done = false,
  critical = false,
  dueSoon = false,
}: {
  done?: boolean;
  critical?: boolean;
  dueSoon?: boolean;
}): TodoCheckTone {
  if (done) return "done";
  if (critical) return "critical";
  if (dueSoon) return "dueSoon";
  return "default";
}

const CHECK_TONE_CLASS: Record<TodoCheckTone, string> = {
  done: "border-(--ws-complete) bg-(--ws-complete-surface) text-(--ws-complete-text)",
  critical:
    "border-(--ws-blocked) text-(--ws-blocked-text) hover:bg-(--ws-blocked-surface)",
  dueSoon:
    "border-(--ws-needs-input) text-(--ws-needs-input-text) hover:bg-(--ws-needs-input-surface)",
  default:
    "border-muted-foreground/60 text-muted-foreground hover:border-foreground hover:text-foreground",
};

/**
 * Circular completion toggle button shared by `TodosView`, `UpNextBlock`, and
 * `SidebarTodoRow`.
 */
export function TodoCheckButton({
  title,
  done = false,
  critical = false,
  dueSoon = false,
  size = "md",
  hint,
  onClick,
  stopPointerDown = false,
  className,
}: {
  title: string;
  done?: boolean;
  critical?: boolean;
  dueSoon?: boolean;
  size?: "sm" | "md";
  hint?: string | null;
  onClick: () => void;
  stopPointerDown?: boolean;
  className?: string;
}) {
  const tone = todoCheckTone({ done, critical, dueSoon });
  const ariaLabel = done ? `Reopen "${title}"` : `Mark "${title}" done`;
  const button = (
    <button
      type="button"
      aria-label={ariaLabel}
      onPointerDown={
        stopPointerDown ? (event) => event.stopPropagation() : undefined
      }
      onClick={(event) => {
        if (stopPointerDown) event.stopPropagation();
        onClick();
      }}
      className={cn(
        "group/check flex shrink-0 cursor-pointer items-center justify-center rounded-full border transition-[background-color,border-color,color] duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
        size === "sm" ? "size-3.5" : "size-4",
        CHECK_TONE_CLASS[tone],
        className,
      )}
    >
      <Icon
        name="Check"
        aria-hidden
        className={cn(
          size === "sm"
            ? "size-2 opacity-0 transition-opacity group-hover/check:opacity-100"
            : cn("size-2.5", !done && "opacity-60"),
        )}
      />
    </button>
  );

  if (hint === null) return button;
  const resolvedHint = hint ?? (done ? "Mark open" : "Mark done");
  return <Hint label={resolvedHint}>{button}</Hint>;
}
