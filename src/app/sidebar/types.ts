import { type ReactNode } from "react";
import { type PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import { type WorkstreamNode } from "../../domain/groups.ts";
import { type RowLocation, type RowEntry } from "./rows.ts";
import { type DragHandle } from "./dnd.tsx";
import { type SnoozePrefs, type SnoozeWhen } from "../../domain/snooze.ts";

export type { ThreadRow } from "./rows.ts";

/** Types the sidebar thread list shares across its parts. */
export type ThreadNode = WorkstreamNode<PluginSidebarThread>;
export type RowRenderOptions = {
  placement: RowLocation;
  /** The drag handle, for a top-level row that drags its tree. */
  handle?: DragHandle;
  /** The width its rows reserve for the status slot (see `slotWidthOf`). */
  slotWidth?: number;
  /** Its group's name, for a row listed outside that group's header. */
  label?: string;
  /** Spring slot ref for animated child rows. */
  slotRef?: (element: HTMLElement | null) => void;
  /** True while a spring-animated child row is closing before unmount. */
  leaving?: boolean;
};
export type RenderRow = (
  entry: RowEntry,
  options: RowRenderOptions,
) => ReactNode;

/**
 * Threads to snooze together, from a thread row or a workstream row.
 * `subject` names them in the toast ("4 threads in Alpha").
 */
export type SnoozeRequest = {
  readonly threads: readonly PluginSidebarThread[];
  readonly subject?: string;
};
/** A workstream row's snooze button (see `WorkstreamGroup`). */
export type GroupSnooze = {
  /** Names the batch in the menu: "Snooze 3 threads". */
  label: string;
  /** What a click snoozes, before the wake time it names: "3 threads in Alpha". */
  subject: string;
  /** The presets the menu offers, and the default a click uses. */
  prefs: SnoozePrefs;
  /** The hover menu's choices. */
  menu: ReactNode;
  /** Snoozes the batch until a time, a wake event, or whichever is first. */
  snooze: (when: SnoozeWhen) => void;
  /** Opens the Custom… snooze dialog for the batch. */
  custom: () => void;
};
