import assert from "node:assert/strict";
import { test } from "node:test";
import type { Plugin } from "@opencode/plugin";
import { Schema } from "effect";
import { toolInspectorRpc } from "../../src/v2/rpc.ts";
import { createToolInspectorServer, listTools } from "../../src/v2/server.ts";

type Registered = Parameters<typeof listTools>[0];

function registered(tools: unknown[]): Registered {
  return tools as unknown as Registered;
}

test("each registered tool is listed with its permission, Code Mode and input", async () => {
  const output = await listTools(
    registered([
      {
        id: "write",
        description: "Writes a file.",
        input: Schema.Struct({ path: Schema.String }),
        options: { permission: "edit", codemode: false },
      },
      {
        id: "github_search",
        description: "Searches GitHub.",
        input: { type: "object", properties: { query: { type: "string" } } },
      },
      { id: "ping" },
      { id: "broken", description: "Odd input.", input: 12, options: {} },
    ]),
  );
  assert.deepEqual(output, {
    tools: [
      {
        id: "write",
        description: "Writes a file.",
        permission: "edit",
        codeMode: false,
        input: {
          type: "object",
          properties: { path: { type: "string" } },
          required: ["path"],
          additionalProperties: false,
        },
      },
      {
        id: "github_search",
        description: "Searches GitHub.",
        permission: "github_search",
        codeMode: true,
        input: { type: "object", properties: { query: { type: "string" } } },
      },
      {
        id: "ping",
        description: "",
        permission: "ping",
        codeMode: true,
        input: {},
      },
      {
        id: "broken",
        description: "Odd input.",
        permission: "broken",
        codeMode: true,
        inputError: "its input isn't a schema",
      },
    ],
  });
});

test("Effect loads once per list, and a failed load is reported per tool and tried again next time", async () => {
  const instance = () => new Map();
  let loads = 0;
  const failing = () => {
    loads++;
    return Promise.reject(new Error("no module"));
  };
  const tools = registered([
    { id: "one", description: "", input: instance() },
    { id: "two", description: "", input: instance() },
    { id: "plain", description: "", input: { type: "object" } },
  ]);
  const output = await listTools(tools, failing);
  assert.equal(loads, 1);
  assert.deepEqual(
    output.tools.map((tool) => tool.inputError),
    [
      "Effect, which describes it, couldn't be loaded (no module)",
      "Effect, which describes it, couldn't be loaded (no module)",
      undefined,
    ],
  );
  await listTools(tools, failing);
  assert.equal(loads, 2);
});

function serverContext(list: () => Promise<unknown[]>) {
  const registrations: {
    contract: unknown;
    handlers: { tools: (input: unknown) => Promise<unknown> };
    disposed: boolean;
  }[] = [];
  const context = {
    tool: { list },
    rpc: {
      register(
        contract: unknown,
        handlers: { tools: (input: unknown) => Promise<unknown> },
      ) {
        const registration = { contract, handlers, disposed: false };
        registrations.push(registration);
        return Promise.resolve({
          dispose() {
            registration.disposed = true;
          },
        });
      },
    },
  } as unknown as Plugin.Context;
  return { context, registrations };
}

test("the server part serves the tool list over its RPC until the plugin is unloaded", async () => {
  let tools: unknown[] = [{ id: "read", description: "Reads a file." }];
  const { context, registrations } = serverContext(() =>
    Promise.resolve(tools),
  );
  const plugin = createToolInspectorServer();
  assert.equal(plugin.id, "tool-inspector");
  const cleanup = await plugin.setup(context);
  assert.equal(registrations.length, 1);
  assert.equal(registrations[0].contract, toolInspectorRpc);
  const read = {
    id: "read",
    description: "Reads a file.",
    permission: "read",
    codeMode: true,
    input: {},
  };
  assert.deepEqual(await registrations[0].handlers.tools({}), {
    tools: [read],
  });
  // Each call reads the registry again, so tools added later are listed.
  tools = [
    ...tools,
    { id: "grep", description: "", options: { codemode: false } },
  ];
  assert.deepEqual(await registrations[0].handlers.tools({}), {
    tools: [
      read,
      {
        id: "grep",
        description: "",
        permission: "grep",
        codeMode: false,
        input: {},
      },
    ],
  });
  assert.equal(registrations[0].disposed, false);
  assert.equal(typeof cleanup, "function");
  if (typeof cleanup === "function") {
    await cleanup();
  }
  assert.equal(registrations[0].disposed, true);
});

test("a registry that can't be read fails the call, not the plugin", async () => {
  const { context, registrations } = serverContext(() =>
    Promise.reject(new Error("registry closed")),
  );
  await createToolInspectorServer().setup(context);
  await assert.rejects(registrations[0].handlers.tools({}), /registry closed/);
});

test("a host that refuses the RPC fails the plugin's setup", async () => {
  const context = {
    tool: { list: () => Promise.resolve([]) },
    rpc: { register: () => Promise.reject(new Error("duplicate rpc")) },
  } as unknown as Plugin.Context;
  await assert.rejects(
    async () => createToolInspectorServer().setup(context),
    /duplicate rpc/,
  );
});
