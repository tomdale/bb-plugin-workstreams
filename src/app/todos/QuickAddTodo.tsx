/**
 * Compact `+` button in the Up Next header that opens a lightweight popover
 * for capturing a todo (title, optional link, priority, due date, workstream)
 * without leaving the current thread.
 */
import { useState, type FormEvent } from "react";
import { useBbNavigate, useRpc } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import type { RpcContract } from "../../server/contract.ts";
import {
  parseDueInput,
  safeTodoUrl,
  type TodoPriority,
} from "../../domain/todos.ts";
import type { Workstream } from "../../domain/workstreams.ts";
import { Hint } from "../Hint.tsx";
import { SelectField } from "../SelectField.tsx";
import { rowActionClass } from "../sidebar/HoverActions.tsx";
import { dueDaysFromNow } from "./actions.ts";

const PRIORITY_OPTIONS = [
  { value: "normal", label: "Normal" },
  { value: "critical", label: "Critical" },
  { value: "low", label: "Low" },
] as const;

type DuePreset = "none" | "today" | "tomorrow" | "week";

const DUE_OPTIONS: readonly { value: DuePreset; label: string }[] = [
  { value: "none", label: "No due date" },
  { value: "today", label: "Due today" },
  { value: "tomorrow", label: "Due tomorrow" },
  { value: "week", label: "Due in 1 week" },
];

export function QuickAddTodo({
  workstreams,
  defaultWorkstreamId,
  className,
}: {
  workstreams: readonly Workstream[];
  defaultWorkstreamId?: string | null;
  className?: string;
}) {
  const rpc = useRpc<RpcContract>();
  const navigate = useBbNavigate();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [priority, setPriority] = useState<TodoPriority>("normal");
  const [duePreset, setDuePreset] = useState<DuePreset>("none");
  const [workstreamId, setWorkstreamId] = useState<string>(
    defaultWorkstreamId ?? "",
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const workstreamOptions = [
    { value: "", label: "No workstream" },
    ...workstreams
      .filter((w) => !workstreams.some((child) => child.parentId === w.id))
      .map((w) => ({ value: w.id, label: w.name }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  ];

  const reset = () => {
    setTitle("");
    setUrl("");
    setPriority("normal");
    setDuePreset("none");
    setWorkstreamId(defaultWorkstreamId ?? "");
    setError(null);
  };

  const resolveDue = (): number | null => {
    if (duePreset === "today") return dueDaysFromNow(0);
    if (duePreset === "tomorrow") return dueDaysFromNow(1);
    if (duePreset === "week") return dueDaysFromNow(7);
    return null;
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError("Enter a title.");
      return;
    }
    const trimmedUrl = url.trim();
    if (trimmedUrl && !safeTodoUrl(trimmedUrl)) {
      setError("Link must start with http:// or https://");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await rpc.call("todo_create", {
        title: trimmedTitle,
        url: trimmedUrl || null,
        priority,
        dueAt: resolveDue(),
        workstreamId: workstreamId || null,
      });
      toast(`Added todo "${trimmedTitle}"`);
      reset();
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  // Allow pasting a bare URL into the title field when URL is empty by
  // keeping it ergonomic: users can paste a link into URL or title freely.
  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) {
      setWorkstreamId(defaultWorkstreamId ?? "");
      setError(null);
    }
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <Hint label="Add todo">
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label="Add todo"
            className={cn(
              rowActionClass,
              "size-5 opacity-60 hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100",
              className,
            )}
          >
            <Icon name="Plus" className="size-3.5" />
          </button>
        </PopoverTrigger>
      </Hint>
      <PopoverContent align="end" sideOffset={6} className="w-80 p-3">
        <form
          onSubmit={(e) => void submit(e)}
          className="flex flex-col gap-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-foreground">
              Add todo
            </span>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                navigate.toPluginPanel("home", { subPath: "todos" });
              }}
              className="cursor-pointer text-xs text-muted-foreground hover:text-foreground"
            >
              View all
            </button>
          </div>
          <Input
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              if (error) setError(null);
            }}
            placeholder="Review doc, follow up on PR…"
            aria-label="Todo title"
            autoFocus
            className="h-8 text-xs"
          />
          <Input
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              if (error) setError(null);
            }}
            placeholder="Link (optional, https://…)"
            aria-label="Todo link"
            className="h-8 text-xs"
          />
          <div className="grid grid-cols-2 gap-2">
            <SelectField
              label="Priority"
              value={priority}
              options={PRIORITY_OPTIONS}
              onChange={(next) => setPriority(next)}
              className="h-8 text-xs"
            />
            <SelectField
              label="Due date"
              value={duePreset}
              options={DUE_OPTIONS}
              onChange={(next) => setDuePreset(next)}
              className="h-8 text-xs"
            />
          </div>
          {workstreamOptions.length > 1 ? (
            <SelectField
              label="Workstream"
              value={workstreamId}
              options={workstreamOptions}
              onChange={(next) => setWorkstreamId(next)}
              className="h-8 text-xs"
            />
          ) : null}
          {error ? (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          ) : null}
          <div className="flex items-center justify-end gap-1.5 pt-0.5">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2.5 text-xs"
              onClick={() => setOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              className="h-7 px-3 text-xs"
              disabled={saving || !title.trim()}
            >
              {saving ? "Adding…" : "Add"}
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}

export { parseDueInput };
