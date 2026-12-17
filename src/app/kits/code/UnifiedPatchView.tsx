import { useMemo } from "react";
import { cn } from "@/lib/utils";

/** Shared monospace `<pre>` styling for code and fallback patch views. */
export const PLAIN_CODE_CLASS =
  "m-0 w-full py-1.5 font-mono text-[12px] leading-[1.55] text-foreground [font-variant-ligatures:none]";

export type PatchLine =
  | { kind: "hunk"; text: string }
  | {
      kind: "add" | "remove" | "context";
      text: string;
      oldLine: number | null;
      newLine: number | null;
    };

/**
 * Parses a unified patch into display lines. Inside a hunk every line is
 * content, so a removed SQL comment (`--- note`) or an added `+++` line is
 * not mistaken for a file header; header lines are skipped only between
 * hunks, once the hunk header's line counts are used up.
 */
export function parsePatch(patch: string): PatchLine[] {
  const out: PatchLine[] = [];
  let oldLine = 0;
  let newLine = 0;
  let oldLeft = 0;
  let newLeft = 0;
  for (const raw of patch.replace(/\r\n/g, "\n").split("\n")) {
    const inHunk = oldLeft > 0 || newLeft > 0;
    if (raw.startsWith("diff --git")) {
      oldLeft = 0;
      newLeft = 0;
      continue;
    }
    if (
      !inHunk &&
      (raw.startsWith("--- ") ||
        raw.startsWith("+++ ") ||
        raw.startsWith("index "))
    )
      continue;
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/.exec(raw);
    if (hunk) {
      oldLine = Number(hunk[1]);
      oldLeft = hunk[2] === undefined ? 1 : Number(hunk[2]);
      newLine = Number(hunk[3]);
      newLeft = hunk[4] === undefined ? 1 : Number(hunk[4]);
      out.push({ kind: "hunk", text: raw });
      continue;
    }
    if (raw.startsWith("\\")) continue;
    if (raw.startsWith("+")) {
      out.push({ kind: "add", text: raw.slice(1), oldLine: null, newLine });
      newLine += 1;
      newLeft = Math.max(0, newLeft - 1);
    } else if (raw.startsWith("-")) {
      out.push({ kind: "remove", text: raw.slice(1), oldLine, newLine: null });
      oldLine += 1;
      oldLeft = Math.max(0, oldLeft - 1);
    } else if (out.length > 0) {
      out.push({
        kind: "context",
        text: raw.startsWith(" ") ? raw.slice(1) : raw,
        oldLine,
        newLine,
      });
      oldLine += 1;
      newLine += 1;
      oldLeft = Math.max(0, oldLeft - 1);
      newLeft = Math.max(0, newLeft - 1);
    }
  }
  while (out.at(-1)?.kind === "context" && out.at(-1)?.text === "") out.pop();
  return out;
}

/**
 * Lightweight unified patch `<pre>` fallback used when the host BB version
 * does not supply `experimental_Diff`.
 */
export function PatchFallbackView({
  patch,
  showHunks = false,
  className,
}: {
  patch: string;
  showHunks?: boolean;
  className?: string;
}) {
  const lines = useMemo(() => {
    const parsed = parsePatch(patch);
    return showHunks ? parsed : parsed.filter((line) => line.kind !== "hunk");
  }, [patch, showHunks]);

  return (
    <pre className={cn(PLAIN_CODE_CLASS, "min-w-0 overflow-x-auto", className)}>
      {lines.map((line, index) => (
        <span
          key={index}
          className={cn(
            "block px-3",
            line.kind === "hunk" && "bg-muted/40 text-muted-foreground",
            line.kind === "add" &&
              "bg-[color-mix(in_oklab,var(--ws-complete)_12%,transparent)] text-(--ws-complete-text)",
            line.kind === "remove" &&
              "bg-[color-mix(in_oklab,var(--ws-failed)_12%,transparent)] text-(--ws-failed-text)",
          )}
        >
          {line.kind === "hunk"
            ? line.text
            : `${line.kind === "add" ? "+ " : line.kind === "remove" ? "- " : "  "}${line.text}`}
        </span>
      ))}
    </pre>
  );
}
