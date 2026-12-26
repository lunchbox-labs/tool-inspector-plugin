import assert from "node:assert/strict";
import { test } from "node:test";
import {
  agentAccessLines,
  linesText,
} from "@lunchbox-labs/tool-inspector-core";
import { createToolAccessResolver } from "../src/agents.ts";
import { kiloHost } from "../src/host.ts";

const allowAll = { permission: "*", pattern: "*", action: "allow" } as const;

function render(
  tool: string,
  agents: Parameters<typeof createToolAccessResolver>[0],
  options?: Parameters<typeof createToolAccessResolver>[1],
) {
  const access = createToolAccessResolver(agents, options)(tool);
  return linesText(agentAccessLines(access, kiloHost));
}

test("tools sharing a permission name it, with compact labels and no mode annotations", () => {
  assert.equal(
    render(
      "write",
      [
        { name: "docs", mode: "subagent", permission: [allowAll] },
        {
          name: "build",
          mode: "all",
          permission: [
            allowAll,
            { permission: "edit", pattern: "*.lock", action: "deny" },
          ],
        },
      ],
      { primaryTools: ["edit"] },
    ),
    [
      "Checked as the edit permission.",
      "Configured rules only. Kilo can still ask or deny at call time; saved approvals, hard limits, skill commands and sandbox escalation are not resolved here.",
      "Kilo checks protected config paths separately; broad read grants do not automatically authorize sensitive .env files.",
      "build  Allow",
      "  *.lock: Deny",
      "docs  Deny",
    ].join("\n"),
  );
});

test("custom agents show only permissions, native hidden agents are left out, and unreadable rules are unknown", () => {
  assert.equal(
    render("read", [
      { name: "title", mode: "primary", native: true, hidden: true },
      {
        name: "reviewer",
        mode: "subagent",
        hidden: true,
        permission: [allowAll],
      },
      { name: "broken", mode: "primary", permission: "nope" },
    ]),
    [
      "Configured rules only. Kilo can still ask or deny at call time; saved approvals, hard limits, skill commands and sandbox escalation are not resolved here.",
      "Kilo checks protected config paths separately; broad read grants do not automatically authorize sensitive .env files.",
      "broken  Unknown",
      "reviewer  Allow",
    ].join("\n"),
  );
});

test("a tool no listed agent can run says so instead of rendering nothing", () => {
  assert.equal(
    render("read", [
      { name: "title", mode: "primary", native: true, hidden: true },
    ]),
    "Kilo reported no agents that use tools.",
  );
});

test("agent access distinguishes configuration from Kilo runtime authorization", () => {
  const text = render("bash", [
    { name: "build", mode: "primary", permission: [allowAll] },
  ]);
  assert.match(text, /build {2}Allow/);
  assert.match(text, /Kilo can still ask or deny at call time/);
  assert.match(text, /saved approvals/);
});

test("read summaries explain Kilo's protected input checks", () => {
  const text = render("read", [
    { name: "build", mode: "primary", permission: [allowAll] },
  ]);
  assert.match(text, /\.env/);
  assert.match(text, /protected config/);
});

test("a tool Kilo checks under another permission, never asks about or can't be told says so", () => {
  const build = [{ name: "build", mode: "primary", permission: [allowAll] }];
  assert.match(
    render("background_process", build),
    /^Checked as the bash permission\.\n.*\nOnly the command to start or monitor is checked\./,
  );
  assert.match(render("cron_create", build), /Kilo never asks about this tool/);
  assert.match(render("lsp", build), /Every call is checked as \*/);
  assert.match(render("my_deploy", build), /can't tell whether this tool asks/);
  assert.doesNotMatch(
    render("bash", build),
    /can't tell|never asks|Every call/,
  );
});

test("agent manager summaries explain exact action approval requirements", () => {
  const text = render("agent_manager", [
    { name: "build", mode: "primary", permission: [allowAll] },
  ]);
  assert.match(text, /prompt, stop, move and answer/);
  assert.match(text, /exact/);
});
