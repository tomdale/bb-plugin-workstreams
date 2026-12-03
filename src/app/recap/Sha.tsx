import { createContext, useContext, useEffect, useState } from "react";
import { experimental_copyToClipboard as copyToClipboard } from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import { Hint } from "../Hint.tsx";
import { INLINE_LINK_CLASS } from "./marks.tsx";

/**
 * Opens a commit in BB's side-panel Commit tab. Returns true when accepted;
 * false lets `<Sha>` fall back to copying the hash.
 */
export type CommitOpener = (sha: string) => boolean;

export const CommitOpenerContext = createContext<CommitOpener | null>(null);

async function copySha(sha: string): Promise<boolean> {
  if (typeof copyToClipboard === "function") {
    try {
      return await copyToClipboard({ text: sha });
    } catch {
      // Fall back to the browser clipboard outside a live BB host.
    }
  }
  try {
    await navigator.clipboard?.writeText(sha);
    return Boolean(navigator.clipboard?.writeText);
  } catch {
    return false;
  }
}

/**
 * A commit hash, shortened to 7 characters. When a workspace is available,
 * renders as an inline link that opens the commit in BB's Commit side-panel
 * tab; otherwise renders as a neutral copyable monospace token.
 */
export function Sha({ sha }: { sha: string }) {
  const openCommit = useContext(CommitOpenerContext);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1_200);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = () => {
    void copySha(sha).then((ok) => {
      if (ok) setCopied(true);
    });
  };

  const short = sha.slice(0, 7);

  if (openCommit) {
    return (
      <Hint label={copied ? "Copied" : `Open commit ${short}`} side="top">
        <button
          type="button"
          aria-label={`Open commit ${sha}`}
          onClick={() => {
            if (!openCommit(sha)) copy();
          }}
          className={`inline cursor-pointer font-mono text-[0.923em] ${INLINE_LINK_CLASS} focus-visible:rounded-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring`}
        >
          {short}
        </button>
      </Hint>
    );
  }

  return (
    <Hint label={copied ? "Copied" : `Copy ${sha}`} side="top">
      <button
        type="button"
        aria-label={`Copy commit ${sha}`}
        onClick={copy}
        className="group/sha inline-flex cursor-pointer items-baseline gap-0.5 font-mono text-[0.923em] text-foreground/80 transition-colors hover:text-foreground focus-visible:rounded-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        <span>{short}</span>
        <Icon
          name={copied ? "Check" : "Copy"}
          aria-hidden
          className="size-[0.9em] shrink-0 self-center opacity-50 transition-opacity group-hover/sha:opacity-90"
        />
      </button>
    </Hint>
  );
}
