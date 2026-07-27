#!/usr/bin/env node

import { createHash } from "node:crypto";
import {
  mkdir,
  readFile,
  stat,
  writeFile,
} from "node:fs/promises";
import { cpus } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { get_encoding } from "tiktoken";

import {
  AvelRuntime,
  convertOpenLabel,
  createTemporalAgentView,
  validateRecord,
} from "../dist/src/index.js";

const repositoryRoot = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "..",
);
const defaultManifest = join(
  repositoryRoot,
  "evaluation",
  "real-video",
  "opencv-vtest-rd-v0.1.json",
);
const defaultWorkspace = join(
  repositoryRoot,
  "evaluation",
  "external",
  "opencv-vtest",
  "agent-rd",
);

function parseArgs(args) {
  const options = {
    manifest: defaultManifest,
    workspace: defaultWorkspace,
    ffmpegDir: process.env.AVEL_FFMPEG_DIR,
    python: process.env.AVEL_PYTHON ?? "python",
    report: undefined,
    fixtureOutput: undefined,
  };

  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index];
    const value = args[index + 1];
    if (
      ![
        "--manifest",
        "--workspace",
        "--ffmpeg-dir",
        "--python",
        "--report",
        "--fixture-output",
      ].includes(flag)
    ) {
      throw new Error(`Unknown option "${flag}".`);
    }
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`Option "${flag}" requires a value.`);
    }
    index += 1;
    switch (flag) {
      case "--manifest":
        options.manifest = resolve(value);
        break;
      case "--workspace":
        options.workspace = resolve(value);
        break;
      case "--ffmpeg-dir":
        options.ffmpegDir = resolve(value);
        break;
      case "--python":
        options.python = resolve(value);
        break;
      case "--report":
        options.report = resolve(value);
        break;
      case "--fixture-output":
        options.fixtureOutput = resolve(value);
        break;
    }
  }
  return options;
}

function executable(options, name) {
  const suffix = process.platform === "win32" ? ".exe" : "";
  return options.ffmpegDir === undefined
    ? `${name}${suffix}`
    : join(options.ffmpegDir, `${name}${suffix}`);
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: repositoryRoot,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    ...options,
  });
  if (result.error !== undefined) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(
      [
        `"${command}" exited with ${result.status}.`,
        result.stdout,
        result.stderr,
      ]
        .filter(Boolean)
        .join("\n"),
    );
  }
  return result;
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

async function hashFile(path) {
  return sha256(await readFile(path));
}

async function ensureVideo(manifest, path) {
  await mkdir(dirname(path), { recursive: true });
  let bytes;
  try {
    bytes = await readFile(path);
  } catch (error) {
    if (error?.code !== "ENOENT") {
      throw error;
    }
    const response = await fetch(manifest.media.download_url);
    if (!response.ok) {
      throw new Error(
        `Unable to download video: HTTP ${response.status} ${response.statusText}.`,
      );
    }
    bytes = Buffer.from(await response.arrayBuffer());
    await writeFile(path, bytes);
  }

  const digest = sha256(bytes);
  if (digest !== manifest.media.sha256) {
    throw new Error(
      `Video SHA-256 mismatch: expected ${manifest.media.sha256}, found ${digest}.`,
    );
  }
  if (bytes.byteLength !== manifest.media.bytes) {
    throw new Error(
      `Video size mismatch: expected ${manifest.media.bytes}, found ${bytes.byteLength}.`,
    );
  }
  return bytes;
}

function probeVideo(ffprobe, videoPath) {
  const result = run(ffprobe, [
    "-v",
    "error",
    "-select_streams",
    "v:0",
    "-show_entries",
    "stream=codec_name,pix_fmt,width,height,r_frame_rate,nb_frames:format=duration",
    "-of",
    "json",
    videoPath,
  ]);
  const probe = JSON.parse(result.stdout);
  const stream = probe.streams?.[0];
  if (stream === undefined) {
    throw new Error("ffprobe did not report a video stream.");
  }
  return {
    codec: stream.codec_name,
    pixel_format: stream.pix_fmt,
    width: Number(stream.width),
    height: Number(stream.height),
    frame_rate: stream.r_frame_rate,
    frame_count: Number(stream.nb_frames),
    duration_seconds: Number(probe.format?.duration),
  };
}

