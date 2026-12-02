/**
 * What every host's permission rules have in common: an ordered list of rules, each naming a
 * permission, an input pattern and an action, where a later matching rule wins. Each API
 * generation's module reads its host's rules into this shape and decides when a tool is withheld
 * from the model.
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
   * Whether the host offers the tool to the model at all, which each API generation decides its
   * own way. `undefined` when the rules can't be read.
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

export interface ToolAgentAccess {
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

function runsOnWindows(): boolean {
  return typeof process !== "undefined" && process.platform === "win32";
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
  const flags = runsOnWindows() ? "si" : "s";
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

/**
 * The general access and pattern exceptions the rules give one permission. `offered` receives the
 * rules that name the permission, in order, and says whether the host still offers the tool.
 */
export function decide(
  permission: string,
  rules: readonly PermissionRuleInput[],
  offered: (matching: readonly PermissionRuleInput[]) => boolean,
): AccessDecision {
  const matching = rules.filter((rule) =>
    matchesWildcard(permission, rule.permission),
  );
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
    if (exceptions.length === 0 && rule.action === access) {
      continue;
    }
    exceptions.push({ pattern: rule.pattern, access: rule.action });
  }
  const firstChange = exceptions.findIndex(
    (exception) => exception.access !== access,
  );
  return {
    access,
    exceptions: firstChange === -1 ? [] : exceptions.slice(firstChange),
    offeredToModel: offered(matching),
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
