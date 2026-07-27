import assert from "node:assert/strict";
import test from "node:test";

import {
  createTemporalAgentView,
  serializeTemporalAgentView,
} from "../src/agent-view.js";
import type { AvelRecord } from "../src/types.js";

const producer = { name: "test", version: "0.1.0" };

const records: AvelRecord[] = [
  {
    avel: "0.1",
    kind: "stream",
    record_id: "record:stream",
    stream_id: "cam:test",
    sequence: 0,
    event_time: "2026-01-01T00:00:00.000Z",
    producer,
    stream: {
      media_type: "video",
      clock: "utc",
      width: 640,
      height: 480,
      frame_rate: 10,
    },
  },
  {
    avel: "0.1",
    kind: "evidence",
    record_id: "record:evidence:5",
    stream_id: "cam:test",
    sequence: 1,
    event_time: "2026-01-01T00:00:00.500Z",
    producer,
    evidence: {
      evidence_id: "evidence:5",
      media_type: "video_frame",
      uri: "urn:test:frame:5",
    },
  },
  {
    avel: "0.1",
    kind: "entity",
    record_id: "record:entity:one",
    stream_id: "cam:test",
    sequence: 2,
    event_time: "2026-01-01T00:00:00.500Z",
    producer,
    entity: {
      entity_id: "entity:one",
      type: "person",
      attributes: {
        "openlabel/object_uid": "person:f0005:d00",
      },
    },
  },
  {
    avel: "0.1",
    kind: "observe",
    record_id: "record:observe:one",
    stream_id: "cam:test",
    sequence: 3,
    event_time: "2026-01-01T00:00:00.500Z",
    producer,
    subject: "entity:one",
    attributes: {
      "openlabel/object_uid": "person:f0005:d00",
      "openlabel/frame_number": 5,
      "openlabel/bbox_name": "person_box",
      "openlabel/hog_score_raw": 1.25,
      "vendor.example/hog_score_raw": 2.5,
    },
    geometry: {
      type: "bbox_2d",
      coordinate_space: "image",
      xywh: [10, 20, 30, 40],
    },
    evidence: ["evidence:5"],
  },
];

test("temporal agent view groups observations by source frame", () => {
  const view = createTemporalAgentView(records);

  assert.deepEqual(view, {
    avel_agent_view: "0.1",
    stream: {
      id: "cam:test",
      width: 640,
      height: 480,
      frame_rate: 10,
    },
    frames: [
      {
        frame: 5,
        event_time: "2026-01-01T00:00:00.500Z",
        evidence: [{ id: "evidence:5", uri: "urn:test:frame:5" }],
        observations: [
          {
            id: "person:f0005:d00",
            type: "person",
            bbox_xywh: [10, 20, 30, 40],
            coordinate_space: "image",
            attributes: {
              "openlabel/hog_score_raw": 1.25,
              "vendor.example/hog_score_raw": 2.5,
            },
          },
        ],
      },
    ],
  });
});

test("temporal agent view is deterministic and compactly serialized", () => {
  assert.equal(
    serializeTemporalAgentView(records),
    JSON.stringify(createTemporalAgentView(records)),
  );
});

test("temporal agent view rejects logs without a stream declaration", () => {
  assert.throws(
    () => createTemporalAgentView(records.slice(1)),
    /requires a stream declaration/u,
  );
});
