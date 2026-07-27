import { performance } from "node:perf_hooks";

import { AvelRuntime } from "./runtime.js";
import type { AvelRecord } from "./types.js";
import { validateRecord } from "./validator.js";

export interface BenchmarkDiagnostic {
  severity: "error" | "warning";
}

export interface BenchmarkConversion {
  records: AvelRecord[];
  diagnostics: BenchmarkDiagnostic[];
}

export interface AdapterBenchmarkOptions {
  format: string;
  iterations?: number;
  warmupIterations?: number;
}

export interface AdapterBenchmarkResult {
  format: string;
  iterations: number;
  sizes: {
    input_bytes: number;
    avel_jsonl_bytes: number;
    projected_state_bytes: number;
    avel_to_input_ratio: number;
    state_to_input_ratio: number;
  };
  semantics: {
    records: number;
    assertions: number;
    entities: number;
    evidence: number;
    bytes_per_assertion: number | null;
  };
  diagnostics: {
    adapter_errors: number;
    adapter_warnings: number;
    schema_errors: number;
    runtime_errors: number;
    runtime_warnings: number;
  };
  latency_ms: {
    conversion_mean: number;
    validation_mean: number;
    projection_mean: number;
    total_mean: number;
    total_p95: number;
  };
}

interface Timings {
  conversion: number[];
  validation: number[];
  projection: number[];
  total: number[];
}

function rounded(value: number): number {
  return Math.round(value * 1_000) / 1_000;
}

function mean(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function percentile(values: number[], fraction: number): number {
  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.max(0, Math.ceil(sorted.length * fraction) - 1);
  return sorted[index] ?? 0;
}

function ratio(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : rounded(numerator / denominator);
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

export function benchmarkAdapter(
  source: string,
  convert: () => BenchmarkConversion,
  options: AdapterBenchmarkOptions,
): AdapterBenchmarkResult {
  const iterations = checkedIterationCount(
    options.iterations,
    50,
    "iterations",
  );
  const warmupIterations = checkedIterationCount(
    options.warmupIterations,
    3,
    "warmupIterations",
    true,
  );

  for (let index = 0; index < warmupIterations; index += 1) {
    convert();
  }

  const timings: Timings = {
    conversion: [],
    validation: [],
    projection: [],
    total: [],
  };
  let representative: BenchmarkConversion | undefined;
  let representativeSnapshot: ReturnType<AvelRuntime["snapshot"]> | undefined;
  let schemaErrors = 0;
  let runtimeErrors = 0;
  let runtimeWarnings = 0;

  for (let index = 0; index < iterations; index += 1) {
    const startedAt = performance.now();
    const conversion = convert();
    const convertedAt = performance.now();

    const validationResults = conversion.records.map((record) =>
      validateRecord(record),
    );
    const validatedAt = performance.now();
    const runtime = new AvelRuntime();
    runtime.applyAll(conversion.records);
    const snapshot = runtime.snapshot();
    const projectedAt = performance.now();

    timings.conversion.push(convertedAt - startedAt);
    timings.validation.push(validatedAt - convertedAt);
    timings.projection.push(projectedAt - validatedAt);
    timings.total.push(projectedAt - startedAt);

    if (index === 0) {
      representative = conversion;
      representativeSnapshot = snapshot;
      schemaErrors = validationResults.filter((result) => !result.valid).length;
      runtimeErrors = snapshot.diagnostics.filter(
        (issue) => issue.severity === "error",
      ).length;
      runtimeWarnings = snapshot.diagnostics.filter(
        (issue) => issue.severity === "warning",
      ).length;
    }
  }

  if (representative === undefined || representativeSnapshot === undefined) {
    throw new Error("Benchmark did not produce a representative iteration.");
  }

  const jsonl =
    representative.records.length === 0
      ? ""
      : `${representative.records
          .map((record) => JSON.stringify(record))
          .join("\n")}\n`;
  const inputBytes = Buffer.byteLength(source);
  const avelBytes = Buffer.byteLength(jsonl);
  const projectedBytes = Buffer.byteLength(
    JSON.stringify(representativeSnapshot),
  );
  const assertionCount = representative.records.filter(
    (record) =>
      record.kind === "observe" ||
      record.kind === "relation" ||
      record.kind === "event",
  ).length;

  return {
    format: options.format,
    iterations,
    sizes: {
      input_bytes: inputBytes,
      avel_jsonl_bytes: avelBytes,
      projected_state_bytes: projectedBytes,
      avel_to_input_ratio: ratio(avelBytes, inputBytes),
      state_to_input_ratio: ratio(projectedBytes, inputBytes),
    },
    semantics: {
      records: representative.records.length,
      assertions: assertionCount,
      entities: representative.records.filter(
        (record) => record.kind === "entity",
      ).length,
      evidence: representative.records.filter(
        (record) => record.kind === "evidence",
      ).length,
      bytes_per_assertion:
        assertionCount === 0 ? null : rounded(avelBytes / assertionCount),
    },
    diagnostics: {
      adapter_errors: representative.diagnostics.filter(
        (issue) => issue.severity === "error",
      ).length,
      adapter_warnings: representative.diagnostics.filter(
        (issue) => issue.severity === "warning",
      ).length,
      schema_errors: schemaErrors,
      runtime_errors: runtimeErrors,
      runtime_warnings: runtimeWarnings,
    },
    latency_ms: {
      conversion_mean: rounded(mean(timings.conversion)),
      validation_mean: rounded(mean(timings.validation)),
      projection_mean: rounded(mean(timings.projection)),
      total_mean: rounded(mean(timings.total)),
      total_p95: rounded(percentile(timings.total, 0.95)),
    },
  };
}
