import type { Plugin } from "@opencode/plugin/tui";
import {
  type BrowsableTool,
  type DetailSection,
  type ToolAgentAccess,
  type ToolDetail,
  descriptionSummary,
  errorText,
  field,
  inputCountLabel,
  plainTextDetail,
  schemaLines,
  textLines,
  toolDetail,
} from "@lunchbox-labs/tool-inspector-core";
import { type ToolPermission, createToolAccessResolver } from "./access.ts";
import { createDetailView } from "./detail-view.ts";
import {
  nativeAgents,
  opencodeHost,
  serverPartHint,
  toolNotes,
} from "./host.ts";
import {
  type McpServer,
  mcpNamespace,
  readMcpServers,
  serverFor,
  serverLabel,
} from "./mcp-servers.ts";
import { listedTools, toolInspectorRpc } from "./rpc.ts";

type Context = Plugin.Context;
type Location = NonNullable<Context["location"]>;
type DetailRenderer = Awaited<ReturnType<typeof createDetailView>>;

const toastTitle = "Tool Inspector";
/**
 * The heading of the tools not matched to an MCP server, while some are: built-in and plugin
 * tools, and MCP tools whose server can't be told apart. The host's select orders
 * a filtered list's groups by their best match and shows no heading for options without one, so
 * without it they would read as the MCP server's above them (upstream
 * `packages/tui/src/ui/dialog-select.tsx`).
 */
const otherToolsCategory = "Other tools";
/** How much of a server's error the toast shows; OpenCode's `/mcps` shows all of it. */
const errorLength = 80;
/** The input mode the host is in while any dialog is open. */
const dialogMode = "modal";
/**
 * What the host answers when nothing serves the tool list: the server part isn't loaded, or the
 * location is closing or reloading (upstream `packages/core/src/rpc.ts`).
 */
const noAnswerErrors = new Set(["rpc.unavailable", "rpc.method_not_found"]);
/** Stands in for session rules that couldn't be read; anything but a rule list reads as unknown. */
const unreadableRules = "unreadable";

interface CatalogTool extends BrowsableTool {
  /** The permission action the host checks for the tool. */
  permission: string;
  /** Whether agents with Code Mode reach the tool through `execute`. */
  codeMode: boolean;
  /** Why the server part couldn't describe the input. */
  inputError: string | undefined;
  /** The input and description Code Mode presents instead, for a tool that declares them. */
  codeModeInput: unknown;
  codeModeInputError: string | undefined;
  codeModeDescription: string | undefined;
  /** The namespace the tool is registered under. */
  namespace: string | undefined;
  /** The MCP server the tool comes from, if any. */
  server: McpServer | undefined;
}

interface Notice {
  variant: "info" | "warning";
  message: string;
}

interface ToolCatalog {
  tools: CatalogTool[];
  /** Works out one tool's access per agent, undefined when the host's agents couldn't be read. */
  access: ((tool: ToolPermission) => ToolAgentAccess) | undefined;
  /** Why tool details leave out agents. */
  agentsNotice: Notice | undefined;
  /** Why MCP servers' tools aren't listed or grouped. */
  serversNotice: Notice | undefined;
  /**
   * The listed agents whose rules deny `execute` for every input, which get Code Mode tools as
   * direct tools. Undefined when the agents or some agent's rules couldn't be read.
   */
  deniedExecute: readonly string[] | undefined;
}

function currentSessionId(context: Context): string | undefined {
  const route = context.ui.router.current();
  return route.type === "session" ? route.sessionID : undefined;
}

function currentLocation(context: Context): Location {
  return context.location ?? context.data.location.default();
}

/**
 * How a request names a location. The server resolves it by directory alone
 * (upstream `packages/server/src/location.ts`), for the RPC and the agent list alike.
 */
function locationRef(location: Location): { directory: string } {
  return { directory: location.directory };
}

