export interface BrowsableTool {
  id: string;
  /** Undefined when the host reported only the tool's id. */
  description: string | undefined;
  parameters: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

const summaryLength = 100;

/** The first line of a description without its list marker, short enough for one list row. */
export function descriptionSummary(description: string | undefined): string {
  const firstLine =
    description
      ?.split(/\r?\n/)
      .map((line) => line.trim().replace(/^[-*•]\s+/, ""))
      .find((line) => line !== "") ?? "";
  return firstLine.length > summaryLength
    ? `${firstLine.slice(0, summaryLength - 1).trimEnd()}…`
    : firstLine;
}

/**
 * The number of top-level input properties, or undefined when the schema has none to count, such
 * as a union beside empty `properties`.
 */
export function inputCount(parameters: unknown): number | undefined {
  if (!isRecord(parameters) || !isRecord(parameters.properties)) {
    return undefined;
  }
  const count = Object.keys(parameters.properties).length;
  return count === 0 &&
    (parameters.anyOf !== undefined || parameters.oneOf !== undefined)
    ? undefined
    : count;
}

/** A tool's input count for its list row, such as "2 inputs". */
export function inputCountLabel(tool: BrowsableTool): string | undefined {
  const count = inputCount(tool.parameters);
  if (count === undefined) {
    return undefined;
  }
  return count === 1 ? "1 input" : `${count} inputs`;
}
