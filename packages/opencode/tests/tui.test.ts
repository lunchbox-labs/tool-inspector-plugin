import assert from "node:assert/strict";
import { test } from "node:test";
import { ScrollBoxRenderable } from "../../core/tests/opentui-double.ts";
import { toolInspectorRpc } from "../src/rpc.ts";
import serverPlugin from "../src/server.ts";
import { callOverRpc } from "./rpc-wire.ts";
import { type Server, fakeHost } from "./tui-harness.ts";
import plugin from "../src/tui.ts";

const readTool = {
  id: "read",
  description:
    "Read a file from the local filesystem.\n\nUsage:\n- Use absolute paths.",
  permission: "read",
  codeMode: false,
  input: {
    type: "object",
    properties: {
      filePath: { type: "string", description: "The absolute path to read" },
      limit: { type: "integer", minimum: 0 },
    },
    required: ["filePath"],
  },
};
const shellTool = {
  id: "shell",
  description: "- Executes a command.\n- Avoids interactive commands.",
  permission: "shell",
  codeMode: false,
  input: {
    type: "object",
    properties: { command: { type: "string" } },
    required: ["command"],
  },
};
const searchTool = {
  id: "github_search",
  description: "Search issues.",
  permission: "github_search",
  codeMode: true,
  input: { type: "object", properties: { query: { type: "string" } } },
};

const allowAll = { action: "*", resource: "*", effect: "allow" };
const agents = [
  {
    id: "build",
    name: "Build",
    mode: "primary",
    hidden: false,
    permissions: [
      allowAll,
      { action: "read", resource: "*.env", effect: "ask" },
    ],
  },
  {
    id: "plan",
    name: "Plan",
    mode: "primary",
    hidden: false,
    permissions: [
      allowAll,
      { action: "shell", resource: "*", effect: "ask" },
      { action: "shell", resource: "git log*", effect: "allow" },
    ],
  },
  {
    id: "explore",
    name: "Explore",
    mode: "subagent",
    hidden: false,
    permissions: [
      { action: "*", resource: "*", effect: "deny" },
      { action: "read", resource: "*", effect: "allow" },
    ],
  },
  {
    id: "compaction",
    name: "Compaction",
    mode: "primary",
    hidden: true,
    permissions: [allowAll],
  },
];

function server(overrides: Server = {}) {
  const calls: { input: unknown; directory: string | undefined }[] = [];
  return {
    calls,
    async tools(input: unknown, request: { location?: { directory: string } }) {
      calls.push({ input, directory: request.location?.directory });
      return { tools: [readTool, shellTool, searchTool] };
    },
    async agents(): Promise<unknown> {
      return { data: agents };
    },
    ...overrides,
  };
}

function start(
  api: Server = server(),
  options?: Parameters<typeof fakeHost>[2],
) {
  return fakeHost(plugin, api, options);
}

type Host = Awaited<ReturnType<typeof start>>;

function list(host: Host) {
  const dialog = host.dialog();
  assert.equal(dialog?.kind, "select");
  return dialog;
}

async function chooseTool(host: Host, id: string) {
  await list(host).choose(id);
  const detail = host.dialog();
  assert.equal(detail?.kind, "detail");
  return detail;
}

async function openDetail(host: Host, id: string) {
  await host.run();
  return chooseTool(host, id);
}

/** A read that stays pending until the test settles it. */
function pending() {
  const signals: AbortSignal[] = [];
  const finishes: ((value: unknown) => void)[] = [];
  const fails: ((error: unknown) => void)[] = [];
  return {
    signals,
    finishes,
    fails,
    tools: (_input: unknown, request: { signal?: AbortSignal }) => {
      if (request.signal !== undefined) {
        signals.push(request.signal);
      }
      return new Promise((resolve, reject) => {
        finishes.push(resolve);
        fails.push(reject);
      });
    },
  };
}

test("/tools is registered for the palette and slash menu, reachable from every input mode", async () => {
  const host = await start();
  assert.equal(plugin.id, "tool-inspector");
  assert.deepEqual(
    host.layers().map((layer) => layer.mode),
    ["global"],
  );
  assert.deepEqual(
    host.commands().map(({ id, title, group, palette, slash }) => ({
      id,
      title,
      group,
      palette,
      slash,
    })),
    [
      {
        id: "tool-inspector.browse",
        title: "Browse tools",
        group: "Tools",
        palette: true,
        slash: { name: "tools" },
      },
    ],
  );
});

test("/tools lists the tools the server part reports for the current location, sorted by name", async () => {
  const api = server();
  const host = await start(api);
  await host.run();
  assert.deepEqual(api.calls, [{ input: {}, directory: "/project" }]);
  const dialog = list(host);
  assert.equal(dialog.size, "large");
  assert.equal(dialog.options.title, "Tools");
  assert.equal(dialog.options.placeholder, "Search tools");
  assert.deepEqual(dialog.options.options, [
    {
      title: "github_search",
      value: "github_search",
      description: "Search issues.",
      footer: "1 input",
    },
    {
      title: "read",
      value: "read",
      description: "Read a file from the local filesystem.",
      footer: "2 inputs",
    },
    {
      title: "shell",
      value: "shell",
      description: "Executes a command.",
      footer: "1 input",
    },
  ]);
  assert.deepEqual(host.toasts, []);
});

test("without a location of its own the TUI reads the host's default location", async () => {
  const api = server();
  const host = await start(api, { location: undefined });
  await host.run();
  assert.deepEqual(api.calls, [{ input: {}, directory: "/project" }]);
  list(host);
});

