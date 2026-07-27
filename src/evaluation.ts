import { performance } from "node:perf_hooks";

import { AvelRuntime } from "./runtime.js";
import type {
  AttributeValue,
  AvelRecord,
  Bbox2d,
  ObservationRecord,
} from "./types.js";
import { validateRecord } from "./validator.js";

export const AVEL_EVAL_VERSION = "0.1" as const;

export interface EvaluationGoldObservation {
  track_id: string;
  type: string;
  event_time: string;
  geometry?: {
    coordinate_space: "normalized";
    xywh: [number, number, number, number];
  };
  confidence?: number;
  semantic_attributes?: Record<string, AttributeValue>;
  evidence_required?: boolean;
}

export interface EvaluationThresholds {
  matching_iou_min: number;
  matching_time_tolerance_ms: number;
  bbox_iou_threshold: number;
  temporal_tolerance_ms: number;
  observation_f1_min: number;
  type_accuracy_min: number;
  bbox_mean_iou_min: number;
  bbox_iou_pass_rate_min: number;
  temporal_mae_ms_max: number;
  temporal_within_tolerance_rate_min: number;
  confidence_mae_max: number;
  attribute_f1_min: number;
  evidence_grounding_rate_min: number;
  identity_consistency_min: number;
  schema_valid_rate_min: number;
  max_errors: number;
  determinism_required: boolean;
}

export interface EvaluationScenario {
  scenario_id: string;
  format: string;
  gold_observations: EvaluationGoldObservation[];
  thresholds?: Partial<EvaluationThresholds>;
}

export interface EvaluationConversion {
  records: AvelRecord[];
  diagnostics: Array<{ severity: "error" | "warning" }>;
}

export interface EvaluationOptions {
  iterations?: number;
  warmupIterations?: number;
  thresholds?: Partial<EvaluationThresholds>;
}

export interface EvaluationGate {
  actual: number | boolean | null;
  operator: ">=" | "<=" | "==";
  threshold: number | boolean;
  applicable: boolean;
  passed: boolean;
}

export interface EvaluationCounts {
  gold_observations: number;
  actual_observations: number;
  matched_observations: number;
  expected_boxes: number;
  boxes_at_threshold: number;
  expected_confidences: number;
  expected_attributes: number;
  correct_attributes: number;
  unexpected_attribute_values: number;
  evidence_required: number;
  evidence_grounded: number;
  identity_tracks: number;
  consistent_identity_tracks: number;
  gold_tracks: number;
  mostly_tracked_tracks: number;
  partially_tracked_tracks: number;
  mostly_lost_tracks: number;
  identity_true_positives: number;
  identity_false_positives: number;
  identity_false_negatives: number;
  id_switches: number;
  fragmentations: number;
  records: number;
  schema_valid_records: number;
}

export interface EvaluationMetrics {
  observation_precision: number;
  observation_recall: number;
  observation_f1: number;
  type_accuracy: number | null;
  bbox_mean_iou: number | null;
  bbox_iou_pass_rate: number | null;
  temporal_mae_ms: number | null;
  temporal_within_tolerance_rate: number | null;
  confidence_mae: number | null;
  attribute_precision: number | null;
  attribute_recall: number | null;
  attribute_f1: number | null;
  evidence_grounding_rate: number | null;
  identity_consistency: number | null;
  track_coverage_mean: number | null;
  mostly_tracked_rate: number | null;
  mostly_lost_rate: number | null;
  identity_precision: number | null;
  identity_recall: number | null;
  identity_f1: number | null;
  id_switches_per_100_observations: number | null;
  fragmentations_per_track: number | null;
  schema_valid_rate: number;
}

export interface EvaluationScenarioReport {
  scenario_id: string;
  format: string;
  passed: boolean;
  iterations: number;
  matching: {
    algorithm: "maximum_cardinality_maximum_weight_bipartite";
    cardinality_first: true;
  };
  counts: EvaluationCounts;
  metrics: EvaluationMetrics;
  diagnostics: {
    adapter_errors: number;
    adapter_warnings: number;
    schema_errors: number;
    runtime_errors: number;
    runtime_warnings: number;
    total_errors: number;
  };
  determinism: {
    repeated_output_identical: boolean;
  };
  sizes: {
    source_bytes: number;
    avel_jsonl_bytes: number;
    projected_state_bytes: number;
    bytes_per_gold_observation: number | null;
  };
  latency_ms: {
    end_to_end_mean: number;
    end_to_end_p95: number;
    observations_per_second: number | null;
  };
  thresholds: EvaluationThresholds;
  gates: Record<string, EvaluationGate>;
}

