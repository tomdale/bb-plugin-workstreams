// @vitest-environment jsdom
import { installTestPluginRuntime } from "@get-bb/plugin-sdk/testing/app";
import { act, cleanup, render } from "@testing-library/react";
import { createElement, useEffect, useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FindingCode,
  SplitFilePath,
  scrollElementsIntoView,
} from "../../../src/app/prReview/FindingCode.tsx";
import type { PrReviewCode } from "../../../src/server/prReview/contracts.ts";

type Runtime = { pluginSdkApp: Record<string, unknown> };
const runtime = () =>
  (globalThis as unknown as { __bbPluginRuntime: Runtime }).__bbPluginRuntime;

const LINE_HEIGHT = 18;
const TOP_PADDING = 16;

function rect(top: number, height: number): DOMRect {
  return {
    x: 0,
    y: top,
    top,
    bottom: top + height,
    left: 0,
    right: 600,
    width: 600,
    height,
    toJSON: () => ({}),
  };
}

function makeCode(lineCount: number): PrReviewCode {
  const lines = Array.from(
    { length: lineCount },
    (_, i) => `const line${i + 1} = ${i + 1};`,
  );
  return {
    path: "src/apply.ts",
    patch: [
      "diff --git a/src/apply.ts b/src/apply.ts",
      "--- a/src/apply.ts",
      "+++ b/src/apply.ts",
      "@@ -190,4 +190,4 @@",
      "-const old190 = 0;",
      "+const new190 = 1;",
    ].join("\n"),
    files: { old: lines.join("\n"), new: lines.join("\n") },
    commentable: {
      LEFT: [],
      RIGHT: Array.from({ length: lineCount }, (_, i) => i + 1),
    },
    threads: [],
    anchor: { status: "current" },
  };
}

function configureScrollerMetrics(
  scroller: HTMLElement,
  {
    clientHeight,
    scrollHeight,
  }: { clientHeight: number; scrollHeight: number },
) {
  Object.defineProperty(scroller, "clientHeight", {
    configurable: true,
    value: clientHeight,
  });
  Object.defineProperty(scroller, "scrollHeight", {
    configurable: true,
    value: scrollHeight,
  });
  scroller.getBoundingClientRect = () => rect(100, clientHeight);
}

/**
 * Attaches a `<diffs-container>` with an open shadow root whose line elements
 * report realistic bounding rects relative to `scroller.scrollTop`.
 */
function populateShadowLines(
  host: HTMLElement,
  scroller: HTMLElement,
  lines: ReadonlyArray<{
    line: number;
    yIndex: number;
    lineType?: string;
  }>,
) {
  const shadow = host.shadowRoot ?? host.attachShadow({ mode: "open" });
  shadow.innerHTML = "";
  for (const item of lines) {
    const el = document.createElement("div");
    el.dataset.line = String(item.line);
    el.dataset.lineIndex = String(item.yIndex);
    if (item.lineType) el.dataset.lineType = item.lineType;
    el.getBoundingClientRect = () =>
      rect(
        100 + TOP_PADDING + item.yIndex * LINE_HEIGHT - scroller.scrollTop,
        LINE_HEIGHT,
      );
    shadow.appendChild(el);
  }
}

