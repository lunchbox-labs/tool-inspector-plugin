import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  AgentToolAccess,
  PermissionAction,
  PermissionRuleInput,
} from "@lunchbox-labs/tool-inspector-core";
import { type AgentInput, createToolAccessResolver } from "../src/agents.ts";

const rule = (
  permission: string,
  action: PermissionAction,
  pattern = "*",
): PermissionRuleInput => ({ permission, pattern, action });

// A subset of the starting rules an OpenCode 1 API host gives every agent.
const defaults = [
  rule("*", "allow"),
  rule("doom_loop", "ask"),
  rule("question", "deny"),
  rule("read", "allow"),
  rule("read", "ask", "*.env"),
  rule("read", "ask", "*.env.*"),
  rule("read", "allow", "*.env.example"),
];

function accessFor(
  tool: string,
  agents: AgentInput[],
  options?: Parameters<typeof createToolAccessResolver>[1],
): Record<string, AgentToolAccess> {
  const access = createToolAccessResolver(agents, options)(tool);
  return Object.fromEntries(access.agents.map((agent) => [agent.agent, agent]));
}

test("the last matching rule wins, including rules named with wildcards", () => {
  const agents = [
    {
      name: "readonly",
      mode: "primary",
      permission: [...defaults, rule("*", "deny"), rule("read", "allow")],
    },
    {
      name: "no-mcp",
      mode: "primary",
      permission: [...defaults, rule("github_*", "deny")],
    },
  ];
  const result = ["read", "bash", "github_create_issue", "question"].map(
    createToolAccessResolver(agents),
  );
  const table = Object.fromEntries(
    result.map((entry) => [
      entry.tool,
      Object.fromEntries(
        entry.agents.map((agent) => [agent.agent, agent.access]),
      ),
    ]),
  );
  assert.deepEqual(table, {
    read: { readonly: "allow", "no-mcp": "allow" },
    bash: { readonly: "deny", "no-mcp": "allow" },
    github_create_issue: { readonly: "deny", "no-mcp": "deny" },
    question: { readonly: "deny", "no-mcp": "deny" },
  });
});

test("tools that share a permission are decided by that permission", () => {
  const agents = [
    {
      name: "careful",
      mode: "primary",
      permission: [...defaults, rule("edit", "ask"), rule("read", "deny")],
    },
  ];
  const result = [
    "write",
    "apply_patch",
    "edit",
    "read_mcp_resource",
    "list_mcp_resources",
  ].map(createToolAccessResolver(agents));
  assert.deepEqual(
    result.map((entry) => [
      entry.tool,
      entry.permission,
      entry.agents[0].access,
    ]),
    [
      ["write", "edit", "ask"],
      ["apply_patch", "edit", "ask"],
      ["edit", "edit", "ask"],
      ["read_mcp_resource", "read", "deny"],
      ["list_mcp_resources", "read", "deny"],
    ],
  );
});

test("rules for particular inputs are reported as exceptions until a later rule covers every input", () => {
  const { stock, overridden } = accessFor("read", [
    { name: "stock", mode: "primary", permission: defaults },
    {
      name: "overridden",
      mode: "primary",
      permission: [...defaults, rule("read", "allow")],
    },
  ]);
  assert.equal(stock.access, "allow");
  assert.deepEqual(stock.exceptions, [
    { pattern: "*.env", access: "ask" },
    { pattern: "*.env.*", access: "ask" },
    { pattern: "*.env.example", access: "allow" },
  ]);
  assert.equal(overridden.access, "allow");
  assert.deepEqual(overridden.exceptions, []);
});

test("a tool denied in general can still be allowed for some inputs", () => {
  const { plan } = accessFor("write", [
    {
      name: "plan",
      mode: "primary",
      permission: [
        ...defaults,
        rule("edit", "deny"),
        rule("edit", "allow", ".opencode/plans/*.md"),
      ],
    },
  ]);
  assert.equal(plan.access, "deny");
  assert.deepEqual(plan.exceptions, [
    { pattern: ".opencode/plans/*.md", access: "allow" },
  ]);
});

test("a repeated pattern keeps only its latest action, and only rules that change the answer are listed", () => {
  const { agent } = accessFor("bash", [
    {
      name: "agent",
      mode: "primary",
      permission: [
        rule("bash", "ask"),
        rule("bash", "ask", "ls *"),
        rule("bash", "allow", "git *"),
        rule("bash", "deny", "rm *"),
        rule("bash", "ask", "git *"),
      ],
    },
  ]);
  assert.equal(agent.access, "ask");
  assert.deepEqual(agent.exceptions, [
    { pattern: "rm *", access: "deny" },
    { pattern: "git *", access: "ask" },
  ]);
});