interface ActualObservation {
  record: ObservationRecord;
  type: string | undefined;
  geometry: [number, number, number, number] | undefined;
  semanticAttributes: Record<string, AttributeValue>;
}

interface Match {
  goldIndex: number;
  actualIndex: number;
  iou: number | undefined;
  temporalErrorMs: number;
}

interface RecordAssessment {
  counts: EvaluationCounts;
  metrics: EvaluationMetrics;
  diagnostics: EvaluationScenarioReport["diagnostics"];
  jsonl: string;
  projectedState: string;
}

export const DEFAULT_EVALUATION_THRESHOLDS: EvaluationThresholds = {
  matching_iou_min: 0.1,
  matching_time_tolerance_ms: 1_000,
  bbox_iou_threshold: 0.5,
  temporal_tolerance_ms: 40,
  observation_f1_min: 1,
  type_accuracy_min: 1,
  bbox_mean_iou_min: 0.99,
  bbox_iou_pass_rate_min: 1,
  temporal_mae_ms_max: 1,
  temporal_within_tolerance_rate_min: 1,
  confidence_mae_max: 0.001,
  attribute_f1_min: 1,
  evidence_grounding_rate_min: 1,
  identity_consistency_min: 1,
  schema_valid_rate_min: 1,
  max_errors: 0,
  determinism_required: true,
};

function rounded(value: number, digits = 6): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function checkedIterationCount(
  value: number | undefined,
  fallback: number,
  name: string,
  allowZero = false,
): number {
  const result = value ?? fallback;
  const minimum = allowZero ? 0 : 1;
  if (!Number.isInteger(result) || result < minimum || result > 10_000) {
    throw new RangeError(
      `${name} must be an integer between ${minimum} and 10000.`,
    );
  }
  return result;
}

function ratio(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : rounded(numerator / denominator);
}

function f1(precision: number, recall: number): number {
  return precision + recall === 0
    ? 0
    : rounded((2 * precision * recall) / (precision + recall));
}

function mean(values: number[]): number | null {
  return values.length === 0
    ? null
    : rounded(
        values.reduce((sum, value) => sum + value, 0) / values.length,
      );
}

function percentile(values: number[], fraction: number): number {
  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.max(0, Math.ceil(sorted.length * fraction) - 1);
  return rounded(sorted[index] ?? 0, 3);
}

function normalizedGeometry(
  geometry: Bbox2d | undefined,
  width: number | undefined,
  height: number | undefined,
): [number, number, number, number] | undefined {
  if (geometry === undefined) {
    return undefined;
  }
  if (geometry.coordinate_space === "normalized") {
    return geometry.xywh;
  }
  if (
    width === undefined ||
    height === undefined ||
    width <= 0 ||
    height <= 0
  ) {
    return undefined;
  }
  const [x, y, boxWidth, boxHeight] = geometry.xywh;
  return [x / width, y / height, boxWidth / width, boxHeight / height];
}

export function bboxIoU(
  left: readonly [number, number, number, number],
  right: readonly [number, number, number, number],
): number {
  const [leftX, leftY, leftWidth, leftHeight] = left;
  const [rightX, rightY, rightWidth, rightHeight] = right;
  const intersectionWidth = Math.max(
    0,
    Math.min(leftX + leftWidth, rightX + rightWidth) -
      Math.max(leftX, rightX),
  );
  const intersectionHeight = Math.max(
    0,
    Math.min(leftY + leftHeight, rightY + rightHeight) -
      Math.max(leftY, rightY),
  );
  const intersection = intersectionWidth * intersectionHeight;
  const union =
    leftWidth * leftHeight + rightWidth * rightHeight - intersection;
  return union <= 0 ? 0 : rounded(intersection / union);
}

function canonicalAttributes(
  attributes: Record<string, AttributeValue> | undefined,
): Record<string, AttributeValue> {
  if (attributes === undefined) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(attributes).map(([key, value]) => [
      key.includes("/") ? (key.split("/").at(-1) ?? key) : key,
      value,
    ]),
  );
}

