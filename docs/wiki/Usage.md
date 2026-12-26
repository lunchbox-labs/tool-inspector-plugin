# Usage

Tool Inspector lists the tools the host has for its agents, from the TUI. It requires Node 22.18+. The OpenCode package requires OpenCode 2.6.0 or newer in 2.6.x, and the Kilo package Kilo CLI 7.9.x, starting at 7.9.0. For OpenCode 2.4.3 or newer in 2.4.x, or Kilo CLI 7.8.27 or newer in 7.8.x, use 1.0.x. Browsing works the same in both; which tools are listed and how agent access is worked out differ, as the host sections on this page describe.

Versions 1.0 and later of the OpenCode package require OpenCode 2; 0.3.x is the last release for OpenCode 1.

## Install

OpenCode: add the package to `plugins` in `opencode.jsonc`.

```jsonc
{ "plugins": ["@lunchbox-labs/opencode-tool-inspector"] }
```

The one entry loads both parts of the package: a server part, which reads OpenCode's tool registry, and a TUI part with the browser. OpenCode lists its tools to server plugins only, so the package doesn't work from `cli.json`, which loads TUI parts alone. When upgrading from 0.3, remove the entry OpenCode 2 migrated from `tui.json` into `cli.json` and add the package to `plugins` in `opencode.jsonc`.

If `/tools` is missing, check `/plugins` for the package, then run `opencode service restart`. If `/tools` says the server part didn't answer and the package is in `cli.json`, move it to `plugins`; otherwise run `/tools` again, since OpenCode answers the same way while it reloads a project, and check `/plugins` if it keeps happening. If it says the server part failed without giving a reason, search OpenCode's log for `rpc=tool-inspector`.

Kilo: add the package to `plugin` in `tui.jsonc`.

```jsonc
{ "plugin": ["@lunchbox-labs/kilo-tool-inspector"] }
```

Tool Inspector reads no environment variables or settings of its own. The host's own settings, such as its permission rules, decide what it shows.

## Browse tools

Run `/tools`, or **Browse tools** from the command palette, to list the tools. Type to filter the list, and press Enter to see a tool's input schema, the agents that can use it and its full description. Up, Down, Page Up, Page Down, Home and End scroll a long detail, and Escape returns to the list. While the tools load, Enter or Escape cancels.

### In OpenCode

The list has every tool registered for the current project: built-in tools, plugin tools and MCP servers' tools. It isn't narrowed to one model or agent, so it can include tools a given request doesn't get:

- OpenCode offers GPT-5 and later GPT models `patch`, and every other model `edit` and `write`.
- `websearch` is offered only when a web search provider is set up.
- An agent doesn't get a tool its permission rules deny for every input; see [Agent access](#agent-access).

The first two say so under the tool's name in its detail. A tool's detail also says when agents with Code Mode call it through `execute` instead of directly, which is how plugin and MCP tools run unless they opt out. It names the agents that get the tool directly instead: those whose rules deny `execute` outright and don't deny the tool itself. A tool that gives Code Mode its own input or description shows those in their own sections. `execute` itself isn't a registered tool, so it isn't listed.

MCP servers' tools come after the other tools, under a heading for each server, and a tool's detail names its server. The rest are under **Other tools**. OpenCode registers a connected server's tools. While a server is starting, reconnecting or failed, or needs authentication, it keeps the tools it last listed for the server, if any; a disabled server has none. When a configured server isn't connected and has no tools listed, a toast names it and says why: it's still connecting, failed to connect, needs authentication or is disabled. For a failed server the toast shows the first line of OpenCode's error, and `/mcps` shows the rest. Run `/tools` again once a server has connected; a server that has only just connected can take a moment to have its tools listed.

Tool Inspector finds a tool's server by the namespace OpenCode registers the tool under, which is the server's name with every character other than letters, digits, `_` and `-` replaced by `_`. Two servers whose names give the same namespace, such as `acme.docs` and `acme_docs`, can't be told apart unless one is disabled: their tools are under **Other tools**, and while any are listed, the toast names neither server. An MCP server whose name gives a plugin's namespace, such as `opencode` or `automation`, gets that plugin's tools under its heading, and the toast doesn't name it, unless it's disabled.

Typing in the list filters by tool name and heading, so a server's name finds its tools, but not by description.

The tools are read from the OpenCode server the TUI is connected to, so with a remote server they are that server's tools. If OpenCode unloads the project while the browser is open, as it does on a reload and after the project has been idle, the browser closes and a toast says to run `/tools` again.

### In Kilo

The list has the tools Kilo offers one model: the one the current session's latest message used, otherwise your configured `model`, otherwise the first connected provider's default. The dialog's title names the model and where it came from. If you switch models before your next prompt, the tools offered may differ.

The list includes built-in and plugin tools. MCP server tools aren't listed, because Kilo only adds them when it runs a prompt; a toast says so when an MCP server is connected. If Kilo can't resolve tools for a model, the list shows tool names only.

## Input schema

The input shows each field's type, whether it's required, its allowed values, default and limits, with nested objects shown under their parent and each option of a union listed with its own fields. A field that must not be sent, such as one that another field in the same option rules out, reads `never`. A definition the schema shares between fields, or one that contains itself, is listed once, and later uses say where its fields are. A reference to a definition the schema doesn't contain shows as unresolved, and one that takes more than 64 references in a row to reach a schema shows as a reference chain too long. Long enums, tuples and unions name their first few values and count the rest, and a schema too large to show in full is cut short with a note.

