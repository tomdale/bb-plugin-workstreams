/**
 * The Workstreams debug feedback composer: opened from anywhere in BB via the
 * keyboard shortcut (Cmd/Ctrl+Alt+B, including while modals such as the PR
 * review dialog are open or away from a thread) or from a thread's header
 * button while Debug UI is enabled. Lets the user describe an issue or ask a
 * clarification, clip one or more screenshots from the current BB window (or
 * paste/attach images), and starts a background thread in a fresh worktree of
 * `bb-plugin-workstreams` assigned to the Workstreams workstream with rich
 * diagnostic context attached. Return submits in the background (keeping the
 * user on the current screen), Shift+Return inserts a newline, and
 * Cmd/Ctrl+Return submits and switches to the new thread.
 */
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  experimental_matchesShortcutKey,
  experimental_useCommandShortcut,
  useBbContext,
  useBbNavigate,
  useRpc,
  useSdk,
} from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import { Checkbox } from "@/components/ui/checkbox";
import { Icon } from "@/components/ui/icon";
import {
  omitThreadClientContext,
  type FeedbackScreenshot,
} from "../../domain/debug-feedback.ts";
import type { RpcContract } from "../../server/contract.ts";
import { hostProvides } from "../hostRuntime.ts";
import { ActionButton } from "../primitives/index.ts";
import { useSidebarThread } from "../useStableSidebarThreads.ts";
import { CROP_ICON } from "../workstream-icon.ts";
import { useDebugMode } from "./debug.ts";
import { DebugPromptDialog, isMac } from "./DebugPromptDialog.tsx";
import {
  defaultFeedbackShortcut,
  matchesFeedbackShortcut,
  openDebugFeedback,
  parseAriaShortcut,
  registerFeedbackBridge,
  type FeedbackOpenRequest,
} from "./feedbackStore.ts";
import {
  captureWindowRegion,
  type CapturedWindowClip,
  type ClipRect,
} from "./windowClip.ts";
import { WindowClipOverlay } from "./WindowClipOverlay.tsx";

const MAX_SCREENSHOTS = 10;
const FEEDBACK_DRAFT_PREFIX = "ws-feedback-draft:";
const MAX_PERSISTED_SCREENSHOT_BYTES = 1_500_000;

type LocalScreenshot = {
  readonly id: string;
  readonly file: File;
  readonly previewUrl: string;
  readonly width?: number;
  readonly height?: number;
  readonly kind: "clip" | "full-window" | "upload";
};

type PersistedScreenshot = {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly dataUrl: string;
  readonly width?: number;
  readonly height?: number;
  readonly kind: "clip" | "full-window" | "upload";
};

type PersistedFeedbackDraft = {
  readonly message: string;
  readonly screenshots?: readonly PersistedScreenshot[];
  readonly includeThreadContext?: boolean;
};

function feedbackDraftKey(threadId: string | null): string {
  return `${FEEDBACK_DRAFT_PREFIX}${threadId ?? "app"}`;
}

