// The native check of the OpenCode package's server part: a real OpenCode server loads the packed
// package from one `plugins` entry and answers the tool-inspector RPC over HTTP with its own
// tools and a local MCP server's. It starts no TUI, so the TUI part has no native check, and it
// sends no prompts.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execute = promisify(execFile);
const windows = process.platform === "win32";
assert.ok(
  windows || process.platform === "linux",
  "The native server check runs on Linux or Windows.",
);
assert.equal(process.arch, "x64", "Native test installation requires x64.");
const npm = process.env.npm_execpath;
assert.ok(npm !== undefined, "Run this check through npm.");

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const support: unknown = JSON.parse(
  await readFile(new URL("./opencode.json", import.meta.url), "utf8"),
);
assert.ok(isRecord(support), "opencode.json must be an object.");
const { range, floor } = support;
assert.ok(
  typeof range === "string" && typeof floor === "string",
  "opencode.json must name the supported range and its floor.",
);

/** The built-in tools the check reads closely, as OpenCode's source declares them. */
const expected: Record<
  string,
  {
    permission: string;
    /** Set where the tool's Code Mode option doesn't depend on a flag. */
    codeMode?: boolean;
    properties: string[];
    required: string[];
  }
> = {
  read: { permission: "read", properties: ["path"], required: ["path"] },
  edit: {
    permission: "edit",
    properties: ["path", "oldString", "newString", "replaceAll"],
    required: ["path", "oldString", "newString"],
  },
  // Checked under edit's permission, not its own name.
  write: {
    permission: "edit",
    properties: ["path", "content"],
    required: ["path", "content"],
  },
  glob: {
    permission: "glob",
    codeMode: false,
    properties: ["pattern", "path"],
    required: ["pattern"],
  },
  grep: {
    permission: "grep",
    codeMode: false,
    properties: ["pattern", "path"],
    required: ["pattern"],
  },
  shell: {
    permission: "shell",
    properties: ["command", "workdir"],
    required: ["command"],
  },
};

/**
 * A local MCP server, named with a character OpenCode replaces in the namespace it registers the
 * server's tools under. The TUI part matches that namespace to the server's name.
 */
const mcpServer = {
  name: "native.check",
  namespace: "native_check",
  tool: "native_check_echo",
  script: fileURLToPath(new URL("./mcp-stdio-server.mjs", import.meta.url)),
};

const packageDirectory = fileURLToPath(new URL("../", import.meta.url));
// scripts/native.mjs passes a directory it removes once this process has exited.
const root =
  process.env.NATIVE_CHECK_ROOT ??
  (await mkdtemp(join(tmpdir(), "opencode-tool-inspector-")));
const home = join(root, "home");
const project = join(root, "project");
const password = "native-test-only";

const env: NodeJS.ProcessEnv = {};
for (const [key, value] of Object.entries(process.env)) {
  if (
    [
      "path",
      // Windows processes need these to start.
      "systemroot",
      "systemdrive",
      "windir",
      "comspec",
      "pathext",
      "programdata",
      // A proxy the machine needs, where it has one.
      "https_proxy",
      "http_proxy",
      "ssl_cert_file",
      "node_extra_ca_certs",
    ].includes(key.toLowerCase())
  ) {
    env[key] = value;
  }
}
Object.assign(env, {
  HOME: home,
  USERPROFILE: home,
  XDG_CONFIG_HOME: join(root, "config"),
  XDG_DATA_HOME: join(root, "data"),
  XDG_STATE_HOME: join(root, "state"),
  XDG_CACHE_HOME: join(root, "cache"),
  // OpenCode's temporary root follows the system one, which is otherwise shared with the machine.
  TMPDIR: join(root, "tmp"),
  TEMP: join(root, "tmp"),
  TMP: join(root, "tmp"),
  npm_config_cache: join(root, "npm-cache"),
  OPENCODE_TEST_HOME: home,
  OPENCODE_DB: join(root, "db.sqlite"),
  OPENCODE_PASSWORD: password,
  // The server reaches nothing but this machine: no model list, no providers.
  OPENCODE_DISABLE_MODELS_FETCH: "1",
  OPENCODE_DISABLE_FILEWATCHER: "true",
  NO_PROXY: "localhost,127.0.0.1,::1",
  no_proxy: "localhost,127.0.0.1,::1",
});
// npm keeps the runner's own environment, with its proxy and registry settings.
const installEnv: NodeJS.ProcessEnv = {
  ...process.env,
  HOME: home,
  USERPROFILE: home,
  npm_config_cache: join(root, "npm-cache"),
};
for (const directory of [
  home,
  project,
  join(root, "tmp"),
  join(root, "config", "opencode"),
]) {
  await mkdir(directory, { recursive: true });
}

