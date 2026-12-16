/**
 * The trace-inspection button the debug UI adds wherever Workstreams used a
 * model. It renders nothing while the debug UI is off, and opens the
 * read-only model trace inspector pane for its target.
 */
import { useRef, useState } from "react";
import { TRACE_ICON } from "../workstream-icon.ts";
import { useDebugMode, type InspectTarget } from "./debug.ts";
import { DebugTriggerButton } from "./DebugTriggerButton.tsx";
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

  return (
    <>
      <DebugTriggerButton
        ref={button}
        icon={TRACE_ICON}
        label={label}
        text={text}
        expanded={open}
        data-workstreams-inspect=""
        onOpen={() => setOpen(true)}
        className={className}
      />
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
