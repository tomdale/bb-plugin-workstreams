import { useState, type FormEvent, type ReactNode } from "react";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "../../components/ui/dialog";
import { CompactViewportOverrideProvider } from "../../components/ui/hooks/use-compact-viewport";
import { Icon } from "../../components/ui/icon";
import { Input } from "../../components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../components/ui/popover";
import { Hint } from "../../src/app/Hint";
import {
  HoverAction,
  HoverMenuButton,
  RowActions,
} from "../../src/app/sidebar/HoverActions";
import { plainMenuKit } from "../../src/app/snooze/SnoozeMenuItems";
import {
  GalleryActivity,
  Section,
  Segmented,
  Stage,
  Variant,
  Variants,
} from "../ExampleFrame";
import type { GalleryExample } from "../examples";

type Presentation = "viewport" | "floating" | "drawer";
const {
  Item: MenuItem,
  Label: MenuLabel,
  Separator: MenuSeparator,
} = plainMenuKit;

function ActionRow({
  compact,
  revealed = false,
  record,
}: {
  compact: boolean;
  /** Shows the actions as hover does, so the state is visible at rest. */
  revealed?: boolean;
  record: (message: string) => void;
}) {
  const name = "Check the release notes";
  const copy = () => record(`Copy requested: ${name}`);
  return (
    <section
      aria-label="Sidebar action composition"
      className="min-w-0 rounded-md border border-border bg-sidebar p-2"
    >
      <div className="group/row flex min-w-0 items-center gap-1.5 rounded-md px-1 py-1 hover:bg-sidebar-accent">
        <button
          type="button"
          onClick={() => record(`Opened: ${name}`)}
          className="min-w-0 flex-1 truncate rounded-sm text-left text-[13px] outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          {name}
        </button>
        <span
          className={`ws-row-aside ws-row-details pointer-events-none shrink-0 text-[11px] tabular-nums text-muted-foreground ${revealed ? "hidden" : ""} group-hover/row:hidden`}
        >
          2m
        </span>
        <RowActions>
          <HoverAction
            compact={compact}
            revealed={revealed}
            label="Archive thread"
            hint="Archive"
            onClick={() => record("Archive requested")}
          >
            <Icon name="Archive" className="size-3.5" />
          </HoverAction>
          <HoverMenuButton
            compact={compact}
            revealed={revealed}
            label="Copy thread"
            onClick={copy}
            menu={
              <>
                <MenuLabel>Thread actions</MenuLabel>
                <MenuItem onSelect={copy}>Copy name</MenuItem>
                <MenuItem onSelect={() => record("Copy link requested")}>
                  Copy link
                </MenuItem>
                <MenuSeparator />
                <MenuItem
                  onSelect={() => record("Archive requested from menu")}
                >
                  Archive
                </MenuItem>
              </>
            }
          >
            <Icon name="Copy" className="size-3.5" />
          </HoverMenuButton>
        </RowActions>
      </div>
    </section>
  );
}

/**
 * The rename dialog's body. It is shared by the live dialog and by the
 * static specimens, which show the open, rejected, and saving states without
 * a click.
 */
