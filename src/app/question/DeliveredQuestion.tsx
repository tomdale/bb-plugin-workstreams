import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useRpc, useSdk } from "@get-bb/plugin-sdk/app";
import {
  deliveredCardId,
  hasCompactDeliveredCardPrefix,
  isCompactDeliveredCardMessage,
} from "../../domain/deliveredCard.ts";
import type { RpcContract } from "../../server/contract.ts";
import {
  deliveredQuestionResult,
  DELIVERED_QUESTION_PREFIX,
  RECOVERED_QUESTION_PREFIX,
  questionResultRecordFromParsed,
} from "../../server/questions/history.ts";
import {
  DELIVERED_PR_APPROVAL_PREFIX,
  deliveredPrApprovalResult,
  prApprovalResultRecordFromParsed,
} from "../../server/prApproval/history.ts";
import {
  DELIVERED_PR_REVIEW_PREFIX,
  deliveredPrReviewResult,
  prReviewResultRecord,
} from "../../server/prReview/history.ts";
import {
  DELIVERED_REVIEW_TRIAGE_PREFIX,
  deliveredReviewTriageResult,
  reviewTriageResultRecord,
} from "../../server/reviewTriage/history.ts";
import {
  isPrApprovalHistory,
  isPrReviewHistory,
  isReviewTriageHistory,
  type PendingInteractionHistory,
} from "../../server/questions/pending-contracts.ts";
import { QuestionHistoryCard } from "./QuestionHistory.tsx";
import { PrApprovalHistoryCard } from "../prApproval/PrApprovalHistory.tsx";
import { PrReviewHistoryCard } from "../prReview/PrReviewHistory.tsx";
import { ReviewTriageHistoryCard } from "../reviewTriage/ReviewTriageHistory.tsx";
import { historySignature } from "../prReview/pr-review-state.ts";
import { historySignature as triageHistorySignature } from "../reviewTriage/review-triage-state.ts";
import {
  changedSubtreesMatch,
  mutationTargetElement,
} from "../mutationRecords.ts";

const prefixes = [
  DELIVERED_QUESTION_PREFIX,
  RECOVERED_QUESTION_PREFIX,
  DELIVERED_PR_APPROVAL_PREFIX,
  DELIVERED_PR_REVIEW_PREFIX,
  DELIVERED_REVIEW_TRIAGE_PREFIX,
];
// Some prefixes end in a blank line that DOM text omits: BB's collapsed
// preview shows only the first line, and `textContent` joins Markdown
// paragraphs with nothing between them.
const domPrefixes = prefixes.map((prefix) => prefix.trimEnd());
function isTransport(text: string) {
  return (
    isCompactDeliveredCardMessage(text) ||
    domPrefixes.some((prefix) => text.startsWith(prefix))
  );
}
function hasTransport(text: string) {
  return (
    hasCompactDeliveredCardPrefix(text) ||
    domPrefixes.some((prefix) => text.includes(prefix))
  );
}
/** Puts back the whitespace a prefix ends with when DOM text dropped it. */
function withPrefixSeparator(text: string): string {
  for (const prefix of prefixes) {
    const lead = prefix.trimEnd();
    if (text.startsWith(lead) && !text.startsWith(prefix))
      return prefix + text.slice(lead.length).trimStart();
  }
  return text;
}

// BB's retained user-input row key carries its thread and event sequence.
function retainedUserSeed(row: HTMLElement) {
  return /(?:^|:)([^:]+):user-seed:(\d+)(?:-(\d+))?$/.exec(
    row.dataset.timelineRowId ?? "",
  );
}

// BB names assistant timeline rows `<thread>:assistant:<key>` and operation
// rows `<thread>:op:<key>` (or prefixes either id under a delegation).
// Delivered answers are user/generated rows, never assistant replies or
// operations; reasoning (`op:reasoning:<key>`) renders Markdown that can quote
// a transport prefix.
function isNonDeliveryRow(row: HTMLElement): boolean {
  const rowId = row.dataset.timelineRowId ?? "";
  return (
    rowId.includes(":assistant:") ||
    rowId.includes(":op:") ||
    row.querySelector(":scope > [data-ws-post-turn-anchor]") !== null
  );
}