function actualObservations(records: AvelRecord[]): ActualObservation[] {
  const entities = new Map(
    records
      .filter((record) => record.kind === "entity")
      .map((record) => [record.entity.entity_id, record.entity] as const),
  );
  const streams = new Map(
    records
      .filter((record) => record.kind === "stream")
      .map((record) => [record.stream_id, record.stream] as const),
  );

  return records
    .filter((record): record is ObservationRecord => record.kind === "observe")
    .map((record) => {
      const stream = streams.get(record.stream_id);
      return {
        record,
        type: entities.get(record.subject)?.type.trim().toLowerCase(),
        geometry: normalizedGeometry(
          record.geometry,
          stream?.width,
          stream?.height,
        ),
        semanticAttributes: canonicalAttributes(record.attributes),
      };
    });
}

/**
 * Returns a deterministic maximum-weight one-to-one assignment.
 *
 * Rows may remain unmatched through private dummy columns. `null` and missing
 * cells are forbidden edges, while any finite numeric value is assignable.
 * The implementation is the O(n^3) primal-dual Hungarian algorithm and does
 * not require a native or third-party numerical dependency.
 */
export function maximumWeightAssignment(
  weights: ReadonlyArray<ReadonlyArray<number | null>>,
): Array<[row: number, column: number]> {
  const rowCount = weights.length;
  const realColumnCount = weights.reduce(
    (maximum, row) => Math.max(maximum, row.length),
    0,
  );
  if (rowCount === 0 || realColumnCount === 0) {
    return [];
  }

  // A private dummy column per row makes "unmatched" always feasible.
  const columnCount = realColumnCount + rowCount;
  const finiteWeights = weights.flatMap((row) =>
    row.filter((value): value is number =>
      value !== null && Number.isFinite(value),
    ),
  );
  const maximumWeight = Math.max(0, ...finiteWeights);
  const invalidCost = maximumWeight + 1;
  const potentialsByRow = new Array<number>(rowCount + 1).fill(0);
  const potentialsByColumn = new Array<number>(columnCount + 1).fill(0);
  const matchedRowByColumn = new Array<number>(columnCount + 1).fill(0);
  const previousColumn = new Array<number>(columnCount + 1).fill(0);

  const cost = (row: number, column: number): number => {
    if (column >= realColumnCount) {
      return maximumWeight;
    }
    const value = weights[row]?.[column];
    return value === undefined || value === null || !Number.isFinite(value)
      ? invalidCost
      : maximumWeight - value;
  };

  for (let row = 1; row <= rowCount; row += 1) {
    matchedRowByColumn[0] = row;
    let currentColumn = 0;
    const minimumReducedCost = new Array<number>(columnCount + 1).fill(
      Number.POSITIVE_INFINITY,
    );
    const usedColumns = new Array<boolean>(columnCount + 1).fill(false);

    do {
      usedColumns[currentColumn] = true;
      const currentRow = matchedRowByColumn[currentColumn] ?? 0;
      let delta = Number.POSITIVE_INFINITY;
      let nextColumn = 0;

      for (let column = 1; column <= columnCount; column += 1) {
        if (usedColumns[column]) {
          continue;
        }
        const reducedCost =
          cost(currentRow - 1, column - 1) -
          (potentialsByRow[currentRow] ?? 0) -
          (potentialsByColumn[column] ?? 0);
        if (reducedCost < (minimumReducedCost[column] ?? Infinity)) {
          minimumReducedCost[column] = reducedCost;
          previousColumn[column] = currentColumn;
        }
        if ((minimumReducedCost[column] ?? Infinity) < delta) {
          delta = minimumReducedCost[column] ?? Infinity;
          nextColumn = column;
        }
      }

      for (let column = 0; column <= columnCount; column += 1) {
        if (usedColumns[column]) {
          const matchedRow = matchedRowByColumn[column] ?? 0;
          potentialsByRow[matchedRow] =
            (potentialsByRow[matchedRow] ?? 0) + delta;
          potentialsByColumn[column] =
            (potentialsByColumn[column] ?? 0) - delta;
        } else {
          minimumReducedCost[column] =
            (minimumReducedCost[column] ?? Infinity) - delta;
        }
      }
      currentColumn = nextColumn;
    } while ((matchedRowByColumn[currentColumn] ?? 0) !== 0);

    do {
      const prior = previousColumn[currentColumn] ?? 0;
      matchedRowByColumn[currentColumn] =
        matchedRowByColumn[prior] ?? 0;
      currentColumn = prior;
    } while (currentColumn !== 0);
  }

  const assignments: Array<[number, number]> = [];
  for (let column = 1; column <= realColumnCount; column += 1) {
    const row = (matchedRowByColumn[column] ?? 0) - 1;
    if (row < 0) {
      continue;
    }
    const value = weights[row]?.[column - 1];
    if (value !== undefined && value !== null && Number.isFinite(value)) {
      assignments.push([row, column - 1]);
    }
  }
  return assignments.sort(([leftRow], [rightRow]) => leftRow - rightRow);
}

