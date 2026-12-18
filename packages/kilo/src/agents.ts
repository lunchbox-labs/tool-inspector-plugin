/**
 * Works out which agents may use each tool, following the permission rules
 * Kilo 7.9 applies when it offers tools to a model and when a tool asks for
 * permission.
 *
 * Pass the agents from `client.app.agents()` and either the items of
 * `client.tool.list({ provider, model })` or the ids from `client.tool.ids()`.
 * Each agent's `permission` ruleset already combines the host's defaults, the
 * global `permission` and legacy `tools` settings and the agent's own rules,
 * and disabled agents are already left out. Only permissions are applied here:
 * the host also withholds some tools depending on the model, such as
 * `websearch` without a search provider, and `tool.list` already leaves those
 * out for the model it is given. Kilo also applies input-sensitive guards,
 * saved approvals and hard limits at call time, which these rules don't show.
 */

import {
  type AgentToolAccess,
  type PermissionRuleInput,
  type ToolAgentAccess,
  decide,
  field,
  isPermissionAction,
  readMode,
  sameDecision,
  unknownDecision,
} from "@lunchbox-labs/tool-inspector-core";

export interface AgentInput {
  readonly name: string;
  readonly mode?: string;
  readonly hidden?: boolean;
  readonly native?: boolean;
  readonly permission?: unknown;
}

export type ToolInput = string | { readonly id: string };

export interface ToolAgentAccessOptions {
  /** `experimental.primary_tools` from the host config: tools denied to agents running as subagents. */
  readonly primaryTools?: readonly string[];
  /**
   * `subagent_depth` from the host config, 1 when unset: how many levels of subagents may run. At 0
   * the host starts no subagents, and a subagent the top-level session starts may use `task` only
   * when this is at least 2.
   */
  readonly subagentDepth?: number;
  /**
   * The permission ruleset of the session the agents would run in, which the host applies after the
   * agent's rules. Pass a top-level session's ruleset: when it spawns a subagent, the host copies only
   * its deny and `external_directory` rules into the subagent's session.
   */
  readonly sessionPermission?: unknown;
}

const editTools = new Set(["edit", "write", "apply_patch"]);
const mcpResourceReadTools = new Set([
  "list_mcp_resources",
  "list_mcp_resource_templates",
  "read_mcp_resource",
]);

function readRule(value: unknown): PermissionRuleInput | undefined {
  const permission = field(value, "permission");
  const pattern = field(value, "pattern");
  const action = field(value, "action");
  if (
    typeof permission !== "string" ||
    typeof pattern !== "string" ||
    !isPermissionAction(action)
  ) {
    return undefined;
  }
  return { permission, pattern, action };
}

function readRuleset(value: unknown): PermissionRuleInput[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const rules: PermissionRuleInput[] = [];
  for (const item of value as unknown[]) {
    const rule = readRule(item);
    if (rule === undefined) {
      return undefined;
    }
    rules.push(rule);
  }
  return rules;
}

function readStringList(value: unknown): string[] | undefined {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    return undefined;
  }
  const strings: string[] = [];
  for (const item of value as unknown[]) {
    if (typeof item !== "string") {
      return undefined;
    }
    strings.push(item);
  }
  return strings;
}

function readDepth(value: unknown): number | undefined {
  if (value === undefined) {
    return 1;
  }
  return typeof value === "number" && Number.isInteger(value) && value >= 0
    ? value
    : undefined;
}

function readItems(value: unknown): unknown[] {
  return Array.isArray(value) ? (value as unknown[]) : [];
}

function readAgent(value: unknown): AgentInput | undefined {
  const name = field(value, "name");
  if (typeof name !== "string") {
    return undefined;
  }
  const mode = field(value, "mode");
  return {
    name,
    mode: typeof mode === "string" ? mode : undefined,
    hidden: field(value, "hidden") === true,
    native: field(value, "native") === true,
    permission: field(value, "permission"),
  };
}

function readToolId(value: unknown): string | undefined {
  const id = typeof value === "string" ? value : field(value, "id");
  return typeof id === "string" ? id : undefined;
}

/**
 * The host withholds a tool only when the last rule for its permission denies the `*` pattern, so
 * a tool can be offered even when every call is denied.
 */
function offered(matching: readonly PermissionRuleInput[]): boolean {
  const lastRule = matching.at(-1);
  return !(lastRule?.pattern === "*" && lastRule.action === "deny");
}

function denyAll(permission: string): PermissionRuleInput {
  return { permission, pattern: "*", action: "deny" };
}