// A wrapper around nested rows has their text as its own; the nested row
// hosts the card, so the wrapper never conceals the turn or delegation row
// around it.
function containsNestedRow(host: HTMLElement): boolean {
  return host.querySelector("[data-timeline-row-id]") !== null;
}

// Inline phrasing, code, quotes, headings, lists, and plugin portals never
// host a delivered transport message; matching them hides prose that merely
// quotes a transport prefix.
const NON_DELIVERY_HOST_SELECTOR = [
  "[data-ws-delivered-anchor]",
  "[data-ws-post-turn-anchor]",
  "[data-ws-post-turn-debug-anchor]",
  "code",
  "pre",
  "blockquote",
  "a",
  "em",
  "strong",
  "span",
  "ul",
  "ol",
  "li",
  "td",
  "th",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "button",
].join(", ");

const QUOTED_PREFIX_SELECTOR = "code, pre, blockquote, a, em, strong, li";

const PROSE_BLOCK_SELECTOR =
  "p, h1, h2, h3, h4, h5, h6, ul, ol, pre, blockquote, hr";

function firstNonWhitespaceTextNode(root: HTMLElement): Text | null {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.textContent && /\S/.test(node.textContent)) {
      return node as Text;
    }
  }
  return null;
}

function hasOutsideProse(row: HTMLElement, host: HTMLElement): boolean {
  for (const block of row.querySelectorAll<HTMLElement>(PROSE_BLOCK_SELECTOR)) {
    if (block.closest("[data-timeline-row-id]") !== row) continue;
    if (block.closest("[data-ws-delivered-anchor]")) continue;
    if (block === host || host.contains(block) || block.contains(host))
      continue;
    if (block.textContent && /\S/.test(block.textContent)) return true;
  }
  return false;
}

function isQuotedOrEmbeddedHost(row: HTMLElement, host: HTMLElement): boolean {
  const firstText = firstNonWhitespaceTextNode(host);
  if (firstText?.parentElement?.closest(QUOTED_PREFIX_SELECTOR)) return true;
  return hasOutsideProse(row, host);
}

/** User and generated delivery messages have no plugin renderer slot. */
export function deliveredCardRecord(
  text: string,
): PendingInteractionHistory | null {
  const trimmed = withPrefixSeparator(text.trimStart());
  const triage = deliveredReviewTriageResult(trimmed);
  if (triage) return reviewTriageResultRecord(triage, null);
  const review = deliveredPrReviewResult(trimmed);
  if (review) return prReviewResultRecord(review, null);
  const pr = deliveredPrApprovalResult(trimmed);
  if (pr) return prApprovalResultRecordFromParsed(pr, "delivered", null);
  const question = deliveredQuestionResult(trimmed);
  return question
    ? questionResultRecordFromParsed(question, "delivered", null)
    : null;
}

/** What a mounted card writes to `data-ws-question-result`, for duplicate checks. */
function recordSignature(
  record: PendingInteractionHistory | null,
): string | null {
  if (!record) return null;
  if (isReviewTriageHistory(record)) return triageHistorySignature(record);
  if (isPrReviewHistory(record)) return historySignature(record);
  return JSON.stringify(record.result);
}

type Target = {
  host: HTMLElement;
  row: HTMLElement;
  duplicate: boolean;
  anchor: HTMLElement;
  text: string;
  record: PendingInteractionHistory | null;
  signature: string | null;
  preview: boolean;
  scope: HTMLElement | null;
};

function syncSourceConcealment(target: Target) {
  const concealed = target.record !== null || target.preview;
  target.row.classList.toggle("ws-delivered-question-row", concealed);
  target.host.classList.toggle("ws-delivered-question-source", concealed);
}

function scopeForRow(row: HTMLElement): HTMLElement | null {
  let scope = row.closest<HTMLElement>("[data-timeline-row-list]");
  // Forms and recovered inputs can be in different turn groups.
  while (scope?.parentElement?.closest("[data-timeline-row-list]")) {
    scope = scope.parentElement.closest("[data-timeline-row-list]");
  }
  return scope ?? row.parentElement;
}

