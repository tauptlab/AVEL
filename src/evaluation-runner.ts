import { readFile } from "node:fs/promises";
import { cpus } from "node:os";
import { dirname, resolve } from "node:path";

import {
  Ajv2020,
  type ErrorObject,
} from "ajv/dist/2020.js";
import * as formatsModule from "ajv-formats";
import type { FormatsPlugin } from "ajv-formats";

import {
  convertOnvifMetadata,
  type OnvifAdapterOptions,
} from "./adapters/onvif.js";
import {
  convertOpenLabel,
  type OpenLabelAdapterOptions,
} from "./adapters/openlabel.js";
import {
  AVEL_EVAL_VERSION,
  evaluateAdapterScenario,
  type EvaluationGoldObservation,
  type EvaluationOptions,
  type EvaluationScenarioReport,
  type EvaluationThresholds,
} from "./evaluation.js";

export interface EvaluationCorpusScenario {
  scenario_id: string;
  format: "onvif" | "openlabel";
  source: string;
  adapter_options: Record<string, string | number>;
  gold_observations: EvaluationGoldObservation[];
  thresholds?: Partial<EvaluationThresholds>;
}

export interface EvaluationCorpusManifest {
  $schema?: string;
  avel_eval: typeof AVEL_EVAL_VERSION;
  corpus_id: string;
  title: string;
  description: string;
  evidence_level: "E0" | "E1" | "E2" | "E3" | "E4";
  provenance: {
    kind: "synthetic" | "licensed_real" | "mixed";
    license: string;
  };
  default_thresholds?: Partial<EvaluationThresholds>;
  scenarios: EvaluationCorpusScenario[];
}

export interface EvaluationCorpusReport {
  avel_eval: typeof AVEL_EVAL_VERSION;
  corpus_id: string;
  evidence_level: EvaluationCorpusManifest["evidence_level"];
  provenance: EvaluationCorpusManifest["provenance"];
  environment: {
    node: string;
    platform: NodeJS.Platform;
    arch: string;
    cpu: string;
  };
  summary: {
    passed: boolean;
    scenarios: number;
    passed_scenarios: number;
    gold_observations: number;
    actual_observations: number;
    matched_observations: number;
    observation_precision: number;
    observation_recall: number;
    observation_f1: number;
    bbox_mean_iou: number | null;
    temporal_mae_ms: number | null;
    confidence_mae: number | null;
    attribute_f1: number | null;
    evidence_grounding_rate: number | null;
    identity_consistency: number | null;
    gold_tracks: number;
    track_coverage_mean: number | null;
    mostly_tracked_rate: number | null;
    mostly_lost_rate: number | null;
    identity_precision: number | null;
    identity_recall: number | null;
    identity_f1: number | null;
    id_switches: number;
    fragmentations: number;
    id_switches_per_100_observations: number | null;
    fragmentations_per_track: number | null;
    schema_valid_rate: number;
    total_errors: number;
    deterministic_scenarios: number;
    source_bytes: number;
    avel_jsonl_bytes: number;
  };
  scenarios: EvaluationScenarioReport[];
}

export class EvaluationManifestError extends Error {
  readonly issues: string[];

  constructor(message: string, issues: string[] = []) {
    super(message);
    this.name = "EvaluationManifestError";
    this.issues = issues;
  }
}