function matchObservations(
  gold: EvaluationGoldObservation[],
  actual: ActualObservation[],
  thresholds: EvaluationThresholds,
): Match[] {
  const candidates = new Map<string, Match>();
  const weights: Array<Array<number | null>> = Array.from(
    { length: gold.length },
    () => new Array<number | null>(actual.length).fill(null),
  );
  const cardinalityBonus = gold.length + actual.length + 1;

  for (const [goldIndex, expected] of gold.entries()) {
    const expectedTime = Date.parse(expected.event_time);
    for (const [actualIndex, observed] of actual.entries()) {
      const observedTime = Date.parse(observed.record.event_time);
      const temporalErrorMs = Math.abs(observedTime - expectedTime);
      if (
        !Number.isFinite(temporalErrorMs) ||
        temporalErrorMs > thresholds.matching_time_tolerance_ms
      ) {
        continue;
      }

      let iou: number | undefined;
      if (expected.geometry !== undefined) {
        if (observed.geometry === undefined) {
          continue;
        }
        iou = bboxIoU(expected.geometry.xywh, observed.geometry);
        if (iou < thresholds.matching_iou_min) {
          continue;
        }
      }

      const match: Match = {
        goldIndex,
        actualIndex,
        iou,
        temporalErrorMs,
      };
      const temporalQuality =
        thresholds.matching_time_tolerance_ms === 0
          ? 1
          : 1 -
            temporalErrorMs / thresholds.matching_time_tolerance_ms;
      weights[goldIndex]![actualIndex] =
        cardinalityBonus + (iou ?? 1) + temporalQuality / 1_000;
      candidates.set(`${goldIndex}:${actualIndex}`, match);
    }
  }

  return maximumWeightAssignment(weights)
    .map(([goldIndex, actualIndex]) =>
      candidates.get(`${goldIndex}:${actualIndex}`),
    )
    .filter((match): match is Match => match !== undefined);
}

