/**
 * The MCP servers OpenCode reports, and which server each MCP tool comes from. OpenCode registers
 * a server's tools under a namespace made from the server's name, with every character other than
 * letters, digits, `_` and `-` replaced by `_` (upstream `packages/core/src/tool/mcp.ts` and
 * `packages/core/src/tool/runtime.ts`). It registers a connected server's tools, and for a server
 * that is starting, reconnecting, failed or needs authentication, the tools it last listed, if
 * any. A disabled server has none (upstream `packages/core/src/mcp/lifecycle.ts`).
 */

import { field } from "@lunchbox-labs/tool-inspector-core";

export type McpServerStatus =
  "connected" | "pending" | "disabled" | "failed" | "needs_auth" | "unknown";

export interface McpServer {
  readonly name: string;
  /** The title the connected server gives itself, if any. */
  readonly title: string | undefined;
  readonly status: McpServerStatus;
  /** Why a failed server failed, or why one needs authentication. */
  readonly error: string | undefined;
}

const statuses: readonly McpServerStatus[] = [
  "connected",
  "pending",
  "disabled",
  "failed",
  "needs_auth",
];

function isStatus(value: unknown): value is McpServerStatus {
  return statuses.some((status) => status === value);
}

function readServer(value: unknown): McpServer | undefined {
  const name = field(value, "name");
  if (typeof name !== "string" || name === "") {
    return undefined;
  }
  const title = field(value, "title");
  const status = field(field(value, "status"), "status");
  const error = field(field(value, "status"), "error");
  return {
    name,
    title: typeof title === "string" && title !== "" ? title : undefined,
    status: isStatus(status) ? status : "unknown",
    error: typeof error === "string" && error !== "" ? error : undefined,
  };
}

/** The servers in a `client.mcp.list()` response, or `undefined` when it isn't a server list. */
export function readMcpServers(response: unknown): McpServer[] | undefined {
  const data = field(response, "data");
  if (!Array.isArray(data)) {
    return undefined;
  }
  return (data as unknown[])
    .map(readServer)
    .filter((server) => server !== undefined);
}

/** The namespace OpenCode registers a server's tools under. */
export function mcpNamespace(server: string): string {
  return server.replace(/[^\w-]/g, "_");
}

/**
 * The server whose tools OpenCode registers under a namespace: the one server with that namespace
 * that can have tools. When several can, their tools can't be told apart, so none is named.
 * Plugins register tools under namespaces of their own too, so a namespace no server has isn't an
 * MCP server's; a server named like one (`automation`, say) would be named for that plugin's tools
 * as well, unless it is disabled.
 */
export function serverFor(
  namespace: string,
  servers: readonly McpServer[],
): McpServer | undefined {
  const sharing = servers.filter(
    (server) =>
      server.status !== "disabled" && mcpNamespace(server.name) === namespace,
  );
  return sharing.length === 1 ? sharing[0] : undefined;
}

/** The server as a tool's detail names it, with its title when that isn't its name. */
export function serverLabel(server: McpServer): string {
  return server.title === undefined || server.title === server.name
    ? `${server.name} MCP server`
    : `${server.name} MCP server (${server.title})`;
}