function verifyProbe(manifest, probe) {
  const expectedRate = `${manifest.media.frame_rate}/1`;
  const checks = [
    ["codec", manifest.media.codec, probe.codec],
    ["pixel format", manifest.media.pixel_format, probe.pixel_format],
    ["width", manifest.media.width, probe.width],
    ["height", manifest.media.height, probe.height],
    ["frame rate", expectedRate, probe.frame_rate],
    ["frame count", manifest.media.frame_count, probe.frame_count],
    [
      "duration",
      manifest.media.duration_seconds,
      probe.duration_seconds,
    ],
  ];
  for (const [name, expected, actual] of checks) {
    if (expected !== actual) {
      throw new Error(
        `ffprobe ${name} mismatch: expected ${expected}, found ${actual}.`,
      );
    }
  }
}

async function extractFrames(ffmpeg, videoPath, framesDir, frameNumbers) {
  await mkdir(framesDir, { recursive: true });
  const select = frameNumbers.map((frame) => `eq(n\\,${frame})`).join("+");
  const started = process.hrtime.bigint();
  run(ffmpeg, [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-i",
    videoPath,
    "-vf",
    `select=${select}`,
    "-fps_mode",
    "passthrough",
    join(framesDir, "sample-%02d.png"),
  ]);
  const elapsedMs = Number(process.hrtime.bigint() - started) / 1_000_000;

  const frames = [];
  for (let index = 0; index < frameNumbers.length; index += 1) {
    const file = join(
      framesDir,
      `sample-${String(index + 1).padStart(2, "0")}.png`,
    );
    const info = await stat(file);
    frames.push({
      frame: frameNumbers[index],
      file: basename(file),
      bytes: info.size,
      sha256: await hashFile(file),
    });
  }
  return { elapsed_ms: elapsedMs, frames };
}

function compareDetectorOutput(manifest, actual) {
  const baseline = manifest.detector_baseline;
  let maximumBboxError = 0;
  let maximumScoreError = 0;
  let expectedCount = 0;
  let actualCount = 0;

  if (actual.frames.length !== baseline.frames.length) {
    throw new Error("Detector output frame count differs from the baseline.");
  }

  for (let index = 0; index < baseline.frames.length; index += 1) {
    const expectedFrame = baseline.frames[index];
    const actualFrame = actual.frames[index];
    if (actualFrame.frame !== expectedFrame.frame) {
      throw new Error(
        `Detector frame order mismatch at index ${index}: expected ${expectedFrame.frame}, found ${actualFrame.frame}.`,
      );
    }
    const expectedDetections = canonicalDetections(expectedFrame.detections);
    const actualDetections = canonicalDetections(actualFrame.detections);
    expectedCount += expectedDetections.length;
    actualCount += actualDetections.length;
    if (actualDetections.length !== expectedDetections.length) {
      throw new Error(
        `Detection count mismatch at frame ${actualFrame.frame}: expected ${expectedDetections.length}, found ${actualDetections.length}.`,
      );
    }
    for (
      let detectionIndex = 0;
      detectionIndex < expectedDetections.length;
      detectionIndex += 1
    ) {
      const expected = expectedDetections[detectionIndex];
      const observed = actualDetections[detectionIndex];
      for (let component = 0; component < 4; component += 1) {
        maximumBboxError = Math.max(
          maximumBboxError,
          Math.abs(expected.xywh[component] - observed.xywh[component]),
        );
      }
      maximumScoreError = Math.max(
        maximumScoreError,
        Math.abs(expected.raw_score - observed.raw_score),
      );
    }
  }

  const passed =
    maximumBboxError <= baseline.bbox_component_tolerance_pixels &&
    maximumScoreError <= baseline.score_tolerance;
  if (!passed) {
    throw new Error(
      `Detector baseline drift: bbox error ${maximumBboxError}px, score error ${maximumScoreError}.`,
    );
  }
  return {
    passed,
    expected_detections: expectedCount,
    actual_detections: actualCount,
    maximum_bbox_component_error_pixels: maximumBboxError,
    maximum_score_error: maximumScoreError,
    tolerances: {
      bbox_component_pixels: baseline.bbox_component_tolerance_pixels,
      score: baseline.score_tolerance,
    },
  };
}

