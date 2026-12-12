import { sidebarThread, section } from "./fixtures.ts";
import { mount, mountWithBands } from "./sidebar-fixture.tsx";

/** Mounts a real sidebar with only Alpha and one row unless a case needs more. */
export const mountOneWorkstream = (
  threads: Parameters<typeof mount>[0] = [
    sidebarThread("parent", { sectionId: "sec_a", title: "Parent task" }),
  ],
  options: Parameters<typeof mount>[1] = {},
) =>
  mount(threads, {
    ...options,
    sections: options.sections ?? [section("sec_a", "Alpha")],
  });

/** Requests the same two bands as the full-list fixture, with one workstream. */
export const mountOneWorkstreamWithBands = (
  threads: Parameters<typeof mountWithBands>[0] = [
    sidebarThread("parent", { sectionId: "sec_a", title: "Parent task" }),
  ],
  options: Parameters<typeof mountWithBands>[1] = {},
) =>
  mountWithBands(threads, {
    ...options,
    sections: options.sections ?? [section("sec_a", "Alpha")],
  });
