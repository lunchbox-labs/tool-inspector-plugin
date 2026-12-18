import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type McpServer,
  mcpNamespace,
  readMcpServers,
  serverFor,
  serverLabel,
} from "../src/mcp-servers.ts";

function connected(name: string, title?: string): McpServer {
  return { name, title, status: "connected", error: undefined };
}

test("the server list is read entry by entry, and anything else is unreadable", () => {
  assert.deepEqual(
    readMcpServers({
      location: { directory: "/project" },
      data: [
        { name: "github", status: { status: "connected" }, title: "GitHub" },
        { name: "jira", status: { status: "failed", error: "spawn ENOENT" } },
        { name: "notion", status: { status: "needs_auth", error: "" } },
        { name: "docs", status: { status: "disabled" }, title: "" },
        { name: "next", status: { status: "sleeping" } },
        { name: "bare" },
        { name: "" },
        { status: { status: "connected" } },
        null,
      ],
    }),
    [
      connected("github", "GitHub"),
      {
        name: "jira",
        title: undefined,
        status: "failed",
        error: "spawn ENOENT",
      },
      {
        name: "notion",
        title: undefined,
        status: "needs_auth",
        error: undefined,
      },
      { name: "docs", title: undefined, status: "disabled", error: undefined },
      { name: "next", title: undefined, status: "unknown", error: undefined },
      { name: "bare", title: undefined, status: "unknown", error: undefined },
    ],
  );
  for (const response of [undefined, null, [], {}, { data: "none" }]) {
    assert.equal(readMcpServers(response), undefined);
  }
  assert.deepEqual(readMcpServers({ data: [] }), []);
});

test("a server's tools are matched by the namespace OpenCode makes from its name", () => {
  assert.equal(mcpNamespace("github"), "github");
  assert.equal(mcpNamespace("my-server_2"), "my-server_2");
  assert.equal(mcpNamespace("acme.docs v2"), "acme_docs_v2");
  const servers = [connected("github"), connected("acme.docs")];
  assert.equal(serverFor("github", servers), servers[0]);
  assert.equal(serverFor("acme_docs", servers), servers[1]);
  // A plugin's own namespace isn't an MCP server's.
  assert.equal(serverFor("opencode", servers), undefined);
});

test("a namespace is a server's only when no other server that can have tools shares it", () => {
  const dotted = connected("acme.docs");
  const underscored = connected("acme_docs");
  const pending: McpServer = { ...dotted, status: "pending" };
  const disabled: McpServer = { ...underscored, status: "disabled" };
  // OpenCode keeps the tools it last listed for a server that isn't connected, so either could
  // have them.
  assert.equal(serverFor("acme_docs", [dotted, underscored]), undefined);
  assert.equal(serverFor("acme_docs", [pending, underscored]), undefined);
  // A disabled server has no tools.
  assert.equal(serverFor("acme_docs", [dotted, disabled]), dotted);
  assert.equal(serverFor("acme_docs", [pending, disabled]), pending);
  assert.equal(serverFor("acme_docs", [disabled]), undefined);
  const failed: McpServer = { ...underscored, status: "failed" };
  assert.equal(serverFor("acme_docs", [failed]), failed);
});

test("a server is named with its title when it gives a different one", () => {
  assert.equal(
    serverLabel(connected("github", "GitHub")),
    "github MCP server (GitHub)",
  );
  assert.equal(serverLabel(connected("github", "github")), "github MCP server");
  assert.equal(serverLabel(connected("github")), "github MCP server");
});
