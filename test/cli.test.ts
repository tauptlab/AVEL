import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { validateRecord } from "../src/validator.js";

const cliPath = fileURLToPath(new URL("../src/cli.js", import.meta.url));
const onvifExamplePath = fileURLToPath(
  new URL("../../examples/onvif-metadata.xml", import.meta.url),
);
const openLabelExamplePath = fileURLToPath(
  new URL("../../examples/openlabel-camera.json", import.meta.url),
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

test("import-openlabel writes schema-ready JSONL to stdout", () => {
  const result = spawnSync(
    process.execPath,
    [
      cliPath,
      "import-openlabel",
      openLabelExamplePath,
      "--stream-id",
      "cam:openlabel",
    ],
    { encoding: "utf8" },
  );

  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");
  const records = result.stdout
    .trim()
    .split(/\r?\n/u)
    .map((line) => JSON.parse(line) as unknown);
  assert.equal(records.length, 6);
  for (const record of records) {
    assert.equal(validateRecord(record).valid, true);
  }
});

test("benchmark reports end-to-end OpenLABEL metrics", () => {
  const result = spawnSync(
    process.execPath,
    [
      cliPath,
      "benchmark",
      "openlabel",
      openLabelExamplePath,
      "--stream-id",
      "cam:benchmark",
      "--iterations",
      "2",
    ],
    { encoding: "utf8" },
  );

  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");
  const report = JSON.parse(result.stdout) as {
    format: string;
    iterations: number;
    semantics: { records: number };
    diagnostics: { schema_errors: number };
  };
  assert.equal(report.format, "openlabel");
  assert.equal(report.iterations, 2);
  assert.equal(report.semantics.records, 6);
  assert.equal(report.diagnostics.schema_errors, 0);
});

test("compare verifies equivalent ONVIF and OpenLABEL scenes", () => {
  const result = spawnSync(
    process.execPath,
    [
      cliPath,
      "compare",
      onvifExamplePath,
      openLabelExamplePath,
      "--stream-id",
      "cam:equivalent",
      "--width",
      "640",
      "--height",
      "480",
      "--iterations",
      "2",
    ],
    { encoding: "utf8" },
  );

  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");
  const report = JSON.parse(result.stdout) as {
    semantics: {
      equivalent: boolean;
      differences: string[];
    };
  };
  assert.equal(report.semantics.equivalent, true);
  assert.deepEqual(report.semantics.differences, []);
});
