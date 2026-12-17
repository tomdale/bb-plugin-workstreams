/**
 * Draws keys and Stream Deck + touch-strip tiles as SVG. Stream Deck
 * rasterizes SVG itself without a browser's text layout, so text is measured
 * here with approximate glyph widths and broken into lines by hand.
 */
import type {
  StreamDeckMark,
  StreamDeckSnapshot,
  StreamDeckSnoozedThread,
  StreamDeckThread,
} from "../../src/domain/streamDeck.ts";
import { FILTER_LABELS, type UpNextFilter } from "./coordinator.ts";
import type { StripFlash, StripFlashTone } from "./gestures.ts";

/** What a key shows when it has no thread to draw. */
export type Notice =
  | "connecting"
  | "offline"
  | "no-bb"
  | "no-token"
  | "refused"
  | "missing"
  | "outdated";

const NOTICE_TEXT: Record<Notice, string> = {
  connecting: "Connecting to BB",
  offline: "Can't reach BB",
  "no-bb": "BB isn't installed",
  "no-token": "Can't get BB's token",
  refused: "BB refused the token",
  missing: "Workstreams not found in BB",
  outdated: "Update this Stream Deck plugin",
};

/** The sidebar's mark colors, as they read on a black key. */
export const MARK_COLOR: Record<StreamDeckMark, string> = {
  blocked: "#f85149",
  "needs-input": "#f5a524",
  complete: "#3fb950",
  failed: "#f85149",
};

// One family: Stream Deck's SVG renderer may not read a fallback list.
const FONT = "Helvetica Neue";
const KEY = 144;
const PAD = 10;
const READ_TITLE = "#c4c8ce";
const DIM = "#9aa2ad";
const MUTED = "#565d68";
const RUNNING_COLOR = "#58a6ff";
const SNOOZED_COLOR = "#a5b4fc";
const ARCHIVE_COLOR = "#f85149";
const PILL_BG = "#191f28";
const PILL_STROKE = "#353e4a";

/**
 * Helvetica Neue's advance widths in hundredths of an em, measured at regular
 * weight; semibold runs about 6% wider. Characters not listed count as an
 * average letter, or a full em from the CJK ranges up.
 */
const GLYPHS =
  "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ .,:;'!|()[]-\u2026&/+·‹›";
const WIDTHS = [
  56, 56, 56, 56, 56, 56, 56, 56, 56, 56, 54, 59, 54, 59, 54, 30, 57, 56, 22,
  22, 52, 22, 85, 56, 57, 59, 59, 33, 50, 32, 56, 50, 76, 52, 50, 48, 65, 69,
  72, 70, 61, 57, 76, 72, 26, 52, 67, 56, 87, 72, 76, 65, 76, 69, 65, 57, 72,
  61, 93, 61, 65, 61, 28, 28, 28, 28, 28, 28, 26, 22, 26, 26, 26, 26, 39, 100,
  63, 33, 58, 28, 33, 33,
];
const WIDTH = new Map([...GLYPHS].map((char, i) => [char, WIDTHS[i]! / 100]));

function charWidth(char: string): number {
  return WIDTH.get(char) ?? (char.codePointAt(0)! >= 0x2e80 ? 1 : 0.56);
}

export function textWidth(text: string, size: number, bold = false): number {
  let em = 0;
  for (const char of text) em += charWidth(char);
  return em * size * (bold ? 1.06 : 1);
}

/** `text` cut short with an ellipsis so that it fits `width`. */
function ellipsize(text: string, size: number, width: number, bold: boolean) {
  let cut = text;
  while (cut.length > 1 && textWidth(`${cut}…`, size, bold) > width)
    cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

/** `text`, or as much of it as fits `width` with an ellipsis. */
function clip(text: string, size: number, width: number, bold: boolean) {
  return textWidth(text, size, bold) <= width
    ? text
    : ellipsize(text, size, width, bold);
}

/**
 * Breaks `text` into at most `maxLines` lines of `width`, ending the last
 * line with an ellipsis when the text runs past it. A word too long for a
 * line is split across lines.
 */
export function wrap(
  text: string,
  size: number,
  width: number,
  maxLines: number,
  bold = false,
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  const fits = (candidate: string) => textWidth(candidate, size, bold) <= width;
  for (let word of words) {
    while (!fits(word) && word.length > 1) {
      // Split an overlong word at the widest prefix that fits a line.
      if (line) lines.push(line);
      line = "";
      let cut = word.length - 1;
      while (cut > 1 && !fits(word.slice(0, cut))) cut--;
      lines.push(word.slice(0, cut));
      word = word.slice(cut);
    }
    const candidate = line ? `${line} ${word}` : word;
    if (fits(candidate)) line = candidate;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  kept[maxLines - 1] = ellipsize(
    `${kept[maxLines - 1]} ${lines[maxLines]}`,
    size,
    width,
    bold,
  );
  return kept;
}

function escape(text: string): string {
  return text.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ]!,
  );
}

