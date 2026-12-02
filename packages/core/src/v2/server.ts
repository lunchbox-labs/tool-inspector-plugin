import type { Plugin } from "@opencode/plugin";
import { errorText } from "../errors.ts";
import {
  type EffectSchemas,
  type SchemaLoaders,
  type ZodConverter,
  inputJsonSchema,
} from "./input-schema.ts";
import { type ListedTool, type ToolsOutput, toolInspectorRpc } from "./rpc.ts";

type RegisteredTool = Awaited<
  ReturnType<Plugin.Context["tool"]["list"]>
>[number];

/**
 * Imports a module that isn't a dependency. Taking the name as an argument keeps every build from
 * resolving it, so it loads only where a copy is installed beside the plugin.
 */
const importUnbundled = (specifier: string): Promise<unknown> =>
  import(specifier);

const hostLoaders: SchemaLoaders = {
  /** The host maps a plugin's `effect` import to its own copy, the one its tools' schemas come from. */
  effect: async () => (await import("effect")).Schema,
  async zod() {
    const module = await importUnbundled("zod/v4/core");
    if (
      typeof module !== "object" ||
      module === null ||
      typeof Reflect.get(module, "toJSONSchema") !== "function"
    ) {
      throw new Error("zod/v4/core has no toJSONSchema");
    }
    // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- checked above.
    return module as ZodConverter;
  },
};

function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null
    ? (Reflect.get(value, key) as unknown)
    : undefined;
}

/** The registered tools as the `tools` method returns them, each with its input as JSON Schema. */
export async function listTools(
  registered: readonly RegisteredTool[],
  loaders: SchemaLoaders = hostLoaders,
): Promise<ToolsOutput> {
  // One load per call: a failure is reported on each tool that needed the module, and the next
  // call tries again.
  let effect: Promise<EffectSchemas> | undefined;
  let zod: Promise<ZodConverter> | undefined;
  const once: SchemaLoaders = {
    effect: () => (effect ??= loaders.effect()),
    zod: () => (zod ??= loaders.zod()),
  };
  const tools: ListedTool[] = [];
  for (const tool of registered) {
    // A JavaScript plugin can register a tool with options of any type, and one wrong value
    // would make the whole answer invalid.
    const options: unknown = tool.options;
    const permission = field(options, "permission");
    const codeMode = field(options, "codemode");
    const input = await inputJsonSchema(tool.input, once);
    // Code Mode can present a tool with an input and a description of its own.
    const codeModeInput: unknown = field(codeMode, "input");
    const override =
      codeModeInput === undefined || codeModeInput === null
        ? undefined
        : await inputJsonSchema(codeModeInput, once);
    const codeModeDescription = field(codeMode, "description");
    tools.push({
      id: tool.id,
      description: typeof tool.description === "string" ? tool.description : "",
      permission:
        typeof permission === "string" && permission !== ""
          ? permission
          : tool.id,
      codeMode: codeMode !== false,
      ...("error" in input
        ? { inputError: input.error }
        : { input: input.schema }),
      ...(override === undefined
        ? {}
        : "error" in override
          ? { codeModeInputError: override.error }
          : { codeModeInput: override.schema }),
      ...(typeof codeModeDescription === "string"
        ? { codeModeDescription }
        : {}),
    });
  }
  return { tools };
}

/**
 * The server part for a host with the OpenCode 2 plugin API. Such a host lists its tools to
 * server plugins only, so this part answers the TUI part's request for them.
 */
export function createToolInspectorServer(
  loaders: SchemaLoaders = hostLoaders,
): Plugin.Plugin {
  return {
    id: toolInspectorRpc.id,
    async setup(context) {
      const registration = await context.rpc.register(toolInspectorRpc, {
        async tools(_input, call) {
          try {
            return await listTools(await context.tool.list(), loaders);
          } catch (error) {
            // The host replaces any other failure's reason with "RPC call failed".
            return call.error("failed", errorText(error), {});
          }
        },
      });
      return () => registration.dispose();
    },
  };
}