test("choosing a tool shows its input, agents and description, and Escape returns to it in the list", async () => {
  const host = await start();
  const detail = await openDetail(host, "read");
  assert.equal(detail.size, "xlarge");
  assert.equal(detail.title, "read");
  assert.equal(
    detail.text,
    [
      "Input",
      "filePath  string, required\n  The absolute path to read\nlimit  integer, ≥ 0",
      "Agents",
      [
        "Configured rules only. A saved approval can already allow a call shown as Ask, and a policy or plugin can still deny or change a call.",
        "A path outside the project is checked as external_directory first.",
        "build  Allow",
        "  *.env: Ask",
        "plan  Allow",
        "explore  Allow",
      ].join("\n"),
      "Description",
      "Read a file from the local filesystem.\n\nUsage:\n- Use absolute paths.",
      "↑/↓ scroll · pgup/pgdn page · home/end · esc back",
    ].join("\n"),
  );
  await host.escape();
  const restored = list(host);
  assert.equal(restored.options.current, "read");
  await host.escape();
  assert.equal(host.dialog(), undefined);
  assert.deepEqual(host.toasts, []);
});

test("a tool that runs in Code Mode says how agents reach it, naming the agents denied execute", async () => {
  const none = await start(
    server({ agents: async () => ({ data: agents.slice(0, 2) }) }),
  );
  const nobody =
    /^Agents with Code Mode call this through execute\. No agent here gets it as a direct tool\.\nInput\n/;
  assert.match((await openDetail(none, "github_search")).text, nobody);
  // The fixture's explore agent, like OpenCode's own, denies everything it doesn't name. It is
  // denied execute and this tool alike, so it gets the tool neither way and isn't named.
  const stock = await openDetail(await start(), "github_search");
  assert.match(stock.text, nobody);
  assert.match(stock.text, /\nexplore {2}Deny\n/);
  // A deny-by-default agent that is allowed this tool does get it directly.
  const scoped = await start(
    server({
      agents: async () => ({
        data: [
          agents[0],
          {
            id: "search",
            mode: "subagent",
            permissions: [
              { action: "*", resource: "*", effect: "deny" },
              { action: "github_search", resource: "*", effect: "allow" },
            ],
          },
        ],
      }),
    }),
  );
  assert.match(
    (await openDetail(scoped, "github_search")).text,
    /^Agents with Code Mode call this through execute\. search is denied execute and gets it as a direct tool\.\nInput\n/,
  );

  const denied = (id: string) => ({
    id,
    mode: "primary",
    permissions: [
      allowAll,
      { action: "execute", resource: "*", effect: "deny" },
    ],
  });
  const one = await start(
    server({ agents: async () => ({ data: [agents[0], denied("review")] }) }),
  );
  assert.match(
    (await openDetail(one, "github_search")).text,
    /^Agents with Code Mode call this through execute\. review is denied execute and gets it as a direct tool\.\nInput\n/,
  );
  const several = await start(
    server({
      agents: async () => ({
        data: [denied("review"), denied("docs"), denied("triage")],
      }),
    }),
  );
  assert.match(
    (await openDetail(several, "github_search")).text,
    /^Agents with Code Mode call this through execute\. review, docs and triage are denied execute and get it as a direct tool\.\nInput\n/,
  );

  // Without readable rules the note can't name anyone.
  for (const unknown of [
    server({
      agents: async () => ({ data: [{ id: "odd", mode: "primary" }] }),
    }),
    server({
      async agents() {
        throw new Error("offline");
      },
    }),
  ]) {
    const host = await start(unknown);
    assert.match(
      (await openDetail(host, "github_search")).text,
      /^Agents with Code Mode call this through execute\. Agents denied execute get it as a direct tool\.\nInput\n/,
    );
  }
  // A tool that never runs in Code Mode has no note.
  assert.match((await openDetail(await start(), "read")).text, /^Input\n/);
});

test("a tool only some models get says so under its name, with or without agents", async () => {
  const editTools = ["edit", "write", "patch", "websearch"].map((id) => ({
    id,
    description: `The ${id} tool.`,
    permission: id === "websearch" ? id : "edit",
    codeMode: false,
    input: { type: "object" },
  }));
  const editing =
    "OpenCode offers GPT-5 and later GPT models patch, and every other model edit and write.";
  for (const api of [
    server({ tools: async () => ({ tools: editTools }) }),
    server({
      tools: async () => ({ tools: editTools }),
      async agents() {
        throw new Error("offline");
      },
    }),
  ]) {
    for (const id of ["edit", "write", "patch"]) {
      const detail = await openDetail(await start(api), id);
      assert.ok(detail.text.startsWith(`${editing}\nInput\n`), id);
    }
    const search = await openDetail(await start(api), "websearch");
    assert.ok(
      search.text.startsWith(
        "Offered only when a web search provider is set up.\nInput\n",
      ),
    );
  }
});

