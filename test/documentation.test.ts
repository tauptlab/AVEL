import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));

test("README relative links resolve to checked-in files", () => {
  const readmePath = resolve(repositoryRoot, "README.md");
  const readme = readFileSync(readmePath, "utf8");
  const links = [...readme.matchAll(/\[[^\]]+\]\(([^)]+)\)/gu)]
    .map((match) => match[1])
    .filter((target): target is string => target !== undefined)
    .filter(
      (target) =>
        !target.startsWith("http://") &&
        !target.startsWith("https://") &&
        !target.startsWith("#"),
    )
    .map((target) => target.split("#", 1)[0])
    .filter((target): target is string => target !== undefined);

  assert.ok(links.length > 0);
  for (const link of links) {
    assert.equal(
      existsSync(resolve(dirname(readmePath), link)),
      true,
      `README link does not resolve: ${link}`,
    );
  }
});