export function DeliveredQuestionCards() {
  const sdk = useSdk();
  const rpc = useRpc<RpcContract>();
  const [targets, setTargets] = useState<Target[]>([]);
  useEffect(() => {
    const mounted = new Map<HTMLElement, Target>();
    const byRow = new Map<HTMLElement, Target>();
    const byAnchor = new Map<HTMLElement, Target>();
    const byScope = new Map<HTMLElement, Set<Target>>();
    const pendingRows = new Set<HTMLElement>();
    const pendingScopes = new Set<HTMLElement>();
    let scheduled = false;
    let active = true;
    let changed = false;
    type LookupOutcome =
      | { status: "found"; record: PendingInteractionHistory }
      | { status: "not-delivered" }
      | { status: "unavailable" };
    const originals = new Map<string, Promise<LookupOutcome>>();
    const storedRecords = new Map<string, Promise<LookupOutcome>>();
    /**
     * Rows whose text quotes a transport prefix without hosting a card, by the
     * text length they were searched at. Searching one walks every descendant,
     * so a row that only quotes the prefix is searched again only once its
     * text changes.
     */
    const quoting = new WeakMap<HTMLElement, number>();
    /** Row text the observer already read, for the scan it schedules. */
    const pendingText = new Map<HTMLElement, string>();

    const publish = () => {
      setTargets([...mounted.values()].map((target) => ({ ...target })));
    };
    const setRecord = (
      target: Target,
      record: PendingInteractionHistory | null,
    ) => {
      target.record = record;
      target.signature = recordSignature(record);
    };
    const updateScope = (target: Target, affected: Set<HTMLElement>) => {
      const next = scopeForRow(target.row);
      if (target.scope === next) {
        if (next) affected.add(next);
        return;
      }
      if (target.scope) {
        affected.add(target.scope);
        const previous = byScope.get(target.scope);
        previous?.delete(target);
        if (!previous?.size) byScope.delete(target.scope);
      }
      target.scope = next;
      if (next) {
        affected.add(next);
        let scoped = byScope.get(next);
        if (!scoped) {
          scoped = new Set();
          byScope.set(next, scoped);
        }
        scoped.add(target);
      }
    };
    const removeTarget = (target: Target, affected: Set<HTMLElement>) => {
      target.anchor.remove();
      target.host.classList.remove("ws-delivered-question-source");
      target.row.classList.remove(
        "ws-delivered-question-row",
        "ws-delivered-question-duplicate",
      );
      mounted.delete(target.host);
      byRow.delete(target.row);
      byAnchor.delete(target.anchor);
      if (target.scope) {
        affected.add(target.scope);
        const scoped = byScope.get(target.scope);
        scoped?.delete(target);
        if (!scoped?.size) byScope.delete(target.scope);
      }
      changed = true;
    };
    const schedule = (
      rows: Iterable<HTMLElement> = [],
      scopes: Iterable<HTMLElement> = [],
    ) => {
      for (const row of rows) pendingRows.add(row);
      for (const scope of scopes) pendingScopes.add(scope);
      if (scheduled || (!pendingRows.size && !pendingScopes.size)) return;
      scheduled = true;
      queueMicrotask(() => scan(pendingRows, pendingScopes));
    };
    const applyLookupOutcome = (
      targetsToUpdate: Target[],
      outcome: LookupOutcome,
    ) => {
      if (!active || outcome.status === "unavailable") return;
      const affected = new Set<HTMLElement>();
      let didChange = false;
      if (outcome.status === "found") {
        for (const current of targetsToUpdate) {
          setRecord(current, outcome.record);
          syncSourceConcealment(current);
          if (current.scope) affected.add(current.scope);
          didChange = true;
        }
      } else {
        // The server or retained event proved this row is not a delivered card
        // (e.g. a user message that quoted a transport prefix or fake card ID).
        for (const current of targetsToUpdate) {
          if (current.record !== null) continue;
          quoting.set(current.row, (current.row.textContent ?? "").length);
          removeTarget(current, affected);
          didChange = true;
        }
      }
      if (!didChange) return;
      publish();
      if (affected.size) schedule([], affected);
    };
    const readStoredRecord = (target: Target): boolean => {
      const card = deliveredCardId(target.text);
      if (!card) return false;
      const existing = storedRecords.get(card.id);
      if (existing) {
        void existing.then((outcome) => {
          if (mounted.get(target.host) !== target) return;
          applyLookupOutcome([target], outcome);
        });
        return true;
      }
      const request: Promise<LookupOutcome> = rpc
        .call("question_record", { id: card.id })
        .then((record) =>
          record
            ? ({ status: "found", record } as const)
            : ({ status: "not-delivered" } as const),
        )
        .catch(() => ({ status: "unavailable" as const }));
      storedRecords.set(card.id, request);
      void request.then((outcome) => {
        const matching = [...mounted.values()].filter(
          (current) => deliveredCardId(current.text)?.id === card.id,
        );
        if (matching.length) applyLookupOutcome(matching, outcome);
      });
      return true;
    };
    const readOriginal = (target: Target) => {
      const rowId = target.row.dataset.timelineRowId ?? "";
      const match = retainedUserSeed(target.row);
      if (!match) return;
      const existing = originals.get(rowId);
      if (existing) {
        void existing.then((outcome) => {
          if (mounted.get(target.host) !== target) return;
          applyLookupOutcome([target], outcome);
        });
        return;
      }
      const threadId = match[1]!;
      const seq = Number(match[2]);
      const groupIndex = Number(match[3] ?? 0);
      const request = sdk.threads.events
        .list({
          threadId,
          types: ["client/turn/requested"],
          afterSeq: String(seq - 1),
          beforeSeq: String(seq + 1),
          limit: "1",
          order: "asc",
        })
        .then((events) => {
          let sawSeq = false;
          for (const event of events) {
            if (event.type !== "client/turn/requested" || event.seq !== seq)
              continue;
            sawSeq = true;
            const groups = (event.data.inputGroups ?? [event.data.input ?? []])
              .map((group) =>
                group.filter((part) => part.visibility !== "agent-only"),
              )
              .filter((group) =>
                group.some(
                  (part) => part.type !== "text" || part.text.length > 0,
                ),
              );
            for (const part of groups[groupIndex] ?? []) {
              const record =
                part.type === "text" ? deliveredCardRecord(part.text) : null;
              if (record) return { status: "found" as const, record };
            }
          }
          return sawSeq
            ? { status: "not-delivered" as const }
            : { status: "unavailable" as const };
        })
        .catch(() => ({ status: "unavailable" as const }));
      originals.set(rowId, request);
      void request.then((outcome) => {
        // A virtualized row may have unmounted while its event was loading.
        const matching = [...mounted.values()].filter(
          (current) => current.row.dataset.timelineRowId === rowId,
        );
        if (matching.length) applyLookupOutcome(matching, outcome);
      });
    };
    const scan = (
      rows: Iterable<HTMLElement>,
      scopes: Iterable<HTMLElement>,
    ) => {
      scheduled = false;
      if (!active) return;
      const dirtyRows = [...rows];
      const affected = new Set(scopes);
      const texts = new Map(pendingText);
      pendingRows.clear();
      pendingScopes.clear();
      pendingText.clear();
      changed = false;

      for (const row of dirtyRows) {
        let target = byRow.get(row);
        if (
          target &&
          (!target.host.isConnected ||
            !row.isConnected ||
            isNonDeliveryRow(row) ||
            target.host.closest(NON_DELIVERY_HOST_SELECTOR) !== null ||
            containsNestedRow(target.host) ||
            isQuotedOrEmbeddedHost(row, target.host))
        ) {
          removeTarget(target, affected);
          target = undefined;
        }
        if (target) {
          updateScope(target, affected);
          const text = (target.host.textContent ?? "").trimStart();
          if (text !== target.text) {
            const card = deliveredCardId(text);
            const record = card ? null : deliveredCardRecord(text);
            const isClippedPreview =
              !card &&
              !record &&
              isTransport(text) &&
              (text.endsWith("…") || text.endsWith("..."));
            const canReadOriginal =
              !card &&
              isTransport(text) &&
              retainedUserSeed(target.row) !== null;
            if (!card && !record && !isClippedPreview && !canReadOriginal) {
              removeTarget(target, affected);
              target = undefined;
            } else {
              target.text = text;
              setRecord(target, record);
              // A retained row stays visible until its exact event yields a
              // card.
              target.preview = isClippedPreview && !canReadOriginal;
              syncSourceConcealment(target);
              if (!readStoredRecord(target)) readOriginal(target);
              changed = true;
            }
          }
        }
        if (
          target ||
          !row.isConnected ||
          isNonDeliveryRow(row) ||
          row.querySelector(":scope > [data-ws-delivered-anchor]")
        )
          continue;
        const rowText = texts.get(row) ?? row.textContent ?? "";
        // Most timeline mutations are ordinary prose. Check the aggregate row
        // before enumerating every descendant looking for a transport host.
        if (!hasTransport(rowText) || quoting.get(row) === rowText.length)
          continue;
        // Match an element whose own text begins with the transport prefix.
        // The card lives directly in the row, outside clipped message bodies.
        const candidates = Array.from(
          row.querySelectorAll<HTMLElement>("*"),
        ).reverse();
        for (const host of candidates) {
          if (
            host.closest("[data-timeline-row-id]") !== row ||
            host.closest(NON_DELIVERY_HOST_SELECTOR) ||
            mounted.has(host)
          )
            continue;
          const text = (host.textContent ?? "").trimStart();
          if (!isTransport(text)) continue;
          if (containsNestedRow(host)) continue;
          if (isQuotedOrEmbeddedHost(row, host)) continue;
          const card = deliveredCardId(text);
          const record = card ? null : deliveredCardRecord(text);
          // BB's collapsed generated-message preview clips legacy delivered
          // JSON, so it cannot produce a complete card until the row is
          // expanded. Compact delivered messages carry their card ID on line 1
          // and hydrate directly from SQLite via RPC even when clipped.
          const isClippedPreview =
            !card &&
            !record &&
            isTransport(text) &&
            (text.endsWith("…") || text.endsWith("..."));
          // User-message Markdown can strip JSON escapes or rewrite its text.
          // Retained rows have an exact event to read even without an ellipsis.
          const canReadOriginal = !card && retainedUserSeed(row) !== null;
          if (!card && !record && !isClippedPreview && !canReadOriginal)
            continue;
          const anchor = document.createElement("div");
          anchor.dataset.wsDeliveredAnchor = "";
          row.append(anchor);
          target = {
            host,
            row,
            anchor,
            text,
            record,
            signature: recordSignature(record),
            duplicate: false,
            preview: isClippedPreview && !canReadOriginal,
            scope: null,
          };
          // A retained source, clipped or malformed, stays visible unless its
          // exact event or RPC record yields a card. Clipped legacy previews
          // on rows with no retained event keep their expansion fallback.
          syncSourceConcealment(target);
          mounted.set(host, target);
          byRow.set(row, target);
          byAnchor.set(anchor, target);
          updateScope(target, affected);
          if (!readStoredRecord(target)) readOriginal(target);
          changed = true;
          break;
        }
        if (target) quoting.delete(row);
        else quoting.set(row, rowText.length);
      }

      for (const scope of affected) {
        const scoped = byScope.get(scope);
        if (!scope.isConnected || !scoped?.size) continue;
        const signatures = new Set<string>();
        for (const card of scope.querySelectorAll<HTMLElement>(
          "[data-ws-question-result]",
        )) {
          if (
            !card.closest("[data-ws-delivered-anchor]") &&
            card.dataset.wsQuestionResult
          )
            signatures.add(card.dataset.wsQuestionResult);
        }
        for (const target of scoped) {
          const duplicate =
            !!target.signature && signatures.has(target.signature);
          if (target.duplicate !== duplicate) {
            target.duplicate = duplicate;
            target.row.classList.toggle(
              "ws-delivered-question-duplicate",
              duplicate,
            );
            changed = true;
          }
        }
      }
      if (changed) publish();
    };
    const scopeForElement = (element: Element | null) => {
      const row = element?.closest<HTMLElement>("[data-timeline-row-id]");
      return row ? scopeForRow(row) : null;
    };
    const observer = new MutationObserver((records) => {
      const rows = new Set<HTMLElement>();
      const scopes = new Set<HTMLElement>();
      const touched = new Set<HTMLElement>();
      // Duplicate cards and anchors matter only once a card is mounted.
      const tracking = mounted.size > 0;
      for (const record of records) {
        const element = mutationTargetElement(record);
        if (
          tracking &&
          (record.attributeName === "data-ws-question-result" ||
            element?.closest("[data-ws-question-result]") ||
            changedSubtreesMatch(record, "[data-ws-question-result]"))
        ) {
          const scope = scopeForElement(element);
          if (scope) scopes.add(scope);
        }
        const row = element?.closest<HTMLElement>("[data-timeline-row-id]");
        if (row) touched.add(row);
        for (const node of record.addedNodes) {
          if (!(node instanceof Element)) continue;
          if (node.matches("[data-timeline-row-id]")) {
            touched.add(node as HTMLElement);
          } else if (node.firstElementChild) {
            for (const row of node.querySelectorAll<HTMLElement>(
              "[data-timeline-row-id]",
            ))
              touched.add(row);
          }
        }
        if (!tracking) continue;
        for (const node of record.removedNodes) {
          if (!(node instanceof Element)) continue;
          if (node.matches("[data-timeline-row-id]")) {
            const target = byRow.get(node as HTMLElement);
            if (target) {
              rows.add(target.row);
              if (target.scope) scopes.add(target.scope);
            }
          }
          // A removed parent can carry several virtualized rows. Only removed
          // subtrees are searched, and only for anchors this component added.
          const anchors = node.matches("[data-ws-delivered-anchor]")
            ? [node]
            : Array.from(
                node.querySelectorAll<HTMLElement>(
                  "[data-ws-delivered-anchor]",
                ),
              );
          for (const anchor of anchors) {
            const target = byAnchor.get(anchor as HTMLElement);
            if (target) {
              rows.add(target.row);
              if (target.scope) scopes.add(target.scope);
            }
          }
        }
      }
      // A streaming row reports one record per chunk. Read each row's text
      // once per delivery, whatever number of records name it.
      for (const row of touched) {
        const target = byRow.get(row);
        if (target) {
          rows.add(row);
          if (target.scope) scopes.add(target.scope);
          continue;
        }
        if (isNonDeliveryRow(row)) continue;
        const text = row.textContent ?? "";
        if (!hasTransport(text) || quoting.get(row) === text.length) continue;
        rows.add(row);
        pendingText.set(row, text);
      }
      if (rows.size || scopes.size) schedule(rows, scopes);
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["data-ws-question-result"],
    });
    scan(document.querySelectorAll<HTMLElement>("[data-timeline-row-id]"), []);
    return () => {
      active = false;
      observer.disconnect();
      for (const { host, row, anchor } of mounted.values()) {
        row.classList.remove(
          "ws-delivered-question-row",
          "ws-delivered-question-duplicate",
        );
        host.classList.remove("ws-delivered-question-source");
        anchor.remove();
      }
    };
  }, [sdk, rpc]);
  return (
    <>
      {targets.map(({ host, anchor, record, duplicate, preview }, index) =>
        createPortal(
          duplicate ? null : record ? (
            isReviewTriageHistory(record) ? (
              <ReviewTriageHistoryCard record={record} />
            ) : isPrReviewHistory(record) ? (
              <PrReviewHistoryCard record={record} />
            ) : isPrApprovalHistory(record) ? (
              <PrApprovalHistoryCard record={record} />
            ) : (
              <QuestionHistoryCard record={record} />
            )
          ) : preview ? (
            <button
              type="button"
              className="ws-delivered-question-preview"
              onClick={() => host.click()}
            >
              Expand to view the question and answer
            </button>
          ) : null,
          anchor,
          String(index),
        ),
      )}
    </>
  );
}
