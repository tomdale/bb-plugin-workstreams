/**
 * Embeds the built standalone Workstreams design system gallery inside the
 * Workstreams plugin page when Debug UI is enabled.
 *
 * Uses `sandbox="allow-scripts"` without `allow-same-origin` so the gallery's
 * standalone bundle executes in an isolated opaque origin and cannot access
 * BB's authenticated cookies or APIs.
 *
 * The frame's address carries only the theme BB had when it mounted. Later
 * theme changes are posted to the frame, which keeps its open page, scroll
 * position, and knob state instead of reloading.
 */
import { useCallback, useEffect, useRef, useState } from "react";

export const GALLERY_EMBED_URL =
  "/api/v1/plugins/workstreams/http/gallery/index.html";

function activeBbTheme(): "dark" | "light" {
  if (typeof document === "undefined") return "light";
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

export function GalleryView() {
  const [theme, setTheme] = useState<"dark" | "light">(activeBbTheme);
  const [initialTheme] = useState(theme);
  const frame = useRef<HTMLIFrameElement>(null);
  const postTheme = useCallback(
    () =>
      // The sandboxed frame has an opaque origin, so no narrower target matches.
      frame.current?.contentWindow?.postMessage(
        { type: "workstreams-gallery-theme", theme },
        "*",
      ),
    [theme],
  );

  useEffect(() => {
    postTheme();
  }, [postTheme]);

  useEffect(() => {
    if (
      typeof document === "undefined" ||
      typeof MutationObserver === "undefined"
    )
      return;
    const sync = () => setTheme(activeBbTheme());
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => observer.disconnect();
  }, []);

  return (
    <div
      data-ws-gallery-view=""
      className="flex h-full min-h-0 flex-1 flex-col bg-background"
    >
      <iframe
        ref={frame}
        title="Workstreams design system gallery"
        src={`${GALLERY_EMBED_URL}?theme=${initialTheme}`}
        onLoad={postTheme}
        sandbox="allow-scripts"
        className="h-full w-full flex-1 border-0 bg-background"
      />
    </div>
  );
}
