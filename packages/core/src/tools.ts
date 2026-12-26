import { field } from "./access.ts";

export interface BrowsableTool {
  id: string;
  /** Undefined when the host reported only the tool's id. */
  description: string | undefined;
  parameters: unknown;
}

const summaryLength = 100;

/** The first line of a description without its list marker, short enough for one list row. */
export function descriptionSummary(description: string | undefined): string {
  const firstLine =
    /\S[^\n]*/
      .exec(description ?? "")?.[0]
      .trimEnd()
      .replace(/^[-*•]\s+/, "") ?? "";
  return firstLine.length > summaryLength
    ? `${firstLine.slice(0, summaryLength - 1).trimEnd()}…`
    : firstLine;
}

/** Undefined when the schema has no properties to count, such as a union beside empty ones. */
export function inputCountLabel(parameters: unknown): string | undefined {
  const properties = field(parameters, "properties");
  if (typeof properties !== "object" || properties === null) {
    return undefined;
  }
  const count = Object.keys(properties).length;
  if (
    count === 0 &&
    (field(parameters, "anyOf") !== undefined ||
      field(parameters, "oneOf") !== undefined)
  ) {
    return undefined;
  }
  return count === 1 ? "1 input" : `${count} inputs`;
}