async function readTools(
  context: Context,
  location: Location,
  signal: AbortSignal,
): Promise<CatalogTool[]> {
  let output: unknown;
  try {
    output = await context.client
      .rpc(toolInspectorRpc)
      .tools({}, { location: locationRef(location), signal });
  } catch (error) {
    const type = field(error, "type");
    if (typeof type === "string" && noAnswerErrors.has(type)) {
      throw new Error(
        `Tool Inspector's server part didn't answer. ${serverPartHint}`,
        { cause: error },
      );
    }
    if (type === "rpc.internal") {
      // The host sends a generic message and writes the reason to its own log, in an entry
      // with the RPC's id (upstream `packages/core/src/rpc.ts`).
      throw new Error(
        `Tool Inspector's server part failed. Search ${opencodeHost.name}'s log for rpc=${toolInspectorRpc.id} to see why.`,
        { cause: error },
      );
    }
    if (type === "rpc.invalid_output") {
      // The host logs nothing for this one; its message is the reason.
      throw new Error(
        `${opencodeHost.name} didn't accept the tool list from Tool Inspector's server part: ${errorText(error)}`,
        { cause: error },
      );
    }
    // The server part's own failure carries its reason as the message.
    throw error;
  }
  const tools = listedTools(output);
  if (tools === undefined) {
    throw new Error(
      `${opencodeHost.name} did not return a readable tool list.`,
    );
  }
  const byId = new Map<string, CatalogTool>();
  for (const tool of tools) {
    byId.set(tool.id, {
      id: tool.id,
      description: tool.description,
      parameters: tool.input,
      permission: tool.permission,
      codeMode: tool.codeMode,
      inputError: tool.inputError,
      codeModeInput: tool.codeModeInput,
      codeModeInputError: tool.codeModeInputError,
      codeModeDescription: tool.codeModeDescription,
      namespace: tool.namespace,
      server: undefined,
    });
  }
  return [...byId.values()];
}

/** Tools outside MCP servers first, then each server's tools under the server's name. */
function compareTools(left: CatalogTool, right: CatalogTool): number {
  if (left.server?.name !== right.server?.name) {
    if (left.server === undefined) {
      return -1;
    }
    if (right.server === undefined) {
      return 1;
    }
    return left.server.name.localeCompare(right.server.name);
  }
  return left.id.localeCompare(right.id);
}

async function readAgents(
  context: Context,
  location: Location,
  signal: AbortSignal,
): Promise<unknown[]> {
  const response: unknown = await context.client.agent.list(
    { location: locationRef(location) },
    { signal },
  );
  const agents = field(response, "data");
  if (!Array.isArray(agents)) {
    throw new Error("the response wasn't an agent list");
  }
  return agents as unknown[];
}

async function readServers(
  context: Context,
  location: Location,
  signal: AbortSignal,
): Promise<McpServer[]> {
  const response: unknown = await context.client.mcp.list(
    { location: locationRef(location) },
    { signal },
  );
  const servers = readMcpServers(response);
  if (servers === undefined) {
    throw new Error("the response wasn't a server list");
  }
  return servers;
}

/**
 * The current session's own permission rules, which the host applies after each agent's. A
 * session the TUI's store doesn't hold is fetched once. One the host still can't give is not a
 * session without rules, so its rules read as unknown.
 */
async function sessionPermissions(context: Context): Promise<unknown> {
  const sessionId = currentSessionId(context);
  if (sessionId === undefined) {
    return [];
  }
  try {
    let session = context.data.session.get(sessionId);
    if (session === undefined) {
      await context.data.session.sync(sessionId);
      session = context.data.session.get(sessionId);
    }
    return session === undefined
      ? unreadableRules
      : (session.permissions ?? []);
  } catch {
    return unreadableRules;
  }
}

/** The agents whose rules deny `execute` outright, or nothing when the rules can't be read. */
function agentsDeniedExecute(
  resolveAccess: (tool: ToolPermission) => ToolAgentAccess,
): string[] | undefined {
  const execute = resolveAccess({ id: "execute", permission: "execute" });
  const listed = execute.agents.filter(
    (agent) => !(agent.native && agent.hidden),
  );
  if (listed.some((agent) => agent.offeredToModel === undefined)) {
    return undefined;
  }
  return listed
    .filter((agent) => agent.offeredToModel === false)
    .map((agent) => agent.agent);
}

