import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  useSdk,
  type PluginTimelineRendererProps,
} from "@get-bb/plugin-sdk/app";
import type { QuestionHistory } from "../../server/questions/history.ts";
import { questionResultRecord } from "../../server/questions/history.ts";
import {
  type PendingInteractionHistory,
  isPrApprovalHistory,
  isPrReviewHistory,
  isReviewTriageHistory,
} from "../../server/questions/pending-contracts.ts";
import { cn } from "@/lib/utils";
import { DisclosureChevron } from "../Disclosure.tsx";
import {
  DISCLOSURE_EASE_IN_OUT,
  disclosureCloseMs,
  disclosureOpenMs,
} from "../primitives/disclosureMotion.tsx";
import { usePortalScopeProps } from "@/lib/portal-scope";
import { MentionText } from "../sidebar/MentionText.tsx";
import { QuestionAttachment } from "./QuestionAttachment.tsx";
import { QuestionArtifacts } from "./QuestionArtifacts.tsx";
import {
  QUESTION_CARD_CLASS,
  PROMPT_CLASS,
  MARKDOWN_CLASS,
  QuestionDetailsMarkdown,
  QuestionInlineMarkdown,
  QuestionMentionText,
  QuestionOptionRow,
  QuestionOptionPreview,
} from "./question-presentation.tsx";
import { useTimelineHistoryLoader } from "../kits/cards/index.ts";
import { expandAtReadingPosition } from "../collapsibleScrollAnchor.ts";

function unansweredLabel(status: QuestionHistory["status"]) {
  if (status === "dismissed") return "Dismissed without an answer or approval";
  if (status === "superseded") return "Superseded by a newer turn";
  if (status === "pending") return "Awaiting your answer";
  return "No answer was retained";
}

