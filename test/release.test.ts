import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const verifierPath = fileURLToPath(
  new URL("../../scripts/verify-release-tag.mjs", import.meta.url),
);

test("release tag verifier accepts the package version", () => {
  const result = spawnSync(
    process.execPath,
    [verifierPath, "v0.1.0"],
    { encoding: "utf8" },
  );

  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");
  const report = JSON.parse(result.stdout) as {
    version: string;
    tag: string;
    changelog: string;
    lockfile: string;
  };
  assert.deepEqual(report, {
    package: "avel-lang",
    version: "0.1.0",
    tag: "v0.1.0",
    changelog: "passed",
    lockfile: "passed",
  });
});

test("release tag verifier rejects version drift", () => {
  const result = spawnSync(
    process.execPath,
    [verifierPath, "v0.1.1"],
    { encoding: "utf8" },
  );

  assert.notEqual(result.status, 0);
  assert.match(
    result.stderr,
    /release tag must match package version \(v0\.1\.0\)/u,
  );
});
