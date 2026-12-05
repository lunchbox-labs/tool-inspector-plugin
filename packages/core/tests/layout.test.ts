import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";

const packages = new URL("../../", import.meta.url);

/**
 * What each file of a package folder imports or requires, by file, and with `urls` the paths it
 * builds module URLs from, as tests do for their module hooks.
 */
async function imports(
  folder: string,
  urls = false,
): Promise<[string, string[]][]> {
  const directory = new URL(`${folder}/`, packages);
  const files = (await readdir(directory, { withFileTypes: true })).filter(
    (entry) => entry.isFile() && /\.(?:ts|mjs)$/.test(entry.name),
  );
  assert.ok(files.length > 0, folder);
  return Promise.all(
    files.map(async (file): Promise<[string, string[]]> => {
      const code = await readFile(new URL(file.name, directory), "utf8");
      const specifiers = [
        ...code.matchAll(/\bfrom\s+"([^"]+)"/g),
        ...code.matchAll(/^\s*import\s+"([^"]+)"/gm),
        ...code.matchAll(/\b(?:import|require)\(\s*"([^"]+)"\s*\)/g),
        ...(urls ? code.matchAll(/\bnew URL\(\s*"([^"]+)"/g) : []),
      ].map((match) => match[1]);
      return [`${folder}/${file.name}`, specifiers];
    }),
  );
}

/** A relative import that stays in the importing file's folder. */
const sibling = /^\.\/[\w-]+\.ts$/;

const hosts: Record<string, { own: RegExp; other: RegExp }> = {
  kilo: {
    own: /^(?:@lunchbox-labs\/tool-inspector-core|@kilocode\/plugin\/tui|@opentui\/core)$/,
    other: /^@opencode\/|\/opencode\/|opencode-tool-inspector/,
  },
  opencode: {
    own: /^(?:@lunchbox-labs\/tool-inspector-core|@opencode\/plugin(?:\/(?:rpc|tui))?|@opentui\/core|effect)$/,
    other: /^@kilocode\/|\/kilo\/|kilo-tool-inspector/,
  },
};

test("core imports no package, and its tests only Node and core itself", async () => {
  for (const [file, specifiers] of await imports("core/src")) {
    for (const specifier of specifiers) {
      assert.match(
        specifier,
        sibling,
        `${file} imports ${specifier}. Core imports no package, so each host package can bundle it and declare no dependencies: put code that needs a package in that host's package. If core needs a runtime dependency all the same, add it to each host package's dependencies and to deps.onlyImport in both tsdown.config.ts files, and update this test and the host packages' baseline and package tests.`,
      );
    }
  }
  for (const [file, specifiers] of await imports("core/tests")) {
    for (const specifier of specifiers) {
      assert.match(specifier, /^(?:node:|\.\/|\.\.\/src\/)/, file);
    }
  }
});

test("each host package imports only core, its own host's packages and its own modules", async () => {
  for (const [name, { own }] of Object.entries(hosts)) {
    for (const [file, specifiers] of await imports(`${name}/src`)) {
      for (const specifier of specifiers) {
        assert.match(
          specifier,
          specifier.startsWith(".") ? sibling : own,
          file,
        );
      }
    }
  }
});

test("no host package's tests import the other host's packages or files", async () => {
  for (const [name, { other }] of Object.entries(hosts)) {
    for (const [file, specifiers] of await imports(`${name}/tests`, true)) {
      for (const specifier of specifiers) {
        assert.doesNotMatch(specifier, other, file);
      }
    }
  }
});