test("a tool no rule mentions asks first", () => {
  const { bare } = accessFor("webfetch", [
    { name: "bare", mode: "primary", permission: [] },
  ]);
  assert.equal(bare.access, "ask");
});

test("subagents lose question, suggest, primary tools and task, and todowrite unless they name it", () => {
  const agents = [
    { name: "reviewer", mode: "subagent", permission: defaults },
    {
      name: "planner",
      mode: "subagent",
      permission: [
        ...defaults,
        rule("todowrite", "allow"),
        rule("task", "ask"),
        rule("question", "allow"),
        rule("suggest", "allow"),
      ],
    },
  ];
  const table = (options: Parameters<typeof createToolAccessResolver>[1]) =>
    ["todowrite", "task", "question", "suggest", "skill", "read"]
      .map(createToolAccessResolver(agents, options))
      .map((entry) => [
        entry.tool,
        entry.agents.map(
          (agent) =>
            `${agent.agent}:${agent.access}${agent.offeredToModel === false ? ", not offered" : ""}`,
        ),
      ]);
  const notOffered = [
    "reviewer:deny, not offered",
    "planner:deny, not offered",
  ];
  assert.deepEqual(table({ primaryTools: ["skill"] }), [
    ["todowrite", ["reviewer:deny, not offered", "planner:allow"]],
    ["task", notOffered],
    ["question", notOffered],
    ["suggest", notOffered],
    ["skill", notOffered],
    ["read", ["reviewer:allow", "planner:allow"]],
  ]);
  // Only a depth limit of two or more lets a subagent that names task start subagents.
  assert.deepEqual(table({ primaryTools: ["skill"], subagentDepth: 2 })[1], [
    "task",
    ["reviewer:deny, not offered", "planner:ask"],
  ]);
  // At a depth limit of 0 no subagent starts, so none can use any tool.
  for (const [, access] of table({ primaryTools: [], subagentDepth: 0 })) {
    assert.deepEqual(access, notOffered);
  }
});

test("a primary tool the agent's own rules name is still turned off", () => {
  const { planner } = accessFor(
    "todowrite",
    [
      {
        name: "planner",
        mode: "subagent",
        permission: [rule("*", "allow"), rule("todowrite", "allow")],
      },
    ],
    { primaryTools: ["todowrite"] },
  );
  assert.deepEqual([planner.access, planner.offeredToModel], ["deny", false]);
});

test("turning a tool off replaces only the session rules named exactly for it", () => {
  const { planner } = accessFor(
    "webfetch",
    [{ name: "planner", mode: "subagent", permission: [rule("*", "allow")] }],
    {
      sessionPermission: [rule("web*", "deny", "x")],
      primaryTools: ["websearch"],
    },
  );
  assert.deepEqual(
    [planner.access, planner.exceptions, planner.offeredToModel],
    ["allow", [{ pattern: "x", access: "deny" }], true],
  );
});

test("agents that run both ways report subagent access only where it differs", () => {
  const agents = [{ name: "helper", mode: "all", permission: defaults }];
  const { helper: todo } = accessFor("todowrite", agents);
  assert.equal(todo.access, "allow");
  assert.deepEqual(todo.whenSubagent, {
    access: "deny",
    exceptions: [],
    offeredToModel: false,
  });
  const { helper: read } = accessFor("read", agents);
  assert.equal(read.whenSubagent, undefined);
});

test("the session's rules apply after the agent's own, and subagents keep only its denies", () => {
  const sessionPermission = [
    rule("bash", "deny"),
    rule("bash", "allow", "git *"),
    rule("todowrite", "ask"),
  ];
  const agents = [
    { name: "build", mode: "primary", permission: defaults },
    { name: "reviewer", mode: "subagent", permission: defaults },
    { name: "helper", mode: "all", permission: defaults },
  ];
  const bash = accessFor("bash", agents, { sessionPermission });
  assert.deepEqual(
    [bash.build.access, bash.build.exceptions],
    ["deny", [{ pattern: "git *", access: "allow" }]],
  );
  assert.deepEqual(
    [bash.reviewer.access, bash.reviewer.exceptions],
    ["deny", []],
  );
  assert.deepEqual(bash.helper.whenSubagent, {
    access: "deny",
    exceptions: [],
    offeredToModel: false,
  });
  const todo = accessFor("todowrite", agents, {
    sessionPermission,
    primaryTools: [],
  });
  assert.equal(todo.helper.access, "ask");
  assert.equal(todo.helper.whenSubagent?.access, "deny");
});

test("a tool a subagent's first prompt turns off is denied whatever the session's later rules", () => {
  const { reviewer } = accessFor(
    "bash",
    [{ name: "reviewer", mode: "subagent", permission: [rule("*", "allow")] }],
    {
      sessionPermission: [rule("bash", "deny"), rule("bash", "deny", "rm *")],
      primaryTools: ["bash"],
    },
  );
  assert.deepEqual(
    [reviewer.access, reviewer.exceptions, reviewer.offeredToModel],
    ["deny", [], false],
  );
});