function RenameForm({
  heading,
  value,
  busy,
  error,
  autoFocus = false,
  onChange,
  onSubmit,
  onCancel,
}: {
  heading: ReactNode;
  value: string;
  busy: boolean;
  error: string | null;
  autoFocus?: boolean;
  onChange: (value: string) => void;
  onSubmit: (event: FormEvent) => void;
  onCancel: () => void;
}) {
  return (
    <form onSubmit={onSubmit} className="min-w-0 space-y-3">
      <DialogHeader>{heading}</DialogHeader>
      <label className="block space-y-1 text-xs">
        <span>Thread name</span>
        <Input
          autoFocus={autoFocus}
          value={value}
          disabled={busy}
          onChange={(event) => onChange(event.currentTarget.value)}
        />
      </label>
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
      {busy ? (
        <div className="space-y-2">
          <p role="status" className="text-xs text-muted-foreground">
            Saving thread name…
          </p>
        </div>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={busy || !value.trim()}>
          Save
        </Button>
      </DialogFooter>
    </form>
  );
}

/** A dialog's frame at rest in the page, since the real one is portaled. */
function StaticDialog({
  error = null,
  busy = false,
}: {
  error?: string | null;
  busy?: boolean;
}) {
  return (
    <div className="max-w-sm rounded-lg border bg-background p-6 shadow-lg">
      <RenameForm
        heading={<h2 className="text-lg font-semibold">Rename thread</h2>}
        value="Check the release notes"
        busy={busy}
        error={error}
        onChange={() => {}}
        onSubmit={(event) => event.preventDefault()}
        onCancel={() => {}}
      />
    </div>
  );
}

type DialogState = "ready" | "saving" | "error";

const dialogStates = [
  { value: "ready", label: "Ready" },
  { value: "saving", label: "Saving" },
  { value: "error", label: "Save rejected" },
] as const satisfies readonly { value: DialogState; label: string }[];

function OverlayButtons({
  dialogState,
  record,
}: {
  dialogState: DialogState;
  record: (message: string) => void;
}) {
  const [name, setName] = useState("Check the release notes");
  const [value, setValue] = useState(name);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const finishSave = () => {
    setName(value.trim());
    setDialogOpen(false);
    record(`Name saved: ${value.trim()}`);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (dialogState === "saving") return;
    if (dialogState === "error") {
      record("Rename rejected");
      return;
    }
    if (value.trim()) finishSave();
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Hint label="Read the release notes" side="bottom">
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => record("Release notes opened")}
        >
          Release notes
        </Button>
      </Hint>
      <Popover
        open={popoverOpen}
        onOpenChange={(next) => {
          setPopoverOpen(next);
          record(`Options ${next ? "opened" : "closed"}`);
        }}
      >
        <PopoverTrigger asChild>
          <Button type="button" size="sm" variant="outline">
            Open options
          </Button>
        </PopoverTrigger>
        <PopoverContent
          mobileTitle="Options"
          className="w-64 max-w-[calc(100vw-1rem)] space-y-3 p-3"
        >
          <p className="text-sm font-medium">Options</p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              record("Release notes selected");
              setPopoverOpen(false);
            }}
          >
            Review release notes
          </Button>
        </PopoverContent>
      </Popover>
      <Dialog
        open={dialogOpen}
        onOpenChange={(next) => {
          if (next) {
            setValue(name);
          }
          setDialogOpen(next);
          record(`Rename ${next ? "opened" : "closed"}`);
        }}
      >
        <DialogTrigger asChild>
          <Button type="button" size="sm" variant="outline">
            Rename thread…
          </Button>
        </DialogTrigger>
        <DialogContent className="max-w-sm" aria-describedby={undefined}>
          <RenameForm
            heading={<DialogTitle>Rename thread</DialogTitle>}
            value={value}
            busy={dialogState === "saving"}
            error={
              dialogState === "error"
                ? "Couldn’t save the name. Try again."
                : null
            }
            autoFocus
            onChange={setValue}
            onSubmit={submit}
            onCancel={() => {
              setDialogOpen(false);
              record("Rename cancelled");
            }}
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}

const presentations = [
  { value: "viewport", label: "Follow viewport" },
  { value: "floating", label: "Desktop overlays" },
  { value: "drawer", label: "Compact drawers" },
] as const satisfies readonly { value: Presentation; label: string }[];

const overlaysSource = `import { Icon } from "../components/ui/icon";
import { HoverAction, HoverMenuButton, RowActions } from "../src/app/sidebar/HoverActions";
import { plainMenuKit } from "../src/app/snooze/SnoozeMenuItems";

const { Item: MenuItem } = plainMenuKit;

<div className="group/row flex min-w-0 items-center gap-1.5">
  <button type="button" className="min-w-0 flex-1 truncate">Check the release notes</button>
  <RowActions>
    <HoverAction label="Archive thread" onClick={recordArchive}>
      <Icon name="Archive" className="size-3.5" />
    </HoverAction>
    <HoverMenuButton label="Copy thread" onClick={recordCopy}
      menu={<MenuItem onSelect={recordCopy}>Copy name</MenuItem>}>
      <Icon name="Copy" className="size-3.5" />
    </HoverMenuButton>
  </RowActions>
</div>`;