type TextOptions = {
  x: number;
  y: number;
  size: number;
  fill: string;
  weight?: number;
  anchor?: "start" | "middle" | "end";
};

function text(value: string, options: TextOptions): string {
  return `<text x="${options.x}" y="${options.y}" font-family="${FONT}" font-size="${options.size}" font-weight="${options.weight ?? 400}" fill="${options.fill}" text-anchor="${options.anchor ?? "start"}">${escape(value)}</text>`;
}

function svg(width: number, height: number, body: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="${width}" height="${height}" fill="#000000"/>${body}</svg>`;
}

/** An SVG as the data URL `setImage` and pixmap feedback accept. */
export function dataUrl(image: string): string {
  return `data:image/svg+xml;base64,${Buffer.from(image).toString("base64")}`;
}

/** The area after the owner in "Owner: Area", as the sidebar names it. */
export function workstreamArea(name: string): string {
  const at = name.indexOf(":");
  const area = at > 0 ? name.slice(at + 1).trim() : "";
  return area || name;
}

/**
 * A workstream's name for `width`: whole when it fits, else its area alone,
 * cut short if even that is too long.
 */
function workstreamLabel(name: string, size: number, width: number): string {
  return textWidth(name, size, true) <= width
    ? name
    : clip(workstreamArea(name), size, width, true);
}

/**
 * A mark as the sidebar draws it: a dot that is solid while the thread is
 * unread and a ring once read.
 */
function mark(thread: StreamDeckThread, cx: number, cy: number, r: number) {
  if (!thread.mark) return "";
  const color = MARK_COLOR[thread.mark];
  return thread.unread
    ? `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${color}"/>`
    : `<circle cx="${cx}" cy="${cy}" r="${r - 1.25}" fill="none" stroke="${color}" stroke-width="2.5"/>`;
}

/** Title sizes a key tries, largest first; most titles take the first. */
const TITLE_SIZES = [22, 19, 17];

/**
 * The title's lines at the largest size that fits `height` without cutting
 * a word in two or the title short, else at the smallest size, cut short.
 * Keys in a row mostly share the first size, so they read as one list.
 */
function fitTitle(title: string, width: number, height: number, bold: boolean) {
  const words = title.trim().split(/\s+/).join(" ");
  for (const size of TITLE_SIZES) {
    const lineHeight = Math.round(size * 1.16);
    const maxLines = Math.max(1, Math.floor(height / lineHeight));
    const lines = wrap(title, size, width, maxLines, bold);
    const whole = lines.join(" ") === words;
    if (whole || size === TITLE_SIZES[TITLE_SIZES.length - 1])
      return { size, lineHeight, lines };
  }
  throw new Error("unreachable");
}

/**
 * One Up Next thread on a key: its mark and workstream across the top, its
 * title below, bold while unread. The title starts at the same height on
 * every key, with or without the top line, so a row of keys reads as a list.
 */
export function threadKey(thread: StreamDeckThread): string {
  let body = mark(thread, PAD + 6, 21, 6.5);
  if (thread.workstream) {
    const x = thread.mark ? PAD + 19 : PAD;
    body += text(workstreamLabel(thread.workstream.name, 15, KEY - x - PAD), {
      x,
      y: 26,
      size: 15,
      fill: thread.workstream.color,
      weight: 600,
    });
  }
  const top = 40;
  const { size, lineHeight, lines } = fitTitle(
    thread.title,
    KEY - PAD * 2,
    KEY - top - PAD,
    thread.unread,
  );
  lines.forEach((line, i) => {
    body += text(line, {
      x: PAD,
      y: top + size + i * lineHeight - Math.round(size * 0.12),
      size,
      fill: thread.unread ? "#ffffff" : READ_TITLE,
      weight: thread.unread ? 600 : 400,
    });
  });
  return svg(KEY, KEY, body);
}