function canonicalDetections(detections) {
  return [...detections].sort((left, right) => {
    for (let component = 0; component < 4; component += 1) {
      const difference = left.xywh[component] - right.xywh[component];
      if (difference !== 0) {
        return difference;
      }
    }
    return left.raw_score - right.raw_score;
  });
}

function makeOpenLabel(manifest, detectorOutput) {
  const objects = {};
  const frames = {};
  const start = Date.parse("2026-01-01T00:00:00.000Z");

  for (const frame of detectorOutput.frames) {
    const frameObjects = {};
    canonicalDetections(frame.detections).forEach((detection, index) => {
      const uid =
        `person:f${String(frame.frame).padStart(4, "0")}:d${String(index).padStart(2, "0")}`;
      objects[uid] = {
        name: uid,
        type: "person",
        frame_intervals: [
          {
            frame_start: frame.frame,
            frame_end: frame.frame,
          },
        ],
      };
      const [x, y, width, height] = detection.xywh;
      frameObjects[uid] = {
        object_data: {
          bbox: [
            {
              name: "hog_person_box",
              val: [x + width / 2, y + height / 2, width, height],
              attributes: {
                num: [
                  {
                    name: "hog_score_raw",
                    val: detection.raw_score,
                  },
                ],
              },
            },
          ],
        },
      };
    });
    frames[String(frame.frame)] = {
      frame_properties: {
        timestamp: new Date(
          start + (frame.frame / manifest.media.frame_rate) * 1_000,
        ).toISOString(),
      },
      objects: frameObjects,
    };
  }

  return {
    openlabel: {
      metadata: {
        schema_version: "1.0.0",
        name: "AVEL OpenCV vtest HOG real-video pilot",
        comment:
          "Detector metadata derived locally from FFmpeg-decoded frames; source video is not redistributed.",
      },
      streams: {
        camera: {
          type: "camera",
          uri: manifest.media.download_url,
          description: manifest.media.name,
          stream_properties: {
            intrinsics_pinhole: {
              width_px: manifest.media.width,
              height_px: manifest.media.height,
            },
          },
        },
      },
      objects,
      frames,
    },
  };
}

function auditMetrics(manifest) {
  const totals = manifest.visual_audit.frames.reduce(
    (sum, frame) => ({
      visible_persons: sum.visible_persons + frame.visible_persons,
      true_positives: sum.true_positives + frame.true_positives,
      false_positives: sum.false_positives + frame.false_positives,
      false_negatives: sum.false_negatives + frame.false_negatives,
    }),
    {
      visible_persons: 0,
      true_positives: 0,
      false_positives: 0,
      false_negatives: 0,
    },
  );
  if (
    totals.visible_persons !==
    totals.true_positives + totals.false_negatives
  ) {
    throw new Error("Visual audit totals are internally inconsistent.");
  }
  const precision =
    totals.true_positives /
    (totals.true_positives + totals.false_positives);
  const recall =
    totals.true_positives /
    (totals.true_positives + totals.false_negatives);
  return {
    reviewer_count: manifest.visual_audit.reviewer_count,
    ...totals,
    precision,
    recall,
    f1: (2 * precision * recall) / (precision + recall),
  };
}

