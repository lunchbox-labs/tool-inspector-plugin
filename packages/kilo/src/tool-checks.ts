/**
 * What each of Kilo 7.9's own tools asks permission for when it's called, by tool id. This follows
 * the tools' source (upstream `packages/opencode/src/tool` and `packages/opencode/src/kilocode`).
 */

import type { ToolCheck } from "@lunchbox-labs/tool-inspector-core";

interface KiloToolCheck extends ToolCheck {
  /** The permission calls are checked under, where it isn't the one Kilo withholds the tool under. */
  readonly permission?: string;
}

const input: KiloToolCheck = { asksAbout: "input" };
const everything: KiloToolCheck = { asksAbout: "everything" };
const nothing: KiloToolCheck = { asksAbout: "nothing" };
const unknown: KiloToolCheck = { asksAbout: "unknown" };

const protectedConfigPaths: KiloToolCheck = {
  asksAbout: "input",
  notes: [
    "Kilo checks protected config paths separately; broad read grants do not automatically authorize sensitive .env files.",
  ],
};

const toolChecks: Readonly<Record<string, KiloToolCheck>> = {
  read: protectedConfigPaths,
  edit: protectedConfigPaths,
  write: protectedConfigPaths,
  apply_patch: protectedConfigPaths,
  list_mcp_resources: input,
  list_mcp_resource_templates: input,
  read_mcp_resource: input,
  bash: input,
  glob: input,
  grep: input,
  webfetch: input,
  websearch: input,
  skill: input,
  task: input,
  goal: input,
  goal_report: input,
  browser_open: input,
  kilo_memory_recall: input,
  kilo_memory_save: input,
  notebook_edit: input,
  notebook_execute: input,
  notebook_read: input,
  repo_clone: input,
  repo_overview: input,
  semantic_search: input,
  agent_manager: {
    asksAbout: "input",
    notes: [
      "Agent manager prompt, stop, move and answer actions need exact action rules; broad grants can still ask first.",
    ],
  },
  background_process: {
    asksAbout: "input",
    permission: "bash",
    notes: [
      "Only the command to start or monitor is checked. Listing, reading logs, restarting and stopping aren't.",
    ],
  },
  generate_image: { asksAbout: "input", permission: "write" },
  kilo_local_recall: {
    asksAbout: "input",
    permission: "recall",
    notes: ["Reading one of this project's sessions isn't checked."],
  },
  send_file: { ...protectedConfigPaths, permission: "read" },

  board_post: everything,
  board_read: everything,
  lsp: everything,
  todowrite: everything,

  execute: {
    asksAbout: "nothing",
    notes: ["Each MCP tool it calls is checked under that tool's own name."],
  },

  agent_manager_models: nothing,
  cancel_wakeup: nothing,
  chart: nothing,
  compact: nothing,
  cron_create: nothing,
  cron_delete: nothing,
  cron_list: nothing,
  get_context_info: nothing,
  link_pr: nothing,
  notify_user: nothing,
  open_plan: nothing,
  plan_exit: nothing,
  question: nothing,
  schedule_wakeup: nothing,
  suggest: nothing,
};

export function toolCheck(tool: string): KiloToolCheck {
  return Object.hasOwn(toolChecks, tool) ? toolChecks[tool] : unknown;
}
