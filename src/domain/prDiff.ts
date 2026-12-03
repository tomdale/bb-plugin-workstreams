/**
 * Pure line- and word-level diff helpers for pull request approval reviews
 * (comparing proposed updates against the live PR on GitHub, and comparing
 * inline user edits against the agent's original proposal).
 */

export type DiffLineKind = "context" | "add" | "remove";

export interface DiffLine {
  kind: DiffLineKind;
  text: string;
}

export interface DiffSpan {
  kind: DiffLineKind;
  text: string;
}

function splitLines(text: string): string[] {
  if (text.length === 0) return [];
  return text.replace(/\r\n/g, "\n").split("\n");
}

/**
 * Computes a line-level diff between `before` and `after` using LCS dynamic
 * programming, falling back to a whole-block replacement on very large inputs
 * so rendering stays bounded in O(1) memory.
 */
export function computeLineDiff(before: string, after: string): DiffLine[] {
  if (before === after) {
    return splitLines(after).map((text) => ({ kind: "context", text }));
  }
  const a = splitLines(before);
  const b = splitLines(after);
  if (a.length === 0) return b.map((text) => ({ kind: "add", text }));
  if (b.length === 0) return a.map((text) => ({ kind: "remove", text }));

  // Trim shared prefix and suffix first so small edits in large bodies stay tiny.
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);
  const prefixLines: DiffLine[] = a
    .slice(0, prefix)
    .map((text) => ({ kind: "context", text }));
  const suffixLines: DiffLine[] =
    suffix > 0
      ? a.slice(a.length - suffix).map((text) => ({ kind: "context", text }))
      : [];

  // Guard DP table size (at most ~250k cells).
  if (midA.length * midB.length > 250_000) {
    return [
      ...prefixLines,
      ...midA.map((text): DiffLine => ({ kind: "remove", text })),
      ...midB.map((text): DiffLine => ({ kind: "add", text })),
      ...suffixLines,
    ];
  }

  const m = midA.length;
  const n = midB.length;
  const width = n + 1;
  const dp = new Uint32Array((m + 1) * width);
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      dp[i * width + j] =
        midA[i] === midB[j]
          ? dp[(i + 1) * width + (j + 1)]! + 1
          : Math.max(dp[(i + 1) * width + j]!, dp[i * width + (j + 1)]!);
    }
  }

  const middle: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (midA[i] === midB[j]) {
      middle.push({ kind: "context", text: midA[i]! });
      i += 1;
      j += 1;
    } else if (dp[(i + 1) * width + j]! >= dp[i * width + (j + 1)]!) {
      middle.push({ kind: "remove", text: midA[i]! });
      i += 1;
    } else {
      middle.push({ kind: "add", text: midB[j]! });
      j += 1;
    }
  }
  while (i < m) {
    middle.push({ kind: "remove", text: midA[i]! });
    i += 1;
  }
  while (j < n) {
    middle.push({ kind: "add", text: midB[j]! });
    j += 1;
  }

  return [...prefixLines, ...middle, ...suffixLines];
}

/**
 * Formats a unified diff patch suitable for BB's `experimental_Diff` viewer,
 * with `contextLines` lines of surrounding context around each changed hunk.
 * Returns `null` when `before === after`.
 */
export function buildUnifiedDiff(
  before: string,
  after: string,
  path = "PULL_REQUEST.md",
  contextLines = 3,
): string | null {
  if (before === after) return null;
  const lines = computeLineDiff(before, after);
  const changedIndexes: number[] = [];
  lines.forEach((line, index) => {
    if (line.kind !== "context") changedIndexes.push(index);
  });
  if (changedIndexes.length === 0) return null;

  // Group nearby changes into hunks separated by at most 2 * contextLines.
  const hunks: Array<{ start: number; end: number }> = [];
  for (const index of changedIndexes) {
    const start = Math.max(0, index - contextLines);
    const end = Math.min(lines.length - 1, index + contextLines);
    const previous = hunks.at(-1);
    if (previous && start <= previous.end + 1) {
      previous.end = Math.max(previous.end, end);
    } else {
      hunks.push({ start, end });
    }
  }

  // Precompute 1-based line numbers in old/new files at each diff entry.
  const oldNums: number[] = [];
  const newNums: number[] = [];
  let oldLine = 1;
  let newLine = 1;
  for (const line of lines) {
    oldNums.push(oldLine);
    newNums.push(newLine);
    if (line.kind !== "add") oldLine += 1;
    if (line.kind !== "remove") newLine += 1;
  }

  const out: string[] = [
    `diff --git a/${path} b/${path}`,
    `--- a/${path}`,
    `+++ b/${path}`,
  ];

  for (const hunk of hunks) {
    const slice = lines.slice(hunk.start, hunk.end + 1);
    const oldCount = slice.filter((line) => line.kind !== "add").length;
    const newCount = slice.filter((line) => line.kind !== "remove").length;
    const oldStart =
      oldCount === 0
        ? Math.max(0, oldNums[hunk.start]! - 1)
        : oldNums[hunk.start]!;
    const newStart =
      newCount === 0
        ? Math.max(0, newNums[hunk.start]! - 1)
        : newNums[hunk.start]!;
    out.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`);
    for (const line of slice) {
      const prefix =
        line.kind === "add" ? "+" : line.kind === "remove" ? "-" : " ";
      out.push(`${prefix}${line.text}`);
    }
  }

  return `${out.join("\n")}\n`;
}

/**
 * Computes a word-level inline diff for single-line strings such as PR titles,
 * merging adjacent spans of the same kind.
 */
export function computeWordDiff(before: string, after: string): DiffSpan[] {
  if (before === after)
    return before ? [{ kind: "context", text: before }] : [];
  const a = before.match(/\S+|\s+/g) ?? [];
  const b = after.match(/\S+|\s+/g) ?? [];
  const m = a.length;
  const n = b.length;
  if (m * n > 20_000) {
    return [
      ...(before ? [{ kind: "remove" as const, text: before }] : []),
      ...(after ? [{ kind: "add" as const, text: after }] : []),
    ];
  }

  const width = n + 1;
  const dp = new Uint32Array((m + 1) * width);
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      dp[i * width + j] =
        a[i] === b[j]
          ? dp[(i + 1) * width + (j + 1)]! + 1
          : Math.max(dp[(i + 1) * width + j]!, dp[i * width + (j + 1)]!);
    }
  }

  const raw: DiffSpan[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      raw.push({ kind: "context", text: a[i]! });
      i += 1;
      j += 1;
    } else if (dp[(i + 1) * width + j]! >= dp[i * width + (j + 1)]!) {
      raw.push({ kind: "remove", text: a[i]! });
      i += 1;
    } else {
      raw.push({ kind: "add", text: b[j]! });
      j += 1;
    }
  }
  while (i < m) {
    raw.push({ kind: "remove", text: a[i]! });
    i += 1;
  }
  while (j < n) {
    raw.push({ kind: "add", text: b[j]! });
    j += 1;
  }

  const merged: DiffSpan[] = [];
  for (const span of raw) {
    const previous = merged.at(-1);
    if (previous && previous.kind === span.kind) {
      previous.text += span.text;
    } else {
      merged.push({ ...span });
    }
  }
  return merged;
}
