import type { CheckResult } from "../../domain/postTurn/document.ts";
import { CHECK, Glyph, MARK_CLASS } from "../recap/marks.tsx";

export type { CheckResult };

export type StatusShape = {
  word: string;
  path: string;
  dashed?: boolean;
  tone: string;
};

const SUCCESS = "text-(--ws-complete-text)";
const FAILURE = "text-(--ws-failed-text)";
const NEEDS_YOU = "text-(--ws-needs-input-text)";
const MUTED = "text-muted-foreground";

const CROSS = "M4.5 4.5 11.5 11.5 M11.5 4.5 4.5 11.5";
const DASH = "M4.5 8H11.5";
const RING = "M8 3.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 1 0 0-9Z";
const RING_SLASH = `${RING} M4.8 11.2 11.2 4.8`;

export const CHECK_STATUS: Record<CheckResult, StatusShape> = {
  passed: { word: "Passed", path: CHECK, tone: SUCCESS },
  failed: { word: "Failed", path: CROSS, tone: FAILURE },
  skipped: { word: "Skipped", path: DASH, tone: MUTED },
  blocked: { word: "Blocked", path: RING_SLASH, tone: NEEDS_YOU },
  untested: { word: "Untested", path: RING, dashed: true, tone: MUTED },
};

export const SECONDARY_CLASS = "text-[12px] leading-[18px]";

export const reportsFailure = (status: string): boolean =>
  status === "failed" || status === "blocked";

export function StatusMark({ status }: { status: StatusShape }) {
  return (
    <span aria-hidden="true" className={`flex ${status.tone}`}>
      <Glyph path={status.path} className={MARK_CLASS} dashed={status.dashed} />
    </span>
  );
}

export function StatusWord({ status }: { status: StatusShape }) {
  return (
    <span className={`text-[11px] font-medium leading-[17.6px] ${status.tone}`}>
      {status.word}
    </span>
  );
}

function encodedFilePath(path: string): string | null {
  try {
    return path.split("/").map(encodeURIComponent).join("/");
  } catch {
    return null;
  }
}

/** Resolve literal file paths; only explicit absolute locations can select host files outside the workspace. */
export function evidenceFilePath(
  location: string,
  root: string | null,
): string | null {
  if (
    /[\u0000-\u001f]/.test(location) ||
    location.startsWith("//") ||
    /^[a-z][\w+.-]*:/i.test(location)
  )
    return null;
  const absolute = location.startsWith("/")
    ? location
    : root !== null
      ? `${root.replace(/\/+$/, "")}/${location}`
      : null;
  const encoded = absolute ? encodedFilePath(absolute) : null;
  if (!encoded || !encoded.startsWith("/")) return null;
  try {
    const resolved = decodeURIComponent(new URL(`file://${encoded}`).pathname);
    if (!location.startsWith("/")) {
      const base = root === null ? null : evidenceFilePath(root, null);
      if (
        !base ||
        (resolved !== base &&
          !resolved.startsWith(`${base.replace(/\/$/, "")}/`))
      )
        return null;
    }
    return resolved;
  } catch {
    return null;
  }
}