function nameList(names: readonly string[]): string {
  return names.length < 2
    ? names.join("")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;
}

/** The first line of an error, which for a local server's exit can go on with its stderr. */
function briefError(error: string): string {
  const line =
    error
      .split("\n")
      .map((part) => part.trim())
      .find((part) => part !== "") ?? "";
  return line.length > errorLength
    ? `${line.slice(0, errorLength - 1)}…`
    : line;
}

/** Why a server that isn't connected has no tools listed. */
function notConnected(server: McpServer): string {
  const error = briefError(server.error ?? "");
  switch (server.status) {
    case "pending":
      return "still connecting";
    case "disabled":
      return "disabled";
    case "failed":
      return error === "" ? "failed to connect" : `failed to connect: ${error}`;
    case "needs_auth":
      return "needs authentication";
    case "connected":
    case "unknown":
      return "not connected";
  }
}

/**
 * Which servers aren't connected and have no tools listed, and why. A server that isn't connected
 * can still have the tools OpenCode last listed for it, under its namespace, unless it is disabled.
 */
function unlistedServersNotice(
  servers: readonly McpServer[],
  tools: readonly CatalogTool[],
): Notice | undefined {
  const listed = new Set(tools.map((tool) => tool.namespace));
  const unlisted = servers.filter(
    (server) =>
      server.status === "disabled" ||
      (server.status !== "connected" && !listed.has(mcpNamespace(server.name))),
  );
  if (unlisted.length === 0) {
    return undefined;
  }
  const reasons = unlisted
    .map((server) => `${server.name} (${notConnected(server)})`)
    .join(", ");
  const connecting = unlisted
    .filter((server) => server.status === "pending")
    .map((server) => server.name);
  const retry =
    connecting.length === 0
      ? ""
      : ` Run /tools again once ${nameList(connecting)} ${connecting.length === 1 ? "has" : "have"} connected.`;
  const failed = unlisted.some(
    (server) => server.status === "failed" || server.status === "needs_auth",
  );
  return {
    variant: failed ? "warning" : "info",
    message: `${opencodeHost.name} isn't connected to these MCP servers, so their tools aren't listed: ${reasons}.${retry}${failed ? " Run /mcps to see details." : ""}`,
  };
}

/** How agents reach a tool that runs in Code Mode. */
function codeModeNote(
  deniedExecute: readonly string[] | undefined,
  access: ToolAgentAccess | undefined,
): string {
  const how = "Agents with Code Mode call this through execute.";
  if (deniedExecute === undefined || access === undefined) {
    return `${how} Agents denied execute get it as a direct tool.`;
  }
  // An agent the tool itself is withheld from gets it neither way, so it isn't named.
  const withheld = new Set(
    access.agents
      .filter((agent) => agent.offeredToModel === false)
      .map((agent) => agent.agent),
  );
  const direct = deniedExecute.filter((agent) => !withheld.has(agent));
  if (direct.length === 0) {
    return `${how} No agent here gets it as a direct tool.`;
  }
  const one = direct.length === 1;
  return `${how} ${nameList(direct)} ${one ? "is" : "are"} denied execute and ${one ? "gets" : "get"} it as a direct tool.`;
}

/** The input and description Code Mode presents instead of the tool's own, for a tool that declares them. */
function codeModeSections(
  tool: CatalogTool,
  inputNotice: string | undefined,
): DetailSection[] {
  return [
    ...(inputNotice === undefined && tool.codeModeInput === undefined
      ? []
      : [
          {
            heading: "Input in Code Mode",
            lines:
              inputNotice === undefined
                ? schemaLines(tool.codeModeInput, opencodeHost.name)
                : [[{ text: inputNotice, tone: "muted" as const }]],
          },
        ]),
    ...(tool.codeModeDescription === undefined ||
    tool.codeModeDescription.trim() === ""
      ? []
      : [
          {
            heading: "Description in Code Mode",
            lines: textLines(tool.codeModeDescription),
          },
        ]),
  ];
}

