import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  createGalleryHandler,
  GALLERY_INDEX_ROUTE,
  GALLERY_ROUTE,
  GALLERY_SIDEBAR_ROUTE,
  registerGalleryRoute,
} from "../../src/server/gallery.ts";

const temps: string[] = [];
const makeDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "ws-gallery-route-"));
  temps.push(dir);
  return dir;
};

afterEach(() => {
  for (const dir of temps.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

describe("gallery HTTP route", () => {
  it("serves built gallery index and sidebar HTML with strict sandbox-friendly headers", async () => {
    const dir = makeDir();
    writeFileSync(
      join(dir, "index.html"),
      "<!doctype html><title>Gallery</title>",
    );
    writeFileSync(
      join(dir, "sidebar.html"),
      "<!doctype html><title>Sidebar</title>",
    );
    const dirUrl = pathToFileURL(`${dir}/`);

    const routes = new Map<string, () => Promise<Response>>();
    const bb = {
      http: {
        route: (
          _method: string,
          path: string,
          handler: () => Promise<Response>,
        ) => {
          routes.set(path, handler);
        },
      },
    };
    registerGalleryRoute(bb as never, dirUrl);

    expect([...routes.keys()]).toEqual([
      GALLERY_ROUTE,
      GALLERY_INDEX_ROUTE,
      GALLERY_SIDEBAR_ROUTE,
    ]);

    const res = await routes.get(GALLERY_ROUTE)!();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-security-policy")).toContain(
      "frame-ancestors 'self'",
    );
    expect(await res.text()).toContain("<title>Gallery</title>");

    const sidebarRes = await routes.get(GALLERY_SIDEBAR_ROUTE)!();
    expect(sidebarRes.status).toBe(200);
    expect(await sidebarRes.text()).toContain("<title>Sidebar</title>");
  });

  it("returns 503 plain text when the built gallery is missing", async () => {
    const dir = makeDir();
    const handler = createGalleryHandler(
      "index.html",
      pathToFileURL(`${dir}/`),
    );
    const res = await handler();
    expect(res.status).toBe(503);
    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await res.text()).toContain("npm run gallery:build");
  });
});
