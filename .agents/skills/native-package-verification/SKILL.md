---
name: native-package-verification
description: Use when verifying changes to server or TUI behavior, host integration, package exports, or distributed files.
---

Read the root package.json, the affected packages' package.json and tests/package.integration.ts, and the affected tests before selecting checks. Use the committed lockfile and supported Node version; install with npm ci from the repository root when needed. Do not change dependencies, versions, or security exceptions to make checks pass.

Run npm run check for static and unit checks across packages/core, packages/opencode and packages/kilo. Run npm run test:package for exports or distribution changes; it packs each host package, with core bundled in, and installs it on its own outside the workspace, so inspect the packed file lists and exercise the packed packages rather than relying on source imports. Keep root .agents, .codex, .claude, .opencode and CLAUDE.md contributor files out of the packages, keep the Kilo package TUI-only with no root or ./server export, and keep the OpenCode package's root and ./server exports on its server part beside ./tui and ./rpc.

For TUI or host integration changes, check each host the change can reach. Run npm run test:native with NATIVE_HOST=kilo and KILO_TEST_VERSION set to floor or latest-compatible for the isolated Kilo CLI check, which runs on Linux and Windows x64. OpenCode has no automated native check: add the built package to plugins in opencode.jsonc for a real OpenCode within the range in packages/opencode/tests/opencode.json, using an isolated project and configuration, check that /plugins lists it (run opencode service restart if /tools is missing), and check /tools in the TUI: the list, a tool's detail and its paging keys, Escape back to the list, and the toast when the package is loaded from cli.json instead. Do not invoke paid model/API calls, and do not call tools that change files or external state while verifying. Report unavailable hosts or blocked checks rather than replacing native evidence with a mock.

Report commands, exit results, host and version, observed TUI or package evidence, and any skipped or unavailable checks. Distinguish source inference, unit/packed tests and native runtime observations. Keep detailed task evidence on the linked issue, not in committed plan documents.
