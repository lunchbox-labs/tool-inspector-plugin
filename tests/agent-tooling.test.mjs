import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { basename } from "node:path";
import { test } from "node:test";
import { parse as parseYaml } from "yaml";

// The layout of contributor procedures and reviewer roles from the shared agent tooling
// conventions (lunchbox-labs/.github agent-guidance/agent-tooling.md): one canonical
// .agents/skills/<procedure>/SKILL.md, a .claude/skills forwarder for each, and one thin adapter
// per tool for each named role. Each tool picks a role by its description, so the copies must
// stay identical.

const root = new URL("../", import.meta.url);

const forwarderBody = (procedure) =>
  `Read \`.agents/skills/${procedure}/SKILL.md\` from the repository root and follow it.`;
const adapterBody = (procedure) =>
  `${forwarderBody(procedure)} Report findings without editing files.`;
const adapterPattern =
  /^Read `\.agents\/skills\/([\w-]+)\/SKILL\.md` from the repository root and follow it\. Report findings without editing files\.$/;
const readOnlyOpenCode = {
  "*": "deny",
  read: "allow",
  glob: "allow",
  grep: "allow",
  list: "allow",
};

async function listed(path, matches) {
  const directory = new URL(path, root);
  if (!existsSync(directory)) {
    return [];
  }
  return (await readdir(directory, { withFileTypes: true }))
    .filter(matches)
    .map((entry) => entry.name)
    .sort();
}

/** A Markdown file's YAML front matter and the text after it. */
async function frontMatter(path) {
  const text = await readFile(new URL(path, root), "utf8");
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  assert.ok(match, `${path} starts with YAML front matter`);
  return { data: parseYaml(match[1]), body: match[2].trim() };
}

/** The keys of a Codex agent file, which uses only basic and multi-line basic strings. */
async function codexAgent(path) {
  const text = await readFile(new URL(path, root), "utf8");
  const values = {};
  for (const match of text.matchAll(
    /^(\w+) = (?:"""\n([\s\S]*?)"""|"((?:[^"\\]|\\.)*)")$/gm,
  )) {
    values[match[1]] = match[2] ?? JSON.parse(`"${match[3]}"`);
  }
  return values;
}

const procedures = await listed(".agents/skills/", (entry) =>
  entry.isDirectory(),
);
const canonical = new Map(
  await Promise.all(
    procedures.map(async (procedure) => [
      procedure,
      await frontMatter(`.agents/skills/${procedure}/SKILL.md`),
    ]),
  ),
);

/** The canonical description of the procedure an adapter's body points at. */
function procedureOf(path, body) {
  const procedure = adapterPattern.exec(body)?.[1];
  assert.ok(
    procedure !== undefined,
    `${path} must only say: ${adapterBody("<procedure>")}`,
  );
  assert.ok(
    canonical.has(procedure),
    `${path} points at .agents/skills/${procedure}/SKILL.md, which doesn't exist`,
  );
  return procedure;
}

test("CLAUDE.md only loads AGENTS.md", async (t) => {
  if (!existsSync(new URL("CLAUDE.md", root))) {
    t.skip("no CLAUDE.md");
    return;
  }
  assert.equal(
    await readFile(new URL("CLAUDE.md", root), "utf8"),
    "@AGENTS.md\n",
    "Keep instructions in AGENTS.md; CLAUDE.md contains only @AGENTS.md",
  );
});

test("AGENTS.md links the shared Lunchbox Labs standards", async () => {
  const instructions = await readFile(new URL("AGENTS.md", root), "utf8");
  for (const page of [
    "common",
    "workflows",
    "npm-packages",
    "agent-tooling",
    "state-machines",
  ]) {
    assert.ok(
      instructions.includes(
        `](https://github.com/lunchbox-labs/.github/blob/main/agent-guidance/${page}.md)`,
      ),
      `The org's shared standards apply here and GitHub doesn't load them: keep AGENTS.md's link to agent-guidance/${page}.md`,
    );
  }
});

test("each canonical skill names itself and has a Claude Code forwarder with the same description", async () => {
  for (const [procedure, { data, body }] of canonical) {
    const path = `.agents/skills/${procedure}/SKILL.md`;
    assert.equal(data.name, procedure, `${path} name`);
    assert.equal(typeof data.description, "string", `${path} description`);
    assert.notEqual(body, "", `${path} has a procedure`);
    const forwarder = `.claude/skills/${procedure}/SKILL.md`;
    assert.ok(
      existsSync(new URL(forwarder, root)),
      `Claude Code reads skills from .claude/skills: add ${forwarder}`,
    );
  }
  for (const procedure of await listed(".claude/skills/", (entry) =>
    entry.isDirectory(),
  )) {
    const path = `.claude/skills/${procedure}/SKILL.md`;
    const { data, body } = await frontMatter(path);
    assert.ok(
      canonical.has(procedure),
      `${path} forwards to .agents/skills/${procedure}/SKILL.md, which doesn't exist`,
    );
    assert.deepEqual(
      data,
      canonical.get(procedure).data,
      `${path} must have the canonical skill's name and description`,
    );
    assert.equal(body, forwarderBody(procedure), `${path} body`);
  }
});

test("each reviewer role has a read-only adapter for Codex, Claude Code and OpenCode with its procedure's description", async () => {
  const adapters = {
    claude: await listed(".claude/agents/", (entry) =>
      entry.name.endsWith(".md"),
    ),
    codex: await listed(".codex/agents/", (entry) =>
      entry.name.endsWith(".toml"),
    ),
    opencode: await listed(".opencode/agents/", (entry) =>
      entry.name.endsWith(".md"),
    ),
  };
  const roles = new Set(
    Object.values(adapters)
      .flat()
      .map((file) => basename(file).replace(/\.(?:md|toml)$/, "")),
  );
  for (const role of roles) {
    for (const [tool, files] of Object.entries(adapters)) {
      assert.ok(
        files.some((file) => file.startsWith(`${role}.`)),
        `Role ${role} has no ${tool} adapter`,
      );
    }

    const claudePath = `.claude/agents/${role}.md`;
    const claude = await frontMatter(claudePath);
    const procedure = procedureOf(claudePath, claude.body);
    const { description } = canonical.get(procedure).data;
    assert.deepEqual(
      claude.data,
      { name: role, description, tools: "Read, Glob, Grep" },
      claudePath,
    );

    const codexPath = `.codex/agents/${role}.toml`;
    const codex = await codexAgent(codexPath);
    assert.equal(
      procedureOf(codexPath, codex.developer_instructions?.trim() ?? ""),
      procedure,
      codexPath,
    );
    assert.equal(codex.name, role, `${codexPath} name`);
    assert.equal(codex.description, description, `${codexPath} description`);

    const opencodePath = `.opencode/agents/${role}.md`;
    const opencode = await frontMatter(opencodePath);
    assert.equal(
      procedureOf(opencodePath, opencode.body),
      procedure,
      opencodePath,
    );
    assert.deepEqual(
      opencode.data,
      { description, mode: "subagent", permission: readOnlyOpenCode },
      opencodePath,
    );
  }
});
