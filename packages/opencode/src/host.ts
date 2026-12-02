import type { Host } from "@lunchbox-labs/tool-inspector-core";

const editingByModel = [
  "OpenCode offers GPT-5 and later GPT models patch, and every other model edit and write.",
];

/**
 * OpenCode 2 settles some calls beyond the configured rules and withholds a few tools by model,
 * so its notes say what a tool's agents section leaves out.
 */
export const opencodeHost: Host = {
  name: "OpenCode",
  actionLabels: {
    allow: "Allow",
    ask: "Ask",
    deny: "Deny",
  },
  accessNotes: {
    always: [
      "Configured rules only. A saved approval can already allow a call shown as Ask, and a plugin can change a call's outcome.",
    ],
    tool: {
      edit: editingByModel,
      write: editingByModel,
      patch: editingByModel,
      websearch: ["Offered only when a web search provider is set up."],
    },
  },
  nativeAgents: [
    "build",
    "plan",
    "general",
    "explore",
    "compaction",
    "title",
    "summary",
  ],
  serverPartHint:
    'Add the package to "plugins" in opencode.json, not cli.json, and restart OpenCode.',
};
