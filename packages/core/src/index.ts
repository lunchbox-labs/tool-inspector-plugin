// What the host packages share. Nothing here imports a host package or reads a host's plugin API.
export {
  type AgentToolAccess,
  type PermissionAction,
  type PermissionRuleInput,
  type ToolAgentAccess,
  decide,
  field,
  isCatchAllPattern,
  isPermissionAction,
  readMode,
  sameDecision,
  unknownDecision,
} from "./access.ts";
export { agentAccessLines } from "./agent-text.ts";
export { errorText } from "./errors.ts";
export type { AccessNotes, Host } from "./host.ts";
export {
  type TextLine,
  type TextTone,
  linesText,
  schemaLines,
} from "./schema-text.ts";
export {
  type DetailSection,
  type ToolDetail,
  plainTextDetail,
  textLines,
  toolDetail,
} from "./tool-detail.ts";
export {
  type BrowsableTool,
  descriptionSummary,
  inputCountLabel,
} from "./tools.ts";
