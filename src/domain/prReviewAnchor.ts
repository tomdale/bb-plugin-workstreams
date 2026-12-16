/**
 * Pure pull request diff-hunk parsing and comment-target validation shared by
 * the server (before opening a review card) and the app UI.
 *
 * GitHub accepts a line comment only when every anchored line lies within a
 * single diff hunk on its declared side, and a file comment only when the file
 * is changed in the pull request's diff. Minor off-by-a-few-lines range spills
 * past a hunk edge can be trimmed safely when the comment carries no GitHub
 * suggestion block; everything else is reported as a conflict with the exact
 * valid hunk ranges so the agent can fix it before the user starts reviewing.
 */

/** Maximum lines trimmed from a partially-overlapping range automatically. */
export const MAX_AUTO_CLAMP_LINES = 3;

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
const SUGGESTION_FENCE = /^(`{3,}|~{3,})suggestion[^\n]*\n[\s\S]*?^\1[ \t]*$/m;

export type DiffSide = "LEFT" | "RIGHT";

export type LineCommentTarget = {
  kind: "line";
  path: string;
  side: DiffSide;
  line: number;
  startLine?: number;
  startSide?: DiffSide;
};

export type ReviewCommentTarget =
  LineCommentTarget | { kind: "file"; path: string } | { kind: "review_body" };

export interface ReviewCommentLike {
  target: ReviewCommentTarget;
  body: string;
}

export interface ReviewCodeDiffLike {
  patch: string | null;
  commentable: {
    LEFT: readonly number[];
    RIGHT: readonly number[];
  };
  error?: string;
}

export interface DiffHunk {
  LEFT: number[];
  RIGHT: number[];
  leftRow: ReadonlyMap<number, number>;
  rightRow: ReadonlyMap<number, number>;
}

/** Normalizes a line target's start and end lines into ascending order. */
export function normalizedRange(target: LineCommentTarget): {
  line: number;
  side: DiffSide;
  startLine?: number;
  startSide?: DiffSide;
} {
  const { line, side, startLine, startSide = side } = target;
  if (startLine === undefined || line === startLine) return { line, side };
  return startLine < line
    ? { line, side, startLine, startSide }
    : { line: startLine, side: startSide, startLine: line, startSide: side };
}

/** Parses every `@@` hunk in a unified diff into its commentable lines and row order. */
export function parsePatchHunks(patch: string): DiffHunk[] {
  const hunks: DiffHunk[] = [];
  let left = 0;
  let right = 0;
  let rowIndex = 0;
  let current: {
    LEFT: number[];
    RIGHT: number[];
    leftRow: Map<number, number>;
    rightRow: Map<number, number>;
  } | null = null;

  for (const row of patch.split("\n")) {
    const match = HUNK_HEADER.exec(row);
    if (match) {
      left = Number(match[1]);
      right = Number(match[3]);
      rowIndex = 0;
      current = {
        LEFT: [],
        RIGHT: [],
        leftRow: new Map(),
        rightRow: new Map(),
      };
      hunks.push(current);
      continue;
    }
    if (!current || row.startsWith("\\")) continue;
    switch (row[0]) {
      case " ":
        current.LEFT.push(left);
        current.leftRow.set(left, rowIndex);
        current.RIGHT.push(right);
        current.rightRow.set(right, rowIndex);
        left += 1;
        right += 1;
        rowIndex += 1;
        break;
      case "-":
        current.LEFT.push(left);
        current.leftRow.set(left, rowIndex);
        left += 1;
        rowIndex += 1;
        break;
      case "+":
        current.RIGHT.push(right);
        current.rightRow.set(right, rowIndex);
        right += 1;
        rowIndex += 1;
        break;
      default:
        current = null;
    }
  }
  return hunks;
}

/** Synthesizes contiguous-run hunks when only flat commentable line lists are available. */
function hunksFromLineLists(
  commentable: ReviewCodeDiffLike["commentable"],
): DiffHunk[] {
  const hunks: DiffHunk[] = [];
  for (const side of ["LEFT", "RIGHT"] as const) {
    const sorted = [...new Set(commentable[side])].sort((a, b) => a - b);
    let run: number[] = [];
    const flush = () => {
      if (run.length === 0) return;
      const map = new Map<number, number>();
      run.forEach((line, index) => map.set(line, index));
      hunks.push(
        side === "LEFT"
          ? { LEFT: run, RIGHT: [], leftRow: map, rightRow: new Map() }
          : { LEFT: [], RIGHT: run, leftRow: new Map(), rightRow: map },
      );
      run = [];
    };
    for (const line of sorted) {
      if (run.length > 0 && line !== run[run.length - 1]! + 1) flush();
      run.push(line);
    }
    flush();
  }
  return hunks;
}

/** Returns patch hunks when `code.patch` contains `@@` headers, falling back to `code.commentable`. */
export function hunksFromCode(
  code: Pick<ReviewCodeDiffLike, "patch" | "commentable">,
): DiffHunk[] {
  const parsed = code.patch ? parsePatchHunks(code.patch) : [];
  if (parsed.length > 0) return parsed;
  if (code.commentable.LEFT.length > 0 || code.commentable.RIGHT.length > 0)
    return hunksFromLineLists(code.commentable);
  return [];
}

/** Whether the comment body contains a GitHub `suggestion` fenced block. */
export function hasSuggestionBlock(body: string): boolean {
  return SUGGESTION_FENCE.test(body.replace(/\r\n?/g, "\n"));
}

/** Whether two commit SHAs (possibly abbreviated) refer to the same commit. */
export function headsMatch(requested: string, current: string): boolean {
  const a = requested.trim().toLowerCase();
  const b = current.trim().toLowerCase();
  if (!a || !b) return false;
  return b.startsWith(a) || a.startsWith(b);
}

/** Formats sorted line numbers into compact ranges such as `7–13, 18–24`. */
export function formatLineRanges(lines: readonly number[]): string {
  const sorted = [...new Set(lines)].sort((a, b) => a - b);
  if (sorted.length === 0) return "";
  const ranges: string[] = [];
  let start = sorted[0]!;
  let end = start;
  for (let i = 1; i < sorted.length; i += 1) {
    const next = sorted[i]!;
    if (next === end + 1) {
      end = next;
    } else {
      ranges.push(start === end ? `${start}` : `${start}–${end}`);
      start = next;
      end = next;
    }
  }
  ranges.push(start === end ? `${start}` : `${start}–${end}`);
  return ranges.join(", ");
}

function rowOf(
  hunk: DiffHunk,
  side: DiffSide,
  line: number,
): number | undefined {
  return side === "LEFT" ? hunk.leftRow.get(line) : hunk.rightRow.get(line);
}

/**
 * Whether GitHub accepts `target` against `hunks`: a single line lies on its
 * side in some hunk, and a multi-line range has both endpoints in the same
 * hunk in order.
 */
export function isTargetCommentableInHunks(
  target: LineCommentTarget,
  hunks: readonly DiffHunk[],
): boolean {
  const range = normalizedRange(target);
  const { startLine } = range;
  if (startLine === undefined) {
    return hunks.some(
      (hunk) => rowOf(hunk, range.side, range.line) !== undefined,
    );
  }
  const startSide = range.startSide ?? range.side;
  return hunks.some((hunk) => {
    const startRow = rowOf(hunk, startSide, startLine);
    const endRow = rowOf(hunk, range.side, range.line);
    return startRow !== undefined && endRow !== undefined && startRow <= endRow;
  });
}

function nearestLine(line: number, lines: readonly number[]): number | null {
  let best: number | null = null;
  for (const candidate of lines) {
    if (
      best === null ||
      Math.abs(candidate - line) < Math.abs(best - line) ||
      (Math.abs(candidate - line) === Math.abs(best - line) && candidate < best)
    )
      best = candidate;
  }
  return best;
}

/**
 * Trims a multi-line, same-side range to the single hunk it overlaps, when at
 * most `maxTrim` lines are shed (unlimited when omitted). Returns null when
 * the range is single-line, cross-side, overlaps zero or multiple hunks, or
 * exceeds `maxTrim`.
 */
export function clampRangeToHunk<T extends LineCommentTarget>(
  target: T,
  hunks: readonly DiffHunk[],
  maxTrim?: number,
): T | null {
  if (target.startLine === undefined || target.startLine === target.line)
    return null;
  if (target.startSide !== undefined && target.startSide !== target.side)
    return null;
  const lo = Math.min(target.startLine, target.line);
  const hi = Math.max(target.startLine, target.line);
  const overlapping: Array<{ hunk: DiffHunk; lines: number[] }> = [];
  for (const hunk of hunks) {
    const lines = hunk[target.side].filter((n) => n >= lo && n <= hi);
    if (lines.length > 0) overlapping.push({ hunk, lines });
  }
  if (overlapping.length !== 1) return null;
  const { lines } = overlapping[0]!;
  const clampedStart = lines[0]!;
  const clampedEnd = lines[lines.length - 1]!;
  const trimmed = clampedStart - lo + (hi - clampedEnd);
  if (trimmed === 0) return null;
  if (maxTrim !== undefined && trimmed > maxTrim) return null;
  const { startLine: _startLine, startSide: _startSide, ...base } = target;
  return (
    clampedStart === clampedEnd
      ? { ...base, line: clampedEnd }
      : {
          ...base,
          startLine: clampedStart,
          line: clampedEnd,
          ...(target.startSide ? { startSide: target.startSide } : {}),
        }
  ) as T;
}

function describeLines(target: LineCommentTarget): string {
  if (target.startLine !== undefined && target.startLine !== target.line) {
    return `lines ${Math.min(target.startLine, target.line)}–${Math.max(target.startLine, target.line)}`;
  }
  return `line ${target.line}`;
}

export type CommentTargetResolution =
  | { status: "valid" }
  | { status: "skipped" }
  | {
      status: "adjusted";
      target: LineCommentTarget;
      reason: string;
    }
  | { status: "conflict"; reason: string };

/**
 * Checks a comment target against the file's diff (`code`) before a review
 * card opens. Trims minor off-by-a-few-lines range spills past a hunk edge
 * when no suggestion block is present; returns a concrete conflict otherwise.
 */
export function resolveCommentTarget(
  comment: ReviewCommentLike,
  code: ReviewCodeDiffLike,
  options?: { maxAutoTrim?: number },
): CommentTargetResolution {
  const { target } = comment;
  if (target.kind === "review_body") return { status: "valid" };
  if (code.error || code.patch === null) return { status: "skipped" };

  const patchNonEmpty = code.patch.trim().length > 0;
  if (target.kind === "file") {
    return patchNonEmpty
      ? { status: "valid" }
      : {
          status: "conflict",
          reason: `File "${target.path}" is not changed in this pull request's diff, so GitHub cannot accept a file comment there. Use target.kind "review_body" or check the file path.`,
        };
  }

  const hunks = hunksFromCode(code);
  if (isTargetCommentableInHunks(target, hunks)) return { status: "valid" };

  const sideLines = hunks.flatMap((h) => h[target.side]);
  const otherSide: DiffSide = target.side === "RIGHT" ? "LEFT" : "RIGHT";
  const otherSideLines = hunks.flatMap((h) => h[otherSide]);

  if (!patchNonEmpty && sideLines.length === 0 && otherSideLines.length === 0) {
    return {
      status: "conflict",
      reason: `File "${target.path}" is not changed in this pull request's diff, so GitHub cannot accept a line or file comment there. Use target.kind "review_body" or check the file path.`,
    };
  }

  if (sideLines.length === 0) {
    const otherNote =
      otherSideLines.length > 0
        ? ` Only ${otherSide} lines are commentable (${formatLineRanges(otherSideLines)}).`
        : "";
    return {
      status: "conflict",
      reason: `${target.path} has no commentable ${target.side} lines in this pull request's diff.${otherNote} Use${otherSideLines.length > 0 ? ` side "${otherSide}",` : ""} target.kind "file", or "review_body".`,
    };
  }

  const maxAutoTrim = options?.maxAutoTrim ?? MAX_AUTO_CLAMP_LINES;
  const isRange =
    target.startLine !== undefined && target.startLine !== target.line;

  if (isRange && (target.startSide ?? target.side) === target.side) {
    const lo = Math.min(target.startLine!, target.line);
    const hi = Math.max(target.startLine!, target.line);
    const overlappingHunks = hunks.filter((h) =>
      h[target.side].some((n) => n >= lo && n <= hi),
    );

    if (overlappingHunks.length > 1) {
      const ranges = overlappingHunks
        .map((h) => formatLineRanges(h[target.side]))
        .join("; ");
      return {
        status: "conflict",
        reason: `${target.path} ${describeLines(target)} (${target.side}) span multiple diff hunks (${ranges}); GitHub requires a multi-line comment to stay within one hunk. Narrow the range to a single hunk, or use target.kind "file" or "review_body".`,
      };
    }

    if (overlappingHunks.length === 1) {
      const hunkRange = formatLineRanges(overlappingHunks[0]![target.side]);
      if (hasSuggestionBlock(comment.body)) {
        const clamped = clampRangeToHunk(target, hunks);
        const clampedText = clamped
          ? ` (in-diff overlap: ${describeLines(clamped)})`
          : "";
        return {
          status: "conflict",
          reason: `${target.path} ${describeLines(target)} (${target.side}) extend outside diff hunk ${hunkRange}, and the comment contains a suggestion block so the range cannot be trimmed automatically${clampedText}. Update both comment.target and the suggestion block to stay inside ${hunkRange}.`,
        };
      }
      const clamped = clampRangeToHunk(target, hunks, maxAutoTrim);
      if (clamped) {
        return {
          status: "adjusted",
          target: clamped,
          reason: `Adjusted comment target on ${target.path} from ${describeLines(target)} to ${describeLines(clamped)} to stay within diff hunk ${hunkRange}.`,
        };
      }
    }
  }

  const nearest = nearestLine(target.line, sideLines);
  const nearestNote = nearest !== null ? ` (nearest: ${nearest})` : "";
  return {
    status: "conflict",
    reason: `${target.path} ${describeLines(target)} (${target.side}) ${isRange ? "are not all" : "is not"} in this pull request's diff. Commentable ${target.side} lines: ${formatLineRanges(sideLines)}${nearestNote}. Update comment.target to a commentable line or range, or change target.kind to "file" or "review_body".`,
  };
}
