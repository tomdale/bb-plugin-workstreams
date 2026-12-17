/**
 * Captures a PNG screenshot of the current BB window (or a user-selected
 * viewport rectangle) purely inside the renderer using SVG `<foreignObject>`.
 *
 * Why `<foreignObject>` rather than `getDisplayMedia`: BB Desktop (Electron)
 * does not expose a display-media picker handler, and OS screenshot tools
 * require Screen Recording permissions and break on remote/web BB sessions.
 * `<foreignObject>` uses Chromium's own CSS engine (handling Tailwind v4,
 * `oklab`, `color-mix`, dark/light CSS variables, and inline SVGs) while
 * excluding our feedback UI (`[data-ws-feedback-capture-ignore]`) and
 * preserving live scroll positions of inner scrollports (sidebar & timeline).
 */

export type ClipRect = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

export type CapturedWindowClip = {
  readonly file: File;
  readonly previewUrl: string;
  readonly width: number;
  readonly height: number;
  readonly kind: "clip" | "full-window";
};

const CAPTURE_IGNORE_ATTR = "data-ws-feedback-capture-ignore";
const MAX_SCALE = 2;
const MAX_INLINE_ASSET_BYTES = 512_000;

function isSameOriginUrl(raw: string): boolean {
  try {
    const resolved = new URL(raw, window.location.href);
    return resolved.origin === window.location.origin;
  } catch {
    return false;
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === "string"
        ? resolve(reader.result)
        : reject(new Error("Failed to read asset as data URL"));
    reader.onerror = () =>
      reject(reader.error ?? new Error("Failed to read asset"));
    reader.readAsDataURL(blob);
  });
}

async function fetchAsDataUrl(
  url: string,
  cache: Map<string, string | null>,
): Promise<string | null> {
  if (cache.has(url)) return cache.get(url) ?? null;
  if (!isSameOriginUrl(url)) {
    cache.set(url, null);
    return null;
  }
  try {
    const response = await fetch(url, { credentials: "same-origin" });
    if (!response.ok) {
      cache.set(url, null);
      return null;
    }
    const blob = await response.blob();
    if (blob.size > MAX_INLINE_ASSET_BYTES) {
      cache.set(url, null);
      return null;
    }
    const dataUrl = await blobToDataUrl(blob);
    cache.set(url, dataUrl);
    return dataUrl;
  } catch {
    cache.set(url, null);
    return null;
  }
}

/**
 * Rewrites relative CSS `url(...)` references to inline data URLs for
 * same-origin SVG/image assets (e.g. plugin icon masks), so they render inside
 * the standalone SVG `<foreignObject>` image where network loads are blocked.
 */
