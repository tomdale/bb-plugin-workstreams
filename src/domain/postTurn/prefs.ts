/**
 * Keep the author and presenter model when the user switches the feature off.
 */
import { z } from "zod";
import { modelChoiceSchema, type ModelChoice } from "../prefs.ts";

/**
 * Default presentation model. Compositions send the model id alone, so the
 * model reasons at its provider's default.
 */
export const DEFAULT_PRESENTATION_MODEL: ModelChoice = {
  kind: "gateway",
  model: "openai/gpt-6-luna",
};

export const presentationPrefsSchema = z.object({
  enabled: z.boolean().catch(false),
  mode: z.enum(["presenter", "thread"]).catch("presenter"),
  model: modelChoiceSchema.catch(DEFAULT_PRESENTATION_MODEL),
});
export type PresentationPrefs = z.infer<typeof presentationPrefsSchema>;

export function responseMode(prefs: PresentationPrefs) {
  return prefs.enabled ? prefs.mode : "off";
}

export function parsePresentationPrefs(raw: unknown): PresentationPrefs {
  const value = raw && typeof raw === "object" ? raw : {};
  return presentationPrefsSchema.parse({
    enabled: false,
    model: DEFAULT_PRESENTATION_MODEL,
    ...value,
  });
}
