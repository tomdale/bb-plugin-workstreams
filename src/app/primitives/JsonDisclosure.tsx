import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import {
  Disclosure,
  DisclosureContent,
  DisclosureTrigger,
} from "../Disclosure.tsx";
import { CopyButton } from "./CopyButton.tsx";

function JsonDisclosureBody({
  label,
  value,
}: {
  label: string;
  value: unknown;
}) {
  const formatted = useMemo(() => JSON.stringify(value, null, 2), [value]);
  return (
    <pre
      aria-label={label}
      className="m-0 max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border/60 bg-background/70 p-2.5 font-mono text-[11px] leading-4 text-foreground"
    >
      {formatted}
    </pre>
  );
}

/**
 * Collapsible formatted JSON block with a built-in Copy button for diagnostic
 * and inspector panels. Serializes `value` lazily only while opened (or copied)
 * and animates open and closed via `Disclosure`.
 */
export function JsonDisclosure({
  label,
  value,
  defaultOpen = false,
  className,
}: {
  label: string;
  value: unknown;
  defaultOpen?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <Disclosure
      open={open}
      onOpenChange={setOpen}
      className={cn(
        "flex min-w-0 flex-col border-t border-border/50 pt-2",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <DisclosureTrigger
          chevronClassName="text-current"
          className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground hover:text-foreground"
        >
          <span>{label}</span>
        </DisclosureTrigger>
        {open ? (
          <CopyButton
            variant="outline"
            getText={() => JSON.stringify(value, null, 2)}
          />
        ) : null}
      </div>
      <DisclosureContent className="pt-1.5">
        <JsonDisclosureBody label={label} value={value} />
      </DisclosureContent>
    </Disclosure>
  );
}