function readFileAsDataUrl(file: File): Promise<string | null> {
  if (typeof FileReader === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve(typeof reader.result === "string" ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

function fileFromDataUrl(
  dataUrl: string,
  name: string,
  mimeType: string,
): File | null {
  const match = /^data:([^;,]+)?;base64,(.+)$/.exec(dataUrl);
  if (!match) return null;
  try {
    const binary = atob(match[2]!);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new File([bytes], name, {
      type: mimeType || match[1] || "image/png",
    });
  } catch {
    return null;
  }
}

function readFeedbackDraft(
  threadId: string | null,
): PersistedFeedbackDraft | null {
  try {
    const raw = sessionStorage.getItem(feedbackDraftKey(threadId));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      return null;
    const record = parsed as Record<string, unknown>;
    const message = typeof record.message === "string" ? record.message : "";
    const includeThreadContext =
      typeof record.includeThreadContext === "boolean"
        ? record.includeThreadContext
        : undefined;
    const rawShots = Array.isArray(record.screenshots)
      ? record.screenshots
      : [];
    const screenshots: PersistedScreenshot[] = [];
    for (const item of rawShots) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const shot = item as Record<string, unknown>;
      if (
        typeof shot.id !== "string" ||
        typeof shot.name !== "string" ||
        typeof shot.mimeType !== "string" ||
        typeof shot.dataUrl !== "string" ||
        (shot.kind !== "clip" &&
          shot.kind !== "full-window" &&
          shot.kind !== "upload")
      ) {
        continue;
      }
      screenshots.push({
        id: shot.id,
        name: shot.name,
        mimeType: shot.mimeType,
        dataUrl: shot.dataUrl,
        ...(typeof shot.width === "number" ? { width: shot.width } : {}),
        ...(typeof shot.height === "number" ? { height: shot.height } : {}),
        kind: shot.kind,
      });
    }
    if (!message && screenshots.length === 0 && includeThreadContext !== false)
      return null;
    return {
      message,
      ...(screenshots.length > 0 ? { screenshots } : {}),
      ...(includeThreadContext !== undefined ? { includeThreadContext } : {}),
    };
  } catch {
    return null;
  }
}

function writeFeedbackDraft(
  threadId: string | null,
  draft: PersistedFeedbackDraft,
): void {
  const key = feedbackDraftKey(threadId);
  const hasMessage = draft.message.length > 0;
  const hasShots = (draft.screenshots?.length ?? 0) > 0;
  const hasContextOptOut = draft.includeThreadContext === false;
  try {
    if (!hasMessage && !hasShots && !hasContextOptOut) {
      sessionStorage.removeItem(key);
      return;
    }
    sessionStorage.setItem(key, JSON.stringify(draft));
  } catch {
    // QuotaExceededError on screenshots: fall back to preserving the text draft.
    try {
      if (hasMessage || hasContextOptOut) {
        sessionStorage.setItem(
          key,
          JSON.stringify({
            message: draft.message,
            ...(hasContextOptOut ? { includeThreadContext: false } : {}),
          }),
        );
      } else {
        sessionStorage.removeItem(key);
      }
    } catch {
      /* Storage unavailable or full. */
    }
  }
}

function clearStoredFeedbackDraft(threadId: string | null): void {
  try {
    sessionStorage.removeItem(feedbackDraftKey(threadId));
  } catch {
    /* Storage unavailable. */
  }
}

type TargetInfo = {
  readonly projectId: string | null;
  readonly projectName: string | null;
  readonly workstreamId: string | null;
  readonly workstreamName: string | null;
  readonly error: string | null;
};

export type WindowCapturer = (
  rect?: ClipRect | null,
) => Promise<CapturedWindowClip>;

const nextFrame = () =>
  new Promise<void>((resolve) => {
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => resolve());
    } else {
      setTimeout(resolve, 0);
    }
  });

const errorText = (cause: unknown) =>
  cause instanceof Error ? cause.message : String(cause);

function readImageDimensions(
  previewUrl: string,
): Promise<{ width: number; height: number } | null> {
  if (typeof Image === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () =>
      resolve(
        img.naturalWidth > 0 && img.naturalHeight > 0
          ? { width: img.naturalWidth, height: img.naturalHeight }
          : null,
      );
    img.onerror = () => resolve(null);
    img.src = previewUrl;
  });
}

function restoreScreenshots(
  saved: PersistedFeedbackDraft | null,
): LocalScreenshot[] {
  const restored: LocalScreenshot[] = [];
  for (const shot of saved?.screenshots ?? []) {
    const file = fileFromDataUrl(shot.dataUrl, shot.name, shot.mimeType);
    if (!file) continue;
    restored.push({
      id: shot.id,
      file,
      previewUrl: URL.createObjectURL(file),
      ...(shot.width ? { width: shot.width } : {}),
      ...(shot.height ? { height: shot.height } : {}),
      kind: shot.kind,
    });
  }
  return restored;
}