async function inlineCssUrls(
  cssText: string,
  baseHref: string,
  cache: Map<string, string | null>,
): Promise<string> {
  const matches = [...cssText.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g)];
  if (matches.length === 0) return cssText;

  const replacements = new Map<string, string>();
  await Promise.all(
    matches.map(async (match) => {
      const full = match[0];
      const rawUrl = (match[2] ?? "").trim();
      if (
        !rawUrl ||
        rawUrl.startsWith("data:") ||
        rawUrl.startsWith("blob:") ||
        rawUrl.startsWith("#") ||
        replacements.has(full)
      ) {
        return;
      }
      let resolved: string;
      try {
        resolved = new URL(rawUrl, baseHref).href;
      } catch {
        return;
      }
      // Inline images and SVGs (skip huge font files which fall back cleanly to system fonts).
      if (!/\.(?:svg|png|jpe?g|webp|gif)(?:[?#]|$)/i.test(resolved)) return;
      const dataUrl = await fetchAsDataUrl(resolved, cache);
      if (dataUrl) replacements.set(full, `url("${dataUrl}")`);
    }),
  );

  if (replacements.size === 0) return cssText;
  let result = cssText;
  for (const [from, to] of replacements) {
    result = result.split(from).join(to);
  }
  return result;
}

async function collectStylesheets(
  cache: Map<string, string | null>,
): Promise<string> {
  const chunks: string[] = [];
  const sheets: CSSStyleSheet[] = [
    ...Array.from(document.styleSheets),
    ...(Array.isArray(document.adoptedStyleSheets)
      ? document.adoptedStyleSheets
      : []),
  ];

  for (const sheet of sheets) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    const baseHref = sheet.href ?? window.location.href;
    const sheetText = Array.from(rules)
      .map((rule) => rule.cssText)
      .join("\n");
    if (!sheetText) continue;
    chunks.push(await inlineCssUrls(sheetText, baseHref, cache));
  }

  return chunks.join("\n");
}

function copyFormControlState(original: Element, clone: Element): void {
  if (
    original instanceof HTMLInputElement &&
    clone instanceof HTMLInputElement
  ) {
    if (original.type === "checkbox" || original.type === "radio") {
      if (original.checked) clone.setAttribute("checked", "");
      else clone.removeAttribute("checked");
    } else {
      clone.setAttribute("value", original.value);
    }
  } else if (
    original instanceof HTMLTextAreaElement &&
    clone instanceof HTMLTextAreaElement
  ) {
    clone.textContent = original.value;
  } else if (
    original instanceof HTMLSelectElement &&
    clone instanceof HTMLSelectElement
  ) {
    const origOptions = Array.from(original.options);
    const cloneOptions = Array.from(clone.options);
    for (let i = 0; i < origOptions.length; i++) {
      if (origOptions[i]?.selected) {
        cloneOptions[i]?.setAttribute("selected", "");
      } else {
        cloneOptions[i]?.removeAttribute("selected");
      }
    }
  }
}

async function inlineImageElement(
  original: HTMLImageElement,
  clone: HTMLImageElement,
  cache: Map<string, string | null>,
): Promise<void> {
  const src = original.currentSrc || original.getAttribute("src") || "";
  if (!src || src.startsWith("data:")) return;

  // Try direct canvas snapshot for already-decoded images first.
  if (original.complete && original.naturalWidth > 0) {
    try {
      const c = document.createElement("canvas");
      c.width = original.naturalWidth;
      c.height = original.naturalHeight;
      const ctx = c.getContext("2d");
      if (ctx) {
        ctx.drawImage(original, 0, 0);
        const dataUrl = c.toDataURL("image/png");
        clone.setAttribute("src", dataUrl);
        clone.removeAttribute("srcset");
        return;
      }
    } catch {
      // Cross-origin tainted canvas; fall through to same-origin fetch.
    }
  }

  const dataUrl = await fetchAsDataUrl(src, cache);
  if (dataUrl) {
    clone.setAttribute("src", dataUrl);
    clone.removeAttribute("srcset");
  } else {
    // Strip un-inlinable external image URLs so the SVG does not taint the canvas.
    clone.removeAttribute("src");
    clone.removeAttribute("srcset");
  }
}

function preserveScrollOffset(original: Element, clone: HTMLElement): void {
  const scrollTop = original.scrollTop;
  const scrollLeft = original.scrollLeft;
  if (scrollTop === 0 && scrollLeft === 0) return;

  const computed = window.getComputedStyle(original);
  const wrapper = document.createElement("div");
  wrapper.style.display = computed.display;
  if (computed.display.includes("flex")) {
    wrapper.style.flexDirection = computed.flexDirection;
    wrapper.style.flexWrap = computed.flexWrap;
    wrapper.style.alignItems = computed.alignItems;
    wrapper.style.justifyContent = computed.justifyContent;
    wrapper.style.gap = computed.gap;
  } else if (computed.display.includes("grid")) {
    wrapper.style.gridTemplateColumns = computed.gridTemplateColumns;
    wrapper.style.gridTemplateRows = computed.gridTemplateRows;
    wrapper.style.gap = computed.gap;
    wrapper.style.alignItems = computed.alignItems;
    wrapper.style.justifyItems = computed.justifyItems;
  }
  wrapper.style.paddingTop = computed.paddingTop;
  wrapper.style.paddingRight = computed.paddingRight;
  wrapper.style.paddingBottom = computed.paddingBottom;
  wrapper.style.paddingLeft = computed.paddingLeft;
  wrapper.style.boxSizing = "border-box";
  wrapper.style.minWidth = "100%";
  wrapper.style.minHeight = "100%";
  // Offset with relative positioning rather than transform so `position: fixed`
  // sticky snapshots inside the wrapper stay anchored to the viewport.
  wrapper.style.position = "relative";
  wrapper.style.top = `${-scrollTop}px`;
  wrapper.style.left = `${-scrollLeft}px`;

  while (clone.firstChild) {
    wrapper.appendChild(clone.firstChild);
  }
  clone.appendChild(wrapper);
  clone.style.display = "block";
  clone.style.padding = "0";
  clone.style.overflow = "hidden";
}

function fixedContainingBlockOrigin(element: Element): {
  left: number;
  top: number;
} {
  for (
    let ancestor = element.parentElement;
    ancestor &&
    ancestor !== document.body &&
    ancestor !== document.documentElement;
    ancestor = ancestor.parentElement
  ) {
    const style = window.getComputedStyle(ancestor);
    const createsBlock =
      (style.transform && style.transform !== "none") ||
      (style.translate && style.translate !== "none") ||
      (style.scale && style.scale !== "none") ||
      (style.rotate && style.rotate !== "none") ||
      (style.filter && style.filter !== "none") ||
      (style.backdropFilter && style.backdropFilter !== "none") ||
      (style.perspective && style.perspective !== "none") ||
      /\b(?:paint|layout|strict|content)\b/.test(style.contain || "") ||
      /\b(?:transform|filter|perspective)\b/.test(style.willChange || "");
    if (createsBlock) {
      const rect = ancestor.getBoundingClientRect();
      const borderLeft = Number.parseFloat(style.borderLeftWidth) || 0;
      const borderTop = Number.parseFloat(style.borderTopWidth) || 0;
      return { left: rect.left + borderLeft, top: rect.top + borderTop };
    }
  }
  return { left: 0, top: 0 };
}

function freezeStickyElement(original: Element, clone: HTMLElement): void {
  const rect = original.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;
  const origin = fixedContainingBlockOrigin(original);
  const parent = clone.parentNode;
  if (parent) {
    const spacer = document.createElement("div");
    spacer.setAttribute("aria-hidden", "true");
    spacer.style.width = `${rect.width}px`;
    spacer.style.height = `${rect.height}px`;
    spacer.style.visibility = "hidden";
    spacer.style.pointerEvents = "none";
    spacer.style.flexShrink = "0";
    parent.insertBefore(spacer, clone);
  }
  clone.style.position = "fixed";
  clone.style.top = `${rect.top - origin.top}px`;
  clone.style.left = `${rect.left - origin.left}px`;
  clone.style.width = `${rect.width}px`;
  clone.style.height = `${rect.height}px`;
  clone.style.margin = "0";
  clone.style.bottom = "auto";
  clone.style.right = "auto";
}

function rewriteShadowHostSelectors(
  cssText: string,
  hostSelector: string,
): string {
  return cssText
    .replace(/:host-context\(([^)]+)\)/g, `$1 ${hostSelector}`)
    .replace(/:host\(([^)]+)\)/g, `${hostSelector}$1`)
    .replace(/:host(?![a-zA-Z0-9_-])/g, hostSelector);
}

