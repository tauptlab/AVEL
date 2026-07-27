import assert from "node:assert/strict";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { convertOnvifMetadata } from "../src/adapters/onvif.js";
import {
  EvaluationManifestError,
  bboxIoU,
  evaluateAdapterScenario,
  evaluateCorpus,
  maximumWeightAssignment,
  type EvaluationGoldObservation,
} from "../src/evaluation-runner.js";

const vehicleSource = readFileSync(
  new URL("../../examples/onvif-metadata.xml", import.meta.url),
  "utf8",
);
const crossingSource = readFileSync(
  new URL(
    "../../evaluation/fixtures/crossing-persons.onvif.xml",
    import.meta.url,
  ),
  "utf8",
);
const vehicleGold: EvaluationGoldObservation[] = [
  {
    track_id: "vehicle:22",
    type: "vehicle",
    event_time: "2026-07-27T03:03:14.220Z",
    geometry: {
      coordinate_space: "normalized",
      xywh: [0.03125, 0.833333, 0.125, 0.104167],
    },
    confidence: 0.93,
    semantic_attributes: { class_label: "Vehicle" },
    evidence_required: true,
  },
  {
    track_id: "vehicle:22",
    type: "vehicle",
    event_time: "2026-07-27T03:03:14.720Z",
    geometry: {
      coordinate_space: "normalized",
      xywh: [0.0625, 0.791667, 0.125, 0.125],
    },
    confidence: 0.88,
    semantic_attributes: { class_label: "Car", idle: true },
    evidence_required: true,
  },
];
const crossingCases: Array<[string, string, number, number]> = [
  ["person:p1", "2026-07-27T04:00:00.000Z", 0.1, 0.95],
  ["person:p2", "2026-07-27T04:00:00.000Z", 0.8, 0.9],
  ["person:p1", "2026-07-27T04:00:00.040Z", 0.4, 0.95],
  ["person:p2", "2026-07-27T04:00:00.040Z", 0.5, 0.9],
  ["person:p1", "2026-07-27T04:00:00.080Z", 0.7, 0.95],
  ["person:p2", "2026-07-27T04:00:00.080Z", 0.2, 0.9],
];
const crossingGold: EvaluationGoldObservation[] = crossingCases.map(
  ([trackId, eventTime, x, confidence]) => ({
    track_id: trackId,
    type: "person",
    event_time: eventTime,
    geometry: {
      coordinate_space: "normalized",
      xywh: [x, 0.2, 0.1, 0.2],
    },
    confidence,
    semantic_attributes: { class_label: "Person" },
    evidence_required: true,
  }),
);

test("bbox IoU has stable boundary behavior", () => {
  assert.equal(bboxIoU([0, 0, 1, 1], [0, 0, 1, 1]), 1);
  assert.equal(bboxIoU([0, 0, 0.5, 0.5], [0.5, 0.5, 0.5, 0.5]), 0);
  assert.equal(
    bboxIoU([0, 0, 1, 1], [0.5, 0, 1, 1]),
    0.333333,
  );
});

test("maximum-weight assignment resolves a greedy matching trap", () => {
  assert.deepEqual(
    maximumWeightAssignment([
      [0.888, 0.75],
      [0.187, null],
    ]),
    [
      [0, 1],
      [1, 0],
    ],
  );
});

test("gold vehicle conversion passes every fidelity gate", () => {
  const report = evaluateAdapterScenario(
    vehicleSource,
    () =>
      convertOnvifMetadata(vehicleSource, {
        streamId: "eval:vehicle",
        width: 640,
        height: 480,
      }),
    {
      scenario_id: "vehicle",
      format: "onvif",
      gold_observations: vehicleGold,
    },
    { iterations: 2, warmupIterations: 0 },
  );

  assert.equal(report.passed, true);
  assert.equal(report.metrics.observation_f1, 1);
  assert.equal(report.metrics.bbox_mean_iou, 1);
  assert.equal(report.metrics.identity_consistency, 1);
  assert.equal(report.diagnostics.total_errors, 0);
  assert.equal(
    Object.values(report.gates).every((gate) => gate.passed),
    true,
  );
});

