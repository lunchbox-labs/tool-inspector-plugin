# Usage

Tool Inspector lists the tools the host has for its agents, from the TUI. It requires Node 22.18+. The OpenCode package is built for OpenCode 2.4.x, starting at 2.4.0, and the Kilo package for Kilo CLI 7.8.x, starting at 7.8.27. Browsing works the same in both; which tools are listed and how agent access is worked out differ, as the host sections on this page describe.

OpenCode 1 is supported by `@lunchbox-labs/opencode-tool-inspector` 0.3 and earlier, not by 1.0.

## Install

OpenCode: add the package to `plugins` in `opencode.jsonc`, then restart OpenCode so its server loads it.

```jsonc
{ "plugins": ["@lunchbox-labs/opencode-tool-inspector"] }
```

The one entry loads both parts of the package: a server part, which reads OpenCode's tool registry, and a TUI part with the browser. OpenCode lists its tools to server plugins only, so the package doesn't work from `cli.json`, which loads TUI parts alone; `/tools` then says the server part isn't running.

Kilo: add the package to `plugin` in `tui.jsonc`.

```jsonc
{ "plugin": ["@lunchbox-labs/kilo-tool-inspector"] }
```

Tool Inspector reads no environment variables or settings of its own. The host's own settings, such as its permission rules, decide what it shows.

## Browse tools

Run `/tools`, or **Browse tools** from the command palette, to list the tools. Type to filter the list, and press Enter to see a tool's input schema, the agents that can use it and its full description. Up, Down, Page Up, Page Down, Home and End scroll a long detail, and Escape returns to the list.

### In OpenCode

The list has every tool registered for the current project: built-in tools, plugin tools and the tools of connected MCP servers. It isn't narrowed to one model or agent, so it can include tools a given request doesn't get:

- OpenCode offers GPT-5 and later GPT models `patch`, and every other model `edit` and `write`.
- `websearch` is offered only when a web search provider is set up.
- An agent doesn't get a tool its permission rules deny for every input; see [Agent access](#agent-access).

Those tools say so in their detail. A tool's detail also says when agents with Code Mode call it through `execute` instead of directly, which is how plugin and MCP tools run unless they opt out. Agents denied `execute` get such a tool as a direct tool. `execute` itself isn't a registered tool, so it isn't listed.

The tools are read from the OpenCode server the TUI is connected to, so with a remote server they are that server's tools.

### In Kilo

The list has the tools Kilo offers one model: the one the current session's latest message used, otherwise your configured `model`, otherwise the first connected provider's default. The dialog's title names the model and where it came from. If you switch models before your next prompt, the tools offered may differ.

The list includes built-in and plugin tools. MCP server tools aren't listed, because Kilo only adds them when it runs a prompt; a toast says so when an MCP server is connected. If Kilo can't resolve tools for a model, the list shows tool names only.

## Input schema

The input shows each field's type, whether it's required, its allowed values, default and limits, with nested objects shown under their parent and each option of a union listed with its own fields. A definition the schema shares between fields, or one that contains itself, is listed once, and later uses say where its fields are. A reference to a definition the schema doesn't contain shows as unresolved, and one that takes more than 64 references in a row to reach a schema shows as a reference chain too long. Long enums, tuples and unions name their first few values and count the rest, and a schema too large to show in full is cut short with a note.

In OpenCode, a tool can declare its input as JSON Schema, an Effect schema or a Standard Schema such as Zod's. The server part converts it to JSON Schema the way OpenCode does before it offers the tool to a model. If an input can't be converted, the tool is still listed and its detail says why in place of the fields.

## Agent access

The tool list isn't filtered by agent. Instead, a tool's detail lists each agent with **Allow**, **Ask** or **Deny**, following the agent's permission rules and the rules of the current session. **Deny** also covers tools the host doesn't offer that agent. Unreadable permissions show **Unknown**.

Input patterns with different access are indented under the agent as `pattern: Allow`, `pattern: Ask` or `pattern: Deny`, for example `*.env: Ask` or `git log*: Allow`. Patterns match the call's input, such as a command or path; a later line wins when patterns overlap.

Agent modes aren't shown; primary agents are listed first. The host's own hidden agents, such as `compaction` and `title`, are left out. If the host's agents can't be read, details open without the agents section and a toast says why.

### In OpenCode

Agents are listed by ID. Each agent's rules are the ones OpenCode reports for it, which already include its defaults and your configured `permissions`, followed by the current session's own rules; the last matching rule wins, and a call no rule matches asks. A subagent's session starts with its parent's rules, so an agent has the same access whether it runs as a primary agent or as a subagent.

A tool that is checked under another permission says so, for example `write` and `patch`, which are checked as `edit`.

Every agents section starts with a note that it shows configured rules only: an approval you saved with **Always allow** can already allow a call shown as **Ask**, and a plugin can change a call's outcome.

### In Kilo

The rules are each agent's merged `permission` rules and those of the current top-level session. Agents with mode `all` show their primary access; separate subagent access isn't listed. Kilo can restrict tools further when these agents run as subagents: it denies any `experimental.primary_tools`, and denies `todowrite` and `task` unless the agent's own rules name them.

Every tool's agents section starts with a note that Kilo can still ask or deny at call time, and that saved approvals, hard limits, skill commands and sandbox escalation aren't resolved here. Tools checked as `read` or `edit` add a note that Kilo checks protected config paths, such as sensitive `.env` files, separately, and `agent_manager` adds a note that its prompt, stop, move and answer actions need exact action rules. Headless subagent restrictions aren't shown either.
