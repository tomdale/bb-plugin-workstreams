import {
  deliveredCardHeader,
  markdownFence,
} from "../../domain/deliveredCard.ts";
import {
  MAX_OPTION_PREVIEW_LENGTH,
  type InteractionAnswer,
  type InteractionArtifact,
  type InteractionPayload,
  type InteractionQuestion,
  type InteractionResponse,
  type ToolInput,
  type ToolResult,
  type ToolResultAnnotation,
} from "./contracts.ts";
import { NOT_UNIQUE_MESSAGE } from "./tool-definition.ts";

export function validateToolInput(input: ToolInput): string | null {
  const prompts = input.questions.map((question) => question.question);
  if (new Set(prompts).size !== prompts.length) return NOT_UNIQUE_MESSAGE;
  for (const question of input.questions) {
    const labels = question.options.map((option) => option.label);
    if (new Set(labels).size !== labels.length) return NOT_UNIQUE_MESSAGE;
  }
  return null;
}

export const MAX_INTERACTION_PAYLOAD_BYTES = 60 * 1024;

export class PreviewTooLargeError extends Error {
  constructor(byteLength: number) {
    super(
      `The question content is too large to display (${byteLength} bytes, limit ${MAX_INTERACTION_PAYLOAD_BYTES}). Shorten the question details, artifacts, or option previews, and call the tool again.`,
    );
    this.name = "PreviewTooLargeError";
  }
}

function questionId(index: number): string {
  return `q${index}`;
}

function optionValue(index: number, optionIndex: number): string {
  return `${questionId(index)}o${optionIndex}`;
}

function normalizePreview(preview: string | undefined): string | undefined {
  if (preview === undefined) return undefined;
  const trimmed = preview.trim();
  if (trimmed.length === 0) return undefined;
  return trimmed.slice(0, MAX_OPTION_PREVIEW_LENGTH);
}

/** Artifact content stays exactly as written; only an empty path is dropped. */
function normalizeArtifact(
  artifact: NonNullable<ToolInput["questions"][number]["artifacts"]>[number],
): InteractionArtifact {
  const path = artifact.path?.trim();
  return {
    title: artifact.title,
    format: artifact.format,
    content: artifact.content,
    ...(path ? { path } : {}),
  };
}

export function buildInteractionPayload(input: ToolInput): InteractionPayload {
  return {
    questions: input.questions.map((question, index) => ({
      id: questionId(index),
      prompt: question.question,
      ...(question.details === undefined ? {} : { details: question.details }),
      ...(question.artifacts?.length
        ? { artifacts: question.artifacts.map(normalizeArtifact) }
        : {}),
      shortLabel: question.header,
      multiSelect: question.multiSelect,
      options: question.options.map((option, optionIndex) => {
        const preview = question.multiSelect
          ? undefined
          : normalizePreview(option.preview);
        return {
          value: optionValue(index, optionIndex),
          label: option.label,
          ...(option.description === undefined
            ? {}
            : { description: option.description }),
          ...(preview === undefined ? {} : { preview }),
        };
      }),
      allowFreeText: true,
    })),
  };
}

export function assertInteractionPayloadFits(
  payload: InteractionPayload,
): void {
  const byteLength = new TextEncoder().encode(JSON.stringify(payload)).length;
  if (byteLength > MAX_INTERACTION_PAYLOAD_BYTES) {
    throw new PreviewTooLargeError(byteLength);
  }
}

export function describeAnswers(
  payload: InteractionPayload,
  result: ToolResult,
): { title: string; detail: string; payload: ToolResult } {
  const entries = Object.entries(result.answers);
  const [first] = payload.questions;
  const title =
    payload.questions.length === 1 && first && entries[0]
      ? `Answered ${first.prompt} — ${entries[0][1] || "Attachment"}`
      : `Answered ${entries.length} of ${payload.questions.length} questions`;
  const detail = payload.questions
    .map((question) => {
      const answer = result.answers[question.prompt];
      const attachments = result.annotations?.[question.prompt]?.attachments;
      const attachmentSummary = attachments?.length
        ? `${attachments.length} attachment${attachments.length === 1 ? "" : "s"}`
        : null;
      return `- ${question.prompt} — ${answer || attachmentSummary || "no answer"}`;
    })
    .join("\n");
  return { title, detail, payload: result };
}

export function buildInteractionTitle(payload: InteractionPayload): string {
  const [first] = payload.questions;
  if (payload.questions.length === 1 && first) return first.shortLabel;
  return `${payload.questions.length} questions`;
}

function selectedOptions(
  question: InteractionQuestion,
  answer: InteractionAnswer,
) {
  return answer.selected.flatMap((value) => {
    const option = question.options.find(
      (candidate) => candidate.value === value,
    );
    return option === undefined ? [] : [option];
  });
}

function buildAnswerText(
  question: InteractionQuestion,
  answer: InteractionAnswer,
): string {
  const labels = selectedOptions(question, answer).map(
    (option) => option.label,
  );
  if (labels.length > 0) {
    const selectedText = labels.join(", ");
    return answer.freeText
      ? `${selectedText}; ${answer.freeText}`
      : selectedText;
  }
  if (answer.freeText) return answer.freeText;
  return "";
}