function assessTracking(
  gold: EvaluationGoldObservation[],
  observed: ActualObservation[],
  matches: Match[],
): {
  counts: Pick<
    EvaluationCounts,
    | "identity_tracks"
    | "consistent_identity_tracks"
    | "gold_tracks"
    | "mostly_tracked_tracks"
    | "partially_tracked_tracks"
    | "mostly_lost_tracks"
    | "identity_true_positives"
    | "identity_false_positives"
    | "identity_false_negatives"
    | "id_switches"
    | "fragmentations"
  >;
  metrics: Pick<
    EvaluationMetrics,
    | "identity_consistency"
    | "track_coverage_mean"
    | "mostly_tracked_rate"
    | "mostly_lost_rate"
    | "identity_precision"
    | "identity_recall"
    | "identity_f1"
    | "id_switches_per_100_observations"
    | "fragmentations_per_track"
  >;
} {
  const matchByGoldIndex = new Map(
    matches.map((match) => [match.goldIndex, match] as const),
  );
  const goldTracks = new Map<string, number[]>();
  for (const [index, item] of gold.entries()) {
    const indexes = goldTracks.get(item.track_id);
    if (indexes === undefined) {
      goldTracks.set(item.track_id, [index]);
    } else {
      indexes.push(index);
    }
  }
  for (const indexes of goldTracks.values()) {
    indexes.sort((left, right) => {
      const leftTime = Date.parse(gold[left]?.event_time ?? "");
      const rightTime = Date.parse(gold[right]?.event_time ?? "");
      return leftTime - rightTime || left - right;
    });
  }

  let identityTracks = 0;
  let consistentIdentityTracks = 0;
  let mostlyTrackedTracks = 0;
  let partiallyTrackedTracks = 0;
  let mostlyLostTracks = 0;
  let idSwitches = 0;
  let fragmentations = 0;
  const coverages: number[] = [];

  for (const indexes of goldTracks.values()) {
    const subjects = indexes.map((goldIndex) => {
      const match = matchByGoldIndex.get(goldIndex);
      return match === undefined
        ? undefined
        : observed[match.actualIndex]?.record.subject;
    });
    const matchedCount = subjects.filter(
      (subject): subject is string => subject !== undefined,
    ).length;
    const coverage = matchedCount / indexes.length;
    coverages.push(coverage);
    if (coverage >= 0.8) {
      mostlyTrackedTracks += 1;
    } else if (coverage < 0.2) {
      mostlyLostTracks += 1;
    } else {
      partiallyTrackedTracks += 1;
    }

    if (indexes.length >= 2) {
      identityTracks += 1;
      if (
        matchedCount === indexes.length &&
        new Set(subjects).size === 1
      ) {
        consistentIdentityTracks += 1;
      }
    }

    let lastMatchedSubject: string | undefined;
    let gapAfterMatch = false;
    for (const subject of subjects) {
      if (subject === undefined) {
        if (lastMatchedSubject !== undefined) {
          gapAfterMatch = true;
        }
        continue;
      }
      if (
        lastMatchedSubject !== undefined &&
        subject !== lastMatchedSubject
      ) {
        idSwitches += 1;
      }
      if (gapAfterMatch) {
        fragmentations += 1;
      }
      lastMatchedSubject = subject;
      gapAfterMatch = false;
    }
  }

  const goldTrackIds = [...goldTracks.keys()];
  const actualSubjects = [
    ...new Set(observed.map((item) => item.record.subject)),
  ];
  const goldTrackIndex = new Map(
    goldTrackIds.map((id, index) => [id, index] as const),
  );
  const actualSubjectIndex = new Map(
    actualSubjects.map((id, index) => [id, index] as const),
  );
  const identityOverlap: Array<Array<number | null>> = Array.from(
    { length: goldTrackIds.length },
    () => new Array<number | null>(actualSubjects.length).fill(null),
  );
  for (const match of matches) {
    const trackId = gold[match.goldIndex]?.track_id;
    const subject = observed[match.actualIndex]?.record.subject;
    const row = trackId === undefined ? undefined : goldTrackIndex.get(trackId);
    const column =
      subject === undefined ? undefined : actualSubjectIndex.get(subject);
    if (row === undefined || column === undefined) {
      continue;
    }
    identityOverlap[row]![column] =
      (identityOverlap[row]?.[column] ?? 0) + 1;
  }
  const identityTruePositives = maximumWeightAssignment(identityOverlap)
    .map(([row, column]) => identityOverlap[row]?.[column] ?? 0)
    .reduce((sum, value) => sum + value, 0);
  const identityFalsePositives =
    observed.length - identityTruePositives;
  const identityFalseNegatives = gold.length - identityTruePositives;
  const identityPrecision =
    observed.length === 0
      ? null
      : ratio(identityTruePositives, observed.length);
  const identityRecall =
    gold.length === 0 ? null : ratio(identityTruePositives, gold.length);
  const identityF1Denominator =
    2 * identityTruePositives +
    identityFalsePositives +
    identityFalseNegatives;

  return {
    counts: {
      identity_tracks: identityTracks,
      consistent_identity_tracks: consistentIdentityTracks,
      gold_tracks: goldTracks.size,
      mostly_tracked_tracks: mostlyTrackedTracks,
      partially_tracked_tracks: partiallyTrackedTracks,
      mostly_lost_tracks: mostlyLostTracks,
      identity_true_positives: identityTruePositives,
      identity_false_positives: identityFalsePositives,
      identity_false_negatives: identityFalseNegatives,
      id_switches: idSwitches,
      fragmentations,
    },
    metrics: {
      identity_consistency:
        identityTracks === 0
          ? null
          : ratio(consistentIdentityTracks, identityTracks),
      track_coverage_mean: mean(coverages),
      mostly_tracked_rate:
        goldTracks.size === 0
          ? null
          : ratio(mostlyTrackedTracks, goldTracks.size),
      mostly_lost_rate:
        goldTracks.size === 0
          ? null
          : ratio(mostlyLostTracks, goldTracks.size),
      identity_precision: identityPrecision,
      identity_recall: identityRecall,
      identity_f1:
        identityF1Denominator === 0
          ? null
          : rounded(
              (2 * identityTruePositives) / identityF1Denominator,
            ),
      id_switches_per_100_observations:
        gold.length === 0 ? null : rounded((idSwitches * 100) / gold.length),
      fragmentations_per_track:
        goldTracks.size === 0
          ? null
          : rounded(fragmentations / goldTracks.size),
    },
  };
}

