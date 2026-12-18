import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const lock = JSON.parse(
  await readFile(
    new URL("../../../package-lock.json", import.meta.url),
    "utf8",
  ),
);
const manifest = JSON.parse(
  await readFile(new URL("../package.json", import.meta.url), "utf8"),
);
const core = JSON.parse(
  await readFile(new URL("../../core/package.json", import.meta.url), "utf8"),
);

/** The lockfile entry this package resolves for a dependency: its own copy, else the hoisted one. */
function resolved(name) {
  return (
    lock.packages[`packages/opencode/node_modules/${name}`] ??
    lock.packages[`node_modules/${name}`]
  );
}

test("published package has no OpenCode engine gate and retains the Node requirement", () => {
  assert.equal(Object.hasOwn(manifest.engines, "opencode"), false);
  assert.equal(manifest.engines.node, ">=22.18.0");
  const entry = lock.packages["packages/opencode"];
  assert.equal(Object.hasOwn(entry.engines, "opencode"), false);
  assert.equal(entry.engines.node, manifest.engines.node);
});

const hostPackages = [
  "@opencode/client",
  "@opencode/plugin",
  "@opencode/theme",
];

test("OpenCode build dependencies share one exact version within the supported host range", async () => {
  const support = JSON.parse(
    await readFile(new URL("./opencode.json", import.meta.url), "utf8"),
  );
  const plugin = manifest.devDependencies["@opencode/plugin"];
  assert.match(plugin, /^\d+\.\d+\.\d+$/);
  const [major, minor, patch] = plugin.split(".").map(Number);
  const [floorMajor, floorMinor, floorPatch] = support.floor
    .split(".")
    .map(Number);
  assert.equal(`${major}.${minor}.x`, support.range);
  assert.ok(
    major === floorMajor && minor === floorMinor && patch >= floorPatch,
    `${plugin} is below the supported floor ${support.floor}`,
  );
  for (const name of hostPackages) {
    assert.equal(manifest.devDependencies[name], plugin, name);
    assert.equal(resolved(name).version, plugin, name);
  }
  // The packages of the OpenCode 1 plugin API must not come back.
  for (const name of Object.keys(manifest.devDependencies)) {
    assert.doesNotMatch(name, /^@opencode-ai\//);
  }
});

test("runtime build dependencies match the copies the supported OpenCode host loads", () => {
  // OpenCode 2.6.x maps a plugin's @opentui/* and solid-js imports to its own
  // copies (@opentui 0.9.18 and solid-js 1.9.17), and its effect import to the
  // one @opencode/plugin depends on. Building against newer releases would let
  // code use APIs no supported host provides.
  for (const name of ["@opentui/core", "@opentui/keymap", "@opentui/solid"]) {
    assert.equal(manifest.devDependencies[name], "0.9.18", name);
    assert.equal(resolved(name).version, "0.9.18", name);
  }
  assert.equal(manifest.devDependencies["solid-js"], "1.9.17");
  assert.equal(resolved("solid-js").version, "1.9.17");
  const effect = resolved("@opencode/plugin").dependencies.effect;
  assert.match(effect, /^\d+\.\d+\.\d+$/);
  assert.equal(manifest.devDependencies.effect, effect);
  assert.equal(resolved("effect").version, effect);
});

test("the package has a server part, a TUI part and their RPC contract", () => {
  // OpenCode 2 lists tools to server plugins only. It loads the root or ./server export as the
  // server part and ./tui as the TUI part of one "plugins" entry.
  assert.deepEqual(Object.keys(manifest.exports), [
    ".",
    "./server",
    "./tui",
    "./rpc",
  ]);
  assert.deepEqual(manifest.exports["."], manifest.exports["./server"]);
  for (const [path, file] of [
    ["./server", "server"],
    ["./tui", "tui"],
    ["./rpc", "rpc"],
  ]) {
    assert.deepEqual(manifest.exports[path], {
      types: `./dist/${file}.d.ts`,
      default: `./dist/${file}.js`,
    });
  }
});

test("core is private source bundled into this package, which depends on nothing", () => {
  // Core is never published, so nothing may install it; any runtime dependency it gains
  // stays external in the bundle and must be a dependency of this package. The host supplies
  // the bundle's own imports, @opentui/core and effect.
  assert.equal(core.private, true);
  const coreDependency =
    "Core imports no package. If it needs a runtime dependency all the same, add it to each host package's dependencies and to deps.onlyImport in both tsdown.config.ts files, and update the layout test and both host packages' baseline and package tests";
  assert.equal(
    lock.packages["packages/core"].dependencies,
    undefined,
    coreDependency,
  );
  assert.equal(core.dependencies, undefined, coreDependency);
  assert.equal(core.peerDependencies, undefined);
  // Core's sources import no package, so it needs none to typecheck either.
  assert.equal(core.devDependencies, undefined);
  for (const field of [
    "dependencies",
    "devDependencies",
    "peerDependencies",
    "optionalDependencies",
  ]) {
    assert.equal(Object.hasOwn(manifest[field] ?? {}, core.name), false, field);
  }
  assert.equal(
    manifest.dependencies,
    undefined,
    "The host supplies the packages this package imports at run time, and core is bundled in. If this package's own code needs a runtime dependency all the same, add it to its dependencies and to deps.onlyImport in its tsdown.config.ts, and update this test and its package test",
  );
  assert.equal(manifest.peerDependencies, undefined);
});
