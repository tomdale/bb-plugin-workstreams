/**
 * The Snooze settings section: the presets every snooze menu lists, in
 * order, which one a click on a snooze button uses, and which wake events
 * end a snooze early. Presets are added, edited, made the default, deleted,
 * and dragged into order here; there are between one and
 * `MAX_SNOOZE_PRESETS` of them.
 */
import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import {
  DndContext,
  MouseSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { RadioGroup } from "@/components/ui/radio-group";
import { cn } from "@/lib/utils";
import {
  MAX_SNOOZE_PRESETS,
  newPresetId,
  presetLabel,
  ruleLabel,
  type SnoozePreset,
  type SnoozePrefsPatch,
  type SnoozeRule,
} from "../../domain/snooze.ts";
import {
  DEFAULT_WAKE_EVENTS,
  WAKE_EVENTS,
  WAKE_EVENT_GROUPS,
  type WakeEvent,
} from "../../domain/wake.ts";
import { Hint } from "../Hint.tsx";
import {
  FieldDisclosure,
  FieldGroup,
  FieldList,
  FieldRow,
  InlineError,
  NeutralRadioGroupItem,
  Switch,
} from "../primitives/index.ts";
import { useSharedServerState } from "../serverState.ts";
import { GripIcon, TrashIcon } from "./icons.tsx";
import { PresetDialog } from "./PresetDialog.tsx";

/** A control to focus once the list redraws: a row's handle or Delete. */
type Refocus = { readonly id: string; readonly control: "handle" | "delete" };

export function SnoozeSettings({
  wakeOpen,
  defaultWakeOpen = false,
  onWakeOpenChange,
  includeWakeEvents = true,
}: {
  wakeOpen?: boolean;
  defaultWakeOpen?: boolean;
  onWakeOpenChange?: (open: boolean) => void;
  includeWakeEvents?: boolean;
} = {}) {
  const { server, saveSnoozePrefs, refresh } = useSharedServerState();
  const [error, setError] = useState<string | null>(null);
  // `preset` outlives `open`, so a closing edit dialog keeps its title.
  const [dialog, setDialog] = useState<{
    open: boolean;
    preset?: SnoozePreset;
  }>({ open: false });
  const [announcement, setAnnouncement] = useState("");
  const refocusRef = useRef<Refocus | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const instructionsId = useId();
  const { presets, default: defaultId, events } = server.snoozePrefs;
  const full = presets.length >= MAX_SNOOZE_PRESETS;

  const change = (patch: SnoozePrefsPatch) => {
    setError(null);
    saveSnoozePrefs(patch).catch((cause: unknown) =>
      setError(
        cause instanceof Error ? cause.message : "Couldn't save the change.",
      ),
    );
  };
  const move = (from: number, to: number) => {
    if (from < 0 || to < 0 || to >= presets.length || from === to) return;
    change({ presets: arrayMove([...presets], from, to) });
    setAnnouncement(
      `${presetLabel(presets[from]!)} moved to position ${to + 1} of ${presets.length}.`,
    );
  };
  const remove = (preset: SnoozePreset) => {
    if (presets.length <= 1) return;
    const index = presets.findIndex((p) => p.id === preset.id);
    const rest = presets.filter((p) => p.id !== preset.id);
    change(
      preset.id === defaultId
        ? { presets: rest, default: rest[0]!.id }
        : { presets: rest },
    );
    // The focused Delete leaves with its row; the next row's takes focus.
    const next = rest[Math.min(index, rest.length - 1)]!;
    refocusRef.current = { id: next.id, control: "delete" };
    setAnnouncement(`Deleted ${presetLabel(preset)}.`);
  };
  const save = (
    preset: SnoozePreset | undefined,
    edit: { label: string; rule: SnoozeRule; wakeOnEvents: boolean },
  ) =>
    change({
      presets: preset
        ? presets.map((p) => (p.id === preset.id ? { ...p, ...edit } : p))
        : [...presets, { id: newPresetId(presets), ...edit }],
    });

  // Moving a row can drop the focus on its handle, and deleting one takes
  // its focused Delete away; put focus back once the list has redrawn.
  useEffect(() => {
    const refocus = refocusRef.current;
    if (!refocus) return;
    refocusRef.current = null;
    const controls = list.current?.querySelectorAll<HTMLElement>(
      `[data-preset-${refocus.control}]`,
    );
    [...(controls ?? [])]
      .find((control) => control.dataset.presetId === refocus.id)
      ?.focus();
  }, [presets]);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 250, tolerance: 6 },
    }),
  );
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    move(
      presets.findIndex((p) => p.id === active.id),
      presets.findIndex((p) => p.id === over.id),
    );
  };
  const nameOf = (id: string | number) => {
    const preset = presets.find((p) => p.id === id);
    return preset ? presetLabel(preset) : "Preset";
  };
  const placeOf = (id: string | number) =>
    `position ${presets.findIndex((p) => p.id === id) + 1} of ${presets.length}`;
  // Drags announce presets by name; dnd-kit's own messages read their ids.
  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${nameOf(active.id)}.`,
    onDragOver: ({ active, over }) =>
      over ? `${nameOf(active.id)} is over ${placeOf(over.id)}.` : undefined,
    onDragEnd: ({ active, over }) =>
      over
        ? `${nameOf(active.id)} dropped at ${placeOf(over.id)}.`
        : `${nameOf(active.id)} dropped.`,
    onDragCancel: ({ active }) => `Moving ${nameOf(active.id)} was cancelled.`,
  };

  // Every change saves the whole list, so editing waits for the real one;
  // the defaults shown before it loads would replace the user's presets.
  if (!server.loaded)
    return (
      <FieldList>
        <FieldRow
          label="Presets"
          description={server.ready ? "Couldn't load presets." : "Loading…"}
          control={
            server.ready ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void refresh()}
              >
                Try again
              </Button>
            ) : undefined
          }
        />
      </FieldList>
    );

  const totalEvents = WAKE_EVENTS.length;
  const enabledCount = WAKE_EVENTS.filter((event) => events[event.id]).length;
  const wakeSummary =
    enabledCount === totalEvents
      ? `All ${totalEvents} enabled (for event-enabled presets)`
      : `${enabledCount} of ${totalEvents} enabled (for event-enabled presets)`;

  return (
    <div className="space-y-4">
      <FieldGroup title="Presets">
        <FieldList>
          <div>
            <p id={instructionsId} className="sr-only">
              Drag to reorder, or press the up and down arrow keys.
            </p>
            <RadioGroup
              aria-label="Default snooze preset"
              value={defaultId}
              onValueChange={(nextDefault) => change({ default: nextDefault })}
              className="grid-cols-1 gap-0"
            >
              <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragEnd={onDragEnd}
                accessibility={{ announcements }}
              >
                <SortableContext
                  items={presets.map((p) => p.id)}
                  strategy={verticalListSortingStrategy}
                >
                  <ul
                    ref={list}
                    aria-label="Snooze presets"
                    className="min-w-0 space-y-0.5"
                  >
                    {presets.map((preset, index) => (
                      <PresetRow
                        key={preset.id}
                        preset={preset}
                        isDefault={preset.id === defaultId}
                        instructionsId={instructionsId}
                        canDelete={presets.length > 1}
                        onMove={(step) => {
                          refocusRef.current = {
                            id: preset.id,
                            control: "handle",
                          };
                          move(index, index + step);
                        }}
                        onEdit={() => setDialog({ open: true, preset })}
                        onDelete={() => remove(preset)}
                      />
                    ))}
                  </ul>
                </SortableContext>
              </DndContext>
            </RadioGroup>
            <div className="mt-2.5 flex items-center gap-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={full}
                onClick={() => setDialog({ open: true })}
              >
                <Icon name="Plus" />
                Add preset
              </Button>
              {full ? (
                <span className="text-xs text-muted-foreground">
                  Up to {MAX_SNOOZE_PRESETS} presets
                </span>
              ) : null}
            </div>
            <p aria-live="polite" className="sr-only">
              {announcement}
            </p>
          </div>
          {error ? (
            <InlineError size="sm" className="py-2">
              {error}
            </InlineError>
          ) : null}
          <PresetDialog
            open={dialog.open}
            preset={dialog.preset}
            onClose={() =>
              setDialog((current) => ({ ...current, open: false }))
            }
            onSave={(edit) => save(dialog.preset, edit)}
          />
        </FieldList>
      </FieldGroup>
      {includeWakeEvents ? (
        <FieldDisclosure
          variant="header"
          title="Wake events"
          summary={wakeSummary}
          open={wakeOpen}
          defaultOpen={defaultWakeOpen}
          onOpenChange={onWakeOpenChange}
        >
          <WakeEventsCard
            events={events}
            onChange={(event, on) => change({ events: { [event]: on } })}
            onResetAll={() => change({ events: { ...DEFAULT_WAKE_EVENTS } })}
          />
        </FieldDisclosure>
      ) : null}
    </div>
  );
}

export function WakeEventsSettings({
  filterQuery = "",
}: {
  filterQuery?: string;
}) {
  const { server, saveSnoozePrefs } = useSharedServerState();
  const [error, setError] = useState<string | null>(null);
  if (!server.loaded) {
    return (
      <p className="text-xs text-muted-foreground">
        {server.ready ? "Couldn't load wake events." : "Loading wake events…"}
      </p>
    );
  }
  const save = (events: Partial<Record<WakeEvent, boolean>>) => {
    setError(null);
    void saveSnoozePrefs({ events }).catch((cause: unknown) =>
      setError(
        cause instanceof Error ? cause.message : "Couldn't save the change.",
      ),
    );
  };
  return (
    <div className="space-y-2">
      <WakeEventsCard
        events={server.snoozePrefs.events}
        filterQuery={filterQuery}
        onChange={(event, on) => save({ [event]: on })}
        onResetAll={() => save({ ...DEFAULT_WAKE_EVENTS })}
      />
      {error ? <InlineError size="sm">{error}</InlineError> : null}
    </div>
  );
}

/**
 * Wake event switches in one compact card, optionally narrowed to one group
 * (used by GitHub settings for PR wake events) or a search query.
 */
export function WakeEventsCard({
  events,
  onChange,
  onResetAll,
  onlyGroup,
  filterQuery = "",
}: {
  events: Readonly<Record<WakeEvent, boolean>>;
  onChange: (event: WakeEvent, on: boolean) => void;
  onResetAll?: () => void;
  onlyGroup?: (typeof WAKE_EVENT_GROUPS)[number]["id"];
  filterQuery?: string;
}) {
  const baseGroups = onlyGroup
    ? WAKE_EVENT_GROUPS.filter((group) => group.id === onlyGroup)
    : WAKE_EVENT_GROUPS;
  const query = filterQuery.trim().toLowerCase();
  const filteredGroups = query
    ? baseGroups
        .map((group) => {
          const groupMatches =
            group.label.toLowerCase().includes(query) ||
            ((query === "pr" || query === "github") && group.id === "pr");
          const matchingEvents = WAKE_EVENTS.filter(
            (event) =>
              event.group === group.id &&
              (groupMatches || event.label.toLowerCase().includes(query)),
          );
          return { group, events: matchingEvents };
        })
        .filter((entry) => entry.events.length > 0)
    : baseGroups.map((group) => ({
        group,
        events: WAKE_EVENTS.filter((event) => event.group === group.id),
      }));
  const shownGroups = filteredGroups.length
    ? filteredGroups
    : baseGroups.map((group) => ({
        group,
        events: WAKE_EVENTS.filter((event) => event.group === group.id),
      }));
  const anyOff = WAKE_EVENTS.some((event) => !events[event.id]);

  return (
    <FieldList compact>
      {!onlyGroup ? (
        <p className="pb-1 text-xs leading-relaxed text-muted-foreground">
          Applies to On update snoozes and timed presets with wake early on
          events enabled.
        </p>
      ) : null}
      {shownGroups.map(({ group, events: groupEvents }, index) => (
        <div
          key={group.id}
          className={cn(index > 0 && "border-t border-border/60 pt-2")}
        >
          {!onlyGroup ? (
            <p className="mb-1 text-xs font-medium text-muted-foreground">
              {group.label}
            </p>
          ) : null}
          {groupEvents.map((event) => (
            <FieldRow
              density="compact"
              key={event.id}
              label={event.label}
              control={
                <Switch
                  size="sm"
                  label={`${group.label}: ${event.label}`}
                  checked={events[event.id]}
                  onChange={(on) => onChange(event.id, on)}
                />
              }
            />
          ))}
        </div>
      ))}
      {!onlyGroup && !query && anyOff && onResetAll ? (
        <div className="flex justify-end pt-1">
          <Button type="button" variant="ghost" size="sm" onClick={onResetAll}>
            Enable all wake events
          </Button>
        </div>
      ) : null}
    </FieldList>
  );
}

/**
 * Pull-request snooze wake switches bound directly to the shared Snooze store,
 * shown inside the GitHub settings section alongside PR tracking & badges.
 */
export function PullRequestWakeEvents() {
  const { server, saveSnoozePrefs } = useSharedServerState();
  const [error, setError] = useState<string | null>(null);
  if (!server.loaded) {
    return (
      <FieldList compact>
        <p className="py-1 text-xs text-muted-foreground">
          {server.ready ? "Couldn't load wake events." : "Loading…"}
        </p>
      </FieldList>
    );
  }
  return (
    <div className="space-y-2">
      <WakeEventsCard
        events={server.snoozePrefs.events}
        onlyGroup="pr"
        onChange={(event, on) => {
          setError(null);
          saveSnoozePrefs({ events: { [event]: on } }).catch((cause: unknown) =>
            setError(
              cause instanceof Error
                ? cause.message
                : "Couldn't save the change.",
            ),
          );
        }}
      />
      {error ? <InlineError size="sm">{error}</InlineError> : null}
    </div>
  );
}

const iconButtonClass =
  "flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted-foreground";

/**
 * One preset: a drag handle, its label (and, when the label is the user's
 * own, what it does), the default radio, and Edit and Delete. The last preset
 * can't be deleted.
 */
function PresetRow({
  preset,
  isDefault,
  instructionsId,
  canDelete,
  onMove,
  onEdit,
  onDelete,
}: {
  preset: SnoozePreset;
  isDefault: boolean;
  instructionsId: string;
  canDelete: boolean;
  /** Moves the row one place up (-1) or down (1). */
  onMove: (step: -1 | 1) => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const {
    setNodeRef,
    setActivatorNodeRef,
    listeners,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: preset.id });
  const label = presetLabel(preset);
  const radioId = useId();
  const style: CSSProperties = {
    transform: CSS.Translate.toString(transform && { ...transform, x: 0 }),
    transition,
    ...(isDragging && {
      position: "relative",
      zIndex: 10,
      boxShadow: "0 4px 12px rgb(0 0 0 / 0.2)",
    }),
  };
  return (
    <li
      ref={setNodeRef}
      style={style}
      data-testid={`snooze-preset-${preset.id}`}
      className={cn(
        "flex items-center gap-2 rounded-md bg-card py-1 pr-1",
        isDragging && "bg-accent",
      )}
    >
      <button
        ref={setActivatorNodeRef}
        {...listeners}
        type="button"
        aria-label={`Move ${label}`}
        aria-describedby={instructionsId}
        data-preset-handle=""
        data-preset-id={preset.id}
        onKeyDown={(event) => {
          if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
          event.preventDefault();
          onMove(event.key === "ArrowUp" ? -1 : 1);
        }}
        className="flex h-7 w-5 shrink-0 cursor-grab touch-none items-center justify-center rounded text-muted-foreground/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring active:cursor-grabbing"
      >
        <GripIcon className="size-4" />
      </button>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm text-foreground">{label}</p>
        {preset.label ? (
          <p className="truncate text-xs text-muted-foreground">
            {ruleLabel(preset.rule)}
          </p>
        ) : null}
      </div>
      <div className="ml-2 flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
        <NeutralRadioGroupItem
          id={radioId}
          value={preset.id}
          aria-label={`Default: ${label}`}
        />
        {isDefault ? (
          <label htmlFor={radioId} className="cursor-pointer">
            Default
          </label>
        ) : null}
      </div>
      <Hint label={`Edit ${label}`}>
        <button
          type="button"
          aria-label={`Edit ${label}`}
          onClick={onEdit}
          className={iconButtonClass}
        >
          <Icon name="Edit" className="size-3.5" />
        </button>
      </Hint>
      <Hint
        label={canDelete ? `Delete ${label}` : "Can't delete the last preset"}
      >
        <button
          type="button"
          aria-label={`Delete ${label}`}
          aria-disabled={!canDelete}
          data-preset-delete=""
          data-preset-id={preset.id}
          onClick={() => {
            if (canDelete) onDelete();
          }}
          className={iconButtonClass}
        >
          <TrashIcon className="size-3.5" />
        </button>
      </Hint>
    </li>
  );
}
