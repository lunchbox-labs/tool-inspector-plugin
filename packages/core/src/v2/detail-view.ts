import type { Plugin } from "@opencode/plugin/tui";
import type { TextLine, TextTone } from "../schema-text.ts";
import type { ToolDetail } from "../tool-detail.ts";

// The host dialog starts a quarter down the screen; its padding plus this view's
// title, footer, gaps and a margin clear of the status bar take the remaining rows.
const chromeRows = 9;
/** The host's own dialogs pad their content this far from each side. */
const dialogInset = 3;

export type DialogElement = ReturnType<
  Parameters<Plugin.Context["ui"]["dialog"]["show"]>[0]
>;

type Surface = ReturnType<Plugin.Context["theme"]["surface"]>;

/** The colours a view uses, as plain values that reading doesn't subscribe to. */
interface Colours {
  text: Surface["text"]["base"];
  muted: Surface["text"]["muted"];
  accent: Surface["hue"]["accent"][500];
  track: Surface["background"]["raised"]["high"];
  thumb: Surface["scrollbar"]["base"];
}

/** Renders a tool's detail sections in a keyboard-scrollable box inside the host's dialog frame. */
export async function createDetailView(context: Plugin.Context) {
  // The host supplies its shared runtime; importing this entrypoint stays Node-safe.
  const {
    BoxRenderable,
    RenderableEvents,
    ScrollBoxRenderable,
    StyledText,
    TextAttributes,
    TextRenderable,
  } = await import("@opentui/core");

  function buildView(detail: ToolDetail, colours: Colours): DialogElement {
    const { renderer } = context;
    const toneColours: Record<TextTone, Colours["text"]> = {
      plain: colours.text,
      name: colours.text,
      muted: colours.muted,
    };
    const styled = (lines: readonly TextLine[]) =>
      new StyledText(
        lines.flatMap((line, index) => [
          ...(index === 0 ? [] : [{ __isChunk: true as const, text: "\n" }]),
          ...line.map((segment) => ({
            __isChunk: true as const,
            text: segment.text,
            fg: toneColours[segment.tone],
            ...(segment.tone === "name"
              ? { attributes: TextAttributes.BOLD }
              : {}),
          })),
        ]),
      );
    const rows = () =>
      Math.max(
        1,
        renderer.height - Math.floor(renderer.height / 4) - chromeRows,
      );
    const view = new BoxRenderable(renderer, {
      flexDirection: "column",
      paddingX: dialogInset,
      paddingBottom: 1,
      gap: 1,
    });
    view.add(
      new TextRenderable(renderer, {
        content: detail.title,
        fg: colours.text,
        attributes: TextAttributes.BOLD,
        selectable: false,
      }),
    );
    const body = new BoxRenderable(renderer, {
      flexDirection: "column",
      gap: 1,
    });
    if (detail.subtitle !== undefined) {
      body.add(
        new TextRenderable(renderer, {
          content: detail.subtitle,
          fg: colours.muted,
          wrapMode: "word",
        }),
      );
    }
    for (const section of detail.sections) {
      const block = new BoxRenderable(renderer, { flexDirection: "column" });
      block.add(
        new TextRenderable(renderer, {
          content: section.heading,
          fg: colours.accent,
          attributes: TextAttributes.BOLD,
          selectable: false,
        }),
      );
      block.add(
        new TextRenderable(renderer, {
          content: styled(section.lines),
          fg: colours.text,
          wrapMode: "word",
        }),
      );
      body.add(block);
    }
    const unwrappedRows = detail.sections.reduce(
      (total, section) => total + section.lines.length + 2,
      detail.subtitle === undefined ? 0 : 2,
    );
    const scroll = new ScrollBoxRenderable(renderer, {
      height: Math.min(rows(), unwrappedRows),
      flexShrink: 0,
      verticalScrollbarOptions: {
        paddingLeft: 1,
        trackOptions: {
          backgroundColor: colours.track,
          foregroundColor: colours.thumb,
        },
      },
    });
    // Short details keep a compact dialog; long ones scroll within the terminal.
    const fit = () => {
      if (!scroll.isDestroyed) {
        scroll.height = Math.max(1, Math.min(rows(), body.height));
      }
    };
    body.onSizeChange = fit;
    scroll.add(body);
    view.add(scroll);
    view.add(
      new TextRenderable(renderer, {
        content: "↑/↓ scroll · pgup/pgdn page · home/end · esc back",
        fg: colours.muted,
        selectable: false,
      }),
    );
    renderer.on("resize", fit);
    view.on(RenderableEvents.DESTROYED, () => {
      renderer.off("resize", fit);
    });
    // An open dialog puts the host in its modal input mode, where nothing is focused. The host
    // removes the layer with the dialog that rendered it; `enabled` covers a layer that outlives
    // its view.
    context.keymap.layer(() => ({
      mode: "modal",
      enabled: () => !scroll.isDestroyed,
      commands: [
        { bind: "up", run: () => scroll.scrollBy(-1) },
        { bind: "down", run: () => scroll.scrollBy(1) },
        { bind: "pageup", run: () => scroll.scrollBy(-1 / 2, "viewport") },
        { bind: "pagedown", run: () => scroll.scrollBy(1 / 2, "viewport") },
        { bind: "home", run: () => scroll.scrollBy(-1, "content") },
        { bind: "end", run: () => scroll.scrollBy(1, "content") },
      ],
    }));
    // OpenTUI accepts Renderable children; Solid's shared JSX type still names DOM nodes.
    // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- OpenTUI's reconciler inserts Renderable instances directly.
    return view as unknown as DialogElement;
  }

  /**
   * Prepares a detail's view. Call the result while the host renders the dialog, so the dialog
   * owns the view's key bindings.
   */
  return (detail: ToolDetail): (() => DialogElement) => {
    // The host's theme is reactive down to each group of colours a surface returns, and the host
    // re-runs a dialog's render when anything it read changes, which would build a second view
    // and key layer. So the colours are copied out here, before the render, as plain values.
    const surface = context.theme.surface("dialog");
    const colours: Colours = {
      text: surface.text.base,
      muted: surface.text.muted,
      accent: surface.hue.accent[500],
      track: surface.background.raised.high,
      thumb: surface.scrollbar.base,
    };
    return () => buildView(detail, colours);
  };
}