const run = async (
  command: string,
  args: string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv } = {},
): Promise<string> =>
  (
    await execute(command, args, {
      cwd: options.cwd ?? packageDirectory,
      env: options.env ?? installEnv,
      timeout: 180_000,
    })
  ).stdout;

const byVersion = (left: string, right: string) =>
  left.localeCompare(right, undefined, { numeric: true });

// OPENCODE_TEST_VERSION is floor (the default), latest-compatible or an exact version.
const wanted = process.env.OPENCODE_TEST_VERSION ?? "floor";
let version = wanted === "floor" ? floor : wanted;
if (wanted === "latest-compatible") {
  // The canonical release package decides which versions exist, not a platform artifact.
  const listed: unknown = JSON.parse(
    await run(process.execPath, [
      npm,
      "view",
      `@opencode/cli@${range}`,
      "version",
      "--json",
      "--prefer-online",
    ]),
  );
  const versions = (Array.isArray(listed) ? listed : [listed])
    .filter((item: unknown): item is string => typeof item === "string")
    .sort(byVersion);
  version = versions.at(-1) ?? "";
}
assert.match(version, /^\d+\.\d+\.\d+$/, `Unknown OpenCode version ${wanted}`);
assert.ok(
  byVersion(version, floor) >= 0,
  `OpenCode ${version} is below the supported floor ${floor}.`,
);

// The exact platform artifact, in a fresh prefix. A missing artifact fails the check.
const platformPackage = windows
  ? "@opencode/cli-windows-x64"
  : "@opencode/cli-linux-x64";
await run(process.execPath, [
  npm,
  "install",
  "--prefix",
  join(root, "host"),
  "--no-audit",
  "--no-fund",
  `${platformPackage}@${version}`,
]);
const binary = join(
  root,
  "host",
  "node_modules",
  platformPackage,
  "bin",
  windows ? "opencode.exe" : "opencode",
);
// OpenCode 2 prints its name before the version, as in "opencode v2.6.4".
const reported = (await run(binary, ["--version"], { env })).trim();
assert.equal(
  /^opencode v(\d+\.\d+\.\d+)$/.exec(reported)?.[1],
  version,
  `OpenCode --version printed ${JSON.stringify(reported)}`,
);

// The packed package, installed on its own: core is bundled in, and nothing but the host
// supplies its `effect` import.
const packed: unknown = JSON.parse(
  await run(process.execPath, [
    npm,
    "pack",
    "--ignore-scripts",
    "--json",
    "--pack-destination",
    root,
  ]),
);
const tarball =
  Array.isArray(packed) && isRecord(packed[0]) ? packed[0].filename : undefined;
assert.ok(typeof tarball === "string", "npm pack named no tarball.");
const installed = join(root, "installed");
await run(process.execPath, [
  npm,
  "install",
  "--prefix",
  installed,
  "--ignore-scripts",
  "--no-audit",
  "--no-fund",
  join(root, tarball),
]);
// OpenCode loads a local plugin from its package directory. The one `plugins` entry is how
// users load both parts.
const plugin = join(
  installed,
  "node_modules",
  "@lunchbox-labs",
  "opencode-tool-inspector",
);
await writeFile(
  join(root, "config", "opencode", "opencode.jsonc"),
  JSON.stringify({
    plugins: [plugin],
    mcp: {
      servers: {
        [mcpServer.name]: {
          type: "local",
          command: [process.execPath, mcpServer.script],
          protocol: "legacy",
        },
      },
    },
  }),
);

