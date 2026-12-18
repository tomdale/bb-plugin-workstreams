import { useLayoutEffect, type RefObject } from "react";

/**
 * Mirrors the sibling BB composer promptbox's computed background color onto
 * `--ws-crown-bg` on `targetRef` so fused composer crowns blend with themes
 * (such as Vercel Theme) that tint `[data-promptbox]` separately from
 * `--background`.
 */
export function useCrownBackground(
  targetRef: RefObject<HTMLElement | null>,
  active: boolean,
): void {
  useLayoutEffect(() => {
    const target = targetRef.current;
    if (!active || !target) return;
    const shell = target.closest("[data-app-composer]");
    const anchor = shell?.querySelector("[data-follow-up-composer-anchor]");
    const promptbox = (anchor ?? shell)?.querySelector<HTMLElement>(
      "[data-promptbox]",
    );
    if (!promptbox) return;
    const sync = () => {
      const bg = getComputedStyle(promptbox).backgroundColor;
      if (bg && bg !== "transparent" && !bg.endsWith(", 0)")) {
        target.style.setProperty("--ws-crown-bg", bg);
      } else {
        target.style.removeProperty("--ws-crown-bg");
      }
    };
    sync();
    const observer =
      typeof MutationObserver === "undefined"
        ? null
        : new MutationObserver(sync);
    observer?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style", "data-theme"],
    });
    return () => observer?.disconnect();
  }, [targetRef, active]);
}
