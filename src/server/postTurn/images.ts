/**
 * Same-origin HTTP route serving local and host-backed raster images referenced
 * by a stored enhanced response's `images` module.
 *
 * Security invariant: this route is NOT a general file reader. Every request
 * must name a stored `messageId` and a `file` path that appears verbatim inside
 * an `images` module of that validated `EnhancedResponseDocument`, must resolve to a safe
 * raster image extension (PNG, JPEG, WebP, GIF), must not traverse outside its
 * workspace root when relative, and must pass image magic-byte verification
 * before any bytes are returned.
 */
import { posix, win32 } from "node:path";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import {
  imageMimeType,
  isEnhancedResponseDocument,
  type EnhancedDocument,
} from "../../domain/postTurn/document.ts";
import type { PresentationStore } from "./store.ts";

export const ENHANCED_RESPONSE_IMAGE_ROUTE = "/enhanced-response-image";
export const MAX_ENHANCED_RESPONSE_IMAGE_BYTES = 15 * 1024 * 1024;

export interface EnhancedResponseImageReadResult {
  content: string;
  contentEncoding: "base64" | "utf8";
}

export interface EnhancedResponseImageDeps {
  getPresentation: (messageId: string) => {
    threadId: string;
    document: EnhancedDocument;
  } | null;
  getThread: (threadId: string) => Promise<{
    environmentId?: string | null;
  } | null>;
  getEnvironment: (environmentId: string) => Promise<{
    hostId?: string | null;
    path?: string | null;
  } | null>;
  readFile: (args: {
    hostId?: string;
    path: string;
    rootPath?: string;
  }) => Promise<EnhancedResponseImageReadResult>;
}

/** True when a stored document is an enhanced response whose `images` modules cite `file`. */
export function enhancedResponseReferencesImage(
  document: EnhancedDocument,
  file: string,
): boolean {
  if (!isEnhancedResponseDocument(document)) return false;
  return document.modules.some(
    (mod) =>
      mod.type === "images" && mod.items.some((item) => item.file === file),
  );
}

function isWindowsPath(path: string): boolean {
  return /^[a-zA-Z]:[\\/]|^\\\\/.test(path);
}

function isAbsoluteAny(path: string): boolean {
  return path.startsWith("/") || isWindowsPath(path);
}

function hasParentTraversal(path: string): boolean {
  return path.split(/[\\/]/).some((segment) => segment === "..");
}

/**
 * Resolves a validated image path against an optional workspace root.
 * Relative paths require `workspaceRoot` and must stay strictly inside it.
 * Absolute paths (such as `$BB_THREAD_STORAGE/...`) are kept verbatim after
 * rejecting `..` traversal segments.
 */
export function resolveEnhancedResponseImagePath(
  file: string,
  workspaceRoot: string | null,
): { path: string; rootPath?: string } | null {
  const trimmed = file.trim();
  if (!trimmed || trimmed.includes("\0") || hasParentTraversal(trimmed)) {
    return null;
  }
  if (isAbsoluteAny(trimmed)) {
    return { path: trimmed };
  }
  if (!workspaceRoot) return null;
  const pathApi = isWindowsPath(workspaceRoot) ? win32 : posix;
  const normalizedRoot = pathApi.resolve(workspaceRoot);
  const resolved = pathApi.resolve(normalizedRoot, trimmed);
  const rel = pathApi.relative(normalizedRoot, resolved);
  if (!rel || rel.startsWith("..") || pathApi.isAbsolute(rel)) {
    return null;
  }
  return { path: resolved, rootPath: normalizedRoot };
}

/** Checks leading magic bytes for PNG, JPEG, WebP, or GIF payloads. */
export function matchesImageMagic(
  bytes: Uint8Array,
  mimeType: string,
): boolean {
  if (mimeType === "image/png") {
    return (
      bytes.length >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    );
  }
  if (mimeType === "image/jpeg") {
    return (
      bytes.length >= 3 &&
      bytes[0] === 0xff &&
      bytes[1] === 0xd8 &&
      bytes[2] === 0xff
    );
  }
  if (mimeType === "image/gif") {
    return (
      bytes.length >= 6 &&
      bytes[0] === 0x47 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x38 &&
      (bytes[4] === 0x37 || bytes[4] === 0x39) &&
      bytes[5] === 0x61
    );
  }
  if (mimeType === "image/webp") {
    return (
      bytes.length >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    );
  }
  return false;
}

export function createEnhancedResponseImageHandler(
  deps: EnhancedResponseImageDeps,
) {
  return async (requestUrl: string): Promise<Response> => {
    const url = new URL(requestUrl);
    const messageId = url.searchParams.get("messageId")?.trim() ?? "";
    const file = url.searchParams.get("file")?.trim() ?? "";
    if (!messageId || !file) {
      return new Response("Missing messageId or file.", { status: 400 });
    }
    const mimeType = imageMimeType(file);
    if (!mimeType) {
      return new Response("Unsupported image type.", { status: 415 });
    }
    const stored = deps.getPresentation(messageId);
    if (!stored || !enhancedResponseReferencesImage(stored.document, file)) {
      return new Response("Image not found in enhanced response.", {
        status: 404,
      });
    }

    let hostId: string | undefined;
    let workspaceRoot: string | null = null;
    try {
      const thread = await deps.getThread(stored.threadId);
      if (thread?.environmentId) {
        const env = await deps.getEnvironment(thread.environmentId);
        if (env?.hostId) hostId = env.hostId;
        if (env?.path) workspaceRoot = env.path;
      }
    } catch {
      /* Fall back to local host without workspace root when metadata lookup fails. */
    }

    const resolved = resolveEnhancedResponseImagePath(file, workspaceRoot);
    if (!resolved) {
      return new Response("Image path is outside the allowed scope.", {
        status: 403,
      });
    }

    let read: EnhancedResponseImageReadResult;
    try {
      read = await deps.readFile({
        ...(hostId ? { hostId } : {}),
        path: resolved.path,
        ...(resolved.rootPath ? { rootPath: resolved.rootPath } : {}),
      });
    } catch {
      return new Response("Image file unavailable.", { status: 404 });
    }

    const bytes = Buffer.from(
      read.content,
      read.contentEncoding === "base64" ? "base64" : "utf8",
    );
    if (bytes.byteLength > MAX_ENHANCED_RESPONSE_IMAGE_BYTES) {
      return new Response("Image exceeds size limit.", { status: 413 });
    }
    if (!matchesImageMagic(bytes, mimeType)) {
      return new Response("File content does not match image format.", {
        status: 415,
      });
    }

    return new Response(bytes, {
      status: 200,
      headers: {
        "content-type": mimeType,
        "content-length": String(bytes.byteLength),
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'",
        "cache-control": "private, max-age=60",
      },
    });
  };
}

export function registerEnhancedResponseImageRoute(
  bb: BbPluginApi,
  store: PresentationStore,
): void {
  const handle = createEnhancedResponseImageHandler({
    getPresentation: (messageId) => store.get(messageId),
    getThread: (threadId) => bb.sdk.threads.get({ threadId }).catch(() => null),
    getEnvironment: (environmentId) =>
      bb.sdk.environments.get({ environmentId }).catch(() => null),
    readFile: (args) => bb.sdk.files.read(args),
  });
  bb.http.route("GET", ENHANCED_RESPONSE_IMAGE_ROUTE, (context) =>
    handle(context.req.url),
  );
}
