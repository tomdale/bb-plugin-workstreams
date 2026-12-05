/**
 * The trace-inspection button the debug UI adds wherever Workstreams used a
 * model. It renders nothing while the debug UI is off, and opens the
 * read-only model trace inspector pane for its target.
 */
import { useRef, useState } from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { Hint } from "../Hint.tsx";
import { TRACE_ICON } from "../workstream-icon.ts";
import { useDebugMode, type InspectTarget } from "./debug.ts";
import { TraceInspector } from "./Inspector.tsx";

export function InspectButton({
  target,
  title,
  label = "Inspect model trace",
  text,
  className,
}: {
  target: InspectTarget;
  /** The pane's heading: what the traces explain. */
  title: string;
  /** Accessible name (when icon-only) and tooltip. */
  label?: string;
  /** Visible button label; renders a bordered labeled button when provided. */
  text?: string;
  className?: string;
}) {
  const debug = useDebugMode("inspect");
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  if (!debug) return null;

  const control = (
    <button
      ref={button}
      type="button"
      aria-label={text ? undefined : label}
      aria-haspopup="dialog"
      aria-expanded={open}
      data-workstreams-inspect=""
      // Rows and banners around it navigate, drag, or toggle on these.
      onPointerDown={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        setOpen(true);
      }}
      className={cn(
        text
          ? "inline-flex h-7 shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-border bg-transparent px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-state-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring aria-expanded:bg-state-hover"
          : "inline-flex size-[22px] shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent p-0 text-inherit opacity-55 hover:bg-current/10 hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring aria-expanded:opacity-100",
        className,
      )}
    >
      <Icon
        name={TRACE_ICON}
        aria-hidden
        className={cn("size-3.5 shrink-0", text && "text-muted-foreground")}
      />
      {text ? <span>{text}</span> : null}
    </button>
  );

  return (
    <>
      {!text || label !== text ? <Hint label={label}>{control}</Hint> : control}
      <TraceInspector
        open={open}
        onOpenChange={setOpen}
        target={target}
        title={title}
        returnFocus={() => button.current?.focus()}
      />
    </>
  );
}
