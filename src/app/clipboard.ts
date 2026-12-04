import { experimental_copyToClipboard as copyToClipboard } from "@get-bb/plugin-sdk/app";

/**
 * Copies text through BB's clipboard, falling back to the browser's where the
 * host has none. True when the text was copied.
 */
export async function writeClipboard(text: string): Promise<boolean> {
  if (typeof copyToClipboard === "function") {
    try {
      return await copyToClipboard({ text });
    } catch {
      // Fall through to the browser clipboard API.
    }
  }
  try {
    await navigator.clipboard?.writeText(text);
    return Boolean(navigator.clipboard?.writeText);
  } catch {
    return false;
  }
}
