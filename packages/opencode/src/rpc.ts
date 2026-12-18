import type { Rpc } from "@opencode/plugin/rpc";

/**
 * How the TUI part reads the tool registry, which OpenCode 2 exposes to server plugins only. The
 * server part implements `tools`; the TUI part and any other client call it through
 * `client.rpc(toolInspectorRpc)`.
 */
export const toolInspectorRpc = {
  id: "tool-inspector",
  methods: {
    /** Every tool registered at the call's location, after every plugin's changes. */
    tools: {
      input: { type: "object" },
      output: {
        type: "object",
        properties: {
          tools: {
            type: "array",
            items: {
              type: "object",
              properties: {
                id: { type: "string" },
                description: { type: "string" },
                permission: { type: "string" },
                codeMode: { type: "boolean" },
                input: {},
                inputError: { type: "string" },
                codeModeInput: {},
                codeModeInputError: { type: "string" },
                codeModeDescription: { type: "string" },
                namespace: { type: "string" },
              },
              required: ["id", "description", "permission", "codeMode"],
            },
          },
        },
        required: ["tools"],
      },
      errors: {
        /** The tools couldn't be listed; the error's message says why. */
        failed: { type: "object" },
      },
    },
  },
  events: {},
} as const satisfies Rpc.PortableDefinition;

/** One registered tool as the `tools` method returns it. */
export interface ListedTool {
  /** The name the model calls the tool by. */
  readonly id: string;
  readonly description: string;
  /** The permission action the host checks for the tool, such as `edit` for `write`. */
  readonly permission: string;
  /** Whether the tool runs inside Code Mode's `execute` for agents that have Code Mode. */
  readonly codeMode: boolean;
  /** The input as JSON Schema, left out when it couldn't be converted. */
  readonly input?: unknown;
  /** Why `input` is left out. */
  readonly inputError?: string;
  /** The input Code Mode presents instead, for a tool that declares one. */
  readonly codeModeInput?: unknown;
  /** Why `codeModeInput` is left out although the tool declares one. */
  readonly codeModeInputError?: string;
  /** The description Code Mode presents instead, for a tool that declares one. */
  readonly codeModeDescription?: string;
  /** The namespace the tool is registered under, which for an MCP tool is its server's normalized name. */
  readonly namespace?: string;
}

export interface ToolsOutput {
  readonly tools: readonly ListedTool[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Reads the `tools` method's output, which TypeScript sees as `unknown` because the contract is
 * JSON Schema. Skips entries without an id; `undefined` when the output isn't a tool list.
 */
export function listedTools(output: unknown): ListedTool[] | undefined {
  if (!isRecord(output) || !Array.isArray(output.tools)) {
    return undefined;
  }
  const tools: ListedTool[] = [];
  for (const item of output.tools as unknown[]) {
    if (!isRecord(item) || typeof item.id !== "string" || item.id === "") {
      continue;
    }
    tools.push({
      id: item.id,
      description: typeof item.description === "string" ? item.description : "",
      permission:
        typeof item.permission === "string" && item.permission !== ""
          ? item.permission
          : item.id,
      codeMode: item.codeMode === true,
      ...(Object.hasOwn(item, "input") ? { input: item.input } : {}),
      ...(typeof item.inputError === "string"
        ? { inputError: item.inputError }
        : {}),
      ...(Object.hasOwn(item, "codeModeInput")
        ? { codeModeInput: item.codeModeInput }
        : {}),
      ...(typeof item.codeModeInputError === "string"
        ? { codeModeInputError: item.codeModeInputError }
        : {}),
      ...(typeof item.codeModeDescription === "string"
        ? { codeModeDescription: item.codeModeDescription }
        : {}),
      ...(typeof item.namespace === "string" && item.namespace !== ""
        ? { namespace: item.namespace }
        : {}),
    });
  }
  return tools;
}