/** A key with no Up Next thread at its position: a short dim rule. */
export function emptyKey(): string {
  return svg(
    KEY,
    KEY,
    `<rect x="60" y="71" width="24" height="2" rx="1" fill="#3a3f46"/>`,
  );
}

/** A key that can't show Up Next yet, saying why in a few words. */
export function noticeKey(notice: Notice): string {
  const lines = wrap(NOTICE_TEXT[notice], 19, KEY - PAD * 2, 4);
  const lineHeight = 23;
  const top = KEY / 2 - (lines.length * lineHeight) / 2 + 16;
  return svg(
    KEY,
    KEY,
    lines
      .map((line, i) =>
        text(line, {
          x: KEY / 2,
          y: top + i * lineHeight,
          size: 19,
          fill: DIM,
          anchor: "middle",
        }),
      )
      .join(""),
  );
}

/** Every thread a key or the dial can show: the rows, then Show more's. */
export function upNextThreads(
  snapshot: StreamDeckSnapshot,
): readonly StreamDeckThread[] {
  return [...snapshot.rows, ...snapshot.more];
}

/**
 * The Next key: how many Up Next threads are unread or wait on you, red when
 * one is blocked, amber when one needs input, over the words "Up Next". A dash
 * stands in for the count until the first snapshot arrives.
 */
export function nextKey(snapshot: StreamDeckSnapshot | null): string {
  const threads = snapshot ? upNextThreads(snapshot) : [];
  const count = threads.filter(
    (thread) => thread.unread || thread.onYou,
  ).length;
  const hasBlocked = threads.some((thread) => thread.mark === "blocked");
  const hasOnYou = threads.some((thread) => thread.onYou);
  const fill =
    count === 0
      ? MUTED
      : hasBlocked
        ? MARK_COLOR.blocked
        : hasOnYou
          ? MARK_COLOR["needs-input"]
          : "#ffffff";
  return svg(
    KEY,
    KEY,
    text(snapshot ? String(count) : "–", {
      x: KEY / 2,
      y: 88,
      size: 66,
      fill,
      weight: 700,
      anchor: "middle",
    }) +
      text("Up Next", {
        x: KEY / 2,
        y: 124,
        size: 20,
        fill: DIM,
        weight: 600,
        anchor: "middle",
      }),
  );
}

/**
 * The Auto-advance key: an amber/slate toggle switch matching Workstreams'
 * sidebar Auto switch, over ON/OFF and "Auto".
 */
export function autoAdvanceKey(enabled: boolean | null): string {
  const trackFill =
    enabled === true
      ? MARK_COLOR["needs-input"]
      : enabled === false
        ? "#2c333d"
        : "#1d222a";
  const thumbX = enabled === true ? 88 : 56;
  const thumbFill = enabled === true ? "#ffffff" : "#9aa2ad";
  const statusLabel = enabled === null ? "–" : enabled ? "ON" : "OFF";
  const statusColor =
    enabled === true
      ? MARK_COLOR["needs-input"]
      : enabled === false
        ? DIM
        : MUTED;
  let body = `<rect x="38" y="24" width="68" height="36" rx="18" fill="${trackFill}"/>`;
  if (enabled !== null) {
    body += `<circle cx="${thumbX}" cy="42" r="13" fill="${thumbFill}"/>`;
  }
  body += text(statusLabel, {
    x: KEY / 2,
    y: 92,
    size: 24,
    fill: statusColor,
    weight: 700,
    anchor: "middle",
  });
  body += text("Auto", {
    x: KEY / 2,
    y: 124,
    size: 20,
    fill: DIM,
    weight: 600,
    anchor: "middle",
  });
  return svg(KEY, KEY, body);
}

const DIAL_W = 200;
const DIAL_H = 100;
const DIAL_PAD = 12;

const FLASH_STYLES: Record<
  StripFlashTone,
  { readonly bg: string; readonly stroke: string; readonly fg: string }
> = {
  ok: { bg: "#102819", stroke: "#2d6a42", fg: "#6ee787" },
  warn: { bg: "#2e1a10", stroke: "#8a5215", fg: "#fbbf24" },
  info: { bg: "#132033", stroke: "#2b4d7a", fg: "#93c5fd" },
};

