/**
 * Works out which agents may use each tool, following the permission rules
 * hosts with the OpenCode 1 plugin API (Kilo 7.8) apply when they offer tools to
 * a model and when a tool asks for permission.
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
} from "../access.ts";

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

// Mirrors the session rules the host's task tool gives a subagent.
function subagentSessionRules(
  agentRules: readonly PermissionRuleInput[],
  parentSessionRules: readonly PermissionRuleInput[],
  primaryTools: readonly string[],
): PermissionRuleInput[] {
  const namesPermission = (permission: string) =>
    agentRules.some((rule) => rule.permission === permission);
  const inherited = [
    ...parentSessionRules.filter(
      (rule) =>
        rule.action === "deny" || rule.permission === "external_directory",
    ),
    ...["todowrite", "task"]
      .filter((permission) => !namesPermission(permission))
      .map(denyAll),
  ];
  const isInherited = (deny: PermissionRuleInput) =>
    inherited.some(
      (rule) =>
        rule.permission === deny.permission &&
        rule.pattern === deny.pattern &&
        rule.action === deny.action,
    );
  return [
    ...inherited,
    ...primaryTools.map(denyAll).filter((deny) => !isInherited(deny)),
  ];
}

function agentAccess(
  agent: AgentInput,
  permission: string,
  sessionRules: readonly PermissionRuleInput[] | undefined,
  primaryTools: readonly string[] | undefined,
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
  const subagentDecision = () =>
    primaryTools === undefined || sessionRules === undefined
      ? unknownDecision
      : decide(
          permission,
          [
            ...agentRules,
            ...subagentSessionRules(agentRules, sessionRules, primaryTools),
          ],
          offered,
        );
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
  const sessionRules = readRuleset(field(options, "sessionPermission") ?? []);
  const primaryTools = readStringList(field(options, "primaryTools"));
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
          agentAccess(agent, permission, sessionRules, primaryTools),
        ),
      };
    });
}
