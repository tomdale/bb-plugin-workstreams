/**
 * How recaps behave, chosen in the Recap settings section. Stored in plugin
 * storage rather than declarative settings because the section draws its own
 * controls (layout previews) and saves each change immediately, and because
 * the synchronous `configure` callback reads them.
 */
import { z } from "zod";

/** "minimal" is the stored value of the layout shown as Compact. */
const RECAP_LAYOUTS = ["full", "minimal"] as const;
export type RecapLayout = (typeof RECAP_LAYOUTS)[number];

export const RECAP_LAYOUT_OPTIONS: readonly {
  value: RecapLayout;
  label: string;
  description: string;
}[] = [
  {
    value: "full",
    label: "Full",
    description: "Every row: progress, results, review, and links.",
  },
  {
    value: "minimal",
    label: "Compact",
    description: "Goal and the essential rows for each state.",
  },
];

export const recapPrefsSchema = z.object({
  /** Agents get the recap tool and are asked for a recap after each turn. */
  required: z.boolean().catch(true),
  layout: z.enum(RECAP_LAYOUTS).catch("full"),
});
export type RecapPrefs = z.infer<typeof recapPrefsSchema>;

export function parseRecapPrefs(raw: unknown): RecapPrefs {
  const value = raw && typeof raw === "object" ? raw : {};
  return recapPrefsSchema.parse({
    required: true,
    layout: "full",
    ...value,
  });
}
