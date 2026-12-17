import {
  deliveredCardHeader,
  markdownFence,
} from "../../domain/deliveredCard.ts";
import {
  MAX_OPTION_PREVIEW_LENGTH,
  isArtifactEditable,
  type InteractionAnswer,
  type InteractionArtifact,
  type InteractionPayload,
  type InteractionQuestion,
  type InteractionResponse,
  type ToolInput,
  type ToolResult,
  type ToolResultAnnotation,
  type ToolResultEditedArtifact,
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

function resolveEditedArtifacts(
  question: InteractionQuestion,
  answer: InteractionAnswer,
): ToolResultEditedArtifact[] {
  const artifacts = question.artifacts;
  const rawEdits = answer.artifactEdits;
  if (!artifacts?.length || !rawEdits?.length) return [];
  const byIndex = new Map<number, string>();
  for (const edit of rawEdits) {
    const artifact = artifacts[edit.index];
    if (!artifact || !isArtifactEditable(artifact)) continue;
    if (edit.content === artifact.content || edit.content.trim().length === 0) {
      byIndex.delete(edit.index);
      continue;
    }
    byIndex.set(edit.index, edit.content);
  }
  return [...byIndex.entries()]
    .sort(([a], [b]) => a - b)
    .map(([index, content]) => {
      const original = artifacts[index]!;
      return {
        index,
        title: original.title,
        format: original.format,
        ...(original.path ? { path: original.path } : {}),
        content,
        originalContent: original.content,
      };
    });
}

function buildAnnotation(
  question: InteractionQuestion,
  answer: InteractionAnswer,
  editedArtifacts: ToolResultEditedArtifact[],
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
    editedArtifacts.length === 0 &&
    (attachments === undefined || attachments.length === 0)
  )
    return null;
  return {
    ...(preview === undefined ? {} : { preview }),
    ...(notes === undefined ? {} : { notes }),
    ...(editedArtifacts.length === 0 ? {} : { editedArtifacts }),
    ...(attachments === undefined || attachments.length === 0
      ? {}
      : { attachments }),
  };
}

export function buildToolResult(
  payload: InteractionPayload,
  response: InteractionResponse,
): ToolResult {
  const answers: Record<string, string> = {};
  const annotations: Record<string, ToolResultAnnotation> = {};
  let freeformResponse: string | undefined;
  for (const question of payload.questions) {
    const answer = response.answers[question.id];
    if (answer === undefined) continue;
    const editedArtifacts = resolveEditedArtifacts(question, answer);
    const text = buildAnswerText(question, answer);
    if (
      text.length === 0 &&
      !answer.attachments?.length &&
      editedArtifacts.length === 0
    )
      continue;
    answers[question.prompt] = text;
    if (
      payload.questions.length === 1 &&
      answer.selected.length === 0 &&
      answer.freeText !== undefined
    ) {
      freeformResponse = answer.freeText;
    }
    const annotation = buildAnnotation(question, answer, editedArtifacts);
    if (annotation !== null) {
      annotations[question.prompt] = annotation;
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

function appendEditedArtifacts(
  lines: string[],
  edits: readonly ToolResultEditedArtifact[],
): void {
  for (const edit of edits) {
    const pathSuffix =
      edit.path && edit.path !== edit.title ? ` (${edit.path})` : "";
    lines.push(
      `  Edited artifact "${edit.title}"${pathSuffix} (use this exact text):`,
    );
    const lang = edit.format === "markdown" ? "markdown" : "";
    lines.push(indentBlock(markdownFence(edit.content, lang), "    "));
  }
}

/**
 * Compact agent-facing Markdown summary of an `AskUserQuestion` submission.
 * Omits echoed question definitions, details, unchanged artifacts, option
 * lists, previews, and raw form submission IDs; user-edited artifacts are
 * included verbatim, and the full record lives in `ws_question` and is
 * hydrated on demand for the timeline receipt card.
 */
export function formatDeliveredQuestionMessage(
  id: string,
  payload: InteractionPayload,
  result: ToolResult,
): string {
  const answered = payload.questions.filter(
    (q) =>
      result.answers[q.prompt] !== undefined ||
      (result.annotations?.[q.prompt]?.attachments?.length ?? 0) > 0 ||
      (result.annotations?.[q.prompt]?.editedArtifacts?.length ?? 0) > 0,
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
    const editedArtifacts = annotation?.editedArtifacts ?? [];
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
      if (editedArtifacts.length > 0) {
        appendEditedArtifacts(lines, editedArtifacts);
      }
    } else {
      const answer = result.answers[q.prompt] ?? "";
      if (!answer) {
        const fallback =
          attachedSuffix ||
          (editedArtifacts.length > 0 ? " (edited artifact)" : " (no text)");
        lines.push(`- ${label}:${fallback}`);
      } else if (answer.includes("\n")) {
        lines.push(`- ${label}:${attachedSuffix}`);
        lines.push(indentBlock(markdownFence(answer), "  "));
      } else {
        lines.push(`- ${label}: ${answer}${attachedSuffix}`);
      }
      if (editedArtifacts.length > 0) {
        appendEditedArtifacts(lines, editedArtifacts);
      }
    }
  }
  return lines.join("\n");
}
