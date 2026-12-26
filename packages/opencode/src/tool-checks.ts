/**
 * What each of OpenCode 2.6's own tools asks permission for when it's called, by tool id. The
 * registry gives only the permission a tool is withheld under, so this follows the tools' source
 * (upstream `packages/core/src/tool`, `packages/core/src/automation`, `packages/core/src/plugin` and
 * `packages/plugin-browser`).
 */

import type { ToolCheck } from "@lunchbox-labs/tool-inspector-core";
import type { McpServer } from "./mcp-servers.ts";

export interface ToolPermission {
  readonly id: string;
  readonly permission: string;
  /** The MCP server the tool comes from, if it is matched to one. */
  readonly server?: McpServer | undefined;
}

const input: ToolCheck = { asksAbout: "input" };
const everything: ToolCheck = { asksAbout: "everything" };
const nothing: ToolCheck = { asksAbout: "nothing" };
const unknown: ToolCheck = { asksAbout: "unknown" };

const inputWithPaths: ToolCheck = {
  asksAbout: "input",
  notes: ["A path outside the project is checked as external_directory first."],
};
const generatedMedia: ToolCheck = {
  asksAbout: "input",
  notes: [
    "A path to save to is also checked as edit, an input file as read and an input URL as webfetch. Paths outside the project are checked as external_directory too.",
  ],
};
const directoryOnly: ToolCheck = {
  asksAbout: "nothing",
  notes: [
    "A directory outside the project and its worktrees is checked as external_directory.",
  ],
};
const scheduledWork: ToolCheck = {
  asksAbout: "nothing",
  notes: [
    "What it schedules is checked instead: a command as shell, a script as execute and the tools it uses, a subagent as subagent, and an MCP event as opencode_watch_mcp_event. A prompt to a session isn't checked.",
  ],
};
const publishedArtifact: ToolCheck = {
  asksAbout: "nothing",
  notes: [
    "A folder to publish is checked as read. Publishing anywhere but this OpenCode server is checked as artifact_publish, which only a rule naming it can allow.",
  ],
};

const toolChecks: Readonly<Record<string, ToolCheck>> = {
  read: inputWithPaths,
  edit: inputWithPaths,
  write: inputWithPaths,
  patch: inputWithPaths,
  shell: inputWithPaths,
  glob: inputWithPaths,
  grep: inputWithPaths,
  webfetch: input,
  websearch: input,
  skill: input,
  subagent: input,
  request_secret: input,
  generate_image: generatedMedia,
  generate_video: generatedMedia,
  opencode_list_mcp_resources: input,
  opencode_read_mcp_resource: input,
  opencode_list_mcp_events: input,
  opencode_worktree_remove: input,
  machine_forward: input,

  question: everything,
  todowrite: everything,

  cd: directoryOnly,
  opencode_session_move: directoryOnly,
  automation_create: scheduledWork,
  automation_update: scheduledWork,
  opencode_artifact_create: publishedArtifact,
  opencode_artifact_update: publishedArtifact,
  machine_copy: {
    asksAbout: "nothing",
    notes: [
      "The file it reads is checked as read and the file it writes as edit. Paths outside the project are checked as external_directory first.",
    ],
  },
  machine_move: {
    asksAbout: "nothing",
    notes: [
      "The file it moves is checked as read and edit, and the file it writes as edit. Paths outside the project are checked as external_directory first.",
    ],
  },

  automation_list: nothing,
  automation_pause: nothing,
  automation_resume: nothing,
  automation_delete: nothing,
  cancel: nothing,
  classify: nothing,
  console_watch_events: nothing,
  console_watch_unwatch: nothing,
  console_watch_watch: nothing,
  console_watch_watches: nothing,
  machine_list: nothing,
  machine_unforward: nothing,
  opencode_artifact_read: nothing,
  opencode_artifact_delete: nothing,
  opencode_models: nothing,
  opencode_session_create: nothing,
  opencode_session_interrupt: nothing,
  opencode_session_prompt: nothing,
  opencode_session_read: nothing,
  opencode_session_rename: nothing,
  opencode_session_search: nothing,
  opencode_worktree_create: nothing,
  opencode_worktree_list: nothing,
  structured_output: nothing,
  wait: nothing,
};

export function toolCheck({
  id,
  permission,
  server,
}: ToolPermission): ToolCheck {
  if (Object.hasOwn(toolChecks, id)) {
    return toolChecks[id];
  }
  if (id.startsWith("browser_") && permission === "browser") {
    return input;
  }
  return server === undefined ? unknown : everything;
}
