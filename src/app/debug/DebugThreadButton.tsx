/**
 * The button the debug UI adds beside an AI-generated result: it opens a
 * compact prompt for an optional question or feedback and starts a thread
 * about that result in Workstreams' own project with the note, facts, and
 * recorded model traces in the opening message. Return submits in the
 * background (with a toast button to open the new thread), Shift+Return
 * inserts a newline, and Cmd/Ctrl+Return submits and switches to the new
 * thread. It renders nothing while the debug UI is off.
 *
 * The trace inspector answers "what did the model see?"; this answers
 * "why did it do that, and what do we change?", which needs somewhere to reply.
 */
import { useRef, useState } from "react";
import { useBbNavigate, useRpc } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import {
  debugThreadMessage,
  debugThreadTitle,
  type DebugCalls,
  type DebugSubject,
} from "../../domain/debug-thread.ts";
import type { Trace } from "../../domain/trace.ts";
import type { RpcContract } from "../../server/contract.ts";
import { useDebugMode } from "./debug.ts";
import { DebugPromptDialog } from "./DebugPromptDialog.tsx";
import { DebugTriggerButton } from "./DebugTriggerButton.tsx";

/** Traces beyond this many would not fit in one message a reader can follow. */
const MAX_CALLS = 6;

type Rpc = ReturnType<typeof useRpc<RpcContract>>;

const message = (cause: unknown) =>
  cause instanceof Error ? cause.message : String(cause);

/**
 * The recorded traces to put in the brief: the ids the surface named, or the
 * ones linked to it, with the ones no longer stored dropped.
 */
async function loadCalls(rpc: Rpc, calls: DebugCalls): Promise<Trace[]> {
  const ids =
    "link" in calls
      ? (
          await rpc.call("traces", { link: calls.link, limit: MAX_CALLS })
        ).traces.map((trace) => trace.id)
      : calls.traceIds
          .filter((id): id is string => Boolean(id))
          .slice(0, MAX_CALLS);
  const loaded = await Promise.all(
    ids.map((id) =>
      rpc.call("trace", { id }).then(
        ({ trace }) => trace,
        () => null,
      ),
    ),
  );
  return loaded.filter((trace): trace is Trace => trace !== null);
}

export function DebugThreadButton({
  subject,
  label = "Debug in new thread",
  text,
  className,
}: {
  subject: DebugSubject;
  /** Accessible name (when icon-only) and tooltip. */
  label?: string;
  /** Visible button label; renders a bordered labeled button when provided. */
  text?: string;
  className?: string;
}) {
  const debug = useDebugMode("discuss");
  const rpc = useRpc<RpcContract>();
  const navigate = useBbNavigate();
  const [open, setOpen] = useState(false);
  // Keep the opened subject stable while the dialog animates closed.
  const [activeSubject, setActiveSubject] = useState<DebugSubject | null>(null);
  const [draft, setDraft] = useState("");
  const [submittingMode, setSubmittingMode] = useState<
    "background" | "open" | null
  >(null);
  const busy = submittingMode !== null;
  const [error, setError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  if (!debug) return null;

  const openPrompt = () => {
    if (busy) return;
    setActiveSubject(subject);
    setDraft("");
    setError(null);
    setOpen(true);
  };

  const handleOpenChange = (next: boolean) => {
    if (busy) return;
    setOpen(next);
  };

  const start = async ({
    openThread = false,
  }: { openThread?: boolean } = {}) => {
    const target = activeSubject ?? subject;
    if (busy) return;
    setSubmittingMode(openThread ? "open" : "background");
    setError(null);
    try {
      const calls = await loadCalls(rpc, target.calls);
      const { threadId } = await rpc.call("debugThread", {
        title: debugThreadTitle(target),
        message: debugThreadMessage(target, calls, draft),
      });
      setOpen(false);
      setDraft("");
      if (openThread) {
        navigate.toThread(threadId);
      } else {
        toast("Debug thread started", {
          action: {
            label: "Open",
            onClick: () => navigate.toThread(threadId),
          },
        });
      }
    } catch (cause) {
      const text = message(cause);
      setError(text);
      toast.error(`Couldn't start a debug thread: ${text}`);
    } finally {
      setSubmittingMode(null);
    }
  };

  const dialogSubject = activeSubject ?? subject;
  const subtitle = dialogSubject.headline.trim() || dialogSubject.surface;

  return (
    <>
      <DebugTriggerButton
        icon="Beaker"
        label={label}
        text={text}
        expanded={open}
        busy={busy}
        disabled={busy}
        data-workstreams-discuss=""
        onOpen={openPrompt}
        className={className}
      />
      {activeSubject ? (
        <DebugPromptDialog
          open={open}
          onOpenChange={handleOpenChange}
          dialogData={{ "data-ws-debug-thread-dialog": "" }}
          icon="Beaker"
          title="Debug in new thread"
          subtitle={subtitle}
          textareaRef={textareaRef}
          textareaLabel="Question or feedback (optional)"
          placeholder="Ask a question or add feedback (optional)…"
          rows={3}
          value={draft}
          onValueChange={setDraft}
          error={error}
          footerNote="Starts a background thread with the result and recorded model traces. Leave blank for a general diagnosis."
          submittingMode={submittingMode}
          canSubmit={!busy}
          onSubmit={(mode) => void start({ openThread: mode === "open" })}
        />
      ) : null}
    </>
  );
}
