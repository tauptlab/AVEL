import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { cpus, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";

import { convertOpenLabel } from "../dist/src/adapters/openlabel.js";
import {
  bboxIoU,
  evaluateAdapterScenario,
} from "../dist/src/evaluation.js";

const WIDTH = 320;
const HEIGHT = 180;
const FRAME_RATE = 10;
const DURATION_SECONDS = 4;
const BOX_SIZE = 32;
const BASE_TIME_MS = Date.parse("2026-07-27T05:00:00.000Z");
const COLORS = [
  {
    id: "red",
    label: "RedMarker",
    y: 45,
    xAt: (seconds) => Math.floor(20 + 55 * seconds),
  },
  {
    id: "blue",
    label: "BlueMarker",
    y: 103,
    xAt: (seconds) => Math.floor(268 - 55 * seconds),
  },
];

function option(name, fallback) {
  const index = process.argv.indexOf(name);
  if (index === -1) {
    return fallback;
  }
  const value = process.argv[index + 1];
  if (value === undefined || value.startsWith("--")) {
    throw new Error(`${name} requires a value.`);
  }
  return value;
}

function rounded(value, digits = 6) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function ratio(numerator, denominator) {
  return denominator === 0 ? null : rounded(numerator / denominator);
}

function reductionPercent(smaller, larger) {
  return larger === 0 ? null : rounded((1 - smaller / larger) * 100, 3);
}

function changePercent(value, baseline) {
  return baseline === 0
    ? null
    : rounded(((value / baseline) - 1) * 100, 3);
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function run(binary, args, options = {}) {
  const result = spawnSync(binary, args, {
    encoding: options.binary ? null : "utf8",
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
  if (result.error !== undefined) {
    throw result.error;
  }
  if (result.status !== 0) {
    const stderr =
      typeof result.stderr === "string"
        ? result.stderr
        : result.stderr?.toString("utf8");
    throw new Error(
      `${basename(binary)} failed with exit ${result.status}: ${stderr ?? ""}`,
    );
  }
  return result.stdout;
}

function detectColor(raw, frameIndex, color) {
  const frameBytes = WIDTH * HEIGHT * 3;
  const frameOffset = frameIndex * frameBytes;
  let minimumX = WIDTH;
  let minimumY = HEIGHT;
  let maximumX = -1;
  let maximumY = -1;
  let pixels = 0;

  for (let pixel = 0; pixel < WIDTH * HEIGHT; pixel += 1) {
    const offset = frameOffset + pixel * 3;
    const red = raw[offset] ?? 0;
    const green = raw[offset + 1] ?? 0;
    const blue = raw[offset + 2] ?? 0;
    const selected =
      color === "red"
        ? red > 140 && red > green * 1.5 && red > blue * 1.5
        : blue > 100 && blue > red * 1.3 && blue > green * 1.2;
    if (!selected) {
      continue;
    }
    const x = pixel % WIDTH;
    const y = Math.floor(pixel / WIDTH);
    minimumX = Math.min(minimumX, x);
    minimumY = Math.min(minimumY, y);
    maximumX = Math.max(maximumX, x);
    maximumY = Math.max(maximumY, y);
    pixels += 1;
  }

  if (maximumX < minimumX || maximumY < minimumY) {
    return undefined;
  }
  return {
    x: minimumX,
    y: minimumY,
    width: maximumX - minimumX + 1,
    height: maximumY - minimumY + 1,
    pixels,
  };
}

function isoTime(seconds) {
  return new Date(BASE_TIME_MS + Math.round(seconds * 1_000)).toISOString();
}

function bboxData(marker, seconds) {
  const x = marker.xAt(seconds);
  return {
    name: `${marker.id}_marker_box`,
    val: [x + BOX_SIZE / 2, marker.y + BOX_SIZE / 2, BOX_SIZE, BOX_SIZE],
    attributes: {
      num: [{ name: "confidence", val: 1 }],
      text: [{ name: "class_label", val: marker.label }],
    },
  };
}

function buildOpenLabel(frameTimes) {
  return {
    openlabel: {
      metadata: {
        schema_version: "1.0.0",
        name: "FFmpeg 8.1 encoded crossing-marker media evaluation",
      },
      streams: {
        camera: {
          type: "camera",
          uri: "file:///synthetic/ffmpeg-crossing-markers-h264.mp4",
          stream_properties: {
            intrinsics_pinhole: {
              width_px: WIDTH,
              height_px: HEIGHT,
            },
          },
        },
      },
      objects: Object.fromEntries(
        COLORS.map((marker) => [
          marker.id,
          {
            name: `${marker.id}-marker`,
            type: "marker",
            frame_intervals: [
              {
                frame_start: 0,
                frame_end: frameTimes.length - 1,
              },
            ],
          },
        ]),
      ),
      frames: Object.fromEntries(
        frameTimes.map((seconds, frameIndex) => [
          String(frameIndex),
          {
            frame_properties: {
              timestamp: isoTime(seconds),
            },
            objects: Object.fromEntries(
              COLORS.map((marker) => [
                marker.id,
                {
                  object_data: {
                    bbox: [bboxData(marker, seconds)],
                  },
                },
              ]),
            ),
          },
        ]),
      ),
    },
  };
}

function buildGold(frameTimes, detections) {
  return frameTimes.flatMap((seconds, frameIndex) =>
    COLORS.map((marker) => {
      const detection = detections[frameIndex]?.[marker.id];
      if (detection === undefined) {
        throw new Error(
          `Pixel detector did not find ${marker.id} at frame ${frameIndex}.`,
        );
      }
      return {
        track_id: `marker:${marker.id}`,
        type: "marker",
        event_time: isoTime(seconds),
        geometry: {
          coordinate_space: "normalized",
          xywh: [
            detection.x / WIDTH,
            detection.y / HEIGHT,
            detection.width / WIDTH,
            detection.height / HEIGHT,
          ],
        },
        confidence: 1,
        semantic_attributes: {
          class_label: marker.label,
        },
        evidence_required: true,
      };
    }),
  );
}

const rawIterations = option("--iterations", "20");
const iterations = Number(rawIterations);
if (
  !Number.isInteger(iterations) ||
  iterations < 1 ||
  iterations > 10_000
) {
  throw new RangeError(
    "--iterations must be an integer between 1 and 10000.",
  );
}

const ffmpegDirectory = option(
  "--ffmpeg-dir",
  process.env.AVEL_FFMPEG_DIR,
);
const executableSuffix = process.platform === "win32" ? ".exe" : "";
const ffmpeg =
  ffmpegDirectory === undefined
    ? "ffmpeg"
    : resolve(ffmpegDirectory, `ffmpeg${executableSuffix}`);
const ffprobe =
  ffmpegDirectory === undefined
    ? "ffprobe"
    : resolve(ffmpegDirectory, `ffprobe${executableSuffix}`);
const reportOutput = option("--output", undefined);
const mediaOutput = option("--media-output", undefined);
const metadataOutput = option("--metadata-output", undefined);
const temporaryRoot = mkdtempSync(join(tmpdir(), "avel-ffmpeg-eval-"));

try {
  const videoPath = join(temporaryRoot, "ffmpeg-crossing-markers-h264.mp4");
  const filterGraph =
    "[0:v][1:v]overlay=x='20+55*t':y=45:shortest=1[tmp];" +
    "[tmp][2:v]overlay=x='268-55*t':y=103:shortest=1," +
    "format=yuv420p[v]";

  const generationStarted = performance.now();
  run(ffmpeg, [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-f",
    "lavfi",
    "-i",
    `color=c=black:s=${WIDTH}x${HEIGHT}:r=${FRAME_RATE}:d=${DURATION_SECONDS}`,
    "-f",
    "lavfi",
    "-i",
    `color=c=red:s=${BOX_SIZE}x${BOX_SIZE}:r=${FRAME_RATE}:d=${DURATION_SECONDS}`,
    "-f",
    "lavfi",
    "-i",
    `color=c=blue:s=${BOX_SIZE}x${BOX_SIZE}:r=${FRAME_RATE}:d=${DURATION_SECONDS}`,
    "-filter_complex",
    filterGraph,
    "-map",
    "[v]",
    "-an",
    "-c:v",
    "libx264",
    "-preset",
    "medium",
    "-crf",
    "18",
    "-pix_fmt",
    "yuv420p",
    "-threads:v",
    "1",
    "-map_metadata",
    "-1",
    "-metadata",
    "creation_time=1970-01-01T00:00:00Z",
    "-movflags",
    "+faststart",
    videoPath,
  ]);
  const generationMs = performance.now() - generationStarted;

  const probeStarted = performance.now();
  const probe = JSON.parse(
    run(ffprobe, [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-count_frames",
      "-show_entries",
      "stream=codec_name,width,height,pix_fmt,r_frame_rate,avg_frame_rate,duration,nb_read_frames:frame=best_effort_timestamp_time,duration_time",
      "-of",
      "json",
      videoPath,
    ]),
  );
  const probeMs = performance.now() - probeStarted;
  const stream = probe.streams?.[0];
  const frameTimes = (probe.frames ?? []).map((frame) =>
    Number(frame.best_effort_timestamp_time),
  );
  const expectedFrameCount = FRAME_RATE * DURATION_SECONDS;
  const timestampsMatchContract = frameTimes.every(
    (value, index) =>
      Number.isFinite(value) &&
      Math.abs(value - index / FRAME_RATE) <= 0.000001,
  );
  if (
    stream?.codec_name !== "h264" ||
    stream?.pix_fmt !== "yuv420p" ||
    stream?.width !== WIDTH ||
    stream?.height !== HEIGHT ||
    stream?.avg_frame_rate !== `${FRAME_RATE}/1` ||
    Math.abs(Number(stream?.duration) - DURATION_SECONDS) > 0.000001 ||
    frameTimes.length !== expectedFrameCount ||
    !timestampsMatchContract
  ) {
    throw new Error("ffprobe returned an unexpected media contract.");
  }

  const decodeStarted = performance.now();
  const raw = run(
    ffmpeg,
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-i",
      videoPath,
      "-map",
      "0:v:0",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgb24",
      "pipe:1",
    ],
    { binary: true },
  );
  const expectedDecodedBytes = frameTimes.length * WIDTH * HEIGHT * 3;
  if (!Buffer.isBuffer(raw) || raw.length !== expectedDecodedBytes) {
    throw new Error(
      `Decoded RGB length ${raw?.length ?? 0} != ${expectedDecodedBytes}.`,
    );
  }

  const detections = frameTimes.map((_, frameIndex) =>
    Object.fromEntries(
      COLORS.map((marker) => [
        marker.id,
        detectColor(raw, frameIndex, marker.id),
      ]),
    ),
  );
  const decodeAndDetectMs = performance.now() - decodeStarted;
  const detectedObservations = detections.reduce(
    (sum, frame) =>
      sum +
      COLORS.filter((marker) => frame[marker.id] !== undefined).length,
    0,
  );
  const expectedObservations = frameTimes.length * COLORS.length;

  const openLabel = buildOpenLabel(frameTimes);
  const metadata = `${JSON.stringify(openLabel, null, 2)}\n`;
  const gold = buildGold(frameTimes, detections);
  const evaluateStarted = performance.now();
  const evaluation = evaluateAdapterScenario(
    metadata,
    () =>
      convertOpenLabel(metadata, {
        streamId: "eval:ffmpeg:media",
        streamUid: "camera",
      }),
    {
      scenario_id: "ffmpeg-h264-crossing-markers",
      format: "openlabel",
      gold_observations: gold,
      thresholds: {
        matching_time_tolerance_ms: 10,
        bbox_iou_threshold: 0.8,
        bbox_mean_iou_min: 0.85,
        bbox_iou_pass_rate_min: 1,
      },
    },
    {
      iterations,
      warmupIterations: 2,
    },
  );
  const evaluateMs = performance.now() - evaluateStarted;

  const keyframeDirectory = join(temporaryRoot, "keyframes");
  mkdirSync(keyframeDirectory);
  const retrievalStarted = performance.now();
  run(ffmpeg, [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-i",
    videoPath,
    "-vf",
    "select=eq(n\\,0)+eq(n\\,20)+eq(n\\,39)",
    "-fps_mode",
    "passthrough",
    join(keyframeDirectory, "frame-%03d.png"),
  ]);
  const retrievalMs = performance.now() - retrievalStarted;
  const keyframes = readdirSync(keyframeDirectory);
  if (keyframes.length !== 3) {
    throw new Error(
      `FFmpeg extracted ${keyframes.length} keyframes instead of 3.`,
    );
  }
  const keyframeBytes = keyframes.reduce(
    (sum, file) => sum + statSync(join(keyframeDirectory, file)).size,
    0,
  );

  const video = readFileSync(videoPath);
  const videoBytes = video.length;
  const ffmpegVersion = run(ffmpeg, ["-version"]).split(/\r?\n/u)[0];
  const pixelBboxes = detections.flatMap((frame) =>
    COLORS.map((marker) => frame[marker.id]).filter(
      (value) => value !== undefined,
    ),
  );
  const pixelToMetadataIous = frameTimes.flatMap((seconds, frameIndex) =>
    COLORS.map((marker) => {
      const detected = detections[frameIndex]?.[marker.id];
      if (detected === undefined) {
        return 0;
      }
      return bboxIoU(
        [
          marker.xAt(seconds) / WIDTH,
          marker.y / HEIGHT,
          BOX_SIZE / WIDTH,
          BOX_SIZE / HEIGHT,
        ],
        [
          detected.x / WIDTH,
          detected.y / HEIGHT,
          detected.width / WIDTH,
          detected.height / HEIGHT,
        ],
      );
    }),
  );
  const pixelAlignmentErrors = frameTimes.flatMap((seconds, frameIndex) =>
    COLORS.flatMap((marker) => {
      const detected = detections[frameIndex]?.[marker.id];
      if (detected === undefined) {
        return [];
      }
      return [
        Math.abs(detected.x - marker.xAt(seconds)),
        Math.abs(detected.y - marker.y),
        Math.abs(detected.width - BOX_SIZE),
        Math.abs(detected.height - BOX_SIZE),
      ];
    }),
  );
  const report = {
    experiment: "avel-ffmpeg-media-evaluation",
    version: "0.1",
    evidence_level: "E1",
    evidence_variant: "pixel-grounded-synthetic-media",
    environment: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      cpu: cpus()[0]?.model ?? "unknown",
      ffmpeg: ffmpegVersion,
    },
    media: {
      fixture: "ffmpeg-crossing-markers-h264.mp4",
      codec: stream.codec_name,
      pixel_format: stream.pix_fmt,
      width: stream.width,
      height: stream.height,
      frame_rate: stream.avg_frame_rate,
      duration_seconds: Number(stream.duration),
      frames: frameTimes.length,
      objects_per_frame: COLORS.length,
      encoded_bytes: videoBytes,
      decoded_rgb_bytes: raw.length,
    },
    pixel_ground_truth: {
      method: "FFmpeg RGB24 decode plus deterministic red/blue thresholds",
      expected_observations: expectedObservations,
      detected_observations: detectedObservations,
      detection_rate: ratio(detectedObservations, expectedObservations),
      minimum_detected_width: Math.min(
        ...pixelBboxes.map((box) => box.width),
      ),
      maximum_detected_width: Math.max(
        ...pixelBboxes.map((box) => box.width),
      ),
      minimum_detected_height: Math.min(
        ...pixelBboxes.map((box) => box.height),
      ),
      maximum_detected_height: Math.max(
        ...pixelBboxes.map((box) => box.height),
      ),
      thresholds: {
        red: "r > 140 and r > 1.5*g and r > 1.5*b",
        blue: "b > 100 and b > 1.3*r and b > 1.2*g",
      },
      pixel_to_metadata_bbox_iou: {
        minimum: Math.min(...pixelToMetadataIous),
        mean: rounded(
          pixelToMetadataIous.reduce((sum, value) => sum + value, 0) /
            pixelToMetadataIous.length,
        ),
        maximum: Math.max(...pixelToMetadataIous),
        fixed_pass_threshold: 0.8,
        pass_rate: ratio(
          pixelToMetadataIous.filter((value) => value >= 0.8).length,
          pixelToMetadataIous.length,
        ),
      },
      maximum_bbox_component_alignment_error_pixels: Math.max(
        ...pixelAlignmentErrors,
      ),
    },
    avel: {
      evaluation_passed: evaluation.passed,
      records: evaluation.counts.records,
      observations: evaluation.counts.actual_observations,
      matched_observations: evaluation.counts.matched_observations,
      metrics: evaluation.metrics,
      tracking_counts: {
        gold_tracks: evaluation.counts.gold_tracks,
        id_switches: evaluation.counts.id_switches,
        fragmentations: evaluation.counts.fragmentations,
      },
      diagnostics: evaluation.diagnostics,
      deterministic: evaluation.determinism.repeated_output_identical,
      sizes: evaluation.sizes,
    },
    measured_effect: {
      avel_jsonl_to_encoded_video_ratio: ratio(
        evaluation.sizes.avel_jsonl_bytes,
        videoBytes,
      ),
      avel_jsonl_change_vs_source_metadata_percent: changePercent(
        evaluation.sizes.avel_jsonl_bytes,
        Buffer.byteLength(metadata),
      ),
      projected_state_reduction_vs_source_metadata_percent:
        reductionPercent(
          evaluation.sizes.projected_state_bytes,
          Buffer.byteLength(metadata),
        ),
      avel_jsonl_reduction_vs_decoded_rgb_percent: reductionPercent(
        evaluation.sizes.avel_jsonl_bytes,
        raw.length,
      ),
      projected_state_reduction_vs_decoded_rgb_percent: reductionPercent(
        evaluation.sizes.projected_state_bytes,
        raw.length,
      ),
      three_png_keyframes_reduction_vs_decoded_rgb_percent:
        reductionPercent(keyframeBytes, raw.length),
      metadata_bytes: Buffer.byteLength(metadata),
      selected_keyframes: keyframes.length,
      selected_keyframe_bytes: keyframeBytes,
    },
    latency_ms: {
      video_generation: rounded(generationMs, 3),
      ffprobe: rounded(probeMs, 3),
      full_rgb_decode_and_pixel_detection: rounded(
        decodeAndDetectMs,
        3,
      ),
      avel_evaluation_harness_total: rounded(evaluateMs, 3),
      avel_end_to_end_mean_per_iteration:
        evaluation.latency_ms.end_to_end_mean,
      avel_end_to_end_p95_per_iteration:
        evaluation.latency_ms.end_to_end_p95,
      three_keyframe_retrieval: rounded(retrievalMs, 3),
    },
    reproducibility: {
      video_sha256: sha256(video),
      metadata_sha256: sha256(metadata),
      decoded_rgb_sha256: sha256(raw),
      ffmpeg_filter_graph: filterGraph,
    },
    interpretation_limits: [
      "The media is actually encoded and decoded, but the scene and color detector are synthetic.",
      "Pixel-grounded fidelity does not measure natural-scene detector accuracy or agent question answering.",
      "The encoded MP4 is smaller than AVEL JSONL for this tiny synthetic clip; AVEL is an agent context layer, not a video compression codec.",
      "Latency is machine-specific and is not used as a cross-platform regression gate.",
    ],
  };

  if (mediaOutput !== undefined) {
    const path = resolve(mediaOutput);
    mkdirSync(dirname(path), { recursive: true });
    copyFileSync(videoPath, path);
  }
  if (metadataOutput !== undefined) {
    const path = resolve(metadataOutput);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, metadata, "utf8");
  }
  if (reportOutput !== undefined) {
    const path = resolve(reportOutput);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    console.log(path);
  } else {
    console.log(JSON.stringify(report, null, 2));
  }
  if (!evaluation.passed || detectedObservations !== expectedObservations) {
    process.exitCode = 1;
  }
} finally {
  rmSync(temporaryRoot, { recursive: true, force: true });
}
