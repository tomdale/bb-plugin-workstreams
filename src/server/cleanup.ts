import type { BbPluginApi } from "@get-bb/plugin-sdk";

/**
 * Whether any active (unarchived) thread still belongs to `sectionId`,
 * including hidden threads. Archived threads survive removal of an empty BB
 * section, so only active threads block section cleanup.
 */
export async function hasActiveSectionMembers(
  sdk: BbPluginApi["sdk"],
  sectionId: string,
): Promise<boolean> {
  for (let offset = 0; ; offset += 100) {
    const page = await sdk.threads.list({
      sectionId,
      archived: false,
      includeHidden: true,
      limit: 100,
      offset,
    });
    if (
      page.some(
        (thread) =>
          thread.sectionId === sectionId && thread.archivedAt === null,
      )
    )
      return true;
    if (page.length < 100) return false;
  }
}
