# Developer documentation

For contributors and maintainers working on Tool Inspector:

- [Workspace layout](#workspace-layout): the host packages and their shared core.
- [Local builds and checks](#build-local-packages): local builds, each package's shape and compatibility checks for each host.
- [RPC](#rpc): the tool list the OpenCode package serves to other clients.
- [Publishing](Publishing): trusted publisher setup and the release workflow.

These wiki pages are published from [docs/wiki](https://github.com/lunchbox-labs/tool-inspector-plugin/tree/main/docs/wiki) on every push to `main` that changes them; change them there.

The repository's [AGENTS.md](https://github.com/lunchbox-labs/tool-inspector-plugin/blob/main/AGENTS.md) and linked shared standards remain the authoritative machine instructions. [User documentation](Home#user-documentation) covers installation and everyday use.

## Workspace layout

The repository is an npm workspace with one lockfile. Its two host packages share one version and are released together. Core is private: it is never published, and each host package's build bundles it in.

| Directory | Package | Contents |
| --- | --- | --- |
| `packages/core` | `@lunchbox-labs/tool-inspector-core` (private) | What both hosts use: schema text, the detail's sections, permission rule matching, agent access text and the `Host` profile type |
| `packages/opencode` | `@lunchbox-labs/opencode-tool-inspector` | The OpenCode 2 plugin: its server part, TUI part and RPC, and OpenCode's `Host` profile |
| `packages/kilo` | `@lunchbox-labs/kilo-tool-inspector` | The Kilo plugin, on the OpenCode 1 TUI plugin API, and Kilo's `Host` profile |

The hosts have different plugin APIs, so each host package holds the code that reads its host's API: it reads the host's tools and agents, works out agent access by its host's rules (`src/agents.ts` in the Kilo package, `src/access.ts` in the OpenCode package) and drives its host's dialogs (`src/tui.ts`). Core holds only what both use, imports no package and reads neither API; neither host package imports the other's packages. `packages/core/tests/layout.test.ts` checks both.

A `Host` profile holds what the shared code needs from a host as data: the host's name in messages, how access is labelled and the notes shown above a tool's agents. Anything only one host uses, such as the OpenCode package's notes under a tool's name, its own agents and what to do when the server part doesn't answer, stays in that package.

OpenCode 2 lists tools to server plugins only, so the OpenCode package has two parts. The server part (`src/server.ts`) registers an [RPC](#rpc) (`src/rpc.ts`) that returns the tool registry (`src/list-tools.ts`) with each tool's input converted to JSON Schema (`src/input-schema.ts`), in the order of cases OpenCode's `packages/core/src/tool/runtime.ts` takes. The TUI part (`src/tui.ts`) calls it, reads agents, MCP servers (`src/mcp-servers.ts`) and session rules through the client, and shows the browser.

Shared tooling (TypeScript, ESLint, Prettier and the test runner) lives at the root. Each package is typechecked by its own `tsconfig.json`: the root one for core, and in each host package one that extends it and checks the package against its host's plugin types. Tests live with the package they test: core's in `packages/core/tests`, with the OpenTUI stand-ins the host packages' tests use, and each host's own tests, fake host, baseline and packed-package tests in its own `tests` folder. The root `tests` folder holds the release workflow tests and the repository-wide checks of the docs, the shared version and the agent tooling layout.

Core's package exports are its TypeScript source, which npm links into the workspace's `node_modules`, so unit tests and typechecking run against it without a build.

Each host package builds with [tsdown](https://tsdown.dev) from its `tsdown.config.ts`: one ESM file and one declaration file per export, for Node 22.18, unminified. The build inlines core, JavaScript and types, and keeps every other import external: the host's plugin types, and the runtime imports the host maps to its own copies (`@opentui/core`, and for OpenCode `effect`). `deps.onlyBundle` makes the build fail if anything from `node_modules` would be inlined, and `deps.onlyImport` makes it fail if the output imports any other package. The Kilo package has one export, so nothing is split into shared chunks. The OpenCode package's server and TUI parts import the RPC contract from its own `rpc.js` entry, so both name the same RPC, and share a helper from core, which the build writes to `dist/chunks/` under a name without a content hash, so the packed file list is stable. No host package lists core in any dependency field; core itself has no dependencies. A runtime dependency added to core that the host doesn't supply must also be added to each host package's `dependencies` and to `deps.onlyImport` in both `tsdown.config.ts` files, since the bundle imports it, and the layout test and the baseline and package tests that assert the host packages have no dependencies must be updated.

## Build local packages

Use the committed npm lockfile and run commands from the repository root. CI uses Node 26; the packages require Node 22.18 or later.

```sh
npm ci
npm run build
npm pack --workspace packages/opencode --workspace packages/kilo
```

This writes a tarball for each host package, with core bundled in. Install the host's tarball into a separate directory and register that installed package's absolute directory with the host: in `plugins` in `opencode.jsonc` for OpenCode, or `plugin` in `tui.jsonc` for Kilo. This exercises a local candidate without publishing it.

## Package shape

The Kilo package is TUI-only. It exports `./tui` and no root or `./server` entry, because Kilo loads a package's root export as a server plugin.

The OpenCode package has three exports. OpenCode loads the root export (also at `./server`) as the server part and `./tui` as the TUI part of one `plugins` entry; `./rpc` is the contract the two share. Both parts are plain `{ id, setup }` objects with the ID `tool-inspector`, typed as `Plugin.Plugin` from `@opencode/plugin` and `Plugin.Definition` from `@opencode/plugin/tui`. The package imports those packages for types only. At run time it imports `effect` in the server part and `@opentui/core` in the TUI part, both dynamically and both supplied by OpenCode, so it declares no dependencies. For a Zod schema that can't convert itself, the server part also tries `zod/v4/core`, through a specifier the build doesn't see. OpenCode doesn't supply Zod to plugins, so that import succeeds only where a Zod is installed beside the package, and its failure is that tool's `inputError`.

## RPC

The OpenCode package's server part registers an RPC named `tool-inspector` with one method, `tools`, which takes an empty object and returns every tool registered at the call's location:

```ts
import { toolInspectorRpc, listedTools } from "@lunchbox-labs/opencode-tool-inspector/rpc";

const tools = listedTools(await client.rpc(toolInspectorRpc).tools({}, { location }));
```

Each tool has its `id`, `description`, the `permission` action OpenCode checks for it, whether it runs in Code Mode (`codeMode`), and its `input` as JSON Schema, or an `inputError` saying why the input couldn't be converted. A tool that gives Code Mode its own input or description also has `codeModeInput`, or `codeModeInputError`, and `codeModeDescription`. A tool registered under a namespace also has its `namespace`; for an MCP server's tool that's the server's name with every character other than letters, digits, `_` and `-` replaced by `_`. A call that can't read the registry fails with the contract's declared error, `failed`, whose message is the reason; OpenCode replaces the reason of any failure a contract doesn't declare with `RPC call failed`. The contract is plain JSON Schema, so the output is typed `unknown`; `listedTools` reads it into `ListedTool[]`. The contract's shape can change in a minor release while the plugin's own TUI part is its only known caller.

## Checks

| Command | Coverage |
| --- | --- |
| `npm run check` | Typechecking, lint, formatting and unit tests for every package, and checks of the docs' links, the shared version and the agent tooling layout |
| `npm run test:package` | Each host package's tarball installed on its own outside the workspace: core bundled in and not installed, only the expected imports left external, and each export loaded and typechecked. For OpenCode that includes the server part listing tools through the installed `effect` |
| `npm run test:native` | With `NATIVE_HOST=kilo`, the packed Kilo package in a real Kilo CLI TUI: live APIs, filtering, details, paging, Escape and repeated opens. With `NATIVE_HOST=opencode`, the packed OpenCode package's server part in a real OpenCode server: loaded from one `plugins` entry, listing OpenCode's own tools and a local MCP server's over the plugin RPC |

`npm run test:native` runs the native check for the host in `NATIVE_HOST`, which defaults to `kilo`.

The OpenCode check installs the OpenCode CLI and the packed package into temporary state, with an isolated home and project, starts a foreground `opencode serve` and calls `/api/rpc/tool-inspector/tools` over HTTP. It asserts that every registered tool is listed with a description, a permission, its Code Mode flag and a converted input, and that `read`, `edit`, `write`, `glob`, `grep` and `shell` have the permission and input fields OpenCode's source declares. It also configures a local MCP server, `tests/mcp-stdio-server.mjs`, under a name with a `.`, and asserts that its tool is listed with the namespace OpenCode makes from that name, and that `/api/mcp` lists the server as connected. That covers what only a real host can show: loading from the `plugins` entry, the host's own `effect` reaching the server part, the conversion of OpenCode's real tool inputs, and the namespace the TUI part matches to an MCP server. `OPENCODE_TEST_VERSION` picks the version as `KILO_TEST_VERSION` does. It needs no model credentials and sends no prompts, and runs on Linux and Windows x64.

The check starts no TUI, so the OpenCode package's TUI part in a real OpenCode 2 TUI is covered only by loading it by hand. Its unit tests run the TUI part against a fake context in `packages/opencode/tests/tui-harness.ts`, which follows the dialog, keymap and event semantics of OpenCode 2.6's source, and `tests/rpc-wire.ts` passes the server part's answers and errors on as OpenCode's RPC does, checking each against the contract with the codec OpenCode builds from its JSON Schema. 

`KILO_TEST_VERSION` picks the Kilo CLI version: `floor` (the default), `latest-compatible` (the newest in the supported range) or an exact version. Set `KILO_BIN` to reuse an existing binary; its version is checked. The Kilo check installs the CLI and the packed package in temporary state and uses a loopback-only model fixture without sending prompts or running tools. It runs on Linux x64, under `script` from util-linux, and Windows x64, under a ConPTY from `node-pty`, which it installs beside the CLI.

Tests should protect observable behavior, safety boundaries and host contracts. The [shared standards](https://github.com/lunchbox-labs/.github/blob/main/agent-guidance/common.md#meaningful-tests) define the testing policy.

## Host compatibility

Each host package keeps its supported range and floor in its tests folder: [packages/opencode/tests/opencode.json](https://github.com/lunchbox-labs/tool-inspector-plugin/blob/main/packages/opencode/tests/opencode.json) and [packages/kilo/tests/kilo.json](https://github.com/lunchbox-labs/tool-inspector-plugin/blob/main/packages/kilo/tests/kilo.json).

| Host | Host dev dependencies | `@opentui/*` | `solid-js` | `effect` |
| --- | --- | --- | --- | --- |
| OpenCode 2.6.x | `@opencode/plugin`, `@opencode/client`, `@opencode/theme` 2.6.4 | 0.9.18 | 1.9.17 | 4.1.0 |
| Kilo CLI 7.9.x | `@kilocode/plugin`, `@kilocode/sdk` 7.9.0 | 0.5.11 | 1.9.12 | none |

Each host's own dev dependencies share one exact version inside its range. Its `@opentui/*` and `solid-js` dev dependencies stay on the versions the host bundles, because the host maps a plugin's imports of them to its own copies, and the OpenCode package's `effect` stays on the version `@opencode/plugin` depends on, for the same reason. Each package's baseline test enforces its pins against the lockfile, so update them only together with the supported range. Core has no dev dependencies, since it imports no package. No host runtime engine restriction is declared.

npm installs each host's copies under its own package folder where they differ from the hoisted ones. `npm run typecheck` runs three programs: the root `tsconfig.json` checks core, `packages/opencode/tsconfig.json` checks the OpenCode package against OpenCode's types, and `packages/kilo/tsconfig.json` checks the Kilo package against Kilo's types, pinning OpenTUI to Kilo's copies with `paths`. Each host package's program also checks the core sources it imports, so they are checked against both hosts. ESLint reads each file's types from the nearest of these programs.

Other dependencies use version ranges, and `package-lock.json` decides what CI installs. Shared tooling at the root uses `^`, except TypeScript and Prettier, which use `~` because their minor releases change type checking and formatting. Third-party runtime dependencies use `^`. The exact pins are the host-matched dev dependencies above, the `node-pty` version the native check installs, and the npm version in the Release workflow's publish job.

[Check CI](https://github.com/lunchbox-labs/tool-inspector-plugin/blob/main/.github/workflows/check.yml) runs the unit and package tests on Linux and Windows for every pull request and push to `main`, and the static checks on Linux. Its native matrix runs the Kilo check and the OpenCode server check on Linux and Windows, each against the floor and the latest compatible version of its host. No job runs the OpenCode TUI.