beforeEach(installTestPluginRuntime);
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("scrollElementsIntoView", () => {
  function setupScroller(totalLines = 300, clientHeight = 400) {
    const scroller = document.createElement("div");
    configureScrollerMetrics(scroller, {
      clientHeight,
      scrollHeight: TOP_PADDING * 2 + totalLines * LINE_HEIGHT,
    });
    const lineEl = (line: number) => {
      const el = document.createElement("div");
      el.getBoundingClientRect = () =>
        rect(
          100 + TOP_PADDING + (line - 1) * LINE_HEIGHT - scroller.scrollTop,
          LINE_HEIGHT,
        );
      return el;
    };
    return { scroller, lineEl };
  }

  it("centers a highlighted line that starts below the scroll viewport", () => {
    const { scroller, lineEl } = setupScroller(300, 400);
    expect(scrollElementsIntoView(scroller, lineEl(205), null)).toBe(true);
    // Line 205 sits at y = 16 + 204*18 = 3688 (center 3697); viewport center is 200 -> scrollTop = 3497.
    expect(scroller.scrollTop).toBe(3497);
  });

  it("scrolls back up to center a line above the viewport", () => {
    const { scroller, lineEl } = setupScroller(300, 400);
    scroller.scrollTop = 3500;
    expect(scrollElementsIntoView(scroller, lineEl(25), null)).toBe(true);
    // Line 25 sits at y = 16 + 24*18 = 448 (center 457); viewport center is 200 -> scrollTop = 257.
    expect(scroller.scrollTop).toBe(257);
  });

  it("leaves scrollTop alone when the target line is already comfortably visible", () => {
    const { scroller, lineEl } = setupScroller(300, 400);
    scroller.scrollTop = 3497; // Line 205 centered (~194..216 visible)
    expect(scrollElementsIntoView(scroller, lineEl(204), null)).toBe(true);
    expect(scroller.scrollTop).toBe(3497);
  });

  it("aligns the start of an oversized multi-line range near the upper quarter", () => {
    const { scroller, lineEl } = setupScroller(300, 400);
    expect(scrollElementsIntoView(scroller, lineEl(150), lineEl(190))).toBe(
      true,
    );
    // Line 150 top is 16 + 149*18 = 2698; targetTop offset is min(400/4, 72) = 72 -> scrollTop = 2626.
    expect(scroller.scrollTop).toBe(2626);
  });

  it("returns false when elements are not laid out yet", () => {
    const scroller = document.createElement("div");
    scroller.getBoundingClientRect = () => rect(0, 0);
    const el = document.createElement("div");
    el.getBoundingClientRect = () => rect(0, 0);
    expect(scrollElementsIntoView(scroller, el, null)).toBe(false);
  });
});

