/**
 * Works out which agents may use each tool, following the permission rules
 * OpenCode 2 applies when it offers tools to a model and when a tool asks for
 * permission.
 *
 * Each agent's `permissions` already combine the host's defaults, the
 * configured rules and the agent's own. The host applies them and then the
 * session's own rules, the last matching rule winning, and a subagent's
 * session starts with its parent's rules, so an agent's access is the same
 * whether it runs as a primary agent or as a subagent. Only these configured
 * rules are applied here: saved approvals can settle an `ask`, plugins can
 * change a call's outcome, and the host withholds some tools by model.
 */

import {
  type AgentToolAccess,
  type PermissionAction,
  type PermissionRuleInput,
  type ToolAgentAccess,
  decide,
  field,
  isCatchAllPattern,
  isPermissionAction,
  readMode,
  unknownDecision,
} from "@lunchbox-labs/tool-inspector-core";

export interface ToolPermission {
  readonly id: string;
  /** The action the host checks for the tool, such as `edit` for `write`. */
  readonly permission: string;
}

export interface ToolAgentAccessOptions {
  /** The current session's own rules, applied after each agent's. Leave out outside a session. */
  readonly sessionPermissions?: unknown;
  /** Ids of the host's own agents, whose hidden ones a tool's detail leaves out. */
  readonly nativeAgents?: readonly string[];
}

function readRule(value: unknown): PermissionRuleInput | undefined {
  const permission = field(value, "action");
  const pattern = field(value, "resource");
  const action = field(value, "effect");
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

/**
 * The host withholds a tool only when every input is certain to be denied: a rule for every input
 * replaces what earlier rules could decide, a narrower rule adds its action, and with no rule for
 * every input the host could still ask.
 */
function offered(matching: readonly PermissionRuleInput[]): boolean {
  const reachable = new Set<PermissionAction>(["ask"]);
  for (const rule of matching) {
    if (isCatchAllPattern(rule.pattern)) {
      reachable.clear();
    }
    reachable.add(rule.action);
  }
  return !(reachable.size === 1 && reachable.has("deny"));
}

function agentAccess(
  agent: unknown,
  permission: string,
  sessionRules: readonly PermissionRuleInput[] | undefined,
  nativeAgents: readonly string[],
): AgentToolAccess | undefined {
  const id = field(agent, "id");
  if (typeof id !== "string") {
    return undefined;
  }
  const summary = {
    agent: id,
    mode: readMode(field(agent, "mode")),
    hidden: field(agent, "hidden") === true,
    native: nativeAgents.includes(id),
  };
  const agentRules = readRuleset(field(agent, "permissions"));
  if (agentRules === undefined || sessionRules === undefined) {
    return { ...summary, ...unknownDecision };
  }
  return {
    ...summary,
    ...decide(permission, [...agentRules, ...sessionRules], offered),
  };
}

/**
 * Reads the session's rules once, up front: the host can change them while the tool list is open,
 * and every tool opened from that list should follow the same ones.
 */
export function createToolAccessResolver(
  agents: unknown,
  options: ToolAgentAccessOptions = {},
): (tool: ToolPermission) => ToolAgentAccess {
  const sessionRules = readRuleset(options.sessionPermissions ?? []);
  const nativeAgents = options.nativeAgents ?? [];
  const listed = Array.isArray(agents) ? (agents as unknown[]) : [];
  return (tool) => ({
    tool: tool.id,
    permission: tool.permission,
    agents: listed
      .map((agent) =>
        agentAccess(agent, tool.permission, sessionRules, nativeAgents),
      )
      .filter((access) => access !== undefined),
  });
}
