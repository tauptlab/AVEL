import {
  benchmarkAdapter,
  type AdapterBenchmarkResult,
  type BenchmarkConversion,
} from "./benchmark.js";
import { AvelRuntime } from "./runtime.js";
import type {
  AttributeValue,
  AvelRecord,
  Bbox2d,
} from "./types.js";

export interface CanonicalGeometry {
  coordinate_space: "normalized";
  xywh: [number, number, number, number];
}

export interface CanonicalEntityState {
  type: string;
  event_time?: string;
  geometry?: CanonicalGeometry;
  confidence?: number;
  semantic_attributes: Record<string, AttributeValue>;
}

export interface CanonicalAgentView {
  evidence_count: number;
  observation_history_count: number;
  entities: CanonicalEntityState[];
  issues: string[];
}

export interface SemanticComparison {
  equivalent: boolean;
  differences: string[];
  left: CanonicalAgentView;
  right: CanonicalAgentView;
}

export interface AdapterComparisonInput {
  format: string;
  source: string;
  convert: () => BenchmarkConversion;
}

export interface AdapterComparisonOptions {
  iterations?: number;
  warmupIterations?: number;
}

export interface AdapterComparisonResult {
  environment: {
    node: string;
    platform: NodeJS.Platform;
    arch: string;
    cpu: string;
  };
  semantics: SemanticComparison;
  performance: {
    left: AdapterBenchmarkResult;
    right: AdapterBenchmarkResult;
  };
}

const comparableAttributeNames = new Set([
  "class_label",
  "idle",
  "moving",
  "removed",
]);

function rounded(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function normalizeGeometry(
  geometry: Bbox2d,
  width: number | undefined,
  height: number | undefined,
): CanonicalGeometry | undefined {
  if (geometry.coordinate_space === "normalized") {
    return {
      coordinate_space: "normalized",
      xywh: geometry.xywh.map(rounded) as [
        number,
        number,
        number,
        number,
      ],
    };
  }
  if (width === undefined || height === undefined || width <= 0 || height <= 0) {
    return undefined;
  }
  const [x, y, boxWidth, boxHeight] = geometry.xywh;
  return {
    coordinate_space: "normalized",
    xywh: [
      rounded(x / width),
      rounded(y / height),
      rounded(boxWidth / width),
      rounded(boxHeight / height),
    ],
  };
}

function semanticAttributes(
  attributes: Record<string, AttributeValue> | undefined,
): Record<string, AttributeValue> {
  if (attributes === undefined) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(attributes)
      .map(([key, value]) => [
        key.includes("/") ? (key.split("/").at(-1) ?? key) : key,
        value,
      ] as const)
      .filter(([key]) => comparableAttributeNames.has(key))
      .sort(([left], [right]) => left.localeCompare(right, "en")),
  );
}

export function canonicalAgentView(
  records: AvelRecord[],
): CanonicalAgentView {
  const runtime = new AvelRuntime();
  runtime.applyAll(records);
  const snapshot = runtime.snapshot();
  const stream = Object.values(snapshot.streams)[0];
  const issues = snapshot.diagnostics.map(
    (issue) => `${issue.severity}:${issue.code}`,
  );

  const entities = Object.entries(snapshot.entities)
    .map(([entityId, entity]): CanonicalEntityState => {
      const observation = snapshot.observations[entityId];
      const geometry =
        observation?.geometry === undefined
          ? undefined
          : normalizeGeometry(
              observation.geometry,
              stream?.width,
              stream?.height,
            );
      if (
        observation?.geometry?.coordinate_space === "image" &&
        geometry === undefined
      ) {
        issues.push(`missing_dimensions:${entity.type}`);
      }
      return {
        type: entity.type.trim().toLowerCase(),
        ...(observation === undefined
          ? {}
          : { event_time: observation.event_time }),
        ...(geometry === undefined ? {} : { geometry }),
        ...(observation?.confidence === undefined
          ? {}
          : { confidence: rounded(observation.confidence) }),
        semantic_attributes: semanticAttributes(observation?.attributes),
      };
    })
    .sort((left, right) =>
      JSON.stringify(left).localeCompare(JSON.stringify(right), "en"),
    );

  return {
    evidence_count: Object.keys(snapshot.evidence).length,
    observation_history_count: records.filter(
      (record) => record.kind === "observe",
    ).length,
    entities,
    issues: [...new Set(issues)].sort(),
  };
}

export function compareAvelSemantics(
  leftRecords: AvelRecord[],
  rightRecords: AvelRecord[],
): SemanticComparison {
  const left = canonicalAgentView(leftRecords);
  const right = canonicalAgentView(rightRecords);
  const differences: string[] = [];

  if (left.evidence_count !== right.evidence_count) {
    differences.push(
      `evidence_count: ${left.evidence_count} != ${right.evidence_count}`,
    );
  }
  if (left.observation_history_count !== right.observation_history_count) {
    differences.push(
      `observation_history_count: ${left.observation_history_count} != ${right.observation_history_count}`,
    );
  }
  if (JSON.stringify(left.entities) !== JSON.stringify(right.entities)) {
    differences.push("canonical entity states differ");
  }
  if (left.issues.length > 0 || right.issues.length > 0) {
    differences.push("canonicalization produced issues");
  }

  return {
    equivalent: differences.length === 0,
    differences,
    left,
    right,
  };
}

export function compareAdapters(
  left: AdapterComparisonInput,
  right: AdapterComparisonInput,
  options: AdapterComparisonOptions = {},
): AdapterComparisonResult {
  const leftConversion = left.convert();
  const rightConversion = right.convert();
  const semantics = compareAvelSemantics(
    leftConversion.records,
    rightConversion.records,
  );

  return {
    environment: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      cpu: cpus()[0]?.model ?? "unknown",
    },
    semantics,
    performance: {
      left: benchmarkAdapter(left.source, left.convert, {
        format: left.format,
        ...(options.iterations === undefined
          ? {}
          : { iterations: options.iterations }),
        ...(options.warmupIterations === undefined
          ? {}
          : { warmupIterations: options.warmupIterations }),
      }),
      right: benchmarkAdapter(right.source, right.convert, {
        format: right.format,
        ...(options.iterations === undefined
          ? {}
          : { iterations: options.iterations }),
        ...(options.warmupIterations === undefined
          ? {}
          : { warmupIterations: options.warmupIterations }),
      }),
    },
  };
}
import { cpus } from "node:os";
