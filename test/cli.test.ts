import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const cliPath = fileURLToPath(new URL("../src/cli.js", import.meta.url));
const onvifExamplePath = fileURLToPath(
  new URL("../../examples/onvif-metadata.xml", import.meta.url),
);

test("import-onvif writes schema-ready JSONL to stdout", () => {
  const result = spawnSync(
    process.execPath,
    [
      cliPath,
      "import-onvif",
      onvifExamplePath,
      "--stream-id",
      "cam:onvif",
      "--source-uri",
      "rtsp://camera.example/onvif",
    ],
    { encoding: "utf8" },
  );

  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");
  const records = result.stdout
    .trim()
    .split(/\r?\n/u)
    .map((line) => JSON.parse(line) as { kind: string });
  assert.equal(records.length, 6);
  assert.deepEqual(
    records.map((record) => record.kind),
    ["stream", "evidence", "entity", "observe", "evidence", "observe"],
  );
});

test("import-onvif requires a stream identifier", () => {
  const result = spawnSync(
    process.execPath,
    [cliPath, "import-onvif", onvifExamplePath],
    { encoding: "utf8" },
  );

  assert.equal(result.status, 2);
  assert.match(result.stderr, /--stream-id is required/u);
});
