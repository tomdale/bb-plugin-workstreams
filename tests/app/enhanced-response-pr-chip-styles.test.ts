import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const styles = readFileSync(
  new URL("../../src/app/styles.css", import.meta.url),
  "utf8",
);

it("styles brief pull request chips' interactive states on the links they render as", () => {
  const elements = [
    ...styles.matchAll(/(?<![\w-])([a-z]+)\.ws-enhanced-pr-chip\b/g),
  ].map((match) => match[1]);
  expect(elements.length).toBeGreaterThan(0);
  expect(new Set(elements)).toEqual(new Set(["a"]));
});
