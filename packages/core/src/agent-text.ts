import type { AgentToolAccess, ToolAccess, ToolAgentAccess } from "./access.ts";
import type { AccessNotes, Host } from "./host.ts";
import { type TextLine, muted } from "./schema-text.ts";

const accessLabels: Record<ToolAccess, string> = {
  allow: "Allow",
  ask: "Ask",
  deny: "Deny",
  unknown: "Unknown",
};

function agentLines(agent: AgentToolAccess): TextLine[] {
  const { access, exceptions } =
    agent.offeredToModel === false
      ? { access: "deny" as const, exceptions: [] }
      : agent;
  return [
    [{ text: agent.agent, tone: "name" }, muted(`  ${accessLabels[access]}`)],
    ...exceptions.map((exception): TextLine => [
      { text: `  ${exception.pattern}`, tone: "name" },
      muted(`: ${accessLabels[exception.access]}`),
    ]),
  ];
}

/** The host's own hidden agents, such as `compaction` and `title`, never take tool calls. */
function listed(agent: AgentToolAccess): boolean {
  return !(agent.native && agent.hidden);
}

function primaryFirst(left: AgentToolAccess, right: AgentToolAccess): number {
  const rank = (agent: AgentToolAccess) => (agent.mode === "subagent" ? 1 : 0);
  return rank(left) - rank(right);
}

function accessNoteLines(
  { always, permission }: AccessNotes,
  checked: string,
): TextLine[] {
  // An MCP tool can be named like a member that every object inherits.
  const notes = Object.hasOwn(permission, checked) ? permission[checked] : [];
  return [...always, ...notes].map((note) => [muted(note)]);
}

export function agentAccessLines(
  access: ToolAgentAccess,
  host: Host,
): TextLine[] {
  const agents = access.agents.filter(listed).sort(primaryFirst);
  if (agents.length === 0) {
    return [[muted(`${host.name} reported no agents that use tools.`)]];
  }
  const permissionNote: TextLine[] =
    access.permission === access.tool
      ? []
      : [[muted(`Checked as the ${access.permission} permission.`)]];
  return [
    ...permissionNote,
    ...accessNoteLines(host.accessNotes, access.permission),
    ...agents.flatMap(agentLines),
  ];
}
