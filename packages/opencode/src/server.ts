import type { Plugin } from "@opencode/plugin";
import { errorText } from "@lunchbox-labs/tool-inspector-core";
import { listTools } from "./list-tools.ts";
import { toolInspectorRpc } from "./rpc.ts";

/**
 * The server part. OpenCode 2 lists its tools to server plugins only, so this part answers the
 * TUI part's request for them.
 */
const server: Plugin.Plugin = {
  id: toolInspectorRpc.id,
  async setup(context) {
    const registration = await context.rpc.register(toolInspectorRpc, {
      async tools(_input, call) {
        try {
          return await listTools(await context.tool.list());
        } catch (error) {
          // The host replaces any other failure's reason with "RPC call failed".
          return call.error("failed", errorText(error), {});
        }
      },
    });
    return () => registration.dispose();
  },
};

export default server;