/** Full-height 4px left accent bar giving visual cohesion across all 4 touch-strip zones. */
function accentBar(color: string): string {
  return `<rect x="0" y="0" width="4" height="${DIAL_H}" fill="${color}"/>`;
}

/** Temporary confirmation toast pinned across the bottom of a touch-strip tile. */
function flashBanner(flash: StripFlash): string {
  const style = FLASH_STYLES[flash.tone];
  const label = clip(flash.text, 15, DIAL_W - 24, true);
  return (
    `<rect x="8" y="70" width="${DIAL_W - 16}" height="26" rx="7" fill="${style.bg}" stroke="${style.stroke}" stroke-width="1"/>` +
    text(label, {
      x: DIAL_W / 2,
      y: 88,
      size: 15,
      fill: style.fg,
      weight: 600,
      anchor: "middle",
    })
  );
}

/** Compact pill badge drawn at `x, y` (left edge). */
function pill(
  label: string,
  x: number,
  y: number,
  options: {
    readonly bg?: string;
    readonly stroke?: string;
    readonly fg?: string;
    readonly size?: number;
    readonly padX?: number;
    readonly height?: number;
  } = {},
): { readonly svg: string; readonly width: number } {
  const size = options.size ?? 13;
  const padX = options.padX ?? 7;
  const height = options.height ?? 21;
  const width = Math.ceil(textWidth(label, size, true) + padX * 2);
  const body =
    `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${Math.round(height / 2)}" fill="${options.bg ?? PILL_BG}" stroke="${options.stroke ?? PILL_STROKE}" stroke-width="1"/>` +
    text(label, {
      x: x + width / 2,
      y: y + Math.round(height * 0.72),
      size,
      fill: options.fg ?? "#ffffff",
      weight: 600,
      anchor: "middle",
    });
  return { svg: body, width };
}

/**
 * The Workstream dial's touch strip: scrubs `All workstreams` plus each active
 * workstream in sidebar order, filtering Up Next on the same deck and toggling
 * Focus in BB on push.
 */
export function workstreamStrip(
  snapshot: StreamDeckSnapshot,
  workstreamId: string | null,
  filter: UpNextFilter,
  flash: StripFlash | null = null,
): string {
  const list = snapshot.workstreams;
  const selectedIndex =
    workstreamId === null
      ? 0
      : Math.max(0, list.findIndex((ws) => ws.id === workstreamId) + 1);
  const selected = selectedIndex === 0 ? null : list[selectedIndex - 1]!;

  const totalThreads = upNextThreads(snapshot);
  const totalCount = totalThreads.length;
  const anyOnYou = totalThreads.some((t) => t.onYou);
  const anyFocused = list.some((ws) => ws.focused);

  const accent = selected
    ? selected.color
    : anyFocused
      ? MARK_COLOR["needs-input"]
      : "#ffffff";
  let body = accentBar(accent);

  // Top row: status pill + right-aligned thread count.
  const badgeText = selected
    ? selected.focused
      ? "FOCUSED"
      : filter !== "all"
        ? FILTER_LABELS[filter].toUpperCase()
        : "FILTER"
    : filter !== "all"
      ? FILTER_LABELS[filter].toUpperCase()
      : "ALL";
  const isAmberBadge =
    (selected !== null && selected.focused) || filter === "on-you";
  const isBlueBadge = !isAmberBadge && filter === "unread";
  body += pill(badgeText, DIAL_PAD, 5, {
    bg: isAmberBadge ? "#2b1f0d" : isBlueBadge ? "#152130" : PILL_BG,
    stroke: isAmberBadge ? "#805314" : isBlueBadge ? "#2b4d7a" : PILL_STROKE,
    fg: isAmberBadge
      ? MARK_COLOR["needs-input"]
      : isBlueBadge
        ? RUNNING_COLOR
        : "#ffffff",
    size: 13,
    padX: 7,
    height: 21,
  }).svg;

  const count = selected ? selected.count : totalCount;
  const countColor = selected
    ? selected.onYou
      ? MARK_COLOR["needs-input"]
      : selected.unread > 0
        ? "#ffffff"
        : DIM
    : anyOnYou
      ? MARK_COLOR["needs-input"]
      : count > 0
        ? "#ffffff"
        : MUTED;
  body += text(String(count), {
    x: DIAL_W - DIAL_PAD + 2,
    y: 22,
    size: 17,
    fill: countColor,
    weight: 700,
    anchor: "end",
  });

  // Middle: prominent workstream name (2 lines max, matching Up Next & Snoozed).
  const title = selected ? workstreamArea(selected.name) : "All workstreams";
  const titleColor = selected ? selected.color : "#ffffff";
  const lines = wrap(title, 19, DIAL_W - DIAL_PAD * 2, 2, true);
  lines.forEach((line, i) => {
    body += text(line, {
      x: DIAL_PAD,
      y: 48 + i * 22,
      size: 19,
      fill: titleColor,
      weight: 600,
    });
  });

  // Bottom: color-coded dots across All + workstreams, or transient flash.
  if (flash) {
    body += flashBanner(flash);
  } else {
    const total = list.length + 1;
    const shown = Math.min(total, 11);
    const start = Math.min(
      Math.max(0, selectedIndex - Math.floor(shown / 2)),
      total - shown,
    );
    const gap = 12;
    const left = DIAL_W / 2 - ((shown - 1) * gap) / 2;
    for (let i = 0; i < shown; i++) {
      const at = start + i;
      const active = at === selectedIndex;
      const dotColor = active
        ? "#ffffff"
        : at === 0
          ? "#6e7681"
          : list[at - 1]!.color;
      body += `<circle cx="${left + i * gap}" cy="91" r="${active ? 3.5 : 2.5}" fill="${dotColor}"${active ? "" : ' fill-opacity="0.65"'}/>`;
    }
  }

  return svg(DIAL_W, DIAL_H, body);
}