test("a tool that Code Mode presents differently shows that input and description too", async () => {
  const host = await start(
    server({
      async tools() {
        return {
          tools: [
            {
              ...searchTool,
              codeModeInput: {
                type: "object",
                properties: { text: { type: "string" } },
                required: ["text"],
              },
              codeModeDescription: "Search issues from code.",
            },
            {
              ...shellTool,
              codeMode: true,
              codeModeInputError: "its schema isn't JSON",
            },
          ],
        };
      },
    }),
  );
  const search = await openDetail(host, "github_search");
  assert.ok(
    search.text.includes(
      [
        "Description",
        "Search issues.",
        "Input in Code Mode",
        "text  string, required",
        "Description in Code Mode",
        "Search issues from code.",
      ].join("\n"),
    ),
    search.text,
  );
  await host.escape();
  await list(host).choose("shell");
  const shell = host.dialog();
  assert.equal(shell?.kind, "detail");
  assert.ok(
    shell.text.includes(
      "Input in Code Mode\nTool Inspector couldn't read this input: its schema isn't JSON. OpenCode still describes it to the model.\n",
    ),
    shell.text,
  );
  assert.doesNotMatch(shell.text, /Description in Code Mode/);
});

test("an input the server part couldn't convert says so as the plugin's limit, in place of its fields", async () => {
  const host = await start(
    server({
      async tools() {
        return {
          tools: [
            {
              id: "custom",
              description: "A plugin tool.",
              permission: "custom",
              codeMode: false,
              inputError:
                "it is a Zod schema that can't convert itself, and Zod's converter isn't available to this plugin",
            },
          ],
        };
      },
    }),
  );
  await host.run();
  assert.equal(list(host).options.options[0].footer, undefined);
  await list(host).choose("custom");
  const detail = host.dialog();
  assert.equal(detail?.kind, "detail");
  assert.ok(
    detail.text.startsWith(
      "Input\nTool Inspector couldn't read this input: it is a Zod schema that can't convert itself, and Zod's converter isn't available to this plugin. OpenCode still describes it to the model.\n",
    ),
    detail.text,
  );
});

test("when the server part doesn't answer, the loading dialog closes with a toast that says what to try", async () => {
  // The host answers the same for a plugin that isn't loaded and for a location that is reloading.
  for (const type of ["rpc.unavailable", "rpc.method_not_found"]) {
    const host = await start({
      async tools() {
        // The client rejects with the host's plain error object.
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- see above.
        throw { type, message: "RPC is unavailable: tool-inspector" };
      },
    });
    await host.run();
    assert.equal(host.dialog(), undefined);
    assert.deepEqual(host.toasts, [
      {
        variant: "warning",
        title: "Tool Inspector",
        message:
          "Could not read tools from OpenCode: Tool Inspector's server part didn't answer. If the package is in cli.json, move it to \"plugins\" in opencode.jsonc; otherwise run /tools again.",
        duration: 10_000,
      },
    ]);
  }
});

test("a failed read closes the loading dialog with a reason instead of throwing", async () => {
  const failures: [unknown, string][] = [
    [new Error("connection refused"), "connection refused"],
    // The server part's declared error carries its own reason.
    [
      { type: "failed", message: "registry closed", data: {} },
      "registry closed",
    ],
    // The host logs an undeclared failure's reason and sends a generic message.
    [
      { type: "rpc.internal", message: "RPC call failed" },
      "Tool Inspector's server part failed. Search OpenCode's log for rpc=tool-inspector to see why.",
    ],
    // An answer the host won't pass on is logged nowhere, so its message is the reason.
    [
      { type: "rpc.invalid_output", message: "Expected string at tools[0].id" },
      "OpenCode didn't accept the tool list from Tool Inspector's server part: Expected string at tools[0].id",
    ],
  ];
  for (const [failure, reason] of failures) {
    const host = await start(
      server({
        async tools() {
          throw failure;
        },
      }),
    );
    await host.run();
    assert.equal(host.dialog(), undefined);
    assert.deepEqual(
      host.toasts.map((toast) => [toast.variant, toast.message]),
      [["warning", `Could not read tools from OpenCode: ${reason}`]],
    );
  }
});

/** The real server part behind the host's RPC, over a registry the test supplies. */
async function serverPart(registry: () => Promise<unknown[]>): Promise<Server> {
  let tools: Parameters<typeof callOverRpc>[1] | undefined;
  await serverPlugin.setup({
    tool: { list: registry },
    rpc: {
      async register(_contract: unknown, handlers: { tools: typeof tools }) {
        tools = handlers.tools;
        return { dispose() {} };
      },
    },
  } as never);
  return server({
    async tools(input: unknown) {
      assert.ok(tools !== undefined);
      return callOverRpc(toolInspectorRpc.methods.tools, tools, input);
    },
  });
}

test("the server part's own failure reaches the user with its reason, and its tools with their details", async () => {
  const failing = await start(
    await serverPart(async () => {
      throw new Error("registry closed");
    }),
  );
  await failing.run();
  assert.deepEqual(
    failing.toasts.map((toast) => toast.message),
    ["Could not read tools from OpenCode: registry closed"],
  );

  const host = await start(
    await serverPart(async () => [
      {
        id: "write",
        description: "Writes a file.",
        input: { type: "object", properties: { path: { type: "string" } } },
        // A JavaScript plugin's wrongly typed option must not fail the whole list.
        options: { permission: 5, codemode: false },
      },
    ]),
  );
  const detail = await openDetail(host, "write");
  assert.ok(detail.text.includes("Input\npath  string\n"), detail.text);
  assert.doesNotMatch(detail.text, /Checked as/);
});

