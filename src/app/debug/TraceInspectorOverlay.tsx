import { useEffect, useState } from "react";
import { TraceInspector } from "./Inspector.tsx";

type InspectRequest = { threadId: string; title: string };

let openHandler: ((request: InspectRequest) => void) | null = null;

/**
 * Opens the app-wide model-call inspector for a thread from any surface
 * (thread header menu, sidebar right-click, Overview, or phone Home).
 */
export function openTraceInspector(threadId: string, title: string): void {
  openHandler?.({ threadId, title });
}

/** App-wide host for the model-call inspector opened from thread menus. */
export function TraceInspectorOverlay() {
  const [inspecting, setInspecting] = useState<InspectRequest | null>(null);
  useEffect(() => {
    const handler = (request: InspectRequest) => setInspecting(request);
    openHandler = handler;
    return () => {
      if (openHandler === handler) openHandler = null;
    };
  }, []);
  if (!inspecting) return null;
  return (
    <TraceInspector
      open
      onOpenChange={(open) => {
        if (!open) setInspecting(null);
      }}
      target={{ link: { kind: "thread", ref: inspecting.threadId } }}
      title={`Model traces for ${inspecting.title}`}
    />
  );
}
