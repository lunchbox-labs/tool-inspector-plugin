/**
 * What every host's permission rules have in common: an ordered list of rules, each naming a
 * permission, an input pattern and an action, where a later matching rule wins.
 */

export type PermissionAction = "allow" | "ask" | "deny";

export type ToolAccess = PermissionAction | "unknown";

export type AgentMode = "primary" | "subagent" | "all" | "unknown";

export interface PermissionRuleInput {
  readonly permission: string;
  readonly pattern: string;
  readonly action: PermissionAction;
}

/** An input pattern whose access differs from the tool's general access. */
export interface PatternAccess {
  readonly pattern: string;
  readonly access: PermissionAction;
}

/**
 * What a tool's own code asks the host about when it's called. Neither host checks calls itself, so
 * the rules for a tool's permission apply to a call only as far as the tool asks:
 * - `input`: about the call's input, such as a path or command, which the rules' patterns match.
 * - `everything`: always about the pattern `*`, whatever the input.
 * - `nothing`: never about the tool itself, though it can ask under other permissions.
 * - `unknown`: the host doesn't say, as for a plugin's tool.
 */
export type AsksAbout = "input" | "everything" | "nothing" | "unknown";

export interface ToolCheck {
  readonly asksAbout: AsksAbout;
  /** What else the host checks for this tool, or when it doesn't. */
  readonly notes?: readonly string[];
}

export interface AccessDecision {
  /**
   * Access for inputs that no pattern in `exceptions` matches. The host can still ask at call time for
   * paths outside the project (the `external_directory` permission), and an `ask` the user already
   * answered with "always" may already be allowed for matching calls.
   */
  readonly access: ToolAccess;
  /** Pattern-specific access in the host's precedence order: a later entry wins over an earlier one when both match. */
  readonly exceptions: readonly PatternAccess[];
  /**
   * Whether the host offers the tool to the model at all, which Kilo and OpenCode decide
   * differently. `undefined` when the rules can't be read.
   */
  readonly offeredToModel: boolean | undefined;
}

export interface AgentToolAccess extends AccessDecision {
  readonly agent: string;
  readonly mode: AgentMode;
  readonly hidden: boolean;
  /** One of the host's own agents. Its hidden ones, such as `title`, never take tool calls. */
  readonly native: boolean;
  /** For agents with mode `all`: access when the agent runs as a subagent, present only when it differs. */
  readonly whenSubagent?: AccessDecision;
}

export interface ToolAgentAccess extends ToolCheck {
  readonly tool: string;
  /** The permission name the host checks for this tool, such as `edit` for `write`. */
  readonly permission: string;
  readonly agents: readonly AgentToolAccess[];
}

export const unknownDecision: AccessDecision = {
  access: "unknown",
  exceptions: [],
  offeredToModel: undefined,
};

const compiledWildcards = new Map<string, RegExp>();

export function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null
    ? (Reflect.get(value, key) as unknown)
    : undefined;
}

export function isPermissionAction(value: unknown): value is PermissionAction {
  return value === "allow" || value === "ask" || value === "deny";
}

export function readMode(mode: unknown): AgentMode {
  return mode === "primary" || mode === "subagent" || mode === "all"
    ? mode
    : "unknown";
}

// Same matching as the hosts' wildcard helper, including its trailing " *"
// special case, slash normalization and case-insensitive matching on Windows.
function compileWildcard(pattern: string, flags: string): RegExp {
  let expression = pattern
    .replaceAll("\\", "/")
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".");
  if (expression.endsWith(" .*")) {
    expression = `${expression.slice(0, -3)}( .*)?`;
  }
  return new RegExp(`^${expression}$`, flags);
}

function matchesWildcard(input: string, pattern: string): boolean {
  const flags = process.platform === "win32" ? "si" : "s";
  const key = `${flags}:${pattern}`;
  let compiled = compiledWildcards.get(key);
  if (compiled === undefined) {
    compiled = compileWildcard(pattern, flags);
    compiledWildcards.set(key, compiled);
  }
  return compiled.test(input.replaceAll("\\", "/"));
}

// A trailing " *" also matches nothing, so "* *" covers every input too.
export function isCatchAllPattern(pattern: string): boolean {
  return /^\*+(?: \*)?$/.test(pattern);
}

export function rulesNaming(
  permission: string,
  rules: readonly PermissionRuleInput[],
): PermissionRuleInput[] {
  return rules.filter((rule) => matchesWildcard(permission, rule.permission));
}

/** The general access and pattern exceptions that the rules naming a tool's permission give it. */
export function decide(
  asksAbout: AsksAbout,
  matching: readonly PermissionRuleInput[],
  offeredToModel: boolean,
): AccessDecision {
  if (!offeredToModel) {
    return { access: "deny", exceptions: [], offeredToModel };
  }
  if (asksAbout === "nothing") {
    return { access: "allow", exceptions: [], offeredToModel };
  }
  if (asksAbout === "everything") {
    const lastRule = matching.findLast((rule) =>
      matchesWildcard("*", rule.pattern),
    );
    return {
      access: lastRule?.action ?? "ask",
      exceptions: [],
      offeredToModel,
    };
  }
  const lastCatchAll = matching.findLastIndex((rule) =>
    isCatchAllPattern(rule.pattern),
  );
  const access = matching[lastCatchAll]?.action ?? "ask";
  const exceptions: PatternAccess[] = [];
  for (const rule of matching.slice(lastCatchAll + 1)) {
    const earlier = exceptions.findIndex(
      (exception) => exception.pattern === rule.pattern,
    );
    if (earlier !== -1) {
      exceptions.splice(earlier, 1);
    }
    exceptions.push({ pattern: rule.pattern, access: rule.action });
  }
  const firstChange = exceptions.findIndex(
    (exception) => exception.access !== access,
  );
  return {
    access,
    exceptions: firstChange === -1 ? [] : exceptions.slice(firstChange),
    offeredToModel,
  };
}

export function sameDecision(
  first: AccessDecision,
  second: AccessDecision,
): boolean {
  return (
    first.access === second.access &&
    first.offeredToModel === second.offeredToModel &&
    first.exceptions.length === second.exceptions.length &&
    first.exceptions.every(
      (exception, index) =>
        exception.pattern === second.exceptions[index]?.pattern &&
        exception.access === second.exceptions[index].access,
    )
  );
}