export type DialStripOptions = {
  readonly filter?: UpNextFilter;
  readonly workstreamFiltered?: boolean;
  readonly browsing?: boolean;
  readonly flash?: StripFlash | null;
};

/**
 * The Up Next dial's touch strip: workstream accent stripe, thread mark,
 * workstream name, optional filter/position pill, 2-line title, and an
 * urgency-colored dot strip along the bottom (or a transient flash toast).
 */
export function dialStrip(
  threads: readonly StreamDeckThread[],
  index: number,
  options: DialStripOptions = {},
): string {
  const filter = options.filter ?? "all";
  const workstreamFiltered = options.workstreamFiltered ?? false;
  const flash = options.flash ?? null;
  const thread = threads[index];
  if (!thread) {
    const emptyText =
      filter === "on-you"
        ? "No threads on you"
        : filter === "unread"
          ? "No unread threads"
          : workstreamFiltered
            ? "None in workstream"
            : "Nothing up next";
    const isFiltered = filter !== "all" || workstreamFiltered;
    let body = accentBar(isFiltered ? MARK_COLOR["needs-input"] : "#252930");
    if (filter !== "all") {
      body += pill(FILTER_LABELS[filter].toUpperCase(), DIAL_PAD, 6, {
        bg: "#2b1f0d",
        stroke: "#805314",
        fg: MARK_COLOR["needs-input"],
        size: 13,
        padX: 7,
        height: 21,
      }).svg;
    }
    body += text(emptyText, {
      x: DIAL_W / 2,
      y: isFiltered ? 55 : 56,
      size: 18,
      fill: DIM,
      anchor: "middle",
    });
    if (flash) body += flashBanner(flash);
    else if (isFiltered) {
      body += text("Tap to show all", {
        x: DIAL_W / 2,
        y: 86,
        size: 14,
        fill: "#b1b8c0",
        anchor: "middle",
      });
    }
    return svg(DIAL_W, DIAL_H, body);
  }

  let body = accentBar(thread.workstream?.color ?? "#2c313a");
  body += mark(thread, DIAL_PAD + 5, 17, 6.5);

  let rightEdge = DIAL_W - DIAL_PAD;
  if (filter !== "all") {
    const badgeLabel = FILTER_LABELS[filter].toUpperCase();
    const width = Math.ceil(textWidth(badgeLabel, 12, true) + 12);
    const bx = DIAL_W - DIAL_PAD - width + 4;
    body += pill(badgeLabel, bx, 6, {
      bg: filter === "on-you" ? "#2b1f0d" : "#152130",
      stroke: filter === "on-you" ? "#805314" : "#2b4d7a",
      fg: filter === "on-you" ? MARK_COLOR["needs-input"] : RUNNING_COLOR,
      size: 12,
      padX: 6,
      height: 20,
    }).svg;
    rightEdge = bx - 6;
  } else if (options.browsing && threads.length > 1) {
    const pos = `${index + 1}/${threads.length}`;
    body += text(pos, {
      x: DIAL_W - DIAL_PAD + 2,
      y: 21,
      size: 14,
      fill: DIM,
      weight: 600,
      anchor: "end",
    });
    rightEdge = DIAL_W - DIAL_PAD - Math.ceil(textWidth(pos, 14, true)) - 6;
  }

  const x = thread.mark ? DIAL_PAD + 17 : DIAL_PAD;
  if (thread.workstream && rightEdge > x + 16)
    body += text(workstreamLabel(thread.workstream.name, 15, rightEdge - x), {
      x,
      y: 22,
      size: 15,
      fill: thread.workstream.color,
      weight: 600,
    });
  const lines = wrap(thread.title, 19, DIAL_W - DIAL_PAD * 2, 2, thread.unread);
  lines.forEach((line, i) => {
    body += text(line, {
      x: DIAL_PAD,
      y: 47 + i * 22,
      size: 19,
      fill: thread.unread ? "#ffffff" : READ_TITLE,
      weight: thread.unread ? 600 : 400,
    });
  });

  if (flash) {
    body += flashBanner(flash);
  } else {
    const shown = Math.min(threads.length, 12);
    const start = Math.min(
      Math.max(0, index - Math.floor(shown / 2)),
      threads.length - shown,
    );
    const gap = 12;
    const left = DIAL_W / 2 - ((shown - 1) * gap) / 2;
    for (let i = 0; i < shown; i++) {
      const at = start + i;
      const item = threads[at]!;
      const active = at === index;
      const dotColor = active
        ? "#ffffff"
        : item.mark === "blocked" || item.mark === "failed"
          ? "#b33b36"
          : item.mark === "needs-input"
            ? "#b87e1b"
            : item.mark === "complete"
              ? "#2f7d3e"
              : MUTED;
      body += `<circle cx="${left + i * gap}" cy="91" r="${active ? 3.5 : 2.5}" fill="${dotColor}"/>`;
    }
  }
  return svg(DIAL_W, DIAL_H, body);
}

