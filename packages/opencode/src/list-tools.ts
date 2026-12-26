import type { Plugin } from "@opencode/plugin";
import {
  type SchemaLoaders,
  type ZodConverter,
  inputJsonSchema,
} from "./input-schema.ts";
import type { ListedTool, ToolsOutput } from "./rpc.ts";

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

/**
 * Core's `field` would bring the TUI part's permission code into the chunk the server part loads,
 * so the server part keeps its own.
 */
function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null
    ? (Reflect.get(value, key) as unknown)
    : undefined;
}

export async function listTools(
  registered: readonly RegisteredTool[],
): Promise<ToolsOutput> {
  const tools: ListedTool[] = [];
  for (const tool of registered) {
    // A JavaScript plugin can register a tool with options of any type, and one wrong value
    // would make the whole answer invalid.
    const options: unknown = tool.options;
    const permission = field(options, "permission");
    const codeMode = field(options, "codemode");
    const namespace = field(options, "namespace");
    const input = await inputJsonSchema(tool.input, hostLoaders);
    // Code Mode can present a tool with an input and a description of its own.
    const codeModeInput: unknown = field(codeMode, "input");
    const override =
      codeModeInput === undefined || codeModeInput === null
        ? undefined
        : await inputJsonSchema(codeModeInput, hostLoaders);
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
      ...(typeof namespace === "string" && namespace !== ""
        ? { namespace }
        : {}),
    });
  }
  return { tools };
}
