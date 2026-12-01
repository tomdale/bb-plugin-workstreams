import { createContext, useContext, useState } from "react";
import { cn } from "@/lib/utils";
import { Icon } from "@/components/ui/icon";

/** The user's hash colors; null fields use the theme's default tints. */
export type HashColorPrefs = { digits: string | null; letters: string | null };
export const NO_HASH_COLORS: HashColorPrefs = { digits: null, letters: null };
export const HashColors = createContext<HashColorPrefs>(NO_HASH_COLORS);

/**
 * A commit hash, shortened to 7 characters, in two faint tints that set
 * letters apart from digits rather than styling it as a link. Clicking copies
 * the full hash.
 */
export function Sha({ sha }: { sha: string }) {
  const [copied, setCopied] = useState(false);
  const colors = useContext(HashColors);
  return (
    <button
      type="button"
      title={copied ? "Copied" : `Copy ${sha}`}
      aria-label={`Copy commit ${sha}`}
      onClick={() => {
        void navigator.clipboard?.writeText(sha).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        });
      }}
      className={cn(
        "group/sha inline-flex cursor-pointer items-baseline gap-0.5 font-mono text-[0.923em]",
        !colors.digits && "text-(--ws-hash-digits)",
      )}
      style={colors.digits ? { color: colors.digits } : undefined}
    >
      <span>
        {[...sha.slice(0, 7)].map((char, index) =>
          /[a-f]/.test(char) ? (
            <span
              key={index}
              className={
                colors.letters ? undefined : "text-(--ws-hash-letters)"
              }
              style={colors.letters ? { color: colors.letters } : undefined}
            >
              {char}
            </span>
          ) : (
            char
          ),
        )}
      </span>
      <Icon
        name={copied ? "Check" : "Copy"}
        aria-hidden
        className="size-[0.9em] shrink-0 self-center opacity-50 transition-opacity group-hover/sha:opacity-90"
      />
    </button>
  );
}