async function collectShadowStyles(
  shadowRoot: ShadowRoot,
  hostSelector: string,
  cache: Map<string, string | null>,
): Promise<string> {
  const chunks: string[] = [];
  const baseHref = window.location.href;
  const adopted = Array.isArray(shadowRoot.adoptedStyleSheets)
    ? shadowRoot.adoptedStyleSheets
    : [];
  for (const sheet of adopted) {
    try {
      const sheetText = Array.from(sheet.cssRules)
        .map((rule) => rule.cssText)
        .join("\n");
      if (sheetText) {
        chunks.push(
          rewriteShadowHostSelectors(
            await inlineCssUrls(sheetText, baseHref, cache),
            hostSelector,
          ),
        );
      }
    } catch {
      continue;
    }
  }
  for (const styleEl of Array.from(shadowRoot.querySelectorAll("style"))) {
    const text = styleEl.textContent?.trim();
    if (!text) continue;
    chunks.push(
      rewriteShadowHostSelectors(
        await inlineCssUrls(text, baseHref, cache),
        hostSelector,
      ),
    );
  }
  return chunks.join("\n");
}

async function cloneNodeWithLiveState(
  root: HTMLElement,
  cache: Map<string, string | null>,
): Promise<{ cloned: HTMLElement; shadowCss: string }> {
  const cloned = root.cloneNode(true) as HTMLElement;
  const imageTasks: Promise<void>[] = [];
  const shadowStyleTasks: Promise<string>[] = [];
  const scrollPairs: [Element, HTMLElement][] = [];
  const stickyPairs: [Element, HTMLElement][] = [];
  let shadowHostCounter = 0;

  const walk = (
    orig: Element | ShadowRoot,
    copy: Element,
    inScrolled: boolean,
    inSticky: boolean,
  ): void => {
    const origChildren = Array.from(orig.children);
    const copyChildren = Array.from(copy.children);

    for (let i = origChildren.length - 1; i >= 0; i--) {
      const origChild = origChildren[i]!;
      const copyChild = copyChildren[i];
      if (!copyChild) continue;

      if (
        origChild.hasAttribute(CAPTURE_IGNORE_ATTR) ||
        origChild.tagName === "SCRIPT" ||
        origChild.tagName === "NOSCRIPT" ||
        origChild.tagName === "LINK" ||
        origChild.tagName === "STYLE"
      ) {
        copyChild.remove();
        continue;
      }

      if (origChild instanceof HTMLCanvasElement) {
        try {
          const img = document.createElement("img");
          img.src = origChild.toDataURL("image/png");
          img.className = origChild.className;
          img.setAttribute("style", origChild.getAttribute("style") ?? "");
          img.style.width = `${origChild.clientWidth || origChild.width}px`;
          img.style.height = `${origChild.clientHeight || origChild.height}px`;
          copyChild.replaceWith(img);
        } catch {
          // Leave blank canvas if tainted.
        }
        continue;
      }

      copyFormControlState(origChild, copyChild);

      if (
        origChild instanceof HTMLImageElement &&
        copyChild instanceof HTMLImageElement
      ) {
        imageTasks.push(inlineImageElement(origChild, copyChild, cache));
      }

      const scrolled = origChild.scrollTop > 0 || origChild.scrollLeft > 0;
      if (copyChild instanceof HTMLElement && scrolled) {
        scrollPairs.push([origChild, copyChild]);
      }

      let sticky = false;
      if (inScrolled && !inSticky && copyChild instanceof HTMLElement) {
        if (window.getComputedStyle(origChild).position === "sticky") {
          stickyPairs.push([origChild, copyChild]);
          sticky = true;
        }
      }

      // Flatten open Shadow DOM trees (e.g. `<diffs-container>` in PR review
      // and SourceCode viewers) into light DOM and hoist their shadow styles so
      // SVG `<foreignObject>` renders them faithfully.
      if (origChild.shadowRoot) {
        const hostId = String(++shadowHostCounter);
        copyChild.setAttribute("data-ws-shadow-host", hostId);
        shadowStyleTasks.push(
          collectShadowStyles(
            origChild.shadowRoot,
            `[data-ws-shadow-host="${hostId}"]`,
            cache,
          ),
        );
        const lightNodes = Array.from(copyChild.childNodes);
        copyChild.replaceChildren();
        for (const node of Array.from(origChild.shadowRoot.childNodes)) {
          copyChild.appendChild(node.cloneNode(true));
        }
        // Project light-DOM children into default `<slot>` if present.
        const defaultSlot = copyChild.querySelector("slot:not([name])");
        if (defaultSlot && lightNodes.length > 0) {
          defaultSlot.replaceWith(...lightNodes);
        }
        walk(
          origChild.shadowRoot,
          copyChild,
          inScrolled || scrolled,
          scrolled ? false : inSticky || sticky,
        );
        continue;
      }

      walk(
        origChild,
        copyChild,
        inScrolled || scrolled,
        scrolled ? false : inSticky || sticky,
      );
    }
  };

  walk(root, cloned, false, false);
  const [, shadowCssChunks] = await Promise.all([
    Promise.all(imageTasks),
    Promise.all(shadowStyleTasks),
  ]);

  // Preserve inner scroll offsets deepest-first so nested scrollers wrap cleanly.
  for (let i = scrollPairs.length - 1; i >= 0; i--) {
    const [orig, copy] = scrollPairs[i]!;
    preserveScrollOffset(orig, copy);
  }

  // Pin sticky elements inside scrolled containers (e.g. composer footer,
  // sidebar Up Next) to their live viewport coordinates so scroll offsets
  // do not push them out of frame.
  for (const [orig, copy] of stickyPairs) {
    freezeStickyElement(orig, copy);
  }

  return {
    cloned,
    shadowCss: shadowCssChunks.filter(Boolean).join("\n"),
  };
}

