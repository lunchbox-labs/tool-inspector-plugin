import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  AgentToolAccess,
  PermissionAction,
} from "@lunchbox-labs/tool-inspector-core";
import { resolveToolAgentAccess } from "../src/access.ts";

const rule = (action: string, effect: PermissionAction, resource = "*") => ({
  action,
  resource,
  effect,
});

// The rules OpenCode 2.4 starts every agent with.
const defaults = [
  rule("*", "allow"),
  rule("skill", "ask", "*@sha256:*"),
  rule("read", "ask", "*.env"),
  rule("read", "ask", "*.env.*"),
  rule("read", "allow", "*.env.example"),
];

function accessFor(
  tool: string | { id: string; permission: string },
  agent: Record<string, unknown>,
  sessionPermissions?: unknown,
): AgentToolAccess {
  const [access] = resolveToolAgentAccess(
    [typeof tool === "string" ? { id: tool, permission: tool } : tool],
    [{ id: "agent", mode: "primary", ...agent }],
    { sessionPermissions },
  );
  return access.agents[0];
}

test("the last rule for every input decides the general access, and later narrower rules are exceptions", () => {
  assert.deepEqual(accessFor("read", { permissions: defaults }), {
    agent: "agent",
    mode: "primary",
    hidden: false,
    native: false,
    access: "allow",
    exceptions: [
      { pattern: "*.env", access: "ask" },
      { pattern: "*.env.*", access: "ask" },
      { pattern: "*.env.example", access: "allow" },
    ],
    offeredToModel: true,
  });
  const reset = accessFor("read", {
    permissions: [...defaults, rule("read", "deny")],
  });
  assert.equal(reset.access, "deny");
  assert.deepEqual(reset.exceptions, []);
});

test("an action with no rule asks, and a rule's action is matched as a wildcard", () => {
  assert.equal(accessFor("shell", { permissions: [] }).access, "ask");
  assert.equal(
    accessFor("github_search", { permissions: [rule("github_*", "deny")] })
      .access,
    "deny",
  );
  assert.equal(
    accessFor("shell", { permissions: [rule("read", "deny")] }).access,
    "ask",
  );
});

test("a tool is checked under the permission the host reports for it", () => {
  const [access] = resolveToolAgentAccess(
    [{ id: "write", permission: "edit" }],
    [
      {
        id: "plan",
        mode: "primary",
        permissions: [rule("*", "allow"), rule("edit", "deny")],
      },
    ],
  );
  assert.equal(access.tool, "write");
  assert.equal(access.permission, "edit");
  assert.equal(access.agents[0].access, "deny");
});

test("a tool is withheld only when every input is certain to be denied", () => {
  const offered = (permissions: unknown[]) =>
    accessFor("shell", { permissions }).offeredToModel;
  assert.equal(offered([rule("shell", "deny")]), false);
  assert.equal(offered([rule("*", "deny")]), false);
  assert.equal(offered([rule("shell", "deny", "* *")]), false);
  // A narrower deny leaves other inputs to the default ask.
  assert.equal(offered([rule("shell", "deny", "rm *")]), true);
  // A narrower allow after a blanket deny can still be reached.
  assert.equal(
    offered([rule("shell", "deny"), rule("shell", "allow", "git status")]),
    true,
  );
  // A narrower deny after a blanket deny adds nothing to reach.
  assert.equal(
    offered([rule("shell", "deny"), rule("shell", "deny", "rm *")]),
    false,
  );
  // A later blanket rule replaces what earlier rules could reach.
  assert.equal(
    offered([rule("shell", "allow", "git status"), rule("shell", "deny")]),
    false,
  );
  assert.equal(offered([rule("shell", "deny"), rule("shell", "ask")]), true);
  assert.equal(offered([]), true);
});

test("the session's rules apply after the agent's, for primary agents and subagents alike", () => {
  const session = [rule("shell", "deny")];
  for (const mode of ["primary", "subagent", "all"]) {
    const access = accessFor("shell", { mode, permissions: defaults }, session);
    assert.equal(access.mode, mode);
    assert.equal(access.access, "deny");
    assert.equal(access.offeredToModel, false);
    assert.equal(access.whenSubagent, undefined);
  }
  assert.equal(
    accessFor("read", { permissions: defaults }, session).access,
    "allow",
  );
});

test("unreadable rules are unknown instead of guessed", () => {
  const unknown = {
    access: "unknown",
    exceptions: [],
    offeredToModel: undefined,
  };
  for (const permissions of [
    undefined,
    "allow",
    [{ action: "read", resource: "*" }],
    [{ action: "read", resource: "*", effect: "maybe" }],
    [rule("read", "allow"), null],
  ]) {
    assert.deepEqual(
      { ...accessFor("read", { permissions }) },
      {
        agent: "agent",
        mode: "primary",
        hidden: false,
        native: false,
        ...unknown,
      },
    );
  }
  assert.equal(
    accessFor("read", { permissions: defaults }, { shell: "deny" }).access,
    "unknown",
  );
});

test("agents are read field by field: unknown modes are kept, entries without an id are skipped, and the host's own are marked", () => {
  const [access] = resolveToolAgentAccess(
    [{ id: "read", permission: "read" }],
    [
      { id: "title", mode: "primary", hidden: true, permissions: [] },
      { id: "custom", mode: "background", permissions: [] },
      { name: "nameless", permissions: [] },
      null,
    ],
    { nativeAgents: ["title"] },
  );
  assert.deepEqual(
    access.agents.map(({ agent, mode, hidden, native }) => ({
      agent,
      mode,
      hidden,
      native,
    })),
    [
      { agent: "title", mode: "primary", hidden: true, native: true },
      { agent: "custom", mode: "unknown", hidden: false, native: false },
    ],
  );
  assert.deepEqual(
    resolveToolAgentAccess([{ id: "read", permission: "read" }], "none"),
    [{ tool: "read", permission: "read", agents: [] }],
  );
});
