// @vitest-environment jsdom
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DraftTextarea } from "../../src/app/DraftTextarea.tsx";

const APP_ROOT = resolve(__dirname, "../../src/app");

function walk(dir: string, ext: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, ext));
    else if (entry.name.endsWith(ext)) out.push(full);
  }
  return out;
}

afterEach(cleanup);

describe("typing performance invariants", () => {
  it("uses DraftTextarea instead of raw <textarea> across src/app", () => {
    const offenders: string[] = [];
    for (const file of walk(APP_ROOT, ".tsx")) {
      const rel = relative(APP_ROOT, file);
      if (rel === "DraftTextarea.tsx") continue;
      const source = readFileSync(file, "utf8");
      if (/<textarea\b/.test(source)) offenders.push(rel);
    }
    expect(offenders).toEqual([]);
  });

  it("avoids CSS :has() selectors that invalidate whole thread subtrees on edits", () => {
    const universalOffenders: string[] = [];
    const bareSectionOffenders: string[] = [];
    for (const file of walk(APP_ROOT, ".css")) {
      const rel = relative(APP_ROOT, file);
      const css = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
      if (/:has\([^)]*\)\s*>\s*(?:\*|:not\()/.test(css))
        universalOffenders.push(rel);
      if (/(?:^|[},])\s*section:has\(/.test(css))
        bareSectionOffenders.push(rel);
    }
    expect(universalOffenders).toEqual([]);
    expect(bareSectionOffenders).toEqual([]);
  });

  it("DraftTextarea avoids childList mutations during typing and syncs programmatic updates", () => {
    let value = "initial";
    const view = render(
      <DraftTextarea
        aria-label="Draft"
        value={value}
        onChange={(event) => {
          value = event.target.value;
        }}
      />,
    );
    const textarea = view.getByLabelText("Draft") as HTMLTextAreaElement;
    expect(textarea.value).toBe("initial");
    // Must not set defaultValue (which React 19 rewrites on input events).
    expect(textarea.defaultValue).toBe("");
    expect(textarea.childNodes.length).toBe(0);

    let childListMutations = 0;
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === "childList") childListMutations += 1;
      }
    });
    observer.observe(textarea, { childList: true });

    fireEvent.change(textarea, { target: { value: "initial edited" } });
    view.rerender(
      <DraftTextarea
        aria-label="Draft"
        value={value}
        onChange={(event) => {
          value = event.target.value;
        }}
      />,
    );
    expect(textarea.value).toBe("initial edited");

    // Programmatic reset updates DOM value without rewriting defaultValue.
    view.rerender(
      <DraftTextarea
        aria-label="Draft"
        value="reset externally"
        onChange={(event) => {
          value = event.target.value;
        }}
      />,
    );
    expect(textarea.value).toBe("reset externally");

    observer.disconnect();
    expect(childListMutations).toBe(0);
  });
});