function useLog() {
  const [log, setLog] = useState<string[]>([]);
  const record = (message: string) =>
    setLog((items) => [message, ...items].slice(0, 6));
  return [log, record] as const;
}

function OverlaysExample() {
  const [presentation, setPresentation] = useState<Presentation>("viewport");
  const [dialogState, setDialogState] = useState<DialogState>("ready");
  const [overlayLog, recordOverlay] = useLog();
  const [rowLog, recordRow] = useLog();
  const label = presentations.find(
    (option) => option.value === presentation,
  )!.label;
  return (
    <>
      <div className="gallery-section">
        <Stage
          size="lg"
          align="center"
          label="Hint, popover, and dialog"
          sources={[
            "src/app/Hint.tsx",
            "components/ui/dialog.tsx",
            "components/ui/popover.tsx",
          ]}
          source={overlaysSource}
          controls={
            <>
              <Segmented
                showLabel
                label="Presentation"
                value={presentation}
                onChange={setPresentation}
                options={presentations}
              />
              <Segmented
                showLabel
                label="Dialog state"
                value={dialogState}
                onChange={setDialogState}
                options={dialogStates}
              />
            </>
          }
        >
          <Variant label={label} hideLabel>
            {presentation === "viewport" ? (
              <OverlayButtons
                dialogState={dialogState}
                record={recordOverlay}
              />
            ) : (
              <CompactViewportOverrideProvider
                isCompactViewport={presentation === "drawer"}
              >
                <OverlayButtons
                  key={presentation}
                  dialogState={dialogState}
                  record={recordOverlay}
                />
              </CompactViewportOverrideProvider>
            )}
          </Variant>
        </Stage>
        <GalleryActivity entries={overlayLog} />
      </div>

      <Section
        title="Row actions"
        description="Hover or focus swaps a row's age for its actions. Workstream headers use the compact size."
      >
        <Stage
          flush
          sources={[
            "src/app/sidebar/HoverActions.tsx",
            "src/app/snooze/SnoozeMenuItems.tsx",
          ]}
        >
          <Variants minWidth="14rem">
            <Variant label="At rest">
              <ActionRow compact={false} record={recordRow} />
            </Variant>
            <Variant label="Actions revealed">
              <ActionRow compact={false} revealed record={recordRow} />
            </Variant>
            <Variant label="Compact, actions revealed">
              <ActionRow compact revealed record={recordRow} />
            </Variant>
          </Variants>
        </Stage>
        <GalleryActivity entries={rowLog} />
      </Section>

      <Section
        title="Dialogs and popovers"
        description="The open states at rest, without a click."
      >
        <Stage flush>
          <Variants minWidth="18rem">
            <Variant label="Dialog, open" note="Ready to submit">
              <StaticDialog />
            </Variant>
            <Variant label="Dialog, save rejected" note="Inline error">
              <StaticDialog error="Couldn’t save the name. Try again." />
            </Variant>
            <Variant label="Dialog, saving" note="Pending mutation">
              <StaticDialog busy />
            </Variant>
            <Variant label="Popover, open" note="Anchored options" fit>
              <div className="w-64 max-w-full space-y-3 rounded-md border bg-popover p-3 text-popover-foreground shadow-md">
                <p className="text-sm font-medium">Options</p>
                <Button type="button" size="sm" variant="outline">
                  Review release notes
                </Button>
              </div>
            </Variant>
          </Variants>
        </Stage>
      </Section>
    </>
  );
}

export const overlaysExample: GalleryExample = {
  id: "actions-overlays",
  title: "Overlays",
  group: "Components",
  description: "Row actions, hints, menus, popovers, and dialogs.",
  render: () => <OverlaysExample />,
};
