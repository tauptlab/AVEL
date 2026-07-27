import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { convertOpenLabel } from "../src/adapters/openlabel.js";
import { AvelRuntime } from "../src/runtime.js";
import { validateRecord } from "../src/validator.js";

const exampleUrl = new URL(
  "../../examples/openlabel-camera.json",
  import.meta.url,
);

test("OpenLABEL frames convert into schema-valid AVEL state", () => {
  const result = convertOpenLabel(readFileSync(exampleUrl, "utf8"), {
    streamId: "cam:openlabel",
  });

  assert.deepEqual(result.diagnostics, []);
  assert.equal(result.records.length, 6);
  for (const record of result.records) {
    assert.equal(validateRecord(record).valid, true);
  }

  const stream = result.records.find((record) => record.kind === "stream");
  assert.equal(stream?.kind, "stream");
  if (stream?.kind === "stream") {
    assert.equal(stream.stream.width, 640);
    assert.equal(stream.stream.height, 480);
  }

  const firstObservation = result.records.find(
    (record) =>
      record.kind === "observe" &&
      record.attributes?.["openlabel/frame_number"] === 0,
  );
  assert.equal(firstObservation?.kind, "observe");
  if (firstObservation?.kind === "observe") {
    assert.deepEqual(firstObservation.geometry?.xywh, [20, 400, 80, 50]);
    assert.equal(firstObservation.confidence, 0.93);
    assert.equal(
      firstObservation.attributes?.["openlabel/class_label"],
      "Vehicle",
    );
  }

  const runtime = new AvelRuntime();
  runtime.applyAll(result.records);
  assert.deepEqual(runtime.snapshot().diagnostics, []);
});

test("OpenLABEL frame times can be derived from an origin and frame rate", () => {
  const input = JSON.stringify({
    openlabel: {
      metadata: { schema_version: "1.0.0" },
      objects: {
        0: { name: "car", type: "Car" },
      },
      frames: {
        25: { objects: { 0: {} } },
      },
    },
  });
  const result = convertOpenLabel(input, {
    streamId: "cam:derived",
    startTime: "2026-07-27T00:00:00Z",
    frameRate: 25,
  });

  assert.equal(
    result.diagnostics.some((issue) => issue.severity === "error"),
    false,
  );
  assert.equal(result.records[0]?.event_time, "2026-07-27T00:00:01.000Z");
  assert.equal(result.records.length, 4);
});

test("OpenLABEL rejects invalid JSON and unsupported schema versions", () => {
  const invalidJson = convertOpenLabel("{", {
    streamId: "cam:openlabel",
  });
  assert.equal(invalidJson.diagnostics[0]?.code, "invalid_json");

  const wrongVersion = convertOpenLabel(
    JSON.stringify({
      openlabel: {
        metadata: { schema_version: "0.3.0" },
      },
    }),
    { streamId: "cam:openlabel" },
  );
  assert.equal(
    wrongVersion.diagnostics[0]?.code,
    "unsupported_schema_version",
  );
});

test("invalid OpenLABEL adapter options fail before conversion", () => {
  const result = convertOpenLabel(
    readFileSync(exampleUrl, "utf8"),
    {
      streamId: "07 invalid",
      sequenceStart: -1,
      sourceUri: "camera.mp4",
      width: 0,
      height: 1.5,
      frameRate: 0,
      startTime: "not-a-time",
      producer: {
        name: "",
        version: "0.1.0",
      },
    },
  );

  assert.equal(result.records.length, 0);
  assert.deepEqual(
    new Set(result.diagnostics.map((issue) => issue.code)),
    new Set([
      "invalid_stream_id",
      "invalid_sequence_start",
      "invalid_source_uri",
      "invalid_width",
      "invalid_height",
      "invalid_frame_rate",
      "invalid_start_time",
      "invalid_producer",
    ]),
  );
});

test("multiple camera streams require an explicit OpenLABEL stream UID", () => {
  const input = JSON.stringify({
    openlabel: {
      metadata: { schema_version: "1.0.0" },
      streams: {
        left: { type: "camera" },
        right: { type: "camera" },
      },
      frames: {
        0: {
          frame_properties: {
            timestamp: "2026-07-27T00:00:00Z",
          },
        },
      },
    },
  });
  const ambiguous = convertOpenLabel(input, {
    streamId: "cam:openlabel",
  });
  assert.equal(ambiguous.records.length, 0);
  assert.equal(
    ambiguous.diagnostics[0]?.code,
    "ambiguous_camera_stream",
  );

  const selected = convertOpenLabel(input, {
    streamId: "cam:openlabel",
    streamUid: "right",
  });
  assert.equal(
    selected.diagnostics.some((issue) => issue.severity === "error"),
    false,
  );
  assert.equal(selected.records.length, 2);
});

test("long OpenLABEL vocabulary and names remain schema-valid", () => {
  const longValue = "vehicle".repeat(80);
  const input = JSON.stringify({
    openlabel: {
      metadata: { schema_version: "1.0.0" },
      objects: {
        0: { name: longValue, type: longValue },
      },
      frames: {
        0: {
          frame_properties: {
            timestamp: "2026-07-27T00:00:00Z",
          },
          objects: { 0: {} },
        },
      },
    },
  });
  const result = convertOpenLabel(input, {
    streamId: "cam:long",
  });

  for (const record of result.records) {
    assert.equal(validateRecord(record).valid, true);
  }
});
