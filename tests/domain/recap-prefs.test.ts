import { expect, it } from "vitest";
import { parseRecapPrefs } from "../../src/domain/recapPrefs.ts";

it("fills defaults for missing or invalid preferences", () => {
  expect(parseRecapPrefs(null)).toEqual({
    required: true,
    reminders: 3,
    layout: "full",
    replies: false,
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

it("clamps reminders to their range", () => {
  expect(parseRecapPrefs({ reminders: 99 }).reminders).toBe(10);
  expect(parseRecapPrefs({ reminders: -1 }).reminders).toBe(0);
});

it("ignores retired hash color fields in stored preferences", () => {
  const prefs = parseRecapPrefs({
    hashDigits: "#336699",
    hashLetters: "#445566",
  });
  expect(prefs).toEqual({
    required: true,
    reminders: 3,
    layout: "full",
    replies: false,
  });
});