function assessRecords(
  records: AvelRecord[],
  adapterDiagnostics: EvaluationConversion["diagnostics"],
  gold: EvaluationGoldObservation[],
  thresholds: EvaluationThresholds,
): RecordAssessment {
  const observed = actualObservations(records);
  const matches = matchObservations(gold, observed, thresholds);
  const evidenceIds = new Set(
    records
      .filter((record) => record.kind === "evidence")
      .map((record) => record.evidence.evidence_id),
  );
  const schemaResults = records.map((record) => validateRecord(record));
  const runtime = new AvelRuntime();
  runtime.applyAll(records);
  const snapshot = runtime.snapshot();

  const ious: number[] = [];
  const temporalErrors: number[] = [];
  const confidenceErrors: number[] = [];
  let typesCorrect = 0;
  let expectedConfidences = 0;
  let expectedAttributes = 0;
  let correctAttributes = 0;
  let unexpectedAttributeValues = 0;
  let evidenceRequired = 0;
  let evidenceGrounded = 0;

  for (const match of matches) {
    const expected = gold[match.goldIndex];
    const actual = observed[match.actualIndex];
    if (expected === undefined || actual === undefined) {
      continue;
    }
    if (actual.type === expected.type.trim().toLowerCase()) {
      typesCorrect += 1;
    }
    if (expected.geometry !== undefined) {
      ious.push(match.iou ?? 0);
    }
    temporalErrors.push(match.temporalErrorMs);

    if (expected.confidence !== undefined) {
      expectedConfidences += 1;
      confidenceErrors.push(
        actual.record.confidence === undefined
          ? 1
          : Math.abs(actual.record.confidence - expected.confidence),
      );
    }

    for (const [name, value] of Object.entries(
      expected.semantic_attributes ?? {},
    )) {
      expectedAttributes += 1;
      if (
        Object.hasOwn(actual.semanticAttributes, name) &&
        JSON.stringify(actual.semanticAttributes[name]) ===
          JSON.stringify(value)
      ) {
        correctAttributes += 1;
      } else if (Object.hasOwn(actual.semanticAttributes, name)) {
        unexpectedAttributeValues += 1;
      }
    }

    if (expected.evidence_required !== false) {
      evidenceRequired += 1;
      if (
        actual.record.evidence.length > 0 &&
        actual.record.evidence.every((id) => evidenceIds.has(id))
      ) {
        evidenceGrounded += 1;
      }
    }
  }

  const matchedGoldIndexes = new Set(matches.map((match) => match.goldIndex));
  for (const [goldIndex, expected] of gold.entries()) {
    if (matchedGoldIndexes.has(goldIndex)) {
      continue;
    }
    if (expected.geometry !== undefined) {
      ious.push(0);
    }
    if (expected.confidence !== undefined) {
      expectedConfidences += 1;
      confidenceErrors.push(1);
    }
    expectedAttributes += Object.keys(
      expected.semantic_attributes ?? {},
    ).length;
    if (expected.evidence_required !== false) {
      evidenceRequired += 1;
    }
  }

  const tracking = assessTracking(gold, observed, matches);

  const precision = ratio(matches.length, observed.length);
  const recall = ratio(matches.length, gold.length);
  const attributePrecision =
    expectedAttributes === 0
      ? null
      : ratio(
          correctAttributes,
          correctAttributes + unexpectedAttributeValues,
        );
  const attributeRecall =
    expectedAttributes === 0
      ? null
      : ratio(correctAttributes, expectedAttributes);
  const runtimeErrors = snapshot.diagnostics.filter(
    (issue) => issue.severity === "error",
  ).length;
  const runtimeWarnings = snapshot.diagnostics.filter(
    (issue) => issue.severity === "warning",
  ).length;
  const schemaErrors = schemaResults.filter((result) => !result.valid).length;
  const adapterErrors = adapterDiagnostics.filter(
    (issue) => issue.severity === "error",
  ).length;
  const adapterWarnings = adapterDiagnostics.filter(
    (issue) => issue.severity === "warning",
  ).length;
  const jsonl =
    records.length === 0
      ? ""
      : `${records.map((record) => JSON.stringify(record)).join("\n")}\n`;

  return {
    counts: {
      gold_observations: gold.length,
      actual_observations: observed.length,
      matched_observations: matches.length,
      expected_boxes: gold.filter((item) => item.geometry !== undefined).length,
      boxes_at_threshold: ious.filter(
        (iou) => iou >= thresholds.bbox_iou_threshold,
      ).length,
      expected_confidences: expectedConfidences,
      expected_attributes: expectedAttributes,
      correct_attributes: correctAttributes,
      unexpected_attribute_values: unexpectedAttributeValues,
      evidence_required: evidenceRequired,
      evidence_grounded: evidenceGrounded,
      ...tracking.counts,
      records: records.length,
      schema_valid_records: records.length - schemaErrors,
    },
    metrics: {
      observation_precision: precision,
      observation_recall: recall,
      observation_f1: f1(precision, recall),
      type_accuracy:
        matches.length === 0 ? null : ratio(typesCorrect, matches.length),
      bbox_mean_iou: mean(ious),
      bbox_iou_pass_rate:
        ious.length === 0
          ? null
          : ratio(
              ious.filter((iou) => iou >= thresholds.bbox_iou_threshold)
                .length,
              ious.length,
            ),
      temporal_mae_ms: mean(temporalErrors),
      temporal_within_tolerance_rate:
        temporalErrors.length === 0
          ? null
          : ratio(
              temporalErrors.filter(
                (value) => value <= thresholds.temporal_tolerance_ms,
              ).length,
              temporalErrors.length,
            ),
      confidence_mae: mean(confidenceErrors),
      attribute_precision: attributePrecision,
      attribute_recall: attributeRecall,
      attribute_f1:
        attributePrecision === null || attributeRecall === null
          ? null
          : f1(attributePrecision, attributeRecall),
      evidence_grounding_rate:
        evidenceRequired === 0
          ? null
          : ratio(evidenceGrounded, evidenceRequired),
      ...tracking.metrics,
      schema_valid_rate: ratio(records.length - schemaErrors, records.length),
    },
    diagnostics: {
      adapter_errors: adapterErrors,
      adapter_warnings: adapterWarnings,
      schema_errors: schemaErrors,
      runtime_errors: runtimeErrors,
      runtime_warnings: runtimeWarnings,
      total_errors: adapterErrors + schemaErrors + runtimeErrors,
    },
    jsonl,
    projectedState: JSON.stringify(snapshot),
  };
}