export type TriageChoiceKind = "snooze" | "unsnooze" | "archive";

export type TriageStripModel = {
  readonly target: {
    readonly badge: string;
    readonly title: string;
    readonly color: string | null;
    readonly running: boolean;
  } | null;
  readonly choice: {
    readonly kind: TriageChoiceKind;
    readonly label: string;
    readonly detail: string;
    readonly index: number;
    readonly count: number;
    readonly armedArchive: boolean;
    readonly eventsToggle?: boolean;
  } | null;
  readonly hasUndo: boolean;
  readonly flash: StripFlash | null;
};

/**
 * The Thread Triage dial's touch strip: target thread header (Open in BB or
 * dialed Up Next/Snoozed thread), dialable Snooze preset / Unsnooze / Archive
 * selector in the middle, and choice pips + gesture hints along the bottom.
 */
export function triageStrip(model: TriageStripModel): string {
  if (!model.target || !model.choice) {
    let body = accentBar("#252930");
    body += text("No thread to triage", {
      x: DIAL_W / 2,
      y: 50,
      size: 17,
      fill: DIM,
      anchor: "middle",
    });
    if (model.flash) body += flashBanner(model.flash);
    else if (model.hasUndo) {
      body += text("Hold strip to undo", {
        x: DIAL_W / 2,
        y: 85,
        size: 14,
        fill: RUNNING_COLOR,
        anchor: "middle",
      });
    }
    return svg(DIAL_W, DIAL_H, body);
  }

  const { target, choice } = model;
  const accent =
    choice.kind === "archive"
      ? ARCHIVE_COLOR
      : choice.kind === "unsnooze"
        ? RUNNING_COLOR
        : (target.color ?? MARK_COLOR["needs-input"]);
  let body = accentBar(accent);

  // Top row: larger target pill + readable target title.
  const targetBadge = pill(target.badge, DIAL_PAD, 5, {
    bg: target.badge === "OPEN" ? "#13291b" : PILL_BG,
    stroke: target.badge === "OPEN" ? "#2d6a42" : PILL_STROKE,
    fg: target.badge === "OPEN" ? "#6ee787" : "#e5e9f0",
    size: 12,
    padX: 6,
    height: 20,
  });
  body += targetBadge.svg;
  const titleX = DIAL_PAD + targetBadge.width + 6;
  const titleW = DIAL_W - titleX - DIAL_PAD + 4;
  if (titleW > 20) {
    body += text(clip(target.title, 15, titleW, false), {
      x: titleX,
      y: 20,
      size: 15,
      fill: "#dce1e8",
      weight: 500,
    });
  }

  // Middle: prominent dialable action label with crisp chevrons.
  const choiceColor =
    choice.kind === "archive"
      ? target.running
        ? DIM
        : choice.armedArchive
          ? "#ff7b72"
          : ARCHIVE_COLOR
      : choice.kind === "unsnooze"
        ? RUNNING_COLOR
        : "#ffffff";
  const labelMaxW = DIAL_W - 36;
  const labelSize =
    [20, 18, 16, 15].find(
      (size) => textWidth(choice.label, size, true) <= labelMaxW,
    ) ?? 15;
  const labelText = clip(choice.label, labelSize, labelMaxW, true);
  body += text("‹", {
    x: DIAL_PAD - 3,
    y: 50,
    size: 20,
    fill: choice.index > 0 ? "#a6aeb8" : "#252930",
    weight: 700,
  });
  body += text(labelText, {
    x: DIAL_W / 2,
    y: 50,
    size: labelSize,
    fill: choiceColor,
    weight: 700,
    anchor: "middle",
  });
  body += text("›", {
    x: DIAL_W - DIAL_PAD + 5,
    y: 50,
    size: 20,
    fill: choice.index < choice.count - 1 ? "#a6aeb8" : "#252930",
    weight: 700,
    anchor: "end",
  });

  // Sub-line: larger wake time / +Events toggle / archive confirmation warning.
  const detailColor = choice.armedArchive
    ? MARK_COLOR["needs-input"]
    : choice.kind === "archive" && target.running
      ? MARK_COLOR.blocked
      : "#c4c8ce";
  if (choice.eventsToggle !== undefined && !choice.armedArchive) {
    const badgeLabel = choice.eventsToggle ? "+Events" : "Time only";
    const badgeW = Math.ceil(textWidth(badgeLabel, 13, true) + 14);
    const bx = DIAL_W - DIAL_PAD - badgeW + 4;
    body += pill(badgeLabel, bx, 56, {
      bg: choice.eventsToggle ? "#13243a" : PILL_BG,
      stroke: choice.eventsToggle ? "#34629c" : PILL_STROKE,
      fg: choice.eventsToggle ? "#79c0ff" : "#d0d7de",
      size: 13,
      padX: 7,
      height: 22,
    }).svg;
    if (choice.detail) {
      body += text(clip(choice.detail, 15, bx - DIAL_PAD - 6, false), {
        x: DIAL_PAD,
        y: 72,
        size: 15,
        fill: detailColor,
        weight: 500,
      });
    }
  } else if (choice.detail) {
    body += text(clip(choice.detail, 14, DIAL_W - DIAL_PAD * 2, true), {
      x: DIAL_W / 2,
      y: 72,
      size: 14,
      fill: detailColor,
      weight: choice.armedArchive ? 600 : 500,
      anchor: "middle",
    });
  }

  // Bottom: option pips or transient flash.
  if (model.flash) {
    body += flashBanner(model.flash);
  } else {
    const gap = 11;
    const left = DIAL_W / 2 - ((choice.count - 1) * gap) / 2;
    for (let i = 0; i < choice.count; i++) {
      const isLastArchive = i === choice.count - 1;
      const active = i === choice.index;
      const fill = active
        ? isLastArchive
          ? ARCHIVE_COLOR
          : "#ffffff"
        : isLastArchive
          ? "#7a3030"
          : MUTED;
      body += `<circle cx="${left + i * gap}" cy="91" r="${active ? 3.2 : 2.4}" fill="${fill}"/>`;
    }
    if (model.hasUndo) {
      body += text("Undo", {
        x: DIAL_W - DIAL_PAD + 2,
        y: 94,
        size: 13,
        fill: RUNNING_COLOR,
        weight: 600,
        anchor: "end",
      });
    }
  }

  return svg(DIAL_W, DIAL_H, body);
}