function rounded(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function ratio(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : rounded(numerator / denominator);
}

function nullableRatio(
  numerator: number,
  denominator: number,
): number | null {
  return denominator === 0 ? null : rounded(numerator / denominator);
}

function f1(precision: number, recall: number): number {
  return precision + recall === 0
    ? 0
    : rounded((2 * precision * recall) / (precision + recall));
}

function weightedMetric(
  reports: EvaluationScenarioReport[],
  metric: keyof EvaluationScenarioReport["metrics"],
  weight: (report: EvaluationScenarioReport) => number,
): number | null {
  let numerator = 0;
  let denominator = 0;
  for (const report of reports) {
    const value = report.metrics[metric];
    const currentWeight = weight(report);
    if (
      typeof value === "number" &&
      Number.isFinite(value) &&
      currentWeight > 0
    ) {
      numerator += value * currentWeight;
      denominator += currentWeight;
    }
  }
  return denominator === 0 ? null : rounded(numerator / denominator);
}

function toIssue(error: ErrorObject): string {
  return `${error.instancePath || "/"} ${error.message ?? "is invalid"}`;
}

async function readManifest(
  manifestPath: string,
): Promise<EvaluationCorpusManifest> {
  const resolvedManifest = resolve(manifestPath);
  let value: unknown;
  try {
    value = JSON.parse(await readFile(resolvedManifest, "utf8"));
  } catch (error) {
    throw new EvaluationManifestError(
      `Unable to read evaluation corpus "${resolvedManifest}": ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  const schemaReference =
    typeof value === "object" &&
    value !== null &&
    "$schema" in value &&
    typeof value.$schema === "string"
      ? value.$schema
      : "./avel-eval-0.1.schema.json";
  const schemaPath = resolve(dirname(resolvedManifest), schemaReference);
  let schema: object;
  try {
    schema = JSON.parse(await readFile(schemaPath, "utf8")) as object;
  } catch (error) {
    throw new EvaluationManifestError(
      `Unable to read evaluation schema "${schemaPath}": ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  const ajv = new Ajv2020({
    allErrors: true,
    strict: true,
    strictRequired: false,
  });
  const addFormats = formatsModule.default as unknown as FormatsPlugin;
  addFormats(ajv);
  const validate = ajv.compile<EvaluationCorpusManifest>(schema);
  if (!validate(value)) {
    throw new EvaluationManifestError(
      `Evaluation corpus "${resolvedManifest}" is invalid.`,
      (validate.errors ?? []).map(toIssue),
    );
  }
  const scenarioIds = value.scenarios.map((scenario) => scenario.scenario_id);
  const duplicateScenarioIds = scenarioIds.filter(
    (id, index) => scenarioIds.indexOf(id) !== index,
  );
  if (duplicateScenarioIds.length > 0) {
    throw new EvaluationManifestError(
      `Evaluation corpus "${resolvedManifest}" contains duplicate scenario IDs.`,
      [...new Set(duplicateScenarioIds)].map(
        (id) => `/scenarios duplicate scenario_id "${id}"`,
      ),
    );
  }
  return value;
}

function adapterConversion(
  scenario: EvaluationCorpusScenario,
  source: string,
): () => ReturnType<typeof convertOnvifMetadata> {
  if (scenario.format === "onvif") {
    const options = scenario.adapter_options as unknown as OnvifAdapterOptions;
    return () => convertOnvifMetadata(source, options);
  }
  const options =
    scenario.adapter_options as unknown as OpenLabelAdapterOptions;
  return () => convertOpenLabel(source, options);
}

export async function evaluateCorpus(
  manifestPath: string,
  options: EvaluationOptions = {},
): Promise<EvaluationCorpusReport> {
  const resolvedManifest = resolve(manifestPath);
  const manifest = await readManifest(resolvedManifest);
  const baseDirectory = dirname(resolvedManifest);
  const reports: EvaluationScenarioReport[] = [];

  for (const scenario of manifest.scenarios) {
    const sourcePath = resolve(baseDirectory, scenario.source);
    let source: string;
    try {
      source = await readFile(sourcePath, "utf8");
    } catch (error) {
      throw new EvaluationManifestError(
        `Unable to read scenario source "${sourcePath}": ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
    reports.push(
      evaluateAdapterScenario(
        source,
        adapterConversion(scenario, source),
        {
          scenario_id: scenario.scenario_id,
          format: scenario.format,
          gold_observations: scenario.gold_observations,
          ...(scenario.thresholds === undefined
            ? {}
            : { thresholds: scenario.thresholds }),
        },
        {
          ...options,
          thresholds: {
            ...manifest.default_thresholds,
            ...options.thresholds,
          },
        },
      ),
    );
  }

  const goldObservations = reports.reduce(
    (sum, report) => sum + report.counts.gold_observations,
    0,
  );
  const actualObservations = reports.reduce(
    (sum, report) => sum + report.counts.actual_observations,
    0,
  );
  const matchedObservations = reports.reduce(
    (sum, report) => sum + report.counts.matched_observations,
    0,
  );
  const observationPrecision = ratio(
    matchedObservations,
    actualObservations,
  );
  const observationRecall = ratio(matchedObservations, goldObservations);
  const goldTracks = reports.reduce(
    (sum, report) => sum + report.counts.gold_tracks,
    0,
  );
  const identityTruePositives = reports.reduce(
    (sum, report) => sum + report.counts.identity_true_positives,
    0,
  );
  const identityFalsePositives = reports.reduce(
    (sum, report) => sum + report.counts.identity_false_positives,
    0,
  );
  const identityFalseNegatives = reports.reduce(
    (sum, report) => sum + report.counts.identity_false_negatives,
    0,
  );
  const identityPrecision = nullableRatio(
    identityTruePositives,
    identityTruePositives + identityFalsePositives,
  );
  const identityRecall = nullableRatio(
    identityTruePositives,
    identityTruePositives + identityFalseNegatives,
  );
  const idSwitches = reports.reduce(
    (sum, report) => sum + report.counts.id_switches,
    0,
  );
  const fragmentations = reports.reduce(
    (sum, report) => sum + report.counts.fragmentations,
    0,
  );

  return {
    avel_eval: AVEL_EVAL_VERSION,
    corpus_id: manifest.corpus_id,
    evidence_level: manifest.evidence_level,
    provenance: manifest.provenance,
    environment: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      cpu: cpus()[0]?.model ?? "unknown",
    },
    summary: {
      passed: reports.every((report) => report.passed),
      scenarios: reports.length,
      passed_scenarios: reports.filter((report) => report.passed).length,
      gold_observations: goldObservations,
      actual_observations: actualObservations,
      matched_observations: matchedObservations,
      observation_precision: observationPrecision,
      observation_recall: observationRecall,
      observation_f1: f1(observationPrecision, observationRecall),
      bbox_mean_iou: weightedMetric(
        reports,
        "bbox_mean_iou",
        (report) => report.counts.expected_boxes,
      ),
      temporal_mae_ms: weightedMetric(
        reports,
        "temporal_mae_ms",
        (report) => report.counts.matched_observations,
      ),
      confidence_mae: weightedMetric(
        reports,
        "confidence_mae",
        (report) => report.counts.expected_confidences,
      ),
      attribute_f1: weightedMetric(
        reports,
        "attribute_f1",
        (report) => report.counts.expected_attributes,
      ),
      evidence_grounding_rate: nullableRatio(
        reports.reduce(
          (sum, report) => sum + report.counts.evidence_grounded,
          0,
        ),
        reports.reduce(
          (sum, report) => sum + report.counts.evidence_required,
          0,
        ),
      ),
      identity_consistency: nullableRatio(
        reports.reduce(
          (sum, report) => sum + report.counts.consistent_identity_tracks,
          0,
        ),
        reports.reduce(
          (sum, report) => sum + report.counts.identity_tracks,
          0,
        ),
      ),
      gold_tracks: goldTracks,
      track_coverage_mean: weightedMetric(
        reports,
        "track_coverage_mean",
        (report) => report.counts.gold_tracks,
      ),
      mostly_tracked_rate: nullableRatio(
        reports.reduce(
          (sum, report) => sum + report.counts.mostly_tracked_tracks,
          0,
        ),
        goldTracks,
      ),
      mostly_lost_rate: nullableRatio(
        reports.reduce(
          (sum, report) => sum + report.counts.mostly_lost_tracks,
          0,
        ),
        goldTracks,
      ),
      identity_precision: identityPrecision,
      identity_recall: identityRecall,
      identity_f1:
        identityPrecision === null || identityRecall === null
          ? null
          : f1(identityPrecision, identityRecall),
      id_switches: idSwitches,
      fragmentations,
      id_switches_per_100_observations:
        goldObservations === 0
          ? null
          : rounded((idSwitches * 100) / goldObservations),
      fragmentations_per_track:
        goldTracks === 0 ? null : rounded(fragmentations / goldTracks),
      schema_valid_rate: ratio(
        reports.reduce(
          (sum, report) => sum + report.counts.schema_valid_records,
          0,
        ),
        reports.reduce((sum, report) => sum + report.counts.records, 0),
      ),
      total_errors: reports.reduce(
        (sum, report) => sum + report.diagnostics.total_errors,
        0,
      ),
      deterministic_scenarios: reports.filter(
        (report) => report.determinism.repeated_output_identical,
      ).length,
      source_bytes: reports.reduce(
        (sum, report) => sum + report.sizes.source_bytes,
        0,
      ),
      avel_jsonl_bytes: reports.reduce(
        (sum, report) => sum + report.sizes.avel_jsonl_bytes,
        0,
      ),
    },
    scenarios: reports,
  };
}

export * from "./evaluation.js";
