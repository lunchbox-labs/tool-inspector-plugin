# Agent instructions

Read the shared Lunchbox Labs standards that apply before editing; GitHub doesn't apply them here on its own: [common](https://github.com/lunchbox-labs/.github/blob/main/agent-guidance/common.md), [workflows](https://github.com/lunchbox-labs/.github/blob/main/agent-guidance/workflows.md), [npm packages](https://github.com/lunchbox-labs/.github/blob/main/agent-guidance/npm-packages.md), [agent tooling](https://github.com/lunchbox-labs/.github/blob/main/agent-guidance/agent-tooling.md) and [state machines](https://github.com/lunchbox-labs/.github/blob/main/agent-guidance/state-machines.md).

Tool Inspector is two TUI plugins released together at one version, `packages/opencode` for OpenCode 2 and `packages/kilo` for Kilo, which has the OpenCode 1 plugin API, both built from the private shared source in `packages/core`. The [Developer](docs/wiki/Developer.md) wiki page describes the layout, build and checks; tests and lint enforce the package boundaries, dependencies, exports and host version pins.

- Code that reads a host's plugin API, applies its permission rules or drives its dialogs belongs in that host's package. Core holds only what both hosts use, and takes what it needs from a host as `Host` profile data.
- OpenCode 2's dialog, keymap, RPC and permission behaviour is written from its source, and no native check runs the OpenCode TUI part: its tests use `packages/opencode/tests/tui-harness.ts` and `rpc-wire.ts`, which must keep following the host. Name the upstream file a new assumption rests on, in a comment and in the PR.
- Run `npm run check` from the repository root. Run `npm run test:package` for exports or packaging changes and `npm run test:native` for host integration; the `native-package-verification` skill says which.
- Edit the wiki in `docs/wiki/`, which is published from there. Write for knowledgeable OpenCode and Kilo users, without host or install basics.
- Update [docs/state-machines.md](docs/state-machines.md) in the same PR as any change to a state, trigger or exit it describes, with a test for each transition and failure path the change adds or alters.

## Review

Request an independent `opencode-user-review` for changes OpenCode users see in tool listing, tool details, diagnostics or documentation, and a `kilo-user-review` for those Kilo users see; a core change usually needs both. Give the reviewer the diff and the test or runtime evidence.
