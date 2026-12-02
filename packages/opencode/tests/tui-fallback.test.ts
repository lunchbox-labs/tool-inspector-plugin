import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { fakeHost } from "../../core/tests/v2/tui-harness.ts";
import plugin from "../src/tui.ts";

// Registered after the harness, so this redirect runs first and the view can't load.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      specifier === "@opentui/core" &&
      /\/v2\/detail-view\.(?:ts|js)$/.test(context.parentURL ?? "")
    ) {
      return {
        url: new URL("../../core/tests/opentui-unavailable.ts", import.meta.url)
          .href,
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});

const longDescription = Array.from(
  { length: 25 },
  (_, index) => `Line ${index + 1}`,
).join("\n");

test("without OpenTUI a tool's details show as plain text, input first and cut short", async () => {
  const host = await fakeHost(plugin, {
    async tools() {
      return {
        tools: [
          {
            id: "read",
            description: longDescription,
            permission: "read",
            codeMode: false,
            input: {
              type: "object",
              properties: { filePath: { type: "string" } },
              required: ["filePath"],
            },
          },
        ],
      };
    },
    async agents() {
      throw new Error("offline");
    },
  });
  await host.run();
  const list = host.dialog();
  assert.equal(list?.kind, "select");
  await list.choose("read");
  const detail = host.dialog();
  assert.equal(detail?.kind, "alert");
  assert.equal(detail.size, "xlarge");
  assert.equal(detail.title, "read");
  assert.equal(
    detail.message,
    [
      "Input",
      "filePath  string, required",
      "",
      "Description",
      ...Array.from({ length: 20 }, (_, index) => `Line ${index + 1}`),
      "…",
    ].join("\n"),
  );
  // One toast for the view, however many tools are opened, beside the one for the agents.
  assert.deepEqual(
    host.toasts.map((toast) => toast.message),
    [
      "Could not read OpenCode's agents (offline), so tool details don't show which agents can use each tool.",
      "Showing tool details as plain text: OpenTUI is not available",
    ],
  );
  await detail.confirm();
  const restored = host.dialog();
  assert.equal(restored?.kind, "select");
  assert.equal(restored.options.current, "read");
  await restored.choose("read");
  assert.equal(host.dialog()?.kind, "alert");
  assert.equal(host.toasts.length, 2);
  await host.escape();
  assert.equal(host.dialog()?.kind, "select");
});