let logs = "";
let output = "";
// A foreground server, so the check owns the process and its output.
const child = spawn(
  binary,
  ["serve", "--hostname", "127.0.0.1", "--port", "0"],
  {
    cwd: project,
    env,
    stdio: ["ignore", "pipe", "pipe"],
    detached: !windows,
  },
);
child.stdout.on("data", (chunk: Buffer) => {
  output += chunk.toString();
  logs += chunk.toString();
});
child.stderr.on("data", (chunk: Buffer) => {
  logs += chunk.toString();
});
const exited = once(child, "exit");
// A failure to start is reported by the check, not as an unhandled rejection.
exited.catch(() => undefined);
const running = () => child.exitCode === null && child.signalCode === null;

async function stop(): Promise<void> {
  const { pid } = child;
  if (pid === undefined) {
    return;
  }
  const ended = exited.catch(() => undefined);
  for (const signal of ["SIGTERM", "SIGKILL"] as const) {
    if (!running()) {
      return;
    }
    if (windows) {
      await execute("taskkill", ["/pid", String(pid), "/T", "/F"], {
        timeout: 10_000,
      }).catch(() => undefined);
    } else {
      try {
        // The server's own process group, so nothing it started outlives it.
        process.kill(-pid, signal);
      } catch {
        // Already stopped.
      }
    }
    await Promise.race([ended, delay(5000, undefined, { ref: false })]);
  }
}

const authorization = `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`;
const locationQuery = new URLSearchParams({
  "location[directory]": project,
}).toString();

