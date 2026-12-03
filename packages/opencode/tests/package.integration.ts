import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execute = promisify(execFile);
const npm = process.env.npm_execpath ?? "";
assert.ok(npm !== "", "Run package tests through npm");
const workspace = fileURLToPath(new URL("../../..", import.meta.url));
const packageDirectory = fileURLToPath(new URL("..", import.meta.url));
const tsc = join(workspace, "node_modules/typescript/bin/tsc");
const { devDependencies, name } = JSON.parse(
  await readFile(new URL("../package.json", import.meta.url), "utf8"),
) as { devDependencies: Record<string, string>; name: string };
// The packed install has no lockfile, so it takes the locked @types/node
// version rather than the root manifest's range.
const nodeTypes = (
  JSON.parse(
    await readFile(
      new URL("../../../package-lock.json", import.meta.url),
      "utf8",
    ),
  ) as { packages: Record<string, { version: string }> }
).packages["node_modules/@types/node"].version;
const core = JSON.parse(
  await readFile(new URL("../../core/package.json", import.meta.url), "utf8"),
) as { name: string };
const dependencyFields = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "peerDependenciesMeta",
  "optionalDependencies",
  "bundleDependencies",
  "bundledDependencies",
];

/** The packages a built file imports, statically or dynamically. */
function importedPackages(code: string): string[] {
  const specifiers = [
    ...code.matchAll(/\bfrom\s*"([^"]+)"/g),
    ...code.matchAll(/\bimport\s*\(\s*"([^"]+)"\s*\)/g),
    ...code.matchAll(/^\s*import\s*"([^"]+)"/gm),
  ].map((match) => match[1]);
  return [...new Set(specifiers)].filter(
    (specifier) => !specifier.startsWith("."),
  );
}

