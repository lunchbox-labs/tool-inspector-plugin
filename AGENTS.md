# Agent instructions

Read the applicable shared Lunchbox Labs standards before editing this repository:

- [Common agent guidance](https://github.com/lunchbox-labs/.github/blob/main/agent-guidance/common.md)
- [Workflow conventions](https://github.com/lunchbox-labs/.github/blob/main/agent-guidance/workflows.md)
- [npm package conventions](https://github.com/lunchbox-labs/.github/blob/main/agent-guidance/npm-packages.md)
- [Agent tooling conventions](https://github.com/lunchbox-labs/.github/blob/main/agent-guidance/agent-tooling.md)
- [State machine conventions](https://github.com/lunchbox-labs/.github/blob/main/agent-guidance/state-machines.md)

These documents must be read explicitly; GitHub does not automatically inherit them here.

This repository is an npm workspace with two published packages, released together at one version, and their private shared source:

- `packages/core`: `@lunchbox-labs/tool-inspector-core`, private and never published. All shared logic, built for a host from a `Host` profile (the host's name in messages, access labels, tool and access notes, its own agents and what to do when the server part doesn't answer).
- `packages/opencode`: `@lunchbox-labs/opencode-tool-inspector`, the adapter for OpenCode 2.
- `packages/kilo`: `@lunchbox-labs/kilo-tool-inspector`, the adapter for Kilo, which has the OpenCode 1 plugin API.

Put behaviour in core and keep the adapters to their `Host` profile and entry points. Express host differences as profile data where you can.

The two hosts have different plugin APIs, so core has one adapter per API generation, named after the API and not the host: `packages/core/src/v1` for the OpenCode 1 TUI plugin API, which Kilo uses, and `packages/core/src/v2` for the OpenCode 2 plugin API. Everything else in `packages/core/src` is shared and must import neither API's types. A host package imports only its own adapter, through core's `./v1` or `./v2/*` exports, so its bundle has no code for the other API. Keep code that reads a host's API, applies its permission rules or drives its dialogs in that API's folder, and everything both can use outside them.

OpenCode 2 lists tools to server plugins only. The `v2` adapter therefore has a server part (`v2/server.ts`), which registers the `tool-inspector` RPC (`v2/rpc.ts`) and converts each tool's input to JSON Schema (`v2/input-schema.ts`) in the order of cases OpenCode's `packages/core/src/tool/runtime.ts` takes, except that it has Zod's converter only where a Zod is installed beside the package, and a TUI part (`v2/tui.ts`), which calls it. Behaviour that depends on OpenCode 2's dialog, keymap or permission semantics is written from its source; say which upstream file a new assumption rests on in the PR, since no native check covers the TUI part.

Core has no runtime dependency on any host package. `npm run typecheck` runs two programs: the root `tsconfig.json` checks the shared and `v2` sources with the OpenCode package against `@opencode/plugin`, and `packages/kilo/tsconfig.json` checks `v1` with the Kilo package against `@kilocode/plugin`. `eslint.config.mjs` points the `v1` folders at the Kilo program. Each adapter's build (tsdown, `tsdown.config.ts` in the package) bundles core's source into its `dist/` and keeps every other import external; it fails if anything from `node_modules` would be inlined. The OpenCode build writes the code its entries share to `dist/chunks/` without content hashes. No adapter lists core in any dependency field. The hosts supply the bundles' runtime imports themselves (`@opentui/core`, and `effect` in OpenCode's server part), which are imported dynamically. The server part's `zod/v4/core` import is the exception: OpenCode doesn't supply it, so it is tried through a non-literal specifier and its failure is reported per tool. Any other runtime dependency added to core must also go into each adapter's `dependencies` and into `deps.onlyImport` in both `tsdown.config.ts` files, and the baseline and package tests that assert the adapters have no dependencies must be updated. Core resolves to its TypeScript source through the workspace link, so tests and typechecking need no build.

Run commands from the repository root. `npm run check` includes static checks and unit tests for every package. Run `npm run test:package` separately for packed-package validation, and `npm run test:native` for a native check: `NATIVE_HOST=kilo` (the default) with `KILO_TEST_VERSION` for the Kilo TUI check, or `NATIVE_HOST=opencode` with `OPENCODE_TEST_VERSION` for the OpenCode server check, each version `floor` or `latest-compatible`. The OpenCode check (`packages/opencode/tests/opencode.native.ts`) loads the packed package in a real OpenCode server and reads the tool list over the plugin RPC's HTTP route, so it covers the server part only. The TUI part has no native check; its tests run against the fake OpenCode 2 context in `packages/core/tests/v2/tui-harness.ts` and the RPC stand-in in `packages/core/tests/v2/rpc-wire.ts`, which must follow the host's source.

The Kilo package is TUI-only: it exports `./tui` and no root or `./server` entry, because Kilo loads a package's root export as a server plugin. The OpenCode package exports its server part at the root and `./server`, its TUI part at `./tui` and the RPC contract at `./rpc`; users add it once to `plugins` in `opencode.jsonc`, which loads both parts, and it doesn't work from `cli.json`.

Each host package's `@opentui/*` and `solid-js` dev dependencies must stay on the versions its supported host bundles, and the OpenCode package's `effect` on the version `@opencode/plugin` depends on; `packages/opencode/tests/opencode-baseline.test.mjs` and `packages/kilo/tests/kilo-baseline.test.mjs` enforce this. Update them only together with the supported host range in that package's `tests/opencode.json` or `tests/kilo.json`. Core's dev dependencies match the OpenCode package's.

The GitHub wiki is published from `docs/wiki/`: the Wiki workflow replaces the wiki with that folder on every push to `main` that changes it, so edit pages there, never in the wiki itself. Each file is one page named after its filename, with `_Sidebar.md` as the sidebar; link pages by name, as in `[Usage](Usage)`. Keep in-depth user and developer guides in the wiki and the README to a short introduction that links to them.

Write documentation for knowledgeable OpenCode and Kilo users: explain plugin-specific concepts without host or package-install basics or unnecessary cautions. Keep installation examples simple and unversioned. Keep maintainer publishing and release-process walkthroughs out of the README and user pages; the wiki's Developer pages hold them, and release notes are still appropriate.

The plugin's state machines are documented in [docs/state-machines.md](docs/state-machines.md). Update it in the same PR as any change to their states, triggers or exits, with tests for each transition and failure path the change adds or alters.

## Contributor workflows

Request an independent `opencode-user-review` for changes to tool listing, tool details, input editing, tool calls, diagnostics or user-facing documentation that OpenCode users see, and a `kilo-user-review` for those that Kilo users see; a change to core usually needs both. Unrelated changes do not need them. Give the reviewer the diff/base and relevant test or runtime evidence.

Use `.agents/skills/native-package-verification/SKILL.md` to select applicable package and host checks; it is not an additional review role. The [agent tooling conventions](https://github.com/lunchbox-labs/.github/blob/main/agent-guidance/agent-tooling.md) cover the file layout, invocation in each tool and reviewer permissions.