describe("FindingCode host viewer reveal", () => {
  it("scrolls BB's SourceCode shadow DOM to a hovered trace line and follows subsequent hovers", () => {
    const rafQueue: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

    let viewportEl: HTMLElement | null = null;
    let hostEl: HTMLElement | null = null;

    function FakeSourceCode({ content }: { content: string }) {
      const vpRef = useRef<HTMLDivElement>(null);
      const diffsRef = useRef<HTMLDivElement>(null);
      useEffect(() => {
        viewportEl = vpRef.current;
        hostEl = diffsRef.current;
        if (!viewportEl || !hostEl) return;
        const total = content.split("\n").length;
        configureScrollerMetrics(viewportEl, {
          clientHeight: 400,
          scrollHeight: TOP_PADDING * 2 + total * LINE_HEIGHT,
        });
        // Start with only the top 50 lines rendered (simulating Pierre's virtualizer).
        populateShadowLines(
          hostEl,
          viewportEl,
          Array.from({ length: 50 }, (_, i) => ({ line: i + 1, yIndex: i })),
        );
      }, [content]);
      return (
        <div>
          <div ref={vpRef} data-bb-source-code-viewport="true">
            {createElement("diffs-container", { ref: diffsRef })}
          </div>
        </div>
      );
    }

    const host = runtime();
    const original = host.pluginSdkApp;
    host.pluginSdkApp = {
      ...original,
      experimental_SourceCode: FakeSourceCode,
    };

    try {
      const code = makeCode(250);
      const baseProps = {
        path: "src/apply.ts",
        side: "RIGHT" as const,
        code,
        loading: false,
        view: "file" as const,
        onViewChange: vi.fn(),
        highlight: { start: 10, end: 12 },
        peek: { path: "src/apply.ts", line: 205, code: null },
        tall: false,
        inline: true,
      };

      const view = render(<FindingCode {...baseProps} />);
      expect(viewportEl).not.toBeNull();
      expect(hostEl).not.toBeNull();

      // Frame 1: virtualized estimate scrolls near line 205 so Pierre mounts its chunk.
      act(() => {
        const next = rafQueue.shift();
        next?.(16);
      });
      expect(viewportEl!.scrollTop).toBeGreaterThan(3000);

      // Simulate Pierre mounting lines 180..230 after the viewport moved there.
      populateShadowLines(
        hostEl!,
        viewportEl!,
        Array.from({ length: 51 }, (_, i) => ({
          line: 180 + i,
          yIndex: 179 + i,
        })),
      );

      // Frame 2: exact shadow DOM element for line 205 is verified inside the viewport and polling stops.
      act(() => {
        const next = rafQueue.shift();
        next?.(32);
      });
      // Line 205 sits at y = 3688..3706; viewport height is 400 -> line 205 is centered around 3488..3497.
      const line205Top =
        100 + TOP_PADDING + 204 * LINE_HEIGHT - viewportEl!.scrollTop;
      expect(line205Top).toBeGreaterThanOrEqual(148);
      expect(line205Top + LINE_HEIGHT).toBeLessThanOrEqual(452);
      // Stops polling once revealed.
      expect(rafQueue).toHaveLength(0);

      // Hovering a nearby line (204) that is already comfortably visible leaves scroll stable.
      const settledScrollTop = viewportEl!.scrollTop;
      view.rerender(
        <FindingCode
          {...baseProps}
          peek={{ path: "src/apply.ts", line: 204, code: null }}
        />,
      );
      expect(viewportEl!.scrollTop).toBe(settledScrollTop);

      // Unhovering back to highlight lines 10–12 scrolls back up once those lines mount.
      view.rerender(<FindingCode {...baseProps} peek={null} />);
      populateShadowLines(
        hostEl!,
        viewportEl!,
        Array.from({ length: 50 }, (_, i) => ({ line: i + 1, yIndex: i })),
      );
      act(() => {
        const next = rafQueue.shift();
        next?.(48);
      });
      expect(viewportEl!.scrollTop).toBe(0);
    } finally {
      host.pluginSdkApp = original;
    }
  });

  it("scrolls BB's Diff shadow DOM to the matching side's anchored line", () => {
    const rafQueue: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

    let diffsEl: HTMLElement | null = null;
    function FakeDiff() {
      const ref = useRef<HTMLElement>(null);
      useEffect(() => {
        diffsEl = ref.current;
      }, []);
      return createElement("diffs-container", { ref });
    }

    const host = runtime();
    const original = host.pluginSdkApp;
    host.pluginSdkApp = {
      ...original,
      experimental_Diff: FakeDiff,
    };

    try {
      const code = makeCode(250);
      const view = render(
        <FindingCode
          path="src/apply.ts"
          side="LEFT"
          code={code}
          loading={false}
          view="diff"
          onViewChange={vi.fn()}
          highlight={{ start: 190, end: 190 }}
          peek={null}
          tall={false}
          inline={true}
        />,
      );
      const wrapper = view.container.querySelector<HTMLElement>(
        "[data-ws-pr-review-code] > div + div",
      )!;
      configureScrollerMetrics(wrapper, {
        clientHeight: 200,
        scrollHeight: 2000,
      });
      populateShadowLines(diffsEl!, wrapper, [
        { line: 190, yIndex: 5, lineType: "change-addition" },
        { line: 190, yIndex: 60, lineType: "change-deletion" },
      ]);

      // Next animation frame finds the LEFT-side deletion line at yIndex 60 (not the addition at 5).
      act(() => {
        const next = rafQueue.shift();
        next?.(16);
      });
      // yIndex 60 -> y = 16 + 60*18 = 1096 (center 1105); viewport center is 100 -> scrollTop = 1005.
      expect(wrapper.scrollTop).toBe(1005);
      expect(rafQueue).toHaveLength(0);
    } finally {
      host.pluginSdkApp = original;
    }
  });
});

describe("SplitFilePath", () => {
  it("separates a long monorepo directory prefix from its non-shrinking filename", () => {
    const { container } = render(
      <SplitFilePath path="packages/web/app/settings/workspace/flags/rule-evaluation-sheet.tsx" />,
    );
    const spans = container.querySelectorAll("span > span");
    expect(spans).toHaveLength(2);
    expect(spans[0]!.textContent).toBe(
      "packages/web/app/settings/workspace/flags/",
    );
    expect(spans[0]!.className).toContain("truncate");
    expect(spans[1]!.textContent).toBe("rule-evaluation-sheet.tsx");
    expect(spans[1]!.className).toContain("shrink-0");
  });

  it("renders a root-level filename without an empty directory span", () => {
    const { container } = render(<SplitFilePath path="README.md" />);
    const spans = container.querySelectorAll("span > span");
    expect(spans).toHaveLength(1);
    expect(spans[0]!.textContent).toBe("README.md");
  });
});
