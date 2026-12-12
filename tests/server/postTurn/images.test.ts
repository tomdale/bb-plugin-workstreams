import { describe, expect, it, vi } from "vitest";
import {
  ENHANCED_RESPONSE_VERSION,
  type EnhancedResponseDocument,
} from "../../../src/domain/postTurn/document.ts";
import {
  MAX_ENHANCED_RESPONSE_IMAGE_BYTES,
  createEnhancedResponseImageHandler,
  matchesImageMagic,
  resolveEnhancedResponseImagePath,
} from "../../../src/server/postTurn/images.ts";

const PNG_BYTES = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const JPEG_BYTES = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const WEBP_BYTES = Uint8Array.from([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
]);
const GIF_BYTES = Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);

function makeEnhancedResponse(files: string[]): EnhancedResponseDocument {
  return {
    version: ENHANCED_RESPONSE_VERSION,
    kind: "brief",
    modules: [
      {
        type: "images",
        title: "Verification screenshots",
        items: files.map((file, i) => ({
          file,
          caption: `Shot ${i + 1}`,
        })),
      },
    ],
  };
}

describe("brief image route", () => {
  it("validates PNG, JPEG, WebP, and GIF magic bytes", () => {
    expect(matchesImageMagic(PNG_BYTES, "image/png")).toBe(true);
    expect(matchesImageMagic(JPEG_BYTES, "image/jpeg")).toBe(true);
    expect(matchesImageMagic(WEBP_BYTES, "image/webp")).toBe(true);
    expect(matchesImageMagic(GIF_BYTES, "image/gif")).toBe(true);
    expect(matchesImageMagic(PNG_BYTES, "image/jpeg")).toBe(false);
    expect(matchesImageMagic(Buffer.from("<svg></svg>"), "image/png")).toBe(
      false,
    );
  });

  it("resolves workspace-relative and absolute paths while blocking traversal", () => {
    expect(
      resolveEnhancedResponseImagePath("shots/dark.png", "/Users/me/repo"),
    ).toEqual({
      path: "/Users/me/repo/shots/dark.png",
      rootPath: "/Users/me/repo",
    });
    expect(
      resolveEnhancedResponseImagePath(
        "/Users/me/.bb/thread-storage/thr_1/dark.png",
        null,
      ),
    ).toEqual({
      path: "/Users/me/.bb/thread-storage/thr_1/dark.png",
    });
    expect(
      resolveEnhancedResponseImagePath("../secret.png", "/Users/me/repo"),
    ).toBeNull();
    expect(
      resolveEnhancedResponseImagePath(
        "/Users/me/../etc/passwd.png",
        "/Users/me/repo",
      ),
    ).toBeNull();
    expect(resolveEnhancedResponseImagePath("shots/dark.png", null)).toBeNull();
  });

  it("serves a workspace-relative PNG cited by a stored brief with security headers", async () => {
    const readFile = vi.fn().mockResolvedValue({
      content: Buffer.from(PNG_BYTES).toString("base64"),
      contentEncoding: "base64" as const,
    });
    const handle = createEnhancedResponseImageHandler({
      getPresentation: (id) =>
        id === "msg_1"
          ? {
              threadId: "thr_1",
              document: makeEnhancedResponse(["shots/dark.png"]),
            }
          : null,
      getThread: async () => ({ environmentId: "env_1" }),
      getEnvironment: async () => ({
        hostId: "host_1",
        path: "/Users/me/repo",
      }),
      readFile,
    });

    const res = await handle(
      "http://127.0.0.1/api/v1/plugins/workstreams/http/enhanced-response-image?messageId=msg_1&file=shots%2Fdark.png",
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-security-policy")).toBe(
      "default-src 'none'",
    );
    expect(readFile).toHaveBeenCalledWith({
      hostId: "host_1",
      path: "/Users/me/repo/shots/dark.png",
      rootPath: "/Users/me/repo",
    });
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG_BYTES);
  });

  it("serves an absolute thread-storage JPEG cited by a stored brief", async () => {
    const absPath = "/Users/me/.bb/thread-storage/thr_1/verify.jpg";
    const readFile = vi.fn().mockResolvedValue({
      content: Buffer.from(JPEG_BYTES).toString("base64"),
      contentEncoding: "base64" as const,
    });
    const handle = createEnhancedResponseImageHandler({
      getPresentation: () => ({
        threadId: "thr_1",
        document: makeEnhancedResponse([absPath]),
      }),
      getThread: async () => ({ environmentId: "env_1" }),
      getEnvironment: async () => ({
        hostId: "host_1",
        path: "/Users/me/repo",
      }),
      readFile,
    });

    const res = await handle(
      `http://127.0.0.1/enhanced-response-image?messageId=msg_1&file=${encodeURIComponent(absPath)}`,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect(readFile).toHaveBeenCalledWith({
      hostId: "host_1",
      path: absPath,
    });
  });

  it("rejects files not cited by the stored brief, non-raster types, bad magic bytes, and oversized payloads", async () => {
    const readFile = vi.fn().mockResolvedValue({
      content: Buffer.from("not actually a png").toString("base64"),
      contentEncoding: "base64" as const,
    });
    const handle = createEnhancedResponseImageHandler({
      getPresentation: (id) =>
        id === "msg_1"
          ? {
              threadId: "thr_1",
              document: makeEnhancedResponse([
                "shots/bad.png",
                "shots/huge.png",
              ]),
            }
          : null,
      getThread: async () => ({ environmentId: "env_1" }),
      getEnvironment: async () => ({
        hostId: "host_1",
        path: "/Users/me/repo",
      }),
      readFile,
    });

    // Unlisted file is rejected without reading disk.
    const unlisted = await handle(
      "http://127.0.0.1/enhanced-response-image?messageId=msg_1&file=shots%2Fother.png",
    );
    expect(unlisted.status).toBe(404);
    expect(readFile).not.toHaveBeenCalled();

    // SVG is rejected as unsupported media type.
    const svg = await handle(
      "http://127.0.0.1/enhanced-response-image?messageId=msg_1&file=shots%2Fdiagram.svg",
    );
    expect(svg.status).toBe(415);

    // Mismatched magic bytes are rejected.
    const badMagic = await handle(
      "http://127.0.0.1/enhanced-response-image?messageId=msg_1&file=shots%2Fbad.png",
    );
    expect(badMagic.status).toBe(415);

    // Oversized image is rejected with 413.
    const huge = Buffer.alloc(MAX_ENHANCED_RESPONSE_IMAGE_BYTES + 1);
    PNG_BYTES.forEach((b, i) => {
      huge[i] = b;
    });
    readFile.mockResolvedValueOnce({
      content: huge.toString("base64"),
      contentEncoding: "base64",
    });
    const tooBig = await handle(
      "http://127.0.0.1/enhanced-response-image?messageId=msg_1&file=shots%2Fhuge.png",
    );
    expect(tooBig.status).toBe(413);
  });
});
