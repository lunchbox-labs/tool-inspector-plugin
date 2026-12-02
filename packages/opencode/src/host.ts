import type { Host } from "@lunchbox-labs/tool-inspector-core";

const editingByModel = [
  "OpenCode offers GPT-5 and later GPT models patch, and every other model edit and write.",
];
const outsideProject = [
  "A path outside the project is checked as external_directory first.",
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
      "Configured rules only. A saved approval can already allow a call shown as Ask, and a policy or plugin can still deny or change a call.",
    ],
    permission: {
      read: outsideProject,
      edit: outsideProject,
      shell: outsideProject,
      glob: outsideProject,
      grep: outsideProject,
      cd: [
        "A directory outside the project and its worktrees is checked as external_directory.",
      ],
    },
  },
  toolNotes: {
    edit: editingByModel,
    write: editingByModel,
    patch: editingByModel,
    websearch: ["Offered only when a web search provider is set up."],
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
    'If the package is in cli.json, move it to "plugins" in opencode.jsonc; otherwise run /tools again.',
};
