import assert from "node:assert/strict";
import { test } from "node:test";
import type { Plugin } from "@opencode/plugin";
import { Schema } from "effect";
import type { SchemaLoaders } from "../src/input-schema.ts";
import { listedTools, toolInspectorRpc } from "../src/rpc.ts";
import { listTools } from "../src/list-tools.ts";
import server from "../src/server.ts";
import { callOverRpc } from "./rpc-wire.ts";

type Registered = Parameters<typeof listTools>[0];

function registered(tools: unknown[]): Registered {
  return tools as unknown as Registered;
}

test("each registered tool is listed with its permission, Code Mode, namespace and input", async () => {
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
        options: { namespace: "github" },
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
        namespace: "github",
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

test("options of the wrong type fall back instead of making the answer invalid", async () => {
  const output = await listTools(
    registered([
      {
        id: "a",
        description: 5,
        options: { permission: 5, codemode: "no", namespace: 5 },
      },
      { id: "b", description: "", options: { permission: "", namespace: "" } },
      { id: "c", description: "", options: "none" },
      { id: "d", description: "", options: null },
    ]),
  );
  assert.deepEqual(
    output.tools,
    ["a", "b", "c", "d"].map((id) => ({
      id,
      description: "",
      permission: id,
      codeMode: true,
      input: {},
    })),
  );
  // The answer is one the contract accepts and the TUI part reads back unchanged.
  assert.deepEqual(listedTools(output), output.tools);
});

test("a tool that Code Mode presents differently lists that input and description", async () => {
  const output = await listTools(
    registered([
      {
        id: "search",
        description: "Searches.",
        input: { type: "object", properties: { query: { type: "string" } } },
        options: {
          codemode: {
            input: Schema.Struct({ text: Schema.String }),
            description: "Searches from code.",
          },
        },
      },
      {
        id: "odd",
        description: "",
        options: { codemode: { input: 5, description: 5 } },
      },
      { id: "plain", description: "", options: { codemode: {} } },
    ]),
  );
  assert.deepEqual(output.tools, [
    {
      id: "search",
      description: "Searches.",
      permission: "search",
      codeMode: true,
      input: { type: "object", properties: { query: { type: "string" } } },
      codeModeInput: {
        type: "object",
        properties: { text: { type: "string" } },
        required: ["text"],
        additionalProperties: false,
      },
      codeModeDescription: "Searches from code.",
    },
    {
      id: "odd",
      description: "",
      permission: "odd",
      codeMode: true,
      input: {},
      codeModeInputError: "its input isn't a schema",
    },
    {
      id: "plain",
      description: "",
      permission: "plain",
      codeMode: true,
      input: {},
    },
  ]);
});

test("each module loads once per list, and a failed load is reported per tool and tried again next time", async () => {
  let effects = 0;
  let zods = 0;
  const failing: SchemaLoaders = {
    effect() {
      effects++;
      return Promise.reject(new Error("no module"));
    },
    zod() {
      zods++;
      return Promise.reject(new Error("no module"));
    },
  };
  const mini = () => ({ "~standard": { vendor: "zod" }, _zod: {} });
  const tools = registered([
    { id: "one", description: "", input: new Map() },
    { id: "two", description: "", input: new Map() },
    { id: "three", description: "", input: mini() },
    { id: "four", description: "", input: mini() },
    { id: "plain", description: "", input: { type: "object" } },
  ]);
  const output = await listTools(tools, failing);
  assert.deepEqual([effects, zods], [1, 1]);
  const effectError =
    "this plugin couldn't load Effect to check it (no module)";
  const zodError =
    "it is a Zod schema that can't convert itself, and Zod's converter isn't available to this plugin";
  assert.deepEqual(
    output.tools.map((tool) => tool.inputError),
    [effectError, effectError, zodError, zodError, undefined],
  );
  await listTools(tools, failing);
  assert.deepEqual([effects, zods], [2, 2]);
});

interface Handlers {
  tools: Parameters<typeof callOverRpc>[1];
}
const toolsMethod = toolInspectorRpc.methods.tools;

function serverContext(list: () => Promise<unknown[]>) {
  const registrations: {
    contract: unknown;
    handlers: Handlers;
    disposed: boolean;
  }[] = [];
  const context = {
    tool: { list },
    rpc: {
      register(contract: unknown, handlers: Handlers) {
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
  const plugin = server;
  assert.equal(plugin.id, "tool-inspector");
  const cleanup = await plugin.setup(context);
  assert.equal(registrations.length, 1);
  assert.equal(registrations[0].contract, toolInspectorRpc);
  const call = () => callOverRpc(toolsMethod, registrations[0].handlers.tools);
  const read = {
    id: "read",
    description: "Reads a file.",
    permission: "read",
    codeMode: true,
    input: {},
  };
  assert.deepEqual(await call(), { tools: [read] });
  // Each call reads the registry again, so tools added later are listed.
  tools = [
    ...tools,
    { id: "grep", description: "", options: { codemode: false } },
  ];
  assert.deepEqual(await call(), {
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

test("a registry that can't be read fails the call with its reason as a declared error", async () => {
  // Anything else the handler threw would reach the caller as the host's "RPC call failed".
  assert.deepEqual(Object.keys(toolInspectorRpc.methods.tools.errors), [
    "failed",
  ]);
  const { context, registrations } = serverContext(() =>
    Promise.reject(new Error("registry closed")),
  );
  await server.setup(context);
  await assert.rejects(
    callOverRpc(toolsMethod, registrations[0].handlers.tools),
    (error) => {
      assert.deepEqual(error, {
        type: "failed",
        message: "registry closed",
        data: {},
      });
      return true;
    },
  );
});

test("the host passes on only what the contract declares, so the tests' RPC does too", async () => {
  interface Call {
    error: (type: string, message: string, data?: unknown) => unknown;
  }
  const answer = (handler: (call: Call) => unknown, input?: unknown) =>
    callOverRpc(
      toolsMethod,
      (_input: never, call: never) => Promise.resolve(handler(call)),
      input,
    );
  const internal = { type: "rpc.internal", message: "RPC call failed" };
  const rejectsWith = (call: Promise<unknown>, expected: unknown) =>
    assert.rejects(call, (error) => {
      assert.deepEqual(error, expected);
      return true;
    });
  const rejectsAs = (call: Promise<unknown>, type: string) =>
    assert.rejects(call, (error) => {
      assert.ok(typeof error === "object" && error !== null);
      assert.equal(Reflect.get(error, "type"), type);
      assert.match(String(Reflect.get(error, "message")), /Expected|Missing/);
      return true;
    });
  // A declared error needs data that fits its schema, an object here. Without it the host
  // treats the error as a bug in the handler.
  await rejectsWith(
    answer((call) => call.error("failed", "registry closed")),
    internal,
  );
  await rejectsWith(
    answer((call) => call.error("unlisted", "registry closed", {})),
    internal,
  );
  await rejectsWith(
    answer(() => {
      throw new Error("registry closed");
    }),
    internal,
  );
  await rejectsWith(
    answer((call) => call.error("failed", "registry closed", {})),
    { type: "failed", message: "registry closed", data: {} },
  );
  // An answer that doesn't fit the contract is refused with what is wrong with it.
  const read = {
    id: "read",
    description: "",
    permission: "read",
    codeMode: false,
  };
  for (const output of [
    undefined,
    { tools: [{ id: "read" }] },
    { tools: [{ ...read, inputError: undefined }] },
  ]) {
    await rejectsAs(
      answer(() => output),
      "rpc.invalid_output",
    );
  }
  assert.deepEqual(await answer(() => ({ tools: [read] })), { tools: [read] });
  const namespaced = { ...read, namespace: "github" };
  assert.deepEqual(await answer(() => ({ tools: [namespaced] })), {
    tools: [namespaced],
  });
  await rejectsAs(
    answer(() => ({ tools: [] }), "text"),
    "rpc.invalid_input",
  );
});

test("a host that refuses the RPC fails the plugin's setup", async () => {
  const context = {
    tool: { list: () => Promise.resolve([]) },
    rpc: { register: () => Promise.reject(new Error("duplicate rpc")) },
  } as unknown as Plugin.Context;
  await assert.rejects(async () => server.setup(context), /duplicate rpc/);
});
