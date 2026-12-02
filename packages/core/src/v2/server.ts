import type { Plugin } from "@opencode/plugin";
import {
  type EffectLoader,
  type EffectSchemas,
  inputJsonSchema,
} from "./input-schema.ts";
import { type ListedTool, type ToolsOutput, toolInspectorRpc } from "./rpc.ts";

type RegisteredTool = Awaited<
  ReturnType<Plugin.Context["tool"]["list"]>
>[number];

/** The host maps a plugin's `effect` import to its own copy, the one its tools' schemas come from. */
const hostEffect: EffectLoader = async () => (await import("effect")).Schema;

/** The registered tools as the `tools` method returns them, each with its input as JSON Schema. */
export async function listTools(
  registered: readonly RegisteredTool[],
  loadEffect: EffectLoader = hostEffect,
): Promise<ToolsOutput> {
  // One load per call: a failure is reported on each tool that needed Effect, and the next call
  // tries again.
  let effect: Promise<EffectSchemas> | undefined;
  const loadOnce: EffectLoader = () => (effect ??= loadEffect());
  const tools: ListedTool[] = [];
  for (const tool of registered) {
    const input = await inputJsonSchema(tool.input, loadOnce);
    tools.push({
      id: tool.id,
      // A JavaScript plugin can register a tool without one.
      description: typeof tool.description === "string" ? tool.description : "",
      permission: tool.options?.permission ?? tool.id,
      codeMode: tool.options?.codemode !== false,
      ...("error" in input
        ? { inputError: input.error }
        : { input: input.schema }),
    });
  }
  return { tools };
}

/**
 * The server part for a host with the OpenCode 2 plugin API. Such a host lists its tools to
 * server plugins only, so this part answers the TUI part's request for them.
 */
export function createToolInspectorServer(
  loadEffect: EffectLoader = hostEffect,
): Plugin.Plugin {
  return {
    id: toolInspectorRpc.id,
    async setup(context) {
      const registration = await context.rpc.register(toolInspectorRpc, {
        tools: async () => listTools(await context.tool.list(), loadEffect),
      });
      return () => registration.dispose();
    },
  };
}
