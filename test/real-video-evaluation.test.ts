import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { get_encoding } from "tiktoken";

import { convertOpenLabel } from "../src/adapters/openlabel.js";
import {
  createTemporalAgentView,
  serializeTemporalAgentView,
} from "../src/agent-view.js";
import { validateRecord } from "../src/validator.js";

const repositoryRoot = new URL("../../", import.meta.url);

function readJson(path: string): any {
  return JSON.parse(
    readFileSync(new URL(path, repositoryRoot), "utf8"),
  ) as unknown;
}

test("real-video manifest has internally consistent detector audit", () => {
  const manifest = readJson(
    "evaluation/real-video/opencv-vtest-rd-v0.1.json",
  );
  const frames = manifest.visual_audit.frames as Array<{
    frame: number;
    visible_persons: number;
    true_positives: number;
    false_positives: number;
    false_negatives: number;
  }>;
  const baselineFrames = manifest.detector_baseline.frames as Array<{
    frame: number;
    detections: unknown[];
  }>;

  assert.deepEqual(
    frames.map((frame) => frame.frame),
    manifest.sampling.frames,
  );
  assert.deepEqual(
    baselineFrames.map((frame) => frame.frame),
    manifest.sampling.frames,
  );
  assert.equal(
    frames.every(
      (frame) =>
        frame.visible_persons ===
        frame.true_positives + frame.false_negatives,
    ),
    true,
  );
  assert.equal(
    baselineFrames.reduce(
      (sum, frame) => sum + frame.detections.length,
      0,
    ),
    29,
  );
  assert.equal(
    frames.reduce((sum, frame) => sum + frame.true_positives, 0),
    28,
  );
  assert.equal(
    frames.reduce((sum, frame) => sum + frame.false_positives, 0),
    1,
  );
  assert.equal(
    frames.reduce((sum, frame) => sum + frame.false_negatives, 0),
    29,
  );
});

test("real-video OpenLABEL fixture converts exactly into the agent view", () => {
  const source = readFileSync(
    new URL(
      "evaluation/fixtures/opencv-vtest-hog.openlabel.json",
      repositoryRoot,
    ),
    "utf8",
  );
  const conversion = convertOpenLabel(source, {
    streamId: "cam:opencv-vtest",
    streamUid: "camera",
    evidenceUri: ({ frameNumber }) =>
      `urn:avel:opencv-vtest:frame:${frameNumber}`,
  });

  assert.deepEqual(conversion.diagnostics, []);
  assert.equal(
    conversion.records.every((record) => validateRecord(record).valid),
    true,
  );
  assert.equal(
    conversion.records.filter((record) => record.kind === "observe").length,
    29,
  );

  const view = createTemporalAgentView(conversion.records);
  assert.deepEqual(
    view.frames.map((frame) => [
      frame.frame,
      frame.observations.length,
    ]),
    [
      [0, 2],
      [50, 5],
      [100, 2],
      [150, 4],
      [200, 2],
      [300, 1],
      [400, 3],
      [500, 3],
      [600, 4],
      [700, 3],
    ],
  );
  assert.deepEqual(
    view.frames
      .find((frame) => frame.frame === 200)
      ?.observations.find(
        (observation) => observation.id === "person:f0200:d00",
      )?.bbox_xywh,
    [598, 244, 74, 147],
  );
});

test("pinned tokenizer measurement and A/B report retain full task quality", () => {
  const source = readFileSync(
    new URL(
      "evaluation/fixtures/opencv-vtest-hog.openlabel.json",
      repositoryRoot,
    ),
    "utf8",
  );
  const conversion = convertOpenLabel(source, {
    streamId: "cam:opencv-vtest",
    streamUid: "camera",
    evidenceUri: ({ frameNumber }) =>
      `urn:avel:opencv-vtest:frame:${frameNumber}`,
  });
  const sourceMinified = JSON.stringify(JSON.parse(source));
  const viewMinified = serializeTemporalAgentView(conversion.records);
  const encoding = get_encoding("o200k_base");
  try {
    assert.equal(encoding.encode(sourceMinified).length, 3025);
    assert.equal(encoding.encode(viewMinified).length, 1868);
  } finally {
    encoding.free();
  }

  const report = readJson(
    "benchmarks/agent-ab-real-video-node22-win32-x64.json",
  );
  assert.equal(report.summary.quality.answer_correct, 32);
  assert.equal(report.summary.quality.answer_total, 32);
  assert.equal(report.summary.quality.evidence_grounded, 32);
  assert.equal(
    report.summary.representation_tokens_o200k_base.delta,
    -1157,
  );
  assert.equal(
    report.summary.full_prompt_tokens_o200k_base.delta,
    -1155,
  );
  assert.equal(
    report.summary.codex_reported_input_tokens.delta,
    -1155,
  );
});

test("real-video prep report records codec, detector, and conversion gates", () => {
  const report = readJson(
    "benchmarks/real-video-agent-prep-node22-win32-x64.json",
  );
  assert.equal(
    report.source.sha256,
    "45cddc9490be69345cbdab64ca583be65987e864ca408038e648db99e10516cf",
  );
  assert.equal(report.source.ffprobe.frame_count, 795);
  assert.equal(report.detector_repeatability.passed, true);
  assert.equal(report.detector_repeatability.actual_detections, 29);
  assert.equal(report.conversion_fidelity.per_frame_counts_exact, true);
  assert.equal(report.conversion_fidelity.bbox_and_score_values_exact, true);
  assert.equal(report.conversion_fidelity.schema_issue_count, 0);
  assert.equal(report.conversion_fidelity.runtime_error_count, 0);
  assert.equal(
    report.conversion_fidelity.generated_openlabel_sha256,
    "2d561d3fa93fd1039479106e0630a0b929dcb85e171b1cb29e1aa4ca304bf3ef",
  );
});

test("real-video scripts and requirements are checked in", () => {
  for (const path of [
    "scripts/opencv-hog-detect.py",
    "scripts/run-real-video-evaluation.mjs",
    "scripts/run-agent-ab-evaluation.mjs",
    "scripts/merge-agent-ab-reports.mjs",
    "evaluation/real-video/requirements.txt",
    ".npmignore",
    "evaluation/.npmignore",
  ]) {
    assert.doesNotThrow(() =>
      readFileSync(new URL(path, repositoryRoot)),
    );
  }
});
