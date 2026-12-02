import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { releaseOpenTui } from "../../core/tests/opentui-gate.ts";
import { fakeHost } from "../../core/tests/v2/tui-harness.ts";
import plugin from "../src/tui.ts";

// Registered after the harness, so this redirect runs first. Each import gets its own module,
// which loads only once the test releases it.
let imports = 0;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      specifier === "@opentui/core" &&
      /\/v2\/detail-view\.(?:ts|js)$/.test(context.parentURL ?? "")
    ) {
      const url = new URL("../../core/tests/opentui-gated.ts", import.meta.url);
      url.search = String(imports++);
      return { url: url.href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const tools = [
  { id: "read", description: "Reads a file.", permission: "read" },
  { id: "shell", description: "Runs a command.", permission: "shell" },
].map((tool) => ({ ...tool, codeMode: false, input: { type: "object" } }));

/** The list is open, a tool is chosen, and its view is still loading. */
async function opening() {
  const host = await fakeHost(
    plugin,
    {
      tools: async () => ({ tools }),
      agents: async () => ({ data: [] }),
    },
    { route: { type: "session", sessionID: "ses_1" } },
  );
  await host.run();
  const list = host.dialog();
  assert.equal(list?.kind, "select");
  await list.choose("read");
  // The host removed the list, and nothing replaces it until the view has loaded.
  assert.equal(host.dialog(), undefined);
  return host;
}

async function loaded(host: Awaited<ReturnType<typeof opening>>) {
  releaseOpenTui();
  await host.settle();
}

test("a tool chosen while its view loads opens once the view is ready", async () => {
  const host = await opening();
  await loaded(host);
  const detail = host.dialog();
  assert.equal(detail?.kind, "detail");
  assert.equal(detail.title, "read");
  await host.escape();
  assert.equal(host.dialog()?.kind, "select");
  assert.deepEqual(host.toasts, []);
});

test("/tools while a tool opens starts again and the tool stays closed", async () => {
  const host = await opening();
  await host.run();
  assert.equal(host.dialog()?.kind, "select");
  await loaded(host);
  const list = host.dialog();
  assert.equal(list?.kind, "select");
  assert.equal(list.options.current, undefined);
  assert.deepEqual(host.toasts, []);
});

test("leaving the session while a tool opens leaves it closed", async () => {
  const host = await opening();
  host.route.current = { type: "session", sessionID: "ses_2" };
  await loaded(host);
  assert.equal(host.dialog(), undefined);
  assert.deepEqual(host.toasts, []);
});

test("a location that shuts down while a tool's view loads leaves the tool closed and says to run /tools again", async () => {
  const host = await opening();
  host.emit("location.shutdown", { location: { directory: "/project" } });
  await loaded(host);
  assert.equal(host.dialog(), undefined);
  assert.deepEqual(
    host.toasts.map((toast) => [toast.variant, toast.message]),
    [["info", "OpenCode unloaded this project, so run /tools again."]],
  );
});

test("deactivating the plugin while a tool's view loads leaves the tool closed", async () => {
  const host = await opening();
  await host.dispose();
  await loaded(host);
  assert.equal(host.dialog(), undefined);
  assert.deepEqual(host.toasts, []);
});

test("another dialog shown while a tool's view loads is left alone", async () => {
  const host = await opening();
  host.interrupt();
  await loaded(host);
  const dialog = host.dialog();
  assert.equal(dialog?.kind, "alert");
  assert.equal(dialog.title, "Another plugin");
  assert.deepEqual(host.toasts, []);
});
