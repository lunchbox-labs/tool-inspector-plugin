# OpenCode Tool Inspector

Browse the tools available to OpenCode agents from the TUI: each tool's description, input schema and the agents that can use it.

Requires Node **22.18+** and OpenCode **2.6.0** or newer in 2.6.x. For OpenCode 2.4.3 or newer in 2.4.x, use 1.0.x; 0.3.x is the last release for OpenCode 1. For Kilo, use [`@lunchbox-labs/kilo-tool-inspector`](https://www.npmjs.com/package/@lunchbox-labs/kilo-tool-inspector).

## Install

Add the package to `plugins` in `opencode.jsonc`:

```jsonc
{ "plugins": ["@lunchbox-labs/opencode-tool-inspector"] }
```

The entry loads the package's server part, which reads OpenCode's tool registry, and its TUI part. It doesn't work from `cli.json`, which loads only TUI parts. When upgrading from 0.3, remove the entry OpenCode 2 migrated from `tui.json` into `cli.json` and add the package to `plugins` in `opencode.jsonc`. If `/tools` is missing, check `/plugins`, then run `opencode service restart`.

## Browse tools

Run `/tools`, or **Browse tools** from the command palette, to list every tool registered for the project: built-in, plugin and MCP tools, with each MCP server's tools under its name. A toast names the configured MCP servers OpenCode isn't connected to, whose tools aren't listed. Type to filter the list by tool name or MCP server, press Enter to see a tool's input schema, the agents that can use it and its full description, and press Escape to return to the list.

A tool's detail shows each agent's access under its configured permission rules and the current session's. It also says when only some models are offered the tool, and when agents with Code Mode call it through `execute`.

## Documentation

The [wiki](https://github.com/lunchbox-labs/tool-inspector-plugin/wiki) has the full guides:

- [Usage](https://github.com/lunchbox-labs/tool-inspector-plugin/wiki/Usage): which tools are listed, what the list can't tell you and how input schemas are shown.
- [Agent access](https://github.com/lunchbox-labs/tool-inspector-plugin/wiki/Usage#agent-access): how a tool's detail shows each agent's access.
- [Developer](https://github.com/lunchbox-labs/tool-inspector-plugin/wiki/Developer): development, the RPC other plugins can call, compatibility testing and publishing.
