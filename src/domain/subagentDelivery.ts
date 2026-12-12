export type SubagentEnvelope = {
  runId: string;
  threadId: string;
  title: string;
  status: string;
  error: string;
  output: string;
};

export type SubagentBatchMemberEnvelope = {
  runId: string;
  threadId: string | null;
  title: string;
  status: string;
  error: string;
  output: string;
};

export type SubagentBatchEnvelope = {
  batchId: string;
  title: string;
  summary: string;
  members: SubagentBatchMemberEnvelope[];
};

const title = '"(?:[^"\\\\]|\\\\.)*"';
const runId = "([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})";
const completed = new RegExp(
  `^Subagent (${title}) \\(${runId}\\) (completed|failed|killed|timed-out)\\.`,
);
const memberHeader = new RegExp(
  `^Subagent (${title}) \\(${runId}\\) (completed|failed|killed|timed-out|detached)\\.`,
);
const returned = new RegExp(
  `^The user returned control of subagent (${title}) \\(${runId}\\)\\.`,
);
const footer =
  /\nFull transcript: @thread:(thr_[a-z0-9]+)(?:\nResume it with subagent_resume\([^\n]*\)[^\n]*)?$/;
const memberFooter =
  /\nFull transcript: (?:@thread:(thr_[a-z0-9]+)|none)(?:\nResume it with subagent_resume\([^\n]*\)[^\n]*)?$/;
const batchHeader = new RegExp(
  `^Subagent batch (${title}) \\(${runId}\\) settled: ([^\\n]+)\\.`,
);

export function subagentEnvelope(text: string): SubagentEnvelope | null {
  const completion = completed.exec(text);
  const header = completion ?? returned.exec(text);
  const transcript = footer.exec(text.trimEnd());
  if (!header || !transcript || transcript.index < header[0].length)
    return null;
  const separator = text.indexOf("\n", header[0].length);
  if (separator === -1 || separator > transcript.index) return null;
  let decodedTitle: unknown;
  try {
    decodedTitle = JSON.parse(header[1]!);
  } catch {
    return null;
  }
  if (typeof decodedTitle !== "string") return null;
  return {
    title: decodedTitle,
    runId: header[2]!,
    status: header[3] ?? "returned",
    error: completion ? text.slice(header[0].length, separator).trim() : "",
    threadId: transcript[1]!,
    output:
      separator === transcript.index
        ? ""
        : text.slice(separator + 1, transcript.index),
  };
}

function subagentSectionEnvelope(
  text: string,
): SubagentBatchMemberEnvelope | null {
  const trimmed = text.trim();
  const header = memberHeader.exec(trimmed);
  const transcript = memberFooter.exec(trimmed);
  if (!header || !transcript || transcript.index < header[0].length)
    return null;
  const separator = trimmed.indexOf("\n", header[0].length);
  if (separator === -1 || separator > transcript.index) return null;
  let decodedTitle: unknown;
  try {
    decodedTitle = JSON.parse(header[1]!);
  } catch {
    return null;
  }
  if (typeof decodedTitle !== "string") return null;
  return {
    title: decodedTitle,
    runId: header[2]!,
    status: header[3]!,
    error: trimmed.slice(header[0].length, separator).trim(),
    threadId: transcript[1] ?? null,
    output:
      separator === transcript.index
        ? ""
        : trimmed.slice(separator + 1, transcript.index),
  };
}

export type SubagentBatchHeader = {
  batchId: string;
  title: string;
  summary: string;
};

export function subagentBatchHeader(text: string): SubagentBatchHeader | null {
  const trimmed = text.trim();
  const header = batchHeader.exec(trimmed);
  if (!header) return null;
  let decodedTitle: unknown;
  try {
    decodedTitle = JSON.parse(header[1]!);
  } catch {
    return null;
  }
  if (typeof decodedTitle !== "string") return null;
  return {
    batchId: header[2]!,
    title: decodedTitle,
    summary: header[3]!.trim(),
  };
}

export function subagentBatchEnvelope(
  text: string,
): SubagentBatchEnvelope | null {
  const trimmed = text.trim();
  const parsedHeader = subagentBatchHeader(trimmed);
  if (!parsedHeader) return null;
  const { batchId, title: decodedTitle, summary } = parsedHeader;
  const markerRe = new RegExp(
    `(?:^|\\n)\\[subagent batch ${batchId} member (\\d+)/(\\d+)\\]\\n(?=Subagent ")`,
    "g",
  );
  const markers: Array<{
    index: number;
    end: number;
    member: number;
    total: number;
  }> = [];
  for (const match of trimmed.matchAll(markerRe)) {
    markers.push({
      index: match.index!,
      end: match.index! + match[0].length,
      member: Number(match[1]),
      total: Number(match[2]),
    });
  }
  if (markers.length < 2) return null;
  const expectedTotal = markers[0]!.total;
  if (expectedTotal !== markers.length) return null;

  const members: SubagentBatchMemberEnvelope[] = [];
  for (let i = 0; i < markers.length; i++) {
    const marker = markers[i]!;
    if (marker.member !== i + 1 || marker.total !== expectedTotal) return null;
    const sectionEnd =
      i + 1 < markers.length ? markers[i + 1]!.index : trimmed.length;
    const sectionText = trimmed.slice(marker.end, sectionEnd);
    const parsed = subagentSectionEnvelope(sectionText);
    if (!parsed) return null;
    members.push(parsed);
  }

  return { batchId, title: decodedTitle, summary, members };
}

export function isSubagentDelivery(text: string): boolean {
  return (
    subagentEnvelope(text) !== null || subagentBatchEnvelope(text) !== null
  );
}