test("primary tools checked under another permission are turned off by their own names", () => {
  const agents = [
    { name: "reviewer", mode: "subagent", permission: [rule("*", "allow")] },
  ];
  const result = [
    "write",
    "apply_patch",
    "edit",
    "read_mcp_resource",
    "read",
  ].map(
    createToolAccessResolver(agents, {
      primaryTools: ["write", "apply_patch", "read_mcp_resource"],
    }),
  );
  assert.deepEqual(
    result.map((entry) => [
      entry.tool,
      entry.agents[0]?.access,
      entry.agents[0]?.offeredToModel,
    ]),
    [
      ["write", "deny", false],
      ["apply_patch", "deny", false],
      ["edit", "allow", true],
      ["read_mcp_resource", "deny", false],
      ["read", "allow", true],
    ],
  );
});

test("a subagent's deny that the session already has isn't repeated", () => {
  // Kilo drops the task tool's own deny as a repeat, so the session's narrower deny stays last.
  const { reviewer } = accessFor(
    "task",
    [{ name: "reviewer", mode: "subagent", permission: [rule("*", "allow")] }],
    {
      sessionPermission: [
        rule("task", "deny"),
        rule("task", "deny", "explore"),
      ],
      primaryTools: [],
      subagentDepth: 2,
    },
  );
  assert.deepEqual([reviewer.access, reviewer.offeredToModel], ["deny", true]);
});

test("tools that ask under another permission follow its rules, and are withheld by their own", () => {
  const agents = [
    {
      name: "careful",
      mode: "primary",
      permission: [
        rule("*", "allow"),
        rule("bash", "ask"),
        rule("bash", "deny", "rm *"),
        rule("recall", "deny"),
        rule("write", "ask"),
        rule("read", "ask", "*.env"),
        rule("background_process", "allow"),
        rule("background_process", "deny", "git *"),
      ],
    },
    {
      name: "withheld",
      mode: "primary",
      permission: [rule("*", "allow"), rule("background_process", "deny")],
    },
  ];
  const result = [
    "background_process",
    "kilo_local_recall",
    "generate_image",
    "send_file",
  ].map(createToolAccessResolver(agents));
  assert.deepEqual(
    result.map((entry) => [
      entry.permission,
      entry.agents[0].access,
      entry.agents[0].exceptions,
      entry.agents[0].offeredToModel,
    ]),
    [
      ["bash", "ask", [{ pattern: "rm *", access: "deny" }], true],
      ["recall", "deny", [], true],
      ["write", "ask", [], true],
      ["read", "allow", [{ pattern: "*.env", access: "ask" }], true],
    ],
  );
  assert.deepEqual(
    [result[0].agents[1].access, result[0].agents[1].offeredToModel],
    ["deny", false],
  );
});

test("a tool that never asks is allowed unless a rule withholds it", () => {
  const access = accessFor("cron_create", [
    { name: "cautious", mode: "primary", permission: [rule("*", "ask")] },
    {
      name: "narrow",
      mode: "primary",
      permission: [rule("*", "deny"), rule("cron_create", "allow", "daily*")],
    },
    { name: "locked", mode: "primary", permission: [rule("*", "deny")] },
    { name: "broken", mode: "primary" },
  ]);
  assert.deepEqual(
    Object.values(access).map(({ access, exceptions }) => [access, exceptions]),
    [
      ["allow", []],
      ["allow", []],
      ["deny", []],
      ["unknown", []],
    ],
  );
});

test("a tool that always asks about * ignores rules for particular inputs", () => {
  for (const tool of ["lsp", "todowrite", "board_post"]) {
    const access = accessFor(tool, [
      {
        name: "narrowDeny",
        mode: "primary",
        permission: [rule(tool, "allow"), rule(tool, "deny", "secrets/**")],
      },
      {
        name: "narrowAllow",
        mode: "primary",
        permission: [rule(tool, "deny"), rule(tool, "allow", "src/**")],
      },
    ]);
    assert.deepEqual(
      Object.values(access).map(({ access, exceptions }) => [
        access,
        exceptions,
      ]),
      [
        ["allow", []],
        ["deny", []],
      ],
    );
  }
});

