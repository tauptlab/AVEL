import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const repositoryRoot = resolve(import.meta.dirname, "..");
const manifest = JSON.parse(
  readFileSync(resolve(repositoryRoot, "package.json"), "utf8"),
);
const lockfile = JSON.parse(
  readFileSync(resolve(repositoryRoot, "package-lock.json"), "utf8"),
);
const changelog = readFileSync(
  resolve(repositoryRoot, "CHANGELOG.md"),
  "utf8",
);

const suppliedTag = process.argv[2] ?? process.env.GITHUB_REF_NAME;
if (suppliedTag === undefined || suppliedTag.length === 0) {
  throw new Error(
    "A release tag is required as an argument or GITHUB_REF_NAME.",
  );
}

const expectedTag = `v${manifest.version}`;
assert.equal(
  suppliedTag,
  expectedTag,
  `release tag must match package version (${expectedTag})`,
);
assert.equal(
  lockfile.version,
  manifest.version,
  "package-lock.json version must match package.json",
);
assert.equal(
  lockfile.packages?.[""]?.version,
  manifest.version,
  "package-lock.json root package version must match package.json",
);

const escapedVersion = manifest.version.replace(
  /[.*+?^${}()|[\]\\]/gu,
  "\\$&",
);
assert.match(
  changelog,
  new RegExp(
    `^## \\[${escapedVersion}\\] - \\d{4}-\\d{2}-\\d{2}$`,
    "mu",
  ),
  `CHANGELOG.md must contain a dated ${manifest.version} release section`,
);

console.log(
  JSON.stringify(
    {
      package: manifest.name,
      version: manifest.version,
      tag: suppliedTag,
      changelog: "passed",
      lockfile: "passed",
    },
    null,
    2,
  ),
);
