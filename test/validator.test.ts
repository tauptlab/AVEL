import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { parseAvelJsonl } from "../src/jsonl.js";
import { validateRecord } from "../src/validator.js";

const exampleUrl = new URL("../../examples/camera.avel.jsonl", import.meta.url);

test("the camera example conforms to the AVEL 0.1 schema", () => {
  const result = parseAvelJsonl(readFileSync(exampleUrl, "utf8"));

  assert.equal(result.issues.length, 0);
  assert.equal(result.records.length, 10);
});

test("unknown top-level properties are rejected", () => {
  const result = validateRecord({
    avel: "0.1",
    kind: "stream",
    record_id: "rec:stream:test",
    stream_id: "cam:test",
    sequence: 0,
    event_time: "2026-07-27T00:00:00.000Z",
    producer: { name: "test", version: "1.0.0" },
    stream: { media_type: "video", clock: "utc" },
    unexpected: true,
  });

  assert.equal(result.valid, false);
  assert.ok(
    result.issues.some((issue) => issue.keyword === "unevaluatedProperties"),
  );
});

test("supersede requires a replacement record", () => {
  const result = validateRecord({
    avel: "0.1",
    kind: "revise",
    record_id: "rec:revision:test",
    stream_id: "cam:test",
    sequence: 2,
    event_time: "2026-07-27T00:00:02.000Z",
    producer: { name: "test", version: "1.0.0" },
    revision: {
      target_record_id: "rec:event:test",
      action: "supersede",
      reason: "A better assertion is available.",
    },
  });

  assert.equal(result.valid, false);
  assert.ok(result.issues.some((issue) => issue.keyword === "required"));
});

test("timestamps must be UTC", () => {
  const result = validateRecord({
    avel: "0.1",
    kind: "stream",
    record_id: "rec:stream:test",
    stream_id: "cam:test",
    sequence: 0,
    event_time: "2026-07-27T09:00:00+09:00",
    producer: { name: "test", version: "1.0.0" },
    stream: { media_type: "video", clock: "utc" },
  });

  assert.equal(result.valid, false);
  assert.ok(result.issues.some((issue) => issue.keyword === "pattern"));
});