test("an answer that isn't a tool list is reported, and an empty one says there are no tools", async () => {
  const unreadable = await start(
    server({
      async tools() {
        return { tools: "none" };
      },
    }),
  );
  await unreadable.run();
  assert.equal(unreadable.dialog(), undefined);
  assert.deepEqual(
    unreadable.toasts.map((toast) => [toast.variant, toast.message]),
    [
      [
        "warning",
        "Could not read tools from OpenCode: OpenCode did not return a readable tool list.",
      ],
    ],
  );
  const empty = await start(
    server({
      async tools() {
        return { tools: [] };
      },
    }),
  );
  await empty.run();
  assert.equal(empty.dialog(), undefined);
  assert.deepEqual(
    empty.toasts.map((toast) => [toast.variant, toast.message, toast.duration]),
    [["info", "OpenCode reported no tools.", 5_000]],
  );
});

test("closing the loading dialog aborts the read and discards a late tool list", async () => {
  for (const close of ["escape", "confirm"] as const) {
    const read = pending();
    const host = await start(server({ tools: read.tools }));
    const running = host.run();
    await host.settle();
    const loading = host.dialog();
    assert.equal(loading?.kind, "alert");
    assert.equal(loading.title, "Loading tools");
    assert.equal(
      loading.message,
      "Reading the tools OpenCode has registered. Enter or Esc cancels.",
    );
    await (close === "escape" ? host.escape() : loading.confirm());
    assert.equal(read.signals[0].aborted, true);
    read.finishes[0]({ tools: [readTool] });
    await running;
    await host.settle();
    assert.equal(host.dialog(), undefined);
    assert.deepEqual(host.toasts, []);
  }
});

test("a read that fails after its loading dialog was closed stays silent", async () => {
  const read = pending();
  const host = await start(server({ tools: read.tools }));
  const running = host.run();
  await host.settle();
  await host.escape();
  read.fails[0](new Error("aborted"));
  await running;
  await host.settle();
  assert.equal(host.dialog(), undefined);
  assert.deepEqual(host.toasts, []);
});

test("running /tools again aborts the first read and shows only the second list", async () => {
  const read = pending();
  const host = await start(server({ tools: read.tools }));
  const first = host.run();
  await host.settle();
  const second = host.run();
  await host.settle();
  assert.equal(read.signals.length, 2);
  assert.equal(read.signals[0].aborted, true);
  assert.equal(read.signals[1].aborted, false);
  read.finishes[1]({ tools: [shellTool] });
  read.finishes[0]({ tools: [readTool] });
  await Promise.all([first, second]);
  await host.settle();
  assert.deepEqual(
    list(host).options.options.map((option) => option.title),
    ["shell"],
  );
});

test("running /tools over an open list or tool starts again from a fresh read", async () => {
  const api = server();
  const host = await start(api);
  await host.run();
  await host.run();
  assert.equal(api.calls.length, 2);
  await list(host).choose("read");
  assert.equal(host.dialog()?.kind, "detail");
  await host.run();
  assert.equal(api.calls.length, 3);
  list(host);
  await host.escape();
  assert.equal(host.dialog(), undefined);
});

test("leaving the session or the project while tools load closes the loading dialog", async () => {
  const leave: ((host: Host) => void)[] = [
    (host) => {
      host.route.current = { type: "session", sessionID: "ses_2" };
    },
    (host) => {
      host.location.current = { directory: "/other" };
    },
  ];
  for (const move of leave) {
    const read = pending();
    const host = await start(server({ tools: read.tools }));
    const running = host.run();
    await host.settle();
    assert.equal(host.dialog()?.kind, "alert");
    move(host);
    read.finishes[0]({ tools: [readTool] });
    await running;
    await host.settle();
    assert.equal(host.dialog(), undefined);
    assert.deepEqual(host.toasts, []);
  }
});

test("choosing a tool after leaving the session closes the list with a hint", async () => {
  const host = await start();
  await host.run();
  const dialog = list(host);
  host.route.current = { type: "session", sessionID: "ses_2" };
  await dialog.choose("read");
  assert.equal(host.dialog(), undefined);
  assert.deepEqual(
    host.toasts.map((toast) => [toast.variant, toast.message]),
    [["info", "The session changed, so run /tools again."]],
  );
});

test("navigating to another session while a tool is open doesn't reopen the list", async () => {
  const host = await start();
  await openDetail(host, "read");
  host.route.current = { type: "session", sessionID: "ses_2" };
  await host.escape();
  assert.equal(host.dialog(), undefined);
});

test("another dialog that replaces an open tool or list is left alone", async () => {
  const host = await start();
  await openDetail(host, "read");
  host.interrupt();
  await host.settle();
  assert.deepEqual(host.dialog(), {
    kind: "alert",
    title: "Another plugin",
    size: "medium",
  });
  await host.escape();
  assert.equal(host.dialog(), undefined);
  await host.run();
  list(host);
  host.interrupt();
  await host.settle();
  assert.equal(host.dialog()?.kind, "alert");
});

test("a host that doesn't report its input mode still returns from a tool to the list", async () => {
  const host = await start(server(), { mode: false });
  await openDetail(host, "read");
  await host.escape();
  assert.equal(list(host).options.current, "read");
});