In OpenCode, a tool can declare its input as JSON Schema, an Effect schema or a Standard Schema such as Zod's. The server part converts it to JSON Schema in the steps OpenCode takes before it offers the tool to a model: a Standard Schema converts itself, an Effect schema goes through OpenCode's own `effect` and the same simplification, and anything else is taken as JSON Schema. One case can differ from what the model sees: a Zod schema that can't convert itself, such as one from `zod/mini`, needs Zod's converter, which OpenCode has and doesn't give plugins. Unless a Zod is installed where the plugin can load it, that tool is still listed and its detail says Tool Inspector couldn't read the input, in place of the fields.

## Agent access

The tool list isn't filtered by agent. Instead, a tool's detail lists each agent with **Allow**, **Ask** or **Deny**, following the agent's permission rules and the rules of the current session. **Deny** also covers tools the host doesn't offer that agent. Unreadable permissions show **Unknown**.

A tool the host checks under another permission than its own name says so above its agents, as in `Checked as the edit permission.`

Neither host checks calls itself. It withholds a tool that an agent's rules deny for every input, and otherwise a call is checked only if the tool's own code asks. What a detail shows depends on what the tool asks about:

- **Its input,** as most built-in tools do. Input patterns with different access are indented under the agent as `pattern: Allow`, `pattern: Ask` or `pattern: Deny`, for example `*.env: Ask` or `git log*: Allow`. Patterns match the call's input, such as a command or path; a later line wins when patterns overlap.
- **Every call alike,** such as OpenCode's MCP tools. They are checked as `*`, so rules for particular inputs don't apply and aren't listed.
- **Nothing about itself.** The tool shows **Allow** for every agent it isn't withheld from, even where a rule says to ask. If its calls are checked under other permissions, a note names them.
- **Unknown,** for tools Tool Inspector doesn't know, such as a plugin's. The detail shows what the rules say, with a note that they apply only if the tool asks. If it doesn't, it runs without asking unless a rule denies it for every input.

Agent modes aren't shown; primary agents are listed first. The host's own hidden agents, such as `compaction` and `title`, are left out. If the host's agents can't be read, details open without the agents section and a toast says why.

### In OpenCode

Agents are listed by ID. Each agent's rules are the ones OpenCode reports for it, which already include its defaults and your configured `permissions`, followed by the current session's own rules; the last matching rule wins, and a call no rule matches asks. A subagent's session starts with its parent's rules, so an agent has the same access whether it runs as a primary agent or as a subagent. If the TUI can't get the current session's rules, every agent shows **Unknown**.

`write` and `patch` are checked as `edit`. MCP servers' tools, `question` and `todowrite` are checked as `*`, whatever their input. An MCP tool that isn't matched to its server reads as unknown.

OpenCode never asks about the tools that manage sessions, list or create worktrees, list models, or list, pause, resume or delete automations. `automation_create` and `automation_update` are checked by what they schedule, and `cd` and `opencode_session_move` only for a directory outside the project and its worktrees.

Every agents section has a note that it shows configured rules only: an approval you saved with **Always allow** can already allow a call shown as **Ask**, and a policy or plugin can still deny or change a call. `read`, `edit`, `write`, `patch`, `shell`, `glob` and `grep` add that a path outside the project is checked as `external_directory` first. `generate_image` and `generate_video` add which other permissions the files and URLs they're given are checked under.

### In Kilo

The rules are each agent's merged `permission` rules and those of the current top-level session. Kilo checks `write` and `apply_patch` as `edit`, its MCP resource tools and `send_file` as `read`, `background_process` as `bash`, `generate_image` as `write` and `kilo_local_recall` as `recall`. The last four are still withheld by a rule that denies their own name for every input. `todowrite`, `lsp` and the shared board's tools are checked as `*`. Kilo never asks about `question`, `suggest`, `plan_exit`, or the tools that schedule wakeups and cron tasks, link a pull request, notify you or list models. Agents with mode `subagent` show the access they get when the current top-level session starts them, with the rules Kilo gives a subagent's session: it keeps only the session's denies and `external_directory` rules, denies `question`, `suggest` and any `experimental.primary_tools`, denies `todowrite` unless the agent's own rules name it, and denies `task` unless the agent's own rules name it and `subagent_depth` is 2 or more. With `subagent_depth` set to 0, Kilo starts no subagents, so they show **Deny** for every tool. Kilo also passes the starting agent's denies for edits, MCP tools and some other tools on to the subagent; they depend on which agent starts it, so they aren't shown. Agents with mode `all` show their primary access; Kilo restricts them in the same way when they run as subagents, which isn't listed.

Every tool's agents section has a note that Kilo can still ask or deny at call time, and that saved approvals, hard limits, skill commands and sandbox escalation aren't resolved here. `read`, `edit`, `write`, `apply_patch` and `send_file` add a note that Kilo checks protected config paths, such as sensitive `.env` files, separately, and `agent_manager` adds a note that its prompt, stop, move and answer actions need exact action rules. Headless subagent restrictions aren't shown either.

Tool Inspector doesn't read organization permission policies. When you work in a Kilo organization that sets one, Kilo checks each call against it as well as the rules shown here. The policy can deny a call or make Kilo ask even where an agent's rules allow it, including calls to tools that otherwise run without a permission check. If the organization turns off auto-approval, Kilo ignores allow rules from the `permission` setting in your global config, approvals you saved and auto-approve set on the session, and it asks for answers that can't be saved. While Kilo can't read, validate or support the organization's current policy, it refuses tool calls. A policy only tightens access, and it can stop you turning on auto-approve, which would otherwise show here as **Allow**.

The permission rules of a managed (MDM) Kilo configuration on your device are already part of the merged rules shown here. Under an organization policy, Kilo also enforces them on their own, so no other setting can loosen them.
