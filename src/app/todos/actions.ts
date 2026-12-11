/**
 * Shared client actions for Workstreams todos across the sidebar Up Next card,
 * phone Home, Queue, and the Todos tab.
 */
import type { useBbNavigate, useRpc } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import type { RpcContract } from "../../server/contract.ts";
import {
  composeTodoPrompt,
  safeTodoUrl,
  type Todo,
} from "../../domain/todos.ts";
import { describeWake } from "../../domain/snooze.ts";
import { setComposerPreset } from "../composer/preset.ts";

type Rpc = ReturnType<typeof useRpc<RpcContract>>;
type Navigate = ReturnType<typeof useBbNavigate>;

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/**
 * Context-aware click handler for a todo row:
 * 1. If linked to a BB thread, opens that thread.
 * 2. Else if it has a valid http(s) URL (such as a Notion doc or PR), opens it.
 * 3. Else opens the todo in the Workstreams Todos tab.
 */
export function openTodoTarget(
  todo: Todo,
  navigate: Navigate,
  options?: { readonly split?: boolean; readonly onNavigate?: () => void },
): void {
  if (todo.threadId) {
    navigate.toThread(todo.threadId, { split: options?.split });
    options?.onNavigate?.();
    return;
  }
  const url = safeTodoUrl(todo.url);
  if (url) {
    navigate.openUrl(url);
    return;
  }
  navigate.toPluginPanel("home", { subPath: `todos/${todo.id}` });
  options?.onNavigate?.();
}

/**
 * Opens BB's New Thread composer pre-filled with the todo's title, link, and
 * notes, and seeds the todo's workstream when it has one.
 */
export function startThreadForTodo(
  todo: Todo,
  navigate: Navigate,
  options?: {
    readonly workstreamName?: string | null;
    readonly onNavigate?: () => void;
  },
): void {
  if (todo.workstreamId && options?.workstreamName) {
    setComposerPreset(
      { workstreamId: todo.workstreamId },
      options.workstreamName,
    );
  }
  navigate.toCompose({
    initialPrompt: composeTodoPrompt(todo),
    experimental_replacePrompt: true,
    focusPrompt: true,
  });
  options?.onNavigate?.();
}

export async function completeTodoWithUndo(
  rpc: Rpc,
  todo: Todo,
): Promise<boolean> {
  try {
    await rpc.call("todo_complete", { id: todo.id });
    toast(`Completed "${todo.title}"`, {
      action: {
        label: "Undo",
        onClick: () => {
          void rpc.call("todo_reopen", { id: todo.id }).catch((err) => {
            toast.error(`Couldn't reopen todo: ${errorMessage(err)}`);
          });
        },
      },
    });
    return true;
  } catch (error) {
    toast.error(`Couldn't complete todo: ${errorMessage(error)}`);
    return false;
  }
}

export async function reopenTodoWithToast(
  rpc: Rpc,
  todo: Todo,
): Promise<boolean> {
  try {
    await rpc.call("todo_reopen", { id: todo.id });
    toast(`Reopened "${todo.title}"`);
    return true;
  } catch (error) {
    toast.error(`Couldn't reopen todo: ${errorMessage(error)}`);
    return false;
  }
}

export async function snoozeTodoWithToast(
  rpc: Rpc,
  todo: Todo,
  until: number | null,
): Promise<boolean> {
  try {
    await rpc.call("todo_snooze", { id: todo.id, until });
    if (until === null) {
      toast(`Woke "${todo.title}"`);
    } else {
      toast(`Snoozed "${todo.title}" ${describeWake(until, Date.now())}`, {
        action: {
          label: "Undo",
          onClick: () => {
            void rpc
              .call("todo_snooze", { id: todo.id, until: todo.snoozedUntil })
              .catch(() => {});
          },
        },
      });
    }
    return true;
  } catch (error) {
    toast.error(`Couldn't snooze todo: ${errorMessage(error)}`);
    return false;
  }
}

export async function deleteTodoWithToast(
  rpc: Rpc,
  todo: Todo,
): Promise<boolean> {
  try {
    await rpc.call("todo_delete", { id: todo.id });
    toast(`Deleted "${todo.title}"`);
    return true;
  } catch (error) {
    toast.error(`Couldn't delete todo: ${errorMessage(error)}`);
    return false;
  }
}

/** Local end-of-day (5 PM) epoch ms for a relative day offset (`0` = today). */
export function dueDaysFromNow(days: number, now = Date.now()): number {
  const date = new Date(now);
  date.setDate(date.getDate() + days);
  date.setHours(17, 0, 0, 0);
  if (days === 0 && date.getTime() <= now) {
    date.setTime(now + 2 * 60 * 60 * 1000);
  }
  return date.getTime();
}

/** Formats an epoch ms timestamp as `YYYY-MM-DD` for date inputs. */
export function toDateInputValue(at: number | null): string {
  if (at === null) return "";
  const d = new Date(at);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
