import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useRpc } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import {
  parsePullRequestUrl,
  type TrackedPullRequest,
} from "../../domain/pullRequests.ts";
import type { RpcContract } from "../../server/contract.ts";
import { usePullRequestsReload } from "./store.ts";

/**
 * A field that links a pull request to the thread by its URL, as
 * `bb workstreams pr track` does. The URL is checked here first, so a typo
 * gets its reason without a round trip.
 */
export function LinkPullRequestForm({
  threadId,
  autoFocus = false,
  onLinked,
  onCancel,
}: {
  threadId: string;
  autoFocus?: boolean;
  onLinked?: (pr: TrackedPullRequest) => void;
  onCancel?: () => void;
}) {
  const rpc = useRpc<RpcContract>();
  const reload = usePullRequestsReload();
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // A form closed or unmounted mid-request reports nothing back.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const submit = async () => {
    if (busy) return;
    const parsed = parsePullRequestUrl(value);
    if (!parsed.ok) {
      setError(parsed.message);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { outcome, item, readError } = await rpc.call("pullRequestTrack", {
        url: parsed.target.url,
        threadId,
      });
      // The link stands even when GitHub couldn't be read just now.
      if (readError)
        toast(
          outcome === "tracked"
            ? `Linked, but couldn’t read it yet: ${readError}`
            : `Linked using the last read: ${readError}`,
        );
      // The list is read again first, so the new pull request is there to show.
      await reload();
      if (!mounted.current) return;
      setValue("");
      onLinked?.(item);
    } catch (cause) {
      if (!mounted.current) return;
      setError(
        cause instanceof Error && cause.message
          ? cause.message
          : "Couldn’t link the pull request.",
      );
    } finally {
      if (mounted.current) setBusy(false);
    }
  };
  return (
    <form
      aria-label="Link pull request"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="flex items-center gap-1.5">
        <Input
          value={value}
          autoFocus={autoFocus}
          onChange={(event) => {
            setValue(event.target.value);
            setError(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && onCancel && !busy) {
              event.preventDefault();
              onCancel();
            }
          }}
          placeholder="https://github.com/owner/repo/pull/123"
          aria-label="Pull request URL"
          aria-invalid={error ? true : undefined}
          disabled={busy}
          className="h-7 min-w-0 flex-1 text-xs"
        />
        <Button
          type="submit"
          size="sm"
          variant="outline"
          disabled={busy || !value.trim()}
          className="h-7 shrink-0 px-2.5"
        >
          {busy ? (
            <Icon
              name="Loading"
              aria-hidden
              className="size-3.5 animate-spin motion-reduce:animate-none"
            />
          ) : null}
          Link
        </Button>
        {onCancel ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={onCancel}
            className="h-7 shrink-0 px-2 text-muted-foreground"
          >
            Cancel
          </Button>
        ) : null}
      </div>
      {error ? (
        <p
          role="alert"
          className="m-0 mt-1.5 text-[12px] leading-4 text-[color:var(--ws-failed-text)] [overflow-wrap:anywhere]"
        >
          {error}
        </p>
      ) : null}
    </form>
  );
}
