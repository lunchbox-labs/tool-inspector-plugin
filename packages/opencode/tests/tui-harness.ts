import { EventEmitter } from "node:events";
import { registerHooks } from "node:module";
import type { Plugin } from "@opencode/plugin/tui";
import {
  BoxRenderable,
  TextRenderable,
} from "../../core/tests/opentui-double.ts";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      specifier === "@opentui/core" &&
      /\/detail-view\.(?:ts|js)$/.test(context.parentURL ?? "")
    ) {
      return {
        url: new URL("../../core/tests/opentui-double.ts", import.meta.url)
          .href,
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});

type Context = Plugin.Context;
type SelectOptions = Parameters<Context["ui"]["dialog"]["select"]>[0];
type Toast = Parameters<Context["ui"]["toast"]["show"]>[0];
type Route = ReturnType<Context["ui"]["router"]["current"]>;
type Layer = ReturnType<Parameters<Context["keymap"]["layer"]>[0]>;
type Command = NonNullable<Layer["commands"]>[number];

export type Dialog =
  | {
      kind: "select";
      options: SelectOptions;
      size: string;
      /** Chooses an option as Enter does: the host settles the selection, then removes the list. */
      choose: (value: unknown) => Promise<void>;
    }
  | {
      kind: "alert";
      title: string;
      message: string;
      size: string;
      /** Confirms the alert as Enter does. */
      confirm: () => Promise<void>;
    }
  | {
      kind: "detail";
      title: string;
      text: string;
      size: string;
      element: BoxRenderable;
    };

/** The title and every line of text a detail view shows, below its title. */
export function detailText(element: BoxRenderable): {
  title: string;
  text: string;
} {
  const texts: string[] = [];
  const walk = (node: BoxRenderable) => {
    if (node instanceof TextRenderable) {
      texts.push(node.plainText);
    }
    node.getChildren().forEach(walk);
  };
  walk(element);
  const [title = "", ...rest] = texts;
  return { title, text: rest.join("\n") };
}

interface RegisteredLayer {
  factory: () => Layer;
  /** The dialog whose render created the layer; the host removes the layer with it. */
  owner: Entry | undefined;
}

interface Entry {
  element: unknown;
  onClose: (() => void) | undefined;
}

export interface Server {
  /** The server part's `tools` method, as the host's RPC route would answer. */
  tools?: (input: unknown, options: RequestOptions) => Promise<unknown>;
  /** The host's agent list. */
  agents?: (input: unknown, options: RequestOptions) => Promise<unknown>;
  /** The host's MCP server list. */
  mcp?: (input: unknown, options: RequestOptions) => Promise<unknown>;
}

interface RequestOptions {
  signal?: AbortSignal;
  location?: { directory: string };
}

export interface FakeHost {
  context: Context;
  /** The command the plugin registered, as the palette and slash menu would run it. */
  run: () => Promise<void>;
  /** The plugin's commands that last until it is deactivated. */
  commands: () => Command[];
  /** Every layer still registered, including an open dialog's. */
  layers: () => Layer[];
  dialog: () => Dialog | undefined;
  /** Closes the current dialog as Escape does: the host runs its close notice, then removes it. */
  escape: () => Promise<void>;
  /** Shows another plugin's dialog, which replaces the current one. */
  interrupt: () => void;
  /** Presses a key bound by a layer that is active while a dialog is open. */
  press: (key: string) => boolean;
  toasts: Toast[];
  /** What the host's boundary caught from dialogs that failed to render. */
  crashes: unknown[];
  /** The sessions the plugin asked the host to fetch into the TUI's store. */
  synced: string[];
  route: { current: Route };
  location: { current: { directory: string } | undefined };
  /** How many handlers listen for an event type. */
  listeners: (type: string) => number;
  emit: (type: string, event: unknown) => void;
  /** Deactivates the plugin, as closing the host or reloading the plugin does. */
  dispose: () => Promise<void>;
  settle: () => Promise<void>;
}

