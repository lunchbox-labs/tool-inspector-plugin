import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const root = new URL("../", import.meta.url);
const readJson = async (path) =>
  JSON.parse(await readFile(new URL(path, root), "utf8"));

test("every workspace package has the one version the release publishes, in its manifest and the lockfile", async () => {
  const { workspaces } = await readJson("package.json");
  const lock = await readJson("package-lock.json");
  const versions = new Map();
  for (const workspace of workspaces) {
    const { version } = await readJson(`${workspace}/package.json`);
    versions.set(workspace, version);
    assert.equal(
      lock.packages[workspace]?.version,
      version,
      `package-lock.json has another version of ${workspace}: run npm install`,
    );
  }
  assert.equal(
    new Set(versions.values()).size,
    1,
    `The host packages are released together, and core is kept at their version: ${JSON.stringify(Object.fromEntries(versions))}`,
  );
});
