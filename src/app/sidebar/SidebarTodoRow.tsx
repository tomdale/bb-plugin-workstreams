/**
 * A todo item rendered inside the sidebar's Up Next card alongside threads.
 * Matches `Row.tsx` geometry, workstream coloring, and hover actions so todos
 * feel native to BB and Workstreams while offering instant Check-off, Snooze,
 * Start-thread, and context-aware click behavior.
 */
import type { CSSProperties, MouseEvent } from "react";
import { useBbNavigate, useRpc } from "@get-bb/plugin-sdk/app";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import type { RpcContract } from "../../server/contract.ts";
import {
  safeTodoUrl,
  type Todo,
  type TodoUpNextPriority,
} from "../../domain/todos.ts";
import type { SnoozePrefs } from "../../domain/snooze.ts";
import { workstreamColorStyle } from "../../domain/workstreamColor.ts";
import { Hint } from "../Hint.tsx";
import {
  MENU_ITEM_CLASS,
  MENU_SEPARATOR_CLASS,
  menuSurfaceClass,
} from "../primitives/menu.ts";
import { MenuTrigger } from "../primitives/MenuTrigger.tsx";
import { SnoozeIcon } from "../snooze/icons.tsx";
import {
  CurrentSnoozeMenuItems,
  plainMenuKit,
} from "../snooze/SnoozeMenuItems.tsx";
import {
  HoverAction,
  HoverMenuButton,
  RowActions,
  RowPressButton,
} from "./HoverActions.tsx";
import type { RowWorkstream } from "./Row.tsx";
import { MentionText } from "./MentionText.tsx";
import { FULL_SLOT_PX } from "./statusSlot.ts";
import { SIDEBAR_GEOMETRY } from "./tokens.ts";
import {
  completeTodoWithUndo,
  deleteTodoWithToast,
  openTodoTarget,
  snoozeTodoWithToast,
  startThreadForTodo,
} from "../todos/actions.ts";

