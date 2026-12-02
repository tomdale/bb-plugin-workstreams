import type { BbPluginApi, PluginAgentToolResult } from "@get-bb/plugin-sdk";
import type {
  InteractionAttachment,
  InteractionResponse,
  ToolResult,
} from "./contracts.ts";

export interface ReadableAttachment {
  type: "localImage" | "localFile";
  projectId: string;
  path: string;
  name: string;
  mimeType?: string;
  sizeBytes?: number;
  sourceProjectId?: string;
  sourcePath?: string;
}

/** Copy uploaded composer attachments into the target thread's project. */
export async function copyAttachmentsList(
  bb: BbPluginApi,
  targetProjectId: string,
  attachments: readonly InteractionAttachment[],
): Promise<InteractionAttachment[]> {
  const pathsByProject = new Map<string, Map<string, string>>();
  for (const attachment of attachments) {
    if (attachment.projectId === targetProjectId) continue;
    const paths = pathsByProject.get(attachment.projectId) ?? new Map();
    paths.set(attachment.path, attachment.name ?? "Attachment");
    pathsByProject.set(attachment.projectId, paths);
  }
  const copiedAttachments = new Map<
    string,
    Awaited<ReturnType<typeof bb.sdk.projects.attachments.upload>>
  >();
  for (const [sourceProjectId, paths] of pathsByProject) {
    const results = await Promise.all(
      [...paths].map(async ([path, name]) => {
        const content = await bb.sdk.projects.attachments.read({
          projectId: sourceProjectId,
          path,
        });
        return { name, path, content };
      }),
    );
    for (const { path, name, content } of results) {
      const uploaded = await bb.sdk.projects.attachments.upload({
        projectId: targetProjectId,
        clientFile: content.bytes,
        filename: name,
        mimeType: content.mimeType,
      });
      copiedAttachments.set(JSON.stringify([sourceProjectId, path]), uploaded);
    }
  }
  return attachments.map((attachment) => {
    const copied = copiedAttachments.get(
      JSON.stringify([attachment.projectId, attachment.path]),
    );
    return copied
      ? {
          ...copied,
          projectId: targetProjectId,
          sourceProjectId: attachment.projectId,
          sourcePath: attachment.path,
        }
      : attachment;
  });
}

/** Copy uploaded composer attachments into the questioned thread's project. */
export async function copyAnswerAttachments(
  bb: BbPluginApi,
  targetProjectId: string,
  response: InteractionResponse,
): Promise<InteractionResponse> {
  const all = Object.values(response.answers).flatMap(
    (answer) => answer.attachments ?? [],
  );
  if (all.length === 0) return response;
  const copied = await copyAttachmentsList(bb, targetProjectId, all);
  const bySource = new Map<string, InteractionAttachment>();
  all.forEach((original, index) => {
    bySource.set(
      JSON.stringify([original.projectId, original.path]),
      copied[index]!,
    );
  });
  return {
    answers: Object.fromEntries(
      Object.entries(response.answers).map(([id, answer]) => [
        id,
        {
          ...answer,
          ...(answer.attachments === undefined
            ? {}
            : {
                attachments: answer.attachments.map(
                  (attachment) =>
                    bySource.get(
                      JSON.stringify([attachment.projectId, attachment.path]),
                    ) ?? attachment,
                ),
              }),
        },
      ]),
    ),
  };
}

export type AttachmentContentPart =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string };

/** Convert attachments into agent-readable image and text content blocks. */
export async function attachmentContentParts(
  bb: BbPluginApi,
  attachments: readonly ReadableAttachment[],
): Promise<AttachmentContentPart[]> {
  return Promise.all(
    attachments.map(async (attachment) => {
      if (
        attachment.sizeBytes !== undefined &&
        attachment.sizeBytes > 256_000
      ) {
        return {
          type: "text" as const,
          text: `Attached file ${attachment.name} is ${attachment.sizeBytes} bytes; it is too large to include in the answer.`,
        };
      }
      const bytes = await bb.sdk.projects.attachments.read({
        projectId: attachment.sourceProjectId ?? attachment.projectId,
        path: attachment.sourcePath ?? attachment.path,
      });
      if (
        attachment.type === "localImage" &&
        !bytes.mimeType.startsWith("image/svg")
      ) {
        return {
          type: "image" as const,
          data: Buffer.from(bytes.bytes).toString("base64"),
          mimeType: bytes.mimeType,
        };
      }
      if (
        attachment.type === "localFile" &&
        (bytes.mimeType.startsWith("text/") ||
          bytes.mimeType === "application/json" ||
          bytes.mimeType.endsWith("+json")) &&
        bytes.sizeBytes <= 256_000
      ) {
        return {
          type: "text" as const,
          text: `Attached file ${attachment.name}:\n${Buffer.from(bytes.bytes).toString("utf8")}`,
        };
      }
      return {
        type: "text" as const,
        text: `Attached file: ${attachment.name} (${attachment.mimeType ?? bytes.mimeType}, ${bytes.sizeBytes} bytes)`,
      };
    }),
  );
}

/** Include pasted images as image content so the answering agent can inspect them. */
export async function agentToolResult(
  bb: BbPluginApi,
  result: ToolResult,
): Promise<PluginAgentToolResult> {
  const attachments = Object.values(result.annotations ?? {}).flatMap(
    (annotation) => annotation.attachments ?? [],
  );
  const content = await attachmentContentParts(bb, attachments);
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify({
          ...result,
        }),
      },
      ...content,
    ],
  };
}