/** The server part's `tools` method through the host's HTTP route for plugin RPCs. */
async function callTools(base: string): Promise<{
  ok: boolean;
  text: string;
}> {
  const response = await fetch(
    `${base}/api/rpc/tool-inspector/tools?${locationQuery}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: authorization,
      },
      body: JSON.stringify({ input: {} }),
      signal: AbortSignal.timeout(60_000),
    },
  );
  return { ok: response.ok, text: await response.text() };
}

/** The host's MCP server list, which the TUI part reads with `client.mcp.list()`. */
async function listServers(base: string): Promise<unknown> {
  const response = await fetch(`${base}/api/mcp?${locationQuery}`, {
    headers: { Authorization: authorization },
    signal: AbortSignal.timeout(60_000),
  });
  const text = await response.text();
  assert.ok(
    response.ok,
    `GET /api/mcp answered ${String(response.status)}: ${text}`,
  );
  return JSON.parse(text);
}

/** The tools of an answer, by id, or nothing while the answer isn't a tool list. */
function toolsById(text: string): Map<string, Record<string, unknown>> {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return new Map();
  }
  const answer = isRecord(body) ? body.output : undefined;
  const tools = isRecord(answer) ? answer.tools : undefined;
  return new Map(
    (Array.isArray(tools) ? tools : [])
      .filter(isRecord)
      .flatMap((tool) =>
        typeof tool.id === "string" ? [[tool.id, tool] as const] : [],
      ),
  );
}

try {
  let url: string | undefined;
  for (let attempt = 0; attempt < 600 && url === undefined; attempt++) {
    url = /server listening on (https?:\/\/\S+)/.exec(output)?.[1];
    if (url === undefined) {
      assert.ok(running(), `OpenCode exited before it listened.\n${logs}`);
      await delay(100);
    }
  }
  assert.ok(url !== undefined, `OpenCode did not start.\n${logs}`);
  const base = url.replace(/\/$/, "");

  // The host loads plugins and registers its own tools after it starts to listen.
  let answer = { ok: false, text: "no answer" };
  let tools = new Map<string, Record<string, unknown>>();
  for (let attempt = 0; attempt < 150; attempt++) {
    assert.ok(running(), `OpenCode exited.\n${logs}`);
    answer = await callTools(base).catch((error: unknown) => ({
      ok: false,
      text: String(error),
    }));
    tools = toolsById(answer.ok ? answer.text : "");
    if (
      [...Object.keys(expected), mcpServer.tool].every((id) => tools.has(id))
    ) {
      break;
    }
    await delay(200);
  }
  const missing = [...Object.keys(expected), mcpServer.tool].filter(
    (id) => !tools.has(id),
  );
  assert.deepEqual(
    missing,
    [],
    `The tool-inspector RPC didn't list ${missing.join(", ")}. It listed: ${[...tools.keys()].join(", ")}. Last answer: ${answer.text.slice(0, 2000)}\n${logs}`,
  );

  // Every tool the host has registered is described, with none left unread.
  for (const [id, tool] of tools) {
    assert.equal(typeof tool.description, "string", `${id}: description`);
    assert.ok(
      typeof tool.permission === "string" && tool.permission !== "",
      `${id}: permission ${JSON.stringify(tool.permission)}`,
    );
    assert.equal(typeof tool.codeMode, "boolean", `${id}: codeMode`);
    assert.equal(
      tool.inputError,
      undefined,
      `${id}: its input wasn't converted`,
    );
    assert.ok(
      isRecord(tool.input),
      `${id}: input ${JSON.stringify(tool.input)}`,
    );
    assert.equal(
      tool.codeModeInputError,
      undefined,
      `${id}: its Code Mode input wasn't converted`,
    );
  }

  for (const [id, wants] of Object.entries(expected)) {
    const tool = tools.get(id);
    assert.ok(tool !== undefined);
    assert.ok(
      typeof tool.description === "string" && tool.description !== "",
      `${id}: description`,
    );
    assert.equal(tool.permission, wants.permission, `${id}: permission`);
    if (wants.codeMode !== undefined) {
      assert.equal(tool.codeMode, wants.codeMode, `${id}: codeMode`);
    }
    // The host's own Effect converted the input: an object schema with the tool's fields.
    const { input } = tool;
    assert.ok(isRecord(input), `${id}: input`);
    const shown = JSON.stringify(input);
    assert.equal(input.type, "object", `${id}: input ${shown}`);
    const { properties, required } = input;
    assert.ok(isRecord(properties), `${id}: input ${shown}`);
    for (const property of wants.properties) {
      assert.ok(
        isRecord(properties[property]),
        `${id}: no ${property} in ${shown}`,
      );
    }
    const requiredNames: unknown[] = Array.isArray(required) ? required : [];
    for (const property of wants.required) {
      assert.ok(
        requiredNames.includes(property),
        `${id}: ${property} isn't required in ${shown}`,
      );
    }
  }

  // The MCP server's tool carries the namespace that the host's server list lets the TUI part
  // match to the server.
  const echo = tools.get(mcpServer.tool);
  assert.ok(echo !== undefined);
  assert.equal(
    echo.namespace,
    mcpServer.namespace,
    `${mcpServer.tool}: namespace`,
  );
  assert.equal(
    echo.permission,
    mcpServer.tool,
    `${mcpServer.tool}: permission`,
  );
  assert.equal(echo.description, "Returns its text.");
  assert.deepEqual(echo.input, {
    type: "object",
    properties: { text: { type: "string" } },
    required: ["text"],
  });
  const servers: unknown = await listServers(base);
  const data = isRecord(servers) ? servers.data : undefined;
  assert.ok(Array.isArray(data), `GET /api/mcp: ${JSON.stringify(servers)}`);
  const entries: readonly unknown[] = data;
  const listed = entries.find(
    (server: unknown) => isRecord(server) && server.name === mcpServer.name,
  );
  assert.ok(isRecord(listed), `GET /api/mcp: ${JSON.stringify(servers)}`);
  assert.deepEqual(
    listed.status,
    { status: "connected" },
    `GET /api/mcp: ${JSON.stringify(listed)}`,
  );

  console.log(
    `PASS OpenCode ${version}: the server part listed ${String(tools.size)} tools over its RPC, with ${Object.keys(expected).join(", ")} as OpenCode declares them and ${mcpServer.tool} under the ${mcpServer.name} MCP server.`,
  );
} finally {
  await stop();
}