async function readCatalog(
  context: Context,
  signal: AbortSignal,
): Promise<ToolCatalog> {
  const location = currentLocation(context);
  let agentsFailure: string | undefined;
  const agentsRead = readAgents(context, location, signal).catch(
    (error: unknown) => {
      agentsFailure = errorText(error);
      return undefined;
    },
  );
  let serversFailure: string | undefined;
  const serversRead = readServers(context, location, signal).catch(
    (error: unknown) => {
      serversFailure = errorText(error);
      return undefined;
    },
  );
  const tools = await readTools(context, location, signal);
  const servers = await serversRead;
  for (const tool of tools) {
    tool.server =
      servers === undefined || tool.namespace === undefined
        ? undefined
        : serverFor(tool.namespace, servers);
  }
  tools.sort(compareTools);
  const agents = await agentsRead;
  let access: ToolCatalog["access"];
  let deniedExecute: string[] | undefined;
  if (agents !== undefined) {
    try {
      const resolveAccess = createToolAccessResolver(agents, {
        sessionPermissions: await sessionPermissions(context),
        nativeAgents,
      });
      deniedExecute = agentsDeniedExecute(resolveAccess);
      access = resolveAccess;
    } catch (error) {
      agentsFailure = errorText(error);
    }
  }
  return {
    tools,
    access,
    deniedExecute,
    agentsNotice:
      access === undefined
        ? {
            variant: "warning",
            message: `Could not read ${opencodeHost.name}'s agents (${agentsFailure ?? "no reason given"}), so tool details don't show which agents can use each tool.`,
          }
        : undefined,
    serversNotice:
      servers === undefined
        ? {
            variant: "warning",
            message: `Could not read ${opencodeHost.name}'s MCP servers (${serversFailure ?? "no reason given"}), so MCP tools aren't matched to their servers and servers that aren't connected aren't named.`,
          }
        : unlistedServersNotice(servers, tools),
  };
}