export function QuestionHistoryCard({ record }: { record: QuestionHistory }) {
  const scope = usePortalScopeProps();
  const [expanded, setExpanded] = useState(false);
  const [closing, setClosing] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const summaryRef = useRef<HTMLSpanElement>(null);
  const detailsRef = useRef<HTMLDivElement>(null);
  const running = useRef<{ animation: Animation; cleanup: () => void } | null>(
    null,
  );

  const stopAnimation = useCallback(() => {
    const current = running.current;
    if (!current) return;
    running.current = null;
    current.animation.onfinish = null;
    current.animation.cancel();
    current.cleanup();
  }, []);
  useEffect(() => stopAnimation, [stopAnimation]);

  const toggle = () => {
    const card = cardRef.current;
    const wrapper = wrapperRef.current;
    if (!card || !wrapper) return;
    const from = card.getBoundingClientRect().height;
    stopAnimation();
    const motion =
      typeof card.animate === "function" &&
      !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    const animate = (to: number, reserve: boolean, finish: () => void) => {
      if (!motion || Math.abs(from - to) < 1) {
        finish();
        return;
      }
      const oldHeight = wrapper.style.height;
      const oldOverflow = card.style.overflow;
      if (reserve) {
        // Keep the full scroll range while the visible card grows, so BB does
        // not reattach its bottom pin during the animation.
        const style = getComputedStyle(card);
        wrapper.style.height = `${to + parseFloat(style.marginTop || "0") + parseFloat(style.marginBottom || "0")}px`;
      }
      card.style.overflow = "hidden";
      const animation = card.animate(
        [{ height: `${from}px` }, { height: `${to}px` }],
        {
          duration:
            to >= from
              ? disclosureOpenMs(to - from)
              : disclosureCloseMs(from - to),
          easing: DISCLOSURE_EASE_IN_OUT,
        },
      );
      const cleanup = () => {
        wrapper.style.height = oldHeight;
        card.style.overflow = oldOverflow;
      };
      running.current = { animation, cleanup };
      animation.onfinish = () => {
        if (running.current?.animation !== animation) return;
        running.current = null;
        finish();
        cleanup();
      };
    };

    if (expanded && !closing) {
      const summary = summaryRef.current;
      const details = detailsRef.current;
      if (!motion || !summary || !details) {
        setExpanded(false);
        setClosing(false);
        return;
      }
      const summaryMargin = parseFloat(
        getComputedStyle(summary).marginTop || "0",
      );
      const detailMargin = parseFloat(
        getComputedStyle(details).marginTop || "0",
      );
      const to =
        card.getBoundingClientRect().height -
        details.getBoundingClientRect().height -
        detailMargin +
        summary.getBoundingClientRect().height +
        summaryMargin;
      setClosing(true);
      animate(to, false, () => {
        flushSync(() => {
          setExpanded(false);
          setClosing(false);
        });
      });
    } else {
      expandAtReadingPosition(card, () => {
        setExpanded(true);
        setClosing(false);
      });
      animate(card.getBoundingClientRect().height, true, () => {});
    }
  };

  return (
    <div ref={wrapperRef} className="flow-root">
      <div
        ref={cardRef}
        data-bb-plugin-root=""
        data-bb-plugin={scope["data-bb-plugin"]}
        data-ws-question-history=""
        data-ws-question-result={
          record.result ? JSON.stringify(record.result) : undefined
        }
        className={cn(QUESTION_CARD_CLASS, "my-2")}
        role="region"
        aria-label="Question and answer"
      >
        <button
          type="button"
          aria-expanded={expanded && !closing}
          onClick={toggle}
          className="flex w-full cursor-pointer items-start gap-2 rounded text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <DisclosureChevron
            open={expanded && !closing}
            className="mt-0.5 size-4"
          />
          <span className="relative min-w-0 flex-1">
            <span className="block text-xs font-medium text-muted-foreground">
              Question ·{" "}
              {record.status === "unknown"
                ? "Answer unavailable"
                : record.status}
            </span>
            <span
              ref={summaryRef}
              data-ws-question-summary=""
              aria-hidden={expanded || undefined}
              className={cn(
                "mt-2 block space-y-2",
                expanded &&
                  "pointer-events-none invisible absolute inset-x-0 top-0",
              )}
            >
              {record.payload.questions.map((q) => {
                const submitted = record.result?.submission?.answers[q.id];
                const annotation = record.result?.annotations?.[q.prompt];
                const attachments =
                  submitted?.attachments ?? annotation?.attachments ?? [];
                const editedArtifacts = annotation?.editedArtifacts ?? [];
                const editedSummary =
                  editedArtifacts.length === 1
                    ? `Edited ${editedArtifacts[0]!.title}`
                    : editedArtifacts.length > 1
                      ? `Edited ${editedArtifacts.length} artifacts`
                      : submitted?.artifactEdits?.length === 1
                        ? "Edited artifact"
                        : (submitted?.artifactEdits?.length ?? 0) > 1
                          ? `Edited ${submitted!.artifactEdits!.length} artifacts`
                          : null;
                const parts = submitted
                  ? [
                      ...submitted.selected.map(
                        (value) =>
                          q.options.find((option) => option.value === value)
                            ?.label ?? value,
                      ),
                      submitted.freeText,
                      editedSummary,
                      ...attachments.map((attachment) => attachment.name),
                    ].filter(Boolean)
                  : [
                      record.result?.answers[q.prompt],
                      editedSummary,
                      ...attachments.map((attachment) => attachment.name),
                    ].filter(Boolean);
                return (
                  <span key={q.id} className="block min-w-0 text-sm">
                    <span className="line-clamp-2 font-medium [overflow-wrap:anywhere]">
                      <MentionText text={q.prompt} />
                    </span>
                    <span className="line-clamp-2 text-muted-foreground [overflow-wrap:anywhere]">
                      <MentionText
                        text={
                          parts.join(" · ") || unansweredLabel(record.status)
                        }
                      />
                    </span>
                  </span>
                );
              })}
            </span>
          </span>
        </button>
        {expanded ? (
          <div
            ref={detailsRef}
            data-ws-question-details=""
            inert={closing || undefined}
            className="mt-3 space-y-6"
          >
            {record.payload.questions.map((q) => {
              const submitted = record.result?.submission?.answers[q.id];
              const annotation = record.result?.annotations?.[q.prompt];
              const answer = record.result?.answers[q.prompt];
              const attachments =
                submitted?.attachments ?? annotation?.attachments ?? [];
              const editedArtifacts = annotation?.editedArtifacts ?? [];
              const artifactEdits =
                editedArtifacts.length > 0
                  ? Object.fromEntries(
                      editedArtifacts.map((edit) => [edit.index, edit.content]),
                    )
                  : submitted?.artifactEdits?.length
                    ? Object.fromEntries(
                        submitted.artifactEdits.map((edit) => [
                          edit.index,
                          edit.content,
                        ]),
                      )
                    : undefined;
              const editedCount =
                editedArtifacts.length || submitted?.artifactEdits?.length || 0;
              return (
                <section key={q.id} className="min-w-0">
                  <p className="mb-1 text-xs font-medium text-muted-foreground">
                    {q.shortLabel}
                    {q.multiSelect ? " · Select multiple" : ""}
                  </p>
                  <div role="heading" aria-level={2} className={PROMPT_CLASS}>
                    <QuestionInlineMarkdown
                      content={q.prompt}
                      className={MARKDOWN_CLASS}
                    />
                  </div>
                  {q.details ? (
                    <div className="mt-1 text-[12.5px] leading-[1.45] text-muted-foreground max-md:pointer-coarse:text-sm [text-wrap:pretty]">
                      <QuestionDetailsMarkdown content={q.details} />
                    </div>
                  ) : null}
                  {q.artifacts?.length ? (
                    <QuestionArtifacts
                      artifacts={q.artifacts}
                      edits={artifactEdits}
                      readOnly
                      className="mt-2"
                    />
                  ) : null}
                  {q.options.length ? (
                    <ul
                      aria-label="Options offered"
                      className="mt-2 space-y-px"
                    >
                      {q.options.map((o) => (
                        <li key={o.value}>
                          <QuestionOptionRow
                            readOnly
                            checked={
                              submitted?.selected.includes(o.value) ?? false
                            }
                            label={o.label}
                            description={o.description}
                            multiSelect={q.multiSelect}
                          />
                          {o.preview ? (
                            <QuestionOptionPreview preview={o.preview} />
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  <div className="mt-3 space-y-2 rounded-md border border-border bg-background/50 p-3">
                    <p className="text-xs font-medium text-muted-foreground">
                      Your answer
                    </p>
                    {submitted?.selected.length ? (
                      <ul className="space-y-1 text-sm font-medium">
                        {submitted.selected.map((value) => (
                          <li key={value}>
                            <QuestionMentionText
                              text={
                                q.options.find((o) => o.value === value)
                                  ?.label ?? value
                              }
                            />
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {submitted?.freeText ? (
                      <p className="whitespace-pre-wrap break-words text-sm">
                        <QuestionMentionText text={submitted.freeText} />
                      </p>
                    ) : null}
                    {!submitted && answer ? (
                      <p className="whitespace-pre-wrap break-words text-sm">
                        <QuestionMentionText text={answer} />
                      </p>
                    ) : null}
                    {!submitted &&
                    annotation?.preview &&
                    !q.options.some((o) => o.preview === annotation.preview) ? (
                      <QuestionOptionPreview preview={annotation.preview} />
                    ) : null}
                    {attachments.length ? (
                      <ul
                        aria-label="Attached files"
                        className="flex flex-wrap gap-2"
                      >
                        {attachments.map((attachment, index) => (
                          <QuestionAttachment
                            key={`${attachment.projectId}:${attachment.path}:${index}`}
                            attachment={attachment}
                          />
                        ))}
                      </ul>
                    ) : null}
                    {!submitted?.selected.length &&
                    !submitted?.freeText &&
                    !answer &&
                    !attachments.length &&
                    editedCount > 0 ? (
                      <p className="text-sm">
                        {editedArtifacts.length === 1
                          ? `Edited ${editedArtifacts[0]!.title}`
                          : `Edited ${editedCount} ${editedCount === 1 ? "artifact" : "artifacts"}`}
                      </p>
                    ) : null}
                    {!submitted?.selected.length &&
                    !submitted?.freeText &&
                    !answer &&
                    !attachments.length &&
                    editedCount === 0 ? (
                      <p className="text-sm">
                        {unansweredLabel(record.status)}
                      </p>
                    ) : null}
                  </div>
                </section>
              );
            })}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** Settled rows, kept so a row that remounts (virtualized scrolling) reads nothing. */
const settledRows = new WeakMap<object, Map<string, QuestionHistory | null>>();

/** One cache for every row of this plugin client (useSdk is shared). */
function useSettledRows(): Map<string, QuestionHistory | null> {
  const sdk = useSdk();
  let rows = settledRows.get(sdk);
  if (!rows) {
    rows = new Map();
    settledRows.set(sdk, rows);
  }
  return rows;
}

/**
 * Narrows a `question_at` response to a question record. The same call serves
 * pull request and triage forms, whose records belong to their own cards.
 */
function parseQuestionHistory(raw: unknown): QuestionHistory | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as PendingInteractionHistory;
  return isPrApprovalHistory(record) ||
    isPrReviewHistory(record) ||
    isReviewTriageHistory(record)
    ? null
    : record;
}

/**
 * Whether a stored record can still change: only a pending question is
 * answered or dismissed later. An `unknown` outcome is how a question that
 * ended without one stays.
 */
const settles = (record: QuestionHistory) => record.status !== "pending";

/** A stored record with a result is the final answer, preferred to the payload's. */
const hasResult = (record: QuestionHistory) => Boolean(record.result);

/** BB owns the form row's position; the plugin renders only its saved body. */
export function QuestionHistoryInline({
  row,
  payload,
  Original,
}: PluginTimelineRendererProps) {
  const settled = useSettledRows();
  const saved = useTimelineHistoryLoader<QuestionHistory>({
    row,
    direct: questionResultRecord(payload, row.id, row.startedAt),
    parse: parseQuestionHistory,
    preferStoredResult: hasResult,
    settles,
    cache: settled,
    cacheKey: `${row.threadId}\n${row.id}`,
  });
  return saved ? <QuestionHistoryCard record={saved} /> : <Original />;
}
