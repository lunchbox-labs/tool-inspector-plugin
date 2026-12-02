import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";

const source = new URL("../src/", import.meta.url);

/** The packages a folder's files import, by file. */
async function imports(folder: string): Promise<[string, string[]][]> {
  const directory = new URL(folder, source);
  const files = (await readdir(directory, { withFileTypes: true })).filter(
    (entry) => entry.isFile() && entry.name.endsWith(".ts"),
  );
  return Promise.all(
    files.map(async (file): Promise<[string, string[]]> => {
      const code = await readFile(new URL(file.name, directory), "utf8");
      const specifiers = [
        ...code.matchAll(/\bfrom\s+"([^"]+)"/g),
        ...code.matchAll(/\bimport\(\s*"([^"]+)"\s*\)/g),
      ].map((match) => match[1]);
      return [`${folder}${file.name}`, specifiers];
    }),
  );
}

const external = (specifiers: string[]) =>
  specifiers.filter((specifier) => !specifier.startsWith("."));

test("the shared sources import no host package and neither API's adapter", async () => {
  const shared = await imports("./");
  assert.ok(shared.length > 0);
  for (const [file, specifiers] of shared) {
    assert.deepEqual(external(specifiers), [], file);
    for (const specifier of specifiers) {
      assert.doesNotMatch(specifier, /\/v[12]\//, file);
    }
  }
});

test("each API's adapter imports only its own host's packages and the shared sources", async () => {
  const allowed: Record<string, RegExp> = {
    "./v1/": /^(?:@kilocode\/plugin\/tui|@opentui\/core)$/,
    "./v2/": /^(?:@opencode\/plugin(?:\/(?:rpc|tui))?|@opentui\/core|effect)$/,
  };
  for (const [folder, packages] of Object.entries(allowed)) {
    const other = folder === "./v1/" ? "/v2/" : "/v1/";
    const adapter = await imports(folder);
    assert.ok(adapter.length > 0, folder);
    for (const [file, specifiers] of adapter) {
      for (const specifier of external(specifiers)) {
        assert.match(specifier, packages, file);
      }
      for (const specifier of specifiers) {
        assert.equal(specifier.includes(other), false, file);
      }
    }
  }
});
