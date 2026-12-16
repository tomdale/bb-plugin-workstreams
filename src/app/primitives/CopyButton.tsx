import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { writeClipboard } from "../clipboard.ts";

export type CopyButtonVariant = "ghost" | "outline";
export type CopyButtonSize = "xs" | "sm";

/**
 * Clipboard helper hook that copies via BB's `writeClipboard` (with browser
 * fallback) and exposes a transient `copied` flag that cleans up on unmount.
 */
export function useCopyFeedback(durationMs = 1_500): {
  copied: boolean;
  copy: (text: string) => Promise<boolean>;
} {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    },
    [],
  );

  const copy = useCallback(
    async (text: string): Promise<boolean> => {
      const ok = await writeClipboard(text);
      if (!ok) return false;
      setCopied(true);
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        setCopied(false);
      }, durationMs);
      return true;
    },
    [durationMs],
  );

  return { copied, copy };
}

const VARIANT_CLASS: Record<CopyButtonVariant, string> = {
  ghost:
    "rounded px-1.5 py-0.5 text-muted-foreground hover:bg-state-hover hover:text-foreground",
  outline:
    "rounded border border-border/70 px-2 text-muted-foreground hover:bg-state-hover hover:text-foreground",
};

const SIZE_CLASS: Record<CopyButtonSize, string> = {
  xs: "h-6 text-[11px] leading-4",
  sm: "h-7 text-xs leading-4",
};

/**
 * Standardized Copy / Copied button using BB's clipboard bridge and transient
 * Check feedback.
 */
export function CopyButton({
  text,
  getText,
  label = "Copy",
  copiedLabel = "Copied",
  variant = "ghost",
  size = "xs",
  iconOnly = false,
  disabled = false,
  className,
  "aria-label": ariaLabel,
}: {
  /** Static text to copy; use `getText` for lazily serialized payloads (e.g. JSON). */
  text?: string;
  getText?: () => string;
  label?: string;
  copiedLabel?: string;
  variant?: CopyButtonVariant;
  size?: CopyButtonSize;
  iconOnly?: boolean;
  disabled?: boolean;
  className?: string;
  "aria-label"?: string;
}) {
  const { copied, copy } = useCopyFeedback();

  const handleClick = () => {
    const payload = getText ? getText() : (text ?? "");
    void copy(payload);
  };

  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={
        ariaLabel ?? (iconOnly ? (copied ? copiedLabel : label) : undefined)
      }
      onClick={handleClick}
      className={cn(
        "inline-flex shrink-0 cursor-pointer items-center gap-1 font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default disabled:opacity-50",
        VARIANT_CLASS[variant],
        variant === "outline" ? SIZE_CLASS[size] : "text-[11px] leading-4",
        className,
      )}
    >
      <Icon
        name={copied ? "Check" : "Copy"}
        aria-hidden
        className="size-3 shrink-0"
      />
      {iconOnly ? null : <span>{copied ? copiedLabel : label}</span>}
    </button>
  );
}