/**
 * The Snoozed dial's touch strip: larger wake-time pill, full-width workstream
 * name, 2-line thread title matching Up Next, and position dots + counter (or
 * snooze reason / transient flash).
 */
export function snoozedStrip(
  threads: readonly StreamDeckSnoozedThread[],
  index: number,
  flash: StripFlash | null = null,
): string {
  const thread = threads[index];
  if (!thread) {
    let body = accentBar("#252930");
    body += text("No snoozed threads", {
      x: DIAL_W / 2,
      y: 54,
      size: 18,
      fill: DIM,
      anchor: "middle",
    });
    if (flash) body += flashBanner(flash);
    return svg(DIAL_W, DIAL_H, body);
  }

  let body = accentBar(thread.workstream?.color ?? SNOOZED_COLOR);

  // Top row: larger wake badge + full-width workstream label (matching Up Next).
  const wakeBadge = pill(thread.wake, DIAL_PAD, 5, {
    bg: "#1e2140",
    stroke: "#4b5499",
    fg: "#c7d2fe",
    size: 13,
    padX: 7,
    height: 21,
  });
  body += wakeBadge.svg;

  const wsX = DIAL_PAD + wakeBadge.width + 7;
  const wsW = DIAL_W - wsX - DIAL_PAD + 4;
  if (thread.workstream && wsW > 16) {
    body += text(workstreamLabel(thread.workstream.name, 15, wsW), {
      x: wsX,
      y: 21,
      size: 15,
      fill: thread.workstream.color,
      weight: 600,
    });
  } else if (threads.length > 1) {
    body += text(`${index + 1}/${threads.length}`, {
      x: DIAL_W - DIAL_PAD + 2,
      y: 21,
      size: 14,
      fill: DIM,
      weight: 600,
      anchor: "end",
    });
  }

  // Middle: 2-line title matching Up Next's weight and vertical rhythm.
  const lines = wrap(thread.title, 19, DIAL_W - DIAL_PAD * 2, 2, true);
  lines.forEach((line, i) => {
    body += text(line, {
      x: DIAL_PAD,
      y: 47 + i * 22,
      size: 19,
      fill: "#ffffff",
      weight: 600,
    });
  });

  // Bottom: flash, or larger snooze reason, or dots + right-aligned counter.
  if (flash) {
    body += flashBanner(flash);
  } else if (thread.reason) {
    body += text(clip(thread.reason, 14, DIAL_W - DIAL_PAD * 2, false), {
      x: DIAL_PAD,
      y: 92,
      size: 14,
      fill: "#b1b8c0",
    });
  } else {
    const posLabel = threads.length > 1 ? `${index + 1}/${threads.length}` : "";
    const posWidth = posLabel
      ? Math.ceil(textWidth(posLabel, 13, true)) + 10
      : 0;
    const shown = Math.min(threads.length, posLabel ? 9 : 12);
    const start = Math.min(
      Math.max(0, index - Math.floor(shown / 2)),
      threads.length - shown,
    );
    const gap = 12;
    const availW = DIAL_W - DIAL_PAD * 2 - posWidth;
    const left = DIAL_PAD + availW / 2 - ((shown - 1) * gap) / 2;
    for (let i = 0; i < shown; i++) {
      body += `<circle cx="${left + i * gap}" cy="91" r="${start + i === index ? 3.2 : 2.4}" fill="${start + i === index ? SNOOZED_COLOR : MUTED}"/>`;
    }
    if (posLabel) {
      body += text(posLabel, {
        x: DIAL_W - DIAL_PAD + 2,
        y: 94,
        size: 13,
        fill: DIM,
        weight: 600,
        anchor: "end",
      });
    }
  }

  return svg(DIAL_W, DIAL_H, body);
}

/** The dial's touch strip while it can't show Workstreams state. */
export function dialNotice(notice: Notice): string {
  return svg(
    DIAL_W,
    DIAL_H,
    accentBar("#252930") +
      text(NOTICE_TEXT[notice], {
        x: DIAL_W / 2,
        y: 56,
        size: 18,
        fill: DIM,
        anchor: "middle",
      }),
  );
}
