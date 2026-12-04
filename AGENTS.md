# Agent instructions

Tool Inspector is two TUI plugins released together at one version, `packages/opencode` for OpenCode 2 and `packages/kilo` for Kilo, which has the OpenCode 1 plugin API, both built from the private shared source in `packages/core`. The [Developer](docs/wiki/Developer.md) wiki page describes the layout, build and checks; tests and lint enforce the package boundaries, dependencies, exports and host version pins.

- Code that reads a host's plugin API, applies its permission rules or drives its dialogs belongs in that host's package. Core holds only what both hosts use, and takes what it needs from a host as `Host` profile data.
- OpenCode 2's dialog, keymap, RPC and permission behaviour is written from its source, and no native check runs the OpenCode TUI part: its tests use `packages/opencode/tests/tui-harness.ts` and `rpc-wire.ts`, which must keep following the host. Name the upstream file a new assumption rests on, in a comment and in the PR.
- Run `npm run check` from the repository root. Run `npm run test:package` for exports or packaging changes and `npm run test:native`, with `NATIVE_HOST=kilo` or `opencode`, for host integration.
- Edit the wiki in `docs/wiki/`, which is published from there. Write for knowledgeable OpenCode and Kilo users, without host or install basics.
- Update [docs/state-machines.md](docs/state-machines.md) in the same PR as any change to a state, trigger or exit it describes, with a test for each transition and failure path the change adds or alters.