test("an open tool pages with keys bound only while it is shown", async () => {
  const host = await start();
  const detail = await openDetail(host, "read");
  const scroll = detail.element
    .getChildren()
    .find((child) => child instanceof ScrollBoxRenderable);
  assert.ok(scroll !== undefined);
  assert.deepEqual(
    host.layers().map((layer) => layer.mode),
    ["global", "modal"],
  );
  for (const key of ["up", "down", "pageup", "pagedown", "home", "end"]) {
    assert.equal(host.press(key), true);
  }
  assert.deepEqual(scroll.scrolls, [
    [-1],
    [1],
    [-0.5, "viewport"],
    [0.5, "viewport"],
    [-1, "content"],
    [1, "content"],
  ]);
  await host.escape();
  assert.equal(detail.element.isDestroyed, true);
  assert.deepEqual(
    host.layers().map((layer) => layer.mode),
    ["global"],
  );
  assert.equal(host.press("pageup"), false);
});

test("a location that shuts down closes its open browser and says to run /tools again", async () => {
  const host = await start();
  await host.run();
  list(host);
  host.emit("location.shutdown", { location: { directory: "/other" } });
  host.emit("location.shutdown", {});
  list(host);
  assert.equal(host.toasts.length, 0);
  host.emit("location.shutdown", { location: { directory: "/project" } });
  assert.equal(host.dialog(), undefined);
  assert.deepEqual(
    host.toasts.map((toast) => [toast.variant, toast.message]),
    [["info", "OpenCode unloaded this project, so run /tools again."]],
  );
  // With the browser closed there is nothing to say, and another plugin's dialog stays.
  host.interrupt();
  host.emit("location.shutdown", { location: { directory: "/project" } });
  assert.equal(host.dialog()?.kind, "alert");
  assert.equal(host.toasts.length, 1);
});

test("a loading dialog the host refuses to show reads nothing and leaves later dialogs alone", async () => {
  const api = server();
  const host = await start(api);
  const dialogs = host.context.ui.dialog;
  const alert = dialogs.alert.bind(dialogs);
  dialogs.alert = () => {
    throw new Error("dialogs are unavailable");
  };
  await host.run();
  assert.equal(host.dialog(), undefined);
  assert.equal(api.calls.length, 0);
  assert.deepEqual(
    host.toasts.map((toast) => [toast.variant, toast.message]),
    [["warning", "Could not open tools: dialogs are unavailable"]],
  );
  // The browser isn't open, so a shutdown must not clear someone else's dialog.
  host.interrupt();
  host.emit("location.shutdown", { location: { directory: "/project" } });
  assert.equal(host.dialog()?.kind, "alert");
  assert.equal(host.toasts.length, 1);
  await host.escape();
  dialogs.alert = alert;
  await host.run();
  list(host);
});

test("deactivating the plugin closes its browser and stops watching the host", async () => {
  const read = pending();
  const host = await start(server({ tools: read.tools }));
  assert.equal(host.listeners("location.shutdown"), 1);
  const running = host.run();
  await host.settle();
  assert.equal(host.dialog()?.kind, "alert");
  await host.dispose();
  assert.equal(host.dialog(), undefined);
  assert.equal(read.signals[0].aborted, true);
  assert.equal(host.listeners("location.shutdown"), 0);
  assert.deepEqual(host.commands(), []);
  read.finishes[0]({ tools: [readTool] });
  await running;
  await host.settle();
  assert.equal(host.dialog(), undefined);
  assert.deepEqual(host.toasts, []);
});

test("deactivating the plugin leaves another plugin's dialog open", async () => {
  const host = await start();
  host.interrupt();
  await host.dispose();
  assert.equal(host.dialog()?.kind, "alert");
});

test("a tool's detail lists each agent's access, with the patterns that differ", async () => {
  const host = await start();
  const detail = await openDetail(host, "shell");
  assert.match(
    detail.text,
    /Agents\nConfigured rules only\..*\nA path outside the project is checked as external_directory first\.\nbuild {2}Allow\nplan {2}Ask\n {2}git log\*: Allow\nexplore {2}Deny\n/,
  );
  assert.doesNotMatch(detail.text, /compaction/);
  assert.deepEqual(host.toasts, []);
});

test("the current session's own permission rules apply after each agent's", async () => {
  const host = await start(server(), {
    route: { type: "session", sessionID: "ses_child" },
    sessions: {
      ses_child: {
        id: "ses_child",
        parentID: "ses_root",
        permissions: [{ action: "shell", resource: "*", effect: "deny" }],
      },
      ses_root: { id: "ses_root", permissions: [] },
    },
  });
  const detail = await openDetail(host, "shell");
  assert.match(detail.text, /build {2}Deny/);
  assert.match(detail.text, /plan {2}Deny/);
});

test("a session whose rules can't be read shows every agent's access as unknown instead of guessing", async () => {
  // A session the TUI's store doesn't hold is fetched once, and one the host doesn't have
  // either leaves the rules unknown.
  const missing = await start(server(), {
    route: { type: "session", sessionID: "ses_gone" },
  });
  assert.match((await openDetail(missing, "shell")).text, /build {2}Unknown/);
  assert.deepEqual(missing.synced, ["ses_gone"]);
  const unloaded = await start(server(), {
    route: { type: "session", sessionID: "ses_late" },
    unloadedSessions: {
      ses_late: {
        id: "ses_late",
        permissions: [{ action: "shell", resource: "*", effect: "deny" }],
      },
    },
  });
  assert.match((await openDetail(unloaded, "shell")).text, /build {2}Deny/);
  assert.deepEqual(unloaded.synced, ["ses_late"]);
  const unreadable = await start(server(), {
    route: { type: "session", sessionID: "ses_1" },
    sessions: { ses_1: { id: "ses_1", permissions: "all" } },
  });
  assert.match(
    (await openDetail(unreadable, "shell")).text,
    /build {2}Unknown/,
  );
  const throwing = await start(server(), {
    route: { type: "session", sessionID: "ses_1" },
  });
  throwing.context.data.session.get = () => {
    throw new Error("store closed");
  };
  assert.match((await openDetail(throwing, "shell")).text, /build {2}Unknown/);
  // A session without rules of its own, and no session at all, leave the agents' rules as they are.
  const plain = await start(server(), {
    route: { type: "session", sessionID: "ses_1" },
    sessions: { ses_1: { id: "ses_1" } },
  });
  assert.match((await openDetail(plain, "shell")).text, /build {2}Allow/);
  assert.match(
    (await openDetail(await start(), "shell")).text,
    /build {2}Allow/,
  );
});

