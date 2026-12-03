import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";

const packages = new URL("../../", import.meta.url);

/** What each source file of a package imports, by file. */
async function imports(name: string): Promise<[string, string[]][]> {
  const source = new URL(`${name}/src/`, packages);
  const files = (await readdir(source, { withFileTypes: true })).filter(
    (entry) => entry.isFile() && entry.name.endsWith(".ts"),
  );
  assert.ok(files.length > 0, name);
  return Promise.all(
    files.map(async (file): Promise<[string, string[]]> => {
      const code = await readFile(new URL(file.name, source), "utf8");
      const specifiers = [
        ...code.matchAll(/\bfrom\s+"([^"]+)"/g),
        ...code.matchAll(/\bimport\(\s*"([^"]+)"\s*\)/g),
      ].map((match) => match[1]);
      return [`${name}/src/${file.name}`, specifiers];
    }),
  );
}

/** A relative import that stays in the importing file's folder. */
const sibling = /^\.\/[\w-]+\.ts$/;

test("core imports no package, only its own modules", async () => {
  for (const [file, specifiers] of await imports("core")) {
    for (const specifier of specifiers) {
      assert.match(specifier, sibling, file);
    }
  }
});

test("each host package imports only core, its own host's packages and its own modules", async () => {
  const allowed: Record<string, RegExp> = {
    kilo: /^(?:@lunchbox-labs\/tool-inspector-core|@kilocode\/plugin\/tui|@opentui\/core)$/,
    opencode:
      /^(?:@lunchbox-labs\/tool-inspector-core|@opencode\/plugin(?:\/(?:rpc|tui))?|@opentui\/core|effect)$/,
  };
  for (const [name, external] of Object.entries(allowed)) {
    for (const [file, specifiers] of await imports(name)) {
      for (const specifier of specifiers) {
        assert.match(
          specifier,
          specifier.startsWith(".") ? sibling : external,
          file,
        );
      }
    }
  }
});
