import { defineConfig } from "tsdown";

// Bundles the workspace's private core into this package and keeps every other import external:
// OpenCode maps a plugin's OpenTUI and Effect imports to its own copies, and the types refer to
// OpenCode's. The RPC contract is its own entry, so the server and TUI parts share it as
// `rpc.js`.
export default defineConfig({
  entry: { server: "src/server.ts", tui: "src/tui.ts", rpc: "src/rpc.ts" },
  tsconfig: "../../tsconfig.json",
  format: "esm",
  platform: "node",
  target: "node22.18",
  // Without eager, the declaration build fails to emit the core's files for these entries.
  dts: { tsc: { eager: true } },
  minify: false,
  fixedExtension: false,
  // Code the entries share goes in chunks named after their source, without a content hash, so
  // the packed file list stays the same from build to build.
  outputOptions: { chunkFileNames: "chunks/[name].js" },
  deps: {
    neverBundle: true,
    // The core and its subpaths.
    alwaysBundle: [/^@lunchbox-labs\/tool-inspector-core(?:\/|$)/],
    // Fails the build if any package from node_modules is inlined.
    onlyBundle: [],
    onlyImport: ["@opencode/plugin", "@opentui/core", "effect"],
  },
});
