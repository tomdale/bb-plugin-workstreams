/**
 * Read-only HTTP routes serving Workstreams' built standalone design system
 * gallery (`gallery/dist/index.html` and `gallery/dist/sidebar.html`) for the
 * in-plugin debug Gallery view.
 *
 * The gallery embeds inside a sandboxed iframe (`sandbox="allow-scripts"`,
 * without `allow-same-origin`), so its inline bundle runs in an opaque origin
 * with no access to BB's authenticated cookies or APIs.
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import type { BbPluginApi } from "@get-bb/plugin-sdk";

export const GALLERY_ROUTE = "/gallery";
export const GALLERY_INDEX_ROUTE = "/gallery/index.html";
export const GALLERY_SIDEBAR_ROUTE = "/gallery/sidebar.html";

const MAX_GALLERY_BYTES = 10 * 1024 * 1024;
const GALLERY_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; frame-ancestors 'self'";

type GalleryFile = "index.html" | "sidebar.html";

function defaultGalleryDir(): URL {
  // Bundled runtime runs from `dist/server.js`; source tests run from `src/server/`.
  const fromDist = new URL("../gallery/dist/", import.meta.url);
  if (existsSync(fromDist)) return fromDist;
  return new URL("../../gallery/dist/", import.meta.url);
}

/** Build a GET handler serving one built standalone gallery HTML file. */
export function createGalleryHandler(
  file: GalleryFile,
  galleryDir: URL = defaultGalleryDir(),
): () => Promise<Response> {
  const target = new URL(file, galleryDir);
  return async () => {
    try {
      const body = await readFile(target);
      if (body.length > MAX_GALLERY_BYTES) {
        return new Response("The built design system gallery is too large.", {
          status: 503,
          headers: {
            "content-type": "text/plain; charset=utf-8",
            "x-content-type-options": "nosniff",
          },
        });
      }
      return new Response(body, {
        status: 200,
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
          "content-security-policy": GALLERY_CSP,
        },
      });
    } catch {
      return new Response(
        "The built design system gallery is unavailable. Run npm run gallery:build.",
        {
          status: 503,
          headers: {
            "content-type": "text/plain; charset=utf-8",
            "cache-control": "no-store",
            "x-content-type-options": "nosniff",
          },
        },
      );
    }
  };
}

export function registerGalleryRoute(
  bb: BbPluginApi,
  galleryDir: URL = defaultGalleryDir(),
): void {
  const index = createGalleryHandler("index.html", galleryDir);
  const sidebar = createGalleryHandler("sidebar.html", galleryDir);
  bb.http.route("GET", GALLERY_ROUTE, () => index());
  bb.http.route("GET", GALLERY_INDEX_ROUTE, () => index());
  bb.http.route("GET", GALLERY_SIDEBAR_ROUTE, () => sidebar());
}
