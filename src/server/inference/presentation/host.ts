/**
 * The host side of one composition: a lazy Chrome preview host and an AI
 * Gateway tool model on this machine, driven by the bounded loop. Chrome
 * launches only when the model requests its first valid preview, so `null`
 * responses and first-call failures never start a browser, and closes when the
 * composition ends.
 */
import { gatewayKey } from "../gateway.ts";
import { findChrome } from "./chrome.ts";
import {
  runPresentation,
  type PresentationInput,
  type PresentationOutcome,
} from "./driver.ts";
import { gatewayToolModel } from "./gatewayModel.ts";
import { PreviewHost, type Theme } from "./preview.ts";
import { PREVIEW_STYLES } from "./styles.ts";

/** Nothing reached a model. */
const none = {
  previews: 0,
  modelCalls: 0,
  usage: { input: 0, output: 0, cost: null },
};

export async function presentOnHost(options: {
  input: PresentationInput;
  model: string;
  theme: Theme;
  signal: AbortSignal;
}): Promise<PresentationOutcome> {
  const apiKey = await gatewayKey();
  if (!apiKey)
    return {
      kind: "failed",
      reason: "No AI Gateway key on this machine.",
      ...none,
    };
  const chromePath = findChrome();
  if (!chromePath)
    return {
      kind: "failed",
      reason: "No Chrome on this machine for previews. Set CHROME_PATH.",
      ...none,
    };
  const state: {
    host: PreviewHost | null;
    opening: Promise<PreviewHost> | null;
    closed: boolean;
  } = { host: null, opening: null, closed: false };
  const openHost = () => {
    if (state.host) return Promise.resolve(state.host);
    if (!state.opening) {
      state.opening = PreviewHost.open({
        chromePath,
        styles: PREVIEW_STYLES,
        theme: options.theme,
        signal: options.signal,
      }).then(
        async (opened) => {
          if (state.closed) {
            await opened.close();
            throw new Error("Composition ended before Chrome opened.");
          }
          state.host = opened;
          return opened;
        },
        (error) => {
          state.opening = null;
          throw error;
        },
      );
    }
    return state.opening;
  };
  try {
    return await runPresentation({
      input: options.input,
      model: gatewayToolModel({ model: options.model, apiKey }),
      preview: async (document, signal) => {
        const opened = await openHost();
        return opened.render(document, options.input.workstream, signal);
      },
      signal: options.signal,
    });
  } catch (error) {
    return {
      kind: "failed",
      reason: `The preview host failed: ${error instanceof Error ? error.message : String(error)}`,
      ...none,
    };
  } finally {
    state.closed = true;
    await state.host?.close();
  }
}
