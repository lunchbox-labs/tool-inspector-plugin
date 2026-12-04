---
name: native-package-verification
description: Use when verifying changes to server or TUI behavior, host integration, package exports, or distributed files.
---

Pick the checks the change can reach, and don't change dependencies, versions or security exceptions to make them pass.

- Every change: `npm run check`.
- Package exports, packed files or build output: `npm run test:package`, which installs each packed host package on its own outside the workspace.
- Kilo TUI behaviour: `npm run test:native` with `NATIVE_HOST=kilo`, at `KILO_TEST_VERSION=floor` and `latest-compatible`.
- OpenCode server part, RPC contract or input conversion: `npm run test:native` with `NATIVE_HOST=opencode`, at `OPENCODE_TEST_VERSION=floor` and `latest-compatible`.
- OpenCode TUI part: no automated check runs it in a real OpenCode. Add the built package to `plugins` in `opencode.jsonc` for an OpenCode in the range in `packages/opencode/tests/opencode.json`, with an isolated project and configuration. Check that `/plugins` lists it (run `opencode service restart` if `/tools` is missing), then check `/tools`: the list, a tool's detail and its paging keys, Escape back to the list, and the toast when the package is loaded from `cli.json` instead.

Don't call paid models, or tools that change files or external state, while verifying. Report each command, its result, the host and version and what you observed, keeping source inference, unit or packed tests and native runtime observations apart. Report a host or check you couldn't run rather than substituting a mock, and keep detailed evidence on the linked issue, not in committed files.