function minimumGate(
  actual: number | null,
  threshold: number,
  applicable = true,
): EvaluationGate {
  return {
    actual,
    operator: ">=",
    threshold,
    applicable,
    passed: !applicable || (actual !== null && actual >= threshold),
  };
}

function maximumGate(
  actual: number | null,
  threshold: number,
  applicable = true,
): EvaluationGate {
  return {
    actual,
    operator: "<=",
    threshold,
    applicable,
    passed: !applicable || (actual !== null && actual <= threshold),
  };
}

function equalityGate(
  actual: boolean,
  threshold: boolean,
): EvaluationGate {
  return {
    actual,
    operator: "==",
    threshold,
    applicable: true,
    passed: actual === threshold,
  };
}

export function evaluateAdapterScenario(
  source: string,
  convert: () => EvaluationConversion,
  scenario: EvaluationScenario,
  options: EvaluationOptions = {},
): EvaluationScenarioReport {
  const iterations = checkedIterationCount(
    options.iterations,
    20,
    "iterations",
  );
  const warmupIterations = checkedIterationCount(
    options.warmupIterations,
    2,
    "warmupIterations",
    true,
  );
  const thresholds: EvaluationThresholds = {
    ...DEFAULT_EVALUATION_THRESHOLDS,
    ...options.thresholds,
    ...scenario.thresholds,
  };

  for (let index = 0; index < warmupIterations; index += 1) {
    const conversion = convert();
    assessRecords(
      conversion.records,
      conversion.diagnostics,
      scenario.gold_observations,
      thresholds,
    );
  }

  let representative:
    | {
        assessment: RecordAssessment;
      }
    | undefined;
  let signature: string | undefined;
  let deterministic = true;
  const elapsed: number[] = [];

  for (let index = 0; index < iterations; index += 1) {
    const startedAt = performance.now();
    const conversion = convert();
    const assessment = assessRecords(
      conversion.records,
      conversion.diagnostics,
      scenario.gold_observations,
      thresholds,
    );
    elapsed.push(performance.now() - startedAt);
    const currentSignature = JSON.stringify({
      records: conversion.records,
      diagnostics: conversion.diagnostics,
    });
    if (signature === undefined) {
      signature = currentSignature;
    } else if (signature !== currentSignature) {
      deterministic = false;
    }
    representative ??= { assessment };
  }

  if (representative === undefined) {
    throw new Error("Evaluation did not produce a representative iteration.");
  }

  const { assessment } = representative;
  const meanLatency = mean(elapsed) ?? 0;
  const gates: Record<string, EvaluationGate> = {
    observation_f1: minimumGate(
      assessment.metrics.observation_f1,
      thresholds.observation_f1_min,
    ),
    type_accuracy: minimumGate(
      assessment.metrics.type_accuracy,
      thresholds.type_accuracy_min,
    ),
    bbox_mean_iou: minimumGate(
      assessment.metrics.bbox_mean_iou,
      thresholds.bbox_mean_iou_min,
      assessment.counts.expected_boxes > 0,
    ),
    bbox_iou_pass_rate: minimumGate(
      assessment.metrics.bbox_iou_pass_rate,
      thresholds.bbox_iou_pass_rate_min,
      assessment.counts.expected_boxes > 0,
    ),
    temporal_mae_ms: maximumGate(
      assessment.metrics.temporal_mae_ms,
      thresholds.temporal_mae_ms_max,
    ),
    temporal_within_tolerance_rate: minimumGate(
      assessment.metrics.temporal_within_tolerance_rate,
      thresholds.temporal_within_tolerance_rate_min,
    ),
    confidence_mae: maximumGate(
      assessment.metrics.confidence_mae,
      thresholds.confidence_mae_max,
      assessment.counts.expected_confidences > 0,
    ),
    attribute_f1: minimumGate(
      assessment.metrics.attribute_f1,
      thresholds.attribute_f1_min,
      assessment.counts.expected_attributes > 0,
    ),
    evidence_grounding_rate: minimumGate(
      assessment.metrics.evidence_grounding_rate,
      thresholds.evidence_grounding_rate_min,
      assessment.counts.evidence_required > 0,
    ),
    identity_consistency: minimumGate(
      assessment.metrics.identity_consistency,
      thresholds.identity_consistency_min,
      assessment.counts.identity_tracks > 0,
    ),
    schema_valid_rate: minimumGate(
      assessment.metrics.schema_valid_rate,
      thresholds.schema_valid_rate_min,
    ),
    total_errors: maximumGate(
      assessment.diagnostics.total_errors,
      thresholds.max_errors,
    ),
    determinism: equalityGate(
      deterministic,
      thresholds.determinism_required,
    ),
  };
  const avelBytes = Buffer.byteLength(assessment.jsonl);
  const sourceBytes = Buffer.byteLength(source);

  return {
    scenario_id: scenario.scenario_id,
    format: scenario.format,
    passed: Object.values(gates).every((gate) => gate.passed),
    iterations,
    matching: {
      algorithm: "maximum_cardinality_maximum_weight_bipartite",
      cardinality_first: true,
    },
    counts: assessment.counts,
    metrics: assessment.metrics,
    diagnostics: assessment.diagnostics,
    determinism: {
      repeated_output_identical: deterministic,
    },
    sizes: {
      source_bytes: sourceBytes,
      avel_jsonl_bytes: avelBytes,
      projected_state_bytes: Buffer.byteLength(assessment.projectedState),
      bytes_per_gold_observation:
        scenario.gold_observations.length === 0
          ? null
          : rounded(avelBytes / scenario.gold_observations.length, 3),
    },
    latency_ms: {
      end_to_end_mean: rounded(meanLatency, 3),
      end_to_end_p95: percentile(elapsed, 0.95),
      observations_per_second:
        meanLatency === 0
          ? null
          : rounded(
              (scenario.gold_observations.length * 1_000) / meanLatency,
              3,
            ),
    },
    thresholds,
    gates,
  };
}
