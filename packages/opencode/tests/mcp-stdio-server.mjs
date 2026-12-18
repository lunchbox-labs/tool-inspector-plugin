// A minimal MCP server for the native check: it talks over stdio, one JSON-RPC message per line,
// opens with the initialize handshake that OpenCode's `protocol: "legacy"` uses, and offers one
// tool. Every other request gets "method not found".
import { createInterface } from "node:readline";

const tool = {
  name: "echo",
  description: "Returns its text.",
  inputSchema: {
    type: "object",
    properties: { text: { type: "string" } },
    required: ["text"],
  },
};

const send = (message) => {
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
};

const results = {
  initialize: (params) => ({
    protocolVersion:
      typeof params?.protocolVersion === "string"
        ? params.protocolVersion
        : "2025-06-18",
    capabilities: { tools: {} },
    serverInfo: {
      name: "native-check",
      title: "Native check",
      version: "1.0.0",
    },
  }),
  ping: () => ({}),
  "tools/list": () => ({ tools: [tool] }),
  "tools/call": (params) => ({
    content: [{ type: "text", text: String(params?.arguments?.text ?? "") }],
  }),
};

for await (const line of createInterface({ input: process.stdin })) {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    continue;
  }
  // A notification has no id and gets no answer.
  if (message === null || typeof message !== "object" || !("id" in message)) {
    continue;
  }
  const result = Object.hasOwn(results, message.method)
    ? results[message.method](message.params)
    : undefined;
  send(
    result === undefined
      ? {
          id: message.id,
          error: { code: -32601, message: `No method ${message.method}` },
        }
      : { id: message.id, result },
  );
}