test("a tool opened after the session's rules change keeps the access from when the list was read", async () => {
  const session = {
    id: "ses_1",
    permissions: [{ action: "shell", resource: "*", effect: "deny" }],
  };
  const host = await start(server(), {
    route: { type: "session", sessionID: "ses_1" },
    sessions: { ses_1: session },
  });
  await host.run();
  session.permissions[0].effect = "allow";
  host.context.data.session.get = () => undefined;
  assert.match((await chooseTool(host, "shell")).text, /build {2}Deny/);
});

test("when a tool's access can't be worked out its detail opens without agents and a toast says why", async () => {
  let unreadable = false;
  const executeDenied = {
    action: "execute",
    resource: "*",
    get effect() {
      if (unreadable) {
        throw new Error("rule too long");
      }
      return "deny";
    },
  };
  const host = await start(
    server({
      agents: async () => ({
        data: [
          {
            id: "build",
            mode: "primary",
            permissions: [allowAll, executeDenied],
          },
        ],
      }),
    }),
  );
  await host.run();
  unreadable = true;
  const detail = await chooseTool(host, "github_search");
  assert.doesNotMatch(detail.text, /\nAgents\n/);
  // Without the tool's own access, the note can't say which agents get it directly.
  assert.match(
    detail.text,
    /^Agents with Code Mode call this through execute\. Agents denied execute get it as a direct tool\.\nInput\n/,
  );
  assert.deepEqual(
    host.toasts.map((toast) => [toast.variant, toast.message]),
    [
      [
        "warning",
        "Could not work out which agents can use github_search (rule too long), so its detail leaves them out.",
      ],
    ],
  );
});

test("when agents can't be read the detail opens without them and one toast says why", async () => {
  const failures: [() => Promise<unknown>, string][] = [
    [
      async () => {
        throw new Error("connection refused");
      },
      "connection refused",
    ],
    [
      async () => ({ data: { agents: [] } }),
      "the response wasn't an agent list",
    ],
  ];
  for (const [read, reason] of failures) {
    const host = await start(server({ agents: read }));
    const detail = await openDetail(host, "read");
    assert.doesNotMatch(detail.text, /Agents/);
    assert.match(detail.text, /^Input\n/);
    assert.deepEqual(
      host.toasts.map((toast) => [toast.variant, toast.message]),
      [
        [
          "warning",
          `Could not read OpenCode's agents (${reason}), so tool details don't show which agents can use each tool.`,
        ],
      ],
    );
  }
});

const githubTool = { ...searchTool, namespace: "github" };
const issueTool = {
  id: "linear_create_issue",
  description: "Create an issue.",
  permission: "linear_create_issue",
  codeMode: true,
  namespace: "linear",
  input: { type: "object" },
};
/** A plugin's tool, under a namespace of the plugin's own. */
const pluginTool = {
  id: "opencode_publish",
  description: "Publish a page.",
  permission: "opencode_publish",
  codeMode: true,
  namespace: "opencode",
  input: { type: "object" },
};

test("MCP tools are listed under their server after the other tools, and a tool's detail names its server", async () => {
  const requests: { input: unknown; signal: boolean }[] = [];
  const host = await start(
    server({
      async tools() {
        return {
          tools: [issueTool, githubTool, readTool, pluginTool, shellTool],
        };
      },
      async mcp(input, request) {
        requests.push({ input, signal: request.signal !== undefined });
        return {
          data: [
            { name: "linear", status: { status: "connected" } },
            {
              name: "github",
              status: { status: "connected" },
              title: "GitHub",
            },
          ],
        };
      },
    }),
  );
  await host.run();
  assert.deepEqual(requests, [
    { input: { location: { directory: "/project" } }, signal: true },
  ]);
  assert.deepEqual(
    list(host).options.options.map((option) => [option.title, option.category]),
    [
      // While some tools are a server's, the others have a heading too, so that a filtered list,
      // which the host orders by match, can't show them under a server's heading.
      ["opencode_publish", "Other tools"],
      ["read", "Other tools"],
      ["shell", "Other tools"],
      ["github_search", "MCP: github"],
      ["linear_create_issue", "MCP: linear"],
    ],
  );
  assert.deepEqual(host.toasts, []);
  await list(host).choose("github_search");
  const github = host.dialog();
  assert.equal(github?.kind, "detail");
  assert.match(
    github.text,
    /^From the github MCP server \(GitHub\)\.\nAgents with Code Mode call this through execute\./,
  );
  await host.escape();
  assert.match(
    (await openDetail(host, "linear_create_issue")).text,
    /^From the linear MCP server\.\nAgents with Code Mode/,
  );
  assert.match(
    (await openDetail(host, "opencode_publish")).text,
    /^Agents with Code Mode/,
  );
});