test(
  "packed plugin installs on its own with core bundled in and exposes loadable server, TUI and RPC entries with declarations",
  { timeout: 480_000 },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), "tool-inspector-package-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    // The consumer is outside the workspace, so nothing resolves through its links.
    const outside = relative(workspace, root);
    assert.ok(outside.startsWith("..") || isAbsolute(outside), root);
    const packed = await execute(
      process.execPath,
      [npm, "pack", "--ignore-scripts", "--json", "--pack-destination", root],
      { cwd: packageDirectory, timeout: 60_000, signal: t.signal },
    );
    const [{ filename, files }] = JSON.parse(packed.stdout) as {
      filename: string;
      files: { path: string }[];
    }[];
    // One file per export plus the code the parts share, with no hashed names or source maps.
    assert.deepEqual(files.map((file) => file.path).sort(), [
      "LICENSE",
      "README.md",
      "dist/chunks/errors.js",
      "dist/rpc.d.ts",
      "dist/rpc.js",
      "dist/server.d.ts",
      "dist/server.js",
      "dist/tui.d.ts",
      "dist/tui.js",
      "package.json",
    ]);
    await execute(
      process.execPath,
      [
        npm,
        "install",
        "--prefix",
        root,
        "--ignore-scripts",
        "--no-audit",
        "--no-fund",
        join(root, filename),
        `@opencode/plugin@${devDependencies["@opencode/plugin"]}`,
        `@types/node@${nodeTypes}`,
      ],
      // @opencode/plugin brings a large dependency tree, which a Windows runner needs minutes to install.
      { timeout: 360_000, signal: t.signal },
    );
    const installed = join(root, "node_modules", name);
    const manifest = JSON.parse(
      await readFile(join(installed, "package.json"), "utf8"),
    ) as Record<string, Record<string, string> | undefined>;
    for (const field of dependencyFields) {
      assert.equal(
        Object.hasOwn(manifest[field] ?? {}, core.name),
        false,
        `${field} names ${core.name}`,
      );
    }
    // OpenCode supplies OpenTUI, Effect and the plugin types, so the package installs nothing else.
    assert.equal(manifest.dependencies, undefined);
    assert.equal(manifest.peerDependencies, undefined);
    assert.equal(Object.hasOwn(manifest.engines ?? {}, "opencode"), false);
    assert.equal(manifest.engines?.node, ">=22.18.0");
    await assert.rejects(access(join(root, "node_modules", core.name)), {
      code: "ENOENT",
    });
    // Core is inlined and every other import stays external: OpenTUI and Effect, which OpenCode
    // maps to its own copies, and in the declarations OpenCode's plugin types.
    const imports: Record<string, string[]> = {
      "dist/server.js": ["effect"],
      "dist/tui.js": ["@opentui/core"],
      "dist/rpc.js": [],
      "dist/chunks/errors.js": [],
      "dist/server.d.ts": ["@opencode/plugin"],
      "dist/tui.d.ts": ["@opencode/plugin/tui"],
      "dist/rpc.d.ts": [],
    };
    for (const [file, expected] of Object.entries(imports)) {
      const text = await readFile(join(installed, file), "utf8");
      assert.equal(text.includes(core.name), false, file);
      assert.equal(text.includes("node_modules"), false, file);
      assert.deepEqual(importedPackages(text), expected, file);
    }
    // OpenCode loads the root or ./server export as the server part and ./tui as the TUI part.
    // The parts share the contract's module, so both name the same RPC.
    await writeFile(
      join(root, "consumer.mjs"),
      `import assert from 'node:assert/strict';
import { Schema } from 'effect';
import root from '@lunchbox-labs/opencode-tool-inspector';
import server from '@lunchbox-labs/opencode-tool-inspector/server';
import tui from '@lunchbox-labs/opencode-tool-inspector/tui';
import { listedTools, toolInspectorRpc } from '@lunchbox-labs/opencode-tool-inspector/rpc';
assert.equal(root, server);
for (const part of [server, tui]) {
  assert.equal(part.id, 'tool-inspector');
  assert.equal(typeof part.setup, 'function');
}
assert.equal(toolInspectorRpc.id, 'tool-inspector');

const registrations = [];
const unload = await server.setup({
  tool: {
    list: async () => [
      { id: 'write', description: 'Writes a file.', input: Schema.Struct({ path: Schema.String }), options: { permission: 'edit', codemode: false } },
      { id: 'github_search', description: 'Searches GitHub.', input: { type: 'object' } },
    ],
  },
  rpc: {
    async register(contract, handlers) {
      const registration = { contract, handlers, disposed: false };
      registrations.push(registration);
      return { dispose() { registration.disposed = true; } };
    },
  },
});
assert.equal(registrations.length, 1);
assert.equal(registrations[0].contract, toolInspectorRpc);
// The packed server part reads an Effect schema through the installed effect.
assert.deepEqual(listedTools(await registrations[0].handlers.tools({})), [
  {
    id: 'write',
    description: 'Writes a file.',
    permission: 'edit',
    codeMode: false,
    input: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'], additionalProperties: false },
  },
  { id: 'github_search', description: 'Searches GitHub.', permission: 'github_search', codeMode: true, input: { type: 'object' } },
]);
await unload();
assert.equal(registrations[0].disposed, true);

const layers = [];
const events = [];
const deactivate = await tui.setup({
  keymap: { layer(factory) { layers.push(factory()); } },
  data: { on(type) { events.push(type); return () => { events.splice(events.indexOf(type), 1); }; } },
});
assert.deepEqual(layers.map((layer) => layer.mode), ['global']);
assert.deepEqual(layers[0].commands.map((command) => [command.id, command.slash.name, command.palette]), [['tool-inspector.browse', 'tools', true]]);
assert.deepEqual(events, ['location.shutdown']);
deactivate();
assert.deepEqual(events, []);
`,
    );
    await execute(process.execPath, [join(root, "consumer.mjs")], {
      cwd: root,
      timeout: 60_000,
      signal: t.signal,
    });
    // Each part's export is exactly the type the host's loader takes, and the contract keeps its
    // literal type: a declaration naming a type it doesn't import would accept any id.
    await writeFile(
      join(root, "consumer.mts"),
      `import type { Plugin } from '@opencode/plugin';
import type { Plugin as TuiPlugin } from '@opencode/plugin/tui';
import root from '@lunchbox-labs/opencode-tool-inspector';
import server from '@lunchbox-labs/opencode-tool-inspector/server';
import tui from '@lunchbox-labs/opencode-tool-inspector/tui';
import { type ListedTool, type ToolsOutput, listedTools, toolInspectorRpc } from '@lunchbox-labs/opencode-tool-inspector/rpc';
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const exact: [Equal<typeof server, Plugin.Plugin>, Equal<typeof root, Plugin.Plugin>, Equal<typeof tui, TuiPlugin.Definition>] = [true, true, true];
const id: 'tool-inspector' = toolInspectorRpc.id;
// @ts-expect-error -- the contract's id is the literal 'tool-inspector'
const other: 'other' = toolInspectorRpc.id;
const output: ToolsOutput = { tools: [] };
const tools: ListedTool[] | undefined = listedTools(output);
console.log(exact, id, other, tools);
`,
    );
    await execute(
      process.execPath,
      [
        tsc,
        "--noEmit",
        "--strict",
        "--skipLibCheck",
        "--module",
        "NodeNext",
        "--target",
        "ES2023",
        join(root, "consumer.mts"),
      ],
      { cwd: root, timeout: 60_000, signal: t.signal },
    );
  },
);