/** Drops repeated rules, keeping the first, as the host does when it builds a subagent's rules. */
function withoutRepeats(
  rules: readonly PermissionRuleInput[],
): PermissionRuleInput[] {
  const seen = new Set<string>();
  return rules.filter((rule) => {
    const key = `${rule.permission}\0${rule.pattern}\0${rule.action}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

interface SubagentSetup {
  readonly sessionRules: readonly PermissionRuleInput[];
  readonly toolsOff: ReadonlySet<string>;
}

/**
 * Mirrors how the host's task tool sets up a subagent that the top-level session starts: the rules
 * it gives the subagent's session, and the tools the subagent's first prompt turns off, which the
 * host doesn't offer to the model. The host also passes on some denies of the agent that starts
 * the subagent; those depend on that agent and aren't included.
 */
function subagentSetup(
  agentRules: readonly PermissionRuleInput[],
  parentSessionRules: readonly PermissionRuleInput[],
  primaryTools: readonly string[],
  subagentDepth: number,
): SubagentSetup {
  const namesPermission = (permission: string) =>
    agentRules.some((rule) => rule.permission === permission);
  // The subagent runs one level down, so it may start subagents only if the limit allows two levels.
  const canTask = 1 < subagentDepth;
  const created = withoutRepeats([
    ...parentSessionRules.filter(
      (rule) =>
        rule.action === "deny" || rule.permission === "external_directory",
    ),
    ...(namesPermission("todowrite") ? [] : [denyAll("todowrite")]),
    ...(namesPermission("task") ? [] : [denyAll("task")]),
    ...primaryTools.map(denyAll),
    ...(canTask ? [] : [denyAll("task")]),
    denyAll("question"),
    denyAll("suggest"),
  ]);
  // Turning a tool off replaces the session's rules for its name with a deny of every input.
  const toolsOff = new Set([
    "question",
    ...(namesPermission("todowrite") ? [] : ["todowrite"]),
    ...(canTask ? [] : ["task"]),
    ...primaryTools,
  ]);
  return {
    sessionRules: [
      ...created.filter((rule) => !toolsOff.has(rule.permission)),
      ...[...toolsOff].map(denyAll),
    ],
    toolsOff,
  };
}

interface Settings {
  readonly sessionRules: readonly PermissionRuleInput[] | undefined;
  readonly primaryTools: readonly string[] | undefined;
  readonly subagentDepth: number | undefined;
}

const neverOffered: Pick<
  AgentToolAccess,
  "access" | "exceptions" | "offeredToModel"
> = {
  access: "deny",
  exceptions: [],
  offeredToModel: false,
};

function agentAccess(
  agent: AgentInput,
  tool: string,
  permission: string,
  { sessionRules, primaryTools, subagentDepth }: Settings,
): AgentToolAccess {
  const mode = readMode(agent.mode);
  const summary = {
    agent: agent.name,
    mode,
    hidden: agent.hidden === true,
    native: agent.native === true,
  };
  const agentRules = readRuleset(agent.permission);
  if (agentRules === undefined) {
    return { ...summary, ...unknownDecision };
  }
  const primaryDecision = () =>
    sessionRules === undefined
      ? unknownDecision
      : decide(permission, [...agentRules, ...sessionRules], offered);
  const subagentDecision = () => {
    if (
      primaryTools === undefined ||
      sessionRules === undefined ||
      subagentDepth === undefined
    ) {
      return unknownDecision;
    }
    // At a depth limit of 0 the host's task tool starts no subagents.
    if (subagentDepth < 1) {
      return neverOffered;
    }
    const setup = subagentSetup(
      agentRules,
      sessionRules,
      primaryTools,
      subagentDepth,
    );
    return setup.toolsOff.has(tool)
      ? neverOffered
      : decide(permission, [...agentRules, ...setup.sessionRules], offered);
  };
  switch (mode) {
    case "subagent":
      return { ...summary, ...subagentDecision() };
    case "all": {
      const asPrimary = primaryDecision();
      const asSubagent = subagentDecision();
      return sameDecision(asPrimary, asSubagent)
        ? { ...summary, ...asPrimary }
        : { ...summary, ...asPrimary, whenSubagent: asSubagent };
    }
    case "primary":
    case "unknown":
      return { ...summary, ...primaryDecision() };
  }
}

export function permissionForTool(toolId: string): string {
  if (editTools.has(toolId)) {
    return "edit";
  }
  if (mcpResourceReadTools.has(toolId)) {
    return "read";
  }
  return toolId;
}

export function resolveToolAgentAccess(
  tools: readonly ToolInput[],
  agents: readonly AgentInput[],
  options: ToolAgentAccessOptions = {},
): ToolAgentAccess[] {
  const settings: Settings = {
    sessionRules: readRuleset(field(options, "sessionPermission") ?? []),
    primaryTools: readStringList(field(options, "primaryTools")),
    subagentDepth: readDepth(field(options, "subagentDepth")),
  };
  const readableAgents = readItems(agents)
    .map(readAgent)
    .filter((agent) => agent !== undefined);
  return readItems(tools)
    .map(readToolId)
    .filter((tool) => tool !== undefined)
    .map((tool) => {
      const permission = permissionForTool(tool);
      return {
        tool,
        permission,
        agents: readableAgents.map((agent) =>
          agentAccess(agent, tool, permission, settings),
        ),
      };
    });
}
