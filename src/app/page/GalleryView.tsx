/**
 * Renders the Workstreams design system gallery directly inside the Workstreams
 * plugin page when Debug UI is enabled, using BB's live components, theme,
 * portals, Markdown renderer, and diff/source viewers instead of an iframe.
 *
 * Lazy-loaded so gallery fixtures stay out of the plugin's startup bundle until
 * the debug Gallery tab is opened.
 */
import { Suspense, lazy } from "react";

const LazyGalleryApp = lazy(() =>
  import("../../../gallery/App.tsx").then((m) => ({ default: m.GalleryApp })),
);

export function GalleryView({ initialPage }: { initialPage?: string }) {
  return (
    <div
      data-ws-gallery-view=""
      className="flex h-full min-h-0 flex-1 flex-col bg-background"
    >
      <Suspense fallback={null}>
        <LazyGalleryApp mode="embedded" initialPage={initialPage} />
      </Suspense>
    </div>
  );
}
