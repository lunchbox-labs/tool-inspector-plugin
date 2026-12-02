import { agentAccessLines } from "./agent-text.ts";
import type { ToolAgentAccess } from "./access.ts";
import type { Host } from "./host.ts";
import { type TextLine, linesText, schemaLines } from "./schema-text.ts";
import type { BrowsableTool } from "./tools.ts";

export interface DetailSection {
  heading: string;
  lines: TextLine[];
}

export interface ToolDetail {
  title: string;
  subtitle: string | undefined;
  sections: DetailSection[];
}

function muted(text: string): TextLine[] {
  return [[{ text, tone: "muted" }]];
}

function textLines(text: string): TextLine[] {
  return text
    .trim()
    .split(/\r?\n/)
    .map((line) => [{ text: line, tone: "plain" }]);
}

/** What Code Mode presents in place of a tool's own input or description. */
export interface CodeModeDetail {
  /** The input as JSON Schema. */
  readonly parameters?: unknown;
  /** Shown in place of the input's fields when they couldn't be read. */
  readonly inputNotice?: string;
  readonly description?: string;
}

/**
 * The detail view's content. The Agents section is left out when the host's agents couldn't be
 * read, and `inputNotice` replaces the input's fields when the host couldn't describe them.
 */
export function toolDetail(
  host: Host,
  tool: BrowsableTool,
  subtitle: string | undefined,
  access?: ToolAgentAccess,
  inputNotice?: string,
  codeMode: CodeModeDetail = {},
): ToolDetail {
  const detailsMissing = `${host.name} reported only this tool's name.`;
  return {
    title: tool.id,
    subtitle,
    sections: [
      {
        heading: "Input",
        lines:
          inputNotice !== undefined
            ? muted(inputNotice)
            : tool.description === undefined && tool.parameters === undefined
              ? muted(detailsMissing)
              : schemaLines(tool.parameters, host.name),
      },
      ...(access === undefined
        ? []
        : [{ heading: "Agents", lines: agentAccessLines(access, host) }]),
      {
        heading: "Description",
        lines:
          tool.description === undefined
            ? muted(detailsMissing)
            : tool.description.trim() === ""
              ? muted("No description.")
              : textLines(tool.description),
      },
      ...(codeMode.inputNotice === undefined &&
      codeMode.parameters === undefined
        ? []
        : [
            {
              heading: "Input in Code Mode",
              lines:
                codeMode.inputNotice === undefined
                  ? schemaLines(codeMode.parameters, host.name)
                  : muted(codeMode.inputNotice),
            },
          ]),
      ...(codeMode.description === undefined ||
      codeMode.description.trim() === ""
        ? []
        : [
            {
              heading: "Description in Code Mode",
              lines: textLines(codeMode.description),
            },
          ]),
    ],
  };
}

/** The plain-text fallback can't scroll, so long sections are cut short. */
const plainTextSectionLines = 20;

/** A tool's detail as one message, for hosts whose OpenTUI the detail view can't load. */
export function plainTextDetail(detail: ToolDetail): string {
  return detail.sections
    .map(
      (section) =>
        `${section.heading}\n${linesText(section.lines.slice(0, plainTextSectionLines))}${section.lines.length > plainTextSectionLines ? "\n…" : ""}`,
    )
    .join("\n\n");
}
