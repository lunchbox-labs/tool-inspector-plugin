import assert from "node:assert/strict";
import { test } from "node:test";
import {
  agentAccessLines,
  linesText,
} from "@lunchbox-labs/tool-inspector-core";
import { createToolAccessResolver } from "../src/access.ts";
import { nativeAgents, opencodeHost } from "../src/host.ts";

const allowAll = { action: "*", resource: "*", effect: "allow" } as const;
const always =
  "Configured rules only. A saved approval can already allow a call shown as Ask, and a policy or plugin can still deny or change a call.";
const neverAsks =
  "OpenCode never asks about this tool itself. A rule applies only if it denies the tool for every input.";
const outside =
  "A path outside the project is checked as external_directory first.";

function render(
  tool: { id: string; permission?: string },
  agents: unknown[],
  sessionPermissions?: unknown,
) {
  const access = createToolAccessResolver(agents, {
    sessionPermissions,
    nativeAgents,
  })({ id: tool.id, permission: tool.permission ?? tool.id });
  return linesText(agentAccessLines(access, opencodeHost));
}

test("tools sharing a permission name it and its path check, primary agents first", () => {
  for (const id of ["write", "edit", "patch"]) {
    assert.equal(
      render({ id, permission: "edit" }, [
        { id: "docs", mode: "subagent", permissions: [allowAll] },
        {
          id: "build",
          mode: "all",
          permissions: [
            allowAll,
            { action: "edit", resource: "*.lock", effect: "deny" },
          ],
        },
      ]),
      [
        ...(id === "edit" ? [] : ["Checked as the edit permission."]),
        always,
        outside,
        "build  Allow",
        "  *.lock: Deny",
        "docs  Allow",
      ].join("\n"),
    );
  }
});

test("only tools that take paths say how paths outside the project are checked", () => {
  const build = { id: "build", mode: "primary", permissions: [allowAll] };
  for (const id of ["read", "shell", "glob", "grep"]) {
    assert.equal(
      render({ id }, [build]),
      [always, outside, "build  Allow"].join("\n"),
    );
  }
  assert.equal(
    render({ id: "cd" }, [build]),
    [
      always,
      neverAsks,
      "A directory outside the project and its worktrees is checked as external_directory.",
      "build  Allow",
    ].join("\n"),
  );
  assert.equal(
    render({ id: "websearch" }, [build]),
    [always, "build  Allow"].join("\n"),
  );
  assert.equal(
    render({ id: "opencode_worktree_remove", permission: "edit" }, [build]),
    ["Checked as the edit permission.", always, "build  Allow"].join("\n"),
  );
});

test("a tool checked under other permissions than its own names them", () => {
  const build = { id: "build", mode: "primary", permissions: [allowAll] };
  for (const [id, never, permissions] of [
    ["automation_create", true, ["shell", "execute", "subagent"]],
    ["opencode_artifact_create", true, ["read", "artifact_publish"]],
    ["machine_copy", true, ["read", "edit", "external_directory"]],
    ["generate_image", false, ["edit", "read", "webfetch"]],
  ] as const) {
    const text = render({ id }, [build]);
    assert.equal(text.includes(neverAsks), never, id);
    for (const permission of permissions) {
      assert.match(text, new RegExp(`\\b${permission}\\b`), id);
    }
  }
});

test("a tool that never asks, or that can't be told, says when its rules apply", () => {
  const cautious = {
    id: "build",
    mode: "primary",
    permissions: [{ action: "*", resource: "*", effect: "ask" }],
  };
  assert.equal(
    render({ id: "opencode_session_prompt" }, [cautious]),
    [always, neverAsks, "build  Allow"].join("\n"),
  );
  assert.equal(
    render({ id: "my_deploy" }, [cautious]),
    [
      always,
      "Tool Inspector can't tell whether this tool asks for permission. If it doesn't, it runs without asking unless a rule denies it for every input.",
      "build  Ask",
    ].join("\n"),
  );
});

test("OpenCode's own hidden agents are left out, a hidden custom agent stays, and unreadable rules are unknown", () => {
  assert.equal(
    render({ id: "read" }, [
      { id: "title", mode: "primary", hidden: true, permissions: [allowAll] },
      { id: "summary", mode: "primary", hidden: true, permissions: [] },
      { id: "compaction", mode: "primary", hidden: true, permissions: [] },
      {
        id: "reviewer",
        mode: "subagent",
        hidden: true,
        permissions: [allowAll],
      },
      { id: "broken", mode: "primary", permissions: "nope" },
    ]),
    [always, outside, "broken  Unknown", "reviewer  Allow"].join("\n"),
  );
});

test("a tool no listed agent can run says so instead of rendering nothing", () => {
  assert.equal(
    render({ id: "read" }, [
      { id: "title", mode: "primary", hidden: true, permissions: [] },
    ]),
    "OpenCode reported no agents that use tools.",
  );
});

test("path rules keep their precedence when patterns overlap", () => {
  assert.equal(
    render({ id: "read" }, [
      {
        id: "build",
        mode: "primary",
        permissions: [
          allowAll,
          { action: "read", resource: ".env", effect: "deny" },
          { action: "read", resource: "secrets/**", effect: "ask" },
          { action: "read", resource: "secrets/public/*", effect: "allow" },
        ],
      },
      {
        id: "plan",
        mode: "primary",
        permissions: [{ action: "read", resource: "*", effect: "ask" }],
      },
      {
        id: "explore",
        mode: "subagent",
        permissions: [{ action: "read", resource: "*", effect: "deny" }],
      },
    ]),
    [
      always,
      outside,
      "build  Allow",
      "  .env: Deny",
      "  secrets/**: Ask",
      "  secrets/public/*: Allow",
      "plan  Ask",
      "explore  Deny",
    ].join("\n"),
  );
});