/** A TUI context that follows the OpenCode 2 host's dialog, keymap and data semantics. */
export async function fakeHost(
  plugin: Plugin.Definition,
  server: Server,
  options: {
    route?: Route;
    location?: { directory: string } | undefined;
    sessions?: Record<string, Record<string, unknown>>;
    /** Sessions the host has and the TUI's store hasn't loaded, which a sync fetches. */
    unloadedSessions?: Record<string, Record<string, unknown>>;
    /** Whether the host tracks its input mode, which tells the plugin a dialog is open. */
    mode?: boolean;
  } = {},
): Promise<FakeHost> {
  const renderer = Object.assign(new EventEmitter(), { height: 40 });
  const toasts: Toast[] = [];
  const crashes: unknown[] = [];
  const synced: string[] = [];
  const sessions = { ...options.sessions };
  const handlers = new Map<string, Set<(event: unknown) => void>>();
  const route = { current: options.route ?? { type: "home" } };
  const location = {
    current:
      "location" in options ? options.location : { directory: "/project" },
  };
  let stack: Entry[] = [];
  let size = "medium";
  let rendering: Entry | undefined;
  let layers: RegisteredLayer[] = [];
  const settle = async () => {
    for (let round = 0; round < 10; round++) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
  const unmount = (entries: readonly Entry[]) => {
    layers = layers.filter(
      (layer) => layer.owner === undefined || !entries.includes(layer.owner),
    );
    for (const entry of entries) {
      if (entry.element instanceof BoxRenderable) {
        entry.element.destroyRecursively();
      }
    }
  };
  // The host's surfaces read reactive state in each getter, and a dialog's render runs again
  // when anything it read changes. So a read during a render is a bug, and fails here.
  const colours = <Group>(group: Group): Group => {
    if (rendering !== undefined) {
      throw new Error("the dialog's render read the theme");
    }
    return group;
  };
  const theme = {
    get text() {
      return colours({ base: "text", muted: "muted" });
    },
    get hue() {
      return colours({ accent: { 500: "accent" } });
    },
    get background() {
      return colours({ raised: { high: "raised" } });
    },
    get scrollbar() {
      return colours({ base: "scrollbar" });
    },
    surface: () => theme,
  };
  const dialog = {
    show(render: () => unknown, onClose?: () => void) {
      const previous = stack;
      for (const item of previous) {
        item.onClose?.();
      }
      stack = [];
      unmount(previous);
      const entry: Entry = { element: undefined, onClose };
      stack = [entry];
      size = "medium";
      // The host renders the dialog under an owner that it disposes with the dialog.
      rendering = entry;
      try {
        entry.element = render();
      } catch (error) {
        // The host's boundary around a plugin's dialog reports the crash and clears the dialog.
        crashes.push(error);
        dialog.clear();
      } finally {
        rendering = undefined;
      }
    },
    set(next: { size?: string }) {
      size = next.size ?? "medium";
    },
    clear() {
      const previous = stack;
      for (const item of previous) {
        item.onClose?.();
      }
      stack = [];
      size = "medium";
      unmount(previous);
    },
    alert(alert: { title: string; message: string }) {
      return new Promise<void>((resolve) => {
        dialog.show(
          () => ({
            kind: "alert",
            ...alert,
            confirm: async () => {
              resolve();
              dialog.clear();
              await settle();
            },
          }),
          resolve,
        );
      });
    },
    select(select: SelectOptions) {
      return new Promise<unknown>((resolve) => {
        dialog.show(
          () => ({
            kind: "select",
            options: select,
            choose: async (value: unknown) => {
              resolve(value);
              dialog.clear();
              await settle();
            },
          }),
          () => {
            resolve(undefined);
          },
        );
      });
    },
  };
  const context = {
    options: {},
    get location() {
      return location.current;
    },
    renderer,
    get theme() {
      return theme;
    },
    client: {
      rpc: () => ({
        tools: (input: unknown, request: RequestOptions) =>
          server.tools === undefined
            ? // The host's answer when no plugin registered the RPC.
              // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the client rejects with this plain object.
              Promise.reject({
                type: "rpc.unavailable",
                message: "RPC is unavailable: tool-inspector",
              })
            : server.tools(input, request),
      }),
      agent: {
        list: (input: unknown, request: RequestOptions) =>
          server.agents === undefined
            ? Promise.resolve({ data: [] })
            : server.agents(input, request),
      },
      mcp: {
        list: (input: unknown, request: RequestOptions) =>
          server.mcp === undefined
            ? Promise.resolve({ data: [] })
            : server.mcp(input, request),
      },
    },
    data: {
      on(type: string, handler: (event: unknown) => void) {
        const listening = handlers.get(type) ?? new Set();
        handlers.set(type, listening);
        listening.add(handler);
        return () => listening.delete(handler);
      },
      session: {
        get: (sessionID: string) =>
          Object.hasOwn(sessions, sessionID) ? sessions[sessionID] : undefined,
        // The host fetches the session into its store, or fails when there is none.
        async sync(sessionID: string) {
          synced.push(sessionID);
          const unloaded = options.unloadedSessions ?? {};
          if (!Object.hasOwn(unloaded, sessionID)) {
            throw new Error(`Session not found: ${sessionID}`);
          }
          sessions[sessionID] = unloaded[sessionID];
        },
      },
      location: {
        default: () => ({ directory: "/project" }),
      },
    },
    keymap: {
      layer(factory: () => Layer) {
        layers.push({ factory, owner: rendering });
      },
      mode: {
        current: () => {
          if (options.mode === false) {
            throw new Error("this host doesn't track its input mode");
          }
          return stack.length > 0 ? "modal" : "base";
        },
      },
    },
    ui: {
      dialog,
      toast: { show: (toast: Toast) => toasts.push(toast) },
      router: { current: () => route.current },
    },
  } as unknown as Context;
  const cleanup = await plugin.setup(context);
  const enabled = (value: boolean | (() => boolean) | undefined) =>
    typeof value === "function" ? value() : value !== false;
  return {
    context,
    toasts,
    crashes,
    synced,
    route,
    location,
    settle,
    commands: () =>
      layers
        .filter((layer) => layer.owner === undefined)
        .flatMap((layer) => layer.factory().commands ?? []),
    layers: () => layers.map((layer) => layer.factory()),
    async run() {
      const command = layers
        .flatMap((layer) => layer.factory().commands ?? [])
        .find((item) => item.id === "tool-inspector.browse");
      await command?.run();
      await settle();
    },
    dialog() {
      const element = stack.at(-1)?.element as
        Omit<Dialog, "size"> | BoxRenderable | undefined;
      if (element === undefined) {
        return undefined;
      }
      if (element instanceof BoxRenderable) {
        return { kind: "detail", element, size, ...detailText(element) };
      }
      return { ...element, size } as Dialog;
    },
    async escape() {
      const closing = stack.at(-1);
      closing?.onClose?.();
      stack = stack.slice(0, -1);
      if (closing !== undefined) {
        unmount([closing]);
      }
      await settle();
    },
    interrupt() {
      dialog.show(() => ({ kind: "alert", title: "Another plugin" }));
    },
    press(key) {
      if (stack.length === 0) {
        return false;
      }
      for (const layer of layers.map((item) => item.factory()).reverse()) {
        if (layer.mode !== "modal" || !enabled(layer.enabled)) {
          continue;
        }
        const command = layer.commands?.find((item) => item.bind === key);
        if (command !== undefined) {
          const result = command.run();
          if (result instanceof Promise) {
            result.catch(() => undefined);
          }
          return true;
        }
      }
      return false;
    },
    listeners: (type) => handlers.get(type)?.size ?? 0,
    emit(type, event) {
      for (const handler of handlers.get(type) ?? []) {
        handler(event);
      }
    },
    async dispose() {
      await cleanup?.();
      layers = layers.filter((layer) => layer.owner !== undefined);
    },
  };
}