function loadSvgImage(svgMarkup: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const encoded = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`;
    img.onload = () => resolve(img);
    img.onerror = () =>
      reject(new Error("Could not render window snapshot into an image."));
    img.src = encoded;
  });
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Could not encode window clip as PNG."));
    }, "image/png");
  });
}

/**
 * Captures the current BB viewport (or `rect` within it) as a PNG `File` with
 * an object URL preview. Call `URL.revokeObjectURL(clip.previewUrl)` when the
 * clip is removed or discarded.
 */
export async function captureWindowRegion(
  rect?: ClipRect | null,
): Promise<CapturedWindowClip> {
  const viewportWidth = Math.max(1, Math.round(window.innerWidth));
  const viewportHeight = Math.max(1, Math.round(window.innerHeight));

  const cropX = rect
    ? Math.max(0, Math.min(viewportWidth - 1, Math.round(rect.x)))
    : 0;
  const cropY = rect
    ? Math.max(0, Math.min(viewportHeight - 1, Math.round(rect.y)))
    : 0;
  const cropW = rect
    ? Math.max(1, Math.min(viewportWidth - cropX, Math.round(rect.width)))
    : viewportWidth;
  const cropH = rect
    ? Math.max(1, Math.min(viewportHeight - cropY, Math.round(rect.height)))
    : viewportHeight;

  const assetCache = new Map<string, string | null>();
  const [cssText, { cloned: clonedBody, shadowCss }] = await Promise.all([
    collectStylesheets(assetCache),
    cloneNodeWithLiveState(document.body, assetCache),
  ]);

  const docEl = document.documentElement;
  const rootBg =
    window.getComputedStyle(document.body).backgroundColor ||
    window.getComputedStyle(docEl).backgroundColor ||
    "";

  // Build an XHTML document inside SVG <foreignObject> preserving <html> classes/tokens.
  const xhtmlRoot = document.createElementNS(
    "http://www.w3.org/1999/xhtml",
    "html",
  );
  for (const attr of Array.from(docEl.attributes)) {
    if (attr.name !== CAPTURE_IGNORE_ATTR) {
      xhtmlRoot.setAttribute(attr.name, attr.value);
    }
  }
  xhtmlRoot.style.width = `${viewportWidth}px`;
  xhtmlRoot.style.height = `${viewportHeight}px`;
  xhtmlRoot.style.margin = "0";
  xhtmlRoot.style.padding = "0";
  xhtmlRoot.style.overflow = "hidden";

  const styleEl = document.createElementNS(
    "http://www.w3.org/1999/xhtml",
    "style",
  );
  // Disable enter animations inside the static SVG image so open modals and
  // popovers with `animate-in fade-in-0` render visibly instead of at t=0.
  styleEl.textContent = [
    cssText,
    shadowCss,
    "*, *::before, *::after { animation: none !important; transition: none !important; }",
  ]
    .filter(Boolean)
    .join("\n");
  const headEl = document.createElementNS(
    "http://www.w3.org/1999/xhtml",
    "head",
  );
  headEl.appendChild(styleEl);
  xhtmlRoot.appendChild(headEl);

  clonedBody.style.width = `${viewportWidth}px`;
  clonedBody.style.height = `${viewportHeight}px`;
  clonedBody.style.margin = "0";
  clonedBody.style.overflow = "hidden";
  xhtmlRoot.appendChild(clonedBody);

  const serializedHtml = new XMLSerializer().serializeToString(xhtmlRoot);
  // Keep the SVG at the full viewport size so @media queries inside
  // <foreignObject> match the live window instead of collapsing to cropW.
  const svgMarkup = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${viewportWidth}" height="${viewportHeight}" viewBox="0 0 ${viewportWidth} ${viewportHeight}">`,
    `<foreignObject x="0" y="0" width="${viewportWidth}" height="${viewportHeight}">`,
    serializedHtml,
    `</foreignObject>`,
    `</svg>`,
  ].join("");

  const image = await loadSvgImage(svgMarkup);
  const scale = Math.min(window.devicePixelRatio || 1, MAX_SCALE);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(cropW * scale));
  canvas.height = Math.max(1, Math.round(cropH * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context is unavailable.");
  if (rootBg && rootBg !== "transparent") {
    ctx.fillStyle = rootBg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.scale(scale, scale);
  ctx.drawImage(image, -cropX, -cropY, viewportWidth, viewportHeight);

  const blob = await canvasToPngBlob(canvas);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const kind: "clip" | "full-window" = rect ? "clip" : "full-window";
  const filename =
    kind === "clip"
      ? `workstreams-clip-${stamp}.png`
      : `workstreams-window-${stamp}.png`;
  const file = new File([blob], filename, { type: "image/png" });
  const previewUrl = URL.createObjectURL(blob);

  return {
    file,
    previewUrl,
    width: cropW,
    height: cropH,
    kind,
  };
}