function registerToolBrowser(context: Context): () => void {
  const toast = (variant: "info" | "warning", message: string) => {
    context.ui.toast.show({
      variant,
      title: toastTitle,
      message,
      duration: variant === "warning" ? 10_000 : 5_000,
    });
  };
  /** Shows the notices as one toast, since the host's next toast replaces the one on screen. */
  const notify = (...given: (Notice | undefined)[]) => {
    const notices = given.filter((notice) => notice !== undefined);
    if (notices.length > 0) {
      toast(
        notices.some((notice) => notice.variant === "warning")
          ? "warning"
          : "info",
        notices.map((notice) => notice.message).join("\n"),
      );
    }
  };

  let disposed = false;
  let view: Promise<DetailRenderer | undefined> | undefined;
  const detailView = () => {
    view ??= createDetailView(context).catch((error: unknown) => {
      toast(
        "warning",
        `Showing tool details as plain text: ${errorText(error)}`,
      );
      return undefined;
    });
    return view;
  };

  /** Each displayed dialog gets a revision, so stale close notices and late reads are ignored. */
  let revision = 0;
  let showing = false;
  /** The revision a chosen tool is waiting under, while no dialog is shown for it yet. */
  let opening: number | undefined;
  /** The read behind the loading dialog, aborted once anything replaces that dialog. */
  let activeRead: AbortController | undefined;

  const close = () => {
    revision++;
    showing = false;
    activeRead?.abort();
    activeRead = undefined;
    context.ui.dialog.clear();
  };

  /**
   * Makes the dialog about to be shown the current one. `closed` is for the host's notice that
   * the dialog went away, which is ignored once another of this plugin's dialogs took over.
   */
  const display = (onClosed?: () => void) => {
    const active = ++revision;
    showing = true;
    activeRead?.abort();
    activeRead = undefined;
    return {
      active,
      closed: () => {
        if (active !== revision) {
          return;
        }
        revision++;
        showing = false;
        onClosed?.();
      },
      /** For a dialog that failed to show: nothing is on screen, and nothing follows its close. */
      abandon: () => {
        if (active === revision) {
          revision++;
          showing = false;
        }
      },
    };
  };

  /** Closes the browser, or stops a tool that is about to open while no dialog is shown. */
  const invalidate = () => {
    if (showing) {
      close();
    } else {
      revision++;
    }
  };

  const viewContext = () => {
    const directory = currentLocation(context).directory;
    const sessionId = currentSessionId(context);
    const routeType = context.ui.router.current().type;
    return () =>
      !disposed &&
      directory === currentLocation(context).directory &&
      routeType === context.ui.router.current().type &&
      sessionId === currentSessionId(context);
  };

  /**
   * Whether the host shows a dialog, its own or any plugin's. The host pushes its `modal` input
   * mode for as long as its dialog stack isn't empty (upstream `packages/tui/src/ui/dialog.tsx`).
   * Its other modes (menus, autocomplete, the composer's) belong to the prompt, which a dialog
   * covers, so none is expected above `modal`; if one were, this would read as no dialog open.
   */
  const dialogOpen = () => {
    try {
      return context.keymap.mode.current() === dialogMode;
    } catch {
      return false;
    }
  };

  const accessFor = (catalog: ToolCatalog, tool: CatalogTool) => {
    try {
      return catalog.access?.(tool);
    } catch (error) {
      toast(
        "warning",
        `Could not work out which agents can use ${tool.id} (${errorText(error)}), so its detail leaves them out.`,
      );
      return undefined;
    }
  };

  const views = {
    async detail(catalog: ToolCatalog, tool: CatalogTool) {
      const opened = revision;
      const sameView = viewContext();
      const access = accessFor(catalog, tool);
      const unread = (reason: string | undefined) =>
        reason === undefined
          ? undefined
          : `Tool Inspector couldn't read this input: ${reason}. ${opencodeHost.name} still describes it to the model.`;
      const notes = [
        ...(tool.server === undefined
          ? []
          : [`From the ${serverLabel(tool.server)}.`]),
        ...(Object.hasOwn(toolNotes, tool.id) ? toolNotes[tool.id] : []),
        ...(tool.codeMode ? [codeModeNote(catalog.deniedExecute, access)] : []),
      ];
      const base = toolDetail(
        opencodeHost,
        tool,
        notes.length === 0 ? undefined : notes.join("\n"),
        access,
        unread(tool.inputError),
      );
      const detail: ToolDetail = {
        ...base,
        sections: [
          ...base.sections,
          ...codeModeSections(tool, unread(tool.codeModeInputError)),
        ],
      };
      opening = opened;
      const prepare = await detailView();
      const waited = opening === opened;
      if (waited) {
        opening = undefined;
      }
      // The host removed the list when the tool was chosen, so an open dialog is someone else's.
      if (opened !== revision || !sameView() || dialogOpen()) {
        return;
      }
      const view = prepare?.(detail);
      const shown = display(() => {
        const closedRevision = revision;
        // The host removes the dialog after its close notice; return to the list afterwards,
        // unless another dialog replaced this one.
        queueMicrotask(() => {
          if (closedRevision === revision && !dialogOpen() && sameView()) {
            views.list(catalog, tool.id);
          }
        });
      });
      try {
        if (view === undefined) {
          context.ui.dialog
            .alert({
              title: detail.title,
              message: [
                ...(detail.subtitle === undefined ? [] : [detail.subtitle]),
                plainTextDetail(detail),
              ].join("\n\n"),
            })
            .then(shown.closed, shown.closed);
        } else {
          context.ui.dialog.show(view, shown.closed);
        }
        context.ui.dialog.set({ size: "xlarge" });
      } catch (error) {
        shown.abandon();
        throw error;
      }
    },

    list(catalog: ToolCatalog, current: string | undefined) {
      const sameView = viewContext();
      const shown = display();
      const grouped = catalog.tools.some((tool) => tool.server !== undefined);
      const selection = context.ui.dialog.select({
        title: "Tools",
        placeholder: "Search tools",
        ...(current === undefined ? {} : { current }),
        options: catalog.tools.map((tool) => {
          const summary = descriptionSummary(tool.description);
          const footer = inputCountLabel(tool);
          return {
            title: tool.id,
            value: tool.id,
            ...(tool.server !== undefined
              ? { category: `MCP: ${tool.server.name}` }
              : grouped
                ? { category: otherToolsCategory }
                : {}),
            ...(summary === "" ? {} : { description: summary }),
            ...(footer === undefined ? {} : { footer }),
          };
        }),
      });
      context.ui.dialog.set({ size: "large" });
      // The host has already removed the list when this settles, whether a tool was chosen or
      // the list was closed.
      const settled = (selected: string | undefined) => {
        if (shown.active !== revision) {
          return;
        }
        shown.closed();
        const tool = catalog.tools.find((item) => item.id === selected);
        if (tool === undefined) {
          return;
        }
        if (!sameView()) {
          toast("info", "The session changed, so run /tools again.");
          return;
        }
        views.detail(catalog, tool).catch((error: unknown) => {
          toast("warning", `Could not show ${tool.id}: ${errorText(error)}`);
          // The host removed the list when the tool was chosen, so show it again.
          if (!showing && !dialogOpen() && sameView()) {
            views.list(catalog, tool.id);
          }
        });
      };
      selection.then(settled, () => settled(undefined));
    },
  };

  const open = async () => {
    const sameView = viewContext();
    const controller = new AbortController();
    const loading = display(() => controller.abort());
    activeRead = controller;
    try {
      context.ui.dialog
        .alert({
          title: "Loading tools",
          // The alert's only button, like Escape, cancels the read.
          message: `Reading the tools ${opencodeHost.name} has registered. Enter or Esc cancels.`,
        })
        .then(loading.closed, loading.closed);
    } catch (error) {
      // Nothing is on screen, so nothing is read and no later close may clear a dialog.
      loading.abandon();
      controller.abort();
      activeRead = undefined;
      throw error;
    }
    // Load the view alongside the list so opening a tool doesn't wait for it.
    detailView().catch(() => undefined);
    try {
      const catalog = await readCatalog(context, controller.signal);
      if (loading.active !== revision) {
        return;
      }
      if (!sameView()) {
        close();
        return;
      }
      if (catalog.tools.length === 0) {
        close();
        // Without tools there are no details to leave agents out of.
        notify(
          {
            variant: "info",
            message: `${opencodeHost.name} reported no tools.`,
          },
          catalog.serversNotice,
        );
        return;
      }
      notify(catalog.agentsNotice, catalog.serversNotice);
      views.list(catalog, undefined);
    } catch (error) {
      if (loading.active === revision) {
        close();
        if (sameView()) {
          toast(
            "warning",
            `Could not read tools from ${opencodeHost.name}: ${errorText(error)}`,
          );
        }
      }
    }
  };

  // Registered from setup, so the layer lasts until the plugin is deactivated.
  context.keymap.layer(() => ({
    // The host's base mode is the prompt; `global` keeps the command reachable everywhere.
    mode: "global",
    commands: [
      {
        id: "tool-inspector.browse",
        title: "Browse tools",
        group: "Tools",
        palette: true,
        slash: { name: "tools" },
        // The palette and slash menu close themselves after starting the command.
        run: () =>
          Promise.resolve()
            .then(open)
            .catch((error: unknown) => {
              toast("warning", `Could not open tools: ${errorText(error)}`);
            }),
      },
    ],
  }));
  // A location shuts down when its configuration is reloaded, which can change its tools, and
  // when the host unloads it for being idle.
  const stopWatching = context.data.on("location.shutdown", (event) => {
    if (event.location?.directory === currentLocation(context).directory) {
      if (showing || opening === revision) {
        toast(
          "info",
          `${opencodeHost.name} unloaded this project, so run /tools again.`,
        );
      }
      invalidate();
    }
  });
  return () => {
    disposed = true;
    stopWatching();
    invalidate();
  };
}

/** The TUI part: the `/tools` browser, which reads tools through the server part. */
const tui: Plugin.Definition = {
  id: toolInspectorRpc.id,
  setup: registerToolBrowser,
};

export default tui;
