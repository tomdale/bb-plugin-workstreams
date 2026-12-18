import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";

const AUTOMATION_LIMIT = 10;
const RUN_LIMIT = 10;

const automationSchema = z
  .object({
    id: z.string(),
    projectId: z.string(),
    name: z.string(),
    enabled: z.boolean(),
    lastRunAt: z.number().nullable(),
    lastRunThreadId: z.string().nullable(),
    execution: z.object({ targetThreadId: z.string().optional() }),
  })
  .nullable()
  .catch(null);
const listSchema = z.array(automationSchema);
const overviewSchema = z.object({
  automations: z.array(
    z.object({ automation: automationSchema }).nullable().catch(null),
  ),
});
const runsSchema = z.object({
  runs: z.array(z.object({ threadId: z.string().nullable() })),
});

export async function resolveAutomationName(
  sdk: BbPluginApi["sdk"],
  { threadId, projectId }: { threadId: string; projectId?: string | null },
): Promise<string | null> {
  try {
    const rows =
      projectId != null
        ? await sdk.plugins.callRpc({
            pluginId: "automations",
            method: "automations_list",
            input: { projectId },
            outputSchema: listSchema,
            signal: AbortSignal.timeout(2_000),
          })
        : (
            await sdk.plugins.callRpc({
              pluginId: "automations",
              method: "automations_overview",
              input: null,
              outputSchema: overviewSchema,
              signal: AbortSignal.timeout(2_000),
            })
          ).automations.map((entry) => entry?.automation ?? null);

    const automations = rows.flatMap((row) => {
      const name = row?.name.trim();
      return row && name ? [{ ...row, name }] : [];
    });
    const directMatch =
      automations.find(
        (automation) => automation.lastRunThreadId === threadId,
      ) ??
      automations.find(
        (automation) => automation.execution.targetThreadId === threadId,
      );
    if (directMatch) return directMatch.name;

    const candidates = automations
      .filter(
        (automation) => automation.enabled || automation.lastRunAt !== null,
      )
      .sort(
        (a, b) =>
          (b.lastRunAt ?? -1) - (a.lastRunAt ?? -1) ||
          Number(b.enabled) - Number(a.enabled),
      )
      .slice(0, AUTOMATION_LIMIT);

    const matches = await Promise.allSettled(
      candidates.map(async (automation) => {
        const { runs } = await sdk.plugins.callRpc({
          pluginId: "automations",
          method: "automations_runs",
          input: {
            projectId: automation.projectId,
            automationId: automation.id,
            limit: RUN_LIMIT,
          },
          outputSchema: runsSchema,
          signal: AbortSignal.timeout(2_000),
        });
        return runs.some((run) => run.threadId === threadId)
          ? automation.name
          : null;
      }),
    );
    for (const match of matches) {
      if (match.status === "fulfilled" && match.value !== null)
        return match.value;
    }
    return null;
  } catch {
    return null;
  }
}