export function FeedbackDialog({
  open,
  request,
  onOpenChange,
  capture = captureWindowRegion,
}: {
  open: boolean;
  request: FeedbackOpenRequest | null;
  onOpenChange: (open: boolean) => void;
  capture?: WindowCapturer;
}) {
  const rpc = useRpc<RpcContract>();
  const sdk = useSdk();
  const navigate = useBbNavigate();
  const thread = useSidebarThread(request?.threadId ?? "");

  const threadId = request?.threadId ?? null;
  const hasThreadContext = Boolean(threadId);
  const draftScope = request ? (request.threadId ?? "app") : null;
  const includeContextId = useId();
  const [wasOpen, setWasOpen] = useState(open);
  const [message, setMessage] = useState(() =>
    open && request ? (readFeedbackDraft(threadId)?.message ?? "") : "",
  );
  const [screenshots, setScreenshots] = useState<LocalScreenshot[]>(() =>
    open && request ? restoreScreenshots(readFeedbackDraft(threadId)) : [],
  );
  const [includeThreadContext, setIncludeThreadContext] = useState<boolean>(
    () =>
      open && request
        ? (readFeedbackDraft(threadId)?.includeThreadContext ?? true)
        : true,
  );
  const [activeDraftScope, setActiveDraftScope] = useState<string | null>(() =>
    open ? draftScope : null,
  );
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [clipping, setClipping] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [submittingMode, setSubmittingMode] = useState<
    "background" | "open" | null
  >(null);
  const submitting = submittingMode !== null;
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState<TargetInfo | null>(null);

  // Hydrate any saved sessionStorage draft whenever the dialog opens.
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setError(null);
      setPreviewId(null);
      setTarget(null);
      if (request) {
        const saved = readFeedbackDraft(threadId);
        setMessage(saved?.message ?? "");
        setScreenshots(restoreScreenshots(saved));
        setIncludeThreadContext(saved?.includeThreadContext ?? true);
        setActiveDraftScope(draftScope);
      } else {
        setMessage("");
        setScreenshots([]);
        setIncludeThreadContext(true);
        setActiveDraftScope(null);
      }
    }
  }

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const screenshotsRef = useRef<LocalScreenshot[]>(screenshots);
  const draftGenerationRef = useRef(0);
  useEffect(() => {
    screenshotsRef.current = screenshots;
  });

  const revokeAll = useCallback((items: readonly LocalScreenshot[]) => {
    for (const item of items) {
      try {
        URL.revokeObjectURL(item.previewUrl);
      } catch {
        // Ignore in test environments without revokeObjectURL.
      }
    }
  }, []);

  // Clean up object URLs on unmount.
  useEffect(() => {
    return () => revokeAll(screenshotsRef.current);
  }, [revokeAll]);

  // Load target info whenever the dialog opens.
  useEffect(() => {
    if (!open) return undefined;
    let active = true;
    void rpc
      .call("debugFeedbackTarget", null)
      .then((result) => {
        if (active) setTarget(result);
      })
      .catch((cause) => {
        if (active) {
          setTarget({
            projectId: null,
            projectName: null,
            workstreamId: null,
            workstreamName: null,
            error: errorText(cause),
          });
        }
      });
    return () => {
      active = false;
    };
  }, [open, rpc]);

  // Persist the active draft in sessionStorage so plugin reloads or
  // closing the dialog to inspect the screen do not lose unsent feedback.
  useEffect(() => {
    if (!open || !draftScope || activeDraftScope !== draftScope) return;
    const contextDraft =
      hasThreadContext && !includeThreadContext
        ? { includeThreadContext: false }
        : {};
    if (screenshots.length === 0) {
      writeFeedbackDraft(threadId, { message, ...contextDraft });
      return;
    }
    // Synchronously preserve the text first, then upgrade with screenshots if they fit.
    const existing = readFeedbackDraft(threadId);
    writeFeedbackDraft(threadId, {
      message,
      ...contextDraft,
      ...(existing?.screenshots ? { screenshots: existing.screenshots } : {}),
    });
    const generation = draftGenerationRef.current;
    let cancelled = false;
    void (async () => {
      const persisted: PersistedScreenshot[] = [];
      let totalBytes = 0;
      for (const shot of screenshots) {
        const dataUrl = await readFileAsDataUrl(shot.file);
        if (cancelled || draftGenerationRef.current !== generation) return;
        if (!dataUrl) continue;
        if (totalBytes + dataUrl.length > MAX_PERSISTED_SCREENSHOT_BYTES) break;
        totalBytes += dataUrl.length;
        persisted.push({
          id: shot.id,
          name: shot.file.name,
          mimeType: shot.file.type || "image/png",
          dataUrl,
          ...(shot.width ? { width: shot.width } : {}),
          ...(shot.height ? { height: shot.height } : {}),
          kind: shot.kind,
        });
      }
      if (!cancelled && draftGenerationRef.current === generation) {
        writeFeedbackDraft(threadId, {
          message,
          ...contextDraft,
          ...(persisted.length > 0 ? { screenshots: persisted } : {}),
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    activeDraftScope,
    draftScope,
    hasThreadContext,
    includeThreadContext,
    message,
    open,
    screenshots,
    threadId,
  ]);

  const clearDraft = useCallback(
    (clearStorage = true) => {
      draftGenerationRef.current += 1;
      if (clearStorage && request) {
        clearStoredFeedbackDraft(threadId);
      }
      setActiveDraftScope(null);
      revokeAll(screenshotsRef.current);
      setScreenshots([]);
      setMessage("");
      setIncludeThreadContext(true);
      setPreviewId(null);
      setError(null);
    },
    [request, revokeAll, threadId],
  );

  const handleClose = useCallback(
    (nextOpen: boolean) => {
      if (!nextOpen && !clipping && !capturing && !submitting) {
        // Keep the sessionStorage draft so reopening or a plugin reload recovers it.
        clearDraft(false);
        onOpenChange(false);
      }
    },
    [capturing, clearDraft, clipping, onOpenChange, submitting],
  );

  const addFiles = useCallback(async (files: readonly File[]) => {
    const imageFiles = files.filter(
      (file) =>
        file.type.startsWith("image/") ||
        /\.(?:png|jpe?g|webp|gif)$/i.test(file.name),
    );
    if (imageFiles.length === 0) return;

    const remaining = MAX_SCREENSHOTS - screenshotsRef.current.length;
    if (remaining <= 0) {
      setError(`You can attach up to ${MAX_SCREENSHOTS} screenshots.`);
      return;
    }

    setError(null);
    const toAdd = imageFiles.slice(0, remaining);
    const items = await Promise.all(
      toAdd.map(async (file, index): Promise<LocalScreenshot> => {
        const previewUrl = URL.createObjectURL(file);
        const dims = await readImageDimensions(previewUrl);
        return {
          id: `${Date.now()}-${index}-${Math.random().toString(36).slice(2, 8)}`,
          file,
          previewUrl,
          ...(dims ? { width: dims.width, height: dims.height } : {}),
          kind: "upload",
        };
      }),
    );
    setScreenshots((prev) => [...prev, ...items]);
  }, []);

  const removeScreenshot = useCallback((id: string) => {
    setScreenshots((prev) => {
      const removed = prev.find((item) => item.id === id);
      if (removed) {
        try {
          URL.revokeObjectURL(removed.previewUrl);
        } catch {
          // Ignore.
        }
      }
      return prev.filter((item) => item.id !== id);
    });
    setPreviewId((current) => (current === id ? null : current));
  }, []);

  const runWindowCapture = useCallback(
    async (rect?: ClipRect | null) => {
      setClipping(false);
      setCapturing(true);
      setError(null);
      try {
        // Wait one frame so the clip overlay unmounts cleanly before cloning.
        await nextFrame();
        const clipped = await capture(rect);
        setScreenshots((prev) => [
          ...prev.slice(0, MAX_SCREENSHOTS - 1),
          {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            file: clipped.file,
            previewUrl: clipped.previewUrl,
            width: clipped.width,
            height: clipped.height,
            kind: clipped.kind,
          },
        ]);
      } catch (cause) {
        setError(`Couldn't clip window: ${errorText(cause)}`);
      } finally {
        setCapturing(false);
        setTimeout(() => textareaRef.current?.focus(), 0);
      }
    },
    [capture],
  );

  const canSubmit =
    !submitting &&
    !capturing &&
    Boolean(request) &&
    !target?.error &&
    (message.trim().length > 0 || screenshots.length > 0);

  const handleSubmit = useCallback(
    async ({ openThread = false }: { openThread?: boolean } = {}) => {
      if (!request || submitting || capturing) return;
      if (message.trim().length === 0 && screenshots.length === 0) return;

      setSubmittingMode(openThread ? "open" : "background");
      setError(null);
      try {
        const resolvedTarget =
          target ?? (await rpc.call("debugFeedbackTarget", null));
        if (!resolvedTarget.projectId) {
          throw new Error(
            resolvedTarget.error ??
              "Choose a debug threads project in Settings → Workstreams → Advanced.",
          );
        }
        const uploadProjectId = resolvedTarget.projectId;
        const uploadedShots: FeedbackScreenshot[] = await Promise.all(
          screenshots.map(async (shot) => {
            const uploaded = await sdk.projects.attachments.upload({
              projectId: uploadProjectId,
              clientFile: shot.file,
            });
            return {
              path: uploaded.path,
              name: uploaded.name,
              mimeType: uploaded.mimeType,
              sizeBytes: uploaded.sizeBytes,
              sourceProjectId: uploadProjectId,
              ...(shot.width ? { width: shot.width } : {}),
              ...(shot.height ? { height: shot.height } : {}),
              kind: shot.kind,
            };
          }),
        );

        const sendThreadContext = hasThreadContext && includeThreadContext;
        const { threadId: createdThreadId } = await rpc.call("debugFeedback", {
          threadId: sendThreadContext ? request.threadId : null,
          ...(hasThreadContext
            ? { includeThreadContext: sendThreadContext }
            : {}),
          message: message.trim(),
          screenshots: uploadedShots,
          clientContext:
            hasThreadContext && !sendThreadContext
              ? omitThreadClientContext(request.clientContext)
              : request.clientContext,
        });

        clearDraft();
        onOpenChange(false);
        if (openThread) {
          navigate.toThread(createdThreadId);
        } else {
          toast("Feedback thread started", {
            description: resolvedTarget.workstreamName
              ? `Running in ${resolvedTarget.workstreamName}`
              : resolvedTarget.projectName
                ? `Running in ${resolvedTarget.projectName}`
                : undefined,
            action: {
              label: "Open",
              onClick: () => navigate.toThread(createdThreadId),
            },
          });
        }
      } catch (cause) {
        const text = errorText(cause);
        setError(text);
        toast.error(`Couldn't start feedback thread: ${text}`);
      } finally {
        setSubmittingMode(null);
      }
    },
    [
      capturing,
      clearDraft,
      hasThreadContext,
      includeThreadContext,
      message,
      navigate,
      onOpenChange,
      request,
      rpc,
      screenshots,
      sdk,
      submitting,
      target,
    ],
  );

  const previewItem = previewId
    ? (screenshots.find((item) => item.id === previewId) ?? null)
    : null;
  const dialogVisible = open && !clipping && !capturing;

  // Keep pointer, click, focus, and Escape events for the feedback dialog from
  // leaking to any underlying modal (Workstreams' own or BB's native modals),
  // so opening or dismissing feedback on top of e.g. the PR review modal never
  // closes or steals focus back into the modal underneath.
  useEffect(() => {
    if (!dialogVisible) return undefined;
    const isFeedbackElement = (node: EventTarget | null): boolean => {
      const element =
        node instanceof Element
          ? node
          : node instanceof Node
            ? node.parentElement
            : null;
      return Boolean(
        element?.closest(
          "[data-ws-feedback-dialog], [data-ws-feedback-overlay]",
        ),
      );
    };
    const stopIfFeedback = (event: Event) => {
      const target =
        event.type === "focusout"
          ? (event as FocusEvent).relatedTarget
          : event.target;
      if (isFeedbackElement(target)) {
        event.stopPropagation();
      }
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      handleClose(false);
    };
    const docEl = document.documentElement;
    docEl.addEventListener("pointerdown", stopIfFeedback);
    docEl.addEventListener("click", stopIfFeedback);
    docEl.addEventListener("focusin", stopIfFeedback);
    docEl.addEventListener("focusout", stopIfFeedback);
    window.addEventListener("keydown", onEscape, true);
    return () => {
      docEl.removeEventListener("pointerdown", stopIfFeedback);
      docEl.removeEventListener("click", stopIfFeedback);
      docEl.removeEventListener("focusin", stopIfFeedback);
      docEl.removeEventListener("focusout", stopIfFeedback);
      window.removeEventListener("keydown", onEscape, true);
    };
  }, [dialogVisible, handleClose]);

  const destinationLabel =
    target?.workstreamName && target?.projectName
      ? `${target.workstreamName} · ${target.projectName} (new worktree)`
      : target?.projectName
        ? `${target.projectName} (new worktree)`
        : null;
  const threadLabel = thread?.title || request?.threadId || "";
  const subtitle = hasThreadContext
    ? includeThreadContext
      ? `About ${threadLabel}`
      : "General feedback"
    : request?.clientContext.pathname
      ? `From ${request.clientContext.pathname}`
      : null;

  return (
    <>
      {open && clipping ? (
        <WindowClipOverlay
          onSelect={(rect) => void runWindowCapture(rect)}
          onFullWindow={() => void runWindowCapture(null)}
          onCancel={() => {
            setClipping(false);
            setTimeout(() => textareaRef.current?.focus(), 0);
          }}
        />
      ) : null}

      <DebugPromptDialog
        open={dialogVisible}
        onOpenChange={handleClose}
        dialogData={{
          "data-ws-feedback-capture-ignore": "true",
          "data-ws-feedback-dialog": "",
        }}
        dialogClassName="pointer-events-auto z-[80] max-h-[90vh] overflow-y-auto"
        overlayClassName="pointer-events-auto z-[80]"
        drawerContentClassName="z-[80]"
        overlayProps={{
          "data-ws-feedback-capture-ignore": "true",
          "data-ws-feedback-overlay": "",
          onClick: (event) => {
            if (event.target === event.currentTarget) {
              handleClose(false);
            }
          },
        }}
        icon="Bug"
        title="Workstreams feedback"
        subtitle={subtitle}
        textareaRef={textareaRef}
        textareaLabel="Feedback or question"
        textareaClassName="min-h-24"
        placeholder="Describe what went wrong or ask why Workstreams did this…"
        rows={4}
        value={message}
        onValueChange={setMessage}
        onPaste={(event) => {
          const files = Array.from(event.clipboardData?.files ?? []);
          if (files.length > 0) {
            event.preventDefault();
            void addFiles(files);
          }
        }}
        composerAttachments={
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              aria-label="Attach screenshot images"
              className="hidden"
              onChange={(event) => {
                const files = Array.from(event.currentTarget.files ?? []);
                event.currentTarget.value = "";
                void addFiles(files);
              }}
            />
            {screenshots.length > 0 ? (
              <div className="border-t border-border/60 px-2.5 py-2">
                <ul
                  aria-label="Attached screenshots"
                  className="flex flex-wrap gap-2"
                >
                  {screenshots.map((shot, index) => (
                    <li
                      key={shot.id}
                      className="group relative overflow-hidden rounded-md border border-border bg-muted/40"
                    >
                      <button
                        type="button"
                        aria-label={`Preview screenshot ${index + 1}`}
                        onClick={() =>
                          setPreviewId((current) =>
                            current === shot.id ? null : shot.id,
                          )
                        }
                        className="block cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                      >
                        <img
                          src={shot.previewUrl}
                          alt={shot.file.name}
                          className="h-16 w-24 object-cover"
                        />
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove screenshot ${index + 1}`}
                        onClick={() => removeScreenshot(shot.id)}
                        className="absolute top-1 right-1 inline-flex size-5 cursor-pointer items-center justify-center rounded-full bg-background/90 text-foreground shadow-sm ring-1 ring-border hover:bg-background"
                      >
                        <Icon name="X" className="size-3" aria-hidden />
                      </button>
                      {shot.width && shot.height ? (
                        <span className="pointer-events-none absolute bottom-0.5 left-1 rounded bg-background/85 px-1 text-[10px] tabular-nums text-muted-foreground">
                          {shot.width}×{shot.height}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
                {previewItem ? (
                  <div className="mt-2 overflow-hidden rounded-md border border-border bg-muted/30 p-1.5">
                    <img
                      src={previewItem.previewUrl}
                      alt={previewItem.file.name}
                      className="max-h-44 w-full rounded object-contain"
                    />
                  </div>
                ) : null}
              </div>
            ) : null}
          </>
        }
        composerFooter={
          <div className="flex items-center justify-between gap-2 border-t border-border/70 px-2 py-1.5">
            <div className="flex items-center gap-1">
              <ActionButton
                variant="ghost"
                size="sm"
                disabled={submitting || screenshots.length >= MAX_SCREENSHOTS}
                onClick={() => setClipping(true)}
              >
                <Icon name={CROP_ICON} className="size-3.5" aria-hidden />
                <span>Clip window</span>
              </ActionButton>
              <ActionButton
                variant="ghost"
                size="sm"
                disabled={submitting || screenshots.length >= MAX_SCREENSHOTS}
                onClick={() => fileInputRef.current?.click()}
              >
                <Icon name="Plus" className="size-3.5" aria-hidden />
                <span>Attach image</span>
              </ActionButton>
            </div>
            <span className="text-[11px] text-muted-foreground">
              Paste images with {isMac() ? "⌘V" : "Ctrl+V"}
            </span>
          </div>
        }
        composerOptions={
          hasThreadContext ? (
            <div className="flex items-center gap-2">
              <Checkbox
                id={includeContextId}
                checked={includeThreadContext}
                disabled={submitting}
                onCheckedChange={(checked) =>
                  setIncludeThreadContext(checked === true)
                }
              />
              <label
                htmlFor={includeContextId}
                className="cursor-pointer text-xs text-foreground select-none peer-disabled:cursor-not-allowed peer-disabled:opacity-50"
              >
                Include thread context
              </label>
            </div>
          ) : null
        }
        error={target?.error ?? error}
        footerNote={
          <>
            {hasThreadContext
              ? includeThreadContext
                ? "Includes thread state, recent traces, and workstream info."
                : "Omits thread context; includes viewport and Workstreams settings."
              : "Includes current view info, recent traces, and Workstreams settings."}
            {destinationLabel
              ? ` Starts a background thread in ${destinationLabel}.`
              : " Starts a background thread."}
          </>
        }
        submittingMode={submittingMode}
        canSubmit={canSubmit}
        onSubmit={(mode) => void handleSubmit({ openThread: mode === "open" })}
      />
    </>
  );
}

/**
 * App-wide overlay that registers the feedback command bridge, captures the
 * feedback keyboard shortcut anywhere in BB (including over open modals such
 * as the PR review dialog and on non-thread pages), and hosts the feedback
 * composer dialog.
 */
export function DebugFeedbackOverlay() {
  const enabled = useDebugMode("feedback");
  const { threadId } = useBbContext();
  // The host either always or never supplies the hook within a session.
  const boundShortcut = hostProvides("experimental_useCommandShortcut")
    ? // workstreams-allow-conditional-hook (session-constant host capability)
      experimental_useCommandShortcut("debug-feedback")
    : null;
  const activeShortcut = useMemo(
    () =>
      (boundShortcut?.ariaKeyshortcuts
        ? parseAriaShortcut(boundShortcut.ariaKeyshortcuts)
        : null) ?? defaultFeedbackShortcut(),
    [boundShortcut],
  );
  const [open, setOpen] = useState(false);
  const [request, setRequest] = useState<FeedbackOpenRequest | null>(null);
  const openRef = useRef(open);
  const threadIdRef = useRef(threadId);
  useEffect(() => {
    openRef.current = open;
    threadIdRef.current = threadId;
  });

  useEffect(() => {
    return registerFeedbackBridge({
      enabled,
      open: (next) => {
        setRequest(next);
        setOpen(true);
      },
    });
  }, [enabled]);

  // BB suppresses plugin command shortcuts while a modal is open; capture the
  // shortcut at window capture phase so Cmd/Ctrl+Alt+B (or the user's rebound
  // shortcut) opens feedback on top of any modal or screen.
  useEffect(() => {
    if (!enabled) return undefined;
    const matchesKey = hostProvides("experimental_matchesShortcutKey")
      ? experimental_matchesShortcutKey
      : undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!matchesFeedbackShortcut(event, activeShortcut, matchesKey)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!openRef.current) {
        openDebugFeedback(threadIdRef.current);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [activeShortcut, enabled]);

  return (
    <FeedbackDialog open={open} request={request} onOpenChange={setOpen} />
  );
}
