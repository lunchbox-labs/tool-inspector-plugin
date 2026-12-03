# State machines

This document describes the state Tool Inspector keeps across commands, dialogs and host events. Update it in the same PR as any change to these states, their triggers or their exits, following the [state machine conventions](https://github.com/lunchbox-labs/.github/blob/main/agent-guidance/state-machines.md), and cover each transition you add or change in the packages' `tests/` folders. Known bugs belong in issues, not here.

This state lives in the host packages. The private core, `packages/core/src/`, which each host package bundles at build time, keeps only the shared state at the end:

- [OpenCode 2 plugin API](#opencode-2-plugin-api), in the OpenCode package, `packages/opencode/src/`. It has a server part and a TUI part, which OpenCode loads into its server and its TUI. Each keeps its own state and they share none: the TUI part asks the server part for the tool list over an RPC.
- [OpenCode 1 plugin API](#opencode-1-plugin-api), in the Kilo package, `packages/kilo/src/`. It is one TUI plugin.
- [Shared state](#shared-state), in core and used by both: how a tool's input schema is rendered.

Each host package's `Host` profile changes wording and data, not states: the host's name in messages and notices, the labels for allowed, asks-first and denied access and the notes shown above a tool's agents. The OpenCode package's notes under a tool's name, its own agents and what to do when the server part doesn't answer change wording and data the same way.

The plugin keeps no persisted state, no intervals and no retries. Its only deferred work is the microtask that returns from a tool to the list and, in the Kilo package, the detail view's focus timeout.

## OpenCode 2 plugin API

### Server part registration

The server part in `packages/opencode/src/server.ts` registers the `tool-inspector` RPC when OpenCode sets the server part up, and disposes the registration when OpenCode unloads the plugin. It keeps nothing else between calls. If OpenCode refuses the registration, setup rejects and OpenCode reports the plugin as failed. It then doesn't load the entry's TUI part either, so there is no `/tools`; only a TUI part loaded from `cli.json` as well would run, and it finds no RPC.

```mermaid
stateDiagram-v2
    [*] --> Registering: setup
    Registering --> Registered: RPC registered
    Registering --> [*]: registration refused, setup fails
    Registered --> Registered: tools call answered
    Registered --> [*]: plugin unloaded, registration disposed
```

### Tool list call

Each `tools` call reads OpenCode's tool registry again and converts every tool's input with `inputJsonSchema` in `packages/opencode/src/input-schema.ts`. A registry that can't be read fails the call with the contract's declared error, `failed`, which carries the reason to the caller; the host replaces the reason of any other failure with "RPC call failed". One tool's input never fails the call: it is listed with the reason in `inputError` instead of `input`. A tool's `permission` option counts only when it is a non-empty string; otherwise the tool is checked under its own id.

The cases follow the order of the host's own conversion (`packages/core/src/tool/runtime.ts` in OpenCode's source):

- No input is an empty schema, and a boolean passes through.
- A Standard Schema converts itself through `~standard.jsonSchema.input`. Without that, a Zod schema uses its own `toJSONSchema`, and otherwise Zod's converter from `zod/v4/core`. The host has that converter and doesn't supply it to plugins, so the import succeeds only where a Zod is installed beside the package; when it fails, the tool's error says this plugin can't read the schema. Any other vendor's schema is an error naming the vendor.
- A plain object is taken as JSON Schema, keeping only what is JSON. Any other object is checked with the host's own `effect`: an Effect schema is converted and simplified in the host's steps (a struct without fields becomes an empty object, `allOf` members that overwrite nothing are merged, and references to named schemas are inlined, with the definitions dropped unless one contains itself), and anything else is taken as JSON Schema.
- `effect` and Zod's converter are each loaded at most once per call, by the first tool that needs them. If a load fails, every such tool in that call reports it, and the next call tries again.
- A conversion that throws, or a result that isn't JSON, is that tool's error.
- A tool whose `codemode` option gives Code Mode its own `input` has it converted the same way, into `codeModeInput` or `codeModeInputError`, and a `description` string there is listed as `codeModeDescription`.

```mermaid
stateDiagram-v2
    [*] --> ReadingRegistry: tools called
    ReadingRegistry --> Failed: registry can't be read, declared error with the reason
    ReadingRegistry --> Converting: registry read
    Converting --> Converting: next tool, input converted or its error recorded
    Converting --> Converting: first schema that needs effect or Zod's converter, module loaded or its failure kept for this call
    Converting --> Answered: every tool listed
    Failed --> [*]
    Answered --> [*]
```

### Browser dialog controller

`registerToolBrowser` in `packages/opencode/src/tui.ts` keeps `revision`, `showing`, `activeRead` and `disposed`, changed by `close`, `invalidate`, `display`, `open`, `views.list`, `views.detail`, the `location.shutdown` watcher and the plugin's cleanup. Every displayed dialog gets a revision, and stale close notices and late reads compare against it and do nothing. Each step takes a `sameView` check from `viewContext`, which holds while the directory, route and session are unchanged and the plugin is active.

OpenCode's dialogs differ from the OpenCode 1 API's in ways the controller follows: the list and the loading alert are promises that settle after the host has removed them, a shown dialog replaces every other and calls their close notices first, and Escape calls the top dialog's close notice before removing it.

- `/tools` or the palette's "Browse tools" opens a "Loading tools" alert and starts a catalog read, from any state. Running it during a read aborts the previous read. If the host refuses to show the alert, the read is aborted, the browser is closed and a toast gives the host's error.
- A read that resolves for the current revision and view shows the tool list, after a toast if agents couldn't be read. A failed read or an empty catalog closes with a toast. A read for a changed view closes without one.
- Escape or Enter on the alert, or another dialog replacing it, settles the alert, which aborts the read. Its late result is dropped and a late failure stays silent.
- Choosing a tool settles the list, which the host has already removed, so no dialog is shown while the tool opens. The tool's detail shows once the detail view is ready, for the same revision and view. If the view changed while it waited, the location shut down, the plugin was deactivated or another dialog opened, nothing is shown. If the detail can't be prepared or the host refuses to show it, a toast names the tool and the list comes back on it. If the detail crashes while the host renders it, the host reports the crash and clears the dialog, which returns to the list like any other close. Choosing after the view changed closes with a toast to run `/tools` again.
- Closing the detail, including another dialog replacing it, queues a microtask that shows the list again on the same tool when the revision is unchanged, the host isn't in its `modal` input mode (no dialog is open) and the view is the same; otherwise the browser stays closed. A host that doesn't report its input mode counts as having no dialog open.
- `location.shutdown` for this directory, which the host sends when it reloads the project and when it unloads it for being idle, closes any plugin dialog and stops a tool that was about to open, with a toast to run `/tools` again in both cases. Deactivating the plugin does the same without a toast. Neither touches another plugin's dialog.

```mermaid
stateDiagram-v2
    [*] --> Idle
    Idle --> Loading: /tools or palette
    Loading --> Loading: /tools again, previous read aborted
    Loading --> List: read ok, same view, tools found, agents notice toasted
    Loading --> Idle: read failed, unreadable or no tools, toast
    Loading --> Idle: view changed during the read
    Loading --> Idle: alert confirmed, closed or replaced, read aborted
    Loading --> Idle: location shut down, toast, or plugin deactivated
    Loading --> Idle: host refused the loading alert, read aborted, toast
    List --> Loading: /tools
    Detail --> Loading: /tools
    List --> Opening: tool chosen, same view, host removed the list
    List --> Idle: tool chosen after the view changed, toast
    List --> Idle: closed, replaced, location shut down with a toast, or plugin deactivated
    Opening --> Detail: detail view ready, revision and view unchanged
    Opening --> List: detail couldn't be prepared or host refused to show it, toast
    Opening --> Idle: view changed or another dialog opened while waiting
    Opening --> Idle: location shut down while waiting, toast
    Opening --> Idle: plugin deactivated while waiting
    Opening --> Loading: /tools while waiting
    Detail --> Returning: Escape, Enter on a plain-text detail, replaced by another dialog, or cleared after a render crash
    Detail --> Idle: location shut down, toast, or plugin deactivated
    Returning --> List: same revision, no dialog open, same view
    Returning --> Idle: another dialog open or view changed
```

### Catalog read

Each `/tools` read in `packages/opencode/src/tui.ts` calls the server part's `tools` method for the current location's directory, or the host's default location when the TUI has none, while `readAgents` asks for the same directory's agents in parallel. Both name the location by directory alone, which is what the host's server resolves it by.

- If the host answers `rpc.unavailable` or `rpc.method_not_found`, the read fails with a message that the server part didn't answer and the profile's hint, which is short enough for a toast. The host answers that way when no plugin serves the RPC and also while it closes or reloads the location, so the hint covers both.
- If the call fails with the server part's declared error, the read fails with its reason. If the host answers `rpc.internal`, it has written the reason to its own log, in an entry with `rpc=tool-inspector`, and withheld it from the caller, and the read fails with a message that says to search the log for that. If it answers `rpc.invalid_output`, it has logged nothing and its message is the reason, which the read fails with.
- Any other failure, or an answer that isn't a tool list, fails the read with its reason.
- Tools are listed by name. One whose input the server part couldn't convert shows that reason in place of its fields. A tool's detail starts with the OpenCode package's notes for that tool (`toolNotes` in `src/host.ts`) and, for a tool that runs in Code Mode, a note naming the agents that get it as a direct tool: those whose rules deny `execute` outright and don't withhold the tool itself. When there are none it says so, and when the agents' rules are unknown it says that agents denied `execute` get it directly. Code Mode's own input and description, where a tool has them, are further sections.
- `readAgents` in `packages/opencode/src/tui.ts` and `resolveToolAgentAccess` in `packages/opencode/src/access.ts` add each tool's agent access, applying the current session's own rules after each agent's. Outside a session there are no session rules. A session the TUI's store doesn't hold is fetched once with the host's session sync. One that still isn't there, or whose read or sync throws, isn't a session without rules: its rules are unknown, which makes every agent's access unknown. If the agents can't be read, the detail leaves out its Agents section and a notice says why.

```mermaid
stateDiagram-v2
    [*] --> Reading: tools and agents requested
    Reading --> Failed: server part didn't answer, with the hint
    Reading --> Failed: server part failed, with its reason or, for a failure the host logged instead, pointing at its log
    Reading --> Failed: tools request failed otherwise or isn't a tool list
    Reading --> JoinAgents: tool list read
    JoinAgents --> WithAgents: agents read, session rules applied or unknown
    JoinAgents --> WithoutAgents: agents failed, notice
    Failed --> [*]
    WithAgents --> [*]
    WithoutAgents --> [*]
```

### Detail view

`detailView` in `packages/opencode/src/tui.ts` memoizes the promise from `createDetailView` in `packages/opencode/src/detail-view.ts`, started by the first `/tools`. If importing `@opentui/core` fails, one warning toast says details show as plain text, in the host's own alert. Both the scrollable view and the plain-text fallback last until the plugin is deactivated.

```mermaid
stateDiagram-v2
    [*] --> Unloaded
    Unloaded --> Loading: first /tools
    Loading --> Ready: import ok
    Loading --> PlainText: import failed, one toast
    Ready --> [*]: plugin deactivated
    PlainText --> [*]: plugin deactivated
```

### Detail view instance

Each detail is prepared before the host renders it: the view from `createDetailView` copies the five colours it uses out of the dialog's theme surface, as plain values, and returns the render callback. The surface's colour groups are reactive getters, and the host runs a dialog's render again whenever something reactive it read changes, so the render reads only the copied values, and an open detail keeps the colours it opened with. The render builds a scroll view while the host renders the dialog, registers its scroll keys in a keymap layer for the host's `modal` input mode, and refits on layout and on resize. Nothing is focused and there is no timer: an open dialog puts the host in `modal` mode, where the layer's keys apply. The host removes the layer with the dialog that rendered it, and the layer is also disabled once its view is destroyed. Destroying the view removes its resize listener, and a late layout or resize leaves it alone.

```mermaid
stateDiagram-v2
    [*] --> Prepared: theme colours copied
    Prepared --> Shown: rendered in the dialog, keys and resize listener registered
    Prepared --> [*]: never shown
    Shown --> Shown: scroll keys, layout, resize
    Shown --> Destroyed: dialog removed, listener removed, keys off
    Destroyed --> [*]
```

### Registration

- The TUI part registers a keymap layer with the `/tools` command in the host's `global` mode, which lasts until the plugin is deactivated, and a `location.shutdown` subscription. Its cleanup marks the plugin deactivated, removes the subscription, and closes the browser or stops a tool that was about to open.
- The server part's only registration is its RPC; see [Server part registration](#server-part-registration).

## OpenCode 1 plugin API

### Browser dialog controller

`registerToolBrowser` in `packages/kilo/src/tui.ts` keeps `revision`, `showing` and `activeRead`, changed by `close`, `display`, `open`, `views.list`, `views.detail` and the `server.instance.disposed` watcher. Every displayed dialog gets a revision, and stale host close callbacks and late reads compare against it and do nothing. Each step takes a `sameView` check from `viewContext`, which holds while the directory, route and session are unchanged and the plugin lifecycle is not aborted.

- `/tools` or the palette's "Browse tools" opens a "Loading tools" alert and starts a catalog read, from any state. Running it during a read aborts the previous read.
- A read that resolves for the current revision and view shows the tool list, with one toast for any notices first. A failed read or an empty catalog closes with a toast. A read for a changed view closes without one.
- Escape, ctrl+c, Enter on the alert, a backdrop click or a host dialog replacing the alert calls its close callback, which aborts the read, and its late result is dropped. Plugin dispose also aborts the read, and the alert closes without a toast.
- Choosing a tool waits for the detail viewer and shows the detail for the same revision and view; if the view changed while it waited, nothing happens and the list stays. If building or showing the detail throws, a toast names the tool and the list stays. Choosing after the view changed closes with a toast to run `/tools` again.
- Closing the detail, including a host dialog replacing it, queues a microtask that reopens the list on the same tool when the revision is unchanged, no host dialog is open and the view is the same; otherwise the browser stays closed.
- `server.instance.disposed` for this directory closes any plugin dialog.

```mermaid
stateDiagram-v2
    [*] --> Idle
    Idle --> Loading: /tools or palette
    Loading --> Loading: /tools again, previous read aborted
    Loading --> List: read ok, same view, tools found, notices toasted
    Loading --> Idle: read failed or no tools, toast
    Loading --> Idle: view changed during the read
    Loading --> Idle: alert closed or replaced, read aborted
    Loading --> Idle: instance or plugin disposed
    List --> Loading: /tools
    Detail --> Loading: /tools
    List --> DetailPending: tool chosen, same view
    List --> Idle: tool chosen after the view changed, toast
    List --> Idle: closed, replaced or instance disposed
    DetailPending --> Detail: viewer ready, revision unchanged
    DetailPending --> List: detail failed, toast
    DetailPending --> List: view changed while waiting
    DetailPending --> Idle: list closed meanwhile
    Detail --> Returning: Escape, ctrl+c, backdrop or replaced by a host dialog
    Detail --> Idle: instance disposed
    Returning --> List: same revision, no dialog open, same view
    Returning --> Idle: host dialog open or view changed
```

### Detail viewer

`detailViewer` in `packages/kilo/src/tui.ts` memoizes the promise from `createDetailViewer` in `packages/kilo/src/detail-viewer.ts`, started by the first `/tools`. If importing `@opentui/core` fails, one warning toast says details show as plain text. Both the scrollable viewer and the plain-text fallback last for the plugin's lifetime.

```mermaid
stateDiagram-v2
    [*] --> Unloaded
    Unloaded --> Loading: first /tools
    Loading --> Ready: import ok
    Loading --> PlainText: import failed, one toast
    Ready --> [*]: plugin disposed
    PlainText --> [*]: plugin disposed
```

### Catalog read

Each `/tools` read in `packages/kilo/src/tui.ts` collects `modelFailure`, `listFailure` and `agentsFailure` while `agentsRead` runs in parallel.

- `chooseModel` takes the model of the session's latest user message, then the configured `model` when its provider is connected or no provider is listed, then the default of the first connected provider that has one, then none. A failed providers request is kept as `modelFailure`.
- The tool list comes from `tool.list` for that model. If it fails, returns the wrong shape or there is no model, it falls back to `tool.ids` with names only and a notice. If `tool.ids` errors or returns the wrong shape too, the read fails.
- `readAgents` and `accessByTool` add each tool's agent access. If they fail, the detail leaves out its Agents section and a notice says why.

Every degraded outcome carries a notice, which the controller toasts.

```mermaid
stateDiagram-v2
    [*] --> ResolveModel
    ResolveModel --> ToolList: session, configured or provider default model
    ResolveModel --> IdsFallback: no model found or providers request failed
    ToolList --> Full: tool.list ok
    ToolList --> IdsFallback: tool.list error or wrong shape
    IdsFallback --> NamesOnly: tool.ids ok, notice
    IdsFallback --> Failed: tool.ids error or wrong shape
    Full --> JoinAgents
    NamesOnly --> JoinAgents
    JoinAgents --> WithAgents: agents read
    JoinAgents --> WithoutAgents: agents failed, notice
    Failed --> [*]
    WithAgents --> [*]
    WithoutAgents --> [*]
```

### Detail view instance

Each render from `createDetailViewer` creates a scroll view, waits 1 ms to focus it and activate its paging keymap layer, and refits on resize. When the host removes the dialog, or the plugin aborts, it is destroyed and clears its focus timer, resize listener, keymap layer and abort listener.

```mermaid
stateDiagram-v2
    [*] --> Created: render
    Created --> Focused: 1 ms timer, not destroyed or aborted
    Created --> Destroyed: removed before the timer
    Focused --> Focused: paging keys, resize
    Focused --> Destroyed: dialog removed or plugin aborted
    Destroyed --> [*]
```

### Registration

The plugin registers its keymap layer and a `server.instance.disposed` subscription, and removes both on `api.lifecycle.onDispose`. Dispose aborts a pending read, which closes the loading alert. It does not close a list or detail: the detail view destroys itself on abort, and a list left open answers Enter with the toast to run `/tools` again.

## Shared state

### Schema rendering

`schemaLines` in `packages/core/src/schema-text.ts` renders a tool's input schema each time its detail opens, synchronously, keeping a `Rendering` for that call: the lines written, the remaining character and reference-lookup budgets, how often a depth limit cut a listing short, the `allOf` merges that left members out, where each shared definition's fields were listed, and the first field that refers to each definition.

- A missing or non-object schema says the host reported no input schema.
- Fields are written one line at a time. A line over 400 characters ends in "…", and enum, union, `type` and tuple element lists name their first few values and count the rest. Tuples read their elements from `prefixItems`, or an `items` list, and any further elements from `items` or `additionalItems`. Listings go 9 levels deep (depths 0 to 8) and write a "…" line below that, and array items, unions and `allOf` members are followed at most 64 levels, with "…" where `allOf` members were left out.
- Writing a 401st line, or going over 100,000 characters or 50,000 reference lookups, throws `SchemaTooLarge`. If lines were written they end with "… Schema too large to show in full."; otherwise the raw schema shows, cut to 400 lines with a count of the rest. Any other error, such as a stack overflow, also shows the raw schema.
- A root union lists each option's fields, under the same limits as any listing. A root with no fields to list shows `Input is <type>`, "Takes no input." or, for combinators that can't be listed, the raw schema.

```mermaid
stateDiagram-v2
    [*] --> NoSchema: schema missing or not an object
    [*] --> Listing: detail opened
    Listing --> Listed: fields or a root union's options written within the limits
    Listing --> Summary: no fields, only a type or no input
    Listing --> CutShort: line, character or lookup limit after lines were written
    Listing --> RawSchema: limit before any line, unlistable combinators or another error
    NoSchema --> [*]
    Listed --> [*]
    Summary --> [*]
    CutShort --> [*]
    RawSchema --> [*]
```

#### References

Each `$ref` resolves to one of four outcomes. A reference that misses under `#/$defs/` or `#/definitions/` is retried under the other, since hosts with the OpenCode 1 plugin API, such as Kilo 7.8, rename zod's `$defs` without rewriting references, and references are keyed by the spelling that resolved. A definition that is only a reference to another is followed.

- **Resolved:** the target, with the reference's own keys over it, is rendered and the reference joins the set being expanded.
- **Recursive:** the target is already being expanded. Its type is the definition's name, or for a generated name such as zod's `__schema0`, its own type, else "same type as <field>" for the first field that refers to it, else "recursive value". A field that refers back says "Same fields as <path>." where that definition is being listed.
- **Unresolved:** the reference isn't local or names nothing under either spelling. A node with no other type shows "unresolved reference <name>".
- **Chain too long:** more than 64 references in a row. A node with no other type shows "reference chain too long".

```mermaid
stateDiagram-v2
    [*] --> Following: node has a $ref
    Following --> Following: target is only a reference to another
    Following --> Resolved: target found, not being expanded
    Following --> Recursive: target already being expanded
    Following --> Unresolved: not local, or missing under $defs and definitions
    Following --> ChainTooLong: more than 64 references in a row
    Resolved --> [*]
    Recursive --> [*]
    Unresolved --> [*]
    ChainTooLong --> [*]
```

#### Shared definitions

Within one rendering, each shared definition is listed once. A use that lists fields records its path and depth before writing them, so references back into it from inside can name it, then records whether a depth limit cut it; if it wrote nothing, the earlier record is restored. A later use says "Same fields as <path>." unless the recorded listing was cut and the use is shallower, in which case it lists the fields again and replaces the record. A use with its own shape beside the `$ref`, such as extra properties, always lists in full.

```mermaid
stateDiagram-v2
    [*] --> Unlisted
    Unlisted --> Listing: first use with fields
    Listing --> Unlisted: listing wrote nothing
    Listing --> Complete: listed within the depth limits
    Listing --> Cut: listing cut by a depth limit
    Listing --> Listing: reference back from inside, "Same fields as" its path
    Complete --> Complete: later use refers to it
    Cut --> Cut: use at the same depth or deeper refers to it
    Cut --> Listing: shallower use lists it again
```

### Minor state

- `compiledWildcards` in `packages/core/src/access.ts` memoizes one regular expression per permission pattern for the process.
- `literalTexts` in `packages/core/src/schema-text.ts` is a WeakMap that caches a const or default's shortened text by object identity, across renderings. It is never invalidated, so a schema object the host changes in place keeps its old literal text until it is replaced.
- The host owns the list's filter and cursor. Returning from a detail restores the cursor on the tool, but not the typed filter.