function buildAnnotation(
  question: InteractionQuestion,
  answer: InteractionAnswer,
): ToolResultAnnotation | null {
  const notes =
    answer.selected.length > 0 && answer.freeText !== undefined
      ? answer.freeText
      : undefined;
  const previews = selectedOptions(question, answer).flatMap((option) =>
    option.preview === undefined ? [] : [option.preview],
  );
  const preview = previews.length > 0 ? previews.join("\n\n") : undefined;
  const attachments = answer.attachments?.map((attachment) => ({
    type: attachment.type,
    projectId: attachment.projectId,
    path: attachment.path,
    name: attachment.name ?? attachment.path.split("/").at(-1) ?? "Attachment",
    ...(attachment.mimeType ? { mimeType: attachment.mimeType } : {}),
    ...(attachment.sizeBytes === undefined
      ? {}
      : { sizeBytes: attachment.sizeBytes }),
    ...(attachment.sourceProjectId
      ? { sourceProjectId: attachment.sourceProjectId }
      : {}),
    ...(attachment.sourcePath ? { sourcePath: attachment.sourcePath } : {}),
  }));
  if (
    notes === undefined &&
    preview === undefined &&
    (attachments === undefined || attachments.length === 0)
  )
    return null;
  return {
    ...(preview === undefined ? {} : { preview }),
    ...(notes === undefined ? {} : { notes }),
    ...(attachments === undefined || attachments.length === 0
      ? {}
      : { attachments }),
  };
}

export function buildToolResult(
  payload: InteractionPayload,
  response: InteractionResponse,
  answerProjectId?: string,
): ToolResult {
  const answers: Record<string, string> = {};
  const annotations: Record<string, ToolResultAnnotation> = {};
  let freeformResponse: string | undefined;
  for (const question of payload.questions) {
    const answer = response.answers[question.id];
    if (answer === undefined) continue;
    const text = buildAnswerText(question, answer);
    if (text.length === 0 && !answer.attachments?.length) continue;
    answers[question.prompt] = text;
    if (
      payload.questions.length === 1 &&
      answer.selected.length === 0 &&
      answer.freeText !== undefined
    ) {
      freeformResponse = answer.freeText;
    }
    const annotation = buildAnnotation(question, answer);
    if (annotation !== null) {
      annotations[question.prompt] = answerProjectId
        ? {
            ...annotation,
            attachments: annotation.attachments?.map((attachment) => ({
              ...attachment,
              projectId: answerProjectId,
            })),
          }
        : annotation;
    }
  }
  return {
    submission: response,
    questions: payload.questions.map((question) => ({
      question: question.prompt,
      ...(question.details === undefined ? {} : { details: question.details }),
      ...(question.artifacts?.length ? { artifacts: question.artifacts } : {}),
      header: question.shortLabel,
      options: question.options.map((option) => ({
        label: option.label,
        ...(option.description === undefined
          ? {}
          : { description: option.description }),
        ...(option.preview === undefined ? {} : { preview: option.preview }),
      })),
      multiSelect: question.multiSelect,
    })),
    answers,
    ...(freeformResponse === undefined ? {} : { response: freeformResponse }),
    ...(Object.keys(annotations).length > 0 ? { annotations } : {}),
  };
}

function indentBlock(text: string, prefix = "  "): string {
  return text
    .split("\n")
    .map((line) => `${prefix}${line}`)
    .join("\n");
}

/**
 * Compact agent-facing Markdown summary of an `AskUserQuestion` submission.
 * Omits echoed question definitions, details, artifacts, option lists,
 * previews, and raw form submission IDs; the full record lives in `ws_question`
 * and is hydrated on demand for the timeline receipt card.
 */
export function formatDeliveredQuestionMessage(
  id: string,
  payload: InteractionPayload,
  result: ToolResult,
): string {
  const answered = payload.questions.filter(
    (q) =>
      result.answers[q.prompt] !== undefined ||
      (result.annotations?.[q.prompt]?.attachments?.length ?? 0) > 0,
  );
  const labelCounts = new Map<string, number>();
  for (const q of answered) {
    const key = q.shortLabel.trim();
    if (key) labelCounts.set(key, (labelCounts.get(key) ?? 0) + 1);
  }
  const lines: string[] = [deliveredCardHeader("AskUserQuestion", id), ""];
  for (const q of answered) {
    const short = q.shortLabel.trim();
    const label = short && labelCounts.get(short) === 1 ? short : q.prompt;
    const submissionAnswer = result.submission?.answers[q.id];
    const annotation = result.annotations?.[q.prompt];
    const selectedLabels = submissionAnswer
      ? selectedOptions(q, submissionAnswer).map((o) => o.label)
      : [];
    const attachments = annotation?.attachments ?? [];
    const attachedSuffix =
      attachments.length > 0
        ? ` (attached: ${attachments.map((a) => a.name).join(", ")})`
        : "";
    if (selectedLabels.length > 0) {
      lines.push(`- ${label}: ${selectedLabels.join(", ")}${attachedSuffix}`);
      if (annotation?.notes) {
        if (annotation.notes.includes("\n")) {
          lines.push("  Notes:");
          lines.push(indentBlock(annotation.notes, "    "));
        } else {
          lines.push(`  Notes: ${annotation.notes}`);
        }
      }
    } else {
      const answer = result.answers[q.prompt] ?? "";
      if (!answer) {
        lines.push(`- ${label}:${attachedSuffix || " (no text)"}`);
      } else if (answer.includes("\n")) {
        lines.push(`- ${label}:${attachedSuffix}`);
        lines.push(indentBlock(markdownFence(answer), "  "));
      } else {
        lines.push(`- ${label}: ${answer}${attachedSuffix}`);
      }
    }
  }
  return lines.join("\n");
}
