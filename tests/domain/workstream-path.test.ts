import { expect, it } from "vitest";
import {
  proposalPath,
  workstreamPath,
} from "../../src/domain/workstream-path.ts";
it("distinguishes repeated feature names under different component scopes", () => {
  const workstreams = [
    { id: "p", name: "Lantern", parentId: null, description: "", aliases: [] },
    { id: "a", name: "Archive", parentId: "p", description: "", aliases: [] },
    { id: "b", name: "Sharing", parentId: "p", description: "", aliases: [] },
    { id: "x", name: "Settings", parentId: "a", description: "", aliases: [] },
    { id: "y", name: "Settings", parentId: "b", description: "", aliases: [] },
  ];
  expect(workstreamPath("x", workstreams)).toBe("Lantern › Archive › Settings");
  expect(workstreamPath("y", workstreams)).toBe("Lantern › Sharing › Settings");
});

it("formats proposal paths with their existing parent and any missing ancestors", () => {
  const workstreams = [
    { id: "p", name: "Lantern", parentId: null },
    { id: "a", name: "Archive", parentId: "p" },
  ];
  expect(proposalPath({ name: "Audio", parentId: null }, workstreams)).toBe(
    "Audio",
  );
  expect(proposalPath({ name: "Audio", parentId: "p" }, workstreams)).toBe(
    "Lantern › Audio",
  );
  expect(
    proposalPath(
      {
        name: "Voices",
        parentId: "p",
        ancestors: [{ name: "Audio", description: "" }],
      },
      workstreams,
    ),
  ).toBe("Lantern › Audio › Voices");
  expect(
    proposalPath({ name: "Audio", parentId: "missing" }, workstreams),
  ).toBe("Audio");
});
