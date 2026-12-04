import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const repository = "https://github.com/lunchbox-labs/tool-inspector-plugin";
const wikiDirectory = "docs/wiki";

async function markdownIn(directory) {
  const path = join(root, directory);
  if (!existsSync(path)) {
    return [];
  }
  return (await readdir(path, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
    .map((entry) => `${directory}/${entry.name}`)
    .sort();
}

const packageReadmes = (await readdir(join(root, "packages")))
  .map((name) => `packages/${name}/README.md`)
  .filter((path) => existsSync(join(root, path)));
const skillFiles = existsSync(join(root, ".agents/skills"))
  ? (await readdir(join(root, ".agents/skills"))).map(
      (name) => `.agents/skills/${name}/SKILL.md`,
    )
  : [];
const wikiPages = await markdownIn(wikiDirectory);
/** Pages users read, as opposed to the maintainers' Developer and Publishing pages. */
const userPages = [
  "README.md",
  ...packageReadmes,
  `${wikiDirectory}/Home.md`,
  `${wikiDirectory}/Usage.md`,
];
const repositoryDocuments = [
  "AGENTS.md",
  "README.md",
  ...packageReadmes,
  ...(await markdownIn("docs")),
  ...skillFiles,
].filter((path) => existsSync(join(root, path)));

const read = (path) => readFile(join(root, path), "utf8");

/** Text outside fenced code blocks, where Markdown links and headings live. */
function prose(text) {
  let fenced = false;
  return text
    .split("\n")
    .filter((line) => {
      if (line.startsWith("```")) {
        fenced = !fenced;
        return false;
      }
      return !fenced;
    })
    .join("\n");
}

function links(text) {
  const withoutCode = prose(text).replace(/`[^`\n]*`/g, "");
  return [...withoutCode.matchAll(/\]\(([^)\s]+)\)/g)].map((match) =>
    match[1].replace(/^<|>$/g, ""),
  );
}

/** GitHub's heading anchors: lower case, punctuation dropped, spaces as hyphens, repeats numbered. */
function anchors(text) {
  const seen = new Map();
  const result = new Set();
  for (const line of prose(text).split("\n")) {
    const heading = /^#{1,6} (.*)$/.exec(line)?.[1];
    if (heading === undefined) {
      continue;
    }
    const slug = heading
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\- _]/gu, "")
      .replaceAll(" ", "-");
    const count = seen.get(slug) ?? 0;
    seen.set(slug, count + 1);
    result.add(count === 0 ? slug : `${slug}-${count}`);
  }
  return result;
}

async function assertAnchor(path, anchor, from) {
  if (anchor === undefined || !path.endsWith(".md")) {
    return;
  }
  assert.ok(
    anchors(await read(path)).has(anchor),
    `${from} links to #${anchor}, which ${path} has no heading for`,
  );
}

/** Where a link to this repository on GitHub points in the checkout, or undefined for any other link. */
function repositoryTarget(target) {
  const file = new RegExp(
    `^${repository}/(?:blob|tree)/main/([^#?]+)(?:#(.+))?$`,
  ).exec(target);
  if (file) {
    return { path: decodeURIComponent(file[1]), anchor: file[2] };
  }
  const wiki = new RegExp(`^${repository}/wiki(?:/([^#?]+))?(?:#(.+))?$`).exec(
    target,
  );
  if (wiki) {
    return {
      path: `${wikiDirectory}/${wiki[1] ?? "Home"}.md`,
      anchor: wiki[2],
    };
  }
  return undefined;
}

test("links to this repository's files and wiki pages point at files that exist", async () => {
  for (const document of [...repositoryDocuments, ...wikiPages]) {
    for (const target of links(await read(document))) {
      const local = repositoryTarget(target);
      if (local === undefined) {
        continue;
      }
      assert.ok(
        existsSync(join(root, local.path)),
        `${document} links to ${target}, but ${local.path} doesn't exist`,
      );
      await assertAnchor(local.path, local.anchor, document);
    }
  }
});

test("relative links outside the wiki point at files and headings that exist", async () => {
  for (const document of repositoryDocuments) {
    if (document.startsWith(`${wikiDirectory}/`)) {
      continue;
    }
    for (const target of links(await read(document))) {
      if (/^[a-z]+:/i.test(target)) {
        continue;
      }
      const [path, anchor] = target.split("#");
      const resolved =
        path === ""
          ? document
          : relative(root, join(root, dirname(document), path));
      assert.ok(
        existsSync(join(root, resolved)),
        `${document} links to ${target}, but ${resolved} doesn't exist`,
      );
      await assertAnchor(resolved, anchor, document);
    }
  }
});

test("wiki pages link each other by page name and every page is in the sidebar", async () => {
  // The Wiki workflow publishes each docs/wiki file as a page named after it, so a link names
  // the page, as in [Usage](Usage), and paths into the repository don't resolve there.
  const pageNames = new Set(
    wikiPages.map((path) => path.slice(wikiDirectory.length + 1, -3)),
  );
  for (const document of wikiPages) {
    for (const target of links(await read(document))) {
      if (/^[a-z]+:/i.test(target)) {
        continue;
      }
      const [page, anchor] = target.split("#");
      const path =
        page === ""
          ? document
          : `${wikiDirectory}/${decodeURIComponent(page)}.md`;
      assert.ok(
        page === "" || pageNames.has(decodeURIComponent(page)),
        `${document} links to ${target}; link wiki pages by name, as in [Usage](Usage), and other files by their GitHub URL`,
      );
      await assertAnchor(path, anchor, document);
    }
  }
  const sidebar = links(await read(`${wikiDirectory}/_Sidebar.md`));
  for (const page of pageNames) {
    if (!page.startsWith("_")) {
      assert.ok(sidebar.includes(page), `_Sidebar.md doesn't list ${page}`);
    }
  }
});

test("installation examples on user pages name packages without a version", async () => {
  for (const page of userPages) {
    assert.doesNotMatch(
      await read(page),
      /@lunchbox-labs\/[\w-]+@\d/,
      `${page} pins a version in an installation example`,
    );
  }
});

test("every repository file and symbol the state machines document names exists", async (t) => {
  const document = "docs/state-machines.md";
  if (!existsSync(join(root, document))) {
    t.skip(`no ${document}`);
    return;
  }
  const lines = (await read(document)).split("\n");
  for (const [index, line] of lines.entries()) {
    const where = `${document}:${index + 1}`;
    for (const match of line.matchAll(/`(packages\/[\w./-]+)`/g)) {
      // OpenCode's own source has a packages/ folder too.
      const upstream = /OpenCode's source|upstream/.test(line);
      assert.ok(
        upstream || existsSync(join(root, match[1])),
        `${where} names ${match[1]}, which doesn't exist`,
      );
    }
    for (const match of line.matchAll(
      /`([A-Za-z_$][\w$]*)` in `(packages\/[\w./-]+\.ts)`/g,
    )) {
      const [, symbol, path] = match;
      assert.match(
        await read(path),
        new RegExp(`\\b${symbol.replaceAll("$", "\\$")}\\b`),
        `${where} says ${symbol} is in ${path}, which doesn't mention it`,
      );
    }
  }
});
