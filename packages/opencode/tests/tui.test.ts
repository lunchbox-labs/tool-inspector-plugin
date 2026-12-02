import assert from "node:assert/strict";
import { test } from "node:test";
import { ScrollBoxRenderable } from "../../core/tests/opentui-double.ts";
import { type Server, fakeHost } from "../../core/tests/v2/tui-harness.ts";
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

async function openDetail(host: Host, id: string) {
  await host.run();
  await list(host).choose(id);
  const detail = host.dialog();
  assert.equal(detail?.kind, "detail");
  return detail;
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
        "Configured rules only. A saved approval can already allow a call shown as Ask, and a plugin can change a call's outcome.",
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

test("a tool that runs in Code Mode says how agents reach it", async () => {
  const host = await start();
  const detail = await openDetail(host, "github_search");
  assert.match(
    detail.text,
    /^Agents with Code Mode call this through execute\. Agents denied execute get it as a direct tool\.\nInput\n/,
  );
});

test("an input the server part couldn't convert says why in place of its fields", async () => {
  const host = await start(
    server({
      async tools() {
        return {
          tools: [
            {
              id: "custom",
              description: "A plugin tool.",
              permission: "custom",
              codeMode: true,
              inputError: "its arktype schema doesn't convert to JSON Schema",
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
  assert.match(
    detail.text,
    /Input\nTool Inspector couldn't read this input: its arktype schema doesn't convert to JSON Schema\.\n/,
  );
});

test("without the server part the loading dialog closes with a toast that says how to load it", async () => {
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
          "Could not read tools from OpenCode: Tool Inspector's server part isn't running in OpenCode. Add the package to \"plugins\" in opencode.json, not cli.json, and restart OpenCode.",
        duration: 10_000,
      },
    ]);
  }
});

test("a failed read closes the loading dialog with the host's reason instead of throwing", async () => {
  const failures: [unknown, string][] = [
    [new Error("connection refused"), "connection refused"],
    [{ type: "rpc.internal", message: "handler crashed" }, "handler crashed"],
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
    assert.equal(loading.message, "Reading the tools OpenCode offers…");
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

test("a location that shuts down closes its open browser", async () => {
  const host = await start();
  await host.run();
  list(host);
  host.emit("location.shutdown", { location: { directory: "/other" } });
  host.emit("location.shutdown", {});
  list(host);
  host.emit("location.shutdown", { location: { directory: "/project" } });
  assert.equal(host.dialog(), undefined);
  host.interrupt();
  host.emit("location.shutdown", { location: { directory: "/project" } });
  assert.equal(host.dialog()?.kind, "alert");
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
    /Agents\nConfigured rules only\..*\nbuild {2}Allow\nplan {2}Ask\n {2}git log\*: Allow\nexplore {2}Deny\n/,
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

test("a session the host hasn't loaded, or one with unreadable rules, doesn't stop the browser", async () => {
  const missing = await start(server(), {
    route: { type: "session", sessionID: "ses_gone" },
  });
  assert.match((await openDetail(missing, "shell")).text, /build {2}Allow/);
  const unreadable = await start(server(), {
    route: { type: "session", sessionID: "ses_1" },
    sessions: { ses_1: { id: "ses_1", permissions: "all" } },
  });
  assert.match(
    (await openDetail(unreadable, "shell")).text,
    /build {2}Unknown/,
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

test("a tool whose view crashes while the host renders it returns to the list", async () => {
  const host = await start();
  await host.run();
  // The view reads the dialog's colours when the host renders it.
  Object.defineProperty(host.context, "theme", {
    configurable: true,
    get() {
      throw new Error("no theme");
    },
  });
  await list(host).choose("read");
  // The host reports the crash itself and clears the dialog, which the browser takes as closed.
  assert.equal(host.crashes.length, 1);
  assert.deepEqual(host.toasts, []);
  assert.equal(list(host).options.current, "read");
  await host.escape();
  assert.equal(host.dialog(), undefined);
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

test("a location that shuts down while a tool is opening leaves it closed", async () => {
  const host = await start();
  await host.run();
  const chosen = list(host).choose("read");
  // The host has removed the list, and the tool's view isn't shown yet.
  queueMicrotask(() => {
    host.emit("location.shutdown", { location: { directory: "/project" } });
  });
  await chosen;
  assert.equal(host.dialog(), undefined);
  assert.deepEqual(host.toasts, []);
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