export function SidebarTodoRow({
  todo,
  priority,
  workstream,
  slotWidth,
  snoozePrefs,
  onNavigate,
  onCustomSnooze,
}: {
  todo: Todo;
  priority: TodoUpNextPriority;
  workstream?: RowWorkstream;
  slotWidth?: number;
  snoozePrefs: SnoozePrefs;
  onNavigate: () => void;
  onCustomSnooze?: (todo: Todo) => void;
}) {
  const rpc = useRpc<RpcContract>();
  const navigate = useBbNavigate();
  const hasUrl = Boolean(safeTodoUrl(todo.url));
  const isCriticalOrOverdue = todo.priority === "critical" || priority.overdue;
  const isDueSoon = priority.dueSoon;
  const effectiveSlot = slotWidth ?? FULL_SLOT_PX;
  const paddingLeft = SIDEBAR_GEOMETRY.row.rootInset;

  const handleOpen = (event: MouseEvent) => {
    event.preventDefault();
    openTodoTarget(todo, navigate, {
      split: event.metaKey || event.ctrlKey,
      onNavigate,
    });
  };

  const workstreamStyle = workstream
    ? (workstreamColorStyle(workstream.color) as CSSProperties)
    : undefined;

  return (
    <li className="list-none">
      <div
        className="group/row relative flex min-h-7 items-start gap-1.5 rounded-md py-1 pr-2 text-left text-[13px] leading-snug text-foreground hover:bg-sidebar-accent/60"
        style={{ paddingLeft }}
        data-ws-todo-row={todo.id}
      >
        <span
          className="mt-0.5 flex shrink-0 items-center justify-center"
          style={{ width: Math.max(effectiveSlot, FULL_SLOT_PX) }}
        >
          <Hint label="Mark done">
            <RowPressButton
              aria-label={`Mark "${todo.title}" done`}
              onClick={() => void completeTodoWithUndo(rpc, todo)}
              className={cn(
                "group/check flex size-3.5 cursor-pointer items-center justify-center rounded-full border transition-[background-color,border-color,color] duration-150",
                isCriticalOrOverdue
                  ? "border-(--ws-blocked) text-(--ws-blocked-text) hover:bg-(--ws-blocked-surface)"
                  : isDueSoon
                    ? "border-(--ws-needs-input) text-(--ws-needs-input-text) hover:bg-(--ws-needs-input-surface)"
                    : "border-muted-foreground/60 text-muted-foreground hover:border-foreground hover:text-foreground",
              )}
            >
              <Icon
                name="Check"
                className="size-2.5 opacity-0 transition-opacity duration-150 group-hover/check:opacity-100"
              />
            </RowPressButton>
          </Hint>
        </span>

        <button
          type="button"
          onClick={handleOpen}
          className="flex min-w-0 flex-1 cursor-pointer flex-col items-start text-left focus-visible:outline-none"
        >
          <span className="flex w-full min-w-0 items-center gap-1.5">
            <span className="min-w-0 truncate font-medium text-foreground">
              <MentionText text={todo.title} />
            </span>
            {hasUrl && !todo.threadId ? (
              <Icon
                name="ExternalLink"
                className="size-3 shrink-0 text-muted-foreground/70"
              />
            ) : null}
          </span>
          {priority.cue || workstream ? (
            <span className="flex w-full min-w-0 items-center gap-1.5 text-[11px] leading-tight text-muted-foreground">
              {priority.cue ? (
                <span
                  className={cn(
                    "shrink-0 font-medium",
                    isCriticalOrOverdue
                      ? "text-(--ws-blocked-text)"
                      : isDueSoon
                        ? "text-(--ws-needs-input-text)"
                        : "text-muted-foreground",
                  )}
                >
                  {priority.cue}
                </span>
              ) : null}
              {workstream ? (
                <span
                  style={workstreamStyle}
                  className="ws-workstream-name min-w-0 truncate opacity-85"
                >
                  {workstream.name}
                </span>
              ) : null}
            </span>
          ) : null}
        </button>

        <RowActions className="mt-0.5">
          <HoverAction
            label={todo.threadId ? "Open thread" : "Start thread"}
            hint={todo.threadId ? "Open linked thread" : "Start thread"}
            compact
            onClick={() => {
              if (todo.threadId) {
                navigate.toThread(todo.threadId);
                onNavigate();
              } else {
                startThreadForTodo(todo, navigate, {
                  workstreamName: workstream?.name,
                  onNavigate,
                });
              }
            }}
          >
            <Icon name="ArrowRight" className="size-3.5" />
          </HoverAction>
          <HoverMenuButton
            label={`Snooze "${todo.title}"`}
            compact
            onClick={() => {
              const fallbackUntil = Date.now() + 2 * 60 * 60 * 1000;
              void snoozeTodoWithToast(rpc, todo, fallbackUntil);
            }}
            menu={
              <CurrentSnoozeMenuItems
                prefs={snoozePrefs}
                kit={plainMenuKit}
                onSnooze={(when) => {
                  const until = when.until ?? Date.now() + 24 * 60 * 60 * 1000;
                  void snoozeTodoWithToast(rpc, todo, until);
                }}
                onCustom={() => onCustomSnooze?.(todo)}
              />
            }
          >
            <SnoozeIcon className="size-3.5" />
          </HoverMenuButton>
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <MenuTrigger
                label={`More actions for "${todo.title}"`}
                size="xs"
                stopPointerDown
                onMouseDown={(event) => event.stopPropagation()}
                onTouchStart={(event) => event.stopPropagation()}
                onClick={(event) => event.stopPropagation()}
                className="ws-row-hover-action size-5 max-w-0 overflow-hidden opacity-0 hover:bg-sidebar-accent group-hover/row:max-w-6 group-hover/row:opacity-100 data-[state=open]:max-w-6 data-[state=open]:bg-sidebar-accent data-[state=open]:opacity-100 pointer-coarse:hidden"
              />
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="end"
                sideOffset={4}
                className={menuSurfaceClass("48")}
              >
                <DropdownMenu.Item
                  className={MENU_ITEM_CLASS}
                  onSelect={() => {
                    navigate.toPluginPanel("home", {
                      subPath: `todos/${todo.id}`,
                    });
                    onNavigate();
                  }}
                >
                  Open in Todos
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  className={MENU_ITEM_CLASS}
                  onSelect={() =>
                    void rpc.call("todo_update", {
                      id: todo.id,
                      priority:
                        todo.priority === "critical" ? "normal" : "critical",
                    })
                  }
                >
                  {todo.priority === "critical"
                    ? "Set priority to Normal"
                    : "Mark critical"}
                </DropdownMenu.Item>
                <DropdownMenu.Separator className={MENU_SEPARATOR_CLASS} />
                <DropdownMenu.Item
                  className={cn(MENU_ITEM_CLASS, "text-destructive")}
                  onSelect={() => void deleteTodoWithToast(rpc, todo)}
                >
                  Delete
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </RowActions>
      </div>
    </li>
  );
}
