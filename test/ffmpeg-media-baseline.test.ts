import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

const video = readFileSync(
  new URL(
    "../../evaluation/media/ffmpeg-crossing-markers-h264.mp4",
    import.meta.url,
  ),
);
const metadata = readFileSync(
  new URL(
    "../../evaluation/media/ffmpeg-crossing-markers.openlabel.json",
    import.meta.url,
  ),
);
const report = JSON.parse(
  readFileSync(
    new URL(
      "../../benchmarks/ffmpeg-media-evaluation-node22-win32-x64.json",
      import.meta.url,
    ),
    "utf8",
  ),
) as {
  evidence_level: string;
  evidence_variant: string;
  media: {
    frames: number;
    encoded_bytes: number;
    decoded_rgb_bytes: number;
  };
  pixel_ground_truth: {
    expected_observations: number;
    detected_observations: number;
    detection_rate: number;
    pixel_to_metadata_bbox_iou: {
      minimum: number;
      mean: number;
      pass_rate: number;
    };
    maximum_bbox_component_alignment_error_pixels: number;
  };
  avel: {
    evaluation_passed: boolean;
    observations: number;
    matched_observations: number;
    metrics: {
      observation_f1: number;
      identity_f1: number;
      bbox_mean_iou: number;
      schema_valid_rate: number;
    };
    diagnostics: { total_errors: number };
  };
  measured_effect: {
    avel_jsonl_to_encoded_video_ratio: number;
    avel_jsonl_change_vs_source_metadata_percent: number;
    projected_state_reduction_vs_source_metadata_percent: number;
    avel_jsonl_reduction_vs_decoded_rgb_percent: number;
    projected_state_reduction_vs_decoded_rgb_percent: number;
  };
  reproducibility: {
    video_sha256: string;
    metadata_sha256: string;
  };
};

function sha256(value: Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

test("FFmpeg media fixture and pixel-grounded report are immutable", () => {
  assert.equal(report.evidence_level, "E1");
  assert.equal(
    report.evidence_variant,
    "pixel-grounded-synthetic-media",
  );
  assert.equal(sha256(video), report.reproducibility.video_sha256);
  assert.equal(sha256(metadata), report.reproducibility.metadata_sha256);
  assert.equal(video.length, report.media.encoded_bytes);
  assert.equal(report.media.frames, 40);
  assert.equal(report.media.decoded_rgb_bytes, 6_912_000);
});

test("encoded media observations are visually grounded and AVEL-valid", () => {
  assert.equal(report.pixel_ground_truth.expected_observations, 80);
  assert.equal(report.pixel_ground_truth.detected_observations, 80);
  assert.equal(report.pixel_ground_truth.detection_rate, 1);
  assert.equal(
    report.pixel_ground_truth.pixel_to_metadata_bbox_iou.minimum,
    0.831843,
  );
  assert.equal(
    report.pixel_ground_truth.pixel_to_metadata_bbox_iou.mean,
    0.909051,
  );
  assert.equal(
    report.pixel_ground_truth.pixel_to_metadata_bbox_iou.pass_rate,
    1,
  );
  assert.equal(
    report.pixel_ground_truth
      .maximum_bbox_component_alignment_error_pixels,
    2,
  );
  assert.equal(report.avel.evaluation_passed, true);
  assert.equal(report.avel.observations, 80);
  assert.equal(report.avel.matched_observations, 80);
  assert.equal(report.avel.metrics.observation_f1, 1);
  assert.equal(report.avel.metrics.identity_f1, 1);
  assert.equal(report.avel.metrics.bbox_mean_iou, 0.909051);
  assert.equal(report.avel.metrics.schema_valid_rate, 1);
  assert.equal(report.avel.diagnostics.total_errors, 0);
});

test("agent representations are measured against decoded pixel volume", () => {
  assert.equal(
    report.measured_effect.avel_jsonl_to_encoded_video_ratio,
    14.936371,
  );
  assert.equal(
    report.measured_effect
      .avel_jsonl_change_vs_source_metadata_percent,
    2.573,
  );
  assert.equal(
    report.measured_effect
      .projected_state_reduction_vs_source_metadata_percent,
    75.095,
  );
  assert.equal(
    report.measured_effect.avel_jsonl_reduction_vs_decoded_rgb_percent,
    98.995,
  );
  assert.equal(
    report.measured_effect.projected_state_reduction_vs_decoded_rgb_percent,
    99.756,
  );
});
