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
const DIM = "#8a9099";
const MUTED = "#4a4f57";
const RUNNING_COLOR = "#58a6ff";
const SNOOZED_COLOR = "#a5b4fc";
const ARCHIVE_COLOR = "#f85149";
const PILL_BG = "#161b22";
const PILL_STROKE = "#2c333d";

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
  const label = clip(flash.text, 13, DIAL_W - 24, true);
  return (
    `<rect x="8" y="75" width="${DIAL_W - 16}" height="21" rx="6" fill="${style.bg}" stroke="${style.stroke}" stroke-width="1"/>` +
    text(label, {
      x: DIAL_W / 2,
      y: 90,
      size: 13,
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
  const size = options.size ?? 11;
  const padX = options.padX ?? 6;
  const height = options.height ?? 18;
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

export type DialStripOptions = {
  readonly filter?: UpNextFilter;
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
  const flash = options.flash ?? null;
  const thread = threads[index];
  if (!thread) {
    const emptyText =
      filter === "on-you"
        ? "No threads on you"
        : filter === "unread"
          ? "No unread threads"
          : "Nothing up next";
    let body = accentBar(
      filter === "all" ? "#252930" : MARK_COLOR["needs-input"],
    );
    if (filter !== "all") {
      const badge = pill(FILTER_LABELS[filter].toUpperCase(), DIAL_PAD, 8, {
        bg: "#261c0e",
        stroke: "#6b4714",
        fg: MARK_COLOR["needs-input"],
      });
      body += badge.svg;
    }
    body += text(emptyText, {
      x: DIAL_W / 2,
      y: filter === "all" ? 56 : 54,
      size: 18,
      fill: DIM,
      anchor: "middle",
    });
    if (flash) body += flashBanner(flash);
    else if (filter !== "all") {
      body += text("Tap to show all", {
        x: DIAL_W / 2,
        y: 84,
        size: 12,
        fill: MUTED,
        anchor: "middle",
      });
    }
    return svg(DIAL_W, DIAL_H, body);
  }

  let body = accentBar(thread.workstream?.color ?? "#2c313a");
  body += mark(thread, DIAL_PAD + 5, 17, 6);

  let rightEdge = DIAL_W - DIAL_PAD;
  if (filter !== "all") {
    const badgeLabel = FILTER_LABELS[filter].toUpperCase();
    const width = Math.ceil(textWidth(badgeLabel, 10, true) + 10);
    const bx = DIAL_W - DIAL_PAD - width + 4;
    body += pill(badgeLabel, bx, 7, {
      bg: filter === "on-you" ? "#261c0e" : "#152130",
      stroke: filter === "on-you" ? "#6b4714" : "#2b4d7a",
      fg: filter === "on-you" ? MARK_COLOR["needs-input"] : RUNNING_COLOR,
      size: 10,
      padX: 5,
      height: 16,
    }).svg;
    rightEdge = bx - 6;
  } else if (options.browsing && threads.length > 1) {
    const pos = `${index + 1}/${threads.length}`;
    body += text(pos, {
      x: DIAL_W - DIAL_PAD + 2,
      y: 20,
      size: 12,
      fill: DIM,
      weight: 600,
      anchor: "end",
    });
    rightEdge = DIAL_W - DIAL_PAD - Math.ceil(textWidth(pos, 12, true)) - 6;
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
      y: 46 + i * 22,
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
    const gap = 11;
    const left = DIAL_W / 2 - ((shown - 1) * gap) / 2;
    for (let i = 0; i < shown; i++) {
      const at = start + i;
      const item = threads[at]!;
      const active = at === index;
      const dotColor = active
        ? "#ffffff"
        : item.mark === "blocked" || item.mark === "failed"
          ? "#8b2d29"
          : item.mark === "needs-input"
            ? "#8c5f14"
            : item.mark === "complete"
              ? "#245c2f"
              : MUTED;
      body += `<circle cx="${left + i * gap}" cy="91" r="${active ? 3 : 2.25}" fill="${dotColor}"/>`;
    }
  }
  return svg(DIAL_W, DIAL_H, body);
}

/**
 * The Queue Pulse dial's touch strip: live workspace queue counters across the
 * top, a proportional urgency bar across the middle, and the shared filter
 * pill + Next hint along the bottom.
 */
export function pulseStrip(
  snapshot: StreamDeckSnapshot,
  filter: UpNextFilter,
  filteredCount: number,
  flash: StripFlash | null = null,
): string {
  const { counts } = snapshot;
  const urgentRed = counts.blocked + counts.failed;
  const accent =
    urgentRed > 0
      ? MARK_COLOR.blocked
      : counts.needsInput > 0
        ? MARK_COLOR["needs-input"]
        : counts.running > 0
          ? RUNNING_COLOR
          : counts.unread > 0
            ? "#ffffff"
            : "#252930";

  let body = accentBar(accent);

  // Top row: compact status counters with colored dots.
  const metrics: { readonly color: string; readonly count: number }[] = [
    { color: MARK_COLOR.blocked, count: urgentRed },
    { color: MARK_COLOR["needs-input"], count: counts.needsInput },
    { color: RUNNING_COLOR, count: counts.running },
    { color: SNOOZED_COLOR, count: counts.snoozed },
  ];
  let cx = DIAL_PAD + 4;
  for (const metric of metrics) {
    const dim = metric.count === 0;
    body += `<circle cx="${cx}" cy="19" r="3.5" fill="${dim ? "#2a2f37" : metric.color}"/>`;
    const label = String(metric.count);
    body += text(label, {
      x: cx + 8,
      y: 24,
      size: 15,
      fill: dim ? MUTED : "#ffffff",
      weight: dim ? 400 : 700,
    });
    cx += 18 + Math.ceil(textWidth(label, 15, true));
  }

  // Right-aligned total Up Next count.
  body += text(`${counts.total}`, {
    x: DIAL_W - DIAL_PAD + 2,
    y: 24,
    size: 14,
    fill: DIM,
    weight: 600,
    anchor: "end",
  });

  // Middle: proportional segmented urgency bar across active Up Next threads.
  const barX = DIAL_PAD;
  const barY = 40;
  const barW = DIAL_W - DIAL_PAD * 2 + 2;
  const barH = 10;
  body += `<rect x="${barX}" y="${barY}" width="${barW}" height="${barH}" rx="5" fill="#181c22"/>`;
  if (counts.total > 0) {
    const threads = upNextThreads(snapshot);
    const segRed = threads.filter(
      (t) => t.mark === "blocked" || t.mark === "failed",
    ).length;
    const segAmber = threads.filter((t) => t.mark === "needs-input").length;
    const segUnread = threads.filter(
      (t) =>
        t.unread &&
        t.mark !== "blocked" &&
        t.mark !== "failed" &&
        t.mark !== "needs-input",
    ).length;
    const segRest = Math.max(0, counts.total - segRed - segAmber - segUnread);
    const segments = [
      { count: segRed, color: MARK_COLOR.blocked },
      { count: segAmber, color: MARK_COLOR["needs-input"] },
      { count: segUnread, color: "#e5e7eb" },
      { count: segRest, color: "#3d4450" },
    ].filter((s) => s.count > 0);
    let sx = barX;
    segments.forEach((segment, idx) => {
      const remaining = barX + barW - sx;
      const width =
        idx === segments.length - 1
          ? remaining
          : Math.max(4, Math.round((segment.count / counts.total) * barW));
      body += `<rect x="${sx}" y="${barY}" width="${Math.min(width, remaining)}" height="${barH}" rx="${idx === 0 || idx === segments.length - 1 ? 5 : 1}" fill="${segment.color}"/>`;
      sx += width;
    });
  } else {
    body += text("All clear", {
      x: DIAL_W / 2,
      y: 62,
      size: 13,
      fill: MUTED,
      anchor: "middle",
    });
  }

  // Bottom row: filter pill + Next hint (or transient flash).
  if (flash) {
    body += flashBanner(flash);
  } else {
    const filterPill = pill(
      `${FILTER_LABELS[filter].toUpperCase()} · ${filteredCount}`,
      DIAL_PAD,
      71,
      {
        bg:
          filter === "on-you"
            ? "#261c0e"
            : filter === "unread"
              ? "#152130"
              : PILL_BG,
        stroke:
          filter === "on-you"
            ? "#6b4714"
            : filter === "unread"
              ? "#2b4d7a"
              : PILL_STROKE,
        fg:
          filter === "on-you"
            ? MARK_COLOR["needs-input"]
            : filter === "unread"
              ? RUNNING_COLOR
              : "#ffffff",
        size: 11,
        padX: 7,
        height: 20,
      },
    );
    body += filterPill.svg;
    body += text("Push: Next", {
      x: DIAL_W - DIAL_PAD + 2,
      y: 85,
      size: 12,
      fill: DIM,
      weight: 500,
      anchor: "end",
    });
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
      size: 16,
      fill: DIM,
      anchor: "middle",
    });
    if (model.flash) body += flashBanner(model.flash);
    else if (model.hasUndo) {
      body += text("Hold strip to undo", {
        x: DIAL_W / 2,
        y: 84,
        size: 12,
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

  // Top row: target pill + truncated target title.
  const targetBadge = pill(target.badge, DIAL_PAD, 6, {
    bg: target.badge === "OPEN" ? "#132318" : PILL_BG,
    stroke: target.badge === "OPEN" ? "#2d6a42" : PILL_STROKE,
    fg: target.badge === "OPEN" ? "#6ee787" : "#d0d7de",
    size: 10,
    padX: 5,
    height: 16,
  });
  body += targetBadge.svg;
  const titleX = DIAL_PAD + targetBadge.width + 6;
  const titleW = DIAL_W - titleX - DIAL_PAD + 2;
  if (titleW > 20) {
    body += text(clip(target.title, 13, titleW, false), {
      x: titleX,
      y: 19,
      size: 13,
      fill: READ_TITLE,
      weight: 500,
    });
  }

  // Middle: prominent dialable action label with left/right arrows.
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
    [18, 16, 14].find(
      (size) => textWidth(choice.label, size, true) <= labelMaxW,
    ) ?? 14;
  const labelText = clip(choice.label, labelSize, labelMaxW, true);
  body += text("‹", {
    x: DIAL_PAD - 2,
    y: 49,
    size: 18,
    fill: choice.index > 0 ? DIM : "#252930",
    weight: 600,
  });
  body += text(labelText, {
    x: DIAL_W / 2,
    y: 49,
    size: labelSize,
    fill: choiceColor,
    weight: 700,
    anchor: "middle",
  });
  body += text("›", {
    x: DIAL_W - DIAL_PAD + 4,
    y: 49,
    size: 18,
    fill: choice.index < choice.count - 1 ? DIM : "#252930",
    weight: 600,
    anchor: "end",
  });

  // Sub-line: wake time / events badge / archive confirmation warning.
  const detailColor = choice.armedArchive
    ? MARK_COLOR["needs-input"]
    : choice.kind === "archive" && target.running
      ? MARK_COLOR.blocked
      : DIM;
  if (choice.eventsToggle !== undefined && !choice.armedArchive) {
    const badgeLabel = choice.eventsToggle ? "+Events" : "Time only";
    const badgeW = Math.ceil(textWidth(badgeLabel, 10, true) + 10);
    const bx = DIAL_W - DIAL_PAD - badgeW + 2;
    body += pill(badgeLabel, bx, 56, {
      bg: choice.eventsToggle ? "#132033" : PILL_BG,
      stroke: choice.eventsToggle ? "#2b4d7a" : PILL_STROKE,
      fg: choice.eventsToggle ? RUNNING_COLOR : DIM,
      size: 10,
      padX: 5,
      height: 16,
    }).svg;
    if (choice.detail) {
      body += text(clip(choice.detail, 12, bx - DIAL_PAD - 6, false), {
        x: DIAL_PAD,
        y: 68,
        size: 12,
        fill: detailColor,
      });
    }
  } else if (choice.detail) {
    body += text(clip(choice.detail, 12, DIAL_W - DIAL_PAD * 2, true), {
      x: DIAL_W / 2,
      y: 68,
      size: 12,
      fill: detailColor,
      weight: choice.armedArchive ? 600 : 400,
      anchor: "middle",
    });
  }

  // Bottom: option pips or transient flash.
  if (model.flash) {
    body += flashBanner(model.flash);
  } else {
    const gap = 10;
    const left = DIAL_W / 2 - ((choice.count - 1) * gap) / 2;
    for (let i = 0; i < choice.count; i++) {
      const isLastArchive = i === choice.count - 1;
      const active = i === choice.index;
      const fill = active
        ? isLastArchive
          ? ARCHIVE_COLOR
          : "#ffffff"
        : isLastArchive
          ? "#5a2424"
          : MUTED;
      body += `<circle cx="${left + i * gap}" cy="90" r="${active ? 3 : 2.25}" fill="${fill}"/>`;
    }
    if (model.hasUndo) {
      body += text("Undo", {
        x: DIAL_W - DIAL_PAD + 2,
        y: 93,
        size: 10,
        fill: RUNNING_COLOR,
        weight: 600,
        anchor: "end",
      });
    }
  }

  return svg(DIAL_W, DIAL_H, body);
}

/**
 * The Snoozed dial's touch strip: wake-time pill, workstream name, count,
 * 2-line thread title, and position dots (or snooze reason / transient flash).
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
      size: 17,
      fill: DIM,
      anchor: "middle",
    });
    if (flash) body += flashBanner(flash);
    return svg(DIAL_W, DIAL_H, body);
  }

  let body = accentBar(thread.workstream?.color ?? SNOOZED_COLOR);

  // Top row: wake badge + workstream + position counter.
  const wakeBadge = pill(thread.wake, DIAL_PAD, 6, {
    bg: "#1b1d33",
    stroke: "#3f4680",
    fg: SNOOZED_COLOR,
    size: 10,
    padX: 5,
    height: 16,
  });
  body += wakeBadge.svg;

  let rightEdge = DIAL_W - DIAL_PAD + 2;
  if (threads.length > 1) {
    const pos = `${index + 1}/${threads.length}`;
    body += text(pos, {
      x: rightEdge,
      y: 19,
      size: 12,
      fill: DIM,
      weight: 600,
      anchor: "end",
    });
    rightEdge -= Math.ceil(textWidth(pos, 12, true)) + 6;
  }

  const wsX = DIAL_PAD + wakeBadge.width + 6;
  if (thread.workstream && rightEdge > wsX + 16) {
    body += text(workstreamLabel(thread.workstream.name, 13, rightEdge - wsX), {
      x: wsX,
      y: 19,
      size: 13,
      fill: thread.workstream.color,
      weight: 600,
    });
  }

  // Middle: 2-line title.
  const lines = wrap(thread.title, 18, DIAL_W - DIAL_PAD * 2, 2, false);
  lines.forEach((line, i) => {
    body += text(line, {
      x: DIAL_PAD,
      y: 44 + i * 21,
      size: 18,
      fill: "#ffffff",
      weight: 500,
    });
  });

  // Bottom: flash, or reason + dots.
  if (flash) {
    body += flashBanner(flash);
  } else if (thread.reason) {
    body += text(clip(thread.reason, 11, DIAL_W - DIAL_PAD * 2, false), {
      x: DIAL_PAD,
      y: 91,
      size: 11,
      fill: DIM,
    });
  } else {
    const shown = Math.min(threads.length, 12);
    const start = Math.min(
      Math.max(0, index - Math.floor(shown / 2)),
      threads.length - shown,
    );
    const gap = 11;
    const left = DIAL_W / 2 - ((shown - 1) * gap) / 2;
    for (let i = 0; i < shown; i++) {
      body += `<circle cx="${left + i * gap}" cy="91" r="${start + i === index ? 3 : 2.25}" fill="${start + i === index ? SNOOZED_COLOR : MUTED}"/>`;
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