function tokenizeRepresentations(representations) {
  const encoding = get_encoding("o200k_base");
  try {
    return Object.fromEntries(
      Object.entries(representations).map(([name, value]) => [
        name,
        {
          bytes: Buffer.byteLength(value),
          characters: [...value].length,
          o200k_base_tokens: encoding.encode(value).length,
        },
      ]),
    );
  } finally {
    encoding.free();
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const manifest = JSON.parse(await readFile(options.manifest, "utf8"));
  await mkdir(options.workspace, { recursive: true });

  const videoPath = join(dirname(options.workspace), "vtest.avi");
  await ensureVideo(manifest, videoPath);
  const ffmpeg = executable(options, "ffmpeg");
  const ffprobe = executable(options, "ffprobe");
  const ffmpegVersion = run(ffmpeg, ["-version"]).stdout.split(/\r?\n/u)[0];
  const probe = probeVideo(ffprobe, videoPath);
  verifyProbe(manifest, probe);

  const framesDir = join(options.workspace, "frames");
  const extraction = await extractFrames(
    ffmpeg,
    videoPath,
    framesDir,
    manifest.sampling.frames,
  );
  const detectorOutputPath = join(options.workspace, "hog-detections.json");
  run(options.python, [
    join(repositoryRoot, "scripts", "opencv-hog-detect.py"),
    "--manifest",
    options.manifest,
    "--frames-dir",
    framesDir,
    "--output",
    detectorOutputPath,
  ]);
  const detectorOutput = JSON.parse(
    await readFile(detectorOutputPath, "utf8"),
  );
  const detectorRepeatability = compareDetectorOutput(
    manifest,
    detectorOutput,
  );

  const sourceDocument = makeOpenLabel(manifest, detectorOutput);
  const prettySource = `${JSON.stringify(sourceDocument, null, 2)}\n`;
  const generatedSourceSha256 = sha256(prettySource);
  if (
    generatedSourceSha256 !==
    manifest.artifacts.generated_openlabel_sha256
  ) {
    throw new Error(
      `Generated OpenLABEL SHA-256 mismatch: expected ${manifest.artifacts.generated_openlabel_sha256}, found ${generatedSourceSha256}.`,
    );
  }
  const sourcePath = join(options.workspace, "vtest-hog.openlabel.json");
  await writeFile(sourcePath, prettySource);
  if (options.fixtureOutput !== undefined) {
    await mkdir(dirname(options.fixtureOutput), { recursive: true });
    await writeFile(options.fixtureOutput, prettySource);
  }

  const conversion = convertOpenLabel(JSON.stringify(sourceDocument), {
    streamId: "cam:opencv-vtest",
    streamUid: "camera",
    evidenceUri: ({ frameNumber }) =>
      `urn:avel:opencv-vtest:frame:${frameNumber}`,
  });
  const schemaIssues = conversion.records.flatMap((record) => {
    const validation = validateRecord(record);
    return validation.valid ? [] : validation.issues;
  });
  const runtime = new AvelRuntime();
  const runtimeApplyDiagnostics = runtime.applyAll(conversion.records);
  const snapshot = runtime.snapshot();
  const runtimeErrors = [
    ...runtimeApplyDiagnostics,
    ...snapshot.diagnostics,
  ].filter((issue) => issue.severity === "error");
  if (
    conversion.diagnostics.some((issue) => issue.severity === "error") ||
    schemaIssues.length > 0 ||
    runtimeErrors.length > 0
  ) {
    throw new Error(
      "OpenLABEL-to-AVEL conversion produced adapter, schema, or runtime errors.",
    );
  }

  const jsonl = conversion.records
    .map((record) => JSON.stringify(record))
    .join("\n");
  const agentView = createTemporalAgentView(conversion.records);
  const serializedView = JSON.stringify(agentView);
  const minifiedSource = JSON.stringify(sourceDocument);
  const minifiedSnapshot = JSON.stringify(snapshot);
  await writeFile(join(options.workspace, "vtest-hog.avel.jsonl"), `${jsonl}\n`);
  await writeFile(
    join(options.workspace, "vtest-hog.agent-view.json"),
    `${JSON.stringify(agentView, null, 2)}\n`,
  );

  const sourceCounts = detectorOutput.frames.map((frame) => ({
    frame: frame.frame,
    observations: frame.detections.length,
  }));
  const viewCounts = agentView.frames.map((frame) => ({
    frame: frame.frame,
    observations: frame.observations.length,
  }));
  if (JSON.stringify(sourceCounts) !== JSON.stringify(viewCounts)) {
    throw new Error("AVEL agent view did not preserve per-frame counts.");
  }
  const sourceBoxes = detectorOutput.frames.flatMap((frame) =>
    canonicalDetections(frame.detections).map((detection, index) => ({
      id:
        `person:f${String(frame.frame).padStart(4, "0")}:d${String(index).padStart(2, "0")}`,
      bbox: detection.xywh,
      raw_score: detection.raw_score,
    })),
  );
  const viewBoxes = agentView.frames.flatMap((frame) =>
    frame.observations.map((observation) => ({
      id: observation.id,
      bbox: observation.bbox_xywh,
      raw_score: observation.attributes?.hog_score_raw,
    })),
  );
  if (JSON.stringify(sourceBoxes) !== JSON.stringify(viewBoxes)) {
    throw new Error("AVEL agent view did not preserve detector boxes/scores.");
  }

  const representations = {
    source_openlabel_minified: minifiedSource,
    avel_jsonl: jsonl,
    avel_runtime_snapshot_minified: minifiedSnapshot,
    avel_temporal_agent_view_minified: serializedView,
  };
  const tokenMeasurements = tokenizeRepresentations(representations);
  const sourceTokens =
    tokenMeasurements.source_openlabel_minified.o200k_base_tokens;
  const viewTokens =
    tokenMeasurements.avel_temporal_agent_view_minified.o200k_base_tokens;

  const report = {
    report_version: "0.1",
    experiment_id: manifest.experiment_id,
    evidence_level: manifest.evidence_level,
    claim_boundary: manifest.claim_boundary,
    environment: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      cpu: cpus()[0]?.model ?? "unknown",
      ffmpeg: ffmpegVersion,
      opencv: detectorOutput.opencv_version,
      tokenizer: {
        implementation: "tiktoken",
        encoding: "o200k_base",
      },
    },
    source: {
      url: manifest.media.download_url,
      redistribution: manifest.media.redistribution,
      bytes: manifest.media.bytes,
      sha256: manifest.media.sha256,
      ffprobe: probe,
    },
    sampled_decode: {
      requested_frames: manifest.sampling.frames,
      elapsed_ms: extraction.elapsed_ms,
      frames: extraction.frames,
    },
    detector_repeatability: detectorRepeatability,
    single_reviewer_visual_audit: auditMetrics(manifest),
    conversion_fidelity: {
      openlabel_observations: sourceBoxes.length,
      avel_observations: conversion.records.filter(
        (record) => record.kind === "observe",
      ).length,
      agent_view_observations: viewBoxes.length,
      per_frame_counts_exact: true,
      bbox_and_score_values_exact: true,
      adapter_error_count: conversion.diagnostics.filter(
        (issue) => issue.severity === "error",
      ).length,
      adapter_warning_count: conversion.diagnostics.filter(
        (issue) => issue.severity === "warning",
      ).length,
      schema_issue_count: schemaIssues.length,
      runtime_error_count: runtimeErrors.length,
      generated_openlabel_sha256: generatedSourceSha256,
    },
    representations: tokenMeasurements,
    primary_ab_representation_delta: {
      source: "source_openlabel_minified",
      treatment: "avel_temporal_agent_view_minified",
      token_delta: viewTokens - sourceTokens,
      token_reduction_fraction: (sourceTokens - viewTokens) / sourceTokens,
    },
    artifacts: {
      generated_openlabel: basename(sourcePath),
      generated_avel_jsonl: "vtest-hog.avel.jsonl",
      generated_agent_view: "vtest-hog.agent-view.json",
      detector_output: basename(detectorOutputPath),
    },
  };

  const output = `${JSON.stringify(report, null, 2)}\n`;
  await writeFile(join(options.workspace, "real-video-report.json"), output);
  if (options.report !== undefined) {
    await mkdir(dirname(options.report), { recursive: true });
    await writeFile(options.report, output);
  }
  process.stdout.write(output);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack : String(error));
  process.exitCode = 1;
});
