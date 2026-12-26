import type {
  AgentToolAccess,
  AsksAbout,
  ToolAccess,
  ToolAgentAccess,
} from "./access.ts";
import type { Host } from "./host.ts";
import { type TextLine, muted } from "./schema-text.ts";

const accessLabels: Record<ToolAccess, string> = {
  allow: "Allow",
  ask: "Ask",
  deny: "Deny",
  unknown: "Unknown",
};

function agentLines({
  agent,
  access,
  exceptions,
}: AgentToolAccess): TextLine[] {
  return [
    [{ text: agent, tone: "name" }, muted(`  ${accessLabels[access]}`)],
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

function checkNotes(asksAbout: AsksAbout, host: Host): string[] {
  switch (asksAbout) {
    case "input":
      return [];
    case "everything":
      return [
        "Every call is checked as *, whatever its input, so rules for particular inputs don't apply.",
      ];
    case "nothing":
      return [
        `${host.name} never asks about this tool itself. A rule applies only if it denies the tool for every input.`,
      ];
    case "unknown":
      return [
        "Tool Inspector can't tell whether this tool asks for permission. If it doesn't, it runs without asking unless a rule denies it for every input.",
      ];
  }
}

export function agentAccessLines(
  access: ToolAgentAccess,
  host: Host,
): TextLine[] {
  const agents = access.agents.filter(listed).sort(primaryFirst);
  if (agents.length === 0) {
    return [[muted(`${host.name} reported no agents that use tools.`)]];
  }
  const notes = [
    ...(access.permission === access.tool
      ? []
      : [`Checked as the ${access.permission} permission.`]),
    host.accessNote,
    ...checkNotes(access.asksAbout, host),
    ...(access.notes ?? []),
  ];
  return [
    ...notes.map((note): TextLine => [muted(note)]),
    ...agents.flatMap(agentLines),
  ];
}
