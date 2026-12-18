/**
 * Pending-interaction renderer for RequestPullRequestApproval. Portals the
 * dedicated pull request review card into QuestionAnchor above the composer
 * (reusing the same anchor and dismissal lifecycle as AskUserQuestion).
 */
import { useLayoutEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  useRpc,
  type PluginPendingInteractionProps,
} from "@get-bb/plugin-sdk/app";
import type { JsonValue } from "@get-bb/plugin-sdk";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { prApprovalPayloadSchema } from "../../server/prApproval/contracts.ts";
import type { RpcContract } from "../../server/contract.ts";
import { QUESTION_CARD_CLASS } from "../kits/cards/index.ts";
import { InlineError } from "../primitives/index.ts";
import { useAnchor } from "../question/QuestionCard.tsx";
import { usePendingQuestion } from "../question/pending.ts";
import {
  isAltModifierActive,
  markWorkstreamsInteractionDismissed,
  notifyThreadSubmitted,
  trackWorkstreamsInteraction,
} from "../upNext/advanceOnSend.ts";
import { PrApprovalForm } from "./PrApprovalForm.tsx";

export function PrApprovalInteraction({
  interaction,
  submit,
  cancel,
}: PluginPendingInteractionProps) {
  const parsed = useMemo(
    () => prApprovalPayloadSchema.safeParse(interaction.payload),
    [interaction.payload],
  );
  const anchor = useAnchor(interaction.threadId);
  const pending = usePendingQuestion(interaction.threadId);
  const rpc = useRpc<RpcContract>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useLayoutEffect(
    () => trackWorkstreamsInteraction(interaction.threadId),
    [interaction.threadId],
  );

  const handleCancel = () => {
    markWorkstreamsInteractionDismissed(interaction.threadId);
    setBusy(true);
    setError(null);
    void cancel()
      .catch(() => setError("Couldn't dismiss the pull request review."))
      .finally(() => setBusy(false));
  };

  const handleDismiss = () => {
    if (!pending) return handleCancel();
    markWorkstreamsInteractionDismissed(interaction.threadId);
    setError(null);
    void rpc
      .call("question_hide", {
        threadId: pending.threadId,
        id: pending.id,
        hidden: true,
      })
      .catch(() => setError("Couldn't dismiss the pull request review."));
  };

  const alert = error ? (
    <InlineError className="mt-2">{error}</InlineError>
  ) : null;

  const body = parsed.success ? (
    <PrApprovalForm
      key={interaction.id}
      persistenceKey={
        typeof (interaction.payload as { durableId?: unknown }).durableId ===
        "string"
          ? (interaction.payload as { durableId: string }).durableId
          : undefined
      }
      pullRequests={parsed.data.pullRequests}
      summary={parsed.data.summary}
      disabled={busy}
      cancelDisabled={busy}
      error={error}
      onSubmit={(response) => {
        const invertAdvance = isAltModifierActive();
        setBusy(true);
        setError(null);
        void submit(JSON.parse(JSON.stringify(response)) as JsonValue).then(
          () =>
            notifyThreadSubmitted(interaction.threadId, {
              preserveComposerDraft: true,
              invertAdvance,
            }),
          () => {
            setError("Couldn't submit your review.");
            setBusy(false);
          },
        );
      }}
      onCancel={handleDismiss}
    />
  ) : (
    <>
      <p className="text-[14px] text-muted-foreground max-md:pointer-coarse:text-base">
        This pull request review could not be displayed.
      </p>
      {alert}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="mt-2"
        disabled={busy}
        onClick={handleCancel}
      >
        Dismiss
      </Button>
    </>
  );

  if (!anchor) return <div className="text-foreground">{body}</div>;
  return (
    <>
      <span className="ws-question-portaled" hidden />
      {pending?.hidden
        ? null
        : createPortal(
            <div
              className={cn(QUESTION_CARD_CLASS, "overflow-hidden")}
              role="region"
              aria-label="Pull request needs your approval"
              data-ws-pr-approval-card=""
              style={{ order: -1 }}
            >
              {body}
            </div>,
            anchor,
          )}
    </>
  );
}
