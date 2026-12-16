import { type ReactNode } from "react";
import * as ContextMenu from "@radix-ui/react-context-menu";
import {
  experimental_ThreadActionsContextMenu as ThreadActionsContextMenu,
  type PluginSidebarThread,
} from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import { usePortalScopeProps } from "@/lib/portal-scope";
import { cn } from "@/lib/utils";
import {
  MENU_ITEM_CLASS,
  MENU_ITEM_DISABLED_CLASS,
  MENU_ITEM_HIGHLIGHT_TEXT_CLASS,
  MENU_LABEL_CLASS,
  MENU_SEPARATOR_CLASS,
  menuSurfaceClass,
} from "../primitives/menu.ts";
import type { SnoozeWhen } from "../../domain/snooze.ts";
import { useSharedServerStateSelector } from "../serverState.ts";
import { useFoldPhase } from "./Fold.tsx";
import { SnoozeMenuItems, type MenuKit } from "../snooze/SnoozeMenuItems.tsx";

export type RowMenuHandlers = {
  /** Snoozes until a time, a wake event, or whichever comes first. */
  snooze: (thread: PluginSidebarThread, when: SnoozeWhen) => void;
  /** Opens the Custom… snooze dialog. */
  customSnooze: (thread: PluginSidebarThread) => void;
  wake: (thread: PluginSidebarThread) => void;
};

/**
 * A thread row's right-click menu (and touch long-press drawer on phones),
 * delegating to BB's host-owned `experimental_ThreadActionsContextMenu` so
 * sidebar rows offer the same BB, plugin, and Workstreams actions as the
 * thread header's menu. Unmounts the wrapper when an enclosing fold starts
 * leaving so an open menu closes with the row.
 */
export function RowMenu({
  thread,
  dragging,
  children,
}: {
  thread: PluginSidebarThread;
  dragging?: boolean;
  children: ReactNode;
}) {
  const leaving = useFoldPhase() === "leave";
  if (leaving) return <>{children}</>;
  return (
    <ThreadActionsContextMenu thread={thread} dragging={dragging}>
      {children}
    </ThreadActionsContextMenu>
  );
}

/**
 * A workstream header's right-click menu, which a touch screen opens with a
 * long press, as a thread row's `RowMenu`: the header's hover actions, in
 * their order (see `RowActions`), for when there is no pointer to reveal
 * them. Without any action to offer, the header is drawn without a menu.
 */
export function HeaderMenu({
  onOverview,
  focus,
  onNewWork,
  snooze,
  children,
}: {
  /** Opens the workstream's Overview. */
  onOverview?: () => void;
  /** Focus on the workstream, or stop. */
  focus?: { focused: boolean; toggle: () => void };
  onNewWork?: () => void;
  /** Snoozes every thread the header lists (see `groupRoots`). */
  snooze?: {
    /** Names the batch: "Snooze 3 threads". */
    label: string;
    snooze: (when: SnoozeWhen) => void;
    custom: () => void;
  };
  children: ReactNode;
}) {
  const portalScope = usePortalScopeProps();
  const snoozePrefs = useSharedServerStateSelector(
    (server) => server.snoozePrefs,
  );
  if (!onOverview && !focus && !onNewWork && !snooze) return children;
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          {...portalScope}
          aria-label="Workstream actions"
          className={menuSurfaceClass("48")}
        >
          {onOverview ? <Item onSelect={onOverview}>Overview</Item> : null}
          {focus ? (
            <Item onSelect={focus.toggle}>
              {focus.focused ? "Stop focusing" : "Focus"}
            </Item>
          ) : null}
          {onNewWork ? <Item onSelect={onNewWork}>New work</Item> : null}
          {snooze && (onOverview || focus || onNewWork) ? <Separator /> : null}
          {snooze ? (
            <ContextMenu.Sub>
              <SubTrigger>{snooze.label}</SubTrigger>
              <ContextMenu.Portal>
                <ContextMenu.SubContent
                  {...portalScope}
                  className={menuSurfaceClass("56")}
                >
                  <SnoozeMenuItems
                    kit={contextMenuKit}
                    now={Date.now()}
                    prefs={snoozePrefs}
                    onSnooze={snooze.snooze}
                    onCustom={snooze.custom}
                  />
                </ContextMenu.SubContent>
              </ContextMenu.Portal>
            </ContextMenu.Sub>
          ) : null}
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

const itemClass = cn(
  MENU_ITEM_CLASS,
  MENU_ITEM_HIGHLIGHT_TEXT_CLASS,
  MENU_ITEM_DISABLED_CLASS,
);

function Item({
  children,
  destructive = false,
  disabled = false,
  onSelect,
}: {
  children: ReactNode;
  destructive?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}) {
  return (
    <ContextMenu.Item
      disabled={disabled}
      onSelect={onSelect}
      className={cn(itemClass, destructive && "text-destructive")}
    >
      {children}
    </ContextMenu.Item>
  );
}

/** An item that opens a submenu, marked with a trailing chevron. */
function SubTrigger({
  children,
  disabled,
}: {
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <ContextMenu.SubTrigger
      disabled={disabled}
      className={cn(
        itemClass,
        "gap-2 data-[state=open]:bg-accent data-[state=open]:text-accent-foreground",
      )}
    >
      <span className="flex-1">{children}</span>
      <Icon
        name="ChevronRight"
        className="size-3.5 text-muted-foreground"
        aria-hidden="true"
      />
    </ContextMenu.SubTrigger>
  );
}

function Separator() {
  return <ContextMenu.Separator className={MENU_SEPARATOR_CLASS} />;
}

/** Snooze menu items inside this right-click menu (see `SnoozeMenuItems`). */
const contextMenuKit: MenuKit = {
  Item: ({ onSelect, children }) => <Item onSelect={onSelect}>{children}</Item>,
  Label: ({ children }) => (
    <ContextMenu.Label className={MENU_LABEL_CLASS}>
      {children}
    </ContextMenu.Label>
  ),
  Separator,
};
