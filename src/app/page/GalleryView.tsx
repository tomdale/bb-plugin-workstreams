/**
 * Embeds the built standalone Workstreams design system gallery inside the
 * Workstreams plugin page when Debug UI is enabled.
 *
 * Uses `sandbox="allow-scripts"` without `allow-same-origin` so the gallery's
 * standalone bundle executes in an isolated opaque origin and cannot access
 * BB's authenticated cookies or APIs.
 */
import { useEffect, useState } from "react";

export const GALLERY_EMBED_URL =
  "/api/v1/plugins/workstreams/http/gallery/index.html";

function activeBbTheme(): "dark" | "light" {
  if (typeof document === "undefined") return "light";
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

export function GalleryView() {
  const [theme, setTheme] = useState<"dark" | "light">(activeBbTheme);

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
        title="Workstreams design system gallery"
        src={`${GALLERY_EMBED_URL}?theme=${theme}`}
        sandbox="allow-scripts"
        className="h-full w-full flex-1 border-0 bg-background"
      />
    </div>
  );
}
