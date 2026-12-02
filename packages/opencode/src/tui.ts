import type { Plugin } from "@opencode/plugin/tui";
import { createToolInspectorTui } from "@lunchbox-labs/tool-inspector-core/v2/tui";
import { opencodeHost } from "./host.ts";

/** The TUI part: the `/tools` browser, which reads tools through the server part. */
const tui: Plugin.Definition = createToolInspectorTui(opencodeHost);

export default tui;
