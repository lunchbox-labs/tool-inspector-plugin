import type { Plugin } from "@opencode/plugin/tui";
import { type ToolAgentAccess, field } from "../access.ts";
import { errorText } from "../errors.ts";
import type { Host } from "../host.ts";
import { plainTextDetail, toolDetail } from "../tool-detail.ts";
import {
  type BrowsableTool,
  descriptionSummary,
  inputCountLabel,
} from "../tools.ts";
import { resolveToolAgentAccess } from "./access.ts";
import { createDetailView } from "./detail-view.ts";
import { listedTools, toolInspectorRpc } from "./rpc.ts";

type Context = Plugin.Context;
type Location = NonNullable<Context["location"]>;
type DetailRenderer = Awaited<ReturnType<typeof createDetailView>>;

const toastTitle = "Tool Inspector";
/** The input mode the host is in while any dialog is open. */
const dialogMode = "modal";
/** What the host answers when no plugin serves the tool list. */
const missingServerErrors = new Set([
  "rpc.unavailable",
  "rpc.method_not_found",
]);

interface CatalogTool extends BrowsableTool {
  /** The permission action the host checks for the tool. */
  permission: string;
  /** Whether agents with Code Mode reach the tool through `execute`. */
  codeMode: boolean;
  /** Why the server part couldn't describe the input. */
  inputError: string | undefined;
}

interface ToolCatalog {
  tools: CatalogTool[];
  /** Each tool's access per agent, undefined when the host's agents couldn't be read. */
  access: ReadonlyMap<string, ToolAgentAccess> | undefined;
  /** Why tool details leave out agents, shown once as a toast. */
  agentsNotice: string | undefined;
}

function currentSessionId(context: Context): string | undefined {
  const route = context.ui.router.current();
  return route.type === "session" ? route.sessionID : undefined;
}

function currentLocation(context: Context): Location {
  return context.location ?? context.data.location.default();
}

async function readTools(
  host: Host,
  context: Context,
  location: Location,
  signal: AbortSignal,
): Promise<CatalogTool[]> {
  let output: unknown;
  try {
    output = await context.client
      .rpc(toolInspectorRpc)
      .tools({}, { location, signal });
  } catch (error) {
    const type = field(error, "type");
    if (typeof type === "string" && missingServerErrors.has(type)) {
      throw new Error(
        [
          `Tool Inspector's server part isn't running in ${host.name}.`,
          ...(host.serverPartHint === undefined ? [] : [host.serverPartHint]),
        ].join(" "),
        { cause: error },
      );
    }
    throw error;
  }
  const tools = listedTools(output);
  if (tools === undefined) {
    throw new Error(`${host.name} did not return a readable tool list.`);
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
    });
  }
  return [...byId.values()].sort((left, right) =>
    left.id.localeCompare(right.id),
  );
}

async function readAgents(
  context: Context,
  location: Location,
  signal: AbortSignal,
): Promise<unknown[]> {
  const response: unknown = await context.client.agent.list(
    { location: { directory: location.directory } },
    { signal },
  );
  const agents = field(response, "data");
  if (!Array.isArray(agents)) {
    throw new Error("the response wasn't an agent list");
  }
  return agents as unknown[];
}

/** The current session's own permission rules, which the host applies after each agent's. */
function sessionPermissions(context: Context): unknown {
  const sessionId = currentSessionId(context);
  if (sessionId === undefined) {
    return [];
  }
  try {
    return context.data.session.get(sessionId)?.permissions ?? [];
  } catch {
    return [];
  }
}

async function readCatalog(
  host: Host,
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
  const tools = await readTools(host, context, location, signal);
  const agents = await agentsRead;
  let access: Map<string, ToolAgentAccess> | undefined;
  if (agents !== undefined) {
    try {
      access = new Map(
        resolveToolAgentAccess(tools, agents, {
          sessionPermissions: sessionPermissions(context),
          nativeAgents: host.nativeAgents,
        }).map((item) => [item.tool, item]),
      );
    } catch (error) {
      agentsFailure = errorText(error);
    }
  }
  return {
    tools,
    access,
    agentsNotice:
      access === undefined
        ? `Could not read ${host.name}'s agents (${agentsFailure ?? "no reason given"}), so tool details don't show which agents can use each tool.`
        : undefined,
  };
}

function registerToolBrowser(host: Host, context: Context): () => void {
  const toast = (variant: "info" | "warning", message: string) => {
    context.ui.toast.show({
      variant,
      title: toastTitle,
      message,
      duration: variant === "warning" ? 10_000 : 5_000,
    });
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

  /** Whether the host shows a dialog, its own or any plugin's. */
  const dialogOpen = () => {
    try {
      return context.keymap.mode.current() === dialogMode;
    } catch {
      return false;
    }
  };

  const views = {
    async detail(catalog: ToolCatalog, tool: CatalogTool) {
      const opened = revision;
      const sameView = viewContext();
      const detail = toolDetail(
        host,
        tool,
        tool.codeMode
          ? "Agents with Code Mode call this through execute. Agents denied execute get it as a direct tool."
          : undefined,
        catalog.access?.get(tool.id),
        tool.inputError === undefined
          ? undefined
          : `Tool Inspector couldn't read this input: ${tool.inputError}.`,
      );
      const render = await detailView();
      // The host removed the list when the tool was chosen, so an open dialog is someone else's.
      if (opened !== revision || !sameView() || dialogOpen()) {
        return;
      }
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
        if (render === undefined) {
          context.ui.dialog
            .alert({ title: detail.title, message: plainTextDetail(detail) })
            .then(shown.closed, shown.closed);
        } else {
          context.ui.dialog.show(() => render(detail), shown.closed);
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
    context.ui.dialog
      .alert({
        title: "Loading tools",
        message: `Reading the tools ${host.name} offers…`,
      })
      .then(loading.closed, loading.closed);
    // Load the view alongside the list so opening a tool doesn't wait for it.
    detailView().catch(() => undefined);
    try {
      const catalog = await readCatalog(host, context, controller.signal);
      if (loading.active !== revision) {
        return;
      }
      if (!sameView()) {
        close();
        return;
      }
      if (catalog.tools.length === 0) {
        close();
        toast("info", `${host.name} reported no tools.`);
        return;
      }
      if (catalog.agentsNotice !== undefined) {
        toast("warning", catalog.agentsNotice);
      }
      views.list(catalog, undefined);
    } catch (error) {
      if (loading.active === revision) {
        close();
        if (sameView()) {
          toast(
            "warning",
            `Could not read tools from ${host.name}: ${errorText(error)}`,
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
  // A location shuts down when its configuration is reloaded, which can change its tools.
  const stopWatching = context.data.on("location.shutdown", (event) => {
    if (event.location?.directory === currentLocation(context).directory) {
      invalidate();
    }
  });
  return () => {
    disposed = true;
    stopWatching();
    invalidate();
  };
}

/** The Tool Inspector TUI part for a host with the OpenCode 2 plugin API. */
export function createToolInspectorTui(host: Host): Plugin.Definition {
  return {
    id: toolInspectorRpc.id,
    setup: (context) => registerToolBrowser(host, context),
  };
}
