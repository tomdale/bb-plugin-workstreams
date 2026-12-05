import { expect, it } from "vitest";
import { parseRecapPrefs } from "../../src/domain/recapPrefs.ts";

it("fills defaults for missing or invalid preferences", () => {
  expect(parseRecapPrefs(null)).toEqual({
    required: true,
    layout: "full",
  });
  expect(parseRecapPrefs({ layout: "huge", required: "yes" })).toMatchObject({
    required: true,
    layout: "full",
  });
});

it("keeps a stored minimal layout and reads other stored layouts as full", () => {
  expect(parseRecapPrefs({ layout: "minimal" }).layout).toBe("minimal");
  expect(parseRecapPrefs({ layout: "compact" }).layout).toBe("full");
});

it("ignores retired fields in stored preferences", () => {
  const prefs = parseRecapPrefs({
    reminders: 5,
    hashDigits: "#336699",
    hashLetters: "#445566",
  });
  expect(prefs).toEqual({
    required: true,
    layout: "full",
  });
});