test("a tool stays offered to the model unless its last rule denies every input", () => {
  const { lastDenies, narrowerDenyAfter, onlyPatterns } = accessFor("bash", [
    {
      name: "lastDenies",
      mode: "primary",
      permission: [rule("bash", "allow", "git *"), rule("bash", "deny")],
    },
    {
      name: "narrowerDenyAfter",
      mode: "primary",
      permission: [rule("bash", "deny"), rule("bash", "deny", "rm *")],
    },
    {
      name: "onlyPatterns",
      mode: "primary",
      permission: [rule("bash", "allow", "git *")],
    },
  ]);
  assert.deepEqual(
    [lastDenies.access, lastDenies.exceptions, lastDenies.offeredToModel],
    ["deny", [], false],
  );
  assert.deepEqual(
    [
      narrowerDenyAfter.access,
      narrowerDenyAfter.exceptions,
      narrowerDenyAfter.offeredToModel,
    ],
    ["deny", [], true],
  );
  assert.deepEqual(
    [onlyPatterns.access, onlyPatterns.exceptions, onlyPatterns.offeredToModel],
    ["ask", [{ pattern: "git *", access: "allow" }], true],
  );
});

test("patterns that cover every input reset the general access", () => {
  const { agent } = accessFor("bash", [
    {
      name: "agent",
      mode: "primary",
      permission: [
        rule("bash", "allow"),
        rule("bash", "ask", "git *"),
        rule("bash", "deny", "* *"),
      ],
    },
  ]);
  assert.deepEqual([agent.access, agent.exceptions], ["deny", []]);
});

test("exceptions that no longer change the answer are dropped", () => {
  const { agent } = accessFor("read", [
    {
      name: "agent",
      mode: "primary",
      permission: [
        rule("read", "allow"),
        rule("read", "ask", "b"),
        rule("read", "allow", "a"),
        rule("read", "allow", "b"),
      ],
    },
  ]);
  assert.deepEqual(agent.exceptions, []);
});

test("permission names written with backslashes match like OpenCode's", () => {
  const { agent } = accessFor("mcp/fetch", [
    {
      name: "agent",
      mode: "primary",
      permission: [rule("mcp\\*", "deny")],
    },
  ]);
  assert.equal(agent.access, "deny");
});

test("agent details are passed through for the browser to group and filter", () => {
  const { title } = accessFor("read", [
    {
      name: "title",
      mode: "primary",
      hidden: true,
      native: true,
      permission: [...defaults, rule("*", "deny")],
    },
  ]);
  assert.deepEqual(
    { mode: title.mode, hidden: title.hidden, native: title.native },
    { mode: "primary", hidden: true, native: true },
  );
});

test("unreadable rules or settings report unknown instead of throwing", () => {
  const agents = [
    { name: "missing", mode: "primary" },
    {
      name: "malformed",
      mode: "primary",
      permission: [{ permission: "read" }],
    },
    { name: "odd-mode", mode: "sideways", permission: defaults },
    { name: "sub", mode: "subagent", permission: defaults },
  ] as AgentInput[];
  const access = accessFor("read", agents, {
    primaryTools: "skill" as unknown as string[],
  });
  for (const subagentDepth of [-1, 1.5, "2"]) {
    const { sub } = accessFor("read", agents.slice(-1), {
      subagentDepth: subagentDepth as number,
    });
    assert.equal(sub.access, "unknown");
  }
  assert.equal(access.missing.access, "unknown");
  assert.equal(access.malformed.access, "unknown");
  assert.deepEqual(
    [access["odd-mode"].mode, access["odd-mode"].access],
    ["unknown", "allow"],
  );
  assert.equal(access.sub.access, "unknown");

  const { primary } = accessFor(
    "read",
    [{ name: "primary", mode: "primary", permission: defaults }],
    { sessionPermission: { read: "deny" } },
  );
  assert.equal(primary.access, "unknown");
  assert.equal(primary.offeredToModel, undefined);

  const { build } = accessFor(
    "read",
    [{ name: "build", mode: "primary", permission: defaults }],
    null as unknown as undefined,
  );
  assert.equal(build.access, "allow");
});

test("unusable agent entries are skipped", () => {
  const usable = accessFor("read", [
    { name: "build", mode: "primary", permission: defaults },
    { mode: "primary", permission: defaults },
    null,
  ] as unknown as AgentInput[]);
  assert.deepEqual(Object.keys(usable), ["build"]);
  assert.deepEqual(accessFor("read", undefined as unknown as AgentInput[]), {});
});

test("permission names ignore case on Windows, as OpenCode does", (t) => {
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  assert.ok(platform !== undefined);
  t.after(() => {
    Object.defineProperty(process, "platform", platform);
  });
  const agents = [
    { name: "agent", mode: "primary", permission: [rule("Bash", "deny")] },
  ];
  Object.defineProperty(process, "platform", { value: "linux" });
  assert.equal(accessFor("bash", agents).agent.access, "ask");
  Object.defineProperty(process, "platform", { value: "win32" });
  assert.equal(accessFor("bash", agents).agent.access, "deny");
});
