/**
 * Edit dialog for a Workstreams todo. Keeps `open` separate from `todo` so
 * dialog contents stay stable while the modal animates closed, and renders
 * notes through `DraftTextarea` to honor BB's typing invariants.
 */
import { useState, type FormEvent } from "react";
import { useRpc } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { RpcContract } from "../../server/contract.ts";
import {
  parseDueInput,
  safeTodoUrl,
  type Todo,
  type TodoPriority,
} from "../../domain/todos.ts";
import type { Workstream } from "../../domain/workstreams.ts";
import { DraftTextarea } from "../DraftTextarea.tsx";
import { FormField, InlineError } from "../primitives/index.ts";
import { SelectField } from "../SelectField.tsx";
import { toDateInputValue } from "./actions.ts";

const PRIORITY_OPTIONS = [
  { value: "critical", label: "Critical (stays in Up Next)" },
  { value: "normal", label: "Normal" },
  { value: "low", label: "Low (backlog)" },
] as const;

export function TodoEditDialog({
  open,
  todo,
  workstreams,
  onClose,
}: {
  open: boolean;
  todo: Todo | null;
  workstreams: readonly Workstream[];
  onClose: () => void;
}) {
  const rpc = useRpc<RpcContract>();
  const initial = open && todo ? todo : null;
  const [title, setTitle] = useState(() => initial?.title ?? "");
  const [notes, setNotes] = useState(() => initial?.notes ?? "");
  const [url, setUrl] = useState(() => initial?.url ?? "");
  const [priority, setPriority] = useState<TodoPriority>(
    () => initial?.priority ?? "normal",
  );
  const [dueDate, setDueDate] = useState(() =>
    initial ? toDateInputValue(initial.dueAt) : "",
  );
  const [workstreamId, setWorkstreamId] = useState(
    () => initial?.workstreamId ?? "",
  );
  const [threadId, setThreadId] = useState(() => initial?.threadId ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [prevSync, setPrevSync] = useState({ open, todo });
  if (prevSync.open !== open || prevSync.todo !== todo) {
    setPrevSync({ open, todo });
    if (open && todo) {
      setTitle(todo.title);
      setNotes(todo.notes ?? "");
      setUrl(todo.url ?? "");
      setPriority(todo.priority);
      setDueDate(toDateInputValue(todo.dueAt));
      setWorkstreamId(todo.workstreamId ?? "");
      setThreadId(todo.threadId ?? "");
      setError(null);
    }
  }

  const workstreamOptions = [
    { value: "", label: "No workstream" },
    ...workstreams
      .filter((w) => !workstreams.some((child) => child.parentId === w.id))
      .map((w) => ({ value: w.id, label: w.name }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  ];

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!todo) return;
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError("Title cannot be empty.");
      return;
    }
    const trimmedUrl = url.trim();
    if (trimmedUrl && !safeTodoUrl(trimmedUrl)) {
      setError("Link must start with http:// or https://");
      return;
    }
    const initialDueDate = toDateInputValue(todo.dueAt);
    const trimmedDueDate = dueDate.trim();
    const dueDateChanged = trimmedDueDate !== initialDueDate;
    let dueAt: number | null | undefined = undefined;
    if (dueDateChanged) {
      if (trimmedDueDate) {
        dueAt = parseDueInput(trimmedDueDate);
        if (dueAt === null) {
          setError("Enter a valid due date (YYYY-MM-DD).");
          return;
        }
      } else {
        dueAt = null;
      }
    }
    setSaving(true);
    setError(null);
    try {
      await rpc.call("todo_update", {
        id: todo.id,
        title: trimmedTitle,
        notes: notes.trim() || null,
        url: trimmedUrl || null,
        priority,
        ...(dueAt !== undefined ? { dueAt } : {}),
        workstreamId: workstreamId || null,
        threadId: threadId.trim() || null,
      });
      toast("Saved todo");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? null : onClose())}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Edit todo</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="flex flex-col gap-3"
        >
          <FormField label="Title" htmlFor="ws-todo-edit-title">
            <Input
              id="ws-todo-edit-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Todo title"
              autoFocus
            />
          </FormField>
          <FormField label="Link" htmlFor="ws-todo-edit-url">
            <Input
              id="ws-todo-edit-url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://…"
            />
          </FormField>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Priority">
              <SelectField
                label="Priority"
                value={priority}
                options={PRIORITY_OPTIONS}
                onChange={(next) => setPriority(next)}
              />
            </FormField>
            <FormField label="Due date" htmlFor="ws-todo-edit-due">
              <Input
                id="ws-todo-edit-due"
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
              />
            </FormField>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Workstream">
              <SelectField
                label="Workstream"
                value={workstreamId}
                options={workstreamOptions}
                onChange={(next) => setWorkstreamId(next)}
              />
            </FormField>
            <FormField label="Linked thread ID" htmlFor="ws-todo-edit-thread">
              <Input
                id="ws-todo-edit-thread"
                value={threadId}
                onChange={(e) => setThreadId(e.target.value)}
                placeholder="thr_… (optional)"
              />
            </FormField>
          </div>
          <FormField label="Notes" htmlFor="ws-todo-edit-notes">
            <DraftTextarea
              id="ws-todo-edit-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Context, open questions, or next steps…"
              rows={3}
              className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            />
          </FormField>
          {error ? <InlineError>{error}</InlineError> : null}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving || !title.trim()}>
              {saving ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
