import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import type { Plugin } from "@opencode/plugin/tui";
import { detailText } from "./tui-harness.ts";
import {
  BoxRenderable,
  ScrollBoxRenderable,
} from "../../core/tests/opentui-double.ts";
import { createDetailView } from "../src/detail-view.ts";

type Layer = ReturnType<Parameters<Plugin.Context["keymap"]["layer"]>[0]>;

function viewContext() {
  const renderer = Object.assign(new EventEmitter(), { height: 40 });
  const layers: (() => Layer)[] = [];
  const surfaces: string[] = [];
  const state = { rendering: false };
  // As in the host, each group of colours is read through a getter that subscribes the reader,
  // so reading one while the dialog renders would run the render again on a theme change.
  const colours = <Group>(group: Group): Group => {
    if (state.rendering) {
      throw new Error("the render read the theme");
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
  };
  const context = {
    renderer,
    theme: {
      surface(name: string) {
        surfaces.push(name);
        return theme;
      },
    },
    keymap: {
      layer(factory: () => Layer) {
        layers.push(factory);
      },
    },
  } as unknown as Plugin.Context;
  /** Prepares a detail, then renders it as the host does, inside its dialog. */
  const show = async (shown: Parameters<DetailRenderer>[0]) => {
    const render = (await createDetailView(context))(shown);
    state.rendering = true;
    try {
      return render();
    } finally {
      state.rendering = false;
    }
  };
  return { context, renderer, layers, surfaces, state, show };
}

type DetailRenderer = Awaited<ReturnType<typeof createDetailView>>;

const detail = {
  title: "read",
  subtitle: "Agents with Code Mode call this through execute.",
  sections: [
    {
      heading: "Description",
      lines: [[{ text: "Reads a file.", tone: "plain" as const }]],
    },
  ],
};

function parts(element: unknown) {
  assert.ok(element instanceof BoxRenderable);
  const scroll = element
    .getChildren()
    .find((child) => child instanceof ScrollBoxRenderable);
  const body = scroll?.getChildren()[0];
  assert.ok(scroll !== undefined && body !== undefined);
  return { element, scroll, body };
}

test("the view fits short details and keeps long ones within the terminal", async () => {
  const { renderer, surfaces, show } = viewContext();
  const { element, scroll, body } = parts(await show(detail));
  assert.deepEqual(detailText(element), {
    title: "read",
    text: [
      "Agents with Code Mode call this through execute.",
      "Description",
      "Reads a file.",
      "↑/↓ scroll · pgup/pgdn page · home/end · esc back",
    ].join("\n"),
  });
  assert.deepEqual(surfaces, ["dialog"]);
  const layout = (rows: number) => {
    body.height = rows;
    body.onSizeChange?.();
    return scroll.height;
  };
  assert.equal(layout(3), 3);
  const tall = layout(500);
  assert.ok(tall > 3 && tall < 30);
  renderer.height = 20;
  renderer.emit("resize", 120, 20);
  assert.ok(scroll.height >= 1 && scroll.height < tall);
  element.destroyRecursively();
  assert.equal(renderer.listenerCount("resize"), 0);
});

test("the view's keys scroll it while a dialog is open, and stop once it is gone", async () => {
  const { layers, show } = viewContext();
  const { element, scroll } = parts(await show(detail));
  assert.equal(layers.length, 1);
  const layer = layers[0]();
  assert.equal(layer.mode, "modal");
  const enabled = () =>
    typeof layer.enabled === "function" ? layer.enabled() : layer.enabled;
  assert.equal(enabled(), true);
  const keys = ["up", "down", "pageup", "pagedown", "home", "end"];
  assert.deepEqual(
    layer.commands?.map((command) => command.bind),
    keys,
  );
  for (const command of layer.commands ?? []) {
    await command.run();
  }
  assert.deepEqual(scroll.scrolls, [
    [-1],
    [1],
    [-0.5, "viewport"],
    [0.5, "viewport"],
    [-1, "content"],
    [1, "content"],
  ]);
  element.destroyRecursively();
  // A host that kept the layer would find it switched off.
  assert.equal(enabled(), false);
});

test("a late layout or resize leaves a closed view alone", async () => {
  const { renderer, show } = viewContext();
  const { element, scroll, body } = parts(await show(detail));
  const fit = body.onSizeChange;
  element.destroyRecursively();
  const height = scroll.height;
  body.height = 500;
  fit?.();
  renderer.emit("resize", 120, 10);
  assert.equal(scroll.height, height);
});

test("the dialog's colours are copied out before the host renders the view, so a theme change can't re-run the render", async () => {
  const { context, layers, surfaces, state } = viewContext();
  const render = (await createDetailView(context))(detail);
  assert.deepEqual(surfaces, ["dialog"]);
  assert.equal(layers.length, 0);
  // Whatever the host's render reads decides when it runs again. The surface's getters throw
  // while rendering, so the view can only be built from the values copied beforehand.
  state.rendering = true;
  assert.ok(render() instanceof BoxRenderable);
  assert.equal(layers.length, 1);
  assert.deepEqual(surfaces, ["dialog"]);
});
