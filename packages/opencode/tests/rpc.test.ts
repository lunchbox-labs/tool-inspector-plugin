import assert from "node:assert/strict";
import { test } from "node:test";
import { listedTools, toolInspectorRpc } from "../src/rpc.ts";

test("the contract is plain JSON Schema with one method", () => {
  assert.equal(toolInspectorRpc.id, "tool-inspector");
  assert.deepEqual(Object.keys(toolInspectorRpc.methods), ["tools"]);
  assert.deepEqual(toolInspectorRpc.events, {});
  assert.deepEqual(
    JSON.parse(JSON.stringify(toolInspectorRpc)),
    toolInspectorRpc,
  );
});

test("the output is read entry by entry", () => {
  assert.deepEqual(
    listedTools({
      tools: [
        {
          id: "write",
          description: "Writes a file.",
          permission: "edit",
          codeMode: false,
          input: { type: "object" },
        },
        { id: "bare" },
        { id: "odd", description: 1, permission: "", codeMode: "yes" },
        { id: "unread", inputError: "its input isn't a schema", input: null },
        {
          id: "code",
          codeMode: true,
          codeModeInput: { type: "object" },
          codeModeInputError: "its schema isn't JSON",
          codeModeDescription: "From code.",
          namespace: "github",
        },
        {
          id: "untyped",
          codeModeInputError: 1,
          codeModeDescription: 2,
          namespace: 3,
        },
        { id: "unnamed", namespace: "" },
        { id: "" },
        { description: "nameless" },
        null,
      ],
    }),
    [
      {
        id: "write",
        description: "Writes a file.",
        permission: "edit",
        codeMode: false,
        input: { type: "object" },
      },
      { id: "bare", description: "", permission: "bare", codeMode: false },
      { id: "odd", description: "", permission: "odd", codeMode: false },
      {
        id: "unread",
        description: "",
        permission: "unread",
        codeMode: false,
        input: null,
        inputError: "its input isn't a schema",
      },
      {
        id: "code",
        description: "",
        permission: "code",
        codeMode: true,
        codeModeInput: { type: "object" },
        codeModeInputError: "its schema isn't JSON",
        codeModeDescription: "From code.",
        namespace: "github",
      },
      {
        id: "untyped",
        description: "",
        permission: "untyped",
        codeMode: false,
      },
      {
        id: "unnamed",
        description: "",
        permission: "unnamed",
        codeMode: false,
      },
    ],
  );
});

test("anything but a tool list is unreadable", () => {
  for (const output of [undefined, null, "tools", [], {}, { tools: "none" }]) {
    assert.equal(listedTools(output), undefined);
  }
  assert.deepEqual(listedTools({ tools: [] }), []);
});