test("semantic, spatial, temporal, confidence, attribute, and evidence loss is detected", () => {
  const report = evaluateAdapterScenario(
    vehicleSource,
    () => {
      const conversion = structuredClone(
        convertOnvifMetadata(vehicleSource, {
          streamId: "eval:degraded",
          width: 640,
          height: 480,
        }),
      );
      const entity = conversion.records.find(
        (record) => record.kind === "entity",
      );
      if (entity?.kind === "entity") {
        entity.entity.type = "bicycle";
      }
      const observations = conversion.records.filter(
        (record) => record.kind === "observe",
      );
      const first = observations[0];
      const second = observations[1];
      if (first?.kind === "observe") {
        if (first.geometry !== undefined) {
          first.geometry.xywh[0] += 0.08;
        }
        first.confidence = 0.5;
        if (first.attributes !== undefined) {
          first.attributes["onvif/class_label"] = "Truck";
        }
        first.evidence = ["evidence:missing"];
      }
      if (second?.kind === "observe") {
        second.event_time = "2026-07-27T03:03:14.740Z";
      }
      return conversion;
    },
    {
      scenario_id: "degraded",
      format: "onvif",
      gold_observations: vehicleGold,
    },
    { iterations: 1, warmupIterations: 0 },
  );

  assert.equal(report.passed, false);
  for (const gate of [
    "type_accuracy",
    "bbox_mean_iou",
    "temporal_mae_ms",
    "confidence_mae",
    "attribute_f1",
    "evidence_grounding_rate",
  ]) {
    assert.equal(report.gates[gate]?.passed, false, `${gate} should fail`);
  }
  assert.equal(report.metrics.schema_valid_rate, 1);
});

test("identity consistency detects a track swap at a crossing", () => {
  const report = evaluateAdapterScenario(
    crossingSource,
    () => {
      const conversion = structuredClone(
        convertOnvifMetadata(crossingSource, {
          streamId: "eval:crossing",
          width: 1000,
          height: 500,
        }),
      );
      const p2 = conversion.records.find(
        (record) =>
          record.kind === "entity" &&
          record.entity.attributes?.["onvif/object_id"] === "p2",
      );
      const lastP1 = [...conversion.records]
        .reverse()
        .find(
          (record) =>
            record.kind === "observe" &&
            record.attributes?.["onvif/object_id"] === "p1",
        );
      if (p2?.kind === "entity" && lastP1?.kind === "observe") {
        lastP1.subject = p2.entity.entity_id;
      }
      return conversion;
    },
    {
      scenario_id: "crossing-swap",
      format: "onvif",
      gold_observations: crossingGold,
    },
    { iterations: 1, warmupIterations: 0 },
  );

  assert.equal(report.metrics.observation_f1, 1);
  assert.equal(report.metrics.identity_consistency, 0.5);
  assert.equal(report.metrics.identity_f1, 0.833333);
  assert.equal(report.metrics.track_coverage_mean, 1);
  assert.equal(report.counts.id_switches, 1);
  assert.equal(report.counts.fragmentations, 0);
  assert.equal(report.gates.identity_consistency?.passed, false);
});

test("tracking metrics distinguish a fragmented trajectory from an ID switch", () => {
  const report = evaluateAdapterScenario(
    crossingSource,
    () => {
      const conversion = structuredClone(
        convertOnvifMetadata(crossingSource, {
          streamId: "eval:fragmented",
          width: 1000,
          height: 500,
        }),
      );
      conversion.records = conversion.records.filter(
        (record) =>
          !(
            record.kind === "observe" &&
            record.event_time === "2026-07-27T04:00:00.040Z" &&
            record.attributes?.["onvif/object_id"] === "p1"
          ),
      );
      return conversion;
    },
    {
      scenario_id: "crossing-fragmented",
      format: "onvif",
      gold_observations: crossingGold,
    },
    { iterations: 1, warmupIterations: 0 },
  );

  assert.equal(report.metrics.observation_recall, 0.833333);
  assert.equal(report.metrics.track_coverage_mean, 0.833333);
  assert.equal(report.metrics.mostly_tracked_rate, 0.5);
  assert.equal(report.metrics.identity_f1, 0.909091);
  assert.equal(report.counts.id_switches, 0);
  assert.equal(report.counts.fragmentations, 1);
});