test("servers that aren't connected are named in the one toast, with why agents couldn't be read", async () => {
  const host = await start(
    server({
      async tools() {
        return { tools: [readTool, githubTool] };
      },
      async agents() {
        throw new Error("connection refused");
      },
      async mcp() {
        return {
          data: [
            { name: "github", status: { status: "connected" } },
            { name: "linear", status: { status: "pending" } },
            {
              name: "jira",
              status: { status: "failed", error: "spawn jira ENOENT" },
            },
            {
              name: "notion",
              status: { status: "needs_auth", error: "Unauthorized" },
            },
            { name: "docs", status: { status: "disabled" } },
            // Connected, with no tools.
            { name: "empty", status: { status: "connected" } },
          ],
        };
      },
    }),
  );
  await host.run();
  assert.deepEqual(
    list(host).options.options.map((option) => option.title),
    ["read", "github_search"],
  );
  assert.deepEqual(
    host.toasts.map((toast) => [toast.variant, toast.message, toast.duration]),
    [
      [
        "warning",
        [
          "Could not read OpenCode's agents (connection refused), so tool details don't show which agents can use each tool.",
          "OpenCode isn't connected to these MCP servers, so their tools aren't listed: linear (still connecting), jira (failed to connect: spawn jira ENOENT), notion (needs authentication), docs (disabled). Run /tools again once linear has connected. Run /mcps to see details.",
        ].join("\n"),
        10_000,
      ],
    ],
  );
});

test("servers that are only connecting or disabled are an info toast, also when there are no tools", async () => {
  const host = await start(
    server({
      async tools() {
        return { tools: [] };
      },
      // With no tools there are no details to leave agents out of.
      async agents() {
        throw new Error("connection refused");
      },
      async mcp() {
        return {
          data: [
            { name: "github", status: { status: "pending" } },
            { name: "linear", status: { status: "pending" } },
            { name: "docs", status: { status: "disabled" } },
          ],
        };
      },
    }),
  );
  await host.run();
  assert.equal(host.dialog(), undefined);
  assert.deepEqual(
    host.toasts.map((toast) => [toast.variant, toast.message]),
    [
      [
        "info",
        [
          "OpenCode reported no tools.",
          "OpenCode isn't connected to these MCP servers, so their tools aren't listed: github (still connecting), linear (still connecting), docs (disabled). Run /tools again once github and linear have connected.",
        ].join("\n"),
      ],
    ],
  );
});

test("a server that isn't connected but still has the tools OpenCode last listed groups them and isn't in the toast", async () => {
  const host = await start(
    server({
      async tools() {
        return { tools: [readTool, githubTool] };
      },
      async mcp() {
        return {
          data: [
            {
              name: "github",
              status: { status: "failed", error: "connection closed" },
            },
          ],
        };
      },
    }),
  );
  await host.run();
  assert.deepEqual(
    list(host).options.options.map((option) => option.category),
    ["Other tools", "MCP: github"],
  );
  assert.deepEqual(host.toasts, []);
});

test("a failed server's error is cut to its first line in the toast, which points to /mcps", async () => {
  const host = await start(
    server({
      async mcp() {
        return {
          data: [
            {
              name: "jira",
              status: {
                status: "failed",
                error: `\nMCP server process exited with code 1: ${"x".repeat(100)}\n    at main (server.js:1:1)`,
              },
            },
          ],
        };
      },
    }),
  );
  await host.run();
  assert.deepEqual(
    host.toasts.map((toast) => [toast.variant, toast.message]),
    [
      [
        "warning",
        `OpenCode isn't connected to these MCP servers, so their tools aren't listed: jira (failed to connect: MCP server process exited with code 1: ${"x".repeat(40)}…). Run /mcps to see details.`,
      ],
    ],
  );
});

test("tools under a namespace two servers could have aren't grouped, and neither server is named while some are listed", async () => {
  const docsTool = {
    ...searchTool,
    id: "acme_docs_search",
    permission: "acme_docs_search",
    namespace: "acme_docs",
  };
  const host = await start(
    server({
      async tools() {
        return { tools: [readTool, docsTool] };
      },
      async mcp() {
        return {
          data: [
            // Still connecting, so it may have the tools OpenCode last listed for it.
            { name: "acme.docs", status: { status: "pending" } },
            { name: "acme_docs", status: { status: "connected" } },
          ],
        };
      },
    }),
  );
  await host.run();
  assert.deepEqual(
    list(host).options.options.map((option) => [option.title, option.category]),
    [
      ["acme_docs_search", undefined],
      ["read", undefined],
    ],
  );
  assert.deepEqual(host.toasts, []);
  assert.doesNotMatch(
    (await openDetail(host, "acme_docs_search")).text,
    /MCP server/,
  );
});

test("a server named like a plugin's namespace gets the plugin's tools unless it is disabled", async () => {
  const automationTool = {
    ...pluginTool,
    id: "automation_create",
    permission: "automation_create",
    namespace: "automation",
  };
  const answer = (status: string) =>
    server({
      async tools() {
        return { tools: [readTool, automationTool] };
      },
      async mcp() {
        return { data: [{ name: "automation", status: { status } }] };
      },
    });
  // A server that isn't connected may have the tools OpenCode last listed for it.
  const pending = await start(answer("pending"));
  await pending.run();
  assert.deepEqual(
    list(pending).options.options.map((option) => option.category),
    ["Other tools", "MCP: automation"],
  );
  assert.deepEqual(pending.toasts, []);
  // A disabled server has none.
  const disabled = await start(answer("disabled"));
  await disabled.run();
  assert.deepEqual(
    list(disabled).options.options.map((option) => option.category),
    [undefined, undefined],
  );
  assert.deepEqual(
    disabled.toasts.map((toast) => [toast.variant, toast.message]),
    [
      [
        "info",
        "OpenCode isn't connected to these MCP servers, so their tools aren't listed: automation (disabled).",
      ],
    ],
  );
});

