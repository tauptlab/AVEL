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
const avelExamplePath = fileURLToPath(
  new URL("../../examples/camera.avel.jsonl", import.meta.url),
);
const evaluationCorpusPath = fileURLToPath(
  new URL("../../evaluation/corpus-v0.1.json", import.meta.url),
);

test("help and invalid commands have stable exit semantics", () => {
  const help = spawnSync(process.execPath, [cliPath], { encoding: "utf8" });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /AVEL 0\.1 reference CLI/u);

  const invalid = spawnSync(process.execPath, [cliPath, "unknown"], {
    encoding: "utf8",
  });
  assert.equal(invalid.status, 2);
  assert.match(invalid.stdout, /Usage:/u);
});

test("validate and inspect expose the JSONL runtime contract", () => {
  const validation = spawnSync(
    process.execPath,
    [cliPath, "validate", avelExamplePath],
    { encoding: "utf8" },
  );
  assert.equal(validation.status, 0);
  assert.equal(validation.stderr, "");
  assert.match(
    validation.stdout,
    /AVEL 0\.1: 10 valid record\(s\), 0 error\(s\), 0 warning\(s\)\./u,
  );

  const inspection = spawnSync(
    process.execPath,
    [cliPath, "inspect", avelExamplePath],
    { encoding: "utf8" },
  );
  assert.equal(inspection.status, 0);
  assert.equal(inspection.stderr, "");
  const snapshot = JSON.parse(inspection.stdout) as {
    record_count: number;
    events: Record<string, { status: string }>;
  };
  assert.equal(snapshot.record_count, 10);
  assert.equal(snapshot.events["event:fall:1"]?.status, "retracted");
});

test("validate reports unreadable input without a stack trace", () => {
  const result = spawnSync(
    process.execPath,
    [cliPath, "validate", `${avelExamplePath}.missing`],
    { encoding: "utf8" },
  );

  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /Unable to read/u);
  assert.doesNotMatch(result.stderr, /\n\s+at /u);
});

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

test("import-openlabel validates required and numeric options", () => {
  const missingStream = spawnSync(
    process.execPath,
    [cliPath, "import-openlabel", openLabelExamplePath],
    { encoding: "utf8" },
  );
  assert.equal(missingStream.status, 2);
  assert.match(missingStream.stderr, /--stream-id is required/u);

  const invalidWidth = spawnSync(
    process.execPath,
    [
      cliPath,
      "import-openlabel",
      openLabelExamplePath,
      "--stream-id",
      "cam:openlabel",
      "--width",
      "wide",
    ],
    { encoding: "utf8" },
  );
  assert.equal(invalidWidth.status, 2);
  assert.match(invalidWidth.stderr, /--width.*must be numeric/u);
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

test("benchmark rejects unsupported formats and iteration counts", () => {
  const unknownFormat = spawnSync(
    process.execPath,
    [
      cliPath,
      "benchmark",
      "custom",
      openLabelExamplePath,
      "--stream-id",
      "cam:benchmark",
    ],
    { encoding: "utf8" },
  );
  assert.equal(unknownFormat.status, 2);
  assert.match(unknownFormat.stderr, /Unknown benchmark format "custom"/u);

  const invalidIterations = spawnSync(
    process.execPath,
    [
      cliPath,
      "benchmark",
      "openlabel",
      openLabelExamplePath,
      "--stream-id",
      "cam:benchmark",
      "--iterations",
      "0",
    ],
    { encoding: "utf8" },
  );
  assert.equal(invalidIterations.status, 2);
  assert.match(
    invalidIterations.stderr,
    /--iterations must be an integer between 1 and 10000/u,
  );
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

test("evaluate scores the versioned gold corpus and enforces its gates", () => {
  const result = spawnSync(
    process.execPath,
    [
      cliPath,
      "evaluate",
      evaluationCorpusPath,
      "--iterations",
      "1",
    ],
    { encoding: "utf8" },
  );

  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");
  const report = JSON.parse(result.stdout) as {
    avel_eval: string;
    evidence_level: string;
    summary: {
      passed: boolean;
      scenarios: number;
      gold_observations: number;
    };
  };
  assert.equal(report.avel_eval, "0.1");
  assert.equal(report.evidence_level, "E1");
  assert.equal(report.summary.passed, true);
  assert.equal(report.summary.scenarios, 4);
  assert.equal(report.summary.gold_observations, 16);
});

test("evaluate rejects invalid iteration counts", () => {
  const result = spawnSync(
    process.execPath,
    [
      cliPath,
      "evaluate",
      evaluationCorpusPath,
      "--iterations",
      "0",
    ],
    { encoding: "utf8" },
  );

  assert.equal(result.status, 2);
  assert.match(
    result.stderr,
    /--iterations must be an integer between 1 and 10000/u,
  );
});