test("repeated output drift fails the determinism gate", () => {
  let invocation = 0;
  const report = evaluateAdapterScenario(
    vehicleSource,
    () => {
      invocation += 1;
      const conversion = structuredClone(
        convertOnvifMetadata(vehicleSource, {
          streamId: "eval:nondeterministic",
          width: 640,
          height: 480,
        }),
      );
      const first = conversion.records.find(
        (record) => record.kind === "observe",
      );
      if (first?.kind === "observe" && invocation % 2 === 0) {
        first.confidence = 0.92;
      }
      return conversion;
    },
    {
      scenario_id: "nondeterministic",
      format: "onvif",
      gold_observations: vehicleGold,
    },
    { iterations: 2, warmupIterations: 0 },
  );

  assert.equal(report.determinism.repeated_output_identical, false);
  assert.equal(report.gates.determinism?.passed, false);
  assert.equal(report.passed, false);
});

test("dimensions absent from gold are explicitly non-applicable", () => {
  const report = evaluateAdapterScenario(
    vehicleSource,
    () => {
      const conversion = convertOnvifMetadata(vehicleSource, {
        streamId: "eval:not-applicable",
        width: 640,
        height: 480,
      });
      conversion.records = conversion.records.filter(
        (record) =>
          record.event_time === "2026-07-27T03:03:14.220Z" ||
          record.kind === "stream",
      );
      return conversion;
    },
    {
      scenario_id: "not-applicable",
      format: "onvif",
      gold_observations: [
        {
          track_id: "vehicle:22",
          type: "vehicle",
          event_time: "2026-07-27T03:03:14.220Z",
          semantic_attributes: { class_label: "Vehicle" },
        },
      ],
    },
    { iterations: 1, warmupIterations: 0 },
  );

  for (const gate of [
    "bbox_mean_iou",
    "bbox_iou_pass_rate",
    "confidence_mae",
    "identity_consistency",
  ]) {
    assert.equal(report.gates[gate]?.applicable, false);
    assert.equal(report.gates[gate]?.passed, true);
  }
  assert.equal(report.gates.evidence_grounding_rate?.applicable, true);
  assert.equal(report.passed, true);
});

test("the versioned corpus produces an aggregate report", async () => {
  const manifest = fileURLToPath(
    new URL("../../evaluation/corpus-v0.1.json", import.meta.url),
  );
  const report = await evaluateCorpus(manifest, {
    iterations: 1,
    warmupIterations: 0,
  });

  assert.equal(report.summary.passed, true);
  assert.equal(report.summary.scenarios, 4);
  assert.equal(report.summary.gold_observations, 16);
  assert.equal(report.summary.matched_observations, 16);
  assert.equal(report.summary.identity_consistency, 1);
});

test("corpus validation rejects duplicate scenario identities", async () => {
  const temporaryRoot = mkdtempSync(join(tmpdir(), "avel-eval-test-"));
  try {
    const manifest = JSON.parse(
      readFileSync(
        new URL("../../evaluation/corpus-v0.1.json", import.meta.url),
        "utf8",
      ),
    ) as {
      $schema: string;
      scenarios: Array<{ scenario_id: string }>;
    };
    manifest.$schema = fileURLToPath(
      new URL(
        "../../evaluation/avel-eval-0.1.schema.json",
        import.meta.url,
      ),
    );
    const first = manifest.scenarios[0];
    const second = manifest.scenarios[1];
    assert.ok(first);
    assert.ok(second);
    second.scenario_id = first.scenario_id;
    const manifestPath = join(temporaryRoot, "duplicate.json");
    writeFileSync(manifestPath, JSON.stringify(manifest), "utf8");

    await assert.rejects(
      () => evaluateCorpus(manifestPath, { iterations: 1 }),
      (error: unknown) =>
        error instanceof EvaluationManifestError &&
        /duplicate scenario IDs/u.test(error.message),
    );
  } finally {
    rmSync(temporaryRoot, { recursive: true, force: true });
  }
});
