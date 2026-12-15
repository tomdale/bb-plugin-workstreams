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
import { useRef, useState, type KeyboardEvent } from "react";
import { useBbNavigate, useRpc } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useIsCompactViewport } from "@/components/ui/hooks/use-compact-viewport";
import { usePointerCoarse } from "@/components/ui/hooks/use-pointer-coarse";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { DraftTextarea } from "../DraftTextarea.tsx";
import { Hint } from "../Hint.tsx";
import {
  debugThreadMessage,
  debugThreadTitle,
  type DebugCalls,
  type DebugSubject,
} from "../../domain/debug-thread.ts";
import type { Trace } from "../../domain/trace.ts";
import type { RpcContract } from "../../server/contract.ts";
import { useDebugMode } from "./debug.ts";

/** Traces beyond this many would not fit in one message a reader can follow. */
const MAX_CALLS = 6;

type Rpc = ReturnType<typeof useRpc<RpcContract>>;

const message = (cause: unknown) =>
  cause instanceof Error ? cause.message : String(cause);

const isMac = () =>
  typeof navigator !== "undefined" &&
  /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent);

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
  const isCompactViewport = useIsCompactViewport();
  const pointerCoarse = usePointerCoarse();
  const softKeyboard = isCompactViewport && pointerCoarse;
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

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      event.key !== "Enter" ||
      event.defaultPrevented ||
      event.nativeEvent.isComposing
    ) {
      return;
    }
    if (event.metaKey || event.ctrlKey) {
      if (event.shiftKey || event.altKey) return;
      event.preventDefault();
      void start({ openThread: true });
      return;
    }
    if (softKeyboard || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    void start();
  };

  const onFormKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (
      event.key !== "Enter" ||
      event.defaultPrevented ||
      event.nativeEvent.isComposing ||
      event.shiftKey ||
      event.altKey ||
      !(event.metaKey || event.ctrlKey)
    ) {
      return;
    }
    event.preventDefault();
    void start({ openThread: true });
  };

  const control = (
    <button
      type="button"
      aria-label={text ? undefined : label}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-busy={busy || undefined}
      disabled={busy}
      data-workstreams-discuss=""
      // Rows and blocks around it navigate, drag, or focus on these.
      onPointerDown={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        openPrompt();
      }}
      className={cn(
        text
          ? "inline-flex h-7 shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-border bg-transparent px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-state-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default disabled:opacity-60"
          : "inline-flex size-[22px] shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent p-0 text-inherit opacity-55 hover:bg-current/10 hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring disabled:cursor-default disabled:opacity-100",
        className,
      )}
    >
      <Icon
        name="Beaker"
        aria-hidden
        className={cn(
          "size-3.5 shrink-0",
          text && "text-muted-foreground",
          busy && "animate-pulse motion-reduce:animate-none",
        )}
      />
      {text ? <span>{text}</span> : null}
    </button>
  );

  const trigger =
    !text || label !== text ? <Hint label={label}>{control}</Hint> : control;

  const dialogSubject = activeSubject ?? subject;
  const subtitle = dialogSubject.headline.trim() || dialogSubject.surface;

  return (
    <>
      {trigger}
      {activeSubject ? (
        <Dialog open={open} onOpenChange={handleOpenChange}>
          <DialogContent
            data-ws-debug-thread-dialog=""
            className="max-w-lg gap-3"
            onPointerDown={(event) => event.stopPropagation()}
            onMouseDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              textareaRef.current?.focus();
            }}
          >
            <DialogHeader className="gap-1">
              <DialogTitle className="flex items-center gap-2 text-base">
                <Icon
                  name="Beaker"
                  className="size-4 text-muted-foreground"
                  aria-hidden
                />
                <span>Debug in new thread</span>
              </DialogTitle>
              <DialogDescription className="truncate text-xs text-muted-foreground">
                {subtitle}
              </DialogDescription>
            </DialogHeader>

            {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
            <form
              className="flex flex-col gap-3"
              onKeyDown={onFormKeyDown}
              onSubmit={(event) => {
                event.preventDefault();
                void start();
              }}
            >
              <div className="overflow-hidden rounded-lg border border-border bg-background/50 focus-within:border-ring/50 focus-within:ring-1 focus-within:ring-ring/30">
                <DraftTextarea
                  ref={textareaRef}
                  aria-label="Question or feedback (optional)"
                  rows={3}
                  value={draft}
                  disabled={busy}
                  placeholder="Ask a question or add feedback (optional)…"
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={onKeyDown}
                  className="block max-h-60 min-h-20 w-full resize-y bg-transparent px-3 py-2.5 text-sm leading-relaxed text-foreground outline-none placeholder:text-muted-foreground max-md:pointer-coarse:text-base"
                />
              </div>

              {error ? (
                <p role="alert" className="text-xs text-destructive">
                  {error}
                </p>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Starts a background thread with the result and recorded model
                  traces. Leave blank for a general diagnosis.
                </p>
              )}

              <DialogFooter className="gap-2 sm:justify-end">
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => handleOpenChange(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  aria-keyshortcuts={isMac() ? "Meta+Enter" : "Control+Enter"}
                  onClick={() => void start({ openThread: true })}
                  className="gap-1.5"
                >
                  {submittingMode === "open" ? (
                    <>
                      <Icon
                        name="Spinner"
                        className="size-3.5 animate-spin motion-reduce:animate-none"
                        aria-hidden
                      />
                      <span>Starting…</span>
                    </>
                  ) : (
                    <>
                      <span>Start &amp; open</span>
                      <span
                        aria-hidden="true"
                        className="text-[11px] opacity-70 max-md:pointer-coarse:hidden"
                      >
                        {isMac() ? "⌘↵" : "Ctrl↵"}
                      </span>
                    </>
                  )}
                </Button>
                <Button
                  type="submit"
                  disabled={busy}
                  aria-keyshortcuts="Enter"
                  className="gap-1.5"
                >
                  {submittingMode === "background" ? (
                    <>
                      <Icon
                        name="Spinner"
                        className="size-3.5 animate-spin motion-reduce:animate-none"
                        aria-hidden
                      />
                      <span>Starting…</span>
                    </>
                  ) : (
                    <>
                      <span>Start thread</span>
                      <span
                        aria-hidden="true"
                        className="text-[11px] opacity-70 max-md:pointer-coarse:hidden"
                      >
                        ↵
                      </span>
                    </>
                  )}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}
