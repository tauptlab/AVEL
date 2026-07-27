import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { parseAvelJsonl } from "../src/jsonl.js";
import { AvelRuntime } from "../src/runtime.js";
import type {
  EntityRecord,
  EventRecord,
  EvidenceRecord,
  RevisionRecord,
  StreamRecord,
} from "../src/types.js";

const exampleUrl = new URL("../../examples/camera.avel.jsonl", import.meta.url);

const producer = { name: "test", version: "1.0.0" };

function streamRecord(): StreamRecord {
  return {
    avel: "0.1",
    kind: "stream",
    record_id: "rec:stream:test",
    stream_id: "cam:test",
    sequence: 0,
    event_time: "2026-07-27T00:00:00.000Z",
    producer,
    stream: { media_type: "video", clock: "utc" },
  };
}

function entityRecord(): EntityRecord {
  return {
    avel: "0.1",
    kind: "entity",
    record_id: "rec:entity:p1",
    stream_id: "cam:test",
    sequence: 1,
    event_time: "2026-07-27T00:00:01.000Z",
    producer,
    entity: { entity_id: "person:p1", type: "person" },
  };
}

function evidenceRecord(): EvidenceRecord {
  return {
    avel: "0.1",
    kind: "evidence",
    record_id: "rec:evidence:clip1",
    stream_id: "cam:test",
    sequence: 2,
    event_time: "2026-07-27T00:00:02.000Z",
    producer,
    evidence: {
      evidence_id: "evidence:clip1",
      media_type: "video_clip",
      uri: "file:///clip1.mp4",
    },
  };
}

function eventRecord(): EventRecord {
  return {
    avel: "0.1",
    kind: "event",
    record_id: "rec:event:fall1",
    stream_id: "cam:test",
    sequence: 3,
    event_time: "2026-07-27T00:00:03.000Z",
    producer,
    event: {
      event_id: "event:fall1",
      type: "possible_fall",
      phase: "start",
      status: "tentative",
      participants: { subject: "person:p1" },
    },
    confidence: 0.6,
    evidence: ["evidence:clip1"],
  };
}

function revisionRecord(): RevisionRecord {
  return {
    avel: "0.1",
    kind: "revise",
    record_id: "rec:revise:fall1",
    stream_id: "cam:test",
    sequence: 4,
    event_time: "2026-07-27T00:00:04.000Z",
    producer,
    revision: {
      target_record_id: "rec:event:fall1",
      action: "retract",
      reason: "No fall occurred.",
    },
  };
}

test("the runtime projects the example and preserves a retraction", () => {
  const parsed = parseAvelJsonl(readFileSync(exampleUrl, "utf8"));
  const runtime = new AvelRuntime();
  runtime.applyAll(parsed.records);
  const snapshot = runtime.snapshot();

  assert.equal(snapshot.record_count, 10);
  assert.equal(snapshot.events["event:fall:1"]?.status, "retracted");
  assert.equal(snapshot.events["event:enter:1"]?.status, "confirmed");
  assert.equal(snapshot.observations["person:p17"]?.confidence, 0.94);
  assert.equal(snapshot.relations["relation:inside:1"]?.state, "active");
  assert.deepEqual(snapshot.diagnostics, []);
});

test("a revision may arrive before its target", () => {
  const runtime = new AvelRuntime();
  runtime.applyAll([
    streamRecord(),
    entityRecord(),
    evidenceRecord(),
    revisionRecord(),
    eventRecord(),
  ]);

  const snapshot = runtime.snapshot();
  assert.equal(snapshot.events["event:fall1"]?.status, "retracted");
  assert.equal(
    snapshot.diagnostics.some(
      (issue) => issue.code === "unknown_revision_target",
    ),
    false,
  );
  assert.equal(
    snapshot.diagnostics.some((issue) => issue.code === "out_of_order"),
    true,
  );
});

test("duplicate stream sequences are rejected", () => {
  const runtime = new AvelRuntime();
  runtime.apply(streamRecord());
  const duplicate = entityRecord();
  duplicate.sequence = 0;

  const issues = runtime.apply(duplicate);

  assert.equal(issues[0]?.code, "duplicate_sequence");
  assert.equal(runtime.snapshot().record_count, 1);
});

test("unresolved entity and evidence references remain visible", () => {
  const runtime = new AvelRuntime();
  runtime.apply(streamRecord());
  runtime.apply(eventRecord());
  const diagnostics = runtime.diagnostics();

  assert.ok(diagnostics.some((issue) => issue.code === "unknown_entity"));
  assert.ok(diagnostics.some((issue) => issue.code === "unknown_evidence"));
});

test("a pending revision cannot revise a non-assertion record", () => {
  const runtime = new AvelRuntime();
  const revision = revisionRecord();
  revision.revision.target_record_id = "rec:stream:test";
  runtime.apply(revision);
  runtime.apply(streamRecord());

  const snapshot = runtime.snapshot();
  assert.ok(
    snapshot.diagnostics.some(
      (issue) =>
        issue.code === "revision_target_not_assertion" &&
        issue.severity === "error",
    ),
  );
});

test("accepted records are isolated from caller mutation", () => {
  const runtime = new AvelRuntime();
  const input = entityRecord();
  runtime.apply(streamRecord());
  runtime.apply(input);

  input.entity.type = "vehicle";

  assert.equal(
    runtime.snapshot().entities["person:p1"]?.type,
    "person",
  );
  assert.equal(Object.isFrozen(runtime.getRecord("rec:entity:p1")), true);
});
