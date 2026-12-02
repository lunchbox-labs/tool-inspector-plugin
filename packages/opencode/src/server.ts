import type { Plugin } from "@opencode/plugin";
import { createToolInspectorServer } from "@lunchbox-labs/tool-inspector-core/v2/server";

/** The server part: answers the TUI part's request for the tools OpenCode has registered. */
const server: Plugin.Plugin = createToolInspectorServer();

export default server;
