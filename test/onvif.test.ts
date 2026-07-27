import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  OnvifAvelAdapter,
  convertOnvifMetadata,
} from "../src/adapters/onvif.js";
import { AvelRuntime } from "../src/runtime.js";
import { validateRecord } from "../src/validator.js";

const exampleUrl = new URL(
  "../../examples/onvif-metadata.xml",
  import.meta.url,
);

test("ONVIF frames convert into schema-valid AVEL state", () => {
  const result = convertOnvifMetadata(readFileSync(exampleUrl, "utf8"), {
    streamId: "cam:onvif",
    sourceUri: "rtsp://camera.example/onvif",
  });

  assert.deepEqual(result.diagnostics, []);
  assert.equal(result.records.length, 6);
  for (const record of result.records) {
    assert.equal(validateRecord(record).valid, true);
  }

  const runtime = new AvelRuntime();
  runtime.applyAll(result.records);
  const snapshot = runtime.snapshot();

  assert.deepEqual(snapshot.diagnostics, []);
  assert.equal(
    snapshot.entities["onvif:cam:onvif:object:22"]?.type,
    "vehicle",
  );
  assert.deepEqual(
    snapshot.observations["onvif:cam:onvif:object:22"]?.geometry?.xywh,
    [0.0625, 0.791667, 0.125, 0.125],
  );
  assert.equal(
    snapshot.observations["onvif:cam:onvif:object:22"]?.attributes?.[
      "onvif/class_label"
    ],
    "Car",
  );
  assert.equal(
    snapshot.observations["onvif:cam:onvif:object:22"]?.attributes?.[
      "onvif/idle"
    ],
    true,
  );
});

test("the stateful adapter emits stream and entity declarations once", () => {
  const adapter = new OnvifAvelAdapter({ streamId: "cam:onvif" });
  const xml = readFileSync(exampleUrl, "utf8");
  const first = adapter.convert(xml);
  const second = adapter.convert(xml);

  assert.equal(first.records.filter((record) => record.kind === "stream").length, 1);
  assert.equal(first.records.filter((record) => record.kind === "entity").length, 1);
  assert.equal(second.records.filter((record) => record.kind === "stream").length, 0);
  assert.equal(second.records.filter((record) => record.kind === "entity").length, 0);

  const sequences = [...first.records, ...second.records].map(
    (record) => record.sequence,
  );
  assert.deepEqual(sequences, [...sequences].sort((left, right) => left - right));
  assert.equal(new Set(sequences).size, sequences.length);
});

test("malformed XML returns a diagnostic without records", () => {
  const result = convertOnvifMetadata("<Frame>", {
    streamId: "cam:onvif",
  });

  assert.equal(result.records.length, 0);
  assert.equal(result.diagnostics[0]?.code, "invalid_xml");
  assert.equal(result.diagnostics[0]?.severity, "error");
});

test("invalid adapter options fail before conversion", () => {
  const result = convertOnvifMetadata(
    readFileSync(exampleUrl, "utf8"),
    {
      streamId: "07 invalid",
      sequenceStart: -1,
      producer: {
        name: "",
        version: "0.1.0",
      },
    },
  );

  assert.equal(result.records.length, 0);
  assert.ok(
    result.diagnostics.some((issue) => issue.code === "invalid_stream_id"),
  );
  assert.ok(
    result.diagnostics.some(
      (issue) => issue.code === "invalid_sequence_start",
    ),
  );
  assert.ok(
    result.diagnostics.some((issue) => issue.code === "invalid_producer"),
  );
});

test("composed identifiers remain valid and distinct for hostile object IDs", () => {
  const streamId = `camera:${"a".repeat(120)}`;
  const xml = `<MetadataStream>
    <Frame UtcTime="2026-07-27T03:03:14.220Z">
      <Object ObjectId="cart/a">
        <Appearance><Class><Type Likelihood="1.7">Vehicle</Type></Class></Appearance>
      </Object>
      <Object ObjectId="cart?a"><Appearance /></Object>
    </Frame>
  </MetadataStream>`;
  const result = convertOnvifMetadata(xml, { streamId });

  assert.equal(
    result.diagnostics.some(
      (issue) => issue.code === "invalid_class_likelihood",
    ),
    true,
  );
  assert.equal(result.records.length, 6);
  for (const record of result.records) {
    assert.equal(validateRecord(record).valid, true);
  }

  const entityIds = result.records
    .filter((record) => record.kind === "entity")
    .map((record) => record.entity.entity_id);
  assert.equal(new Set(entityIds).size, 2);

  const vehicleObservation = result.records.find(
    (record) =>
      record.kind === "observe" &&
      record.attributes?.["onvif/object_id"] === "cart/a",
  );
  assert.equal(vehicleObservation?.kind, "observe");
  if (vehicleObservation?.kind === "observe") {
    assert.equal(vehicleObservation.confidence, undefined);
  }
});