test("closing the loading dialog aborts the MCP server read too", async () => {
  const signals: AbortSignal[] = [];
  const finishes: ((value: unknown) => void)[] = [];
  const host = await start(
    server({
      mcp: (_input, request) => {
        if (request.signal !== undefined) {
          signals.push(request.signal);
        }
        return new Promise((resolve) => {
          finishes.push(resolve);
        });
      },
    }),
  );
  const running = host.run();
  await host.settle();
  assert.equal(host.dialog()?.kind, "alert");
  await host.escape();
  assert.equal(signals.length, 1);
  assert.equal(signals[0].aborted, true);
  finishes[0]({ data: [{ name: "github", status: { status: "pending" } }] });
  await running;
  await host.settle();
  assert.equal(host.dialog(), undefined);
  assert.deepEqual(host.toasts, []);
});

test("when the MCP servers can't be read the tools are listed ungrouped and one toast says why", async () => {
  const failures: [() => Promise<unknown>, string][] = [
    [
      async () => {
        throw new Error("connection refused");
      },
      "connection refused",
    ],
    [
      async () => ({ data: { github: {} } }),
      "the response wasn't a server list",
    ],
  ];
  for (const [read, reason] of failures) {
    const host = await start(
      server({
        async tools() {
          return { tools: [githubTool, readTool] };
        },
        mcp: read,
      }),
    );
    await host.run();
    assert.deepEqual(
      list(host).options.options.map((option) => [
        option.title,
        option.category,
      ]),
      [
        ["github_search", undefined],
        ["read", undefined],
      ],
    );
    assert.deepEqual(
      host.toasts.map((toast) => [toast.variant, toast.message]),
      [
        [
          "warning",
          `Could not read OpenCode's MCP servers (${reason}), so MCP tools aren't matched to their servers and servers that aren't connected aren't named.`,
        ],
      ],
    );
    assert.doesNotMatch(
      (await openDetail(host, "github_search")).text,
      /MCP server/,
    );
  }
});

test("a tool whose view crashes while the host renders it returns to the list", async () => {
  const host = await start();
  await host.run();
  // The view registers its keys while the host renders it.
  host.context.keymap.layer = () => {
    throw new Error("no keymap");
  };
  await list(host).choose("read");
  // The host reports the crash itself and clears the dialog, which the browser takes as closed.
  assert.equal(host.crashes.length, 1);
  assert.deepEqual(host.toasts, []);
  assert.equal(list(host).options.current, "read");
  await host.escape();
  assert.equal(host.dialog(), undefined);
});

test("a tool whose view can't be prepared says so and returns to the list", async () => {
  const host = await start();
  await host.run();
  // The view takes the dialog's colours before the host renders it.
  Object.defineProperty(host.context, "theme", {
    configurable: true,
    get() {
      throw new Error("no theme");
    },
  });
  await list(host).choose("read");
  assert.deepEqual(host.crashes, []);
  assert.deepEqual(
    host.toasts.map((toast) => [toast.variant, toast.message]),
    [["warning", "Could not show read: no theme"]],
  );
  assert.equal(list(host).options.current, "read");
});

test("a tool the host refuses to show says so and returns to the list", async () => {
  const host = await start();
  await host.run();
  const dialogs = host.context.ui.dialog;
  const show = dialogs.show.bind(dialogs);
  let refuse = true;
  dialogs.show = (render, onClose) => {
    if (refuse) {
      refuse = false;
      throw new Error("dialogs are unavailable");
    }
    show(render, onClose);
  };
  await list(host).choose("read");
  assert.deepEqual(
    host.toasts.map((toast) => [toast.variant, toast.message]),
    [["warning", "Could not show read: dialogs are unavailable"]],
  );
  assert.equal(list(host).options.current, "read");
  // The browser is still in step with the host: Escape closes the list for good.
  await host.escape();
  assert.equal(host.dialog(), undefined);
});

test("a location that shuts down while a tool is opening leaves it closed and says to run /tools again", async () => {
  const host = await start();
  await host.run();
  const chosen = list(host).choose("read");
  // The host has removed the list, and the tool's view isn't shown yet.
  queueMicrotask(() => {
    host.emit("location.shutdown", { location: { directory: "/project" } });
  });
  await chosen;
  assert.equal(host.dialog(), undefined);
  assert.deepEqual(
    host.toasts.map((toast) => [toast.variant, toast.message]),
    [["info", "OpenCode unloaded this project, so run /tools again."]],
  );
});

test("deactivating the plugin while a tool is opening leaves it closed", async () => {
  const host = await start();
  await host.run();
  const chosen = list(host).choose("read");
  let disposing: Promise<void> | undefined;
  queueMicrotask(() => {
    disposing = host.dispose();
  });
  await chosen;
  await disposing;
  assert.equal(host.dialog(), undefined);
  assert.deepEqual(host.toasts, []);
});
